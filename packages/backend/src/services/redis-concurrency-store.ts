import type { Redis } from "ioredis";
import {
  CONCURRENCY_SAMPLE_HOUR_MS,
  CONCURRENCY_SAMPLE_RETENTION_MS,
  ConcurrencyTrendUnavailableError,
  concurrencyTrendWindow,
  type ConcurrencySampleStore,
  type ConcurrencyTrendPoint,
} from "./virtual-key-concurrency-store.js";

const KEY_PREFIX = "llm-gateway:virtual-key-concurrency:v1:";
const SAVE_SAMPLE = `redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return redis.call('PEXPIREAT', KEYS[1], ARGV[3])`;

function hourStart(timestamp: number): number {
  return Math.floor(timestamp / CONCURRENCY_SAMPLE_HOUR_MS) * CONCURRENCY_SAMPLE_HOUR_MS;
}

type RedisSampleClient = Pick<Redis, "eval"> & {
  pipeline(): Pick<ReturnType<Redis["pipeline"]>, "hgetall" | "exec">;
};

export function redisConcurrencySampleStore(getClient: () => RedisSampleClient): ConcurrencySampleStore {
  return {
    async save(timestamp, instanceId, active, queued) {
      const hour = hourStart(timestamp);
      try {
        await getClient().eval(
          SAVE_SAMPLE, 1, KEY_PREFIX + hour, `${timestamp}:${instanceId}`, `${active}:${queued}`,
          hour + CONCURRENCY_SAMPLE_HOUR_MS + CONCURRENCY_SAMPLE_RETENTION_MS,
        );
      } catch (cause) {
        throw new ConcurrencyTrendUnavailableError({ cause });
      }
    },

    async getTrend(period, now = Date.now()) {
      const window = concurrencyTrendWindow(period, now);
      const firstHour = hourStart(window.startTime);
      const hours = (hourStart(window.endTime) - firstHour) / CONCURRENCY_SAMPLE_HOUR_MS + 1;
      let samples: Record<string, string>[];
      try {
        const batch = getClient().pipeline();
        for (let i = 0; i < hours; i++) {
          batch.hgetall(KEY_PREFIX + (firstHour + i * CONCURRENCY_SAMPLE_HOUR_MS));
        }
        const replies = await batch.exec();
        if (!replies) throw new Error("Redis pipeline returned no replies");
        samples = replies.map(([error, hash]) => {
          if (error) throw error;
          return hash as Record<string, string>;
        });
      } catch (cause) {
        throw new ConcurrencyTrendUnavailableError({ cause });
      }

      const totals = new Map<number, ConcurrencyTrendPoint>();
      for (const hash of samples) {
        for (const [field, counts] of Object.entries(hash)) {
          const timestamp = Number(field.split(":", 1)[0]);
          if (!Number.isSafeInteger(timestamp) || timestamp < window.startTime || timestamp > window.endTime) continue;
          const [active, queued] = counts.split(":").map(Number);
          if (!Number.isSafeInteger(active) || !Number.isSafeInteger(queued)) continue;

          const point = totals.get(timestamp) ?? { timestamp, active: 0, queued: 0, reportingInstances: 0 };
          point.active += active;
          point.queued += queued;
          point.reportingInstances++;
          totals.set(timestamp, point);
        }
      }
      return { ...window, points: [...totals.values()].sort((a, b) => a.timestamp - b.timestamp) };
    },
  };
}
