import { systemConfigDb } from "../db/index.js";
import { memoryLogger } from "./logger.js";

const CONFIG_KEY = "upstream_websocket_reuse_enabled";
const CACHE_TTL_MS = 5_000;

let cached: { enabled: Promise<boolean>; expiresAt: number } | undefined;

async function readSetting(): Promise<boolean> {
  return (await systemConfigDb.get(CONFIG_KEY))?.value === "true";
}

export const responsesWsReuseConfig = {
  readSetting,

  isEnabled(): Promise<boolean> {
    const now = Date.now();
    if (!cached || now >= cached.expiresAt) {
      cached = {
        // Share one read between concurrent requests. On failure, use a fresh socket.
        enabled: readSetting().catch((error) => {
          memoryLogger.warn(`读取上游 WebSocket 复用配置失败: ${error}`, "Config");
          return false;
        }),
        expiresAt: now + CACHE_TTL_MS,
      };
    }
    return cached.enabled;
  },

  async save(enabled: boolean): Promise<void> {
    await systemConfigDb.set(CONFIG_KEY, String(enabled), "是否复用上游 Responses WebSocket 连接");
    cached = { enabled: Promise.resolve(enabled), expiresAt: Date.now() + CACHE_TTL_MS };
  },
};
