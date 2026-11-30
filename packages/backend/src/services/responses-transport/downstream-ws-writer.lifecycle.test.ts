import type { WebSocket as DownstreamSocket } from '@fastify/websocket';
import { expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { STREAM_RESULT_EVENT_TYPE, WS_CLOSE_CODES } from './constants.js';
import { writeEventsToWebSocket } from './downstream-ws-writer.js';
import type { ResponsesStreamResult } from './types.js';

it('retains terminal usage when closing the downstream WebSocket', async () => {
  const socket = {
    readyState: Number(WebSocket.OPEN),
    bufferedAmount: 0,
    send: vi.fn(),
    close: vi.fn(() => { socket.readyState = WebSocket.CLOSING; }),
  };
  const result: ResponsesStreamResult = {
    tokenUsage: { promptTokens: 3, completionTokens: 4, totalTokens: 7, cachedTokens: 0 },
    terminalEventReceived: true,
    terminalEventType: 'response.completed',
    transportMode: 'ws_to_ws',
  };
  async function* events() {
    yield { type: 'response.completed' };
    yield { type: STREAM_RESULT_EVENT_TYPE, __result: result };
  }

  await expect(writeEventsToWebSocket(events(), {
    socket: socket as unknown as DownstreamSocket,
    closeOnTerminal: true,
  })).resolves.toEqual(result);
  expect(socket.send.mock.calls).toEqual([[JSON.stringify({ type: 'response.completed' })]]);
  expect(socket.close).toHaveBeenCalledWith(WS_CLOSE_CODES.NORMAL, 'stream_complete');
});
