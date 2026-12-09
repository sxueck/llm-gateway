import Fastify from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  process.env.JWT_SECRET ??= "dashboard-stats-test-secret-at-least-32-characters";
  process.env.MYSQL_PASSWORD ??= "dashboard-stats-test-password";
  return { queryCost: vi.fn() };
});
vi.mock("../services/threat-ip-blocker.js", () => ({ threatIpBlocker: { getStats: () => ({ blockedCount: 6 }) } }));
vi.mock("../db/connection.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../db/connection.js")>(),
  getDatabase: () => ({ getConnection: async () => ({ query: mocks.queryCost, release: vi.fn() }) }),
}));

import { apiRequestDb } from "../db/index.js";
import { configRoutes } from "./config.js";

const overview = {
  totalRequests: 7, successfulRequests: 5, failedRequests: 2,
  totalTokens: 75, promptTokens: 50, completionTokens: 25, cachedTokens: 10,
  avgResponseTime: 100, cacheHits: 1, promptCacheHits: 2, cacheSavedTokens: 0, legacyTokenSemantics: false,
};

function buildApp() {
  const app = Fastify();
  app.decorate("authenticate", async () => {});
  app.register(configRoutes);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(apiRequestDb, "getStats").mockResolvedValue(overview);
  vi.spyOn(apiRequestDb, "getDbSize").mockResolvedValue(32);
  vi.spyOn(apiRequestDb, "getDbUptime").mockResolvedValue(1000);
  vi.spyOn(apiRequestDb, "getTrend").mockResolvedValue([]);
  vi.spyOn(apiRequestDb, "getModelStats").mockResolvedValue([]);
  vi.spyOn(apiRequestDb, "getPiiProtectionCount").mockResolvedValue(3);
  vi.spyOn(apiRequestDb, "getModelResponseTimeStats").mockResolvedValue([{ model: "model", created_at: 1000, response_time: 100 }]);
  mocks.queryCost.mockResolvedValue([[]]);
});

afterEach(() => vi.restoreAllMocks());

it("serves the dashboard details without repeating overview or legacy-only queries", async () => {
  const app = buildApp();
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const response = await app.inject("/stats/dashboard?period=7d&metric=tokens");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      period: "7d", trend: [], modelStats: [], piiProtectionCount: 3,
      threatIpStats: { blockedCount: 6 }, costStats: { totalCost: 0, modelCosts: [], unpricedModels: [] },
    });
    const window = { startTime: now - 7 * 86_400_000, endTime: now };
    expect(apiRequestDb.getTrend).toHaveBeenCalledWith({ ...window, interval: "day" });
    expect(apiRequestDb.getModelStats).toHaveBeenCalledWith({ ...window, sortBy: "tokens", limit: 10 });
    expect(apiRequestDb.getStats).not.toHaveBeenCalled();
    expect(apiRequestDb.getModelResponseTimeStats).not.toHaveBeenCalled();

    for (const param of ["period=all", "metric=invalid"]) {
      expect((await app.inject("/stats/dashboard?" + param)).statusCode).toBe(400);
    }
    expect(apiRequestDb.getTrend).toHaveBeenCalledTimes(1);
  } finally {
    await app.close();
  }
});

it("keeps the summary lightweight and leaves the old full stats route unregistered", async () => {
  const app = buildApp();
  try {
    const summary = await app.inject("/stats/summary?period=24h");
    expect(summary.statusCode).toBe(200);
    expect(summary.json()).toEqual({ period: "24h", stats: { ...overview, dbSize: 32, dbUptime: 1000 } });
    expect(apiRequestDb.getTrend).not.toHaveBeenCalled();
    expect(mocks.queryCost).not.toHaveBeenCalled();
    expect((await app.inject("/stats?period=24h")).statusCode).toBe(404);
  } finally {
    await app.close();
  }
});

it("reads only the latency samples for the previous 30 days", async () => {
  const app = buildApp();
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const response = await app.inject("/stats/model-latency");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ samples: [{ model: "model", created_at: 1000, response_time: 100 }] });
    expect(apiRequestDb.getModelResponseTimeStats).toHaveBeenCalledWith({ startTime: now - 30 * 86_400_000, endTime: now });
    expect(apiRequestDb.getStats).not.toHaveBeenCalled();
    expect(apiRequestDb.getTrend).not.toHaveBeenCalled();
    expect(mocks.queryCost).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
