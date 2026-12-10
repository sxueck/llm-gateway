import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import type { FastifyReply } from 'fastify';
import { streamResponsesViaWebSocket } from './responses-ws-adapter.js';
import type { UpstreamWsOptions } from './responses-transport/upstream-ws-adapter.js';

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

  const reuseScope = { virtualKeyId: 'vk-1', providerId: 'provider-1', sessionId: 'session-1' };

  function recordCompletedTurns() {
    const handshakes = vi.fn();
    const requests: unknown[] = [];
    server.on('connection', (socket) => {
      handshakes();
      socket.on('message', (data) => {
        requests.push(JSON.parse(data.toString()));
        socket.send(JSON.stringify({ type: 'response.completed', response: { id: `r${requests.length}` } }));
      });
    });
    return { handshakes, requests };
  }

  function sendTurn(previousResponseId?: string, scope = reuseScope, upstream = config(), signal?: AbortSignal) {
    const { reply } = mockReply();
    const body = { input: [{ role: 'user', content: 'hello' }], previous_response_id: previousResponseId };
    return bounded(streamResponsesViaWebSocket(upstream, body, reply, signal, { reuseScope: scope }));
  }

  it('continues 20 Responses turns over one upstream handshake without rewriting the input', async () => {
    const { handshakes, requests } = recordCompletedTurns();
    await sendTurn();
    for (let i = 1; i < 20; i++) await sendTurn(`r${i}`);

    expect(handshakes).toHaveBeenCalledOnce();
    expect(requests).toHaveLength(20);
    expect(requests[19]).toEqual({
      type: 'response.create', model: 'test', previous_response_id: 'r19',
      input: [{ role: 'user', content: 'hello' }],
    });
  });

  it.each([undefined, 'other-response'])('uses a fresh connection when the previous response is %s', async (id) => {
    const { handshakes } = recordCompletedTurns();
    await sendTurn();
    await sendTurn(id);
    expect(handshakes).toHaveBeenCalledTimes(2);
  });

  it.each(['virtualKeyId', 'providerId', 'sessionId'] as const)('isolates matching IDs across %s', async (field) => {
    const { handshakes } = recordCompletedTurns();
    await sendTurn();
    await sendTurn('r1', { ...reuseScope, [field]: 'changed' });
    expect(handshakes).toHaveBeenCalledTimes(2);
  });

  it.each(['apiKey', 'model'] as const)('does not reuse after the upstream %s changes', async (field) => {
    const { handshakes } = recordCompletedTurns();
    await sendTurn();
    await sendTurn('r1', reuseScope, { ...config(), [field]: 'changed' });
    expect(handshakes).toHaveBeenCalledTimes(2);
  });

  it('does not share an in-flight socket and discards it when the client aborts', async () => {
    let turn = 0;
    const sent = new EventEmitter();
    const handshakes = vi.fn();
    const sockets: WebSocket[] = [];
    server.on('connection', (socket) => {
      handshakes();
      socket.on('message', () => {
        sockets.push(socket);
        if (++turn === 2) sent.emit('continuation');
        else socket.send(JSON.stringify({ type: 'response.completed', response: { id: `r${turn}` } }));
      });
    });

    await sendTurn();
    const controller = new AbortController();
    const continuationSent = once(sent, 'continuation');
    const pending = sendTurn('r1', reuseScope, config(), controller.signal);
    void pending.catch(() => {});
    await bounded(continuationSent);
    await sendTurn('r1');
    const closed = once(sockets[1]!, 'close');
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await bounded(closed);
    await sendTurn('r1');

    expect(handshakes).toHaveBeenCalledTimes(3);
    expect(sockets[1]).toBe(sockets[0]);
    expect(new Set([sockets[0], sockets[2], sockets[3]]).size).toBe(3);
  });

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

  it('emits SSE keepalive comments during silent upstream waits after headersSent without recording them in streamChunks', async () => {
    onRequest((socket) => {
      socket.send(JSON.stringify({ type: 'response.created', response: { id: 'r-keepalive' } }));
      setTimeout(() => {
        socket.send(JSON.stringify({
          type: 'response.completed',
          response: { id: 'r-keepalive', usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 } },
        }));
        socket.close();
      }, 90);
    });

    const { reply, chunks, raw } = mockReply();
    const result = await bounded(
      streamResponsesViaWebSocket(config(), {}, reply, undefined, { keepaliveIntervalMs: 25 }),
      1500,
    );

    const pings = chunks.filter((c) => c === ': ping\n\n');
    expect(pings.length).toBeGreaterThanOrEqual(1);
    expect(result.streamChunks?.some((c) => c.includes(': ping'))).toBe(false);
    expect(chunks.join('')).toContain('event: response.completed');
    expect(chunks.join('')).toContain('data: [DONE]');
    expect(raw.writableEnded).toBe(true);
    expect(result.totalTokens).toBe(8);
  });

  it('does not emit SSE keepalive comments or writeHead before the first upstream event', async () => {
    onRequest(() => {});
    const { reply, chunks, raw } = mockReply();
    await expect(bounded(
      streamResponsesViaWebSocket(config(100), {}, reply, undefined, { keepaliveIntervalMs: 20 }),
    )).rejects.toMatchObject({ status: 504 });

    expect(raw.writeHead).not.toHaveBeenCalled();
    expect(chunks).toEqual([]);
  });

  it('preserves wsCloseCode 1009 when upstream closes with message-too-big before first event', async () => {
    onRequest((socket) => {
      socket.close(1009, 'payload too large');
    });
    const { reply, raw } = mockReply();
    await expect(bounded(streamResponsesViaWebSocket(config(), {}, reply)))
      .rejects.toMatchObject({ status: 502, wsCloseCode: 1009, wsCloseReason: 'payload too large' });

    expect(raw.writeHead).not.toHaveBeenCalled();
  });

  describe('fullReplay mode (Pi full-history replay)', () => {
    const replayTools = [
      {
        type: 'function',
        name: 'read_file',
        description: 'Read a UTF-8 file from the workspace',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
          additionalProperties: false,
        },
        strict: true,
      },
    ];

    const userTurn1 = {
      role: 'user',
      content: [{ type: 'input_text', text: 'What package version are we on?' }],
    };
    const assistantTurn1 = {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      status: 'completed',
      phase: 'final_answer',
      content: [{ type: 'output_text', text: 'I can inspect package.json for you.', annotations: [] }],
    };
    const userTurn2 = {
      role: 'user',
      content: [{ type: 'input_text', text: 'Please read package.json now.' }],
    };
    const commentaryTurn2 = {
      type: 'message',
      id: 'msg_2',
      role: 'assistant',
      status: 'completed',
      phase: 'commentary',
      content: [{ type: 'output_text', text: 'Reading package.json.', annotations: [] }],
    };
    const toolCallTurn2 = {
      type: 'function_call',
      id: 'fc_1',
      call_id: 'call_read_1',
      name: 'read_file',
      arguments: '{"path":"package.json"}',
      status: 'completed',
    };
    const toolOutputTurn3 = {
      type: 'function_call_output',
      call_id: 'call_read_1',
      output: '{"name":"llm-gateway","version":"0.2.4"}',
    };
    const assistantTurn3 = {
      type: 'message',
      id: 'msg_3',
      role: 'assistant',
      status: 'completed',
      phase: 'final_answer',
      content: [{ type: 'output_text', text: 'The workspace version is 0.2.4.', annotations: [] }],
    };

    function reverseKeys<T>(value: T): T {
      if (Array.isArray(value)) return value.map(reverseKeys) as T;
      if (value && typeof value === 'object') {
        return Object.fromEntries(
          Object.entries(value).reverse().map(([key, item]) => [key, reverseKeys(item)]),
        ) as T;
      }
      return value;
    }

    function replayUpstream(overrides: Partial<ReturnType<typeof config>> = {}) {
      return { ...config(), model: 'gpt-6.1-terra', ...overrides };
    }

    function replayBody(input: unknown[], overrides: Record<string, unknown> = {}) {
      return {
        model: 'gpt-6.1-terra',
        instructions: 'You are Pi, a concise coding assistant.',
        tools: replayTools,
        input,
        ...overrides,
      };
    }

    function completedEvent(id: string, output: unknown[]) {
      return {
        type: 'response.completed',
        response: { id, status: 'completed', output },
      };
    }

    function recordReplayTurns(turnEvents: Array<Record<string, unknown> | Record<string, unknown>[]>) {
      const handshakes = vi.fn();
      const requests: Record<string, unknown>[] = [];
      server.on('connection', (socket) => {
        handshakes();
        socket.on('message', (data) => {
          const index = requests.length;
          requests.push(JSON.parse(data.toString()));
          const scripted = turnEvents[index] ?? completedEvent(`resp_${index + 1}`, [assistantTurn3]);
          const frames = Array.isArray(scripted) ? scripted : [scripted];
          for (const frame of frames) socket.send(JSON.stringify(frame));
        });
      });
      return { handshakes, requests };
    }

    async function sendReplayTurn(
      body: Record<string, unknown>,
      options: UpstreamWsOptions = { reuseScope, fullReplay: true },
      upstream = replayUpstream(),
    ) {
      const { reply, chunks, raw } = mockReply();
      await bounded(streamResponsesViaWebSocket(upstream, body, reply, undefined, options));
      return { chunks, raw };
    }

    function expectFullFallback(
      handshakes: ReturnType<typeof vi.fn>,
      requests: Record<string, unknown>[],
      expectedBody: Record<string, unknown>,
    ) {
      expect(handshakes).toHaveBeenCalledTimes(2);
      expect(requests).toHaveLength(2);
      expect(requests[1]).toEqual({ type: 'response.create', ...expectedBody });
      expect(requests[1]).not.toHaveProperty('previous_response_id');
    }

    it('reuses one handshake across 3 Pi-style turns (text output, tool call, then tool output) ignoring replayed object key order', async () => {
      const { handshakes, requests } = recordReplayTurns([
        [
          { type: 'response.created', response: { id: 'resp_1', status: 'in_progress' } },
          { type: 'response.output_text.delta', delta: 'I can inspect package.json for you.' },
          { type: 'response.output_item.done', item: assistantTurn1 },
          completedEvent('resp_1', [assistantTurn1]),
        ],
        [
          { type: 'response.created', response: { id: 'resp_2', status: 'in_progress' } },
          { type: 'response.output_item.done', item: commentaryTurn2 },
          { type: 'response.output_item.done', item: toolCallTurn2 },
          completedEvent('resp_2', [commentaryTurn2, toolCallTurn2]),
        ],
        [
          { type: 'response.created', response: { id: 'resp_3', status: 'in_progress' } },
          { type: 'response.output_item.done', item: assistantTurn3 },
          completedEvent('resp_3', [assistantTurn3]),
        ],
      ]);

      const reorderedAssistant1 = reverseKeys(assistantTurn1);
      const reorderedCommentary2 = reverseKeys(commentaryTurn2);
      const reorderedToolCall2 = reverseKeys(toolCallTurn2);
      expect(JSON.stringify(reorderedAssistant1)).not.toBe(JSON.stringify(assistantTurn1));
      expect(JSON.stringify(reorderedToolCall2)).not.toBe(JSON.stringify(toolCallTurn2));

      const turn1Body = replayBody([userTurn1]);
      const turn2Body = replayBody([reverseKeys(userTurn1), reorderedAssistant1, userTurn2]);
      const turn3Body = replayBody([
        userTurn1,
        reorderedAssistant1,
        reverseKeys(userTurn2),
        reorderedCommentary2,
        reorderedToolCall2,
        toolOutputTurn3,
      ]);

      const r1 = await sendReplayTurn(turn1Body);
      const r2 = await sendReplayTurn(turn2Body);
      const r3 = await sendReplayTurn(turn3Body);

      expect(handshakes).toHaveBeenCalledOnce();
      expect(requests).toHaveLength(3);
      expect(requests[0]).toEqual({ type: 'response.create', ...turn1Body });
      expect(requests[0]).not.toHaveProperty('previous_response_id');
      expect(requests[1]).toEqual({
        type: 'response.create',
        ...replayBody([userTurn2]),
        previous_response_id: 'resp_1',
      });
      expect(requests[2]).toEqual({
        type: 'response.create',
        ...replayBody([toolOutputTurn3]),
        previous_response_id: 'resp_2',
      });
      for (const result of [r1, r2, r3]) {
        expect(result.chunks.join('')).toContain('event: response.completed');
        expect(result.chunks.join('')).toContain('data: [DONE]');
        expect(result.raw.writableEnded).toBe(true);
      }
    });

    it('reuses when upstream terminal output includes logprobs: [] and phase: null omitted by Pi on replay', async () => {
      const upstreamAssistant = {
        ...assistantTurn1,
        phase: null,
        content: [{ type: 'output_text', text: 'I can inspect package.json for you.', annotations: [], logprobs: [] }],
      };
      const { handshakes, requests } = recordReplayTurns([
        completedEvent('resp_1', [upstreamAssistant]),
        completedEvent('resp_2', [assistantTurn3]),
      ]);

      await sendReplayTurn(replayBody([userTurn1]));
      const replayedAssistant = {
        type: 'message',
        id: assistantTurn1.id,
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: 'I can inspect package.json for you.', annotations: [] }],
      };
      await sendReplayTurn(replayBody([userTurn1, replayedAssistant, userTurn2]));

      expect(handshakes).toHaveBeenCalledOnce();
      expect(requests).toHaveLength(2);
      expect(requests[1]).toEqual({
        type: 'response.create',
        ...replayBody([userTurn2]),
        previous_response_id: 'resp_1',
      });
    });

    it('replays the unchanged full Pi payload once if the first event rejects the synthesized ID', async () => {
      const { handshakes, requests } = recordReplayTurns([
        completedEvent('resp_1', [assistantTurn1]),
        { type: 'error', code: 'previous_response_not_found' },
        completedEvent('resp_2', [assistantTurn3]),
      ]);
      await sendReplayTurn(replayBody([userTurn1], { store: false }));
      const full = replayBody([userTurn1, assistantTurn1, userTurn2], { store: false });
      const { chunks } = await sendReplayTurn(full);

      expect(handshakes).toHaveBeenCalledTimes(2);
      expect(requests).toHaveLength(3);
      expect(requests[1]).toMatchObject({ previous_response_id: 'resp_1', input: [userTurn2] });
      expect(requests[2]).toEqual({ type: 'response.create', ...full });
      expect(chunks.join('')).toContain('event: response.completed');
      expect(chunks.join('')).not.toContain('previous_response_not_found');
    });

    it('does not replay after an upstream event has already been relayed', async () => {
      const { handshakes, requests } = recordReplayTurns([
        completedEvent('resp_1', [assistantTurn1]),
        [{ type: 'response.created' }, { type: 'error', code: 'previous_response_not_found' }],
      ]);
      await sendReplayTurn(replayBody([userTurn1]));
      const { chunks } = await sendReplayTurn(replayBody([userTurn1, assistantTurn1, userTurn2]));

      expect(handshakes).toHaveBeenCalledOnce();
      expect(requests).toHaveLength(2);
      expect(chunks.join('')).toContain('previous_response_not_found');
    });

    function recordFallback(firstTerminalEvent: Record<string, unknown> = completedEvent('resp_1', [assistantTurn1])) {
      return recordReplayTurns([firstTerminalEvent]);
    }

    it.each([
      [
        'edited prior user text',
        [
          { role: 'user', content: [{ type: 'input_text', text: 'What package version is installed?' }] },
          assistantTurn1,
          userTurn2,
        ],
      ],
      [
        'edited replayed assistant text',
        [
          userTurn1,
          { ...assistantTurn1, content: [{ type: 'output_text', text: 'Edited response.', annotations: [] }] },
          userTurn2,
        ],
      ],
      [
        'changed message phase',
        [userTurn1, { ...assistantTurn1, phase: 'commentary' }, userTurn2],
      ],
      [
        'omitted message id/status/phase',
        [userTurn1, { type: 'message', role: 'assistant', content: assistantTurn1.content }, userTurn2],
      ],
      [
        'added extra field on replayed item',
        [userTurn1, { ...assistantTurn1, extra: 'unexpected' }, userTurn2],
      ],
      [
        'no new suffix items',
        [userTurn1, assistantTurn1],
      ],
    ])('falls back to a fresh handshake with intact full body on history edit (%s)', async (_label, editedInput) => {
      const { handshakes, requests } = recordFallback();
      await sendReplayTurn(replayBody([userTurn1]));
      const turn2Body = replayBody(editedInput);
      await sendReplayTurn(turn2Body);

      expectFullFallback(handshakes, requests, turn2Body);
    });

    it('falls back to a fresh handshake when tool call arguments string whitespace changes', async () => {
      const { handshakes, requests } = recordFallback(completedEvent('resp_1', [commentaryTurn2, toolCallTurn2]));
      await sendReplayTurn(replayBody([userTurn1]));
      const turn2Body = replayBody([
        userTurn1,
        commentaryTurn2,
        { ...toolCallTurn2, arguments: '{"path": "package.json"}' },
        toolOutputTurn3,
      ]);
      await sendReplayTurn(turn2Body);

      expectFullFallback(handshakes, requests, turn2Body);
    });

    it.each([
      ['instructions', { instructions: 'Different system prompt.' }],
      ['tools', { tools: [...replayTools, { type: 'function', name: 'list_dir', parameters: { type: 'object', properties: {} } }] }],
      ['reasoning', { reasoning: { effort: 'high' } }],
    ])('falls back to a fresh handshake with intact full body when request config %s changes', async (_label, bodyOverrides) => {
      const { handshakes, requests } = recordFallback();
      await sendReplayTurn(replayBody([userTurn1]));
      const turn2Body = replayBody([userTurn1, assistantTurn1, userTurn2], bodyOverrides);
      await sendReplayTurn(turn2Body);

      expectFullFallback(handshakes, requests, turn2Body);
    });

    it.each([
      ['apiKey', () => ({ upstream: replayUpstream({ apiKey: 'other-key' }), options: { reuseScope, fullReplay: true } })],
      ['model', () => ({ upstream: replayUpstream({ model: 'gpt-6.1-terra-alt' }), options: { reuseScope, fullReplay: true } })],
      ['baseUrl', () => ({ upstream: replayUpstream({ baseUrl: `${baseUrl}/alt-route` }), options: { reuseScope, fullReplay: true } })],
      ['virtualKeyId', () => ({ upstream: replayUpstream(), options: { reuseScope: { ...reuseScope, virtualKeyId: 'vk-2' }, fullReplay: true } })],
      ['providerId', () => ({ upstream: replayUpstream(), options: { reuseScope: { ...reuseScope, providerId: 'provider-2' }, fullReplay: true } })],
      ['sessionId', () => ({ upstream: replayUpstream(), options: { reuseScope: { ...reuseScope, sessionId: 'session-2' }, fullReplay: true } })],
    ])('falls back to a fresh handshake with intact full body when route %s changes', async (_label, buildNext) => {
      const { handshakes, requests } = recordFallback();
      await sendReplayTurn(replayBody([userTurn1]));
      const turn2Body = replayBody([userTurn1, assistantTurn1, userTurn2]);
      const { upstream, options } = buildNext();
      await sendReplayTurn(turn2Body, options, upstream);

      expectFullFallback(handshakes, requests, { ...turn2Body, model: upstream.model });
    });

    it.each([
      ['flag omitted on turn 2', { reuseScope, fullReplay: true }, { reuseScope }],
      ['flag false on turn 2', { reuseScope, fullReplay: true }, { reuseScope, fullReplay: false }],
      ['flag omitted on turn 1', { reuseScope }, { reuseScope, fullReplay: true }],
      ['reuseScope omitted', { fullReplay: true }, { fullReplay: true }],
    ] as Array<[string, UpstreamWsOptions, UpstreamWsOptions]>)(
      'falls back to a fresh handshake with intact full body when %s',
      async (_label, turn1Options, turn2Options) => {
        const { handshakes, requests } = recordFallback();
        await sendReplayTurn(replayBody([userTurn1]), turn1Options);
        const turn2Body = replayBody([userTurn1, assistantTurn1, userTurn2]);
        await sendReplayTurn(turn2Body, turn2Options);

        expectFullFallback(handshakes, requests, turn2Body);
      },
    );

    it.each([
      ['completed response without output', { type: 'response.completed', response: { id: 'resp_1', status: 'completed' } }],
      ['completed response with empty output', { type: 'response.completed', response: { id: 'resp_1', status: 'completed', output: [] } }],
      ['incomplete terminal event', { type: 'response.incomplete', response: { id: 'resp_1', status: 'incomplete', output: [assistantTurn1] } }],
      ['failed terminal event', { type: 'response.failed', response: { id: 'resp_1', status: 'failed', error: { code: 'server_error', message: 'upstream failed' } } }],
      ['completed response without id', { type: 'response.completed', response: { status: 'completed', output: [assistantTurn1] } }],
    ])('falls back to a fresh handshake with intact full body on missing terminal output (%s)', async (_label, firstTerminalEvent) => {
      const { handshakes, requests } = recordFallback(firstTerminalEvent);
      await sendReplayTurn(replayBody([userTurn1]));
      const turn2Body = replayBody([userTurn1, assistantTurn1, userTurn2]);
      await sendReplayTurn(turn2Body);

      expectFullFallback(handshakes, requests, turn2Body);
    });
  });
});
