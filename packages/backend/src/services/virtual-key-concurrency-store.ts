export const CONCURRENCY_SAMPLE_INTERVAL_MS = 30_000;
export const CONCURRENCY_SAMPLE_HOUR_MS = 60 * 60 * 1000;
export const CONCURRENCY_SAMPLE_RETENTION_MS = 7 * 24 * CONCURRENCY_SAMPLE_HOUR_MS;

export type ConcurrencyTrendPeriod = "1h" | "24h";

export type ConcurrencyTrendPoint = {
  timestamp: number;
  active: number;
  queued: number;
  reportingInstances: number;
};

type ConcurrencyTrend = ReturnType<typeof concurrencyTrendWindow> & {
  points: ConcurrencyTrendPoint[];
};

export interface ConcurrencySampleStore {
  save(timestamp: number, instanceId: string, active: number, queued: number): Promise<void>;
  getTrend(period: ConcurrencyTrendPeriod, now?: number): Promise<ConcurrencyTrend>;
}

export class ConcurrencyTrendUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super("并发趋势暂不可用", options);
  }
}

export function concurrencySampleTime(now: number): number {
  return Math.floor(now / CONCURRENCY_SAMPLE_INTERVAL_MS) * CONCURRENCY_SAMPLE_INTERVAL_MS;
}

export function concurrencyTrendWindow(period: ConcurrencyTrendPeriod, now: number) {
  const intervalMs = CONCURRENCY_SAMPLE_INTERVAL_MS;
  const endTime = concurrencySampleTime(now);
  const hours = period === "1h" ? 1 : 24;
  return { intervalMs, startTime: endTime - hours * CONCURRENCY_SAMPLE_HOUR_MS + intervalMs, endTime };
}
