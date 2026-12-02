import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const state: { users: any[]; keys: any[]; bindings: any[]; sql: string[] } = { users: [], keys: [], bindings: [], sql: [] };
  const connection = {
    beginTransaction: vi.fn(async () => {}), commit: vi.fn(async () => {}), rollback: vi.fn(async () => {}), release: vi.fn(),
    query: vi.fn(async (sql: string) => {
      state.sql.push(sql);
      if (sql.startsWith('SELECT id FROM users')) return [state.users, []];
      if (sql.startsWith('SELECT id, personal_owner_id')) return [state.keys, []];
      if (sql.startsWith('SELECT user_id, virtual_key_id')) return [state.bindings, []];
      return [[], []];
    }),
  };
  return { state, connection };
});
vi.mock('../db/index.js', () => ({ getPool: () => ({ getConnection: async () => mocks.connection }) }));
vi.mock('../db/backup.js', () => ({ backupDb: {}, restoreDb: {} }));
vi.mock('./s3-storage.js', () => ({ getS3Service: () => ({}) }));
vi.mock('./backup-service.js', () => ({ BackupService: class {} }));
vi.mock('./hot-config-cache.js', () => ({ hotConfigCache: {} }));
vi.mock('./runtime-system-config-cache.js', () => ({ runtimeSystemConfigCache: {} }));
vi.mock('./reasoning-effort-suffixes.js', () => ({ reasoningEffortSuffixesCache: {} }));
vi.mock('./anti-bot.js', () => ({ antiBotService: {} }));
vi.mock('./request-header-forwarding.js', () => ({ requestHeaderForwardingService: {} }));
vi.mock('./upstream-ssl-config.js', () => ({ upstreamSslConfigService: {} }));
import { RestoreService } from './restore-service.js';

function data(table: string, rows: any[]) { return { table, rows, columns: rows.length ? Object.keys(rows[0]) : [] }; }
function run(type: 'full' | 'partial', tables: ReturnType<typeof data>[]) {
  return (new RestoreService() as any).runTransactionalRestore(type, tables);
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.users = [{ id: 'u1' }, { id: 'u2' }];
  mocks.state.keys = [{ id: 'k1', personal_owner_id: 'u1' }];
  mocks.state.bindings = [{ user_id: 'u1', virtual_key_id: 'k1' }];
  mocks.state.sql = [];
});

describe('system restore ownership', () => {
  it('restores personal keys and bindings in dependency order', async () => {
    await run('full', [data('users', [{ id: 'u1' }]), data('virtual_keys', [{ id: 'k1', personal_owner_id: 'u1' }]), data('user_virtual_keys', [{ user_id: 'u1', virtual_key_id: 'k1' }])]);
    const sql = mocks.state.sql;
    expect(sql.indexOf('DELETE FROM `user_virtual_keys`')).toBeLessThan(sql.indexOf('DELETE FROM `virtual_keys`'));
    expect(sql.indexOf('DELETE FROM `virtual_keys`')).toBeLessThan(sql.indexOf('DELETE FROM `users`'));
    expect(sql.findIndex(s => s.startsWith('INSERT INTO `users`'))).toBeLessThan(sql.findIndex(s => s.startsWith('INSERT INTO `virtual_keys`')));
    expect(sql.findIndex(s => s.startsWith('INSERT INTO `virtual_keys`'))).toBeLessThan(sql.findIndex(s => s.startsWith('INSERT INTO `user_virtual_keys`')));
    expect(mocks.connection.commit).toHaveBeenCalled();
  });
  it('writes referenced keys before log rows and lets MySQL generate total_tokens', async () => {
    await run('full', [data('api_requests', [{ id: 'r', virtual_key_id: 'k1', total_tokens: 3 }]), data('virtual_keys', [{ id: 'k1', personal_owner_id: 'u1' }])]);
    const inserts = mocks.state.sql.filter(s => s.startsWith('INSERT'));
    expect(inserts[0]).toContain('`virtual_keys`');
    expect(inserts[1]).toContain('`api_requests`');
    expect(inserts[1]).not.toContain('total_tokens');
  });
  it('refuses to cascade-delete payloads absent from a log archive', async () => {
    mocks.connection.query.mockResolvedValueOnce([[{ request_id: 'r1' }], []]);
    await expect(run('full', [data('api_requests', [])])).rejects.toThrow(/discard retained request payloads/);
    expect(mocks.state.sql.some(s => /^(DELETE|INSERT)/.test(s))).toBe(false);
  });
  it('rejects losing an immutable owner, dangling owner and conflicting binding before writes', async () => {
    for (const tables of [
      [data('virtual_keys', [{ id: 'k1' }])],
      [data('virtual_keys', [{ id: 'k2', personal_owner_id: 'missing' }])],
      [data('user_virtual_keys', [{ user_id: 'u2', virtual_key_id: 'k1' }])],
    ]) {
      mocks.state.sql = [];
      await expect(run('full', tables)).rejects.toThrow();
      expect(mocks.state.sql.some(s => /^(DELETE|INSERT)/.test(s))).toBe(false);
    }
  });
  it('clears bindings for old full archives and refuses ambiguous partial restores', async () => {
    mocks.state.keys = [{ id: 'k1', personal_owner_id: null }];
    await run('full', [data('users', [{ id: 'u1' }]), data('virtual_keys', [{ id: 'k1' }])]);
    expect(mocks.state.sql).toContain('DELETE FROM `user_virtual_keys`');
    mocks.state.sql = [];
    await expect(run('partial', [data('virtual_keys', [{ id: 'k1' }])])).rejects.toThrow(/retain bindings/);
    expect(mocks.state.sql.some(s => /^(DELETE|INSERT)/.test(s))).toBe(false);
    mocks.state.keys[0].personal_owner_id = 'u1';
    await expect(run('partial', [data('users', [{ id: 'u1' }])])).rejects.toThrow(/Partial restore/);
  });

  it('refuses to cascade-delete retained quota configs or daily usage on full virtual_keys restore', async () => {
    const baseImpl = mocks.connection.query.getMockImplementation()!;
    try {
      mocks.connection.query.mockImplementation(async (sql: string) => {
        mocks.state.sql.push(sql);
        if (sql.startsWith('SELECT id FROM users')) return [mocks.state.users, []];
        if (sql.startsWith('SELECT id, personal_owner_id')) return [[], []];
        if (sql.startsWith('SELECT user_id, virtual_key_id')) return [[], []];
        if (sql.includes('FROM virtual_key_model_quotas')) return [[{ virtual_key_id: 'k1' }], []];
        return [[], []];
      });
      await expect(run('full', [data('virtual_keys', [{ id: 'k1' }])])).rejects.toThrow(/discard retained quota/);
      expect(mocks.state.sql.some(s => /^(DELETE|INSERT)/.test(s))).toBe(false);

      mocks.state.sql = [];
      mocks.connection.query.mockImplementation(async (sql: string) => {
        mocks.state.sql.push(sql);
        if (sql.startsWith('SELECT id FROM users')) return [mocks.state.users, []];
        if (sql.startsWith('SELECT id, personal_owner_id')) return [[], []];
        if (sql.startsWith('SELECT user_id, virtual_key_id')) return [[], []];
        if (sql.includes('FROM virtual_key_model_daily_usage')) return [[{ virtual_key_id: 'k1' }], []];
        return [[], []];
      });
      await expect(run('full', [data('virtual_keys', [{ id: 'k1' }])])).rejects.toThrow(/discard retained quota/);
      expect(mocks.state.sql.some(s => /^(DELETE|INSERT)/.test(s))).toBe(false);
    } finally {
      mocks.connection.query.mockImplementation(baseImpl);
    }
  });

  it('rejects changing immutable personal owner even when archive key id differs in case', async () => {
    await expect(run('full', [data('virtual_keys', [{ id: 'K1', personal_owner_id: null }])]) )
      .rejects.toThrow('Cannot change immutable personal owner during restore');
    expect(mocks.state.sql.some(s => /^(DELETE|INSERT)/.test(s))).toBe(false);
  });
});
