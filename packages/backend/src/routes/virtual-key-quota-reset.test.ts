import { randomBytes } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import jwt from '@fastify/jwt';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VirtualKeyModelUsageTotals, VirtualKeyQuotaPeriod } from '../db/repositories/virtual-key-quota.repository.js';

const db = vi.hoisted(() => ({
  getKey: vi.fn(),
  getLimits: vi.fn(),
  getAllLimits: vi.fn(),
  getUsage: vi.fn(),
  getDayTotals: vi.fn(),
  write: vi.fn(),
  reset: vi.fn(),
  prune: vi.fn(),
}));

vi.mock('../db/index.js', () => ({
  userDb: { findById: async (id: string) => ({ role: id === 'operator' ? 'admin' : 'user' }) },
  virtualKeyDb: { getById: db.getKey },
  virtualKeyModelQuotaDb: { getByVirtualKeyId: db.getLimits, getAll: db.getAllLimits },
  virtualKeyModelUsageDb: {
    getDayUsage: db.getUsage,
    getDayTotals: db.getDayTotals,
    addUsage: db.write,
    resetUsage: db.reset,
    deleteBefore: db.prune,
  },
}));
vi.mock('../services/hot-config-cache.js', () => ({ hotConfigCache: {} }));
vi.mock('../utils/crypto.js', () => ({ hashKey: vi.fn(), maskKey: vi.fn() }));
vi.mock('../services/gateway-timezone.js', () => ({ gatewayTimezone: { get: () => 'Asia/Shanghai' } }));

import { isAdminPath, requireAdmin } from '../services/admin-authorization.js';
import { virtualKeyQuota } from '../services/virtual-key-quota.js';
import { virtualKeyRoutes } from './virtual-keys.js';

const prefix = '/api/admin/virtual-keys';
const monday = '2026-06-01';
const wednesday = '2026-06-03';
const now = Date.parse(`${wednesday}T12:00:00+08:00`);
const baseRequest = { virtualKeyId: 'k1', model: 'primary', period: 'daily' };

function totals(consumedTokens = 0, requestCount = 0): VirtualKeyModelUsageTotals {
  return { consumedTokens, requestCount, dailyResetTokens: 0, dailyResetRequests: 0, weeklyResetTokens: 0, weeklyResetRequests: 0 };
}

describe('admin model quota usage reset', () => {
  let app: FastifyInstance;
  const data = new Map<string, VirtualKeyModelUsageTotals>();
  const usageKey = (day: string, key: string, model: string) => `${day}|${key}|${model}`;
  const quotaRows = [
    { virtualKeyId: 'k1', model: 'primary', limitMillions: 1, weeklyLimitMillions: 2 },
    { virtualKeyId: 'k1', model: 'other', limitMillions: 3, weeklyLimitMillions: null },
  ];

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    data.clear();
    data.set(usageKey(monday, 'k1', 'primary'), totals(600_000, 2));
    data.set(usageKey(wednesday, 'k1', 'primary'), totals(1_100_000, 3));
    data.set(usageKey(wednesday, 'k1', 'other'), totals(125_000, 1));
    db.getKey.mockImplementation((key: string) => key === 'k1' ? { id: key } : undefined);
    db.getLimits.mockImplementation((key: string) => quotaRows.filter((row) => row.virtualKeyId === key));
    db.getAllLimits.mockResolvedValue(quotaRows);
    db.getUsage.mockImplementation((key: string, model: string, day: string) => data.get(usageKey(day, key, model)) ?? totals());
    db.getDayTotals.mockImplementation((day: string) => [...data].flatMap(([key, value]) => {
      const [usageDate, virtualKeyId, model] = key.split('|');
      return usageDate === day ? [{ virtualKeyId, model, ...value }] : [];
    }));
    db.write.mockImplementation(async (deltas) => {
      for (const delta of deltas) {
        const index = usageKey(delta.usageDate, delta.virtualKeyId, delta.model);
        const stored = data.get(index) ?? totals();
        stored.consumedTokens += delta.consumedTokens;
        stored.requestCount += delta.requestCount;
        data.set(index, stored);
      }
    });
    db.reset.mockImplementation(async (key: string, model: string, period: VirtualKeyQuotaPeriod, currentDates: () => string[]) => {
      const limit = quotaRows.find((row) => row.virtualKeyId === key && row.model === model);
      if (!(period === 'daily' ? limit?.limitMillions : limit?.weeklyLimitMillions)) return null;
      const dates = currentDates();
      const byDate = new Map<string, VirtualKeyModelUsageTotals>();
      for (const day of dates) {
        const stored = data.get(usageKey(day, key, model));
        if (!stored) continue;
        if (period === 'daily') {
          stored.dailyResetTokens = stored.consumedTokens;
          stored.dailyResetRequests = stored.requestCount;
        } else {
          stored.weeklyResetTokens = stored.consumedTokens;
          stored.weeklyResetRequests = stored.requestCount;
        }
        byDate.set(day, stored);
      }
      return { model, dates, byDate };
    });
    app = Fastify();
    await app.register(jwt, { secret: randomBytes(32).toString('hex') });
    app.decorate('authenticate', async (request: FastifyRequest) => { await request.jwtVerify(); });
    app.addHook('onRequest', async (request, reply) => {
      if (isAdminPath(request.url)) await requireAdmin(request, reply);
    });
    await app.register(virtualKeyRoutes, { prefix, concurrencyStore: { getTrend: vi.fn() } });
  });

  afterEach(async () => {
    virtualKeyQuota.resetForTesting();
    vi.restoreAllMocks();
    await app.close();
  });

  function reset(payload = baseRequest, userId: string | null = 'operator') {
    const headers = userId ? { authorization: `Bearer ${app.jwt.sign({ userId, username: userId })}` } : {};
    return app.inject({ method: 'POST', url: `${prefix}/quotas/reset-usage`, payload, headers });
  }

  it('requires administrator access and an existing configured period', async () => {
    expect((await reset(baseRequest, null)).statusCode).toBe(401);
    expect((await reset(baseRequest, 'reader')).statusCode).toBe(403);
    expect((await reset({ ...baseRequest, period: 'monthly' })).statusCode).toBe(400);
    expect(db.reset).not.toHaveBeenCalled();
    const missing = await reset({ ...baseRequest, model: 'other', period: 'weekly' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('quota_not_found');
  });

  it('clears only the selected period, preserves limits and raw totals, and counts new traffic', async () => {
    expect((await virtualKeyQuota.check('k1', 'primary', now)).period).toBe('daily');
    virtualKeyQuota.record('k1', 'primary', 80_000, now);
    const response = await reset();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true });
    expect(await db.reset.mock.results.at(-1)?.value).toMatchObject({ dates: [wednesday] });
    expect(data.get(usageKey(wednesday, 'k1', 'primary'))?.consumedTokens).toBe(1_180_000);
    expect((await virtualKeyQuota.check('k1', 'primary', now)).allowed).toBe(true);
    expect(await virtualKeyQuota.snapshot('k1', now)).toEqual(expect.arrayContaining([
      expect.objectContaining({ model: 'primary', limitMillions: 1, weeklyLimitMillions: 2,
        usedTokens: 0, requestCount: 0, weeklyUsedTokens: 1_780_000, weeklyRequestCount: 6 }),
      expect.objectContaining({ model: 'other', usedTokens: 125_000 }),
    ]));

    virtualKeyQuota.record('k1', 'primary', 300_000, now);
    expect((await virtualKeyQuota.check('k1', 'primary', now)).period).toBe('weekly');
    expect((await reset({ ...baseRequest, period: 'weekly' })).statusCode).toBe(200);
    expect(await db.reset.mock.results.at(-1)?.value).toMatchObject({ dates: [monday, '2026-06-02', wednesday] });

    virtualKeyQuota.resetForTesting(); // Reload the committed baselines, as on restart.
    virtualKeyQuota.record('k1', 'primary', 1_000, now);
    expect((await virtualKeyQuota.check('k1', 'primary', now)).allowed).toBe(true);
    expect(await virtualKeyQuota.snapshot('k1', now)).toEqual(expect.arrayContaining([
      expect.objectContaining({ model: 'primary', usedTokens: 301_000, requestCount: 2,
        weeklyUsedTokens: 1_000, weeklyRequestCount: 1 }),
    ]));
  });

  it('syncs usage from another instance when reset is the first local quota operation', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      expect((await reset({ ...baseRequest, model: 'other' })).statusCode).toBe(200);

      // Another instance flushes usage after the reset; this one hasn't served any quota reads.
      const stored = data.get(usageKey(wednesday, 'k1', 'other'))!;
      stored.consumedTokens += 3_000_000;
      stored.requestCount += 1;
      await vi.advanceTimersByTimeAsync(10_000);

      expect((await virtualKeyQuota.check('k1', 'other', now))).toMatchObject({
        allowed: false, period: 'daily', usedTokens: 3_000_000,
      });
    } finally {
      virtualKeyQuota.resetForTesting();
      vi.useRealTimers();
    }
  });

  it('uses the gateway period after a lock wait crosses Monday midnight', async () => {
    vi.mocked(Date.now).mockReturnValue(Date.parse('2026-06-07T23:59:59+08:00'));
    const nextMonday = '2026-06-08';
    const nextWeek = totals(55_000, 1);
    data.set(usageKey(nextMonday, 'k1', 'primary'), nextWeek);
    const resetUnderLock = db.reset.getMockImplementation()!;
    db.reset.mockImplementationOnce((...args) => {
      vi.mocked(Date.now).mockReturnValue(Date.parse(`${nextMonday}T00:00:01+08:00`));
      return resetUnderLock(...args);
    });
    expect((await reset({ ...baseRequest, period: 'weekly' })).statusCode).toBe(200);
    expect(nextWeek.weeklyResetTokens).toBe(55_000);
    expect(data.get(usageKey(monday, 'k1', 'primary'))?.weeklyResetTokens).toBe(0);
  });

  it('does not change the baseline if a local usage flush fails', async () => {
    virtualKeyQuota.record('k1', 'primary', 80_000, now);
    db.write.mockRejectedValueOnce(new Error('db unavailable'));
    expect((await reset()).statusCode).toBe(500);
    expect(db.reset).not.toHaveBeenCalled();
    expect((await reset()).statusCode).toBe(200);
    expect(db.write.mock.calls[0][1]).toBe(db.write.mock.calls[1][1]);
  });
});
