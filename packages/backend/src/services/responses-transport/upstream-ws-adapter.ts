/**
 * Upstream WebSocket adapter.
 *
 * Connects to an upstream Responses WebSocket endpoint, sends
 * `response.create`, and yields each received JSON event as a
 * `ResponsesServerEvent`.
 */

import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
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
import { memoryLogger } from '../logger.js';
import { isTerminalEvent } from './helpers.js';
import { normalizeUsageCounts } from '../../utils/usage-normalizer.js';
import { StreamIdleTimeoutError, StreamTruncatedError } from '../../utils/stream-guards.js';
import { getProxyConfigFromEnv, getProxyUrlForTarget } from '../../utils/upstream-proxy.js';
import { completedReplay, fullReplayRequest, type ReplayBaseline } from './full-replay.js';
import { UpstreamWsSessionPool, type ResponsesWsReuseScope } from './upstream-ws-session-pool.js';

const sessionPool = new UpstreamWsSessionPool();
const WS_CONNECT_TIMEOUT_MS = 30_000;
const WS_IDLE_TIMEOUT_MS = 300_000;
const MAX_QUEUE_DEPTH = 2048;
const MAX_QUEUE_BYTES = 16 * 1024 * 1024;
const OUTPUT_DELTA_TYPES = new Set([
  'response.output_text.delta',
  'response.refusal.delta',
  'response.function_call_arguments.delta',
  'response.custom_tool_call_input.delta',
]);

export interface UpstreamWsOptions {
  fullReplay?: boolean;
  reuseScope?: ResponsesWsReuseScope;
  requestId?: string;
}

function resolveWsProxyUrl(wsUrl: string): string | null {
  // getProxyUrlForTarget understands http:/https: only; convert ws:/wss: first.
  const httpEquiv = wsUrl.replace(/^wss:\/\//, 'https://').replace(/^ws:\/\//, 'http://');
  return getProxyUrlForTarget(httpEquiv, getProxyConfigFromEnv());
}

function createUpstreamWebSocket(
  wsUrl: string,
  apiKey: string | undefined,
  skipVerify: boolean,
  proxyUrl: string | null,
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
  if (proxyUrl) {
    wsOptions.agent = new HttpsProxyAgent(proxyUrl, { rejectUnauthorized: !skipVerify });
  }
  const socket = new NodeWebSocket(wsUrl, [], wsOptions);
  // ws can emit an error after terminate(), when the turn listeners are already removed.
  socket.on('error', () => {});
  return socket;
}

export async function* streamUpstreamWebSocket(
  config: ProtocolConfig,
  request: NormalizedResponsesRequest,
  abortSignal: AbortSignal,
  onUpstreamFailure?: (error: Error) => void,
  options?: UpstreamWsOptions,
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

  const fullPayload = JSON.stringify(createEvent);
  const skipVerify = upstreamSslConfigService.isSkipVerify();
  const proxyUrl = resolveWsProxyUrl(wsUrl);
  const { reuseScope, requestId } = options ?? {};
  const poolKey = reuseScope && createHash('sha256').update(JSON.stringify([
    reuseScope.virtualKeyId, reuseScope.providerId, reuseScope.sessionId,
    wsUrl, apiKey, createEvent.model, skipVerify, proxyUrl,
  ])).digest('hex');
  const replay = poolKey && options?.fullReplay ? fullReplayRequest(createEvent) : undefined;
  const replayLookup = poolKey && replay ? sessionPool.takeForReplay(poolKey, replay) : undefined;
  const continuation = replayLookup && 'socket' in replayLookup ? replayLookup : undefined;
  const replayStatus = !options?.fullReplay ? undefined
    : !poolKey ? 'no_scope'
    : !replay ? 'ineligible'
    : !replayLookup ? undefined
    : 'socket' in replayLookup ? 'reused'
    : replayLookup.reason;
  const reusedSocket = continuation?.socket ?? (poolKey && Array.isArray(createEvent.input)
    ? sessionPool.take(poolKey, createEvent.previous_response_id)
    : undefined);
  // Only trim the wire payload after checking out the exact socket. The original
  // full input remains available for fallback and for the next turn's baseline.
  const payload = continuation ? JSON.stringify({
    ...createEvent, previous_response_id: continuation.responseId, input: createEvent.input.slice(continuation.offset),
  }) : fullPayload;
  const startedAt = Date.now();
  const connection = reusedSocket ? 'reused' : 'new';

  function logStage(stage: string, details?: Record<string, string | number | undefined>) {
    if (!requestId) return;
    memoryLogger.info(`Responses WS ${stage} | ${requestId}`, 'ResponsesWS', {
      connection, elapsedMs: Date.now() - startedAt, ...details,
    });
  }

  const upstreamSocket = reusedSocket ?? createUpstreamWebSocket(wsUrl, apiKey, skipVerify, proxyUrl);
  logStage('start', {
    ...(replayStatus && { replay: replayStatus }),
    ...(continuation || createEvent.previous_response_id ? { continuation: continuation ? 'replay' : 'client' } : {}),
  });
  const timeout = config.modelAttributes?.timeout;
  const idleMs = typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
    ? timeout : WS_IDLE_TIMEOUT_MS;

  let tffbMs: number | undefined;
  let loggedFirstDelta = false;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let cachedTokens = 0;
  let terminalEventReceived = false;
  let terminalEventType: string | undefined;
  let reusableResponseId: string | undefined;
  let baseline: ReplayBaseline | undefined;
  let retryWithoutContinuation = false;
  let drained = false;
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
    else if (!reusableResponseId) upstreamSocket.close();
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

  const connectTimer = reusedSocket ? undefined : setTimeout(() => {
    failUpstream(Object.assign(new Error('WebSocket connection timeout'), { status: 504 }));
  }, WS_CONNECT_TIMEOUT_MS);

  function onAbort() {
    finish(new DOMException('Request aborted', 'AbortError'));
  }

  function sendRequest() {
    if (finished) return;
    if (!reusedSocket) logStage('open');
    clearTimeout(connectTimer);
    resetIdleTimer();
    upstreamSocket.send(payload, (err) => {
      if (err) failUpstream(new StreamTruncatedError(`Upstream WebSocket send failed: ${err.message}`));
    });
  }

  function onMessage(data: NodeWebSocket.RawData, isBinary: boolean) {
    if (finished) {
      if (reusableResponseId) upstreamSocket.terminate();
      return;
    }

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

    const firstEvent = tffbMs === undefined;
    if (firstEvent) {
      tffbMs = Date.now() - startedAt;
      logStage('first_event');
    }
    // An OPEN socket can outlive the provider's continuation state, including
    // with store:false. Only retry an explicit rejection before any SSE frame.
    if (continuation && firstEvent && (event.type === 'error' || event.type === 'response.failed') &&
        (event.error?.code ?? event.response?.error?.code ?? event.code) === 'previous_response_not_found') {
      retryWithoutContinuation = true;
      finish();
      return;
    }
    if (requestId && !loggedFirstDelta && OUTPUT_DELTA_TYPES.has(event.type)) {
      loggedFirstDelta = true;
      logStage('first_delta', { eventType: event.type });
    }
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
      if (poolKey && event.type === 'response.completed') {
        const id = event.response?.id;
        if (typeof id === 'string' && id.length > 0) {
          reusableResponseId = id;
          if (replay) baseline = completedReplay(replay, event.response);
        }
      }
      finish();
    }
  }

  function onUnexpectedResponse(_request: unknown, response: IncomingMessage) {
    const upstreamStatus = response.statusCode;
    const status = upstreamStatus && upstreamStatus >= 400 && upstreamStatus <= 599 ? upstreamStatus : 502;
    failUpstream(Object.assign(new Error(`Upstream WebSocket handshake rejected (HTTP ${upstreamStatus ?? 'unknown'})`), { status }));
    response.destroy();
  }
  function onSocketError(err: Error) {
    if (finished && reusableResponseId) upstreamSocket.terminate();
    else failUpstream(new StreamTruncatedError(`Upstream WebSocket error: ${err.message}`));
  }
  function onClose(code: number, reason: Buffer) {
    const reasonText = Buffer.isBuffer(reason) ? reason.toString('utf-8').trim() : '';
    const err = new StreamTruncatedError(
      code === 1009
        ? `Upstream WebSocket closed with code 1009 (message too big)${reasonText ? `: ${reasonText}` : ''}`
        : 'Upstream WebSocket closed before terminal event'
    );
    (err as any).wsCloseCode = code;
    if (reasonText) (err as any).wsCloseReason = reasonText;
    failUpstream(err);
  }

  upstreamSocket.once('open', sendRequest);
  upstreamSocket.on('message', onMessage);
  upstreamSocket.on('unexpected-response', onUnexpectedResponse);
  upstreamSocket.on('error', onSocketError);
  upstreamSocket.on('close', onClose);
  abortSignal.addEventListener('abort', onAbort, { once: true });
  try {
    if (reusedSocket) sendRequest();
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
    drained = true;
  } finally {
    const turnError = finishError as (Error & { status?: number; wsCloseCode?: number }) | undefined;
    finish(new DOMException('Stream consumer stopped', 'AbortError'));
    abortSignal.removeEventListener('abort', onAbort);
    upstreamSocket.off('open', sendRequest);
    upstreamSocket.off('message', onMessage);
    upstreamSocket.off('unexpected-response', onUnexpectedResponse);
    upstreamSocket.off('error', onSocketError);
    upstreamSocket.off('close', onClose);
    if (poolKey && reusableResponseId) {
      if (drained && !abortSignal.aborted) sessionPool.keep(poolKey, reusableResponseId, upstreamSocket, baseline);
      else upstreamSocket.terminate();
    }
    const outcome = abortSignal.aborted || turnError?.name === 'AbortError' ? 'aborted'
      : turnError ? 'upstream_error'
      : !drained ? 'consumer_stopped'
      : retryWithoutContinuation ? 'previous_response_not_found'
      : terminalEventType;
    logStage('end', {
      outcome, status: turnError?.status, wsCloseCode: turnError?.wsCloseCode,
      ...(replay && { replayBaseline: baseline ? 'saved' : 'none' }),
    });
  }

  if (retryWithoutContinuation) {
    return yield* streamUpstreamWebSocket(config, request, abortSignal, onUpstreamFailure, { ...options, fullReplay: false });
  }

  return {
    tokenUsage: { promptTokens, completionTokens, totalTokens, cachedTokens },
    tffbMs,
    terminalEventReceived,
    terminalEventType,
    transportMode: 'ws_to_ws',
  };
}
