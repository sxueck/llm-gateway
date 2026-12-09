import { beforeEach, expect, it, vi } from "vitest";
import { redisConcurrencySampleStore } from "./redis-concurrency-store.js";
import { ConcurrencyTrendUnavailableError } from "./virtual-key-concurrency-store.js";

const at = Date.UTC(2026, 0, 1);
const hour = 3_600_000;
const prefix = "llm-gateway:virtual-key-concurrency:v1:";
const evalScript = vi.fn();
const hgetall = vi.fn();
const exec = vi.fn();
const store = redisConcurrencySampleStore(() => ({ eval: evalScript, pipeline: vi.fn(() => ({ hgetall, exec })) }));

beforeEach(() => {
  evalScript.mockReset().mockResolvedValue(1);
  hgetall.mockReset();
  exec.mockReset().mockImplementation(async () => hgetall.mock.calls.map(() => [null, {}]));
});

it("upserts by timestamp and instance and anchors expiration to the end of the hour", async () => {
  await store.save(at, "one", 1, 2);
  await store.save(at, "one", 0, 0);
  await store.save(at + 3_570_000, "two", 3, 4);
  const script = expect.stringMatching(/HSET[\s\S]+PEXPIREAT/);
  const expires = at + (24 * 7 + 1) * hour;
  expect(evalScript.mock.calls).toEqual([
    [script, 1, prefix + at, `${at}:one`, "1:2", expires],
    [script, 1, prefix + at, `${at}:one`, "0:0", expires],
    [script, 1, prefix + at, `${at + 3_570_000}:two`, "3:4", expires],
  ]);
});

it("sums reporting instances across adjacent hours and keeps zero distinct from missing", async () => {
  const start = at - hour + 30_000;
  exec.mockResolvedValueOnce([[null, {
    [`${start - 30_000}:one`]: "123:456",
    [`${start + 30_000}:two`]: "0:0",
    [`${start}:one`]: "1:3",
    [`${start}:two`]: "2:4",
  }], [null, {
    [`${at}:one`]: "1:0",
    [`${at + 30_000}:one`]: "123:456",
  }]]);
  expect(await store.getTrend("1h", at + 29_999)).toEqual({
    intervalMs: 30_000,
    startTime: start,
    endTime: at,
    points: [
      { timestamp: start, active: 3, queued: 7, reportingInstances: 2 },
      { timestamp: start + 30_000, active: 0, queued: 0, reportingInstances: 1 },
      { timestamp: at, active: 1, queued: 0, reportingInstances: 1 },
    ],
  });
  expect(hgetall.mock.calls).toEqual([[prefix + (at - hour)], [prefix + at]]);
});

it("batches the 24-hour trend into at most 25 hourly reads", async () => {
  const trend = await store.getTrend("24h", at + 30_000);
  expect(trend.points).toEqual([]);
  expect((trend.endTime - trend.startTime) / trend.intervalMs + 1).toBe(2880);
  expect(hgetall).toHaveBeenCalledTimes(25);
  expect(exec).toHaveBeenCalledTimes(1);
  expect(hgetall).toHaveBeenNthCalledWith(1, prefix + (at - 24 * hour));
  expect(hgetall).toHaveBeenLastCalledWith(prefix + at);
});

it("surfaces failed writes and reads instead of returning empty or partial data", async () => {
  const cause = new Error("connection lost");
  evalScript.mockRejectedValueOnce(cause);
  exec.mockResolvedValueOnce([[null, {}], [cause, null]]);
  await expect(store.save(at, "one", 0, 0)).rejects.toBeInstanceOf(ConcurrencyTrendUnavailableError);
  await expect(store.getTrend("1h", at)).rejects.toMatchObject({ cause });
});
