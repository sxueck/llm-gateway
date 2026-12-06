import type { WorkerPluginManifest } from "@llm-gateway/shared";
import {
  computeBundleDigest,
  validatePluginBundle,
  type PluginBundle,
  type ResolvedPlugin,
} from "./registry.js";
import {
  CODE_SEARCH_INPUT_SCHEMA,
  CODE_SEARCH_MANIFEST,
  CODE_SEARCH_OUTPUT_SCHEMA,
  CODE_SEARCH_PROMPT_MD,
} from "./code-search.js";
import {
  PLAN_MODE_INPUT_SCHEMA,
  PLAN_MODE_MANIFEST,
  PLAN_MODE_OUTPUT_SCHEMA,
  PLAN_MODE_PROMPT_MD,
} from "./plan-mode.js";
import {
  IMPACT_TRACE_INPUT_SCHEMA,
  IMPACT_TRACE_MANIFEST,
  IMPACT_TRACE_OUTPUT_SCHEMA,
  IMPACT_TRACE_PROMPT_MD,
} from "./impact-trace.js";
import {
  TEST_LOCATOR_INPUT_SCHEMA,
  TEST_LOCATOR_MANIFEST,
  TEST_LOCATOR_OUTPUT_SCHEMA,
  TEST_LOCATOR_PROMPT_MD,
} from "./test-locator.js";
import {
  REVIEW_INPUT_SCHEMA,
  REVIEW_MANIFEST,
  REVIEW_OUTPUT_SCHEMA,
  REVIEW_PROMPT_MD,
} from "./review.js";
import {
  agentSearchRunDb,
  systemConfigDb,
  userPluginEnrollmentDb,
  workerPluginDb,
} from "../../db/index.js";
import type { WorkerPluginRow } from "../../db/types.js";
import { memoryLogger } from "../../services/logger.js";

export type { PluginBundle, ResolvedPlugin };

export class PluginStoreError extends Error {
  constructor(
    public readonly code:
      | "duplicate_plugin_version"
      | "plugin_version_conflict"
      | "invalid_plugin_bundle"
      | "plugin_revoked"
      | "plugin_in_use",
    message: string,
  ) {
    super(message);
  }
}

export interface PluginVersionInfo {
  id: string;
  version: string;
  digest: string;
  name: string;
  description: string | null;
  status: WorkerPluginRow["status"];
  changelog: string | null;
  published_at: number | null;
  deprecated_at: number | null;
  revoked_at: number | null;
  created_at: number;
  manifest: WorkerPluginManifest;
}

function rowToBundle(row: WorkerPluginRow): PluginBundle {
  try {
    return {
      manifest: JSON.parse(row.manifest_json) as WorkerPluginManifest,
      files: JSON.parse(row.bundle_files_json) as Record<string, string>,
    };
  } catch {
    throw new Error(
      `stored plugin ${row.id}@${row.version} data is corrupt (unparsable manifest/bundle)`,
    );
  }
}

function rowToInfo(row: WorkerPluginRow): PluginVersionInfo {
  let manifest: WorkerPluginManifest;
  try {
    manifest = JSON.parse(row.manifest_json) as WorkerPluginManifest;
  } catch {
    throw new Error(
      `stored plugin ${row.id}@${row.version} data is corrupt (unparsable manifest)`,
    );
  }
  return {
    id: row.id,
    version: row.version,
    digest: row.digest,
    name: row.name,
    description: row.description,
    status: row.status,
    changelog: row.changelog,
    published_at: row.published_at,
    deprecated_at: row.deprecated_at,
    revoked_at: row.revoked_at,
    created_at: row.created_at,
    manifest,
  };
}

function bundle(
  manifest: WorkerPluginManifest,
  promptMd: string,
  inputSchema: unknown,
  outputSchema: unknown,
): PluginBundle {
  return {
    manifest,
    files: {
      "prompt.md": promptMd,
      "input.schema.json": JSON.stringify(inputSchema, null, 2),
      "output.schema.json": JSON.stringify(outputSchema, null, 2),
    },
  };
}

/** 官方内置 fixture：启动时幂等 seed 到 worker_plugins 表。 */
export const BUILTIN_PLUGIN_BUNDLES: PluginBundle[] = [
  bundle(
    CODE_SEARCH_MANIFEST,
    CODE_SEARCH_PROMPT_MD,
    CODE_SEARCH_INPUT_SCHEMA,
    CODE_SEARCH_OUTPUT_SCHEMA,
  ),
  bundle(
    PLAN_MODE_MANIFEST,
    PLAN_MODE_PROMPT_MD,
    PLAN_MODE_INPUT_SCHEMA,
    PLAN_MODE_OUTPUT_SCHEMA,
  ),
  bundle(
    IMPACT_TRACE_MANIFEST,
    IMPACT_TRACE_PROMPT_MD,
    IMPACT_TRACE_INPUT_SCHEMA,
    IMPACT_TRACE_OUTPUT_SCHEMA,
  ),
  bundle(
    TEST_LOCATOR_MANIFEST,
    TEST_LOCATOR_PROMPT_MD,
    TEST_LOCATOR_INPUT_SCHEMA,
    TEST_LOCATOR_OUTPUT_SCHEMA,
  ),
  bundle(REVIEW_MANIFEST, REVIEW_PROMPT_MD, REVIEW_INPUT_SCHEMA, REVIEW_OUTPUT_SCHEMA),
];

// 记录已 seed 过的内置版本，使删除后的版本重启不被重新创建
const BUILTIN_SEED_MARKER = "plugin_center.builtin_seeded_versions";

async function readSeededVersions(): Promise<Set<string>> {
  const config = await systemConfigDb.get(BUILTIN_SEED_MARKER);
  if (!config?.value) return new Set();
  try {
    const parsed = JSON.parse(config.value);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

export async function seedBuiltinPlugins(): Promise<void> {
  const seeded = await readSeededVersions();
  let changed = false;
  for (const b of BUILTIN_PLUGIN_BUNDLES) {
    const errors = validatePluginBundle(b);
    if (errors.length > 0) {
      throw new Error(
        `built-in plugin ${b.manifest.id}@${b.manifest.version} failed validation: ${errors.join("; ")}`,
      );
    }
    const marker = `${b.manifest.id}@${b.manifest.version}`;
    if (seeded.has(marker)) continue;
    const digest = computeBundleDigest(b);
    const existing = await workerPluginDb.getByIdVersion(
      b.manifest.id,
      b.manifest.version,
    );
    if (!existing) {
      const now = Date.now();
      await workerPluginDb.create({
        id: b.manifest.id,
        version: b.manifest.version,
        digest,
        name: b.manifest.name,
        description: b.manifest.description ?? null,
        manifest_json: JSON.stringify(b.manifest),
        bundle_files_json: JSON.stringify(b.files),
        changelog: "内置官方插件（首次 seed）",
        status: "published",
        published_at: now,
        created_at: now,
      });
      memoryLogger.info(`seeded built-in plugin ${marker}`, "PluginCenter");
    } else if (existing.digest !== digest) {
      // 版本不可变：同 id+version 不同 digest 时拒绝覆盖并告警，不允许静默改写历史
      memoryLogger.error(
        `built-in plugin ${marker} digest mismatch with stored version; keeping stored version`,
        "PluginCenter",
      );
    }
    seeded.add(marker);
    changed = true;
  }
  if (changed) {
    await systemConfigDb.set(
      BUILTIN_SEED_MARKER,
      JSON.stringify([...seeded]),
      "Worker 插件中心已 seed 的内置插件版本",
    );
  }
}

export async function listPluginVersions(): Promise<PluginVersionInfo[]> {
  const rows = await workerPluginDb.listAll();
  return rows.map(rowToInfo);
}

export async function getPluginVersion(id: string, version: string): Promise<PluginVersionInfo | undefined> {
  const row = await workerPluginDb.getByIdVersion(id, version);
  return row && rowToInfo(row);
}

/**
 * 解析可被 run 使用的插件版本：draft 视为不存在；revoked 默认拒绝（新 run），
 * 已入队/运行中的 run 可传 allowRevoked 以允许完成。
 * 每次解析都重新执行发布级校验并复验 digest（运行端防篡改）。
 */
export async function resolvePlugin(
  id: string,
  version: string,
  options: { allowRevoked?: boolean } = {},
): Promise<ResolvedPlugin | undefined> {
  if (version === "latest") {
    // Request-time reference only: run records persist the concrete version resolved here.
    const latest = await workerPluginDb.getLatestRunnableByPluginId(id);
    if (!latest) return undefined;
    version = latest.version;
  }
  const row = await workerPluginDb.getByIdVersion(id, version);
  if (!row || row.status === "draft") return undefined;
  if (row.status === "revoked" && !options.allowRevoked) {
    throw new PluginStoreError(
      "plugin_revoked",
      `plugin ${id}@${version} has been revoked and cannot start new runs`,
    );
  }
  const bundle = rowToBundle(row);
  const errors = validatePluginBundle(bundle);
  if (errors.length > 0) {
    throw new Error(
      `plugin ${id}@${version} failed runtime re-validation: ${errors.join("; ")}`,
    );
  }
  const digest = computeBundleDigest(bundle);
  if (digest !== row.digest) {
    throw new Error(
      `plugin ${id}@${version} stored bundle does not match its digest; refusing to load`,
    );
  }
  return { ...bundle, digest };
}

export async function publishPlugin(input: {
  manifest: WorkerPluginManifest;
  files: Record<string, string>;
  changelog?: string;
}): Promise<PluginVersionInfo> {
  const { manifest, files } = input;
  const bundle: PluginBundle = { manifest, files };
  const errors = validatePluginBundle(bundle);
  if (errors.length > 0) {
    throw new PluginStoreError("invalid_plugin_bundle", errors.join("; "));
  }
  const digest = computeBundleDigest(bundle);
  const existing = await workerPluginDb.getByIdVersion(
    manifest.id,
    manifest.version,
  );
  if (existing) {
    throw new PluginStoreError(
      existing.digest === digest
        ? "duplicate_plugin_version"
        : "plugin_version_conflict",
      existing.digest === digest
        ? `plugin ${manifest.id}@${manifest.version} is already published with the same digest; versions are immutable`
        : `plugin ${manifest.id}@${manifest.version} already exists with a different digest; publish a new version instead`,
    );
  }
  const now = Date.now();
  const row = await workerPluginDb.create({
    id: manifest.id,
    version: manifest.version,
    digest,
    name: manifest.name,
    description: manifest.description ?? null,
    manifest_json: JSON.stringify(manifest),
    bundle_files_json: JSON.stringify(files),
    changelog: input.changelog ?? null,
    status: "published",
    published_at: now,
    created_at: now,
  });
  memoryLogger.info(
    `published plugin ${manifest.id}@${manifest.version} (${digest.slice(0, 19)}…)`,
    "PluginCenter",
  );
  return rowToInfo(row);
}

export async function setPluginStatus(
  id: string,
  version: string,
  status: "published" | "deprecated" | "revoked",
): Promise<PluginVersionInfo | undefined> {
  const row = await workerPluginDb.getByIdVersion(id, version);
  if (!row) return undefined;
  if (row.status === "revoked") {
    // revoked 是终态，重复操作幂等返回
    return rowToInfo(row);
  }
  const updated = await workerPluginDb.setStatus(id, version, status);
  memoryLogger.warn(
    `plugin ${id}@${version} status -> ${status}`,
    "PluginCenter",
  );
  return updated ? rowToInfo(updated) : undefined;
}

/**
 * 删除插件版本。被未完成的 run 或任何用户订阅引用时拒绝，避免运行失败或订阅指向空版本。
 */
export async function deletePluginVersion(
  id: string,
  version: string,
): Promise<boolean> {
  const row = await workerPluginDb.getByIdVersion(id, version);
  if (!row) return false;
  // 守卫必须与删除在同一条语句内评估：先 COUNT 再 DELETE 的窗口可被并发 run/订阅穿过
  for (let attempt = 0; attempt < 2; attempt++) {
    if (await workerPluginDb.deleteIfUnused(id, version)) {
      memoryLogger.warn(`plugin ${id}@${version} deleted`, "PluginCenter");
      return true;
    }
    const [activeRuns, enrollments] = await Promise.all([
      agentSearchRunDb.countActiveByPluginVersion(id, version),
      userPluginEnrollmentDb.countByPluginVersion(id, version),
    ]);
    if (activeRuns > 0) {
      throw new PluginStoreError(
        "plugin_in_use",
        `plugin ${id}@${version} still has ${activeRuns} queued or running run(s); finish or cancel them first`,
      );
    }
    if (enrollments > 0) {
      throw new PluginStoreError(
        "plugin_in_use",
        `plugin ${id}@${version} is still enrolled by ${enrollments} user(s); unenroll it first`,
      );
    }
    // 删除未命中但计数已清零：run 恰好在语句间隙结束，重试一次
  }
  return false;
}
