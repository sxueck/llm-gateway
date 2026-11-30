/**
 * Upstream WebSocket adapter.
 *
 * Connects to an upstream Responses WebSocket endpoint, sends
 * `response.create`, and yields each received JSON event as a
 * `ResponsesServerEvent`.
 */

import NodeWebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { ProtocolConfig } from '../protocol-adapter.js';
import type {
  ResponsesServerEvent,
  NormalizedResponsesRequest,
  ResponsesStreamResult,
} from '../responses-transport/types.js';
import { deriveWebSocketUrl } from '../websocket-proxy.js';
import { upstreamSslConfigService } from '../upstream-ssl-config.js';
import { isTerminalEvent } from './helpers.js';
import { normalizeUsageCounts } from '../../utils/usage-normalizer.js';
import { StreamIdleTimeoutError, StreamTruncatedError } from '../../utils/stream-guards.js';
import { getProxyConfigFromEnv, getProxyUrlForTarget } from '../../utils/upstream-proxy.js';

const WS_CONNECT_TIMEOUT_MS = 30_000;
const WS_IDLE_TIMEOUT_MS = 300_000;
const MAX_QUEUE_DEPTH = 2048;
const MAX_QUEUE_BYTES = 16 * 1024 * 1024;

function resolveWsProxyUrl(wsUrl: string): string | null {
  // getProxyUrlForTarget understands http:/https: only; convert ws:/wss: first.
  const httpEquiv = wsUrl.replace(/^wss:\/\//, 'https://').replace(/^ws:\/\//, 'http://');
  return getProxyUrlForTarget(httpEquiv, getProxyConfigFromEnv());
}

function createUpstreamWebSocket(
  wsUrl: string,
  apiKey: string | undefined,
  skipVerify: boolean
): NodeWebSocket {
  const wsOptions: NodeWebSocket.ClientOptions = {
    maxPayload: MAX_QUEUE_BYTES,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'OpenAI-Beta': 'responses_websockets=2026-02-06',
    },
  };
  if (skipVerify) {
    (wsOptions as any).rejectUnauthorized = false;
  }
  const proxyUrl = resolveWsProxyUrl(wsUrl);
  if (proxyUrl) {
    wsOptions.agent = new HttpsProxyAgent(proxyUrl, { rejectUnauthorized: !skipVerify });
  }
  return new NodeWebSocket(wsUrl, [], wsOptions);
}

export async function* streamUpstreamWebSocket(
  config: ProtocolConfig,
  request: NormalizedResponsesRequest,
  abortSignal: AbortSignal,
  onUpstreamFailure?: (error: Error) => void,
): AsyncGenerator<ResponsesServerEvent, ResponsesStreamResult, unknown> {
  abortSignal.throwIfAborted();
  const baseUrl = config.baseUrl;
  if (!baseUrl) {
    throw new Error('Provider base URL is required for WebSocket streaming');
  }

  const wsUrl = deriveWebSocketUrl(baseUrl, '/responses');
  const apiKey = config.apiKey;

  const createEvent: any = {
    ...request.body,
    type: 'response.create',
    model: config.model || request.body?.model,
  };
  delete createEvent.stream;
  // background is removed to match existing responses-ws-adapter behaviour;
  // upstream WebSocket endpoints may not accept this field.
  delete createEvent.background;

  const payload = JSON.stringify(createEvent);
  const skipVerify = upstreamSslConfigService.isSkipVerify();
  const upstreamSocket = createUpstreamWebSocket(wsUrl, apiKey, skipVerify);
  const timeout = config.modelAttributes?.timeout;
  const idleMs = typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
    ? timeout : WS_IDLE_TIMEOUT_MS;

  const startedAt = Date.now();
  let tffbMs: number | undefined;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let cachedTokens = 0;
  let terminalEventReceived = false;
  let terminalEventType: string | undefined;
  const messageQueue: Array<{ event: ResponsesServerEvent; bytes: number }> = [];
  let queuedBytes = 0;
  let queueResolver: (() => void) | undefined;
  let finished = false;
  let finishError: Error | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  function wakeConsumer() {
    queueResolver?.();
    queueResolver = undefined;
  }

  function finish(error?: Error) {
    if (finished) return;
    finished = true;
    finishError = error;
    clearTimeout(connectTimer);
    clearTimeout(idleTimer);
    wakeConsumer();
    if (error) upstreamSocket.terminate();
    else upstreamSocket.close();
  }

  function failUpstream(error: Error) {
    if (finished) return;
    finish(error);
    // The generator can be paused at a yield while its consumer waits for drain.
    onUpstreamFailure?.(error);
  }

  function resetIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => failUpstream(new StreamIdleTimeoutError(idleMs)), idleMs);
  }

  const connectTimer = setTimeout(() => {
    failUpstream(Object.assign(new Error('WebSocket connection timeout'), { status: 504 }));
  }, WS_CONNECT_TIMEOUT_MS);

  function onAbort() {
    finish(new DOMException('Request aborted', 'AbortError'));
  }

  upstreamSocket.on('open', () => {
    if (finished) return;
    clearTimeout(connectTimer);
    resetIdleTimer();
    upstreamSocket.send(payload, (err) => {
      if (err) failUpstream(new StreamTruncatedError(`Upstream WebSocket send failed: ${err.message}`));
    });
  });

  upstreamSocket.on('message', (data, isBinary) => {
    if (finished) return;

    const buffer = Buffer.isBuffer(data) ? data
      : data instanceof ArrayBuffer ? Buffer.from(data) : Buffer.concat(data);
    const bytes = buffer.byteLength;
    if (messageQueue.length >= MAX_QUEUE_DEPTH || queuedBytes + bytes > MAX_QUEUE_BYTES) {
      failUpstream(new StreamTruncatedError('Upstream WebSocket event queue overflow'));
      return;
    }

    let event: ResponsesServerEvent;
    try {
      if (isBinary) throw new Error('unexpected binary frame');
      event = JSON.parse(buffer.toString('utf-8'));
      if (!event || typeof event !== 'object' || typeof event.type !== 'string' || !event.type || /[\r\n]/.test(event.type)) {
        throw new Error('missing event type');
      }
    } catch {
      failUpstream(new StreamTruncatedError('Invalid event from upstream WebSocket'));
      return;
    }

    tffbMs ??= Date.now() - startedAt;
    resetIdleTimer();
    delete event.instructions;
    messageQueue.push({ event, bytes });
    queuedBytes += bytes;
    wakeConsumer();

    const usage = (event as any)?.usage ?? (event as any)?.response?.usage;
    if (usage) {
      const norm = normalizeUsageCounts(usage);
      if (typeof norm.promptTokens === 'number' && norm.promptTokens > 0) promptTokens = norm.promptTokens;
      if (typeof norm.completionTokens === 'number' && norm.completionTokens > 0) completionTokens = norm.completionTokens;
      if (typeof norm.totalTokens === 'number' && norm.totalTokens > 0) totalTokens = norm.totalTokens;
      else if (promptTokens > 0 || completionTokens > 0) totalTokens = promptTokens + completionTokens;
      if (typeof norm.cachedTokens === 'number' && norm.cachedTokens > 0) cachedTokens = norm.cachedTokens;
    }

    if (isTerminalEvent(event)) {
      terminalEventReceived = true;
      terminalEventType = event.type;
      finish();
    }
  });

  upstreamSocket.on('unexpected-response', (_request, response) => {
    const upstreamStatus = response.statusCode;
    const status = upstreamStatus && upstreamStatus >= 400 && upstreamStatus <= 599 ? upstreamStatus : 502;
    failUpstream(Object.assign(new Error(`Upstream WebSocket handshake rejected (HTTP ${upstreamStatus ?? 'unknown'})`), { status }));
    response.destroy();
  });
  upstreamSocket.on('error', (err) => {
    failUpstream(new StreamTruncatedError(`Upstream WebSocket error: ${err.message}`));
  });
  upstreamSocket.on('close', () => {
    failUpstream(new StreamTruncatedError('Upstream WebSocket closed before terminal event'));
  });

  abortSignal.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      // Do not deliver queued frames after the downstream cancelled.
      abortSignal.throwIfAborted();
      const queued = messageQueue.shift();
      if (queued) {
        queuedBytes -= queued.bytes;
        yield queued.event;
        if (isTerminalEvent(queued.event)) break;
      } else if (finished) {
        if (finishError) throw finishError;
        break;
      } else {
        await new Promise<void>((resolve) => { queueResolver = resolve; });
      }
    }
  } finally {
    finish(new DOMException('Stream consumer stopped', 'AbortError'));
    abortSignal.removeEventListener('abort', onAbort);
  }

  return {
    tokenUsage: { promptTokens, completionTokens, totalTokens, cachedTokens },
    tffbMs,
    terminalEventReceived,
    terminalEventType,
    transportMode: 'ws_to_ws',
  };
}
