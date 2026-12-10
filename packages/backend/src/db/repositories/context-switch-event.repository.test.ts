import { beforeEach, describe, expect, test, vi } from 'vitest';

const connectionMock = vi.hoisted(() => {
  let current: any = null;
  return {
    getDatabase: () => ({ getConnection: async () => current }),
    setConnection: (c: any) => {
      current = c;
    },
  };
});

vi.mock('../connection.js', () => ({ getDatabase: connectionMock.getDatabase }));

import { contextSwitchEventRepository } from './context-switch-event.repository.js';

function makeMockConnection(deleted = 0) {
  const query = vi.fn(async (_sql: string, _params?: unknown) => [{ affectedRows: deleted }]);
  return { query, release: vi.fn() };
}

describe('contextSwitchEventRepository.insertSwitchEvent', () => {
  beforeEach(() => {
    connectionMock.setConnection(null);
  });

  test('inserts an audit event row', async () => {
    const conn = makeMockConnection();
    connectionMock.setConnection(conn);

    await contextSwitchEventRepository.insertSwitchEvent({
      virtualKeyId: 'vk-1',
      sessionId: 'session-1',
      protocol: 'openai',
      sourceFingerprint: 'fp-old',
      targetFingerprint: 'fp-new',
      sourceContextVersion: 1,
      targetContextVersion: 2,
      strategy: 'cleaned',
      cleanedBlocks: 3,
      cleanedChars: 120,
    });

    const [sql, params] = conn.query.mock.calls[0];
    expect(sql).toContain('INSERT INTO context_switch_events');
    expect(params).toContain('fp-new');
    expect(params).toContain('cleaned');
  });
});

describe('contextSwitchEventRepository.cleanupOldSwitchEvents', () => {
  beforeEach(() => {
    connectionMock.setConnection(null);
  });

  test('issues a bounded DELETE by created_at', async () => {
    const conn = makeMockConnection(4);
    connectionMock.setConnection(conn);

    const n = await contextSwitchEventRepository.cleanupOldSwitchEvents(10_000, 1000, 200);

    expect(n).toBe(4);
    const [sql, params] = conn.query.mock.calls[0];
    expect(sql).toContain('DELETE FROM context_switch_events');
    expect(sql).toMatch(/created_at\s*<=\s*\?/);
    expect(sql).toMatch(/LIMIT \?/);
    expect(params).toEqual([9000, 200]);
  });
});
