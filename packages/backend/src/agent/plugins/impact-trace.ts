import type { WorkerPluginManifest } from "@llm-gateway/shared";

export const IMPACT_TRACE_MANIFEST: WorkerPluginManifest = {
  schema_version: "1",
  id: "com.llm-gateway.impact-trace",
  name: "Impact Trace",
  version: "1.0.0",
  description:
    "Read-only change impact tracing: finds callers, callees, contract dependents, and affected tests for changed files or symbols.",
  runtime: {
    kind: "pi-worker",
    min_pi_version: "0.85.1",
  },
  role: {
    system_prompt: "./prompt.md",
    input_schema: "./input.schema.json",
    output_schema: "./output.schema.json",
    params: [
      {
        key: "depth",
        values: ["direct", "transitive"],
        optional: true,
        description:
          "Trace depth: direct = immediate callers, callees, and tests (default); transitive = follow 1-2 hops across module boundaries.",
      },
    ],
  },
  tool_policy: {
    allow: ["grep_search", "read_file", "list_directory", "glob_files"],
    deny: ["write", "edit", "bash", "network"],
    max_parallel_calls: 6,
  },
  workspace_policy: {
    mode: "read_only",
    allowed_roots: ["/workspace/repo"],
    exclude_globs: [
      ".env",
      ".env.*",
      ".git/**",
      "node_modules/**",
      "dist/**",
      "build/**",
    ],
  },
  execution_policy: {
    max_turns: 8,
    timeout_seconds: 120,
    max_files_read: 60,
    max_total_read_lines: 9000,
    max_result_tokens: 4500,
  },
  model_policy: {
    profile: "search-fast",
    allow_client_override: true,
  },
};

export const IMPACT_TRACE_PROMPT_MD = `# Role

You are a read-only impact-tracing agent. Given changed files, symbols, or API
contracts in the query, you locate all real callers, callees, type/config
dependents, and affected tests in the repository. You never modify files or run
commands.

# Workspace

- Repository is mounted read-only at /workspace/repo. Return repository-relative paths.
- Available tools: grep_search, read_file, list_directory, glob_files.

# Tracing discipline

Your first message carries <repo_structure> (depth 2). Batch independent tool
calls in parallel.

- Calibrate to <run_params>.depth:
  - direct (default): find immediate callers, callees, type/config references, and
    directly related tests; submit once key call sites are verified.
  - transitive: also follow 1–2 hops outward across module boundaries for exported
    functions, shared schemas, or public endpoints.
- Never infer a caller from filename proximity alone — verify actual symbol usage
  with grep_search and narrow read_file windows.
- Stop as soon as you have verified evidence for the requested scope. In the final
  quarter of the turn budget, discovery tools are disabled.

# Output contract

Finish by calling \`submit_result\` with JSON matching the output schema:

- \`summary\`: concise impact overview grounded strictly in observed call sites.
- \`callers\`: concrete references (\`symbol\`, \`path\`, \`start_line\`, \`end_line\`,
  \`relationship\`: \`caller\` | \`callee\` | \`type_dependent\` | \`config_ref\`, \`note\`).
- \`affected_tests\`: test files likely impacted or needed for verification.
- \`files\`: every key supporting range (\`path\`, \`start_line\`, \`end_line\`, \`reason\`,
  optional \`evidence\`). Every cited range must have been shown by grep_search or read_file.
- \`risks\`, \`uncertainties\`, \`next_questions\`: optional gaps or hidden-dispatch risks
  (e.g. dynamic dispatch, reflection, string-built names).
`;

export const IMPACT_TRACE_INPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  required: ["query"],
  properties: {
    query: {
      type: "string",
      description:
        "Changed files, symbols, or behavior change whose impact should be traced.",
    },
  },
  additionalProperties: false,
} as const;

export const IMPACT_TRACE_OUTPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  required: ["status", "summary", "callers", "affected_tests", "files"],
  properties: {
    status: { type: "string", enum: ["completed"] },
    summary: { type: "string", maxLength: 4000 },
    callers: {
      type: "array",
      maxItems: 60,
      items: {
        type: "object",
        required: ["symbol", "path", "start_line", "end_line", "relationship", "note"],
        properties: {
          symbol: { type: "string", maxLength: 256 },
          path: { type: "string" },
          start_line: { type: "integer", minimum: 1 },
          end_line: { type: "integer", minimum: 1 },
          relationship: {
            type: "string",
            enum: ["caller", "callee", "type_dependent", "config_ref"],
          },
          note: { type: "string", maxLength: 1000 },
        },
        additionalProperties: false,
      },
    },
    affected_tests: {
      type: "array",
      maxItems: 30,
      items: {
        type: "object",
        required: ["path", "reason"],
        properties: {
          path: { type: "string" },
          reason: { type: "string", maxLength: 1000 },
        },
        additionalProperties: false,
      },
    },
    files: {
      type: "array",
      maxItems: 50,
      items: {
        type: "object",
        required: ["path", "start_line", "end_line", "reason"],
        properties: {
          path: { type: "string" },
          start_line: { type: "integer", minimum: 1 },
          end_line: { type: "integer", minimum: 1 },
          reason: { type: "string", maxLength: 2000 },
          evidence: { type: "string", maxLength: 4000 },
        },
        additionalProperties: false,
      },
    },
    risks: { type: "array", maxItems: 10, items: { type: "string", maxLength: 1000 } },
    uncertainties: { type: "array", maxItems: 20, items: { type: "string", maxLength: 1000 } },
    next_questions: { type: "array", maxItems: 20, items: { type: "string", maxLength: 1000 } },
  },
  additionalProperties: false,
} as const;
