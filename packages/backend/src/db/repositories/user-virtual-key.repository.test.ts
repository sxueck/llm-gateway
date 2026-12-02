import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolConnection } from 'mysql2/promise';

const mocks = vi.hoisted(() => {
  const connection = {
    query: vi.fn(),
    beginTransaction: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    release: vi.fn(),
  };
  return {
    connection,
    getConnection: vi.fn(async () => connection),
  };
});

vi.mock('../connection.js', () => ({
  getDatabase: () => ({ getConnection: mocks.getConnection }),
}));

import {
  InvalidVirtualKeyBindingError,
  PersonalKeyBindingError,
  userVirtualKeyRepository,
} from './user-virtual-key.repository.js';

type OwnedKey = { id: string; personal_owner_id: string | null };

/** 让归属查询返回给定密钥行；既有绑定查询默认为空。 */
function givenKeys(keys: OwnedKey[], bound: string[] = []) {
  mocks.connection.query.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM virtual_keys')) return [keys];
    if (sql.includes('SELECT virtual_key_id FROM user_virtual_keys')) {
      return [bound.map((virtual_key_id) => ({ virtual_key_id }))];
    }
    return [[]];
  });
}

function issuedSql(): string[] {
  return mocks.connection.query.mock.calls.map(([sql]) => String(sql));
}

/** 只认写语句：归属校验的 SELECT … FOR UPDATE 也带 UPDATE 字样。 */
function issuedWrites(): string[] {
  return issuedSql().filter((sql) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql));
}

describe('userVirtualKeyRepository.bind ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.query.mockReset();
    mocks.connection.query.mockResolvedValue([[]]);
  });

  it('lets the owner bind (or re-bind) their own personal key', async () => {
    givenKeys([{ id: 'vk_personal', personal_owner_id: 'u1' }]);

    const result = await userVirtualKeyRepository.bind('u1', ['vk_personal']);

    expect(result).toEqual({ bound: ['vk_personal'], alreadyBound: [] });
    expect(issuedWrites().filter((sql) => sql.includes('INSERT INTO user_virtual_keys'))).toHaveLength(1);
    expect(mocks.connection.commit).toHaveBeenCalledTimes(1);
    expect(mocks.connection.rollback).not.toHaveBeenCalled();
  });

  it('still binds shared keys (personal_owner_id NULL) to anyone', async () => {
    givenKeys([{ id: 'vk_shared', personal_owner_id: null }]);

    const result = await userVirtualKeyRepository.bind('u2', ['vk_shared']);

    expect(result).toEqual({ bound: ['vk_shared'], alreadyBound: [] });
    expect(mocks.connection.commit).toHaveBeenCalledTimes(1);
  });

  it('refuses to hand a personal key to another user and writes nothing', async () => {
    givenKeys([{ id: 'vk_personal', personal_owner_id: 'u1' }]);

    const error = await userVirtualKeyRepository.bind('u2', ['vk_personal']).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PersonalKeyBindingError);
    expect(error).toBeInstanceOf(Error);
    const bindingError = error as PersonalKeyBindingError;
    expect(bindingError.name).toBe('PersonalKeyBindingError');
    expect(bindingError.code).toBe('personal_key_binding_forbidden');
    expect(bindingError.userId).toBe('u2');
    expect(bindingError.virtualKeyIds).toEqual(['vk_personal']);
    expect(bindingError.message).toContain('vk_personal');

    // 校验与写入同事务：被拒绝时没有任何写入，连接回滚后归还。
    expect(issuedWrites()).toEqual([]);
    expect(mocks.connection.rollback).toHaveBeenCalledTimes(1);
    expect(mocks.connection.commit).not.toHaveBeenCalled();
    expect(mocks.connection.release).toHaveBeenCalledTimes(1);
  });

  it('rejects the whole request when only part of it belongs to someone else', async () => {
    givenKeys([
      { id: 'vk_shared', personal_owner_id: null },
      { id: 'vk_personal', personal_owner_id: 'u1' },
    ]);

    await expect(
      userVirtualKeyRepository.bind('u2', ['vk_shared', 'vk_personal']),
    ).rejects.toMatchObject({ virtualKeyIds: ['vk_personal'] });

    // 原子性：共享密钥也不能只绑一半。
    expect(issuedWrites()).toEqual([]);
    expect(mocks.connection.rollback).toHaveBeenCalledTimes(1);
  });

  it('locks the key rows before checking ownership and reports idempotent replays', async () => {
    givenKeys([{ id: 'vk_personal', personal_owner_id: 'u1' }], ['vk_personal']);

    const result = await userVirtualKeyRepository.bind('u1', ['vk_personal', 'vk_personal']);

    expect(result).toEqual({ bound: [], alreadyBound: ['vk_personal'] });
    const [lockSql, lockParams] = mocks.connection.query.mock.calls[0];
    expect(String(lockSql)).toContain('FOR UPDATE');
    expect(lockParams).toEqual(['vk_personal']);
    expect(issuedWrites()).toEqual([]);
  });

  it('authorizes the locked row, so a case-variant id cannot slip past ownership', async () => {
    // utf8mb4_unicode_ci 下 WHERE id IN ('VK_Personal') 命中 vk_personal 行；
    // 归属必须按加锁行判定，而不是按客户端拼写的精确查找。
    givenKeys([{ id: 'vk_personal', personal_owner_id: 'u1' }]);

    await expect(userVirtualKeyRepository.bind('u2', ['VK_Personal'])).rejects.toMatchObject({
      virtualKeyIds: ['vk_personal'],
    });

    expect(issuedWrites()).toEqual([]);
    expect(mocks.connection.rollback).toHaveBeenCalledTimes(1);
  });

  it('rejects a request naming a missing key or case-variant duplicate with InvalidVirtualKeyBindingError', async () => {
    givenKeys([]);

    const error = await userVirtualKeyRepository.bind('u1', ['vk_ghost']).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InvalidVirtualKeyBindingError);
    expect(error).not.toBeInstanceOf(PersonalKeyBindingError);
    expect((error as InvalidVirtualKeyBindingError).code).toBe('invalid_virtual_key_binding');
    expect(issuedWrites()).toEqual([]);
    expect(mocks.connection.rollback).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    givenKeys([{ id: 'vk_1', personal_owner_id: null }]);
    const duplicateError = await userVirtualKeyRepository.bind('u1', ['vk_1', 'VK_1']).catch((e: unknown) => e);
    expect(duplicateError).toBeInstanceOf(InvalidVirtualKeyBindingError);
    expect(issuedWrites()).toEqual([]);
    expect(mocks.connection.rollback).toHaveBeenCalledTimes(1);
  });

  it("joins the caller's transaction without opening its own", async () => {
    const caller = { query: vi.fn().mockResolvedValueOnce([[{ id: 'vk_personal', personal_owner_id: 'u1' }]]).mockResolvedValue([[]]) } as unknown as PoolConnection;

    const result = await userVirtualKeyRepository.bind('u1', ['vk_personal'], caller);

    expect(result).toEqual({ bound: ['vk_personal'], alreadyBound: [] });
    // 锁读、既有绑定读、INSERT 三步全部走调用方连接。
    expect(caller.query).toHaveBeenCalledTimes(3);
    expect(mocks.getConnection).not.toHaveBeenCalled();
    expect(mocks.connection.beginTransaction).not.toHaveBeenCalled();
    expect(mocks.connection.commit).not.toHaveBeenCalled();
  });

  it('does not touch the database for an empty request', async () => {
    const result = await userVirtualKeyRepository.bind('u1', []);

    expect(result).toEqual({ bound: [], alreadyBound: [] });
    expect(mocks.getConnection).not.toHaveBeenCalled();
  });

  it('propagates database failures after rolling back', async () => {
    mocks.connection.query
      .mockResolvedValueOnce([[{ id: 'vk_shared', personal_owner_id: null }]])
      .mockRejectedValueOnce(new Error('connection lost'));

    await expect(userVirtualKeyRepository.bind('u1', ['vk_shared'])).rejects.toThrow('connection lost');

    expect(mocks.connection.rollback).toHaveBeenCalledTimes(1);
    expect(mocks.connection.commit).not.toHaveBeenCalled();
    expect(mocks.connection.release).toHaveBeenCalledTimes(1);
  });
});

describe('userVirtualKeyRepository.getVirtualKeysByUserId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.query.mockResolvedValue([[]]);
  });

  it('selects the whole key row so personal_owner_id reaches the serializer', async () => {
    await userVirtualKeyRepository.getVirtualKeysByUserId('u1');

    const [sql, params] = mocks.connection.query.mock.calls[0];
    expect(sql).toContain('SELECT vk.*, uvk.created_at AS bound_at');
    expect(sql).toContain('INNER JOIN virtual_keys vk ON vk.id = uvk.virtual_key_id');
    // 只带出归属一致的绑定：专属密钥绑给非归属用户的残留行不进用户视角。
    expect(sql).toContain('(vk.personal_owner_id IS NULL OR vk.personal_owner_id = uvk.user_id)');
    expect(params).toEqual(['u1']);
  });
});
