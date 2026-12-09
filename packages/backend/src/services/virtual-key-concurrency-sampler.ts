import { randomUUID } from "node:crypto";
import {
  CONCURRENCY_SAMPLE_INTERVAL_MS,
  concurrencySampleTime,
  type ConcurrencySampleStore,
} from "./virtual-key-concurrency-store.js";
import { memoryLogger } from "./logger.js";
import { virtualKeyConcurrency } from "./virtual-key-concurrency.js";

export function startVirtualKeyConcurrencySampling(
  store: Pick<ConcurrencySampleStore, "save">,
): () => Promise<void> {
  const instanceId = randomUUID();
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
      await store.save(concurrencySampleTime(now), instanceId, active, queued);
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
