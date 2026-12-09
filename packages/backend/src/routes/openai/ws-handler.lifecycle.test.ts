import { EventEmitter } from 'node:events';
import { WebSocket } from 'ws';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { registerResponsesWebSocketRoutes } from './ws-handler.js';
import { resolveModelAndProvider } from '../proxy/model-resolver.js';
import { buildProviderConfig } from '../proxy/provider-config-builder.js';
import { hotConfigCache } from '../../services/hot-config-cache.js';
import { virtualKeyRateLimiter } from '../../services/virtual-key-rate-limiter.js';
import { virtualKeyConcurrency } from '../../services/virtual-key-concurrency.js';
import { logApiRequestAsync } from '../../services/api-request-logger.js';
import { runResponsesTransport } from '../../services/responses-transport/orchestrator.js';
import type { ResponsesStreamResult } from '../../services/responses-transport/types.js';

vi.mock('../../services/anti-bot.js', () => ({
  antiBotService: { detect: () => ({ shouldBlock: false }), logDetection: vi.fn() },
}));
vi.mock('../../services/hot-config-cache.js', () => ({
  hotConfigCache: { getVirtualKeyByKeyValue: vi.fn() },
}));
vi.mock('../proxy/model-resolver.js', () => ({ resolveModelAndProvider: vi.fn() }));
vi.mock('../proxy/provider-config-builder.js', () => ({ buildProviderConfig: vi.fn() }));
vi.mock('../../services/api-request-logger.js', () => ({ logApiRequestAsync: vi.fn() }));
vi.mock('../../services/debug-mode.js', () => ({ debugModeService: { isActive: () => false } }));
vi.mock('../../services/logger.js', () => ({
  memoryLogger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../services/responses-transport/orchestrator.js', () => ({ runResponsesTransport: vi.fn() }));

class TestSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  bufferedAmount = 0;
  send = vi.fn();
  terminate = vi.fn(() => this.close());
  close() {
    this.readyState = WebSocket.CLOSED;
    this.emit('close');
  }
}

async function openSocket() {
  const routes = new Map<string, any>();
  await registerResponsesWebSocketRoutes({
    get(path: string, options: any, handler: any) { routes.set(path, { options, handler }); },
  } as any);
  const route = routes.get('/v1/responses');
  const request = {
    headers: { authorization: 'Bearer vk-ws-test' }, url: '/v1/responses',
    method: 'GET', socket: { remoteAddress: '127.0.0.1' },
  } as any;
  const reply = { code: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis(), header: vi.fn().mockReturnThis() };
  await route.options.preHandler(request, reply);
  expect(reply.send).not.toHaveBeenCalled();
  const socket = new TestSocket();
  const active = route.handler(socket, request);
  return { socket, active };
}

function emit(socket: TestSocket, event: object) {
  socket.emit('message', Buffer.from(JSON.stringify(event)), false);
}
function create(socket: TestSocket) {
  emit(socket, { type: 'response.create', response: { model: 'test-model', input: 'hello' } });
}
function frames(socket: TestSocket) {
  return socket.send.mock.calls.map(([frame]) => JSON.parse(frame));
}

function fixtureResult(terminalEventType?: string): ResponsesStreamResult {
  return {
    terminalEventReceived: !!terminalEventType,
    terminalEventType,
    transportMode: 'ws_to_http_sse',
    tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  virtualKeyRateLimiter.reset();
  vi.mocked(hotConfigCache.getVirtualKeyByKeyValue).mockResolvedValue({ id: 'vk-lifecycle', enabled: 1, rate_limit: 100 } as any);
  vi.mocked(resolveModelAndProvider).mockResolvedValue({ provider: { id: 'provider-test' }, providerId: 'provider-test' } as any);
  vi.mocked(buildProviderConfig).mockResolvedValue({
    protocolConfig: { baseUrl: 'https://upstream.example/v1', apiKey: 'fixture', model: 'test-model' },
    path: '/v1/responses',
  } as any);
});

afterEach(() => {
  vi.restoreAllMocks();
  virtualKeyRateLimiter.reset();
});

test('a failed terminal is forwarded once and logged as an error', async () => {
  const failedEvent = { type: 'response.failed', response: { id: 'failed', status: 'failed' }, __result: 'upstream data' };
  vi.mocked(runResponsesTransport).mockImplementation(async function* () {
    yield failedEvent;
    return fixtureResult('response.failed');
  });
  const { socket, active } = await openSocket();
  try {
    create(socket);
    await vi.waitFor(() => expect(logApiRequestAsync).toHaveBeenCalledTimes(1));
    expect(logApiRequestAsync).toHaveBeenCalledWith(expect.objectContaining({ status: 'error', errorMessage: expect.stringContaining('response.failed') }));
    expect(frames(socket)).toEqual([failedEvent]);
    expect(socket.readyState).toBe(WebSocket.OPEN);
  } finally {
    socket.close();
    await active;
  }
});

test('a response reaching its output limit is forwarded and logged as a normal terminal', async () => {
  const event = {
    type: 'response.incomplete',
    response: { id: 'limited', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } },
  };
  vi.mocked(runResponsesTransport).mockImplementation(async function* () {
    yield event;
    return fixtureResult(event.type);
  });
  const { socket, active } = await openSocket();
  try {
    create(socket);
    await vi.waitFor(() => expect(logApiRequestAsync).toHaveBeenCalledTimes(1));
    expect(frames(socket)).toEqual([event]);
    expect(logApiRequestAsync).toHaveBeenCalledWith(expect.objectContaining({ status: 'success', errorMessage: undefined }));
    expect(socket.readyState).toBe(WebSocket.OPEN);
  } finally {
    socket.close();
    await active;
  }
});

test('a stream without a terminal reports upstream_stream_closed and keeps the socket open', async () => {
  vi.mocked(runResponsesTransport).mockImplementation(async function* () {
    yield { type: 'response.created', response: { id: 'partial' } };
    return fixtureResult();
  });
  const { socket, active } = await openSocket();
  try {
    create(socket);
    await vi.waitFor(() => expect(frames(socket)).toHaveLength(2));
    expect(frames(socket)[0].type).toBe('response.created');
    expect(frames(socket)[1]).toMatchObject({ type: 'error', error: { code: 'upstream_stream_closed' } });
    expect(logApiRequestAsync).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
    expect(socket.readyState).toBe(WebSocket.OPEN);
  } finally {
    socket.close();
    await active;
  }
});

test('a slow downstream is closed instead of queueing another frame past the buffer limit', async () => {
  vi.mocked(runResponsesTransport).mockImplementation(async function* () {
    yield { type: 'response.created' };
    return fixtureResult();
  });
  const { socket, active } = await openSocket();
  try {
    socket.bufferedAmount = 16 * 1024 * 1024;
    create(socket);
    await vi.waitFor(() => expect(socket.terminate).toHaveBeenCalledTimes(1));
    expect(socket.send).not.toHaveBeenCalled();
  } finally {
    socket.close();
    await active;
  }
});

test.each(['response_cancelled', 'max_duration'])('%s ends a turn waiting for model resolution', async (code) => {
  if (code === 'max_duration') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  type ModelResult = Awaited<ReturnType<typeof resolveModelAndProvider>>;
  const modelResult = { provider: { id: 'provider-test' }, providerId: 'provider-test' } as ModelResult;
  let resolvePending!: (result: ModelResult) => void;
  vi.mocked(resolveModelAndProvider).mockImplementationOnce(() => new Promise(resolve => { resolvePending = resolve; }));
  vi.mocked(runResponsesTransport).mockImplementation(async function* () {
    yield { type: 'response.completed', response: { id: 'next-turn' } };
    return fixtureResult('response.completed');
  });
  const { socket, active } = await openSocket();
  try {
    create(socket);
    expect(resolveModelAndProvider).toHaveBeenCalledTimes(1);
    expect(virtualKeyConcurrency.stats()['vk-lifecycle']).toEqual({ active: 1, queued: 0 });
    if (code === 'response_cancelled') emit(socket, { type: 'response.cancel' });
    else await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    await vi.waitFor(() => expect(frames(socket)).toHaveLength(1));
    expect(frames(socket)[0]).toMatchObject({ type: 'error', error: { code } });
    expect(logApiRequestAsync).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
    expect(runResponsesTransport).not.toHaveBeenCalled();
    expect(virtualKeyConcurrency.stats()).toEqual({});

    create(socket);
    await vi.waitFor(() => expect(logApiRequestAsync).toHaveBeenCalledTimes(2));
    expect(frames(socket)[1]).toMatchObject({ type: 'response.completed', response: { id: 'next-turn' } });
    expect(logApiRequestAsync).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'success' }));
    expect(virtualKeyConcurrency.stats()).toEqual({});
    resolvePending(modelResult);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(buildProviderConfig).toHaveBeenCalledTimes(1);
    expect(runResponsesTransport).toHaveBeenCalledTimes(1);
    expect(logApiRequestAsync).toHaveBeenCalledTimes(2);
    expect(socket.readyState).toBe(WebSocket.OPEN);
  } finally {
    resolvePending?.(modelResult);
    socket.close();
    await active;
    if (code === 'max_duration') vi.useRealTimers();
  }
});

test('cancellation is acknowledged and a subsequent turn succeeds', async () => {
  vi.mocked(runResponsesTransport)
    .mockImplementationOnce(async function* (_mode, _config, _request, signal) {
      await new Promise<void>((_resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      return fixtureResult();
    })
    .mockImplementationOnce(async function* () {
      yield { type: 'response.completed', response: { id: 'second' } };
      return fixtureResult('response.completed');
    });
  const { socket, active } = await openSocket();
  try {
    create(socket);
    await vi.waitFor(() => expect(runResponsesTransport).toHaveBeenCalledTimes(1));
    emit(socket, { type: 'response.cancel' });
    await vi.waitFor(() => expect(frames(socket)).toHaveLength(1));
    expect(frames(socket)[0]).toMatchObject({ type: 'error', error: { code: 'response_cancelled' } });
    expect(logApiRequestAsync).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
    expect(socket.readyState).toBe(WebSocket.OPEN);
    create(socket);
    await vi.waitFor(() => expect(logApiRequestAsync).toHaveBeenCalledTimes(2));
    expect(runResponsesTransport).toHaveBeenCalledTimes(2);
    expect(frames(socket)).toHaveLength(2);
    expect(frames(socket)[1]).toMatchObject({ type: 'response.completed', response: { id: 'second' } });
    expect(logApiRequestAsync).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'success' }));
    expect(socket.readyState).toBe(WebSocket.OPEN);
  } finally {
    socket.close();
    await active;
  }
});
