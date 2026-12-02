import type { PoolConnection } from "mysql2/promise";
import { getDatabase, withTransaction } from "../connection.js";

export interface VirtualKeyModelQuotaRow {
  virtualKeyId: string;
  model: string;
  /** 每日 token 上限（单位 M）；NULL=未设日额度（仅周额度生效）。 */
  limitMillions: number | null;
  /** 每周 token 上限（单位 M）；NULL=未设周额度（仅日额度生效）。 */
  weeklyLimitMillions: number | null;
}

export interface BoundQuotaUsageRow extends Omit<VirtualKeyModelQuotaRow, "model"> {
  virtualKeyName: string;
  enabled: boolean;
  model_id: string | null;
  model_ids: string | null;
  model: string | null;
  usedDailyTokens: number | null;
  usedWeeklyTokens: number | null;
}

export type VirtualKeyQuotaPeriod = "daily" | "weekly";

export interface VirtualKeyModelUsageTotals {
  consumedTokens: number;
  requestCount: number;
  dailyResetTokens: number;
  dailyResetRequests: number;
  weeklyResetTokens: number;
  weeklyResetRequests: number;
}

const usageColumns = `consumed_tokens, request_count, daily_reset_tokens,
  daily_reset_requests, weekly_reset_tokens, weekly_reset_requests`;

function mapUsageTotals(row?: Record<string, unknown>): VirtualKeyModelUsageTotals {
  return {
    consumedTokens: Number(row?.consumed_tokens ?? 0),
    requestCount: Number(row?.request_count ?? 0),
    dailyResetTokens: Number(row?.daily_reset_tokens ?? 0),
    dailyResetRequests: Number(row?.daily_reset_requests ?? 0),
    weeklyResetTokens: Number(row?.weekly_reset_tokens ?? 0),
    weeklyResetRequests: Number(row?.weekly_reset_requests ?? 0),
  };
}

export interface VirtualKeyModelUsageDelta {
  usageDate: string;
  virtualKeyId: string;
  model: string;
  consumedTokens: number;
  requestCount: number;
}

/**
 * 每个维度三态：undefined=保持原值不动（部分更新时不碰），null=清除该维度，
 * 数字=写入新值。合并后两个维度都为 null 的条目删除整行（即 null 不再单独
 * 表示删除，删除 = 两个维度同时置 null）。
 */
export interface VirtualKeyQuotaUpsert {
  model: string;
  limitMillions?: number | null;
  weeklyLimitMillions?: number | null;
}

function mapQuotaRow(row: Record<string, unknown>): VirtualKeyModelQuotaRow {
  return {
    virtualKeyId: String(row.virtual_key_id),
    model: String(row.model),
    limitMillions:
      row.limit_millions === null || row.limit_millions === undefined
        ? null
        : Number(row.limit_millions),
    weeklyLimitMillions:
      row.weekly_limit_millions === null ||
      row.weekly_limit_millions === undefined
        ? null
        : Number(row.weekly_limit_millions),
  };
}

const boundKeysFrom = `FROM user_virtual_keys uvk
       INNER JOIN virtual_keys vk ON vk.id = uvk.virtual_key_id`;
const boundKeysWhere = "uvk.user_id = ? AND (vk.personal_owner_id IS NULL OR vk.personal_owner_id = uvk.user_id)";
const quotaUsageVisible = "vk.personal_owner_id = uvk.user_id AND COALESCE(vk.disable_logging, 0) = 0";

/**
 * 虚拟密钥 × 模型每日/每周 token 软配额（issue 39）：主键 (virtual_key_id, model)。
 * 计量单位是客户端请求的模型名（models.name）：虚拟模型和它路由到的真实
 * 模型各自独立，而 api_requests.model 存的是解析后的真实模型，无法区分，
 * 所以必须单独落表。
 */
export const virtualKeyModelQuotaRepository = {
  async getAll(): Promise<VirtualKeyModelQuotaRow[]> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        "SELECT virtual_key_id, model, limit_millions, weekly_limit_millions FROM virtual_key_model_quotas",
      );
      return (rows as Array<Record<string, unknown>>).map(mapQuotaRow);
    } finally {
      conn.release();
    }
  },

  /** Configuration only; quota counters can include other users' or pre-binding traffic. */
  async getLimitsForBoundUser(userId: string): Promise<VirtualKeyModelQuotaRow[]> {
    const [rows] = await getDatabase().query(
      `SELECT q.virtual_key_id, q.model, q.limit_millions, q.weekly_limit_millions
       ${boundKeysFrom}
       INNER JOIN virtual_key_model_quotas q ON q.virtual_key_id = vk.id
       WHERE ${boundKeysWhere}
       ORDER BY q.model`,
      [userId],
    );
    return (rows as Array<Record<string, unknown>>).map(mapQuotaRow);
  },

  /** Read the committed gateway counters. Do not join usage for shared or unlogged keys. */
  async getBoundQuotaUsage(userId: string, today: string, monday: string): Promise<BoundQuotaUsageRow[]> {
    const [rows] = await getDatabase().query(
      `SELECT vk.id AS virtual_key_id, vk.name AS virtual_key_name, vk.enabled, vk.model_id, vk.model_ids,
              q.model, q.limit_millions, q.weekly_limit_millions,
              (${quotaUsageVisible}) AS usage_visible,
              SUM(CASE WHEN u.usage_date = ? THEN u.consumed_tokens - u.daily_reset_tokens END) AS used_daily_tokens,
              SUM(u.consumed_tokens - u.weekly_reset_tokens) AS used_weekly_tokens
       ${boundKeysFrom}
       LEFT JOIN virtual_key_model_quotas q ON q.virtual_key_id = vk.id
         AND (q.limit_millions > 0 OR q.weekly_limit_millions > 0)
       LEFT JOIN virtual_key_model_daily_usage u ON u.virtual_key_id = q.virtual_key_id AND u.model = q.model
         AND u.usage_date BETWEEN ? AND ? AND (${quotaUsageVisible})
       WHERE ${boundKeysWhere}
       GROUP BY vk.id, vk.name, vk.enabled, vk.created_at, vk.personal_owner_id, vk.disable_logging, uvk.user_id,
                vk.model_id, vk.model_ids, q.model, q.limit_millions, q.weekly_limit_millions
       ORDER BY vk.created_at DESC, vk.id, q.model`,
      [today, monday, today, userId],
    );
    return (rows as Array<Record<string, unknown>>).map((row) => ({
      ...mapQuotaRow(row),
      model: row.model == null ? null : String(row.model),
      virtualKeyName: String(row.virtual_key_name),
      enabled: row.enabled === 1,
      model_id: (row.model_id ?? null) as string | null,
      model_ids: (row.model_ids ?? null) as string | null,
      usedDailyTokens: row.usage_visible === 1 ? Number(row.used_daily_tokens ?? 0) : null,
      usedWeeklyTokens: row.usage_visible === 1 ? Number(row.used_weekly_tokens ?? 0) : null,
    }));
  },

  async getByVirtualKeyId(
    virtualKeyId: string,
  ): Promise<VirtualKeyModelQuotaRow[]> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        "SELECT virtual_key_id, model, limit_millions, weekly_limit_millions FROM virtual_key_model_quotas WHERE virtual_key_id = ?",
        [virtualKeyId],
      );
      return (rows as Array<Record<string, unknown>>).map(mapQuotaRow);
    } finally {
      conn.release();
    }
  },

  /**
   * 批量应用额度：只动 entries 里出现的模型，整体一个事务。每个维度三态
   * （undefined 保持 / null 清除 / 数字写入），合并后双 null 的行删除。
   */
  async applyBulk(
    virtualKeyIds: string[],
    entries: VirtualKeyQuotaUpsert[],
    connection?: PoolConnection,
  ): Promise<void> {
    if (virtualKeyIds.length === 0 || entries.length === 0) return;
    const run = async (conn: PoolConnection) => {
      const now = Date.now();
      // 数据库的排序规则决定哪些名称相等，不能在 JS 中用字符串合并现值。
      for (const entry of entries) {
        if (entry.limitMillions === undefined && entry.weeklyLimitMillions === undefined) continue;
        const updates = [
          entry.limitMillions !== undefined ? "limit_millions = VALUES(limit_millions)" : null,
          entry.weeklyLimitMillions !== undefined ? "weekly_limit_millions = VALUES(weekly_limit_millions)" : null,
          "updated_at = VALUES(updated_at)",
        ].filter(Boolean);
        await conn.query(
          `INSERT INTO virtual_key_model_quotas
             (virtual_key_id, model, limit_millions, weekly_limit_millions, created_at, updated_at)
           VALUES ${virtualKeyIds.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}
           ON DUPLICATE KEY UPDATE ${updates.join(", ")}`,
          virtualKeyIds.flatMap((id) => [id, entry.model, entry.limitMillions ?? null, entry.weeklyLimitMillions ?? null, now, now]),
        );
        if (entry.limitMillions === null || entry.weeklyLimitMillions === null) {
          await conn.query(
            `DELETE FROM virtual_key_model_quotas
             WHERE virtual_key_id IN (${virtualKeyIds.map(() => "?").join(", ")})
               AND model = ? AND limit_millions IS NULL AND weekly_limit_millions IS NULL`,
            [...virtualKeyIds, entry.model],
          );
        }
      }
    };
    if (connection) await run(connection);
    else await withTransaction(run);
  },

  /**
   * 模型重命名：把所有虚拟密钥上 `from` 的额度配置（日/周两个维度）改挂到
   * `to`。同一密钥两个名字都有配置时 `from`（被改名的一方）胜出，避免额度
   * 静默丢失。
   */
  async renameModel(
    from: string,
    to: string,
    connection?: PoolConnection,
  ): Promise<void> {
    const run = async (conn: PoolConnection) => {
      const now = Date.now();
      const [rows] = await conn.query(
        `SELECT virtual_key_id, model, limit_millions, weekly_limit_millions
         FROM virtual_key_model_quotas
         WHERE model IN (?, ?)
         ORDER BY virtual_key_id, model
         FOR UPDATE`,
        [from, to],
      );
      const byKey = new Map<
        string,
        Map<string, { daily: number | null; weekly: number | null }>
      >();
      for (const row of rows as Array<Record<string, unknown>>) {
        const key = String(row.virtual_key_id);
        const limits = byKey.get(key) ?? new Map<string, { daily: number | null; weekly: number | null }>();
        limits.set(String(row.model), {
          daily: row.limit_millions === null ? null : Number(row.limit_millions),
          weekly:
            row.weekly_limit_millions === null ||
            row.weekly_limit_millions === undefined
              ? null
              : Number(row.weekly_limit_millions),
        });
        byKey.set(key, limits);
      }
      for (const [virtualKeyId, limits] of byKey) {
        const fromLimits = limits.get(from);
        if (fromLimits === undefined) continue;
        if (limits.has(to)) {
          await conn.query(
            "UPDATE virtual_key_model_quotas SET limit_millions = ?, weekly_limit_millions = ?, updated_at = ? WHERE virtual_key_id = ? AND model = ?",
            [fromLimits.daily, fromLimits.weekly, now, virtualKeyId, to],
          );
          await conn.query(
            "DELETE FROM virtual_key_model_quotas WHERE virtual_key_id = ? AND model = ?",
            [virtualKeyId, from],
          );
        } else {
          await conn.query(
            "UPDATE virtual_key_model_quotas SET model = ?, updated_at = ? WHERE virtual_key_id = ? AND model = ?",
            [to, now, virtualKeyId, from],
          );
        }
      }
    };
    if (connection) await run(connection);
    else await withTransaction(run);
  },
};

/**
 * 虚拟密钥 × 模型 × 网关时区自然日用量表。逐日计数器保留一个滚动窗口
 * （当前为一周，供周额度求和），窗口起点由服务层调用 deleteBefore 清理；
 * 每次 flush 携带稳定 batch id（virtual_key_model_daily_usage_batches 幂等
 * 标记），未知结果的提交可用同一 id 重试而不会重复累计。
 */
export const virtualKeyModelUsageRepository = {
  async addUsage(
    deltas: VirtualKeyModelUsageDelta[],
    batchId: string,
  ): Promise<void> {
    if (deltas.length === 0) return;
    await withTransaction(async (conn) => {
      const [marker] = await conn.query(
        "INSERT IGNORE INTO virtual_key_model_daily_usage_batches (batch_id, created_at) VALUES (?, ?)",
        [batchId, Date.now()],
      );
      if ((marker as { affectedRows: number }).affectedRows === 0) return;

      // 密钥可能在用量还在缓冲时就被删除，级联会连带清掉本表行。若不先筛选，
      // 整批 INSERT 因外键失败会连同幂等标记一起回滚，同批重试次次注定失败。
      // 故在标记占住之后、写入之前筛出仍存在的密钥并 FOR UPDATE 锁父行：并发
      // 删除被阻塞到本事务提交，随后的 INSERT 不可能再违反外键（锁定读总看
      // 最新已提交版本，无快照陈旧窗口）；已删除密钥的用量直接丢弃。
      const keyIds = [...new Set(deltas.map((delta) => delta.virtualKeyId))];
      const [keyRows] = await conn.query(
        `SELECT id FROM virtual_keys WHERE id IN (${keyIds.map(() => "?").join(", ")}) FOR UPDATE`,
        keyIds,
      );
      const alive = new Set(
        (keyRows as Array<Record<string, unknown>>).map((row) =>
          String(row.id),
        ),
      );
      const writable = deltas.filter((delta) => alive.has(delta.virtualKeyId));
      if (writable.length === 0) {
        // 密钥全部已删除：仍提交事务，让幂等标记落库，同 id 的重试立刻变成
        // no-op——而不是把注定失败的载荷永远留在调用方的重试队列里。
        return;
      }

      const now = Date.now();
      const values = writable.map((delta) => [
        delta.usageDate,
        delta.virtualKeyId,
        delta.model,
        delta.consumedTokens,
        delta.requestCount,
        now,
      ]);
      await conn.query(
        `INSERT INTO virtual_key_model_daily_usage
           (usage_date, virtual_key_id, model, consumed_tokens, request_count, updated_at)
         VALUES ${values.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}
         ON DUPLICATE KEY UPDATE
           consumed_tokens = consumed_tokens + VALUES(consumed_tokens),
           request_count = request_count + VALUES(request_count),
           updated_at = VALUES(updated_at)`,
        values.flat(),
      );
    });
  },

  async getDayUsage(
    virtualKeyId: string,
    model: string,
    usageDate: string,
  ): Promise<VirtualKeyModelUsageTotals> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        `SELECT ${usageColumns} FROM virtual_key_model_daily_usage WHERE virtual_key_id = ? AND model = ? AND usage_date = ?`,
        [virtualKeyId, model, usageDate],
      );
      return mapUsageTotals((rows as Array<Record<string, unknown>>)[0]);
    } finally {
      conn.release();
    }
  },

  /** 当天全部 (虚拟密钥, 模型) 行 —— 用来同步其他实例的流量和重置基线。 */
  async getDayTotals(
    usageDate: string,
  ): Promise<Array<VirtualKeyModelUsageTotals & { virtualKeyId: string; model: string }>> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        `SELECT virtual_key_id, model, ${usageColumns} FROM virtual_key_model_daily_usage WHERE usage_date = ?`,
        [usageDate],
      );
      return (rows as Array<Record<string, unknown>>).map((row) => ({
        virtualKeyId: String(row.virtual_key_id),
        model: String(row.model),
        ...mapUsageTotals(row),
      }));
    } finally {
      conn.release();
    }
  },

  /** Cut over at commit order with addUsage; the raw totals are never reset. */
  async resetUsage(
    virtualKeyId: string,
    model: string,
    period: VirtualKeyQuotaPeriod,
    currentDates: () => string[],
  ): Promise<{ model: string; dates: string[]; byDate: Map<string, VirtualKeyModelUsageTotals> } | null> {
    return withTransaction(async (conn) => {
      // Follow addUsage's parent-first locking order, including when no usage row exists yet.
      const [keys] = await conn.query("SELECT id FROM virtual_keys WHERE id = ? FOR UPDATE", [virtualKeyId]);
      if ((keys as unknown[]).length === 0) return null;

      const limitColumn = period === "daily" ? "limit_millions" : "weekly_limit_millions";
      const [quotas] = await conn.query(
        `SELECT model FROM virtual_key_model_quotas WHERE virtual_key_id = ? AND model = ? AND ${limitColumn} > 0 FOR UPDATE`,
        [virtualKeyId, model],
      );
      const quota = (quotas as Array<{ model: string }>)[0];
      // Use the stored spelling: MySQL's collation can find a quota that the in-memory map would not.
      if (!quota) return null;

      // Resolve the period after any lock wait, which could have crossed midnight.
      const dates = currentDates();
      const baseline = period === "daily"
        ? "daily_reset_tokens = consumed_tokens, daily_reset_requests = request_count"
        : "weekly_reset_tokens = consumed_tokens, weekly_reset_requests = request_count";
      const filter = `virtual_key_id = ? AND model = ? AND usage_date IN (${dates.map(() => "?").join(", ")})`;
      const params = [virtualKeyId, quota.model, ...dates];
      await conn.query(`UPDATE virtual_key_model_daily_usage SET ${baseline} WHERE ${filter}`, params);
      const [rows] = await conn.query(
        `SELECT DATE_FORMAT(usage_date, '%Y-%m-%d') AS day_key, ${usageColumns}
         FROM virtual_key_model_daily_usage WHERE ${filter}`,
        params,
      );
      return {
        model: quota.model,
        dates,
        byDate: new Map((rows as Array<Record<string, unknown>>).map((row) => [String(row.day_key), mapUsageTotals(row)])),
      };
    });
  },

  /**
   * 模型重命名：把 usageDate（含）起至当前的全部自然日行里 `from` 的用量
   * 合并到 `to`，不让重命名静默清零预算。调用方传周窗口起点，即可把整周
   * （周额度的求和范围）一并改名；更早的日期已出窗口，无需处理。
   * 签名不变：usageDate 语义从“当天”放宽为“起始日”。
   */
  async renameDayUsage(
    usageDate: string,
    from: string,
    to: string,
    connection?: PoolConnection,
  ): Promise<void> {
    const run = async (conn: PoolConnection) => {
      const now = Date.now();
      // 两名并存的密钥：合并求和后删旧行，不能覆盖。
      await conn.query(
        `UPDATE virtual_key_model_daily_usage t
         JOIN virtual_key_model_daily_usage f
           ON f.usage_date = t.usage_date
          AND f.virtual_key_id = t.virtual_key_id
          AND f.model = ?
         SET t.consumed_tokens = t.consumed_tokens + f.consumed_tokens,
             t.request_count = t.request_count + f.request_count,
             t.daily_reset_tokens = t.daily_reset_tokens + f.daily_reset_tokens,
             t.daily_reset_requests = t.daily_reset_requests + f.daily_reset_requests,
             t.weekly_reset_tokens = t.weekly_reset_tokens + f.weekly_reset_tokens,
             t.weekly_reset_requests = t.weekly_reset_requests + f.weekly_reset_requests,
             t.updated_at = ?
         WHERE t.usage_date >= ? AND t.model = ?`,
        [from, now, usageDate, to],
      );
      // 只有 from 行的密钥：整行改名（派生表绕开 MySQL 对同表子查询的限制）。
      await conn.query(
        `UPDATE virtual_key_model_daily_usage
         SET model = ?, updated_at = ?
         WHERE usage_date >= ? AND model = ?
           AND (usage_date, virtual_key_id) NOT IN (
             SELECT usage_date, virtual_key_id FROM (
               SELECT usage_date, virtual_key_id FROM virtual_key_model_daily_usage
               WHERE usage_date >= ? AND model = ?
             ) AS keys_with_target
           )`,
        [to, now, usageDate, from, usageDate, to],
      );
      // 前两步之后只剩已合并密钥的 from 行，删除收尾。
      await conn.query(
        "DELETE FROM virtual_key_model_daily_usage WHERE usage_date >= ? AND model = ?",
        [usageDate, from],
      );
    };
    if (connection) await run(connection);
    else await withTransaction(run);
  },

  async deleteBefore(usageDate: string): Promise<void> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      await conn.query(
        "DELETE FROM virtual_key_model_daily_usage WHERE usage_date < ?",
        [usageDate],
      );
      await conn.query(
        "DELETE FROM virtual_key_model_daily_usage_batches WHERE created_at < ?",
        [Date.parse(`${usageDate}T00:00:00+08:00`)],
      );
    } finally {
      conn.release();
    }
  },
};
