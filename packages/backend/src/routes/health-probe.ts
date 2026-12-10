import type { FastifyInstance, FastifyReply } from "fastify";
import { getPool } from "../db/index.js";
import { memoryLogger } from "../services/logger.js";
import { getGatewayRedisClient } from "../services/redis-connection.js";

const DEFAULT_DB_TIMEOUT_MS = 2000;

export interface HealthProbeOptions {
  isShuttingDown?: () => boolean;
  checkDatabase?: () => Promise<void>;
  dbTimeoutMs?: number;
  /**
   * Redis readiness probe (PING). Defaults to the initialized gateway ioredis
   * client, which already applies connect/command timeouts.
   */
  checkRedis?: () => Promise<void>;
}

async function defaultCheckDatabase(timeoutMs: number): Promise<void> {
  const pool = getPool();
  if (!pool) {
    throw new Error("Database pool not initialized");
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const queryPromise = pool.query("SELECT 1");
    queryPromise.catch(() => {});
    await Promise.race([
      queryPromise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Database readiness check timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function defaultCheckRedis(): Promise<void> {
  await getGatewayRedisClient().ping();
}

export async function healthProbeRoutes(
  fastify: FastifyInstance,
  options?: HealthProbeOptions,
): Promise<void> {
  const dbTimeoutMs = options?.dbTimeoutMs ?? DEFAULT_DB_TIMEOUT_MS;
  const checkDatabase =
    options?.checkDatabase ?? (() => defaultCheckDatabase(dbTimeoutMs));

  const checkRedis = options?.checkRedis ?? defaultCheckRedis;

  type CheckStatus = { ok: true; latencyMs: number } | { ok: false; latencyMs: number };
  type CheckOutcome = { database: CheckStatus; redis: CheckStatus };
  let inFlightCheck: Promise<CheckOutcome> | null = null;

  const runSingleCheck = async (
    label: "database" | "redis",
    check: () => Promise<void>,
  ): Promise<CheckStatus> => {
    const startedAt = Date.now();
    try {
      await check();
      return { ok: true, latencyMs: Date.now() - startedAt };
    } catch (error: unknown) {
      memoryLogger.warn(
        `Readiness ${label} check failed: ${error instanceof Error ? error.message : String(error)}`,
        "Health",
      );
      return { ok: false, latencyMs: Date.now() - startedAt };
    }
  };

  const runReadinessCheck = (): Promise<CheckOutcome> => {
    if (inFlightCheck) return inFlightCheck;
    inFlightCheck = (async (): Promise<CheckOutcome> => {
      try {
        // Both dependencies are probed in parallel; each failure is contained
        // so one dependency never hides the other's status.
        const [database, redis] = await Promise.all([
          runSingleCheck("database", checkDatabase),
          runSingleCheck("redis", checkRedis),
        ]);
        return { database, redis };
      } finally {
        inFlightCheck = null;
      }
    })();
    return inFlightCheck;
  };

  const toChecksPayload = (result: CheckOutcome) => ({
    database: result.database.ok
      ? { status: "ok", latencyMs: result.database.latencyMs }
      : { status: "error", latencyMs: result.database.latencyMs },
    redis: result.redis.ok
      ? { status: "ok", latencyMs: result.redis.latencyMs }
      : { status: "error", latencyMs: result.redis.latencyMs },
  });

  const handleLiveness = async (_request: unknown, reply: FastifyReply) => {
    return reply
      .header("Cache-Control", "no-store")
      .code(200)
      .send({
        status: "ok",
        timestamp: Date.now(),
      });
  };

  fastify.get("/health", handleLiveness);
  fastify.get("/health/live", handleLiveness);

  fastify.get("/health/ready", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");

    if (options?.isShuttingDown?.()) {
      return reply.code(503).send({
        status: "shutting_down",
        timestamp: Date.now(),
        checks: {
          database: { status: "skipped" },
          redis: { status: "skipped" },
        },
      });
    }

    const result = await runReadinessCheck();
    const healthy = result.database.ok && result.redis.ok;

    if (healthy) {
      return reply.code(200).send({
        status: "ok",
        timestamp: Date.now(),
        checks: toChecksPayload(result),
      });
    }

    return reply.code(503).send({
      status: "error",
      timestamp: Date.now(),
      checks: toChecksPayload(result),
    });
  });
}
