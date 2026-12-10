import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getPoolMock, getGatewayRedisClientMock } = vi.hoisted(() => ({
  getPoolMock: vi.fn(),
  getGatewayRedisClientMock: vi.fn(),
}));

vi.mock("../db/index.js", () => ({
  getPool: getPoolMock,
}));

vi.mock("../services/redis-connection.js", () => ({
  getGatewayRedisClient: getGatewayRedisClientMock,
}));

import { healthProbeRoutes, type HealthProbeOptions } from "./health-probe.js";

async function createProbeApp(options?: HealthProbeOptions) {
  const app = Fastify();
  await app.register(healthProbeRoutes, options ?? {});
  return app;
}

describe("healthProbeRoutes", () => {
  beforeEach(() => {
    getGatewayRedisClientMock.mockReturnValue({
      ping: vi.fn().mockResolvedValue("PONG"),
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns 200 on /health and /health/live with no-store even when DB fails", async () => {
    const checkDatabase = vi.fn().mockRejectedValue(new Error("db down"));
    const app = await createProbeApp({ checkDatabase });

    try {
      for (const url of ["/health", "/health/live"]) {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.json()).toEqual({
          status: "ok",
          timestamp: expect.any(Number),
        });
      }
      expect(checkDatabase).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("returns 200 on /health/ready when default database pool SELECT 1 succeeds", async () => {
    const query = vi.fn().mockResolvedValue([[{ 1: 1 }]]);
    getPoolMock.mockReturnValue({ query });
    const app = await createProbeApp();

    try {
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(query).toHaveBeenCalledWith("SELECT 1");
      expect(res.json()).toEqual({
        status: "ok",
        timestamp: expect.any(Number),
        checks: {
          database: {
            status: "ok",
            latencyMs: expect.any(Number),
          },
          redis: {
            status: "ok",
            latencyMs: expect.any(Number),
          },
        },
      });
    } finally {
      await app.close();
    }
  });

  it("returns 503 on /health/ready without leaking internal DB error messages", async () => {
    const checkDatabase = vi
      .fn()
      .mockRejectedValue(new Error("ECONNREFUSED secret-internal-host:3306"));
    const app = await createProbeApp({ checkDatabase });

    try {
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(503);
      expect(res.headers["cache-control"]).toBe("no-store");
      const body = res.json();
      expect(body).toEqual({
        status: "error",
        timestamp: expect.any(Number),
        checks: {
          database: {
            status: "error",
            latencyMs: expect.any(Number),
          },
          redis: {
            status: "ok",
            latencyMs: expect.any(Number),
          },
        },
      });
      expect(res.body).not.toContain("secret-internal-host");
      expect(res.body).not.toContain("ECONNREFUSED");
    } finally {
      await app.close();
    }
  });

  it("returns 503 on /health/ready when default database query times out", async () => {
    const query = vi.fn(() => new Promise(() => {}));
    getPoolMock.mockReturnValue({ query });
    const app = await createProbeApp({ dbTimeoutMs: 25 });

    try {
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({
        status: "error",
        timestamp: expect.any(Number),
        checks: {
          database: {
            status: "error",
            latencyMs: expect.any(Number),
          },
          redis: {
            status: "ok",
            latencyMs: expect.any(Number),
          },
        },
      });
    } finally {
      await app.close();
    }
  });

  it("returns 503 with shutting_down and skips DB check during graceful shutdown", async () => {
    let shuttingDown = false;
    const checkDatabase = vi.fn().mockResolvedValue(undefined);
    const app = await createProbeApp({
      isShuttingDown: () => shuttingDown,
      checkDatabase,
    });

    try {
      const healthyRes = await app.inject({ method: "GET", url: "/health/ready" });
      expect(healthyRes.statusCode).toBe(200);
      expect(checkDatabase).toHaveBeenCalledTimes(1);

      shuttingDown = true;
      const shutdownRes = await app.inject({ method: "GET", url: "/health/ready" });
      expect(shutdownRes.statusCode).toBe(503);
      expect(shutdownRes.headers["cache-control"]).toBe("no-store");
      expect(shutdownRes.json()).toEqual({
        status: "shutting_down",
        timestamp: expect.any(Number),
        checks: {
          database: { status: "skipped" },
          redis: { status: "skipped" },
        },
      });
      expect(checkDatabase).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it("does not emit unhandledRejection if default DB query rejects after timeout", async () => {
    let rejectQuery!: (err: Error) => void;
    const query = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectQuery = reject;
        }),
    );
    getPoolMock.mockReturnValue({ query });
    const app = await createProbeApp({ dbTimeoutMs: 15 });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(503);
      rejectQuery(new Error("late connection reset"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await app.close();
    }
  });

  it("probes both database and redis and reports ok when both are healthy", async () => {
    const checkDatabase = vi.fn().mockResolvedValue(undefined);
    const checkRedis = vi.fn().mockResolvedValue(undefined);
    const app = await createProbeApp({ checkDatabase, checkRedis });

    try {
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(200);
      expect(checkDatabase).toHaveBeenCalledTimes(1);
      expect(checkRedis).toHaveBeenCalledTimes(1);
      expect(res.json()).toEqual({
        status: "ok",
        timestamp: expect.any(Number),
        checks: {
          database: { status: "ok", latencyMs: expect.any(Number) },
          redis: { status: "ok", latencyMs: expect.any(Number) },
        },
      });
    } finally {
      await app.close();
    }
  });

  it("returns 503 when redis fails but the database is healthy, without leaking secrets", async () => {
    const checkDatabase = vi.fn().mockResolvedValue(undefined);
    const checkRedis = vi.fn().mockRejectedValue(new Error("NOAUTH redis-internal-secret"));
    const app = await createProbeApp({ checkDatabase, checkRedis });

    try {
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(503);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.json()).toEqual({
        status: "error",
        timestamp: expect.any(Number),
        checks: {
          database: { status: "ok", latencyMs: expect.any(Number) },
          redis: { status: "error", latencyMs: expect.any(Number) },
        },
      });
      expect(res.body).not.toContain("redis-internal-secret");
      expect(res.body).not.toContain("NOAUTH");
    } finally {
      await app.close();
    }
  });

  it("returns 503 reporting both failures when database and redis are unhealthy", async () => {
    const checkDatabase = vi.fn().mockRejectedValue(new Error("db down"));
    const checkRedis = vi.fn().mockRejectedValue(new Error("redis down"));
    const app = await createProbeApp({ checkDatabase, checkRedis });

    try {
      const res = await app.inject({ method: "GET", url: "/health/ready" });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({
        status: "error",
        timestamp: expect.any(Number),
        checks: {
          database: { status: "error", latencyMs: expect.any(Number) },
          redis: { status: "error", latencyMs: expect.any(Number) },
        },
      });
    } finally {
      await app.close();
    }
  });

  it("keeps /health and /health/live independent of redis", async () => {
    const checkDatabase = vi.fn().mockResolvedValue(undefined);
    const checkRedis = vi.fn().mockRejectedValue(new Error("redis down"));
    const app = await createProbeApp({ checkDatabase, checkRedis });

    try {
      for (const url of ["/health", "/health/live"]) {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({
          status: "ok",
          timestamp: expect.any(Number),
        });
      }
      expect(checkDatabase).not.toHaveBeenCalled();
      expect(checkRedis).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("skips both probes during graceful shutdown when redis is wired", async () => {
    let shuttingDown = false;
    const checkDatabase = vi.fn().mockResolvedValue(undefined);
    const checkRedis = vi.fn().mockResolvedValue(undefined);
    const app = await createProbeApp({
      isShuttingDown: () => shuttingDown,
      checkDatabase,
      checkRedis,
    });

    try {
      const healthyRes = await app.inject({ method: "GET", url: "/health/ready" });
      expect(healthyRes.statusCode).toBe(200);

      shuttingDown = true;
      const shutdownRes = await app.inject({ method: "GET", url: "/health/ready" });
      expect(shutdownRes.statusCode).toBe(503);
      expect(shutdownRes.json()).toEqual({
        status: "shutting_down",
        timestamp: expect.any(Number),
        checks: {
          database: { status: "skipped" },
          redis: { status: "skipped" },
        },
      });
      expect(checkDatabase).toHaveBeenCalledTimes(1);
      expect(checkRedis).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it("coalesces concurrent /health/ready DB checks into a single in-flight call", async () => {
    let resolveDb!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const checkDatabase = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveDb = resolve;
            markStarted();
          }),
      )
      .mockResolvedValue(undefined);
    const app = await createProbeApp({ checkDatabase });

    try {
      const both = Promise.all([
        app.inject({ method: "GET", url: "/health/ready" }),
        app.inject({ method: "GET", url: "/health/ready" }),
      ]);
      await started;
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(checkDatabase).toHaveBeenCalledTimes(1);

      resolveDb();
      const [resA, resB] = await both;
      expect(resA.statusCode).toBe(200);
      expect(resB.statusCode).toBe(200);

      // Subsequent non-concurrent check issues a fresh probe.
      const resC = await app.inject({ method: "GET", url: "/health/ready" });
      expect(resC.statusCode).toBe(200);
      expect(checkDatabase).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
});
