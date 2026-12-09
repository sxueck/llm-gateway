import type { RowDataPacket } from "mysql2/promise";
import { getDatabase } from "../connection.js";

export const CONCURRENCY_SAMPLE_INTERVAL_MS = 30_000;
const HOUR_MS = 60 * 60 * 1000;

export type ConcurrencyTrendPeriod = "1h" | "24h";

type TrendRow = RowDataPacket & {
  sampled_at: number | string;
  active_count: number | string;
  queued_count: number | string;
  reporting_instances: number | string;
};

export function concurrencySampleTime(now: number): number {
  return Math.floor(now / CONCURRENCY_SAMPLE_INTERVAL_MS) * CONCURRENCY_SAMPLE_INTERVAL_MS;
}

export const virtualKeyConcurrencySampleRepository = {
  async save(timestamp: number, instanceId: string, active: number, queued: number): Promise<void> {
    await getDatabase().query(
      `INSERT INTO virtual_key_concurrency_samples
       (sampled_at, instance_id, active_count, queued_count) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE active_count = ?, queued_count = ?`,
      [timestamp, instanceId, active, queued, active, queued],
    );
  },

  async prune(beforeTime: number): Promise<void> {
    await getDatabase().query(
      "DELETE FROM virtual_key_concurrency_samples WHERE sampled_at < ? ORDER BY sampled_at LIMIT 5000",
      [beforeTime],
    );
  },

  async getTrend(period: ConcurrencyTrendPeriod, now = Date.now()) {
    const intervalMs = CONCURRENCY_SAMPLE_INTERVAL_MS;
    const endTime = concurrencySampleTime(now);
    const startTime = endTime - (period === "1h" ? HOUR_MS : 24 * HOUR_MS) + intervalMs;
    const [rows] = await getDatabase().query<TrendRow[]>(
      `SELECT sampled_at, SUM(active_count) AS active_count, SUM(queued_count) AS queued_count,
        COUNT(*) AS reporting_instances
       FROM virtual_key_concurrency_samples
       WHERE sampled_at BETWEEN ? AND ?
       GROUP BY sampled_at ORDER BY sampled_at`,
      [startTime, endTime],
    );
    return {
      intervalMs,
      startTime,
      endTime,
      points: rows.map((row) => ({
        timestamp: Number(row.sampled_at),
        active: Number(row.active_count),
        queued: Number(row.queued_count),
        reportingInstances: Number(row.reporting_instances),
      })),
    };
  },
};
