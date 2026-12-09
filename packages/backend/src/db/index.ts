import * as connectionModule from "./connection.js";
import { createTables } from "./schema.js";
import { applyMigrations, getCurrentVersion } from "./migrations.js";
import {
  startBufferFlush,
  stopBufferFlush,
  flushApiRequestBuffer,
} from "./utils/buffer.js";

// Re-export types (type-only to avoid runtime import)
export type {
  Model,
  ApiRequestBuffer,
} from "./types.js";

export { getDatabase, getPool, withTransaction } from "./connection.js";

export { createTables } from "./schema.js";

export { flushApiRequestBuffer as flushApiRequestBufferNow } from "./utils/buffer.js";

import { userRepository } from "./repositories/user.repository.js";
import { providerRepository } from "./repositories/provider.repository.js";
import { modelRepository } from "./repositories/model.repository.js";
import { virtualKeyRepository } from "./repositories/virtual-key.repository.js";
import { virtualKeyConcurrencySampleRepository } from "./repositories/virtual-key-concurrency-sample.repository.js";
import { systemConfigRepository } from "./repositories/system-config.repository.js";
import { apiRequestRepository } from "./repositories/api-request.repository.js";
import { hourlySummaryRepository } from "./repositories/hourly-summary.repository.js";
import { routingConfigRepository } from "./repositories/routing-config.repository.js";
import { expertRoutingConfigRepository } from "./repositories/expert-routing-config.repository.js";
import { expertRoutingLogRepository } from "./repositories/expert-routing-log.repository.js";
import { expertRoutingSessionBindingRepository } from "./repositories/expert-routing-session-binding.repository.js";
import { costMappingRepository } from "./repositories/cost-mapping.repository.js";
import { circuitBreakerStatsRepository } from "./repositories/circuit-breaker-stats.repository.js";
import { contextNormalizationRepository } from "./repositories/context-normalization.repository.js";
import {
  repositorySnapshotRepository,
  agentSearchRunRepository,
  agentSearchRunEventRepository,
  agentSearchUsageRepository,
} from "./repositories/agent-search.repository.js";
import {
  workerPluginRepository,
  userPluginEnrollmentRepository,
} from "./repositories/worker-plugin.repository.js";
import { alertReadRepository } from "./repositories/alert-read.repository.js";
import { loginLockoutRepository } from "./repositories/login-lockout.repository.js";
import { expertRoutingTrainingRecordRepository } from "./repositories/expert-routing-training-record.repository.js";
import {
  virtualKeyModelQuotaRepository,
  virtualKeyModelUsageRepository,
} from "./repositories/virtual-key-quota.repository.js";

// Export repositories with backward-compatible names
export const userDb = userRepository;
export const providerDb = providerRepository;
export const modelDb = modelRepository;
export const virtualKeyDb = virtualKeyRepository;
export const virtualKeyConcurrencySampleDb = virtualKeyConcurrencySampleRepository;
export const systemConfigDb = systemConfigRepository;
export const apiRequestDb = apiRequestRepository;
export const apiRequestHourlyDb = hourlySummaryRepository;
export const routingConfigDb = routingConfigRepository;
export const expertRoutingConfigDb = expertRoutingConfigRepository;
export const expertRoutingLogDb = expertRoutingLogRepository;
export const expertRoutingSessionBindingDb =
  expertRoutingSessionBindingRepository;
export const costMappingDb = costMappingRepository;
export const circuitBreakerStatsDb = circuitBreakerStatsRepository;
export const contextNormalizationDb = contextNormalizationRepository;
export const repositorySnapshotDb = repositorySnapshotRepository;
export const agentSearchRunDb = agentSearchRunRepository;
export const agentSearchRunEventDb = agentSearchRunEventRepository;
export const agentSearchUsageDb = agentSearchUsageRepository;
export const workerPluginDb = workerPluginRepository;
export const userPluginEnrollmentDb = userPluginEnrollmentRepository;
export const alertReadDb = alertReadRepository;
export const loginLockoutDb = loginLockoutRepository;
export const expertRoutingTrainingRecordDb = expertRoutingTrainingRecordRepository;
export const virtualKeyModelQuotaDb = virtualKeyModelQuotaRepository;
export const virtualKeyModelUsageDb = virtualKeyModelUsageRepository;

export async function initDatabase() {
  const pool = await connectionModule.initDatabase();

  const connection = await pool.getConnection();
  try {
    await getCurrentVersion(connection);
    console.log("[数据库] 开始创建表结构...");
    await createTables(connection);
    console.log("[数据库] 表结构创建完成");

    console.log("[数据库] 开始应用数据库迁移...");
    try {
      await applyMigrations(connection as any);
      console.log("[数据库] 数据库迁移完成");
    } catch (migrationError: any) {
      console.error("[数据库] 迁移失败:", migrationError.message);
      console.error("[数据库] 迁移错误详情:", migrationError);
      throw migrationError;
    }
  } finally {
    connection.release();
  }

  startBufferFlush();
  return pool;
}

export async function shutdownDatabase() {
  stopBufferFlush();
  await flushApiRequestBuffer();
  await connectionModule.shutdownDatabase();
}
