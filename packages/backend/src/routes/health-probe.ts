import type { FastifyInstance, FastifyReply } from "fastify";
import { getPool } from "../db/index.js";
import { memoryLogger } from "../services/logger.js";

const DEFAULT_DB_TIMEOUT_MS = 2000;

export interface HealthProbeOptions {
  isShuttingDown?: () => boolean;
  checkDatabase?: () => Promise<void>;
  dbTimeoutMs?: number;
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

export async function healthProbeRoutes(
  fastify: FastifyInstance,
  options?: HealthProbeOptions,
): Promise<void> {
  const dbTimeoutMs = options?.dbTimeoutMs ?? DEFAULT_DB_TIMEOUT_MS;
  const checkDatabase =
    options?.checkDatabase ?? (() => defaultCheckDatabase(dbTimeoutMs));

  type CheckOutcome = { ok: true; latencyMs: number } | { ok: false; latencyMs: number };
  let inFlightCheck: Promise<CheckOutcome> | null = null;

  const runReadinessCheck = (): Promise<CheckOutcome> => {
    if (inFlightCheck) return inFlightCheck;
    const startedAt = Date.now();
    inFlightCheck = (async (): Promise<CheckOutcome> => {
      try {
        await checkDatabase();
        return { ok: true, latencyMs: Date.now() - startedAt };
      } catch (error: unknown) {
        memoryLogger.warn(
          `Readiness database check failed: ${error instanceof Error ? error.message : String(error)}`,
          "Health",
        );
        return { ok: false, latencyMs: Date.now() - startedAt };
      } finally {
        inFlightCheck = null;
      }
    })();
    return inFlightCheck;
  };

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
        },
      });
    }

    const result = await runReadinessCheck();
    if (result.ok) {
      return reply.code(200).send({
        status: "ok",
        timestamp: Date.now(),
        checks: {
          database: { status: "ok", latencyMs: result.latencyMs },
        },
      });
    }

    return reply.code(503).send({
      status: "error",
      timestamp: Date.now(),
      checks: {
        database: { status: "error", latencyMs: result.latencyMs },
      },
    });
  });
}
