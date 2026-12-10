import { Redis } from "ioredis";
import { memoryLogger } from "./logger.js";

export function createGatewayRedisConnection(url: string) {
  const endpoint = new URL(url);
  const database = Number(endpoint.pathname.slice(1));
  endpoint.pathname = "";
  const client = new Redis(endpoint.href, {
    lazyConnect: true,
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    socketTimeout: 3_000,
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 0,
    retryStrategy: (attempt) => Math.min(attempt * 250, 5_000),
  });

  let reportedOffline = false;
  let selected = false;
  function warnOnce(message: string): void {
    if (!reportedOffline) {
      reportedOffline = true;
      memoryLogger.warn(message, "Redis");
    }
  }
  client.on("error", () => warnOnce("Redis 连接异常，将自动重连"));
  client.on("close", () => { selected = false; });
  client.on("ready", async () => {
    // ioredis can emit ready after a failed handshake SELECT, leaving Redis on DB 0.
    try {
      if (database !== 0) await client.select(database);
      selected = true;
      reportedOffline = false;
    } catch {
      warnOnce("Redis 无法选择配置的逻辑库，请检查库编号和 ACL");
      client.disconnect(true);
    }
  });

  return {
    getClient() {
      if (!selected || client.status !== "ready") throw new Error("Redis connection is not ready");
      return client;
    },
    start() {
      // Initial connection errors are logged above; ioredis keeps reconnecting.
      void client.connect().catch(() => undefined);
    },
    stop() {
      client.disconnect();
    },
  };
}

let gatewayRedis: ReturnType<typeof createGatewayRedisConnection> | undefined;

export function initializeGatewayRedis(url: string) {
  gatewayRedis = createGatewayRedisConnection(url);
  return gatewayRedis;
}

export function getGatewayRedisClient(): Redis {
  if (!gatewayRedis) throw new Error("Gateway Redis connection is not initialized");
  return gatewayRedis.getClient();
}
