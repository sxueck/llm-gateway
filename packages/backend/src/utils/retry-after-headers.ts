const RETRY_AFTER_HEADER_NAMES = ['retry-after', 'retry-after-ms'] as const;

export type RetryAfterHeaders = Partial<Record<(typeof RETRY_AFTER_HEADER_NAMES)[number], string>>;

/** Forward only retry timing, never the rest of the upstream header map. */
export function getRetryAfterHeaders(headers: unknown): RetryAfterHeaders | undefined {
  if (!headers || typeof headers !== 'object') return undefined;

  const result: RetryAfterHeaders = {};
  for (const name of RETRY_AFTER_HEADER_NAMES) {
    const raw = headers instanceof Headers
      ? headers.get(name)
      : Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
    if (typeof raw !== 'string' || raw.length > 64) continue;
    const value = raw.trim();
    const delayMs = Number(value) * (name === 'retry-after' ? 1000 : 1);
    const validDelay = /^\d+(?:\.\d+)?$/.test(value) && Number.isSafeInteger(Math.ceil(delayMs));
    const date = name === 'retry-after' ? Date.parse(value) : NaN;
    const validHttpDate = Number.isFinite(date) && new Date(date).toUTCString() === value;
    if (validDelay || validHttpDate) result[name] = value;
  }
  return Object.keys(result).length ? result : undefined;
}
