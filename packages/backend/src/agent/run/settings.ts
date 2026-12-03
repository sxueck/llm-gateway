const DEFAULT_SEARCH_RUN_CONCURRENCY = 4;
const DEFAULT_WARM_POOL_SIZE = 1;
export const MAX_WARM_POOL_SIZE = 16;

/** Sharing the setting keeps saturation alerts from drifting from the scheduler. */
export function getSearchRunConcurrency(): number {
  return Number(process.env.AGENT_SEARCH_CONCURRENCY || DEFAULT_SEARCH_RUN_CONCURRENCY);
}

export function isValidWarmPoolSize(size: number): boolean {
  return Number.isInteger(size) && size >= 0 && size <= MAX_WARM_POOL_SIZE;
}

export function parseWarmPoolSize(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return DEFAULT_WARM_POOL_SIZE;
  const size = Number(raw);
  if (!isValidWarmPoolSize(size)) return undefined;
  return size === 0 ? 0 : size;
}
