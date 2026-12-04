import { mkdtemp, readFile, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { createHash } from 'crypto';
import { gzipSync } from 'zlib';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const rows = new Map<string, any>();
  return {
    rows,
    repositorySnapshotRepository: {
      create: vi.fn(async (row: any) => {
        rows.set(row.id, { ...row, deleted_at: null });
        return rows.get(row.id);
      }),
      getById: vi.fn(async (id: string) => rows.get(id)),
      markReady: vi.fn(async (id: string) => {
        rows.get(id).status = 'ready';
      }),
      markDeleted: vi.fn(async (id: string) => {
        const row = rows.get(id);
        row.status = 'deleted';
        row.deleted_at = Date.now();
      }),
      findExpired: vi.fn(async () => []),
      extendExpiry: vi.fn(async (id: string, expiresAt: number) => {
        const row = rows.get(id);
        if (row) row.expires_at = Math.max(row.expires_at, expiresAt);
      }),
    },
    systemConfigRepository: {
      get: vi.fn(async () => undefined),
      set: vi.fn(async () => undefined),
    },
  };
});

vi.mock('../../db/index.js', () => ({
  repositorySnapshotDb: mocks.repositorySnapshotRepository,
  systemConfigDb: mocks.systemConfigRepository,
}));
vi.mock('../../services/logger.js', () => ({
  memoryLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../routes/proxy/auth.js', () => ({
  extractVirtualKeyAuthHeader: (headers: { authorization?: string }) => headers.authorization?.slice(7),
  authenticateVirtualKey: async (id?: string) => id
    ? { virtualKey: { id } }
    : { error: { code: 401, body: { error: 'missing key' } } },
}));

import { agentSnapshotRoutes } from '../../routes/agent/snapshots.js';
import {
  buildWorkspace,
  createSnapshot,
  deleteSnapshot,
  finalizeSnapshot,
  putObject,
  SnapshotError,
  touchSnapshot,
} from './snapshot.service.js';
import { getMasterKey } from './encryption.js';

let storageDir: string;

function file(path_: string, content: string) {
  const buf = Buffer.from(content, 'utf8');
  return { path: path_, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length, language: 'ts' };
}

function contentFor(entry: { path: string; content?: string }) {
  return Buffer.from(entry.content ?? `// content of ${entry.path}\n`, 'utf8');
}

async function makeSnapshot(paths: string[]) {
  const files = paths.map((p) => file(p, `// content of ${p}\n`));
  const { row } = await createSnapshot({ virtualKeyId: 'vk-1' }, {
    source: 'pi_local_worktree',
    repository: { display_name: 'demo' },
    manifest: { format_version: 1, files, excluded: [] },
  });
  return { row, files };
}

beforeEach(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), 'agent-snap-'));
  process.env.AGENT_SNAPSHOT_STORAGE_DIR = storageDir;
  process.env.AGENT_SNAPSHOT_MASTER_KEY = 'a'.repeat(64);
  await getMasterKey();
});

afterEach(async () => {
  delete process.env.AGENT_SNAPSHOT_STORAGE_DIR;
  delete process.env.AGENT_SNAPSHOT_MASTER_KEY;
  await rm(storageDir, { recursive: true, force: true });
});

describe('snapshot lifecycle', () => {
  it('rejects manifests containing platform-forbidden paths', async () => {
    await expect(makeSnapshot(['.env'])).rejects.toMatchObject({
      opError: { code: 'invalid_manifest' },
    });
    await expect(makeSnapshot(['id_rsa'])).rejects.toBeInstanceOf(SnapshotError);
    await expect(makeSnapshot(['nested/node_modules/pkg/index.js'])).rejects.toBeInstanceOf(SnapshotError);
  });

  it('rejects unsafe manifest paths', async () => {
    await expect(makeSnapshot(['../escape.txt'])).rejects.toMatchObject({
      opError: { code: 'invalid_manifest' },
    });
  });

  it('round-trips objects through encrypted storage and verifies hash', async () => {
    const { row, files } = await makeSnapshot(['src/a.ts', 'src/b.ts']);
    expect(row.status).toBe('uploading');

    const a = contentFor({ path: 'src/a.ts' });
    await putObject(row.id, { virtualKeyId: 'vk-1' }, 'src/a.ts', a);

    // 未在 manifest 中的文件被拒
    await expect(putObject(row.id, { virtualKeyId: 'vk-1' }, 'src/c.ts', a)).rejects.toMatchObject({
      opError: { code: 'unknown_file' },
    });
    // 内容 hash 不匹配被拒
    await expect(
      putObject(row.id, { virtualKeyId: 'vk-1' }, 'src/b.ts', Buffer.from('tampered')),
    ).rejects.toMatchObject({ opError: { code: 'hash_mismatch' } });

    // 其他 key 的属主不能访问
    await expect(
      putObject(row.id, { virtualKeyId: 'vk-2' }, 'src/a.ts', a),
    ).rejects.toMatchObject({ opError: { code: 'not_found' } });

    // 少一个文件时 finalize 报 incomplete
    await expect(finalizeSnapshot(row.id, { virtualKeyId: 'vk-1' })).rejects.toMatchObject({
      opError: { code: 'incomplete' },
    });

    await putObject(row.id, { virtualKeyId: 'vk-1' }, 'src/b.ts', contentFor({ path: 'src/b.ts' }));
    const finalized = await finalizeSnapshot(row.id, { virtualKeyId: 'vk-1' });
    expect(finalized.status).toBe('ready');

    // 落盘内容必须已加密（不含明文）
    const objectsDir = path.join(storageDir, row.id, 'objects');
    const stored = await readFile(path.join(objectsDir, `${files[0].sha256}.enc`));
    expect(stored.includes(Buffer.from('// content of src/a.ts'))).toBe(false);

    // workspace 重建后明文一致
    const ws = path.join(storageDir, 'ws');
    await buildWorkspace(row.id, ws);
    expect((await readFile(path.join(ws, 'src/a.ts'))).toString()).toContain('content of src/a.ts');
    expect((await readFile(path.join(ws, 'src/b.ts'))).toString()).toContain('content of src/b.ts');
  });

  it('buildWorkspace fails when an encrypted object is tampered', async () => {
    const { row } = await makeSnapshot(['src/a.ts']);
    await putObject(row.id, { virtualKeyId: 'vk-1' }, 'src/a.ts', contentFor({ path: 'src/a.ts' }));
    await finalizeSnapshot(row.id, { virtualKeyId: 'vk-1' });

    const objectsDir = path.join(storageDir, row.id, 'objects');
    const [name] = await readdir(objectsDir);
    const buf = await readFile(path.join(objectsDir, name));
    buf[buf.length - 1] ^= 0xff;
    const { writeFile } = await import('fs/promises');
    await writeFile(path.join(objectsDir, name), buf);

    await expect(buildWorkspace(row.id, path.join(storageDir, 'ws2'))).rejects.toBeInstanceOf(Error);
  });

  it('deleteSnapshot is idempotent and removes storage', async () => {
    const { row } = await makeSnapshot(['src/a.ts']);
    await deleteSnapshot(row.id, { virtualKeyId: 'vk-1' });
    await expect(deleteSnapshot(row.id, { virtualKeyId: 'vk-1' })).resolves.toBeUndefined();
    await expect(
      putObject(row.id, { virtualKeyId: 'vk-1' }, 'src/a.ts', contentFor({ path: 'src/a.ts' })),
    ).rejects.toMatchObject({ opError: { code: 'not_found' } });
  });

  it('reuses unchanged objects from a base snapshot without re-uploading them', async () => {
    const { row: base, files } = await makeSnapshot(['src/a.ts', 'src/b.ts']);
    for (const f of files) {
      await putObject(base.id, { virtualKeyId: 'vk-1' }, f.path, contentFor({ path: f.path }));
    }
    await finalizeSnapshot(base.id, { virtualKeyId: 'vk-1' });

    // a.ts 内容不变、b.ts 变更：只有 b.ts 需要上传
    const changed = Buffer.from('// changed src/b.ts\n');
    const next = await createSnapshot({ virtualKeyId: 'vk-1' }, {
      source: 'pi_local_worktree',
      repository: { display_name: 'demo' },
      manifest: {
        format_version: 1,
        files: [
          file('src/a.ts', '// content of src/a.ts\n'),
          { path: 'src/b.ts', sha256: createHash('sha256').update(changed).digest('hex'), size: changed.length },
        ],
        excluded: [],
      },
      base_snapshot_id: base.id,
    });

    expect(next.reuse.reused).toEqual(['src/a.ts']);
    expect(next.reuse.missing).toEqual(['src/b.ts']);

    // 复用对象已以新快照的 DEK 落盘，finish 前无需再 PUT a.ts
    await putObject(next.row.id, { virtualKeyId: 'vk-1' }, 'src/b.ts', changed);
    await finalizeSnapshot(next.row.id, { virtualKeyId: 'vk-1' });

    const ws = path.join(storageDir, 'ws-reuse');
    await buildWorkspace(next.row.id, ws);
    expect((await readFile(path.join(ws, 'src/a.ts'))).toString()).toContain('content of src/a.ts');
    expect((await readFile(path.join(ws, 'src/b.ts'))).toString()).toContain('changed src/b.ts');

    // 一快照一 DEK：新快照目录下的密文必须与 base 的不同
    const objectName = createHash('sha256').update(Buffer.from('// content of src/a.ts\n')).digest('hex');
    const baseCipher = await readFile(path.join(storageDir, base.id, 'objects', `${objectName}.enc`));
    const nextCipher = await readFile(path.join(storageDir, next.row.id, 'objects', `${objectName}.enc`));
    expect(nextCipher.equals(baseCipher)).toBe(false);
  });

  it('silently falls back to a full upload when the base snapshot is not reusable', async () => {
    const { row: base, files } = await makeSnapshot(['src/a.ts']);
    // 目标 base 仍在上传中（未 finalize）
    const next = await createSnapshot({ virtualKeyId: 'vk-1' }, {
      source: 'pi_local_worktree',
      repository: { display_name: 'demo' },
      manifest: { format_version: 1, files, excluded: [] },
      base_snapshot_id: base.id,
    });
    expect(next.reuse.reused).toEqual([]);
    expect(next.reuse.missing).toEqual(['src/a.ts']);

    // 其他虚拟密钥/不存在的 base 一律降级为全量上传，不泄露存在性
    const foreign = await createSnapshot({ virtualKeyId: 'vk-2' }, {
      source: 'pi_local_worktree',
      repository: { display_name: 'demo' },
      manifest: { format_version: 1, files, excluded: [] },
      base_snapshot_id: base.id,
    });
    expect(foreign.reuse).toEqual({ reused: [], missing: ['src/a.ts'] });

    const missing = await createSnapshot({ virtualKeyId: 'vk-1' }, {
      source: 'pi_local_worktree',
      repository: { display_name: 'demo' },
      manifest: { format_version: 1, files, excluded: [] },
      base_snapshot_id: 'snap_does_not_exist',
    });
    expect(missing.reuse).toEqual({ reused: [], missing: ['src/a.ts'] });
  });

  it('reaps pre-written reuse objects when the row insert fails', async () => {
    const { row: base, files } = await makeSnapshot(['src/a.ts']);
    for (const f of files) {
      await putObject(base.id, { virtualKeyId: 'vk-1' }, f.path, contentFor({ path: f.path }));
    }
    await finalizeSnapshot(base.id, { virtualKeyId: 'vk-1' });

    mocks.repositorySnapshotRepository.create.mockRejectedValueOnce(new Error('db down'));
    await expect(
      createSnapshot({ virtualKeyId: 'vk-1' }, {
        source: 'pi_local_worktree',
        repository: { display_name: 'demo' },
        manifest: { format_version: 1, files, excluded: [] },
        base_snapshot_id: base.id,
      }),
    ).rejects.toThrow('db down');

    // 只有 base 的目录留下；预写的复用对象目录已被回收，不会成为无主孤儿
    expect(await readdir(storageDir)).toEqual([base.id]);
  });

  it('touchSnapshot only extends expiry, never shortens it', async () => {
    const { row } = await makeSnapshot(['src/a.ts']);
    const original = row.expires_at;
    // 同一毫秒内续期不会改变到期时间，必须先推进时钟
    vi.useFakeTimers({ now: Date.now() + 60_000 });
    const renewed = await touchSnapshot(row.id);
    vi.useRealTimers();
    expect(renewed).toBeGreaterThan(original);
    expect(mocks.rows.get(row.id).expires_at).toBe(renewed);

    // 传入更早的时间不会把到期时间拉早
    await mocks.repositorySnapshotRepository.extendExpiry(row.id, original - 1_000_000);
    expect(mocks.rows.get(row.id).expires_at).toBe(renewed);
  });
});

async function snapshotApi() {
  const app = Fastify();
  onTestFinished(() => app.close());
  await app.register(agentSnapshotRoutes, { prefix: '/api/agent/snapshots' });
  return app;
}

const snapshotRoute = '/api/agent/snapshots';
const ownerHeader = { authorization: 'Bearer vk-1' };
const gzipHeaders = { ...ownerHeader, 'content-type': 'application/gzip' };
const frame = (sha256: string, bytes: Buffer) => Buffer.concat([Buffer.from(sha256, 'hex'), bytes]);

it('accepts gzip batches and original object PUTs in the same snapshot, including batch replay', async () => {
  const app = await snapshotApi();
  const paths = ['src/a.ts', 'src/b.ts', 'src/c.ts'];
  const files = paths.map((p) => file(p, `// content of ${p}\n`));
  const created = await app.inject({ method: 'POST', url: snapshotRoute, headers: ownerHeader, payload: {
    source: 'pi_local_worktree', repository: { display_name: 'api test' },
    manifest: { format_version: 1, files, excluded: [] },
  } });
  expect(created.statusCode).toBe(201);
  const { snapshot_id: id, object_bundle_format } = created.json();
  expect(object_bundle_format).toBe('sha256-gzip-v1');
  const base = `${snapshotRoute}/${id}`;
  const payload = gzipSync(Buffer.concat(files.slice(0, 2).map((entry) => frame(entry.sha256, contentFor(entry)))));
  const upload = () => app.inject({ method: 'PUT', url: `${base}/object-bundles`, headers: gzipHeaders, payload });
  expect((await upload()).statusCode).toBe(204);
  expect((await upload()).statusCode).toBe(204);
  const single = await app.inject({ method: 'PUT', url: `${base}/objects/src%2Fc.ts`,
    headers: { ...ownerHeader, 'content-type': 'application/octet-stream' }, payload: contentFor(files[2]) });
  expect(single.statusCode).toBe(204);
  const finalized = await app.inject({ method: 'POST', url: `${base}/finalize`, headers: ownerHeader });
  expect(finalized.statusCode).toBe(200);
  expect(finalized.json().status).toBe('ready');
  expect((await upload()).statusCode).toBe(409);

  const objects = path.join(storageDir, id, 'objects');
  expect((await readdir(objects)).sort()).toEqual(files.map(({ sha256 }) => `${sha256}.enc`).sort());
  expect(await readFile(path.join(objects, `${files[0].sha256}.enc`))).not.toEqual(contentFor(files[0]));
  const workspace = path.join(storageDir, 'workspace');
  await buildWorkspace(id, workspace);
  for (const entry of files) expect(await readFile(path.join(workspace, entry.path))).toEqual(contentFor(entry));
});

it('checks ownership and rejects malformed gzip or frames before publishing any objects', async () => {
  const app = await snapshotApi();
  const { row, files: [a, b] } = await makeSnapshot(['a.ts', 'b.ts']);
  const url = `${snapshotRoute}/${row.id}/object-bundles`;
  const good = frame(a.sha256, contentFor(a));
  const invalid = Buffer.from('not gzip');
  const foreign = await app.inject({ method: 'PUT', url, headers: { ...gzipHeaders, authorization: 'Bearer vk-2' }, payload: invalid });
  expect(foreign.statusCode).toBe(404);
  const wrongType = await app.inject({ method: 'PUT', url, headers: { ...ownerHeader, 'content-type': 'application/octet-stream' }, payload: invalid });
  expect(wrongType.statusCode).toBe(415);
  for (const [payload, code] of [
    [invalid, 'invalid_bundle'],
    [gzipSync(good).subarray(0, -1), 'invalid_bundle'],
    [gzipSync(Buffer.alloc(0)), 'invalid_bundle'],
    [gzipSync(Buffer.concat([good, frame(b.sha256, contentFor(b).subarray(0, -1))])), 'invalid_bundle'],
    [gzipSync(Buffer.concat([good, frame(b.sha256, Buffer.alloc(b.size, 'x'))])), 'hash_mismatch'],
    [gzipSync(Buffer.concat([good, good])), 'duplicate_file'],
    [gzipSync(Buffer.alloc(33)), 'unknown_file'],
  ] as const) {
    const response = await app.inject({ method: 'PUT', url, headers: gzipHeaders, payload });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe(code);
  }
  expect(await readdir(path.join(storageDir, row.id, 'objects'))).toEqual([]);
});

it('returns 413 at the compressed and expanded limits and accepts a maximum-sized object', async () => {
  const app = await snapshotApi();
  const bytes = Buffer.alloc(10 * 1024 * 1024, 'a');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const { row } = await createSnapshot({ virtualKeyId: 'vk-1' }, {
    source: 'pi_local_worktree', repository: { display_name: 'api test' },
    manifest: { format_version: 1, files: [{ path: 'a.ts', sha256, size: bytes.length }], excluded: [] },
  });
  const url = `${snapshotRoute}/${row.id}/object-bundles`;
  const put = (payload: Buffer) => app.inject({ method: 'PUT', url, headers: gzipHeaders, payload });
  expect((await put(Buffer.alloc(11 * 1024 * 1024 + 1))).statusCode).toBe(413);
  const tooBig = await put(gzipSync(Buffer.alloc(bytes.length + 33)));
  expect(tooBig.statusCode).toBe(413);
  expect(tooBig.json().error.code).toBe('bundle_too_large');
  expect((await put(gzipSync(frame(sha256, bytes)))).statusCode).toBe(204);
});
