import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { appConfig, setPublicUrl } from "./config/index.js";
import {
  initDatabase,
  apiRequestDb,
  userDb,
  systemConfigDb,
  expertRoutingConfigDb,
  shutdownDatabase,
} from "./db/index.js";
import { startSessionBindingCleanup } from "./services/expert-router.js";
import { startLoginLockoutCleanup } from "./services/login-lockout.js";
import { getJevConfiguration } from "./services/expert-router/jev-client.js";
import { startContextNormalizationCleanup } from "./services/context-normalization/index.js";
import { authRoutes } from "./routes/auth.js";
import { userRoleRoutes } from "./routes/user-roles.js";
import { userAccessRoutes, userAccessAdminRoutes } from "./routes/user-access.js";
import { isAdminPath, requireAdmin } from "./services/admin-authorization.js";
import { providerRoutes } from "./routes/providers.js";
import { modelRoutes } from "./routes/models.js";
import { virtualKeyRoutes } from "./routes/virtual-keys.js";
import { configRoutes } from "./routes/config.js";
import { opsMetricsRoutes } from "./routes/ops-metrics.js";
import { alertRoutes } from "./routes/alerts.js";
import { agentMetricsRoutes } from "./routes/agent-metrics.js";
import { playgroundRoutes } from "./routes/playground.js";
import { publicConfigRoutes } from "./routes/public-config.js";
import { healthProbeRoutes } from "./routes/health-probe.js";
import { proxyRoutes } from "./routes/proxy.js";
import { anthropicRoutes } from "./routes/anthropic/index.js";
import { openaiRoutes } from "./routes/openai.js";
import { geminiRoutes } from "./routes/gemini.js";
import { modelPresetsRoutes } from "./routes/model-presets.js";
import { expertRoutingRoutes } from "./routes/expert-routing.js";
import { costMappingRoutes } from "./routes/cost-mapping.js";
import { workerPluginRoutes } from "./routes/worker-plugins.js";
import backupRoutes from "./routes/backup.js";
import dbMaintenanceRoutes from "./routes/db-maintenance.js";
import { agentSnapshotRoutes } from "./routes/agent/snapshots.js";
import { agentSearchRoutes } from "./routes/agent/searches.js";
import { agentInternalRoutes } from "./routes/agent/internal.js";
import { agentMonitoringRoutes } from "./routes/agent/monitoring.js";
import { searchRunScheduler } from "./agent/run/scheduler.js";
import { MAX_WARM_POOL_SIZE, parseWarmPoolSize } from "./agent/run/settings.js";
import { memoryLogger } from "./services/logger.js";
import {
  runWithQuotaContext,
  virtualKeyQuota,
} from "./services/virtual-key-quota.js";
import { startVirtualKeyConcurrencySampling } from "./services/virtual-key-concurrency-sampler.js";
import { createRedisConcurrencyStore } from "./services/redis-concurrency-store.js";
import { modelPresetsService } from "./services/model-presets.js";
import { getBackupScheduler } from "./services/backup-scheduler.js";
import {
  systemConfigDb as systemConfigDbForDebug,
  apiRequestHourlyDb,
} from "./db/index.js";
import { debugModeService } from "./services/debug-mode.js";
import { requestHeaderForwardingService } from "./services/request-header-forwarding.js";
import { upstreamSslConfigService } from "./services/upstream-ssl-config.js";
import { requestCache } from "./services/request-cache.js";
import { runtimeSystemConfigCache } from "./services/runtime-system-config-cache.js";
import { reasoningEffortSuffixesCache } from "./services/reasoning-effort-suffixes.js";
import { gatewayTimezone } from "./services/gateway-timezone.js";
import {
  getProxyConfigFromEnv,
  isProxyConfigured,
} from "./utils/upstream-proxy.js";
import { upstreamFetch, clearProxyAgentCache } from "./utils/upstream-fetch.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const fastify = Fastify({
  logger: {
    level: appConfig.logLevel,
    transport:
      appConfig.nodeEnv === "development"
        ? {
            target: "pino-pretty",
            options: {
              translateTime: "HH:MM:ss Z",
              ignore: "pid,hostname",
            },
          }
        : undefined,
  },
  bodyLimit: 10 * 1024 * 1024, // 10MB 请求体大小限制
});

fastify.server.on("connection", (socket) => {
  socket.setNoDelay(true);
});

await fastify.register(cors, {
  origin: (_origin, callback) => {
    callback(null, true);
  },
  credentials: true,
  methods: ["GET", "POST", "OPTIONS", "HEAD", "PUT", "DELETE", "PATCH"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "x-portkey-config",
    "Accept",
    "Origin",
    "anthropic-version",
    "x-api-key",
  ],
});

await fastify.register(jwt, {
  secret: appConfig.jwtSecret,
});

await fastify.register(fastifyStatic, {
  root: resolve(__dirname, "..", "public"),
  prefix: "/",
});

await fastify.register(websocket);

fastify.decorate("authenticate", async function (request: any, reply: any) {
  try {
    await request.jwtVerify();
  } catch (err: any) {
    reply.code(401).send({
      error: {
        message: "未授权",
        type: "invalid_request_error",
        param: null,
        code: "unauthorized",
      },
    });
    throw err;
  }
  if (!await userDb.findById(request.user.userId)) {
    return reply.code(401).send({ error: { message: "未授权", type: "invalid_request_error", param: null, code: "unauthorized" } });
  }
});

fastify.addHook("onRequest", async (request, reply) => {
  if (isAdminPath(request.url) || isAdminPath(request.routeOptions.url ?? "")) await requireAdmin(request, reply);
});

// Developer debug HTTP stream endpoint (SSE)
fastify.get(
  "/api/admin/config/debug-stream",
  { onRequest: [fastify.authenticate] },
  (_request, reply) => {
    reply.raw.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    reply.raw.setHeader("Cache-Control", "no-cache, no-transform");
    reply.raw.setHeader("Connection", "keep-alive");
    reply.raw.setHeader("X-Accel-Buffering", "no");
    reply.hijack();

    debugModeService.addStreamClient(reply);
  },
);

await initDatabase();
// 与运行时行为保持一致：Jev 未配置不阻断启动，只警告；实际请求会走 fallback。
const expertConfigs = await expertRoutingConfigDb.getAll() as Array<{ enabled: number }>;
if (expertConfigs.some((config) => config.enabled === 1)) {
  try {
    getJevConfiguration();
  } catch (error) {
    memoryLogger.warn(
      `Expert routing is enabled but Jev is not configured; requests will fall back until JEV_API_URL/JEV_API_KEY/JEV_MODEL are set: ${error instanceof Error ? error.message : error}`,
      "ExpertRouter",
    );
  }
}

// Plugin Center：内置官方插件幂等 seed 到 worker_plugins（版本不可变，不覆盖已存在版本）
{
  const { seedBuiltinPlugins } = await import("./agent/plugins/store.js");
  await seedBuiltinPlugins();
}

await runtimeSystemConfigCache.initialize();
await reasoningEffortSuffixesCache.initialize();
await gatewayTimezone.initialize();

// Periodic cleanup of expired durable session bindings (NFR-4).
startSessionBindingCleanup();
startContextNormalizationCleanup();
startLoginLockoutCleanup();

// Agent Search：固定执行器并恢复重启前遗留的 run（确定性失败，不挂起）。
let cleanupWarmSlots: (() => Promise<void>) | undefined;
if (process.env.AGENT_WORKER_IMAGE) {
  const { createDockerExecutor } = await import("./agent/run/executors.js");
  const configuredSize = parseWarmPoolSize(process.env.AGENT_WORKER_WARM_POOL_SIZE);
  if (configuredSize === undefined) {
    memoryLogger.warn(`AGENT_WORKER_WARM_POOL_SIZE must be an integer from 0 to ${MAX_WARM_POOL_SIZE}; warm pool disabled`, "AgentSearch");
  }
  const warmPoolSize = configuredSize ?? 0;
  const workspaceBase =
    process.env.AGENT_WORKSPACE_DIR ||
    resolve(process.cwd(), "data", "agent-workspaces");
  const dockerExecutor = createDockerExecutor(
    process.env.AGENT_WORKER_IMAGE,
    undefined,
    { warmPoolSize, workspaceBase },
  );
  searchRunScheduler.setExecutor(dockerExecutor);
  cleanupWarmSlots = dockerExecutor.cleanupWarmSlots;
  memoryLogger.info(
    `Agent search executor: docker (${process.env.AGENT_WORKER_IMAGE}, warmPool=${warmPoolSize})`,
    "AgentSearch",
  );
  if (warmPoolSize > 0) {
    void dockerExecutor.warmUp?.();
  }
} else if (process.env.AGENT_WORKER_LOCAL === "1") {
  const { createLocalProcessExecutor } =
    await import("./agent/run/executors.js");
  searchRunScheduler.setExecutor(createLocalProcessExecutor());
  process.env.AGENT_WORKER_GATEWAY_URL =
    process.env.AGENT_WORKER_GATEWAY_URL ||
    `http://127.0.0.1:${appConfig.port}`;
  memoryLogger.info("Agent search executor: local process", "AgentSearch");
} else {
  memoryLogger.warn(
    "AGENT_WORKER_IMAGE not set; search runs will fail with executor_not_configured",
    "AgentSearch",
  );
}
await searchRunScheduler.recoverAtBoot();
const { startAgentSearchCleanup, stopAgentSearchCleanup } = await import("./agent/run/cleanup.js");
startAgentSearchCleanup(cleanupWarmSlots);

// Load request header forwarding config before serving traffic.
await requestHeaderForwardingService.reloadConfig();

// Load upstream SSL verification config before serving traffic.
await upstreamSslConfigService.reloadConfig();
upstreamSslConfigService.onChange(() => clearProxyAgentCache());

memoryLogger.info("Database initialized", "System");

// Initialize developer debug mode state from system_config
try {
  const debugEnabledCfg = await systemConfigDbForDebug.get(
    "developer_debug_enabled",
  );
  const debugExpiresCfg = await systemConfigDbForDebug.get(
    "developer_debug_expires_at",
  );
  const debugEnabled = debugEnabledCfg
    ? debugEnabledCfg.value === "true"
    : false;
  const debugExpiresAt = debugExpiresCfg ? Number(debugExpiresCfg.value) : 0;
  debugModeService.initFromConfig(debugEnabled, debugExpiresAt);
} catch (e: any) {
  memoryLogger.error(`初始化开发者调试模式状态失败: ${e.message}`, "System");
}

const publicUrlCfg = await systemConfigDb.get("public_url");
if (publicUrlCfg) {
  setPublicUrl(publicUrlCfg.value);
  memoryLogger.info(
    `使用自定义 LLM Gateway URL: ${publicUrlCfg.value}`,
    "System",
  );
} else {
  memoryLogger.info(
    `使用默认 LLM Gateway URL: ${appConfig.publicUrl}`,
    "System",
  );
}

const corsEnabled = runtimeSystemConfigCache.getCorsEnabled();

if (corsEnabled) {
  memoryLogger.info("CORS 跨域支持已启用", "System");
} else {
  memoryLogger.warn(
    "CORS 跨域支持已禁用，浏览器端应用可能无法正常访问",
    "System",
  );
}

fastify.addHook("onRequest", async (request, reply) => {
  const corsEnabled = runtimeSystemConfigCache.getCorsEnabled();

  if (!corsEnabled && request.headers.origin) {
    reply.header("Access-Control-Allow-Origin", "null");
    reply.header("Access-Control-Allow-Credentials", "false");
  }
});

// Request-scoped quota context: the proxy pipeline stamps the addressed model
// name and the logging choke point charges that model's daily budget. Callback
// style is required — an async hook would leave the async-local scope before the
// handler body runs.
fastify.addHook("onRequest", (_request, _reply, done) => {
  runWithQuotaContext(done);
});

let shuttingDown = false;

await fastify.register(healthProbeRoutes, {
  isShuttingDown: () => shuttingDown,
});

await fastify.register(proxyRoutes);
await fastify.register(anthropicRoutes);
await fastify.register(openaiRoutes);
await fastify.register(geminiRoutes);
await fastify.register(authRoutes, { prefix: "/api/auth" });
await fastify.register(userRoleRoutes, { prefix: "/api/admin/users" });
await fastify.register(userAccessRoutes, { prefix: "/api/me" });
await fastify.register(userAccessAdminRoutes, { prefix: "/api/admin/user-access" });
await fastify.register(publicConfigRoutes, { prefix: "/api/public" });
await fastify.register(providerRoutes, { prefix: "/api/admin/providers" });
await fastify.register(modelRoutes, { prefix: "/api/admin/models" });
const redisConcurrency = appConfig.redisUrl ? createRedisConcurrencyStore(appConfig.redisUrl) : undefined;
await fastify.register(virtualKeyRoutes, {
  prefix: "/api/admin/virtual-keys",
  concurrencyStore: redisConcurrency?.store,
});
await fastify.register(configRoutes, { prefix: "/api/admin/config" });
await fastify.register(opsMetricsRoutes, { prefix: "/api/admin/config" });
await fastify.register(alertRoutes, { prefix: "/api/admin/alerts" });
await fastify.register(agentMetricsRoutes, { prefix: "/api/admin" });
await fastify.register(playgroundRoutes, { prefix: "/api/admin" });
await fastify.register(modelPresetsRoutes, {
  prefix: "/api/admin/model-presets",
});
await fastify.register(expertRoutingRoutes, {
  prefix: "/api/admin/expert-routing",
});
await fastify.register(costMappingRoutes, {
  prefix: "/api/admin/cost-mappings",
});
await fastify.register(workerPluginRoutes, {
  prefix: "/api/admin/worker-plugins",
});
await fastify.register(backupRoutes);
await fastify.register(dbMaintenanceRoutes);
await fastify.register(agentSnapshotRoutes, { prefix: "/api/agent/snapshots" });
await fastify.register(agentSearchRoutes, { prefix: "/api/agent/searches" });
await fastify.register(agentInternalRoutes, { prefix: "/api/internal/agent" });
await fastify.register(agentMonitoringRoutes, {
  prefix: "/api/admin/agent-runs",
});

memoryLogger.info("Routes registered", "System");

fastify.setNotFoundHandler((request, reply) => {
  if (request.url.startsWith("/api/")) {
    return reply.code(404).send({
      error: {
        message: "未找到请求的资源",
        type: "invalid_request_error",
        param: null,
        code: "not_found",
      },
    });
  } else {
    return reply.type("text/html").code(200).sendFile("index.html");
  }
});

fastify.setErrorHandler((error: any, _request, reply) => {
  fastify.log.error(error);

  if (error.validation) {
    return reply.code(400).send({
      error: {
        message: "请求参数验证失败",
        type: "invalid_request_error",
        param: null,
        code: "validation_error",
      },
    });
  }

  return reply.code(error.statusCode || 500).send({
    error: {
      message: error.message || "服务器内部错误",
      type: "internal_error",
      param: null,
      code: "internal_server_error",
    },
  });
});

function logProxyConfig() {
  const proxyConfig = getProxyConfigFromEnv();
  const isConfigured = isProxyConfigured();

  if (isConfigured) {
    memoryLogger.info("检测到代理配置:", "System");
    if (proxyConfig.httpProxyUrl) {
      memoryLogger.info(`  HTTP_PROXY: ${proxyConfig.httpProxyUrl}`, "System");
    }
    if (proxyConfig.httpsProxyUrl) {
      memoryLogger.info(
        `  HTTPS_PROXY: ${proxyConfig.httpsProxyUrl}`,
        "System",
      );
    }
    if (proxyConfig.noProxy.length > 0) {
      memoryLogger.info(
        `  NO_PROXY: ${proxyConfig.noProxy.join(", ")}`,
        "System",
      );
    }
  } else {
    memoryLogger.info("未检测到代理配置", "System");
  }
}

async function checkGoogleConnectivity(): Promise<void> {
  const GOOGLE_GENERATE_204_URL = "https://www.google.com/generate_204";
  const startTime = Date.now();

  try {
    const isConfigured = isProxyConfigured();

    if (isConfigured) {
      memoryLogger.info("正在通过代理测试网络连通性...", "System");
    } else {
      memoryLogger.info("正在测试网络连通性...", "System");
    }

    const response = await upstreamFetch(GOOGLE_GENERATE_204_URL, {
      timeoutMs: 10000,
    });

    const latency = Date.now() - startTime;

    if (response.status === 204) {
      memoryLogger.info(`网络连通性测试成功 | 延迟: ${latency}ms`, "System");
    } else {
      memoryLogger.warn(
        `网络连通性测试返回非预期状态码: HTTP ${response.status}`,
        "System",
      );
    }
  } catch (error: any) {
    const latency = Date.now() - startTime;
    memoryLogger.error(
      `网络连通性测试失败 (${latency}ms): ${error?.message || error}`,
      "System",
    );
  }
}

async function cleanOldApiRequests() {
  try {
    const result = await apiRequestDb.cleanOldRecords(
      appConfig.apiRequestLogRetentionDays,
    );
    if (result.lockSkipped) {
      memoryLogger.warn(
        "检测到其他清理任务正在运行，本次自动清理已跳过",
        "System",
      );
      return;
    }
    if (result.deletedRequestCount > 0 || result.summarizedCount > 0) {
      memoryLogger.info(
        `自动清理旧请求日志: 汇总 ${result.summarizedCount} 条，删除明细 ${result.deletedRequestCount} 条 (保留 ${appConfig.apiRequestLogRetentionDays} 天)`,
        "System",
      );
    }
  } catch (error: any) {
    memoryLogger.error(`自动清理请求日志失败: ${error.message}`, "System");
  }
}

// 小时聚合先于清理执行：封桶完成后对应明细才允许删除，
// 保证已存小时桶与明细读侧不重叠、不双计。
async function runHourlyAggregationPass() {
  try {
    const result = await apiRequestHourlyDb.aggregateSealedBuckets();
    if (result.from !== null) {
      memoryLogger.info(
        `小时级聚合完成: [${new Date(result.from).toISOString()} ~ ${result.to ? new Date(result.to).toISOString() : ""}) 触及 ${result.touchedRows} 行`,
        "System",
      );
    }
  } catch (error: any) {
    memoryLogger.error(`小时级聚合失败: ${error.message}`, "System");
  }
}

async function checkAndUpdateModelPresets() {
  try {
    if (modelPresetsService.shouldAutoUpdate()) {
      memoryLogger.info("检测到模型预设需要更新，开始自动更新...", "System");
      const result = await modelPresetsService.updateFromRemote();
      if (result.success) {
        memoryLogger.info(result.message, "System");
      } else {
        memoryLogger.warn(`模型预设更新失败: ${result.message}`, "System");
      }
    } else {
      const stats = modelPresetsService.getStats();
      memoryLogger.info(
        `模型预设库已加载: ${stats.totalModels} 个模型`,
        "System",
      );
    }
  } catch (error: any) {
    memoryLogger.error(`模型预设检查失败: ${error.message}`, "System");
  }
}

let stopConcurrencySampling: (() => Promise<void>) | undefined;
try {
  redisConcurrency?.start();
  await fastify.listen({ port: appConfig.port, host: "0.0.0.0" });
  if (redisConcurrency) {
    stopConcurrencySampling = startVirtualKeyConcurrencySampling(redisConcurrency.store);
  }
  console.log(`Server listening on http://localhost:${appConfig.port}`);
  memoryLogger.info(`Server started on port ${appConfig.port}`, "System");

  // 显示代理配置信息
  logProxyConfig();

  // 测试网络连通性
  await checkGoogleConnectivity();

  setInterval(cleanOldApiRequests, 24 * 60 * 60 * 1000);
  memoryLogger.info(
    `已启动请求日志自动清理任务，每 24 小时执行一次，保留 ${appConfig.apiRequestLogRetentionDays} 天`,
    "System",
  );

  // 启动即执行一次聚合+清理：不再依赖 24h 后的首跑，
  // 否则上次留存边界的明细会在启动后继续滞留。
  await runHourlyAggregationPass();
  await cleanOldApiRequests();
  setInterval(runHourlyAggregationPass, 10 * 60 * 1000);
  memoryLogger.info("已启动小时级聚合任务，每 10 分钟执行一次", "System");

  await checkAndUpdateModelPresets();

  setInterval(checkAndUpdateModelPresets, 24 * 60 * 60 * 1000);
  memoryLogger.info("已启动模型预设自动更新任务，每 24 小时检查一次", "System");

  // Start backup scheduler if S3 is configured
  try {
    const backupScheduler = getBackupScheduler();
    await backupScheduler.loadConfigFromDatabase();
    backupScheduler.start();
    memoryLogger.info("Backup scheduler started", "Backup");
  } catch (error: any) {
    memoryLogger.warn(
      `Backup scheduler not started: ${error.message}`,
      "Backup",
    );
  }
} catch (err: any) {
  redisConcurrency?.stop();
  fastify.log.error(err);
  memoryLogger.error(`Failed to start server: ${err}`, "System");
  process.exit(1);
}

const gracefulShutdown = async (signal: string) => {
  shuttingDown = true;
  memoryLogger.info(`收到 ${signal} 信号，开始优雅关闭...`, "System");

  try {
    // Stop backup scheduler
    try {
      const backupScheduler = getBackupScheduler();
      backupScheduler.stop();
      memoryLogger.info("Backup scheduler stopped", "Backup");
    } catch {
      // Ignore if not started
    }

    requestCache.destroy();
    memoryLogger.info("请求缓存已清理", "System");

    stopAgentSearchCleanup();
    searchRunScheduler.stopScheduling();
    const concurrencySamplingStopped = stopConcurrencySampling?.();
    await fastify.close();
    memoryLogger.info("Fastify 服务已关闭", "System");

    await searchRunScheduler.shutdownExecutor();

    // Persist the day's un-flushed usage before the pool goes away. A failed
    // quota flush must not skip closing the database pool.
    let quotaFlushFailed = false;
    try {
      await virtualKeyQuota.flush();
    } catch (err: any) {
      quotaFlushFailed = true;
      memoryLogger.error(`虚拟密钥额度刷新失败: ${err}`, "Quota");
    }

    await concurrencySamplingStopped;
    redisConcurrency?.stop();
    await shutdownDatabase();
    memoryLogger.info("数据库已安全关闭", "System");

    process.exit(quotaFlushFailed ? 1 : 0);
  } catch (err: any) {
    memoryLogger.error(`优雅关闭失败: ${err}`, "System");
    process.exit(1);
  }
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

process.on("uncaughtException", async (err) => {
  memoryLogger.error(`未捕获的异常: ${err.stack}`, "System");
  await gracefulShutdown("uncaughtException");
});

process.on("unhandledRejection", async (reason, _promise) => {
  memoryLogger.error(`未处理的 Promise 拒绝: ${reason}`, "System");
  await gracefulShutdown("unhandledRejection");
});
