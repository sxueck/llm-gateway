import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startVirtualKeyConcurrencySampling } from "./virtual-key-concurrency-sampler.js";
import { virtualKeyConcurrency } from "./virtual-key-concurrency.js";

const mocks = vi.hoisted(() => ({ save: vi.fn(), prune: vi.fn(), warn: vi.fn() }));
vi.mock("../db/index.js", () => ({ virtualKeyConcurrencySampleDb: mocks }));
vi.mock("../db/connection.js", () => ({ getDatabase: vi.fn() }));
vi.mock("./logger.js", () => ({ memoryLogger: { warn: mocks.warn } }));

const at = Date.UTC(2026, 0, 1);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(at + 5_000);
});

afterEach(() => {
  virtualKeyConcurrency.reset();
  vi.useRealTimers();
});

it("samples aggregate occupancy on 30-second boundaries and records idle as zero", async () => {
  const cap = { limit: 1, queueEnabled: true };
  const holder = await virtualKeyConcurrency.acquire("busy", cap);
  const waiting = virtualKeyConcurrency.acquire("busy", cap);
  const other = await virtualKeyConcurrency.acquire("other", cap);
  const unlimited = await virtualKeyConcurrency.acquire("unlimited", { ...cap, limit: null });
  const stop = startVirtualKeyConcurrencySampling();
  try {
    await vi.advanceTimersByTimeAsync(24_999);
    expect(mocks.save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.save).toHaveBeenNthCalledWith(1, at + 30_000, expect.any(String), 2, 1);
    expect(mocks.prune).toHaveBeenCalledWith(at + 30_000 - 7 * 24 * 60 * 60 * 1000);

    if (holder.ok) holder.release();
    const admitted = await waiting;
    if (admitted.ok) admitted.release();
    if (other.ok) other.release();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.save).toHaveBeenNthCalledWith(2, at + 60_000, mocks.save.mock.calls[0][1], 0, 0);
    expect(mocks.prune).toHaveBeenCalledTimes(1);
  } finally {
    if (unlimited.ok) unlimited.release();
    await stop();
  }
});

it("skips a tick while a write is pending and stops before any further writes", async () => {
  let complete!: () => void;
  mocks.save.mockReturnValueOnce(new Promise<void>((resolve) => { complete = resolve; }));
  const stop = startVirtualKeyConcurrencySampling();
  await vi.advanceTimersByTimeAsync(65_000);
  expect(mocks.save).toHaveBeenCalledTimes(1);
  let done = false;
  const stopping = stop().then(() => { done = true; });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(done).toBe(false);
  complete();
  await stopping;
  expect(done).toBe(true);
});

it("logs a failed write and resumes on the next boundary without retrying the missing bucket", async () => {
  mocks.save.mockRejectedValueOnce(new Error("database offline"));
  const stop = startVirtualKeyConcurrencySampling();
  try {
    await vi.advanceTimersByTimeAsync(55_000);
    expect(mocks.warn).toHaveBeenCalledWith(expect.stringContaining("database offline"), "Concurrency");
    expect(mocks.save.mock.calls.map(([time]) => time)).toEqual([at + 30_000, at + 60_000]);
  } finally {
    await stop();
  }
});
