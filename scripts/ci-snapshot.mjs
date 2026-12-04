import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { snapshotExclusion } from './ci-snapshot-paths.mjs';

const exec = promisify(execFile);
const compress = promisify(gzip);
const bundleFormat = 'sha256-gzip-v1';
const batchTarget = 8 * 1024 * 1024;
const retryableStatuses = [408, 429, 502, 503, 504];
const retryableCodes = ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'];

class GatewayError extends Error {
  constructor(message, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

function readConfig(env, repoDir) {
  // 与 scripts/ci-review.mjs 相同：网关必须是不含路径的 HTTP(S) origin，非环回地址必须 HTTPS。
  const url = URL.parse(env.GATEWAY_URL?.trim() ?? '');
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('GATEWAY_URL must be an HTTP(S) origin without credentials, path, query, or fragment');
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('GATEWAY_URL must use HTTPS outside loopback');
  }
  const key = env.GATEWAY_VIRTUAL_KEY?.trim();
  if (!key) throw new Error('GATEWAY_VIRTUAL_KEY must be set');
  const timeout = Number(env.SNAPSHOT_TIMEOUT_SECONDS ?? 600);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 3600) {
    throw new Error('SNAPSHOT_TIMEOUT_SECONDS must be an integer from 1 to 3600');
  }
  return { origin: url.origin, key, timeout, repoDir: path.resolve(repoDir) };
}

async function collectFiles(repoDir) {
  const { stdout } = await exec('git', ['ls-files', '-z'], { cwd: repoDir, maxBuffer: 16 * 1024 * 1024 });
  const files = [];
  const excluded = [];
  for (const file of stdout.split('\0').filter(Boolean)) {
    const absolute = path.join(repoDir, file);
    const reason = snapshotExclusion(file, (await stat(absolute)).size);
    if (reason) {
      excluded.push({ path: file, reason });
      continue;
    }
    const body = await readFile(absolute);
    files.push({ path: file, size: body.length, sha256: createHash('sha256').update(body).digest('hex'), body });
  }
  return { files, excluded };
}

async function headCommit(repoDir) {
  // 已 add 未 commit 的仓库没有 HEAD；head_commit 是可选项。
  const { stdout } = await exec('git', ['rev-parse', 'HEAD'], { cwd: repoDir }).catch(() => ({ stdout: '' }));
  const sha = stdout.trim();
  return /^[0-9a-f]{6,40}$/.test(sha) ? sha : undefined;
}

function gateway(origin, key, signal) {
  const parse = (text) => {
    try {
      return text ? JSON.parse(text) : undefined;
    } catch {
      return undefined;
    }
  };
  return async (method, endpoint, expected, body, type = Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json') => {
    const label = `Gateway ${method} ${endpoint}`;
    let status;
    const started = Date.now();
    try {
      const response = await fetch(`${origin}${endpoint}`, {
        method, redirect: 'manual', signal,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body === undefined ? {} : { 'content-type': type }),
        },
        body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
      });
      status = response.status;
      if (status === expected && expected === 204) return;
      if (status !== expected) {
        let detail = '';
        if (status >= 400 && status < 500 && response.headers.get('content-type')?.startsWith('application/json')) {
          const error = parse(await response.text())?.error;
          detail = [error?.code, error?.message].filter((value) => typeof value === 'string').join(' ')
            .replaceAll(key, '[redacted]').replace(/[\p{Cc}]/gu, ' ').slice(0, 200);
        } else {
          await response.body?.cancel();
        }
        throw new GatewayError(`${label} returned HTTP ${status} (expected ${expected})${detail ? `: ${detail}` : ''}`,
          retryableStatuses.includes(status));
      }
      return parse(await response.text());
    } catch (error) {
      if (signal.aborted) {
        if (signal.reason.name === 'TimeoutError') throw new Error(`Timed out while uploading the snapshot (${label})`);
        throw signal.reason;
      }
      if (error instanceof GatewayError) throw error;
      const code = error.cause?.code ?? error.code;
      const diagnostic = typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? ` (${code})` : '';
      const elapsed = ((Date.now() - started) / 1000).toFixed(1);
      throw new GatewayError(`${label} ${status === undefined ? 'failed without an HTTP response' : `response HTTP ${status} interrupted`}${diagnostic} after ${elapsed}s`,
        (status === undefined || status === expected || retryableStatuses.includes(status)) && retryableCodes.includes(code));
    }
  };
}

async function pooled(items, limit, signal, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!signal.aborted && next < items.length) {
      const index = next++;
      await worker(items[index], index);
    }
  }));
  signal.throwIfAborted();
}

function bundleBatches(files) {
  const objects = new Map();
  for (const file of files) {
    const prior = objects.get(file.sha256);
    if (prior) prior.fileCount++;
    else objects.set(file.sha256, { ...file, fileCount: 1 });
  }
  const batches = [];
  for (const file of [...objects.values()].sort((a, b) => b.size - a.size)) {
    const bytes = 32 + file.size;
    const batch = batches.find((item) => item.bytes + bytes <= batchTarget);
    if (batch) {
      batch.files.push(file);
      batch.bytes += bytes;
    } else {
      batches.push({ files: [file], bytes });
    }
  }
  return batches.map(({ files }) => files);
}

async function transfer(request, base, uploads, bundled, signal) {
  const batches = bundled ? bundleBatches(uploads) : uploads.map((file) => [{ ...file, fileCount: 1 }]);
  const label = bundled ? 'batches' : 'requests';
  let acknowledged = 0;
  let files = 0;
  let bytes = 0;
  let active = 0;
  const start = Date.now();
  const report = () => {
    console.error(`Snapshot upload: ${files}/${uploads.length} files, ${acknowledged}/${batches.length} ${label} confirmed, ` +
      `${bytes} payload bytes confirmed, ${active} active, ${Math.floor((Date.now() - start) / 1000)}s elapsed`);
  };
  const heartbeat = setInterval(report, 5000).unref();
  report();
  try {
    await pooled(batches, bundled ? 2 : 8, signal, async (batch, index) => {
      active++;
      const file = batch[0];
      const endpoint = bundled ? `${base}/object-bundles` : `${base}/objects/${encodeURIComponent(file.path)}`;
      const body = bundled ? await compress(Buffer.concat(batch.flatMap(({ sha256, body }) => [Buffer.from(sha256, 'hex'), body])), { level: 3 }) : file.body;
      const type = bundled ? 'application/gzip' : 'application/octet-stream';
      const upload = () => request('PUT', endpoint, 204, body, type);
      try {
        await upload();
      } catch (error) {
        if (!error.retryable) throw error;
        console.error(`Snapshot upload: retrying ${bundled ? 'batch' : 'request'} ${index + 1}/${batches.length} once: ${error.message}`);
        await sleep(1000, undefined, { signal });
        await upload();
      }
      files += batch.reduce((sum, item) => sum + item.fileCount, 0);
      bytes += body.length;
      acknowledged++;
      active--;
      if (bundled || acknowledged === batches.length) report();
    });
  } finally {
    clearInterval(heartbeat);
  }
}

async function upload({ origin, key, timeout, repoDir }) {
  const deadline = AbortSignal.timeout(timeout * 1000);
  const stop = new AbortController();
  const signal = AbortSignal.any([deadline, stop.signal]);
  const request = gateway(origin, key, signal);
  console.error('Snapshot: collecting tracked files');
  const { files, excluded } = await collectFiles(repoDir);
  if (files.length === 0) throw new Error('The repository has no tracked files eligible for a snapshot');
  const head = await headCommit(repoDir);
  const created = await request('POST', '/api/agent/snapshots', 201, {
    source: 'pi_local_worktree',
    repository: { display_name: path.basename(repoDir), ...(head ? { head_commit: head } : {}) },
    manifest: {
      format_version: 1,
      files: files.map(({ path: file, sha256, size }) => ({ path: file, sha256, size })),
      excluded,
    },
  });
  const id = created?.snapshot_id;
  // 只按 snapshot_id 拼接规范路径，不使用响应里的 finalize_url / object_upload_path_template。
  if (typeof id !== 'string' || !/^snap_[A-Za-z0-9_-]{1,128}$/.test(id) || created.status !== 'uploading' ||
      !Array.isArray(created.upload_paths)) {
    throw new Error('Invalid gateway snapshot creation response');
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  const uploads = created.upload_paths.map((file) => {
    if (!byPath.has(file)) throw new Error(`Gateway requested a path outside the manifest: ${file}`);
    return byPath.get(file);
  });
  const bundled = created.object_bundle_format === bundleFormat;
  const originalBytes = uploads.reduce((total, file) => total + file.size, 0);
  console.error(`Snapshot ${id}: uploading ${uploads.length} of ${files.length} files (${originalBytes} source bytes, ` +
    `${excluded.length} excluded) via ${bundled ? 'gzip batches' : 'individual PUTs (gateway does not advertise gzip batches)'}`);
  const base = `/api/agent/snapshots/${id}`;
  try {
    await transfer(request, base, uploads, bundled, signal);
  } catch (error) {
    stop.abort(error);
    throw error;
  }
  console.error(`Snapshot ${id}: finalizing`);
  const finalized = await request('POST', `${base}/finalize`, 200);
  if (finalized?.snapshot_id !== id || finalized.status !== 'ready') throw new Error('Invalid gateway snapshot finalize response');
  console.error(`Snapshot ${id} ready`);
  return id;
}

try {
  const id = await upload(readConfig(process.env, process.argv[2] ?? '.'));
  process.stdout.write(`${id}\n`);
} catch (error) {
  const timedOut = error.name === 'TimeoutError' || error.cause?.name === 'TimeoutError';
  console.error(`CI Snapshot: ${timedOut ? 'Timed out while uploading the snapshot' : error.message}`);
  process.exitCode = 1;
}
