import { beforeEach, describe, expect, it, vi } from 'vitest';

const conn = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn() }));
vi.mock('../connection.js', () => ({ getDatabase: () => ({ getConnection: async () => conn }) }));
import { classifyFailure, userApiRequestRepository } from './user-api-request.repository.js';

// 授权 scope 的三个要件：当前绑定 JOIN、归属防护、日志开关（不按绑定时间截断历史）。
const SCOPE_JOIN = 'uvk.virtual_key_id = ar.virtual_key_id AND uvk.user_id = ?';
const OWNER_GUARD = '(vk.personal_owner_id IS NULL OR vk.personal_owner_id = uvk.user_id)';
const LOGGING = '(vk.disable_logging IS NULL OR vk.disable_logging = 0)';
const WINDOW = 'AND ar.created_at >= ? AND ar.created_at < ?';
const FORBIDDEN_COLUMNS = [
  'error_message',
  'request_body',
  'response_body',
  'request_params_json',
  'response_meta_json',
  'ip',
  'user_agent',
  'session_id',
  'run_id',
  'route_log_id',
  'provider',
];

function sqlOf(index: number): string {
  return conn.query.mock.calls[index][0] as string;
}
function paramsOf(index: number): unknown[] {
  return conn.query.mock.calls[index][1] as unknown[];
}

/** 每条读路径都必须带着同一份 scope，且包含绑定前历史与已绑定的普通/专属密钥。 */
function expectScoped(sql: string) {
  expect(sql).toContain(SCOPE_JOIN);
  expect(sql).toContain(OWNER_GUARD);
  expect(sql).toContain(LOGGING);
  expect(sql).not.toContain('ar.created_at >= uvk.created_at');
  // user_virtual_keys 只作为当前绑定的 JOIN 出现一次：没有子查询去数绑定人数，
  // 也没有旧实现的 IN (绑定 ID 列表)。
  expect(sql.match(/user_virtual_keys/g)).toHaveLength(1);
  expect(sql).not.toMatch(/\(\s*SELECT\b/);
  expect(sql).not.toMatch(/\bIN\s*\(/);
}

describe('user request repository scope', () => {
  beforeEach(() => {
    conn.query.mockReset();
    conn.release.mockReset();
  });

  it('restricts list count/data to bound keys of the signed-in user including history', async () => {
    conn.query
      .mockResolvedValueOnce([[{ total: '42' }]])
      .mockResolvedValueOnce([[
        {
          id: 'r1',
          virtual_key_id: 'k1',
          virtual_key_name: 'mine',
          model: 'gpt',
          prompt_tokens: 3,
          completion_tokens: 2,
          total_tokens: 5,
          status: 'error',
          response_time: null,
          created_at: 1_700_000_000_000,
          // 白名单之外的列即使被驱动带回也会在映射时丢掉
          error_message: 'private upstream text',
          request_body: 'private prompt',
          ip: '10.0.0.1',
        },
      ]]);

    const page = await userApiRequestRepository.listForUser({ userId: 'u1', limit: 20, offset: 40 });

    expectScoped(sqlOf(0));
    expectScoped(sqlOf(1));
    expect(paramsOf(0)).toEqual(['u1']);
    expect(paramsOf(1)).toEqual(['u1', 20, 40]);
    expect(sqlOf(1)).toMatch(/ORDER BY ar\.created_at DESC\s+LIMIT \? OFFSET \?/);
    for (const column of FORBIDDEN_COLUMNS) {
      expect(sqlOf(1)).not.toContain(column);
    }
    expect(sqlOf(1)).toContain('vk.name AS virtual_key_name');
    expect(page).toEqual({
      data: [{
        id: 'r1',
        virtual_key_id: 'k1',
        virtual_key_name: 'mine',
        model: 'gpt',
        prompt_tokens: 3,
        completion_tokens: 2,
        total_tokens: 5,
        status: 'error',
        response_time: null,
        created_at: 1_700_000_000_000,
      }],
      total: 42,
      page: 3,
      pageSize: 20,
      totalPages: 3,
    });
    expect(JSON.stringify(page)).not.toContain('private');
    expect(conn.release).toHaveBeenCalledTimes(1);
  });

  it('skips the data query when total is 0 or offset exceeds total', async () => {
    conn.query.mockResolvedValueOnce([[{ total: 0 }]]);
    const emptyPage = await userApiRequestRepository.listForUser({ userId: 'u1', limit: 20, offset: 0 });
    expect(emptyPage).toEqual({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 0 });
    expect(conn.query).toHaveBeenCalledTimes(1);

    conn.query.mockReset();
    conn.query.mockResolvedValueOnce([[{ total: 5 }]]);
    const outOfRange = await userApiRequestRepository.listForUser({ userId: 'u1', limit: 20, offset: 20 });
    expect(outOfRange).toEqual({ data: [], total: 5, page: 2, pageSize: 20, totalPages: 1 });
    expect(conn.query).toHaveBeenCalledTimes(1);
  });

  it('appends list filters after the scope parameters', async () => {
    conn.query.mockResolvedValueOnce([[{ total: 1 }]]).mockResolvedValueOnce([[]]);
    await userApiRequestRepository.listForUser({
      userId: 'u1',
      virtualKeyId: 'k1',
      limit: 10,
      offset: 0,
      startTime: 100,
      endTime: 200,
      status: 'error',
      model: 'gpt',
    });
    for (const sql of [sqlOf(0), sqlOf(1)]) {
      expect(sql).toContain('AND ar.virtual_key_id = ?');
      expect(sql).toContain('AND ar.created_at >= ?');
      expect(sql).toContain('AND ar.created_at < ?');
      expect(sql).toContain('AND ar.status = ?');
      expect(sql).toContain('AND ar.model = ?');
    }
    expect(paramsOf(0)).toEqual(['u1', 'k1', 100, 200, 'error', 'gpt']);
    expect(paramsOf(1)).toEqual(['u1', 'k1', 100, 200, 'error', 'gpt', 10, 0]);
  });

  it('derives detail failureCategory from the raw error without returning it', async () => {
    conn.query.mockResolvedValueOnce([[
      {
        id: 'r1',
        virtual_key_id: 'k1',
        virtual_key_name: null,
        model: 'gpt',
        prompt_tokens: 3,
        completion_tokens: 2,
        total_tokens: 5,
        status: 'error',
        response_time: 1200,
        created_at: 1_700_000_000_000,
        failure_source: 'upstream timeout: private endpoint',
      },
    ]]);

    const detail = await userApiRequestRepository.getByIdForUser('r1', 'u1');

    expectScoped(sqlOf(0));
    expect(sqlOf(0)).toContain('AND ar.id = ?');
    // 原文只以私有别名 failure_source 进入进程，用于归类
    expect(sqlOf(0)).toContain('ar.error_message AS failure_source');
    expect(paramsOf(0)).toEqual(['u1', 'r1']);
    expect(detail).toEqual({
      id: 'r1',
      virtual_key_id: 'k1',
      virtual_key_name: null,
      model: 'gpt',
      prompt_tokens: 3,
      completion_tokens: 2,
      total_tokens: 5,
      status: 'error',
      response_time: 1200,
      created_at: 1_700_000_000_000,
      failureCategory: 'timeout',
    });
    expect(JSON.stringify(detail)).not.toContain('private');
    expect(detail).not.toHaveProperty('failure_source');
    expect(conn.release).toHaveBeenCalledTimes(1);
  });

  it('returns undefined when the detail row is outside the scope', async () => {
    conn.query.mockResolvedValueOnce([[]]);
    expect(await userApiRequestRepository.getByIdForUser('r1', 'u1')).toBeUndefined();
    expect(conn.release).toHaveBeenCalledTimes(1);
  });

  it('scopes context and session queries without personal_owner_id or binding-time cutoffs', async () => {
    conn.query.mockResolvedValueOnce([[
      { ip: '127.0.0.1', request_body: 'req', response_body: 'res', session_id: 's1' },
    ]]);
    const ctx = await userApiRequestRepository.getContextForUser('r1', 'u1');
    expectScoped(sqlOf(0));
    expect(paramsOf(0)).toEqual(['u1', 'r1']);
    expect(ctx).toEqual({ ip: '127.0.0.1', requestBody: 'req', responseBody: 'res', sessionId: 's1' });

    conn.query.mockReset();
    conn.query
      .mockResolvedValueOnce([[{ id: 'r1', session_id: 's1', virtual_key_id: 'k1', ip: '127.0.0.1', created_at: 1_000 }]])
      .mockResolvedValueOnce([[{ id: 'r1', created_at: 1_000, model: 'gpt', status: 'success' }]]);
    const session = await userApiRequestRepository.getSessionForUser('r1', 'u1');
    expectScoped(sqlOf(0));
    expectScoped(sqlOf(1));
    expect(paramsOf(0)).toEqual(['u1', 'r1']);
    expect(paramsOf(1)).toEqual(['u1', 's1', 'k1', 501]);
    expect(session?.strategy).toBe('explicit');
    expect(conn.release).toHaveBeenCalledTimes(2);
  });

  it('aggregates stats across all bound keys into last24h and last7d and zeroes sharedLast7d', async () => {
    const now = 1_700_000_000_000;
    conn.query.mockResolvedValueOnce([[
      { total7d: '3', failed7d: '1', tokens7d: '120', total24h: '2', failed24h: '1', tokens24h: '20' },
    ]]);

    const stats = await userApiRequestRepository.getStatsForUser('u1', now);

    expect(conn.query).toHaveBeenCalledTimes(1);
    expectScoped(sqlOf(0));
    expect(sqlOf(0)).toContain(WINDOW);
    // 失败 = 非 success；cache_hit 回放行不计 tokens
    expect(sqlOf(0)).toContain("ar.status = 'error'");
    expect(sqlOf(0)).toContain('COALESCE(ar.cache_hit, 0) = 0 THEN COALESCE(ar.total_tokens, 0)');
    expect(sqlOf(0)).not.toContain('vk.disable_logging = 1');
    const day = 24 * 60 * 60 * 1000;
    expect(paramsOf(0)).toEqual([now - day, now - day, now - day, 'u1', now - 7 * day, now]);
    expect(stats).toEqual({
      startTime24h: now - day,
      startTime7d: now - 7 * day,
      endTime: now,
      last24h: { totalRequests: 2, failedRequests: 1, totalTokens: 20 },
      last7d: { totalRequests: 3, failedRequests: 1, totalTokens: 120 },
      sharedLast7d: { totalRequests: 0, failedRequests: 0, totalTokens: 0 },
    });
    expect(conn.release).toHaveBeenCalledTimes(1);
  });

  it('zeroes every stats window when nothing is visible', async () => {
    conn.query.mockResolvedValueOnce([[undefined]]);
    const zero = { totalRequests: 0, failedRequests: 0, totalTokens: 0 };
    const stats = await userApiRequestRepository.getStatsForUser('u1', 1_000);
    expect(stats).toMatchObject({ last24h: zero, last7d: zero, sharedLast7d: zero });
    expect(stats.endTime).toBe(1_000);
  });

  it('keeps two users apart: every query carries only the caller in the scope slots', async () => {
    const runs: Array<{ user: string; sqls: string[]; params: unknown[][] }> = [];
    for (const user of ['alice', 'bob']) {
      conn.query.mockReset();
      conn.query.mockResolvedValueOnce([[{ total: 1 }]]).mockResolvedValue([[]]);
      await userApiRequestRepository.listForUser({ userId: user, limit: 20, offset: 0 });
      await userApiRequestRepository.getByIdForUser('r1', user);
      await userApiRequestRepository.getStatsForUser(user, 1_000);
      runs.push({
        user,
        sqls: conn.query.mock.calls.map((call) => call[0] as string),
        params: conn.query.mock.calls.map((call) => call[1] as unknown[]),
      });
    }

    expect(runs[0].sqls).toEqual(runs[1].sqls); // SQL 文本不嵌入用户，授权只走参数
    expect(runs[0].sqls).toHaveLength(4);
    runs.forEach(({ user, sqls, params }) => {
      sqls.forEach((sql) => expectScoped(sql));
      params.forEach((list, idx) => {
        expect(list).toContain(user);
        expect(list).not.toContain(user === 'alice' ? 'bob' : 'alice');
        if (sqls[idx].includes('COUNT(*) AS total7d')) {
          expect(list[3]).toBe(user);
        } else {
          expect(list[0]).toBe(user);
        }
      });
    });
  });

  it('releases the connection when a query fails', async () => {
    conn.query.mockRejectedValueOnce(new Error('db down'));
    await expect(
      userApiRequestRepository.listForUser({ userId: 'u1', limit: 20, offset: 0 }),
    ).rejects.toThrow('db down');
    expect(conn.release).toHaveBeenCalledTimes(1);
  });
});

describe('classifyFailure', () => {
  it('is null for success rows and rows without error text', () => {
    expect(classifyFailure('success', 'Rate limit reached')).toBeNull();
    expect(classifyFailure('error', null)).toBeNull();
    expect(classifyFailure('error', undefined)).toBeNull();
    expect(classifyFailure('error', '')).toBeNull();
  });

  it.each([
    ['Rate limit exceeded for this virtual key (limit: 60 requests/min). Retry after 1s.', 'rate_limit'],
    ['Model "gpt-4o" has reached this virtual key\'s daily token quota.', 'rate_limit'],
    ['429 Too Many Requests: Rate limit reached for gpt-4o', 'rate_limit'],
    ['Upstream image request timed out', 'timeout'],
    ['Anthropic upstream timed out', 'timeout'],
    ['WebSocket connection timeout', 'timeout'],
    ['upstream timeout: private endpoint', 'timeout'],
    ['Upstream returned an HTML error page (HTTP 503)', 'upstream'],
    ['Upstream access denied by security policy (possible Cloudflare/WAF block)', 'upstream'],
    ['fetch failed', 'upstream'],
    ['connect ECONNREFUSED 127.0.0.1:443', 'upstream'],
    ['LLM 请求失败', 'request_failed'],
    ['400 invalid_request_error: messages: array required', 'request_failed'],
    ['context_length_exceeded: maximum context length is 8192 tokens', 'request_failed'],
    ['Model "nope" not found', 'request_failed'],
  ])('maps %j to %s', (message, expected) => {
    expect(classifyFailure('error', message)).toBe(expected);
  });
});
