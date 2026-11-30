import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import type { FastifyReply } from 'fastify';
import { streamResponsesViaWebSocket } from './responses-ws-adapter.js';

function mockReply(onWrite?: (chunk: string) => void) {
  const chunks: string[] = [];
  const raw = {
    headersSent: false,
    writableEnded: false,
    writeHead: vi.fn(() => { raw.headersSent = true; }),
    write: vi.fn((chunk: string) => { chunks.push(chunk); onWrite?.(chunk); return true; }),
    end: vi.fn(() => { raw.writableEnded = true; }),
  };
  return { reply: { raw } as unknown as FastifyReply, raw, chunks };
}

// Bound broken lifecycle implementations so a regression fails rather than hanging the suite.
async function bounded<T>(promise: Promise<T>, ms = 1000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('operation did not settle')), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

describe('Responses WebSocket lifecycle', () => {
  let server: WebSocketServer;
  let baseUrl: string;

  beforeEach(async () => {
    server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (typeof address === 'string' || !address) throw new Error('No server port');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    for (const client of server.clients) client.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function config(timeout?: number) {
    return { provider: 'test', apiKey: 'key', model: 'test', baseUrl, modelAttributes: { timeout } };
  }

  function onRequest(callback: (socket: WebSocket) => void) {
    server.once('connection', (socket) => socket.once('message', () => callback(socket)));
  }

  it('rejects an abort after the first event, closes upstream, and omits DONE', async () => {
    const controller = new AbortController();
    let socketClosed!: () => void;
    const closed = new Promise<void>((resolve) => { socketClosed = resolve; });
    onRequest((socket) => {
      socket.once('close', socketClosed);
      socket.send(JSON.stringify({ type: 'response.created', response: { id: 'r1' } }));
    });
    const { reply, chunks } = mockReply(() => controller.abort());
    await expect(bounded(streamResponsesViaWebSocket(config(), {}, reply, controller.signal)))
      .rejects.toMatchObject({ name: 'AbortError' });
    await bounded(closed);
    expect(chunks.join('')).toContain('event: response.created');
    expect(chunks.join('')).not.toContain('[DONE]');
  });

  it('settles an upstream disconnect while the downstream is waiting for drain', async () => {
    let upstream!: WebSocket;
    onRequest(socket => {
      upstream = socket;
      socket.send(JSON.stringify({ type: 'response.created' }));
    });
    const { reply, raw, chunks } = mockReply();
    const events = new EventEmitter();
    Object.assign(raw, { on: events.on.bind(events), off: events.off.bind(events) });
    raw.write.mockImplementation(chunk => {
      chunks.push(chunk);
      upstream.close();
      return false;
    });
    const controller = new AbortController();
    try {
      await expect(bounded(streamResponsesViaWebSocket(config(), {}, reply, controller.signal)))
        .rejects.toMatchObject({ status: 502, message: 'Upstream WebSocket closed before terminal event' });
      expect(controller.signal.aborted).toBe(false);
      expect(events.listenerCount('drain')).toBe(0);
      expect(events.listenerCount('close')).toBe(0);
      expect(chunks.join('')).toContain('event: response.created');
      expect(chunks.join('')).not.toContain('[DONE]');
    } finally {
      controller.abort();
    }
  });

  it('releases a downstream that never drains after the upstream completed', async () => {
    const controller = new AbortController();
    onRequest(socket => socket.send(JSON.stringify({ type: 'response.completed' })));
    const { reply, raw, chunks } = mockReply();
    const events = new EventEmitter();
    const terminalWritten = once(events, 'terminalWritten');
    const destroy = vi.fn();
    Object.assign(raw, { on: events.on.bind(events), off: events.off.bind(events), destroy });
    raw.write.mockImplementation(chunk => {
      chunks.push(chunk);
      if (chunk.startsWith('event: response.completed')) events.emit('terminalWritten');
      return false;
    });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const pending = streamResponsesViaWebSocket(config(), {}, reply, controller.signal);
      void pending.catch(() => {});
      await terminalWritten;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(destroy).toHaveBeenCalledOnce();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(events.listenerCount('drain')).toBe(0);
      expect(events.listenerCount('close')).toBe(0);
      expect(chunks.join('')).not.toContain('[DONE]');
    } finally {
      controller.abort();
      vi.useRealTimers();
    }
  });

  it('does not connect with an already aborted signal', async () => {
    const connection = vi.fn();
    server.on('connection', connection);
    const controller = new AbortController();
    controller.abort();
    const { reply, raw } = mockReply();
    await expect(bounded(streamResponsesViaWebSocket(config(), {}, reply, controller.signal)))
      .rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(connection).not.toHaveBeenCalled();
    expect(raw.writeHead).not.toHaveBeenCalled();
    expect(raw.write).not.toHaveBeenCalled();
  });

  it('times out a stalled upstream before writing headers', async () => {
    onRequest(() => {});
    const { reply, raw } = mockReply();
    await expect(bounded(streamResponsesViaWebSocket(config(50), {}, reply)))
      .rejects.toMatchObject({ status: 504 });
    expect(raw.writeHead).not.toHaveBeenCalled();
    expect(raw.write).not.toHaveBeenCalled();
  });

  it('rejects malformed upstream JSON with status 502', async () => {
    onRequest((socket) => socket.send('{not json'));
    const { reply, raw } = mockReply();
    await expect(bounded(streamResponsesViaWebSocket(config(), {}, reply)))
      .rejects.toMatchObject({ status: 502 });
    expect(raw.writeHead).not.toHaveBeenCalled();
    expect(raw.write).not.toHaveBeenCalled();
  });

  it('keeps the upstream handshake rejection status and does not start SSE', async () => {
    const http = createServer((_request, response) => {
      response.writeHead(401).end();
    });
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    try {
      const address = http.address();
      if (typeof address === 'string' || !address) throw new Error('No server port');
      const { reply, raw } = mockReply();
      await expect(bounded(streamResponsesViaWebSocket(
        { ...config(), baseUrl: `http://127.0.0.1:${address.port}/v1` }, {}, reply,
      ))).rejects.toMatchObject({ status: 401 });
      expect(raw.writeHead).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => http.close(() => resolve()));
    }
  });

  it.each(['response.completed', 'response.failed'])('forwards %s and retains usage and failure details', async (type) => {
    const response = {
      id: 'r1',
      ...(type === 'response.failed' ? { status: 'failed', error: { code: 'server_error', message: 'upstream failed' } } : {}),
      usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
    };
    onRequest((socket) => socket.send(JSON.stringify({ type, response })));
    const { reply, chunks, raw } = mockReply();
    const result = await bounded(streamResponsesViaWebSocket(config(), {}, reply));
    expect(chunks.join('')).toContain(`event: ${type}\n`);
    expect(chunks.join('')).toContain(`data: ${JSON.stringify({ type, response })}`);
    expect(chunks.join('')).toContain('data: [DONE]');
    expect(raw.writableEnded).toBe(true);
    expect(result).toMatchObject({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
    if (type === 'response.failed') {
      expect(result).toMatchObject({ streamFailed: true, streamFailure: { message: 'upstream failed' } });
    }
  });
});
