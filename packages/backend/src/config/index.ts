import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { z } from "zod";
import { memoryLogger } from "../services/logger.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const envCandidates = [
  resolve(process.cwd(), ".env"),
  resolve(currentDir, "../../../.env"),
  resolve(currentDir, "../.env"),
  resolve(currentDir, "../../../../.env"),
  resolve(currentDir, "../../.env"),
];

for (const envPath of envCandidates) {
  if (existsSync(envPath)) {
    config({ path: envPath });
    break;
  }
}

const envSchema = z.object({
  PORT: z.string().default("3000"),
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  LOG_LEVEL: z.string().default("info"),
  JWT_SECRET: z.string().min(32),
  // 运维监控的精确 30d 滚动窗口要求明细留存覆盖窗口边界，31 天留出清理与时区余量
  API_REQUEST_LOG_RETENTION_DAYS: z.string().default("31"),
  PUBLIC_URL: z.string().optional(),
  MYSQL_HOST: z.string().default("localhost"),
  MYSQL_PORT: z.string().default("3306"),
  MYSQL_USER: z.string().default("root"),
  MYSQL_PASSWORD: z.string(),
  MYSQL_DATABASE: z.string().default("llm_gateway"),
  MYSQL_CONNECTION_LIMIT: z.string().default("30"),
  REDIS_URL: z.preprocess(
    (value) => typeof value === "string" ? value.trim() || undefined : value,
    z.string().refine((value) => {
      const url = URL.parse(value);
      return /^rediss?:\/\//.test(value) && !!url?.hostname && !url.search && !url.hash &&
        /^(?:\/\d*)?$/.test(url.pathname);
    }, "Expected redis:// or rediss:// with an optional database number").optional(),
  ),
  GEO_IP_ENABLED: z.string().optional(),
  // 逗号分隔的 CIDR 或裸 IP，解析规则见 services/login-lockout.ts。
  LOGIN_LOCKOUT_TRUSTED_PROXIES: z.string().default(""),
  LOGIN_LOCKOUT_EXEMPT_NETWORKS: z.string().default(""),
  PRIMEVUE_LICENSE: z.string().optional(),
});

const env = envSchema.parse(process.env);

const port = parseInt(env.PORT, 10);
const defaultPublicUrl = env.PUBLIC_URL || `http://localhost:${port}`;

function parsePositiveInt(value: string, defaultValue: number): number {
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
}

function parseIpCidrList(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

const connectionLimit = parsePositiveInt(env.MYSQL_CONNECTION_LIMIT, 30);

export const appConfig = {
  port,
  nodeEnv: env.NODE_ENV,
  logLevel: env.LOG_LEVEL,
  jwtSecret: env.JWT_SECRET,
  apiRequestLogRetentionDays: parseInt(env.API_REQUEST_LOG_RETENTION_DAYS, 10),
  publicUrl: defaultPublicUrl,
  defaultPublicUrl,
  geoIpEnabled: env.GEO_IP_ENABLED !== "false",
  loginLockout: {
    trustedProxies: parseIpCidrList(env.LOGIN_LOCKOUT_TRUSTED_PROXIES),
    exemptNetworks: parseIpCidrList(env.LOGIN_LOCKOUT_EXEMPT_NETWORKS),
  },
  primeVueLicense: env.PRIMEVUE_LICENSE?.trim() || undefined,
  redisUrl: env.REDIS_URL,
  mysql: {
    host: env.MYSQL_HOST,
    port: parseInt(env.MYSQL_PORT, 10),
    user: env.MYSQL_USER,
    password: env.MYSQL_PASSWORD,
    database: env.MYSQL_DATABASE,
    connectionLimit,
  },
};

export function validatePublicUrl(url: string): {
  valid: boolean;
  error?: string;
} {
  if (!url || !url.trim()) {
    return { valid: false, error: "LLM Gateway URL 不能为空" };
  }

  try {
    new URL(url);
    return { valid: true };
  } catch (error: unknown) {
    memoryLogger.error(
      `URL 验证失败: ${error instanceof Error ? error.message : String(error)}`,
      "config",
      { url },
    );
    return {
      valid: false,
      error:
        "LLM Gateway URL 格式无效，请输入有效的 URL（例如: http://example.com:3000）",
    };
  }
}

export function setPublicUrl(url: string): void {
  appConfig.publicUrl = url;
}
