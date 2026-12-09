import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { EventEmitter } from 'node:events';

vi.hoisted(() => {
  process.env.MYSQL_PASSWORD ??= 'vitest-placeholder';
  process.env.JWT_SECRET ??= 'vitest-placeholder-secret-32-chars!!';
});

import { hotConfigCache } from '../../services/hot-config-cache.js';
import { virtualKeyRateLimiter } from '../../services/virtual-key-rate-limiter.js';
import { virtualKeyConcurrency } from '../../services/virtual-key-concurrency.js';
import { virtualKeyQuota } from '../../services/virtual-key-quota.js';
import { runProxyPipeline } from './pipeline.js';
import { resolveModelAndProvider } from './model-resolver.js';
import { buildProviderConfig } from './provider-config-builder.js';

const mocks = vi.hoisted(() => ({
  getAll: vi.fn(),
  getByVirtualKeyId: vi.fn(),
  addUsage: vi.fn(),
  getDayUsage: vi.fn(),
  getDayTotals: vi.fn(),
  renameDayUsage: vi.fn(),
  deleteBefore: vi.fn(),
}));

vi.mock('../../db/index.js', () => ({
  virtualKeyModelQuotaDb: {
    getAll: mocks.getAll,
    getByVirtualKeyId: mocks.getByVirtualKeyId,
  },
  virtualKeyModelUsageDb: {
    addUsage: mocks.addUsage,
    getDayUsage: mocks.getDayUsage,
    getDayTotals: mocks.getDayTotals,
    renameDayUsage: mocks.renameDayUsage,
    deleteBefore: mocks.deleteBefore,
  },
}));

vi.mock('../../services/anti-bot.js', () => ({
  antiBotService: {
    detect: vi.fn(() => ({ shouldBlock: false })),
    logDetection: vi.fn(),
  },
}));

vi.mock('../../services/hot-config-cache.js', () => ({
  hotConfigCache: {
    getVirtualKeyByKeyValue: vi.fn(),
  },
}));

vi.mock('./model-resolver.js', () => ({
  resolveModelAndProvider: vi.fn(),
}));

vi.mock('./provider-config-builder.js', () => ({
  buildProviderConfig: vi.fn(),
}));

const KEY = 'vk-concurrency-test';
const KEY_ID = 'vk-conc';

function virtualKeyOf(extra: Record<string, unknown> = {}) {
  return { id: KEY_ID, key_value: KEY, enabled: 1, rate_limit: null, ...extra };
}

function makeRequestReply(model = 'gpt-x') {
  const request: any = {
    headers: { authorization: `Bearer ${KEY}` },
    body: { model },
    url: '/v1/chat/completions',
    socket: { remoteAddress: '127.0.0.1' },
  };
  const raw = new EventEmitter() as any;
  raw.destroyed = false;
  raw.writableEnded = false;
  const reply: any = {
    code: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    header: vi.fn().mockReturnThis(),
    raw,
  };
  return { request, reply, raw };
}

function makeHandlers() {
  return {
    onAntiBotBlock: vi.fn(),
    onAuthError: vi.fn(),
    onRateLimited: vi.fn(),
    onQuotaExceeded: vi.fn(),
    onModelError: vi.fn(),
    onProviderConfigError: vi.fn(),
    onConcurrencyLimited: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  virtualKeyRateLimiter.reset();
  virtualKeyConcurrency.reset();
  virtualKeyQuota.resetForTesting();
  mocks.getAll.mockResolvedValue([]);
  mocks.getByVirtualKeyId.mockResolvedValue([]);
  mocks.getDayUsage.mockResolvedValue({ consumedTokens: 0, requestCount: 0 });
  mocks.getDayTotals.mockResolvedValue([]);
  vi.mocked(resolveModelAndProvider).mockResolvedValue({
    provider: { id: 'p1', name: 'p1' },
    providerId: 'p1',
    currentModel: { id: 'm1', name: 'gpt-x', model_identifier: 'gpt-x-real' },
    modelId: 'm1',
  } as any);
  vi.mocked(buildProviderConfig).mockResolvedValue({
    protocolConfig: { baseUrl: 'https://example.invalid', apiKey: 'k' },
    path: '/v1/chat/completions',
    vkDisplay: 'vk',
    isStreamRequest: false,
  } as any);
});

afterEach(() => {
  virtualKeyConcurrency.reset();
});

test('no slot is taken when an earlier pipeline step fails', async () => {
  vi.mocked(hotConfigCache.getVirtualKeyByKeyValue).mockResolvedValue(
    virtualKeyOf({ max_concurrency: 1 }) as any,
  );
  vi.mocked(resolveModelAndProvider).mockResolvedValue({
    code: 400,
    body: { error: { message: 'bad model', type: 'invalid_request_error', param: null, code: 'model_not_found' } },
  } as any);

  const { request, reply } = makeRequestReply();
  const result = await runProxyPipeline(request, reply, {
    protocol: 'openai',
    handlers: makeHandlers(),
  });

  expect(result.ok).toBe(false);
  expect(virtualKeyConcurrency.stats()).toEqual({});
});

test('a successful acquire is released when reply.raw emits close', async () => {
  vi.mocked(hotConfigCache.getVirtualKeyByKeyValue).mockResolvedValue(
    virtualKeyOf({ max_concurrency: 1 }) as any,
  );

  const { request, reply, raw } = makeRequestReply();
  const result = await runProxyPipeline(request, reply, {
    protocol: 'openai',
    handlers: makeHandlers(),
  });

  expect(result.ok).toBe(true);
  expect(virtualKeyConcurrency.stats()[KEY_ID]?.active).toBe(1);

  raw.emit('close');
  expect(virtualKeyConcurrency.stats()).toEqual({});
});

test('requests without a cap are counted until their individual responses close', async () => {
  vi.mocked(hotConfigCache.getVirtualKeyByKeyValue).mockResolvedValue(
    virtualKeyOf({ max_concurrency: null }) as any,
  );
  const handlers = makeHandlers();
  const first = makeRequestReply();
  const second = makeRequestReply();
  for (const { request, reply } of [first, second]) {
    expect((await runProxyPipeline(request, reply, { protocol: 'openai', handlers })).ok).toBe(true);
  }
  expect(handlers.onConcurrencyLimited).not.toHaveBeenCalled();
  expect(virtualKeyConcurrency.stats()[KEY_ID]).toEqual({ active: 2, queued: 0 });

  first.raw.emit('close');
  expect(virtualKeyConcurrency.stats()[KEY_ID]).toEqual({ active: 1, queued: 0 });
  second.raw.emit('close');
  expect(virtualKeyConcurrency.stats()).toEqual({});
});

test('onConcurrencyLimited fires with reason limit when the cap is full and the queue is off', async () => {
  vi.mocked(hotConfigCache.getVirtualKeyByKeyValue).mockResolvedValue(
    virtualKeyOf({ max_concurrency: 1, queue_enabled: 0 }) as any,
  );

  const first = makeRequestReply();
  const firstResult = await runProxyPipeline(first.request, first.reply, {
    protocol: 'openai',
    handlers: makeHandlers(),
  });
  expect(firstResult.ok).toBe(true);

  const handlers = makeHandlers();
  const { request, reply } = makeRequestReply();
  const result = await runProxyPipeline(request, reply, {
    protocol: 'openai',
    handlers,
  });

  expect(result.ok).toBe(false);
  expect(handlers.onConcurrencyLimited).toHaveBeenCalledTimes(1);
  expect(handlers.onConcurrencyLimited).toHaveBeenCalledWith(
    expect.objectContaining({ limit: 1, reason: 'limit' }),
  );
  expect(reply.header).toHaveBeenCalledWith('Retry-After', '1');

  first.raw.emit('close');
});

test('a queued waiter proceeds once the holder releases', async () => {
  vi.mocked(hotConfigCache.getVirtualKeyByKeyValue).mockResolvedValue(
    virtualKeyOf({ max_concurrency: 1, queue_enabled: 1 }) as any,
  );

  const first = makeRequestReply();
  const firstResult = await runProxyPipeline(first.request, first.reply, {
    protocol: 'openai',
    handlers: makeHandlers(),
  });
  expect(firstResult.ok).toBe(true);

  const handlers = makeHandlers();
  const second = makeRequestReply();
  const pending = runProxyPipeline(second.request, second.reply, {
    protocol: 'openai',
    handlers,
  });
  await vi.waitFor(() => expect(virtualKeyConcurrency.stats()[KEY_ID]?.queued).toBe(1));

  first.raw.emit('close');
  const secondResult = await pending;
  expect(secondResult.ok).toBe(true);
  expect(handlers.onConcurrencyLimited).not.toHaveBeenCalled();

  second.raw.emit('close');
  expect(virtualKeyConcurrency.stats()).toEqual({});
});

test('a client disconnect during the queue wait aborts without calling the handler', async () => {
  vi.mocked(hotConfigCache.getVirtualKeyByKeyValue).mockResolvedValue(
    virtualKeyOf({ max_concurrency: 1, queue_enabled: 1 }) as any,
  );

  const first = makeRequestReply();
  await runProxyPipeline(first.request, first.reply, {
    protocol: 'openai',
    handlers: makeHandlers(),
  });

  const handlers = makeHandlers();
  const second = makeRequestReply();
  const pending = runProxyPipeline(second.request, second.reply, {
    protocol: 'openai',
    handlers,
  });
  await vi.waitFor(() => expect(virtualKeyConcurrency.stats()[KEY_ID]?.queued).toBe(1));

  second.raw.emit('close');
  const secondResult = await pending;
  expect(secondResult.ok).toBe(false);
  expect(handlers.onConcurrencyLimited).not.toHaveBeenCalled();

  first.raw.emit('close');
  expect(virtualKeyConcurrency.stats()).toEqual({});
});
