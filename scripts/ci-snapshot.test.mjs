import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('./ci-snapshot.mjs', import.meta.url));
const id = 'snap_ci_1';
const key = 'ci-local-test-key';

async function fixture() {
  const dir = await mkdtemp(path.join(tmpdir(), 'ci-snapshot-'));
  const files = {
    'a.ts': 'export const a = 1;\n',
    'packages/x/b.ts': 'export const b = 2;\n',
    '.env.example': 'SECRET=\n',
    'packages/x/node_modules/dep/index.js': 'module.exports = {};\n',
    'empty.txt': '',
    'huge.bin': Buffer.alloc(10 * 1024 * 1024 + 1, 'x'),
  };
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }
  const git = (...args) => exec('git', args, { cwd: dir });
  await git('init', '-q', '-b', 'main');
  await git('config', 'user.name', 'test');
  await git('config', 'user.email', 'test@example.com');
  await git('add', '-A', '-f');
  await git('commit', '-qm', 'init');
  return { dir, head: (await git('rev-parse', 'HEAD')).stdout.trim(), files };
}

async function run(dir, env = {}, intercept) {
  const seen = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, type: req.headers['content-type'], body });
    if (intercept?.(req, res, body)) return;
    res.setHeader('content-type', 'application/json');
    if (req.method === 'POST' && req.url === '/api/agent/snapshots') {
      const { manifest } = JSON.parse(body);
      res.statusCode = 201;
      res.end(JSON.stringify({
        snapshot_id: id, status: 'uploading', upload_paths: manifest.files.map((file) => file.path),
        finalize_url: '/api/agent/snapshots/other/finalize',
      }));
    } else if (req.method === 'PUT') {
      res.statusCode = 204;
      res.end();
    } else {
      res.end(JSON.stringify({ snapshot_id: id, status: 'ready' }));
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const child = await exec(process.execPath, [script, dir], {
      timeout: 10000,
      env: {
        PATH: process.env.PATH, GATEWAY_URL: `http://127.0.0.1:${server.address().port}`,
        GATEWAY_VIRTUAL_KEY: key, ...env,
      },
    }).then((output) => ({ code: 0, ...output }), (error) => {
      if (typeof error.code !== 'number') throw error;
      const { code, stdout, stderr } = error;
      return { code, stdout, stderr };
    });
    return { ...child, seen };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const byPath = (a, b) => a.path.localeCompare(b.path);

test('uploads the tracked files the gateway accepts, records the rest as excluded, and prints the snapshot id', async () => {
  const { dir, head, files } = await fixture();
  const result = await run(dir);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `${id}\n`);
  const [create, ...rest] = result.seen;
  const finalize = rest.pop();
  assert.equal(create.url, '/api/agent/snapshots');
  assert.equal(create.auth, `Bearer ${key}`);
  assert.equal(create.type, 'application/json');
  const request = JSON.parse(create.body);
  assert.deepEqual(request.repository, { display_name: path.basename(dir), head_commit: head });
  assert.deepEqual(request.manifest.files.map((file) => file.path), ['a.ts', 'packages/x/b.ts']);
  for (const file of request.manifest.files) {
    assert.equal(file.sha256, createHash('sha256').update(files[file.path]).digest('hex'));
    assert.equal(file.size, Buffer.byteLength(files[file.path]));
  }
  assert.deepEqual(request.manifest.excluded.sort(byPath), [
    { path: '.env.example', reason: 'platform-forbidden path' },
    { path: 'empty.txt', reason: 'empty file' },
    { path: 'huge.bin', reason: 'exceeds the 10 MB snapshot file limit' },
    { path: 'packages/x/node_modules/dep/index.js', reason: 'platform-forbidden path' },
  ].sort(byPath));
  assert.deepEqual(rest.map((put) => put.url).sort(), [
    `/api/agent/snapshots/${id}/objects/a.ts`,
    `/api/agent/snapshots/${id}/objects/packages%2Fx%2Fb.ts`,
  ]);
  for (const put of rest) {
    assert.equal(put.method, 'PUT');
    assert.equal(put.auth, `Bearer ${key}`);
    assert.equal(put.type, 'application/octet-stream');
    assert.equal(put.body.toString(), files[decodeURIComponent(put.url.split('/objects/')[1])]);
  }
  assert.equal(finalize.method, 'POST');
  assert.equal(finalize.url, `/api/agent/snapshots/${id}/finalize`);
  // Fastify 拒绝带 application/json 却无 body 的请求。
  assert.equal(finalize.type, undefined);
});

test('skips objects in hidden directories at any depth but uploads standalone dotfiles', async (t) => {
  const { dir } = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const omitted = ['.github/ISSUE_TEMPLATE/bug_report.md', 'packages/x/.cache/note.md'];
  for (const file of [...omitted, '.dockerignore']) {
    const target = path.join(dir, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, 'fixture\n');
  }
  await exec('git', ['add', '-f', '--', ...omitted, '.dockerignore'], { cwd: dir });

  const result = await run(dir);
  assert.equal(result.code, 0, result.stderr);
  const manifest = JSON.parse(result.seen[0].body).manifest;
  const uploaded = result.seen.filter(({ method }) => method === 'PUT')
    .map(({ url }) => decodeURIComponent(url.split('/objects/')[1])).sort();
  assert.deepEqual(uploaded, ['.dockerignore', 'a.ts', 'packages/x/b.ts']);
  assert.deepEqual(manifest.excluded.filter(({ path }) => omitted.includes(path)).map(({ path }) => path), omitted);
});

test('fails with the gateway error code and message without printing the key', async () => {
  const { dir } = await fixture();
  const result = await run(dir, {}, (req, res) => {
    if (req.method !== 'PUT') return false;
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'hash_mismatch', message: 'sha256 mismatch for a.ts' } }));
    return true;
  });
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /HTTP 400 \(expected 204\): hash_mismatch sha256 mismatch for a\.ts/);
  assert.ok(!result.stderr.includes(key));
});

test('negotiates gzip, packs unique objects across batches, retries once and logs confirmed progress', async (t) => {
  const { dir, files } = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const large = Buffer.alloc(8 * 1024 * 1024 + 1, 'X');
  await writeFile(path.join(dir, 'large.ts'), large);
  await writeFile(path.join(dir, 'duplicate.ts'), files['a.ts']);
  await writeFile(path.join(dir, 'font.WOFF'), Buffer.alloc(5 * 1024 * 1024));
  await exec('git', ['add', '--', 'large.ts', 'duplicate.ts', 'font.WOFF'], { cwd: dir });
  let retriedBody;
  let manifest;
  const result = await run(dir, {}, (req, res, body) => {
    if (req.url === '/api/agent/snapshots') {
      manifest = JSON.parse(body).manifest;
      res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({
        snapshot_id: id, status: 'uploading', object_bundle_format: 'sha256-gzip-v1',
        upload_paths: manifest.files.map(({ path }) => path).filter((name) => name !== 'packages/x/b.ts'),
      }));
      return true;
    }
    if (req.method === 'PUT' && !retriedBody) {
      retriedBody = body;
      res.writeHead(503).end();
      return true;
    }
    return false;
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `${id}\n`);
  assert.match(result.stderr, /retrying batch .* HTTP 503/);
  assert.match(result.stderr, /3\/3 files, 2\/2 batches confirmed, \d+ payload bytes confirmed/);
  assert.ok(manifest.excluded.some(({ path, reason }) => path === 'font.WOFF' && reason === 'binary asset'));
  assert.ok(manifest.files.every(({ path }) => path !== 'font.WOFF'));
  const puts = result.seen.filter(({ method }) => method === 'PUT');
  assert.equal(puts.length, 3);
  assert.ok(puts.every(({ url, type }) => url === `/api/agent/snapshots/${id}/object-bundles` && type === 'application/gzip'));
  assert.equal(puts.filter(({ body }) => body.equals(retriedBody)).length, 2);
  const a = manifest.files.find(({ path }) => path === 'a.ts');
  const b = manifest.files.find(({ path }) => path === 'large.ts');
  const frames = [Buffer.concat([Buffer.from(a.sha256, 'hex'), Buffer.from(files['a.ts'])]),
    Buffer.concat([Buffer.from(b.sha256, 'hex'), large])];
  assert.equal(new Set(puts.map(({ body }) => frames.findIndex((expected) => expected.equals(gunzipSync(body))))).size, 2);
  assert.ok(puts.every(({ body }) => frames.some((expected) => expected.equals(gunzipSync(body)))));
  assert.ok(puts.reduce((sum, { body }) => sum + body.length, 0) < large.length / 10);
  assert.equal(result.seen.at(-1).url, `/api/agent/snapshots/${id}/finalize`);
});

test('never follows a rejected upload redirect or finalizes a failed snapshot', async (t) => {
  const { dir } = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const result = await run(dir, {}, (req, res) => {
    if (req.method !== 'PUT') return false;
    res.writeHead(307, { location: '/ignore-this-redirect' }).end();
    return true;
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /returned HTTP 307/);
  assert.doesNotMatch(result.stderr, /retrying/);
  assert.ok(result.seen.every(({ url }) => !url.includes('ignore-this-redirect') && !url.endsWith('/finalize')));
});

test('rejects a GATEWAY_URL that is not an origin before contacting the gateway', async () => {
  const { dir } = await fixture();
  for (const GATEWAY_URL of ['http://gateway.example', 'https://gateway.example/api', '']) {
    const result = await run(dir, { GATEWAY_URL });
    assert.equal(result.code, 1);
    assert.equal(result.seen.length, 0);
    assert.match(result.stderr, /GATEWAY_URL must/);
  }
});
