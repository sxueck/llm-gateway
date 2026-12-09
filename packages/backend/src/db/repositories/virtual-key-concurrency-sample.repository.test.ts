import { beforeEach, expect, it, vi } from "vitest";
import { virtualKeyConcurrencySampleRepository as repo } from "./virtual-key-concurrency-sample.repository.js";

const query = vi.hoisted(() => vi.fn());
vi.mock("../connection.js", () => ({ getDatabase: () => ({ query }) }));

const at = Date.UTC(2026, 0, 1);
beforeEach(() => query.mockReset());

it("combines reporting instances by bucket and preserves zero without inventing missing buckets", async () => {
  query.mockResolvedValue([[{
    sampled_at: String(at - 60_000), active_count: "4", queued_count: "2", reporting_instances: 2,
  }, {
    sampled_at: String(at), active_count: "0", queued_count: "0", reporting_instances: 1,
  }]]);
  expect(await repo.getTrend("1h", at + 29_999)).toEqual({
    startTime: at - 119 * 30_000,
    endTime: at,
    intervalMs: 30_000,
    points: [
      { timestamp: at - 60_000, active: 4, queued: 2, reportingInstances: 2 },
      { timestamp: at, active: 0, queued: 0, reportingInstances: 1 },
    ],
  });
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("GROUP BY sampled_at ORDER BY sampled_at"),
    [at - 119 * 30_000, at],
  );
  expect(query.mock.calls[0][0]).toContain("SUM(active_count) AS active_count, SUM(queued_count) AS queued_count");
  expect(query.mock.calls[0][0]).toContain("COUNT(*) AS reporting_instances");
});

it("bounds an empty 24-hour history to exactly 2880 possible samples", async () => {
  query.mockResolvedValue([[]]);
  const trend = await repo.getTrend("24h", at + 30_000);
  expect(trend.points).toEqual([]);
  expect(trend.endTime).toBe(at + 30_000);
  expect((trend.endTime - trend.startTime) / trend.intervalMs + 1).toBe(2880);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("WHERE sampled_at BETWEEN ? AND ?"), [trend.startTime, trend.endTime]);
});

it("upserts one instance's counts for a bucket and prunes only samples strictly older than the cutoff", async () => {
  await repo.save(at, "instance", 0, 2);
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("ON DUPLICATE KEY UPDATE active_count = ?, queued_count = ?"),
    [at, "instance", 0, 2, 0, 2],
  );
  await repo.prune(at - 60_000);
  expect(query).toHaveBeenLastCalledWith(
    expect.stringContaining("WHERE sampled_at < ? ORDER BY sampled_at LIMIT 5000"),
    [at - 60_000],
  );
});
