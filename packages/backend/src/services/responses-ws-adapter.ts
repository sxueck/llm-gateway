import type { FastifyReply } from 'fastify';
import type { ProtocolConfig } from './protocol-adapter.js';
import type { StreamTokenUsage } from '../routes/proxy/http-client.js';
import { stripFieldRecursively } from '../utils/request-logger.js';
import { BoundedChunkRecorder } from '../utils/bounded-chunk-recorder.js';
import { StreamTruncatedError, waitForDrain } from '../utils/stream-guards.js';
import { isNormalTerminalEventType, isTerminalEvent, serverEventToSseFrame } from './responses-transport/helpers.js';
import type { ResponsesServerEvent, ResponsesStreamResult } from './responses-transport/types.js';
import { streamUpstreamWebSocket } from './responses-transport/upstream-ws-adapter.js';

const SSE_DRAIN_TIMEOUT_MS = 30_000;

function classifyTerminalFailure(event: ResponsesServerEvent): StreamTokenUsage['streamFailure'] {
  if (isNormalTerminalEventType(event.type)) return undefined;
  const error = event.error ?? event.response?.error;
  const explicitStatus = [event.status, error?.status, error?.statusCode].find(
    (status) => Number.isInteger(status) && status >= 400 && status <= 599,
  );
  const code = error?.code ?? event.code;
  const type = error?.type;
  // An unknown terminal failure is not evidence of a target outage. Status is
  // used only by the breaker; the client's event is passed through unchanged.
  const statusCode = explicitStatus ?? (
    type === 'rate_limit_error' || code === 'rate_limit_exceeded' ? 429
    : type === 'authentication_error' || code === 'invalid_api_key' ? 401
    : type === 'permission_error' || code === 'insufficient_permissions' ? 403
    : type === 'server_error' || code === 'server_error' || code === 'internal_server_error' ? 500
    : 400
  );
  const message = error?.message ?? event.message;
  return {
    statusCode,
    code: typeof code === 'string' ? code : undefined,
    message: typeof message === 'string' && message ? message : `Upstream returned ${event.type}`,
  };
}

export async function streamResponsesViaWebSocket(
  config: ProtocolConfig,
  requestBody: unknown,
  reply: FastifyReply,
  abortSignal: AbortSignal = new AbortController().signal,
): Promise<StreamTokenUsage> {
  abortSignal.throwIfAborted();
  if (!requestBody || typeof requestBody !== 'object' || Array.isArray(requestBody)) {
    throw Object.assign(new Error('Responses request body must be an object'), { status: 400 });
  }
  const upstreamFailure = new AbortController();
  const drainSignal = AbortSignal.any([abortSignal, upstreamFailure.signal]);
  const stream = streamUpstreamWebSocket(config, { body: requestBody }, abortSignal,
    (error) => upstreamFailure.abort(error));
  const streamChunks = new BoundedChunkRecorder();
  let streamFailure: StreamTokenUsage['streamFailure'];
  let result: ResponsesStreamResult | undefined;

  try {
    for (;;) {
      const next = await stream.next();
      if (next.done) {
        result = next.value;
        break;
      }
      abortSignal.throwIfAborted();
      if (reply.raw.destroyed || reply.raw.writableEnded) {
        throw new DOMException('Client aborted', 'AbortError');
      }
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        });
      }
      const event = next.value;
      if (isTerminalEvent(event)) streamFailure = classifyTerminalFailure(event);
      stripFieldRecursively(event, 'instructions');
      const frame = serverEventToSseFrame(event);
      streamChunks.record(frame);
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
  reply.raw.write('data: [DONE]\n\n');
  reply.raw.end();

  return {
    ...result.tokenUsage,
    streamChunks: streamChunks.chunks,
    tffbMs: result.tffbMs,
    ...(streamFailure && { streamFailed: true, streamFailure }),
  };
}
