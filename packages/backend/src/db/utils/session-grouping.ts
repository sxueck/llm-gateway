import { SESSION_GAP_MS, SESSION_MAX_REQUESTS } from "./session.js";

/**
 * 会话回溯的纯分组逻辑：管理端 api-request.repository.getSession 与个人端
 * user-api-request.repository.getSessionForUser 共用，保证同一个客户端在两个
 * 端口被切成同样的会话（同阈值、同截断、同 truncated 语义）。
 *
 * 这里只做内存里的切段与截断，不碰 SQL：两端的授权 WHERE（管理端的
 * disable_logging 口径 / 个人端的绑定 + 归属 + 绑定时间 + 日志开关 + 同密钥）
 * 各自写在各自的查询里，候选集进到这里时已经只剩“调用方可读”的行，所以返回的
 * requests 里不会出现调用方读不到的 ID。
 */

export interface ApiRequestSessionEntry {
  id: string;
  created_at: number;
  model: string | null;
  status: string;
}

export interface ApiRequestSession {
  sessionId: string | null;
  /** explicit = 按 session_id（且同密钥）精确匹配；heuristic = (虚拟密钥, IP) + 间隔切段 */
  strategy: "explicit" | "heuristic";
  /** created_at 升序 */
  requests: ApiRequestSessionEntry[];
  /** 锚点在 requests 中的下标；-1 表示锚点不在返回窗口里（会话被截断） */
  anchorIndex: number;
  truncated: boolean;
}

function withTruncation(rows: ApiRequestSessionEntry[], anchorId: string) {
  const truncated = rows.length > SESSION_MAX_REQUESTS;
  const requests = rows.slice(0, SESSION_MAX_REQUESTS).map(({ id, created_at, model, status }) => ({ id, created_at, model, status }));
  return {
    requests,
    truncated,
    anchorIndex: requests.findIndex((row) => row.id === anchorId),
  };
}

/**
 * 显式会话：候选集已按 session_id（并限定同密钥）升序取回，这里只做条数截断。
 */
export function buildExplicitSession(
  rows: ApiRequestSessionEntry[],
  anchorId: string,
  sessionId: string,
): ApiRequestSession {
  return { sessionId, strategy: "explicit", ...withTruncation(rows, anchorId) };
}

/**
 * 启发式会话：候选集是锚点前后窗口内 (同密钥, 同 IP) 的升序明细，按相邻间隔
 * > SESSION_GAP_MS 切段，取包含锚点的那一段（向前追溯到段首，向后延伸到 gap）。
 *
 * - 锚点不在候选集里（锚点之前已多于扫描上限）：分段不可重建，如实返回空序列并
 *   标记 truncated，不把扫描到的旧段误当会话开头；
 * - 会话起点顶到候选集第一行：真实开头可能在回溯窗口之外，如实标记 truncated。
 */
export function buildHeuristicSession(
  scanned: ApiRequestSessionEntry[],
  anchorId: string,
): ApiRequestSession {
  const anchorPosition = scanned.findIndex((row) => row.id === anchorId);
  if (anchorPosition === -1) {
    return {
      sessionId: null,
      strategy: "heuristic",
      requests: [],
      anchorIndex: -1,
      truncated: true,
    };
  }
  let run: ApiRequestSessionEntry[] = [];
  for (let index = 0; index <= anchorPosition; index += 1) {
    const row = scanned[index];
    if (
      run.length > 0 &&
      row.created_at - run[run.length - 1].created_at > SESSION_GAP_MS
    ) {
      run = [];
    }
    run.push(row);
  }
  // 向后延伸同一段（锚点后面的请求属于同一会话，直到出现 gap）。
  for (let index = anchorPosition + 1; index < scanned.length; index += 1) {
    const row = scanned[index];
    const previous = scanned[index - 1];
    if (row.created_at - previous.created_at > SESSION_GAP_MS) break;
    run.push(row);
  }

  const result = withTruncation(run, anchorId);
  // 会话起点顶到扫描窗口边界：真实开头可能在 24h 回溯窗口之外，如实标记。
  if (result.requests.length > 0 && result.requests[0].id === scanned[0].id) {
    result.truncated = true;
  }
  return { sessionId: null, strategy: "heuristic", ...result };
}
