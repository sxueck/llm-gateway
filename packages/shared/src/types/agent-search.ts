import { z } from "zod";

/** Phase 1 平台预置的 worker 工具；插件 allow 必须是其子集。 */
export const WORKER_TOOL_IDS = [
  "grep_search",
  "read_file",
  "list_directory",
  "glob_files",
] as const;
export type WorkerToolId = (typeof WORKER_TOOL_IDS)[number];

export const pluginToolPolicySchema = z.object({
  allow: z.array(z.string().min(1)).min(1),
  deny: z.array(z.string().min(1)).default([]),
  max_parallel_calls: z.number().int().min(1).max(16).default(6),
});

export const pluginWorkspacePolicySchema = z.object({
  mode: z.literal("read_only"),
  allowed_roots: z.array(z.string().startsWith("/")).min(1),
  exclude_globs: z.array(z.string().min(1)).default([]),
});

export const pluginExecutionPolicySchema = z.object({
  max_turns: z.number().int().min(1).max(20),
  // CI 审计类插件按 reasoning 模型的输出速度放宽墙钟上限；调度器另加 60 秒 margin 后才强制结束。
  timeout_seconds: z.number().int().min(10).max(3600),
  max_files_read: z.number().int().min(1).max(200),
  max_total_read_lines: z.number().int().min(100).max(100_000),
  max_result_tokens: z.number().int().min(256).max(32_000),
});

/**
 * `deployment`：manifest 不声明 profile/allowed_profiles，profile 列表由部署方通过
 * 网关的持久化插件配置提供（首项为默认，列表即 override 白名单）。
 * 省略时保持旧契约：必须声明 profile，digest 不变。
 */
export const modelProfileListSchema = z
  .array(z.string().min(1).max(128))
  .min(1)
  .refine((profiles) => new Set(profiles).size === profiles.length, {
    message: "must not contain duplicate profile names",
  });

export const pluginModelPolicySchema = z
  .object({
    /** 省略（即 "manifest"）为旧契约；"deployment" 时不得声明 profile/allowed_profiles。 */
    profile_source: z.literal("deployment").optional(),
    profile: z.string().min(1).optional(),
    allow_client_override: z.boolean().default(false),
    /** 静态白名单须包含默认 profile；部署模式的名单由后端环境变量提供。 */
    allowed_profiles: modelProfileListSchema.optional(),
  })
  .superRefine((policy, ctx) => {
    if (policy.profile_source === "deployment") {
      if (policy.profile !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["profile"],
          message: "must not be set when profile_source is deployment",
        });
      }
      if (policy.allowed_profiles !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["allowed_profiles"],
          message: "must not be set when profile_source is deployment",
        });
      }
      return;
    }
    if (policy.profile === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["profile"],
        message: "Required unless profile_source is deployment",
      });
      return;
    }
    if (policy.allowed_profiles && !policy.allowed_profiles.includes(policy.profile)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["allowed_profiles"],
        message: "must contain the default profile",
      });
    }
  });

export type PluginModelPolicy = z.infer<typeof pluginModelPolicySchema>;

export const updateWorkerPluginModelPolicyRequestSchema = z.strictObject({
  model_profiles: modelProfileListSchema.refine((profiles) => profiles.length <= 100, {
    message: "must contain at most 100 model names",
  }),
});

/**
 * 插件声明的可调 run 参数（qoder 的 search breadth / plan perspective 模式）：
 * 客户端在创建 run 时只能从枚举值中选取，worker 以 <run_params> 注入首条用户消息。
 */
export const pluginRunParamSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
  values: z.array(z.string().min(1).max(64)).min(1).max(8),
  optional: z.boolean().default(false),
  description: z.string().max(200).optional(),
});
export type PluginRunParam = z.infer<typeof pluginRunParamSchema>;

export const workerPluginManifestSchema = z.object({
  schema_version: z.literal("1"),
  id: z
    .string()
    .regex(
      /^com\.llm-gateway\.[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "plugin id must be a reverse-domain name under com.llm-gateway",
    ),
  name: z.string().min(1).max(100),
  version: z.string().regex(/^\d+\.\d+\.\d+$/, "version must be semver x.y.z"),
  description: z.string().max(500).optional(),
  runtime: z.object({
    kind: z.literal("pi-worker"),
    min_pi_version: z.string().optional(),
  }),
  role: z.object({
    system_prompt: z.string(),
    input_schema: z.string(),
    output_schema: z.string(),
    params: z.array(pluginRunParamSchema).max(4).optional(),
  }),
  tool_policy: pluginToolPolicySchema,
  workspace_policy: pluginWorkspacePolicySchema,
  execution_policy: pluginExecutionPolicySchema,
  model_policy: pluginModelPolicySchema,
});

export type WorkerPluginManifest = z.infer<typeof workerPluginManifestSchema>;

export const WORKER_PLUGIN_STATUSES = [
  "draft",
  "published",
  "deprecated",
  "revoked",
] as const;
export type WorkerPluginStatus = (typeof WORKER_PLUGIN_STATUSES)[number];

/** 发布请求：manifest + bundle 文件内容；深度校验（引用/工具/根路径/schema 必填项）在 validatePluginBundle。 */
export const publishWorkerPluginRequestSchema = z.object({
  manifest: workerPluginManifestSchema,
  files: z.record(z.string(), z.string().min(1)),
  changelog: z.string().max(4000).optional(),
});

export type PublishWorkerPluginRequest = z.infer<
  typeof publishWorkerPluginRequestSchema
>;

export const updatePluginEnrollmentRequestSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  enabled: z.boolean(),
  is_default: z.boolean(),
});

export type UpdatePluginEnrollmentRequest = z.infer<
  typeof updatePluginEnrollmentRequestSchema
>;

// Bundle 内允许被 role.* 引用的文件名（Phase 1 固定集合）
export const PLUGIN_BUNDLE_FILES = [
  "prompt.md",
  "input.schema.json",
  "output.schema.json",
] as const;

/**
 * bundle 文件引用必须是相对的、不含路径穿越的已知文件名。
 */
export function isSafeBundleFileRef(ref: string): boolean {
  if (!ref.startsWith("./")) return false;
  const name = ref.slice(2);
  if (name.includes("/") || name.includes("\\") || name.includes(".."))
    return false;
  return (PLUGIN_BUNDLE_FILES as readonly string[]).includes(name);
}

/** 平台强制排除规则：即使客户端 manifest 包含这些路径，服务端也拒绝接收。 */
export const SNAPSHOT_FORBIDDEN_PATH_GLOBS: readonly string[] = [
  ".env",
  ".env.*",
  ".git/**",
  "node_modules/**",
  "dist/**",
  "build/**",
  "coverage/**",
  "*.pem",
  "*.key",
  "*.p12",
  "*.crt",
  "id_rsa",
  "id_rsa.*",
  "credentials*",
  "auth.json",
];

export const SNAPSHOT_MAX_FILES = 20_000;
export const SNAPSHOT_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
export const SNAPSHOT_MAX_FILE_BYTES = 10 * 1024 * 1024;

export const snapshotFileEntrySchema = z.object({
  path: z.string().min(1).max(1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().min(1).max(SNAPSHOT_MAX_FILE_BYTES),
  language: z.string().max(50).optional(),
});

export const snapshotExcludedEntrySchema = z.object({
  path: z.string().min(1).max(1024),
  reason: z.string().min(1).max(200),
});

export const snapshotManifestSchema = z.object({
  format_version: z.literal(1),
  files: z.array(snapshotFileEntrySchema).min(1).max(SNAPSHOT_MAX_FILES),
  excluded: z.array(snapshotExcludedEntrySchema).default([]),
});

export type SnapshotFileEntry = z.infer<typeof snapshotFileEntrySchema>;
export type SnapshotManifest = z.infer<typeof snapshotManifestSchema>;

export const createSnapshotRequestSchema = z.object({
  source: z.literal("pi_local_worktree"),
  repository: z.object({
    display_name: z.string().min(1).max(200),
    git_remote: z.string().url().max(2000).optional(),
    head_commit: z
      .string()
      .regex(/^[0-9a-f]{6,40}$/)
      .optional(),
  }),
  manifest: snapshotManifestSchema,
  /**
   * 增量上传：同属主的既有快照 id。其对象按 sha256 寻址，未变化文件在 create
   * 时直接复用到新快照，客户端只需上传响应 `reused_paths` 之外的条目。
   */
  base_snapshot_id: z.string().min(1).max(128).optional(),
});

export type CreateSnapshotRequest = z.infer<typeof createSnapshotRequestSchema>;

export const SNAPSHOT_STATUSES = ["uploading", "ready", "deleted"] as const;
export type SnapshotStatus = (typeof SNAPSHOT_STATUSES)[number];

/**
 * 快照内相对路径安全校验：POSIX 相对路径、无 `..`、无绝对路径、无反斜杠、非空段。
 */
export function isSafeSnapshotPath(path: string): boolean {
  if (!path || path.length > 1024) return false;
  if (path.includes("\\") || path.includes("\0")) return false;
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) return false;
  const segments = path.split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

/** 将 `**`/`*`/`?` glob 转为完整匹配的 RegExp。 */
export function globToRegExp(glob: string): RegExp {
  let out = "^";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        // `/**/` 匹配零个或多个目录段；`**` 匹配任意
        if (glob[i + 2] === "/") {
          out += "(?:[^/]+/)*";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") {
      out += "[^/]";
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(out + "$");
}

// 排除规则固定且逐文件调用，预编译避免每条上传路径重复构造正则。
const FORBIDDEN_GLOB_REGEXPS: readonly RegExp[] = SNAPSHOT_FORBIDDEN_PATH_GLOBS.map(
  (glob) => globToRegExp(glob),
);

/** 判断快照路径是否命中平台强制排除规则（对任意深度的段后缀与 basename 都匹配）。 */
export function isForbiddenSnapshotPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  const segments = normalized.split("/");
  // 匹配任意深度的后缀，使 `node_modules/**` 也能排除嵌套依赖目录。
  const suffixes: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    suffixes.push(segments.slice(i).join("/"));
  }
  return FORBIDDEN_GLOB_REGEXPS.some((re) => suffixes.some((s) => re.test(s)));
}

export const SEARCH_RUN_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
  "timed_out",
  "budget_exceeded",
  "expired",
] as const;
export type SearchRunStatus = (typeof SEARCH_RUN_STATUSES)[number];

export const TERMINAL_RUN_STATUSES: readonly SearchRunStatus[] = [
  "completed",
  "failed",
  "cancelled",
  "timed_out",
  "budget_exceeded",
  "expired",
];

export const createSearchRunRequestSchema = z.object({
  plugin: z.object({
    id: z.string().min(1),
    // "latest" resolves server-side to the newest runnable version; run records always store the resolved concrete version.
    version: z.union([z.string().regex(/^\d+\.\d+\.\d+$/), z.literal("latest")]),
  }),
  source: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("snapshot"),
      snapshot_id: z.string().min(1),
    }),
  ]),
  query: z.string().min(1).max(8000),
  options: z
    .object({
      model_profile: z.string().min(1).max(128).optional(),
      // 仅允许插件 role.params 声明过的键与枚举值；服务端在 validateRunInputs 中逐项校验
      params: z
        .record(
          z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
          z.string().min(1).max(64),
        )
        .refine((v) => Object.keys(v).length <= 4, {
          message: "options.params supports at most 4 keys",
        })
        .default({}),
    })
    .default({}),
});

export type CreateSearchRunRequest = z.infer<
  typeof createSearchRunRequestSchema
>;

export const SEARCH_RUN_EVENT_TYPES = [
  "run.queued",
  "run.started",
  "source.resolved",
  "worker.started",
  "tool.started",
  "tool.completed",
  "model.completed",
  "run.completed",
  "run.failed",
  "run.cancelled",
] as const;
export type SearchRunEventType = (typeof SEARCH_RUN_EVENT_TYPES)[number];

export const TERMINAL_RUN_EVENT_TYPES = [
  "run.completed",
  "run.failed",
  "run.cancelled",
] as const;

export interface SearchRunEvent {
  run_id: string;
  seq: number;
  type: SearchRunEventType;
  payload: Record<string, unknown>;
  created_at: number;
}

export const structuredResultFileSchema = z
  .object({
    path: z.string().min(1).max(1024),
    // 行号是 code-search 型证据的强约束；plan 型角色允许只给 path+reason（qoder
    // Plan agent 的 Critical Files 即此形态），两值只要出现就必须成对且有序
    start_line: z.number().int().min(1).optional(),
    end_line: z.number().int().min(1).optional(),
    reason: z.string().min(1).max(2000),
    evidence: z.string().max(4000).optional(),
  })
  .refine(
    (v) =>
      (v.start_line === undefined && v.end_line === undefined) ||
      (v.start_line !== undefined && v.end_line !== undefined),
    { message: "start_line and end_line must be provided together", path: ["start_line"] },
  )
  .refine((v) => v.end_line === undefined || v.start_line === undefined || v.end_line >= v.start_line, {
    message: "end_line must be >= start_line",
    path: ["end_line"],
  });

export const structuredResultUsageSchema = z.object({
  plugin: z.string(),
  model_profile: z.string(),
  turns: z.number().int().min(0),
  tool_calls: z.number().int().min(0),
  input_tokens: z.number().int().min(0),
  output_tokens: z.number().int().min(0),
  cost: z.number().min(0),
});

export const structuredResultSchema = z.object({
  run_id: z.string(),
  status: z.literal("completed"),
  repository: z.object({
    source_type: z.enum(["snapshot", "public_git"]),
    snapshot_id: z.string().nullable().optional(),
    commit: z.string().nullable().optional(),
  }),
  summary: z.string().min(1).max(4000),
  files: z.array(structuredResultFileSchema).max(50),
  uncertainties: z.array(z.string().max(1000)).max(20).default([]),
  next_questions: z.array(z.string().max(1000)).max(20).default([]),
  usage: structuredResultUsageSchema,
})
  // 基线契约（status/summary/files/usage）之外的插件专有字段（如 plan-mode 的
  // steps/risks/verification）原样保留；插件自身 output schema 在发布时已约束其形状
  .passthrough();

export type StructuredResultFile = z.infer<typeof structuredResultFileSchema>;
export type StructuredSearchResult = z.infer<typeof structuredResultSchema>;

export const internalCompletionRequestSchema = z.object({
  run_id: z.string().min(1),
  model_profile: z.string().min(1),
  turn: z.number().int().min(1),
  messages: z.array(
    z.object({
      role: z.enum(["system", "user", "assistant", "tool"]),
      content: z.string().nullable(),
      tool_calls: z
        .array(
          z.object({
            id: z.string(),
            type: z.literal("function"),
            function: z.object({
              name: z.string(),
              arguments: z.string(),
            }),
          }),
        )
        .optional(),
      tool_call_id: z.string().optional(),
    }),
  ),
  tools: z.array(z.record(z.string(), z.unknown())).optional(),
  max_tokens: z.number().int().min(1).max(32_000).optional(),
});

export type InternalCompletionRequest = z.infer<
  typeof internalCompletionRequestSchema
>;
