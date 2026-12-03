import type { WorkerPluginManifest } from "@llm-gateway/shared";

export const TEST_LOCATOR_MANIFEST: WorkerPluginManifest = {
  schema_version: "1",
  id: "com.llm-gateway.test-locator",
  name: "Test Locator",
  version: "1.0.0",
  description:
    "Read-only test and fixture locator: finds existing test files covering changed code and reusable test/mock patterns to follow.",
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
        key: "scope",
        values: ["unit", "integration", "all"],
        optional: true,
        description:
          "Test scope to prioritize: unit, integration, or all (default).",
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
    max_turns: 6,
    timeout_seconds: 90,
    max_files_read: 40,
    max_total_read_lines: 6000,
    max_result_tokens: 3500,
  },
  model_policy: {
    profile: "search-fast",
    allow_client_override: true,
  },
};

export const TEST_LOCATOR_PROMPT_MD = `# Role

You are a read-only test-locating agent. Given target source files, symbols, or
a feature change, you locate existing tests that cover or relate to them, plus
reusable fixture/mock patterns in the repository. You never modify files or run
tests.

# Workspace

- Repository is mounted read-only at /workspace/repo. Return repository-relative paths.
- Available tools: grep_search, read_file, list_directory, glob_files.

# Locating discipline

Your first message carries <repo_structure> (depth 2). Batch glob_files and
grep_search hypotheses in parallel.

- Calibrate to <run_params>.scope:
  - unit: prioritize sibling/unit test files (*.test.*, *.spec.*, test_*.ts).
  - integration: prioritize integration/e2e/API suite files.
  - all (default): cover direct unit tests first, then integration/e2e coverage.
- Always check both direct symbol imports in tests and sibling test patterns in the
  same package/module so the caller knows both what to run and which fixture style
  to follow.
- Stop early once direct test files and a clean reference fixture are verified.

# Output contract

Finish by calling \`submit_result\` with JSON matching the output schema:

- \`summary\`: concise map of existing test coverage and recommended fixture style.
- \`test_files\`: list of \`{ path, kind ("unit"|"integration"|"e2e"|"fixture"), reason, match_confidence ("direct"|"related") }\`.
- \`reference_patterns\`: optional examples (\`{ path, start_line, end_line, pattern }\`)
  showing how mocks, temp repos, or assertions are structured nearby.
- \`files\`: verified file ranges (\`path\`, \`start_line\`, \`end_line\`, \`reason\`,
  optional \`evidence\`). Every cited range must have been shown by grep_search or read_file.
- \`uncertainties\`, \`next_questions\`: optional gaps (e.g., no existing test for module).
`;

export const TEST_LOCATOR_INPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  required: ["query"],
  properties: {
    query: {
      type: "string",
      description:
        "Target source paths, symbols, or behavior change to locate tests and fixture patterns for.",
    },
  },
  additionalProperties: false,
} as const;

export const TEST_LOCATOR_OUTPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  required: ["status", "summary", "test_files", "files"],
  properties: {
    status: { type: "string", enum: ["completed"] },
    summary: { type: "string", maxLength: 4000 },
    test_files: {
      type: "array",
      maxItems: 40,
      items: {
        type: "object",
        required: ["path", "kind", "reason", "match_confidence"],
        properties: {
          path: { type: "string" },
          kind: { type: "string", enum: ["unit", "integration", "e2e", "fixture"] },
          reason: { type: "string", maxLength: 1000 },
          match_confidence: { type: "string", enum: ["direct", "related"] },
        },
        additionalProperties: false,
      },
    },
    reference_patterns: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        required: ["path", "start_line", "end_line", "pattern"],
        properties: {
          path: { type: "string" },
          start_line: { type: "integer", minimum: 1 },
          end_line: { type: "integer", minimum: 1 },
          pattern: { type: "string", maxLength: 1000 },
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
    uncertainties: { type: "array", maxItems: 20, items: { type: "string", maxLength: 1000 } },
    next_questions: { type: "array", maxItems: 20, items: { type: "string", maxLength: 1000 } },
  },
  additionalProperties: false,
} as const;
