import type { FastifyReply } from 'fastify';
import type { ProtocolConfig } from './protocol-adapter.js';
import type { StreamTokenUsage } from '../routes/proxy/http-client.js';
import { stripFieldRecursively } from '../utils/request-logger.js';
import { BoundedChunkRecorder } from '../utils/bounded-chunk-recorder.js';
import { StreamTruncatedError, waitForDrain } from '../utils/stream-guards.js';
import { classifyResponsesFailureStatus } from '../utils/responses-failure-status.js';
import { isNormalTerminalEventType, isTerminalEvent, serverEventToSseFrame } from './responses-transport/helpers.js';
import type { ResponsesServerEvent, ResponsesStreamResult } from './responses-transport/types.js';
import { streamUpstreamWebSocket, type UpstreamWsOptions } from './responses-transport/upstream-ws-adapter.js';

const SSE_DRAIN_TIMEOUT_MS = 30_000;
const SSE_KEEPALIVE_INTERVAL_MS = 15_000;
const SSE_KEEPALIVE_FRAME = ': ping\n\n';

function classifyTerminalFailure(event: ResponsesServerEvent): StreamTokenUsage['streamFailure'] {
  if (isNormalTerminalEventType(event.type)) return undefined;
  const error = event.error ?? event.response?.error;
  const code = error?.code ?? event.code;
  const message = error?.message ?? event.message;
  return {
    statusCode: classifyResponsesFailureStatus(event, error),
    code: typeof code === 'string' ? code : undefined,
    message: typeof message === 'string' && message ? message : `Upstream returned ${event.type}`,
  };
}

export async function streamResponsesViaWebSocket(
  config: ProtocolConfig,
  requestBody: unknown,
  reply: FastifyReply,
  abortSignal: AbortSignal = new AbortController().signal,
  options?: UpstreamWsOptions & { keepaliveIntervalMs?: number },
): Promise<StreamTokenUsage> {
  abortSignal.throwIfAborted();
  if (!requestBody || typeof requestBody !== 'object' || Array.isArray(requestBody)) {
    throw Object.assign(new Error('Responses request body must be an object'), { status: 400 });
  }
  const upstreamFailure = new AbortController();
  const drainSignal = AbortSignal.any([abortSignal, upstreamFailure.signal]);
  const stream = streamUpstreamWebSocket(config, { body: requestBody }, abortSignal,
    (error) => upstreamFailure.abort(error), options);
  const streamChunks = new BoundedChunkRecorder();
  const keepaliveIntervalMs = options?.keepaliveIntervalMs ?? SSE_KEEPALIVE_INTERVAL_MS;
  let streamFailure: StreamTokenUsage['streamFailure'];
  let rejectedContinuation = false;
  let result: ResponsesStreamResult | undefined;

  try {
    for (;;) {
      let keepaliveTimer: ReturnType<typeof setInterval> | undefined;
      let next: IteratorResult<ResponsesServerEvent, ResponsesStreamResult>;
      try {
        if (reply.raw.headersSent && keepaliveIntervalMs > 0) {
          keepaliveTimer = setInterval(() => {
            if (!reply.raw.destroyed && !reply.raw.writableEnded && !reply.raw.writableNeedDrain && !abortSignal.aborted) {
              try {
                reply.raw.write(SSE_KEEPALIVE_FRAME);
              } catch {
                // Ignore write errors on a closing socket; upstream/abort cleanup handles teardown.
              }
            }
          }, keepaliveIntervalMs);
          keepaliveTimer.unref?.();
        }
        next = await stream.next();
      } finally {
        if (keepaliveTimer) clearInterval(keepaliveTimer);
      }
      if (next.done) {
        result = next.value;
        break;
      }
      abortSignal.throwIfAborted();
      if (reply.raw.destroyed || reply.raw.writableEnded) {
        throw new DOMException('Client aborted', 'AbortError');
      }
      const event = next.value;
      if (isTerminalEvent(event)) streamFailure = classifyTerminalFailure(event);
      stripFieldRecursively(event, 'instructions');
      const frame = serverEventToSseFrame(event);
      streamChunks.record(frame);
      if (!reply.raw.headersSent && 'previous_response_id' in requestBody &&
          typeof requestBody.previous_response_id === 'string' && streamFailure?.code === 'previous_response_not_found') {
        // Keep the structured error code available to HTTP SDKs before the SSE stream starts.
        rejectedContinuation = true;
        continue;
      }
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
          ...(options?.reuseScope && { 'X-Responses-Continuation': 'websocket' }),
        });
      }
      if (reply.raw.write(frame) === false) {
        // Once upstream has sent its terminal event, its idle timer no longer
        // protects this wait. A stalled client must not hold the bridge open.
        const drainTimeout = new AbortController();
        const timer = setTimeout(() => drainTimeout.abort(), SSE_DRAIN_TIMEOUT_MS);
        timer.unref();
        try {
          await waitForDrain(reply.raw, AbortSignal.any([drainSignal, drainTimeout.signal]));
        } finally {
          clearTimeout(timer);
        }
        drainSignal.throwIfAborted();
        if (drainTimeout.signal.aborted) {
          reply.raw.destroy();
          throw new DOMException('Downstream SSE drain timed out', 'AbortError');
        }
      }
    }
  } finally {
    if (!result) {
      // A downstream write failure must also release the paused upstream generator.
      await stream.return({
        tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 },
        terminalEventReceived: false,
        transportMode: 'http_sse_to_ws',
      });
    }
  }

  abortSignal.throwIfAborted();
  if (!result.terminalEventReceived) throw new StreamTruncatedError('Upstream WebSocket closed before terminal event');
  if (reply.raw.destroyed || reply.raw.writableEnded) throw new DOMException('Client aborted', 'AbortError');
  if (rejectedContinuation && streamFailure) {
    reply.raw.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    reply.raw.end(JSON.stringify({ error: { type: 'invalid_request_error', code: streamFailure.code, message: streamFailure.message } }));
  } else {
    reply.raw.write('data: [DONE]\n\n');
    reply.raw.end();
  }

  return {
    ...result.tokenUsage,
    streamChunks: streamChunks.chunks,
    tffbMs: result.tffbMs,
    ...(streamFailure && { streamFailed: true, streamFailure }),
  };
}
