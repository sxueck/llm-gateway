import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { UpstreamWsSessionPool } from './upstream-ws-session-pool.js';
import { completedReplay, fullReplayRequest } from './full-replay.js';

function mockSocket() {
  const events = new EventEmitter();
  const socket = Object.assign(events, { readyState: WebSocket.OPEN, terminate: vi.fn() });
  return { socket: socket as unknown as WebSocket, events, terminate: socket.terminate };
}

afterEach(() => vi.useRealTimers());

it('expires an idle connection even if nothing requests it', () => {
  vi.useFakeTimers();
  const pool = new UpstreamWsSessionPool(60_000);
  const { socket, terminate, events } = mockSocket();
  pool.keep('session', 'r1', socket);

  vi.advanceTimersByTime(59_999);
  expect(terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(terminate).toHaveBeenCalledOnce();
  expect(events.listenerCount('message')).toBe(0);
  expect(pool.take('session', 'r1')).toBeUndefined();
});

it('declines an otherwise matching full replay after expiry even before its idle timer fires', () => {
  vi.useFakeTimers();
  const pool = new UpstreamWsSessionPool();
  const { socket, terminate } = mockSocket();
  const user = { role: 'user', content: 'first' };
  const output = { type: 'message', role: 'assistant', content: 'answer' };
  const first = fullReplayRequest({ input: [user] })!;
  const next = fullReplayRequest({ input: [user, output, { role: 'user', content: 'next' }] })!;
  pool.keep('session', 'r1', socket, completedReplay(first, { output: [output] }));
  vi.setSystemTime(Date.now() + 60_000);
  expect(pool.takeForReplay('session', next)).toEqual({ reason: 'expired' });
  expect(terminate).toHaveBeenCalledOnce();
});

it('evicts the oldest idle connection at capacity and removes checked-out listeners', () => {
  const pool = new UpstreamWsSessionPool(60_000, 1);
  const oldest = mockSocket();
  const newest = mockSocket();
  pool.keep('old', 'r1', oldest.socket);
  pool.keep('new', 'r2', newest.socket);

  expect(oldest.terminate).toHaveBeenCalledOnce();
  expect(pool.take('old', 'r1')).toBeUndefined();
  expect(pool.take('new', 'r2')).toBe(newest.socket);
  expect(pool.take('new', 'r2')).toBeUndefined();
  expect(newest.events.listenerCount('message')).toBe(0);
  expect(newest.terminate).not.toHaveBeenCalled();
});

it('discards a connection if application data arrives while idle', () => {
  const pool = new UpstreamWsSessionPool();
  const { socket, events, terminate } = mockSocket();
  pool.keep('session', 'r1', socket);
  events.emit('message', Buffer.from('unexpected event'));
  expect(terminate).toHaveBeenCalledOnce();
  expect(pool.take('session', 'r1')).toBeUndefined();
});
