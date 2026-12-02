import { getDatabase } from '../connection.js';
import {
  SESSION_MAX_REQUESTS,
  SESSION_SCAN_LIMIT,
  SESSION_HEURISTIC_LOOKBACK_MS,
  SESSION_HEURISTIC_LOOKAHEAD_MS,
} from '../utils/session.js';
import {
  buildExplicitSession,
  buildHeuristicSession,
  type ApiRequestSession,
  type ApiRequestSessionEntry,
} from '../utils/session-grouping.js';

/**
 * 普通用户（/api/me）专用的请求日志视图。
 *
 * 刻意不与 admin 仓储（api-request.repository.ts）共用 SQL：授权 WHERE
 * （当前绑定 JOIN + 绑定时间 + 日志开关 + 专属归属）必须与列裁剪写在同一处
 * SQL 里审阅，两处各自漂移就是一次越权；两端只共享不碰 SQL 的纯分组逻辑
 * （utils/session-grouping.ts）。
 *
 * 授权 scope（list / count / detail / stats 共用同一份片段，SCOPE_FROM +
 * SCOPE_WHERE）：
 * - INNER JOIN user_virtual_keys：只看“当前仍绑定”的密钥，解绑在下一次请求
 *   即时生效；uvk.user_id 钉在 JOIN 条件里，不依赖调用方传入的 ID 集合；
 *   主键 (user_id, virtual_key_id) 保证每条请求最多匹配一行，聚合不会翻倍；
 * - ar.created_at >= uvk.created_at：重新绑定只显示本次绑定起的留存记录，
 *   绑定之前（含上一段绑定期间）的历史不可见；
 * - 日志开启：disable_logging=1 的密钥明细与用量都不对个人端显示；
 * - 专属分区 PERSONAL_PARTITION（vk.personal_owner_id = 登录ID）：请求逐条
 *   可见，并计入 last24h / last7d；
 * - 共享分区 SHARED_PARTITION（vk.personal_owner_id IS NULL）：普通密钥与升级
 *   前的旧密钥。归属只看 owner 列，不按绑定人数推断——旧密钥即使只绑着一个
 *   账号也不会自动变成个人密钥；共享密钥只进 sharedLast7d 用量汇总（密钥粒度，
 *   不是本人的调用量），不开放单条请求。
 *
 * 列裁剪与不暴露的端点（决策记录）：
 * - 列表/详情只下发 USER_VISIBLE_COLUMNS 白名单：不返回 ip / user_agent（绑定是
 *   多对多，密钥粒度日志里的网络元数据可能属于共享该密钥的其他主体）、不返回
 *   请求/响应正文、request_params_json、response_meta_json、session_id、
 *   run_id、route_log_id；
 * - 不返回 error_message 原文：错误文本可能回显上游地址、prompt 片段或密钥
 *   片段，详情只下发归类后的 failureCategory；
 * - 共享分区的密钥不提供会话回放：api_requests 没有 user_id 列，启发式会话按
 *   (virtual_key_id, ip) 切段、显式会话按 (session_id, virtual_key_id) 聚合，
 *   都是密钥粒度，无法归因到人，故不暴露。
 *
 * 取证上下文与会话回放（用户明确授权，仅限“自己的请求”，见 getContextForUser /
 * getSessionForUser）：
 * - 只对专属分区（vk.personal_owner_id = 登录ID）的请求开放——专属密钥的请求
 *   就是本人发出的，这是唯一能归因到人的分区；共享密钥即使当前绑定也不开放；
 * - 授权与 list / detail 完全同一份 scope（当前绑定 JOIN + 绑定时间 + 日志开关 +
 *   专属归属），且会话的两类候选查询都额外限定同密钥：锚点与序列里的每一行都
 *   过了同一份 WHERE，返回的 requests 不会出现本人读不到的 ID；
 * - 下发字段仍是最小白名单：context 只有正文 / ip / sessionId，session 只有
 *   id / created_at / model / status；error_message 原文、provider、UA 永不下发。
 */

export type UserFailureCategory = 'rate_limit' | 'timeout' | 'upstream' | 'request_failed';

interface UserRequestMetrics {
  cachedTokens: number | null;
  cacheHit: boolean;
  tffbMs: number | null;
  compressionSavedTokens: number | null;
}

/** 列表与详情共用的用户可见字段。 */
export interface UserApiRequestRecord {
  id: string;
  virtual_key_id: string;
  virtual_key_name: string | null;
  model: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  status: string;
  response_time: number | null;
  created_at: number;
  metrics?: UserRequestMetrics;
}

export type UserApiRequestDetail = UserApiRequestRecord & {
  failureCategory: UserFailureCategory | null;
};

/** 单条请求的取证上下文：用户明确授权仅对“自己的请求”下发（见文件头）。 */
export interface UserApiRequestContext {
  requestBody: string | null;
  responseBody: string | null;
  ip: string | null;
  sessionId: string | null;
}

export interface UserApiRequestListOptions {
  /** 登录用户：授权完全由 SQL scope 决定，调用方不再传入密钥 ID 集合。 */
  userId: string;
  /** 只在该密钥同时处于当前用户的专属分区内才生效；否则自然是空页。 */
  virtualKeyId?: string;
  limit: number;
  offset: number;
  startTime?: number;
  endTime?: number;
  status?: string;
  model?: string;
}

export interface UserApiRequestPage {
  data: UserApiRequestRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface UserStatsWindow {
  totalRequests: number;
  failedRequests: number;
  totalTokens: number;
}

interface UserCacheStats {
  promptTokens: number;
  cachedTokens: number;
}

interface UserUsageStats {
  cache24h: UserCacheStats;
  cache7d: UserCacheStats;
  models7d: Array<{ model: string | null; totalRequests: number; totalTokens: number }>;
}

export interface UserStats {
  startTime24h: number;
  startTime7d: number;
  endTime: number;
  last24h: UserStatsWindow;
  last7d: UserStatsWindow;
  sharedLast7d: UserStatsWindow;
  usage?: UserUsageStats;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 授权 scope：四个读路径共用的 FROM / WHERE 片段（见文件头）。 */
const SCOPE_FROM = `
        FROM api_requests ar
        INNER JOIN virtual_keys vk ON vk.id = ar.virtual_key_id
        INNER JOIN user_virtual_keys uvk
          ON uvk.virtual_key_id = ar.virtual_key_id AND uvk.user_id = ?`;
const SCOPE_WHERE = `
        ar.created_at >= uvk.created_at
        AND (vk.disable_logging IS NULL OR vk.disable_logging = 0)`;
/** 专属分区：归属登录用户（参数位 = 登录用户）。 */
const PERSONAL_PARTITION = 'vk.personal_owner_id = ?';
/** 共享分区：owner 为 NULL 的普通/旧密钥，只进 7 天用量汇总。 */
const SHARED_PARTITION = 'vk.personal_owner_id IS NULL';
/** 统计窗口 [start, end)，与 admin getStats 同一口径。 */
const WINDOW = 'AND ar.created_at >= ? AND ar.created_at < ?';

// 仅下发安全字段及数值指标。详情额外带出 ar.error_message 仅用于归类 failureCategory，
// 永不下发（见 toRecord / toDetail）。
const USER_VISIBLE_COLUMNS = `
        ar.id,
        ar.virtual_key_id,
        vk.name AS virtual_key_name,
        ar.model,
        ar.prompt_tokens,
        ar.completion_tokens,
        ar.total_tokens,
        ar.status,
        ar.response_time,
        ar.created_at,
        ar.cached_tokens AS metric_cached_tokens,
        ar.cache_hit AS metric_cache_hit,
        ar.tffb_ms AS metric_tffb_ms,
        ar.compression_saved_tokens AS metric_compression_saved_tokens`;

// 与失败卡片下钻的 status=error 使用相同口径。
const FAILED = "ar.status = 'error'";
// Token 口径：与 dashboard / hourly summary 一致，cache_hit 回放行不计入 tokens。
const TOKENS = 'CASE WHEN COALESCE(ar.cache_hit, 0) = 0 THEN COALESCE(ar.total_tokens, 0) ELSE 0 END';
const TOKENS_24H =
  'CASE WHEN ar.created_at >= ? AND COALESCE(ar.cache_hit, 0) = 0 THEN COALESCE(ar.total_tokens, 0) ELSE 0 END';

// api_requests 只有 status(success/error) 与自由文本 error_message，没有结构化的
// HTTP 状态/错误码；按网关自身写入的错误文案保守归类，归不进前三类的失败一律
// 'request_failed'，不把未知错误归咎于上游。只下发类别，不下发原文。
const RATE_LIMIT_PATTERN = /rate[\s_-]?limit|too many requests|\b429\b|quota/i;
const TIMEOUT_PATTERN = /timed\s?out|time[\s_-]?out|deadline|ETIMEDOUT|\b504\b/i;
const UPSTREAM_PATTERN = /upstream|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket hang up/i;

/** 成功请求或没有错误文本时为 null；否则按网关错误文案归类。 */
export function classifyFailure(
  status: unknown,
  errorMessage: unknown,
): UserFailureCategory | null {
  if (status === 'success' || typeof errorMessage !== 'string' || errorMessage === '') {
    return null;
  }
  if (RATE_LIMIT_PATTERN.test(errorMessage)) return 'rate_limit';
  if (TIMEOUT_PATTERN.test(errorMessage)) return 'timeout';
  if (UPSTREAM_PATTERN.test(errorMessage)) return 'upstream';
  return 'request_failed';
}

type QueryRow = Record<string, unknown>;

// 白名单的第二道闸：SQL 列裁剪之外再按字段名显式组装，即使 SELECT 被改动，
// 原文 / 正文 / 网络元数据也没有路径进入响应。
function toRecord(row: QueryRow): UserApiRequestRecord {
  return {
    id: row.id as string,
    virtual_key_id: row.virtual_key_id as string,
    virtual_key_name: (row.virtual_key_name ?? null) as string | null,
    model: row.model as string,
    prompt_tokens: (row.prompt_tokens ?? null) as number | null,
    completion_tokens: (row.completion_tokens ?? null) as number | null,
    total_tokens: (row.total_tokens ?? null) as number | null,
    status: row.status as string,
    response_time: (row.response_time ?? null) as number | null,
    created_at: row.created_at as number,
    ...('metric_cache_hit' in row && { metrics: {
      cachedTokens: (row.metric_cached_tokens ?? null) as number | null,
      cacheHit: row.metric_cache_hit === 1,
      tffbMs: (row.metric_tffb_ms ?? null) as number | null,
      compressionSavedTokens: (row.metric_compression_saved_tokens ?? null) as number | null,
    } }),
  };
}

function toDetail(row: QueryRow): UserApiRequestDetail {
  return {
    ...toRecord(row),
    failureCategory: classifyFailure(row.status, row.failure_source),
  };
}

// 正文 / 网络 / 会话元数据的白名单闸：按字段名显式组装四个已授权字段，即使
// SELECT 被改动，error_message / provider / UA 也没有路径进入响应。
function textOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function toContext(row: QueryRow): UserApiRequestContext {
  return {
    requestBody: textOrNull(row.request_body),
    responseBody: textOrNull(row.response_body),
    ip: textOrNull(row.ip),
    sessionId: textOrNull(row.session_id),
  };
}

interface SessionAnchor {
  id: string;
  session_id: string | null;
  virtual_key_id: string;
  ip: string | null;
  created_at: number;
}

function listFilter(options: UserApiRequestListOptions): { sql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (options.virtualKeyId) {
    clauses.push('AND ar.virtual_key_id = ?');
    params.push(options.virtualKeyId);
  }
  if (options.startTime !== undefined) {
    clauses.push('AND ar.created_at >= ?');
    params.push(options.startTime);
  }
  if (options.endTime !== undefined) {
    clauses.push('AND ar.created_at < ?');
    params.push(options.endTime);
  }
  if (options.status) {
    clauses.push('AND ar.status = ?');
    params.push(options.status);
  }
  if (options.model) {
    clauses.push('AND ar.model = ?');
    params.push(options.model);
  }
  return { sql: clauses.length > 0 ? `\n        ${clauses.join('\n        ')}` : '', params };
}

function zeroWindow(): UserStatsWindow {
  return { totalRequests: 0, failedRequests: 0, totalTokens: 0 };
}

// COUNT/SUM 在 MySQL 里以字符串回来（DECIMAL），统一转数字并防 NULL。
function num(value: unknown): number {
  return Number(value) || 0;
}

function addWindow(target: UserStatsWindow, row: QueryRow, suffix: '7d' | '24h'): void {
  target.totalRequests += num(row[`total${suffix}`]);
  target.failedRequests += num(row[`failed${suffix}`]);
  target.totalTokens += num(row[`tokens${suffix}`]);
}

function zeroCache(): UserCacheStats {
  return { promptTokens: 0, cachedTokens: 0 };
}

function addCache(target: UserCacheStats, row: QueryRow, suffix: '7d' | '24h'): void {
  target.promptTokens += num(row[`prompt${suffix}`]);
  target.cachedTokens += num(row[`cached${suffix}`]);
}

export const userApiRequestRepository = {
  /** 专属分区的留存明细（count 与 data 共用同一 WHERE）。 */
  async listForUser(options: UserApiRequestListOptions): Promise<UserApiRequestPage> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const filter = listFilter(options);
      const where = `${SCOPE_WHERE}
        AND ${PERSONAL_PARTITION}${filter.sql}`;
      // 参数顺序：SCOPE_FROM 的 uvk.user_id，PERSONAL_PARTITION 的 owner，再是过滤项。
      const params: unknown[] = [options.userId, options.userId, ...filter.params];

      const [countRows] = await conn.query(
        `SELECT COUNT(*) AS total${SCOPE_FROM}
        WHERE ${where}`,
        params,
      );
      const total = num((countRows as QueryRow[])[0]?.total);
      const page = Math.floor(options.offset / options.limit) + 1;
      const totalPages = Math.ceil(total / options.limit);
      if (total === 0 || options.offset >= total) {
        return {
          data: [],
          total,
          page,
          pageSize: options.limit,
          totalPages,
        };
      }

      const [rows] = await conn.query(
        `SELECT ${USER_VISIBLE_COLUMNS}${SCOPE_FROM}
        WHERE ${where}
        ORDER BY ar.created_at DESC
        LIMIT ? OFFSET ?`,
        [...params, options.limit, options.offset],
      );

      return {
        data: (rows as QueryRow[]).map(toRecord),
        total,
        page,
        pageSize: options.limit,
        totalPages,
      };
    } finally {
      conn.release();
    }
  },

  /**
   * 用户可见的详情。授权失败与记录不存在返回同一个 undefined——路由层统一
   * 转 404，不给“记录存在但不可见”和“记录不存在”留下可区分的信号。
   */
  async getByIdForUser(
    id: string,
    userId: string,
  ): Promise<UserApiRequestDetail | undefined> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        `SELECT ${USER_VISIBLE_COLUMNS},
        ar.error_message AS failure_source${SCOPE_FROM}
        WHERE ${SCOPE_WHERE}
          AND ${PERSONAL_PARTITION}
          AND ar.id = ?`,
        [userId, userId, id],
      );
      const row = (rows as QueryRow[])[0];
      return row ? toDetail(row) : undefined;
    } finally {
      conn.release();
    }
  },

  /**
   * 单条请求的取证上下文（正文 / IP / 会话标识）。授权与 getByIdForUser 完全同一份
   * scope + 专属分区：未绑定、绑定前的留存、他人或共享密钥、关闭日志的记录一律
   * undefined（路由层统一 404，与“记录不存在”不可区分）。正文与管理端 getById
   * 同口径：payloads 表优先，回退到 api_requests 上的同名列（旧行）。
   */
  async getContextForUser(
    id: string,
    userId: string,
  ): Promise<UserApiRequestContext | undefined> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        `SELECT ar.ip,
        COALESCE(ap.request_body, ar.request_body) AS request_body,
        COALESCE(ap.response_body, ar.response_body) AS response_body,
        ar.session_id${SCOPE_FROM}
        LEFT JOIN api_request_payloads ap ON ap.request_id = ar.id
        WHERE ${SCOPE_WHERE}
          AND ${PERSONAL_PARTITION}
          AND ar.id = ?`,
        [userId, userId, id],
      );
      const row = (rows as QueryRow[])[0];
      return row ? toContext(row) : undefined;
    } finally {
      conn.release();
    }
  },

  /**
   * 会话回放（个人端）：响应形态与管理端 getSession 完全一致（同一份纯分组逻辑），
   * 区别只在授权——锚点与两类候选查询都套用同一份 scope + 专属分区 + 同一密钥：
   * - 锚点不可见（未绑定 / 绑定前的留存 / 他人或共享密钥 / 关闭日志）→ undefined，
   *   路由层统一 404；
   * - 候选集里的每一行也都过了同一份 WHERE：返回的 requests 只含本人可读的 ID，
   * 绑定前的同会话请求不会混进序列；同 session_id / 同 IP 但属于其他密钥的请求
   *   因“同密钥”条件天然排除；
   * - 序列只含 id / created_at / model / status，不带正文、错误原文、provider、UA。
   */
  async getSessionForUser(
    id: string,
    userId: string,
  ): Promise<ApiRequestSession | undefined> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [anchorRows] = await conn.query(
        `SELECT ar.id, ar.session_id, ar.virtual_key_id, ar.ip, ar.created_at${SCOPE_FROM}
        WHERE ${SCOPE_WHERE}
          AND ${PERSONAL_PARTITION}
          AND ar.id = ?`,
        [userId, userId, id],
      );
      const anchor = (anchorRows as SessionAnchor[])[0];
      if (!anchor) return undefined;

      // 显式会话：session_id 由客户端提供，可能撞值——同密钥 + 专属分区把他人 /
      // 共享密钥下的同标识请求挡在序列之外；绑定前的同会话请求由 scope 的绑定时间挡住。
      if (anchor.session_id) {
        const [rows] = await conn.query(
          `SELECT ar.id, ar.created_at, ar.model, ar.status${SCOPE_FROM}
          WHERE ar.session_id = ?
            AND ar.virtual_key_id = ?
            AND ${SCOPE_WHERE}
            AND ${PERSONAL_PARTITION}
          ORDER BY ar.created_at ASC, ar.id ASC
          LIMIT ?`,
          [userId, anchor.session_id, anchor.virtual_key_id, userId, SESSION_MAX_REQUESTS + 1],
        );
        return buildExplicitSession(rows as ApiRequestSessionEntry[], id, anchor.session_id);
      }

      // 启发式：同密钥 + 同 IP。`<=>` 是 MySQL 的空值安全等号，早期未采集 IP 的
      // 旧行仍要能同组（与管理端一致）；锚点经 INNER JOIN 保证 virtual_key_id 非空。
      const [rows] = await conn.query(
        `SELECT ar.id, ar.created_at, ar.model, ar.status${SCOPE_FROM}
        WHERE ar.virtual_key_id = ?
          AND ar.ip <=> ?
          AND ar.created_at >= ? AND ar.created_at <= ?
          AND ${SCOPE_WHERE}
          AND ${PERSONAL_PARTITION}
        ORDER BY ar.created_at ASC, ar.id ASC
        LIMIT ?`,
        [
          userId,
          anchor.virtual_key_id,
          anchor.ip,
          anchor.created_at - SESSION_HEURISTIC_LOOKBACK_MS,
          anchor.created_at + SESSION_HEURISTIC_LOOKAHEAD_MS,
          userId,
          SESSION_SCAN_LIMIT,
        ],
      );
      return buildHeuristicSession(rows as ApiRequestSessionEntry[], id);
    } finally {
      conn.release();
    }
  },

  /**
   * /me/stats 的三组窗口。专属分区出 last24h / last7d，共享分区只出 7 天用量；
   * 两条查询共用同一份 scope 片段与同一窗口，窗口边界由服务端时间决定。
   */
  async getStatsForUser(
    userId: string,
    now: number = Date.now(),
    includeUsage = false,
  ): Promise<UserStats> {
    const endTime = now;
    const startTime24h = now - DAY_MS;
    const startTime7d = now - 7 * DAY_MS;
    const last24h = zeroWindow();
    const last7d = zeroWindow();
    const sharedLast7d = zeroWindow();
    const usage: UserUsageStats | undefined = includeUsage
      ? { cache24h: zeroCache(), cache7d: zeroCache(), models7d: [] }
      : undefined;
    // Match admin prompt cache metrics. Response-cache replays do not add input tokens.
    const cacheColumns = includeUsage ? `,
          COALESCE(ar.model, '') AS model,
          SUM(CASE WHEN COALESCE(ar.cache_hit, 0) = 0 THEN ar.prompt_tokens ELSE 0 END) AS prompt7d,
          SUM(ar.cached_tokens) AS cached7d,
          SUM(CASE WHEN ar.created_at >= ? AND COALESCE(ar.cache_hit, 0) = 0 THEN ar.prompt_tokens ELSE 0 END) AS prompt24h,
          SUM(CASE WHEN ar.created_at >= ? THEN ar.cached_tokens ELSE 0 END) AS cached24h` : '';
    const groupByModel = includeUsage ? "GROUP BY COALESCE(ar.model, '') ORDER BY tokens7d DESC, total7d DESC, model" : '';
    const recentParams = Array<number>(includeUsage ? 5 : 3).fill(startTime24h);

    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [personalRows] = await conn.query(
        `SELECT
          COUNT(*) AS total7d,
          SUM(CASE WHEN ${FAILED} THEN 1 ELSE 0 END) AS failed7d,
          SUM(${TOKENS}) AS tokens7d,
          SUM(CASE WHEN ar.created_at >= ? THEN 1 ELSE 0 END) AS total24h,
          SUM(CASE WHEN ar.created_at >= ? AND ${FAILED} THEN 1 ELSE 0 END) AS failed24h,
          SUM(${TOKENS_24H}) AS tokens24h${cacheColumns}${SCOPE_FROM}
        WHERE ${SCOPE_WHERE}
          AND ${PERSONAL_PARTITION}
          ${WINDOW}
          ${groupByModel}`,
        [...recentParams, userId, userId, startTime7d, endTime],
      );
      for (const row of personalRows as QueryRow[]) {
        if (!row) continue;
        addWindow(last7d, row, '7d');
        addWindow(last24h, row, '24h');
        if (usage) {
          addCache(usage.cache7d, row, '7d');
          addCache(usage.cache24h, row, '24h');
          usage.models7d.push({
            model: (row.model as string | null) || null,
            totalRequests: num(row.total7d),
            totalTokens: num(row.tokens7d),
          });
        }
      }

      const [sharedRows] = await conn.query(
        `SELECT
          COUNT(*) AS total7d,
          SUM(CASE WHEN ${FAILED} THEN 1 ELSE 0 END) AS failed7d,
          SUM(${TOKENS}) AS tokens7d${SCOPE_FROM}
        WHERE ${SCOPE_WHERE}
          AND ${SHARED_PARTITION}
          ${WINDOW}`,
        [userId, startTime7d, endTime],
      );
      const shared = (sharedRows as QueryRow[])[0];
      if (shared) addWindow(sharedLast7d, shared, '7d');

      return { startTime24h, startTime7d, endTime, last24h, last7d, sharedLast7d, ...(usage && { usage }) };
    } finally {
      conn.release();
    }
  },
};
