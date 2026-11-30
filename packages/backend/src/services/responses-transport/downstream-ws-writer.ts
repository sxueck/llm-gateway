/**
 * Downstream WebSocket writer.
 *
 * Consumes an async iterable of `ResponsesServerEvent` and sends
 * each event as a JSON text frame over a WebSocket.
 */

import type { WebSocket as WsWebSocket } from '@fastify/websocket';
import { WebSocket } from 'ws';
import type { ResponsesServerEvent, ResponsesStreamResult } from './types.js';
import { isTerminalEvent, serverEventToWsFrame } from './helpers.js';
import { STREAM_RESULT_EVENT_TYPE, WS_CLOSE_CODES } from './constants.js';

const MAX_WS_BUFFER_BYTES = 16 * 1024 * 1024;

export function sendResponsesWsFrame(socket: WsWebSocket, event: ResponsesServerEvent): void {
  const frame = serverEventToWsFrame(event);
  // A close handshake would sit behind the buffered frames of a slow peer.
  if (socket.bufferedAmount + Buffer.byteLength(frame) > MAX_WS_BUFFER_BYTES) {
    socket.terminate();
    throw new Error('Downstream WebSocket send buffer exceeded its limit');
  }
  socket.send(frame);
}

export interface DownstreamWsWriterOptions {
  socket: WsWebSocket;
  /** Close the socket with NORMAL (1000) after a terminal event.
   *  Default: false (keep connection open for follow-up requests). */
  closeOnTerminal?: boolean;
  logPrefix?: string;
}

export async function writeEventsToWebSocket(
  events: AsyncIterable<ResponsesServerEvent>,
  options: DownstreamWsWriterOptions
): Promise<ResponsesStreamResult> {
  const { socket, closeOnTerminal = false } = options;

  let result: ResponsesStreamResult | undefined;
  let terminalEventReceived = false;
  let terminalEventType: string | undefined;

  for await (const event of events) {
    // A terminal event can already have moved the socket to CLOSING.
    if (event.type === STREAM_RESULT_EVENT_TYPE) {
      result = event.__result as ResponsesStreamResult;
      continue;
    }

    if (socket.readyState !== WebSocket.OPEN) {
      break;
    }

    try {
      sendResponsesWsFrame(socket, event);
    } catch (err: any) {
      throw new Error(`Failed to send WS frame: ${err.message}`);
    }

    if (isTerminalEvent(event)) {
      terminalEventReceived = true;
      terminalEventType = event.type;
      if (closeOnTerminal) {
        socket.close(WS_CLOSE_CODES.NORMAL, 'stream_complete');
      }
      // Keep reading to collect the final usage even when the socket was closed.
    }
  }

  if (result) {
    return result;
  }

  return {
    tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 },
    terminalEventReceived,
    terminalEventType,
    transportMode: 'ws_to_http_sse',
  };
}
