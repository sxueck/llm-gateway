import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getAll: vi.fn(),
  getById: vi.fn(),
  getByKeyValue: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  rotate: vi.fn(),
  delete: vi.fn(),
  deleteBindingsByScope: vi.fn(),
  withTransaction: vi.fn(),
  modelGetById: vi.fn(),
  providerGetById: vi.fn(),
  invalidateVirtualKey: vi.fn(),
  hashKey: vi.fn(() => 'hashed'),
  maskKey: vi.fn((key: string) => (key.length <= 8 ? '***' : `***${key.slice(-4)}`)),
  txConnection: { __testTransactionConnection: true },
  // 配额两表（virtual_key_model_quotas / virtual_key_model_daily_usage）：路由模块
  // 的导入链（services/virtual-key-quota.js）会解构它们，mock 里必须有这个键。
  concurrencyGetTrend: vi.fn(),
  quotaGetAll: vi.fn(),
  quotaGetByVirtualKeyId: vi.fn(),
  quotaApplyBulk: vi.fn(),
  usageGetDayUsage: vi.fn(),
  // 个人专属密钥签发：归属用户存在性校验 + 首次绑定。
  userFindById: vi.fn(),
  userBind: vi.fn(),
}));

vi.mock('../db/index.js', () => ({
  virtualKeyDb: {
    getAll: mocks.getAll,
    getById: mocks.getById,
    getByKeyValue: mocks.getByKeyValue,
    create: mocks.create,
    update: mocks.update,
    rotate: mocks.rotate,
    delete: mocks.delete,
  },
  userDb: { findById: mocks.userFindById },
  modelDb: { getById: mocks.modelGetById },
  providerDb: { getById: mocks.providerGetById },
  virtualKeyModelQuotaDb: {
    getAll: mocks.quotaGetAll,
    getByVirtualKeyId: mocks.quotaGetByVirtualKeyId,
    applyBulk: mocks.quotaApplyBulk,
  },
  virtualKeyModelUsageDb: { getDayUsage: mocks.usageGetDayUsage },
  withTransaction: mocks.withTransaction,
}));

vi.mock('../services/redis-session-binding-store.js', () => ({
  redisSessionBindings: { context: { deleteBindingsByScope: mocks.deleteBindingsByScope } },
}));

vi.mock('../services/hot-config-cache.js', () => ({
  hotConfigCache: { invalidateVirtualKey: mocks.invalidateVirtualKey },
}));

vi.mock('../db/repositories/user-virtual-key.repository.js', () => ({
  userVirtualKeyRepository: { bind: mocks.userBind },
}));

// Keeps the config module (JWT_SECRET) out of the test process.
vi.mock('../utils/crypto.js', () => ({ hashKey: mocks.hashKey, maskKey: mocks.maskKey }));

import { virtualKeyRoutes } from './virtual-keys.js';
import { ConcurrencyTrendUnavailableError } from '../services/virtual-key-concurrency-store.js';
import type { VirtualKey } from '../types/index.js';

function makeVirtualKey(overrides: Partial<VirtualKey> = {}): VirtualKey {
  return {
    id: 'vk_1',
    key_value: 'sk-vk-1',
    key_hash: 'hashed',
    name: 'key',
    provider_id: null,
    model_id: null,
    routing_strategy: 'single',
    model_ids: null,
    routing_config: null,
    enabled: 1,
    rate_limit: null,
    max_concurrency: null,
    queue_enabled: 0,
    queue_timeout_ms: null,
    max_queue_size: null,
    cache_enabled: 0,
    disable_logging: 0,
    context_budget_tokens: null,
    image_compression_enabled: 0,
    intercept_zero_temperature: 0,
    zero_temperature_replacement: null,
    pii_protection_enabled: 0,
    context_normalization_enabled: 0,
    personal_owner_id: null,
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000,
    ...overrides,
  };
}

async function buildApp(
  user?: { userId: string; username: string },
  options: Parameters<typeof virtualKeyRoutes>[1] = { concurrencyStore: { getTrend: mocks.concurrencyGetTrend } },
) {
  const app = Fastify();
  app.decorate('authenticate', async (request: any) => {
    if (user) request.user = user;
  });
  await virtualKeyRoutes(app, options);
  return app;
}

function createPayload(overrides: Record<string, unknown> = {}) {
  return { name: 'key', keyType: 'auto', ...overrides };
}

describe('virtual key concurrency trend', () => {
  it('defaults to one hour, accepts 24 hours, and rejects unbounded periods', async () => {
    const app = await buildApp(undefined, { concurrencyStore: { getTrend: mocks.concurrencyGetTrend } });
    const startTime = Date.UTC(2026, 0, 1);
    const response = {
      intervalMs: 30_000, startTime, endTime: startTime + 119 * 30_000,
      points: [{ timestamp: startTime, active: 0, queued: 0, reportingInstances: 1 }],
    };
    mocks.concurrencyGetTrend.mockReset().mockResolvedValue(response);
    try {
      const defaultPeriod = await app.inject({ method: 'GET', url: '/concurrency/trend' });
      expect(defaultPeriod.statusCode).toBe(200);
      expect(defaultPeriod.json()).toEqual(response);
      const day = await app.inject({ method: 'GET', url: '/concurrency/trend?period=24h' });
      expect(day.statusCode).toBe(200);
      const invalid = await app.inject({ method: 'GET', url: '/concurrency/trend?period=all' });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error).toMatchObject({ code: 'validation_error', param: 'period' });
      expect(mocks.concurrencyGetTrend.mock.calls).toEqual([['1h'], ['24h']]);
    } finally {
      await app.close();
    }
  });

  it('returns real-time concurrency statistics', async () => {
    const app = await buildApp();
    try {
      const realtime = await app.inject({ method: 'GET', url: '/concurrency' });
      expect(realtime.statusCode).toBe(200);
      expect(realtime.json()).toEqual({ stats: {} });
    } finally {
      await app.close();
    }
  });

  it('returns an unavailable status instead of a disabled status when Redis is down', async () => {
    const getTrend = vi.fn().mockRejectedValue(new ConcurrencyTrendUnavailableError());
    const app = await buildApp(undefined, { concurrencyStore: { getTrend } });
    try {
      const response = await app.inject({ method: 'GET', url: '/concurrency/trend?period=24h' });
      expect(response.statusCode).toBe(503);
      expect(response.json().error).toMatchObject({ code: 'concurrency_trend_unavailable', param: null });
      expect(getTrend).toHaveBeenCalledWith('24h');
    } finally {
      await app.close();
    }
  });
});

describe('virtual key routing strategy contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockImplementation(async (vk: VirtualKey) => ({ ...vk }));
  });

  it.each(['load-balance', 'failover', 'cheapest', ''])(
    'create rejects the unsupported strategy %j without persisting',
    async (routingStrategy) => {
      const app = await buildApp();
      const res = await app.inject({
        method: 'POST',
        url: '/',
        payload: createPayload({ routingStrategy }),
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatchObject({
        type: 'invalid_request_error',
        code: 'validation_error',
        param: 'routingStrategy',
      });
      expect(mocks.create).not.toHaveBeenCalled();
    }
  );

  it.each(['single', 'default', 'price', 'throughput', 'latency'])(
    'create accepts the runtime strategy %j and persists it verbatim',
    async (routingStrategy) => {
      const app = await buildApp();
      const res = await app.inject({
        method: 'POST',
        url: '/',
        payload: createPayload({ routingStrategy }),
      });

      expect(res.statusCode).toBe(200);
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ routing_strategy: routingStrategy })
      );
      expect(res.json().virtualKey.routingStrategy).toBe(routingStrategy);
    }
  );

  it('update rejects an unsupported strategy and accepts a runtime one', async () => {
    const app = await buildApp();
    mocks.getById.mockResolvedValue(makeVirtualKey());

    const rejected = await app.inject({
      method: 'PUT',
      url: '/vk_1',
      payload: { routingStrategy: 'load-balance' },
    });
    expect(rejected.statusCode).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();

    mocks.getById.mockResolvedValueOnce(makeVirtualKey()).mockResolvedValueOnce(
      makeVirtualKey({ routing_strategy: 'price' })
    );
    const accepted = await app.inject({
      method: 'PUT',
      url: '/vk_1',
      payload: { routingStrategy: 'price' },
    });

    expect(accepted.statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('vk_1', { routing_strategy: 'price' });
    expect(accepted.json().routingStrategy).toBe('price');
  });
});

describe('virtual key zero temperature replacement fidelity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockImplementation(async (vk: VirtualKey) => ({ ...vk }));
  });

  it('create persists and returns a valid replacement of 0 instead of null', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/',
      payload: createPayload({ interceptZeroTemperature: true, zeroTemperatureReplacement: 0 }),
    });

    expect(res.statusCode).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ zero_temperature_replacement: 0 })
    );
    expect(res.json().virtualKey.zeroTemperatureReplacement).toBe(0);
  });

  it.each([
    ['numeric 0 from the driver', 0],
    ['decimal string from the driver', '0.00'],
  ])('update response keeps a stored replacement of %s', async (_label, stored) => {
    const app = await buildApp();
    mocks.getById
      .mockResolvedValueOnce(makeVirtualKey())
      .mockResolvedValueOnce(makeVirtualKey({ zero_temperature_replacement: stored as any }));

    const res = await app.inject({
      method: 'PUT',
      url: '/vk_1',
      payload: { interceptZeroTemperature: true, zeroTemperatureReplacement: 0 },
    });

    expect(res.statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('vk_1', {
      intercept_zero_temperature: 1,
      zero_temperature_replacement: 0,
    });
    expect(res.json().zeroTemperatureReplacement).toBe(0);
  });

  it('serializes an unset replacement as null', async () => {
    const app = await buildApp();
    mocks.getAll.mockResolvedValue([
      makeVirtualKey({ zero_temperature_replacement: 0 }),
      makeVirtualKey(),
    ]);

    const res = await app.inject({ method: 'GET', url: '/' });

    expect(res.statusCode).toBe(200);
    expect(res.json().virtualKeys.map((vk: any) => vk.zeroTemperatureReplacement)).toEqual([0, null]);
  });
});

// `null` is the explicit-clear signal (the same contract contextBudgetTokens already
// used): omitting a field leaves it alone, sending null unsets it.
describe('virtual key explicit-clear contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockResolvedValue(undefined);
    mocks.create.mockImplementation(async (vk: VirtualKey) => ({ ...vk }));
  });

  it('update clears an emptied rate limit instead of rejecting it', async () => {
    const app = await buildApp();
    mocks.getById
      .mockResolvedValueOnce(makeVirtualKey({ rate_limit: 60 }))
      .mockResolvedValueOnce(makeVirtualKey({ rate_limit: null }));

    const res = await app.inject({ method: 'PUT', url: '/vk_1', payload: { rateLimit: null } });

    expect(res.statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('vk_1', { rate_limit: null });
    expect(res.json().rateLimit).toBeNull();
  });

  it('update clears an emptied temperature replacement', async () => {
    const app = await buildApp();
    mocks.getById.mockResolvedValue(
      makeVirtualKey({ intercept_zero_temperature: 1, zero_temperature_replacement: '0.70' as any })
    );

    const res = await app.inject({ method: 'PUT', url: '/vk_1', payload: { zeroTemperatureReplacement: null } });

    expect(res.statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('vk_1', { zero_temperature_replacement: null });
  });

  it('create accepts a null rate limit and stores it as unlimited', async () => {
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST',
      url: '/',
      payload: createPayload({ rateLimit: null }),
    });

    expect(res.statusCode).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ rate_limit: null }));
  });

  it('re-binding models drops the legacy model_id pin that outranks model_ids at runtime', async () => {
    const app = await buildApp();
    mocks.getById.mockResolvedValue(makeVirtualKey({ model_id: 'm_legacy', model_ids: '["m_legacy"]' }));
    mocks.modelGetById.mockResolvedValue({ id: 'm_b', name: 'B', model_identifier: 'b' } as any);

    const res = await app.inject({ method: 'PUT', url: '/vk_1', payload: { modelIds: ['m_b'] } });

    expect(res.statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('vk_1', {
      model_ids: JSON.stringify(['m_b']),
      model_id: null,
    });
  });

  it('keeps an untouched model_id pin when the re-bound list still contains it', async () => {
    const app = await buildApp();
    mocks.getById.mockResolvedValue(makeVirtualKey({ model_id: 'm_legacy', model_ids: '["m_legacy"]' }));
    mocks.modelGetById.mockResolvedValue({ id: 'm_legacy', name: 'Legacy', model_identifier: 'legacy' } as any);

    const res = await app.inject({ method: 'PUT', url: '/vk_1', payload: { modelIds: ['m_legacy'] } });

    expect(res.statusCode).toBe(200);
    // Exact-object match: a cleared pin here would silently turn the key's runtime
    // override into name matching (model-resolver) and break existing clients.
    expect(mocks.update).toHaveBeenCalledWith('vk_1', { model_ids: JSON.stringify(['m_legacy']) });
  });

  it('keeps an explicitly supplied model_id over the auto-clear', async () => {
    const app = await buildApp();
    mocks.getById.mockResolvedValue(makeVirtualKey({ model_id: 'm_legacy' }));
    mocks.modelGetById
      .mockResolvedValueOnce({ id: 'm_pin', name: 'Pin', model_identifier: 'pin' } as any)
      .mockResolvedValueOnce({ id: 'm_b', name: 'B', model_identifier: 'b' } as any)
      .mockResolvedValue({ id: 'm_b', name: 'B', model_identifier: 'b' } as any);

    const res = await app.inject({
      method: 'PUT',
      url: '/vk_1',
      payload: { modelIds: ['m_b'], modelId: 'm_pin' },
    });

    expect(res.statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('vk_1', {
      model_id: 'm_pin',
      model_ids: JSON.stringify(['m_b']),
    });
  });

  it('update clears the legacy pin on its own without looking the model up', async () => {
    const app = await buildApp();
    mocks.getById.mockResolvedValue(makeVirtualKey({ model_id: 'm_legacy' }));

    const res = await app.inject({ method: 'PUT', url: '/vk_1', payload: { modelId: null } });

    expect(res.statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('vk_1', { model_id: null });
    expect(mocks.modelGetById).not.toHaveBeenCalled();
  });

  it('a status-only toggle never touches the binding columns', async () => {
    const app = await buildApp();
    mocks.getById.mockResolvedValue(makeVirtualKey({ model_id: 'm_legacy' }));

    const res = await app.inject({ method: 'PUT', url: '/vk_1', payload: { enabled: false } });

    expect(res.statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('vk_1', { enabled: 0 });
  });

  it('rejects an empty model binding list without persisting', async () => {
    const app = await buildApp();
    mocks.getById.mockResolvedValue(makeVirtualKey({ model_id: 'm_legacy' }));

    const res = await app.inject({ method: 'PUT', url: '/vk_1', payload: { modelIds: [] } });

    expect(res.statusCode).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe('virtual key plaintext exposure surface', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAll.mockResolvedValue([makeVirtualKey({ key_value: 'vk_plain_secret_value_1234' })]);
    mocks.getById.mockResolvedValue(makeVirtualKey({ key_value: 'vk_plain_secret_value_1234' }));
    mocks.create.mockImplementation(async (vk: VirtualKey) => ({ ...vk }));
  });

  it('returns the stored keyValue in the authenticated list response', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/' });

    expect(res.statusCode).toBe(200);
    expect(res.json().virtualKeys[0].keyValue).toBe('vk_plain_secret_value_1234');
  });

  it('returns the stored keyValue in the authenticated detail response', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/vk_1' });

    expect(res.statusCode).toBe(200);
    expect(res.json().keyValue).toBe('vk_plain_secret_value_1234');
  });

  it('create returns the plaintext separately and masks it inside virtualKey', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/',
      payload: createPayload(),
    });

    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.keyValue).toMatch(/^vk_/);
    expect(json.virtualKey.keyValue).toBe(`***${json.keyValue.slice(-4)}`);
  });
});

describe('virtual key duplicate-key races', () => {
  const duplicateEntry = () => Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getById.mockResolvedValue(makeVirtualKey());
    mocks.getByKeyValue.mockResolvedValue(undefined);
  });

  it('create maps a UNIQUE race to 400 instead of a raw 500', async () => {
    mocks.create.mockRejectedValueOnce(duplicateEntry());
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST',
      url: '/',
      payload: createPayload({ keyType: 'custom', customKey: 'sk-raced-key-value' }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('密钥值已存在');
  });

  it('rotate maps a UNIQUE race to 400 instead of a raw 500', async () => {
    mocks.rotate.mockRejectedValueOnce(duplicateEntry());
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST',
      url: '/vk_1/rotate',
      payload: { keyType: 'custom', customKey: 'sk-raced-key-value' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('密钥值已存在');
  });

  it('other database failures still propagate as 500', async () => {
    mocks.rotate.mockRejectedValueOnce(new Error('connection lost'));
    const app = await buildApp();

    const res = await app.inject({
      method: 'POST',
      url: '/vk_1/rotate',
      payload: { keyType: 'auto' },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json().error).toMatchObject({ type: 'internal_error' });
  });
});

describe('virtual key deletion transactionality', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getById.mockResolvedValue(makeVirtualKey());
    mocks.withTransaction.mockImplementation(async (operation: any) => operation(mocks.txConnection));
  });

  it('invalidates the Redis session scope during the key deletion transaction', async () => {
    const app = await buildApp();

    const res = await app.inject({ method: 'DELETE', url: '/vk_1' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true });
    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.delete).toHaveBeenCalledWith('vk_1', mocks.txConnection);
    expect(mocks.deleteBindingsByScope).toHaveBeenCalledWith('vk_1');
    // 配额行由 virtual_keys 的 FK ON DELETE CASCADE 回收。
    expect(mocks.quotaApplyBulk).not.toHaveBeenCalled();
    expect(mocks.quotaGetByVirtualKeyId).not.toHaveBeenCalled();
    // Cache invalidation happens after the commit, not inside the transaction.
    expect(mocks.invalidateVirtualKey).toHaveBeenCalledWith('sk-vk-1');
  });

  it('does not complete the transaction or invalidate the cache if binding invalidation fails', async () => {
    mocks.deleteBindingsByScope.mockRejectedValueOnce(new Error('Redis unavailable'));
    const complete = vi.fn();
    mocks.withTransaction.mockImplementationOnce(async (operation: any) => {
      await operation(mocks.txConnection);
      complete();
    });
    const app = await buildApp();

    const res = await app.inject({ method: 'DELETE', url: '/vk_1' });

    expect(res.statusCode).toBe(500);
    expect(mocks.deleteBindingsByScope).toHaveBeenCalledWith('vk_1');
    expect(complete).not.toHaveBeenCalled();
    expect(mocks.invalidateVirtualKey).not.toHaveBeenCalled();
  });

  it('propagates transaction failure as 500 without partial writes', async () => {
    mocks.withTransaction.mockRejectedValueOnce(new Error('rollback'));
    const app = await buildApp();

    const res = await app.inject({ method: 'DELETE', url: '/vk_1' });

    expect(res.statusCode).toBe(500);
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(mocks.deleteBindingsByScope).not.toHaveBeenCalled();
  });
});

describe('virtual key quota periods', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getById.mockResolvedValue(makeVirtualKey());
    mocks.quotaApplyBulk.mockResolvedValue(undefined);
    mocks.quotaGetByVirtualKeyId.mockResolvedValue([{ model: 'm', limitMillions: 1, weeklyLimitMillions: 5 }]);
    mocks.usageGetDayUsage.mockResolvedValue({ consumedTokens: 10, requestCount: 1 });
  });

  it('writes weekly quota without replacing the daily quota', async () => {
    const app = await buildApp();
    const response = await app.inject({ method: 'PUT', url: '/quotas/bulk', payload: { virtualKeyIds: ['vk_1'], period: 'weekly', quotas: [{ model: 'm', limitMillions: 2 }] } });
    expect(response.statusCode).toBe(200);
    expect(mocks.quotaApplyBulk).toHaveBeenCalledWith(['vk_1'], [{ model: 'm', limitMillions: undefined, weeklyLimitMillions: 2 }]);
    await app.close();
  });

  it('returns the selected weekly quota and summed usage', async () => {
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/quotas?virtualKeyId=vk_1&period=weekly' });
    expect(response.statusCode).toBe(200);
    const entry = response.json().quotas[0];
    expect(entry).toMatchObject({ model: 'm', limitMillions: 5 });
    expect(entry.usedTokens).toBe(entry.requestCount * 10);
    expect(entry.requestCount).toBeGreaterThanOrEqual(1);
    await app.close();
  });
});

// 个人专属密钥：归属只在创建自动生成的新密钥时指定，签发 = 建钥 + 首次绑定
// 同事务；之后任何入口（PUT / rotate）都改不了归属。
describe('virtual key personal issuance', () => {
  const admin = { userId: 'admin_1', username: 'admin' };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockImplementation(async (vk: VirtualKey) => ({ ...vk }));
    mocks.userBind.mockResolvedValue({ bound: [], alreadyBound: [] });
    mocks.withTransaction.mockImplementation(async (operation: any) => operation(mocks.txConnection));
  });

  it('issues an auto-generated key owned by the user and binds it on the same connection', async () => {
    mocks.userFindById.mockResolvedValue({ id: 'u1', username: 'alice' });
    const app = await buildApp(admin);

    const res = await app.inject({
      method: 'POST',
      url: '/',
      payload: createPayload({ personalOwnerId: ' u1 ' }),
    });

    expect(res.statusCode).toBe(200);
    expect(mocks.userFindById).toHaveBeenCalledWith('u1');
    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);
    const [newKey, connection] = mocks.create.mock.calls[0];
    expect(connection).toBe(mocks.txConnection);
    expect(newKey).toMatchObject({ personal_owner_id: 'u1' });
    expect(mocks.userBind).toHaveBeenCalledWith('u1', [newKey.id], mocks.txConnection);
    expect(res.json().virtualKey.personalOwnerId).toBe('u1');
    expect(res.json().keyValue).toMatch(/^vk_/);
  });

  it('creates a shared key outside any transaction when no owner is selected', async () => {
    for (const personalOwnerId of [undefined, null]) {
      vi.clearAllMocks();
      mocks.create.mockImplementation(async (vk: VirtualKey) => ({ ...vk }));
      const app = await buildApp(admin);

      const res = await app.inject({
        method: 'POST',
        url: '/',
        payload: createPayload({ personalOwnerId }),
      });

      expect(res.statusCode).toBe(200);
      expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ personal_owner_id: null }));
      expect(mocks.withTransaction).not.toHaveBeenCalled();
      expect(mocks.userBind).not.toHaveBeenCalled();
      expect(mocks.userFindById).not.toHaveBeenCalled();
      expect(res.json().virtualKey.personalOwnerId).toBeNull();
    }
  });

  it('refuses an owner on a custom key value before any lookup or write', async () => {
    const app = await buildApp(admin);

    const res = await app.inject({
      method: 'POST',
      url: '/',
      payload: createPayload({ keyType: 'custom', customKey: 'sk-hand-picked-value', personalOwnerId: 'u1' }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('个人专属密钥仅支持自动生成密钥值');
    expect(mocks.userFindById).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();
  });

  it('rejects an owner that does not exist without creating the key', async () => {
    mocks.userFindById.mockResolvedValue(undefined);
    const app = await buildApp(admin);

    const res = await app.inject({ method: 'POST', url: '/', payload: createPayload({ personalOwnerId: 'ghost' }) });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('用户不存在');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.withTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['non-string', 42],
  ])('rejects an %s owner id as a validation error', async (_label, personalOwnerId) => {
    const app = await buildApp(admin);

    const res = await app.inject({ method: 'POST', url: '/', payload: createPayload({ personalOwnerId }) });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({
      type: 'invalid_request_error',
      code: 'validation_error',
      param: 'personalOwnerId',
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('propagates a failed first binding as 500 instead of reporting an issued key', async () => {
    mocks.userFindById.mockResolvedValue({ id: 'u1', username: 'alice' });
    mocks.userBind.mockRejectedValueOnce(new Error('insert failed'));
    const app = await buildApp(admin);

    const res = await app.inject({ method: 'POST', url: '/', payload: createPayload({ personalOwnerId: 'u1' }) });

    // 真实 withTransaction 会把建钥一并回滚，不会留下已归属却未绑定的密钥。
    expect(res.statusCode).toBe(500);
    expect(res.json()).not.toHaveProperty('virtualKey');
  });

  it('never lets update or rotate rewrite the owner', async () => {
    const personal = makeVirtualKey({ personal_owner_id: 'u1' });
    mocks.getById.mockResolvedValue(personal);
    mocks.rotate.mockResolvedValue(personal);
    const app = await buildApp(admin);

    const update = await app.inject({ method: 'PUT', url: '/vk_1', payload: { personalOwnerId: 'u2' } });

    expect(update.statusCode).toBe(200);
    // 精确匹配：personalOwnerId 到不了仓库层（zod 剥离未知键），只剩空更新。
    expect(mocks.update).toHaveBeenCalledWith('vk_1', {});
    expect(update.json().personalOwnerId).toBe('u1');

    const rotate = await app.inject({
      method: 'POST',
      url: '/vk_1/rotate',
      payload: { keyType: 'auto', personalOwnerId: 'u2' },
    });

    expect(rotate.statusCode).toBe(200);
    // 轮换只换密钥值：归属与绑定都留在原处。
    expect(mocks.rotate).toHaveBeenCalledWith('vk_1', expect.stringMatching(/^vk_/), 'hashed');
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it('exposes the owner on list and detail responses', async () => {
    mocks.getAll.mockResolvedValue([makeVirtualKey({ personal_owner_id: 'u1' }), makeVirtualKey({ id: 'vk_2' })]);
    mocks.getById.mockResolvedValue(makeVirtualKey({ personal_owner_id: 'u1' }));
    const app = await buildApp();

    const list = await app.inject({ method: 'GET', url: '/' });
    expect(list.json().virtualKeys.map((vk: any) => vk.personalOwnerId)).toEqual(['u1', null]);

    const detail = await app.inject({ method: 'GET', url: '/vk_1' });
    expect(detail.json().personalOwnerId).toBe('u1');
  });

  it('refuses to rotate a personal key to a custom value', async () => {
    mocks.getById.mockResolvedValue(makeVirtualKey({ personal_owner_id: 'u1' }));
    const app = await buildApp(admin);

    const res = await app.inject({
      method: 'POST',
      url: '/vk_1/rotate',
      payload: { keyType: 'custom', customKey: 'sk-hand-picked-value' },
    });

    // 与签发同一条理由：自选密钥值无法保证只有归属用户持有。
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('个人专属密钥仅支持自动生成密钥值');
    expect(mocks.rotate).not.toHaveBeenCalled();
  });

  it('stores only the canonical owner id returned by the user lookup', async () => {
    // utf8mb4_unicode_ci 下 findById('u1') 可能命中 'U1' 行；写入归属必须用库里的
    // 规范拼写，否则 bind 的归属比对会被大小写差异绕过。
    mocks.userFindById.mockResolvedValue({ id: 'U1', username: 'alice' });
    const app = await buildApp(admin);

    const res = await app.inject({ method: 'POST', url: '/', payload: createPayload({ personalOwnerId: 'u1' }) });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('用户不存在');
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
