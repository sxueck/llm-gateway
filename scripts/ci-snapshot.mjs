import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { snapshotExclusion } from './ci-snapshot-paths.mjs';

const exec = promisify(execFile);

class GatewayError extends Error {}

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
  return async (method, endpoint, expected, body) => {
    const label = `Gateway ${method} ${endpoint}`;
    try {
      const response = await fetch(`${origin}${endpoint}`, {
        method, redirect: 'error', signal,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body === undefined ? {} : { 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' }),
        },
        body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
      });
      const text = await response.text();
      if (response.status !== expected) {
        const error = parse(text)?.error;
        const detail = [error?.code, error?.message].filter(Boolean).join(' ');
        throw new GatewayError(`${label} returned HTTP ${response.status} (expected ${expected})${detail ? `: ${detail}` : ''}`);
      }
      return parse(text);
    } catch (error) {
      if (signal.aborted) throw new Error(`Timed out while uploading the snapshot (${label})`, { cause: error });
      if (error instanceof GatewayError) throw error;
      throw new Error(`${label} failed (connection, redirect, or invalid JSON)`, { cause: error });
    }
  };
}

async function pooled(items, limit, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await worker(items[next++]);
  }));
}

async function upload({ origin, key, timeout, repoDir }) {
  const request = gateway(origin, key, AbortSignal.timeout(timeout * 1000));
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
  console.error(`Snapshot ${id}: uploading ${uploads.length} of ${files.length} files (${excluded.length} excluded)`);
  const base = `/api/agent/snapshots/${id}`;
  await pooled(uploads, 8, (file) => request('PUT', `${base}/objects/${encodeURIComponent(file.path)}`, 204, file.body));
  const finalized = await request('POST', `${base}/finalize`, 200);
  if (finalized?.snapshot_id !== id || finalized.status !== 'ready') throw new Error('Invalid gateway snapshot finalize response');
  console.error(`Snapshot ${id} ready`);
  return id;
}

try {
  const id = await upload(readConfig(process.env, process.argv[2] ?? '.'));
  process.stdout.write(`${id}\n`);
} catch (error) {
  console.error(`CI Snapshot: ${error.message}`);
  process.exitCode = 1;
}
