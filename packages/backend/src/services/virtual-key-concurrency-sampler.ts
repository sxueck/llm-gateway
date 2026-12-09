import { randomUUID } from "node:crypto";
import { virtualKeyConcurrencySampleDb } from "../db/index.js";
import {
  CONCURRENCY_SAMPLE_INTERVAL_MS,
  concurrencySampleTime,
} from "../db/repositories/virtual-key-concurrency-sample.repository.js";
import { memoryLogger } from "./logger.js";
import { virtualKeyConcurrency } from "./virtual-key-concurrency.js";

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const RETENTION_MS = 7 * 24 * PRUNE_INTERVAL_MS;

export function startVirtualKeyConcurrencySampling(): () => Promise<void> {
  const instanceId = randomUUID();
  let nextPruneAt = 0;
  let timer: ReturnType<typeof setTimeout>;
  let inFlight: Promise<void> | undefined;

  async function sample(): Promise<void> {
    const now = Date.now();
    try {
      let active = 0;
      let queued = 0;
      for (const stats of Object.values(virtualKeyConcurrency.stats())) {
        active += stats.active;
        queued += stats.queued;
      }
      await virtualKeyConcurrencySampleDb.save(concurrencySampleTime(now), instanceId, active, queued);
      if (now >= nextPruneAt) {
        nextPruneAt = now + PRUNE_INTERVAL_MS;
        await virtualKeyConcurrencySampleDb.prune(now - RETENTION_MS);
      }
    } catch (error) {
      memoryLogger.warn(`虚拟密钥并发采样失败: ${error}`, "Concurrency");
    }
  }

  function schedule(): void {
    const now = Date.now();
    timer = setTimeout(() => {
      schedule();
      if (!inFlight) inFlight = sample().finally(() => { inFlight = undefined; });
    }, concurrencySampleTime(now) + CONCURRENCY_SAMPLE_INTERVAL_MS - now);
    timer.unref();
  }

  schedule();
  return async () => {
    clearTimeout(timer);
    await inFlight;
  };
}
