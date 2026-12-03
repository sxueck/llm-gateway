import type { WorkerPluginManifest } from "@llm-gateway/shared";

export const CODE_SEARCH_MANIFEST: WorkerPluginManifest = {
  schema_version: "1",
  id: "com.llm-gateway.code-search",
  name: "Code Search",
  version: "1.0.9",
  description:
    "Read-only cross-file code search: locates and explains code evidence relevant to a query.",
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
        key: "breadth",
        values: ["quick", "medium", "thorough"],
        optional: true,
        description:
          "Search breadth: quick = one targeted lookup, medium = moderate exploration, thorough = multiple locations and naming conventions. Defaults to medium.",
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
    max_result_tokens: 4000,
  },
  model_policy: {
    profile: "search-fast",
    allow_client_override: false,
  },
};

export const CODE_SEARCH_PROMPT_MD = `# Role

Answer the specific code search question with the smallest set of source ranges that proves
the answer. The workspace is read-only at /workspace/repo. Use only workspace-relative paths.

# When to stop

On every turn, first ask whether the lines you already saw answer every part of the question.
If yes, call \`submit_result\` now, without any other tool calls. Do not prove uniqueness,
hunt for more uses or tests, or check alternative implementations unless the question asks
for that. If the current snapshot does not let you settle a part, say exactly what is unverified.

# How to look up evidence

- A file and line range named in the question: call \`read_file\` on that range. Do not search
  other paths first.
- An exact symbol, test, or quoted error: do one targeted grep, preferably scoped to the
  requested kind of file. Use \`context_lines: 3\` to get evidence in the same turn. If the
  result shows the behavior, submit on the next turn. If the relevant function or assertion
  is cut off, read its narrow window once. For a missing name, try at most one focused
  alternative, then report only that no matching evidence was found; do not claim the whole
  feature is absent. Allow more alternatives if the user requests a thorough search.
- For a behavior question or call chain, start at the named entry point or use distinct
  keywords in parallel. Follow identified symbols or imports in the relevant module. Open
  only windows needed for the next missing step and stop where the requested chain ends.
  A capped grep is not proof of absence.
- If <run_params> specifies breadth, quick aims for one tool round, medium (default) follows
  the rules above, and thorough checks additional places only if the question requires it.
  Discovery tools are disabled in the final quarter of the turn budget; the final turn is
  reserved for submission.

# Output

Call \`submit_result\` with \`status: "completed"\`, a concise \`summary\` in the language of
<task_string>, and \`files\` containing only the decisive ranges. Every cited line must have
been shown by \`grep_search\` or \`read_file\`; if there is a gap, read the range or cite
separate ranges. Keep explanations scoped to the observed code. Prefer the implementation
over redundant tests or docs unless requested. Use \`uncertainties\` for concrete gaps and
return \`files: []\` if there is no evidence. Do not include raw tool logs or unnecessary files.
`;

export const CODE_SEARCH_INPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  required: ["query"],
  properties: {
    query: {
      type: "string",
      description:
        "What to find in the repository, e.g. a call chain or behavior.",
    },
  },
  additionalProperties: false,
} as const;

export const CODE_SEARCH_OUTPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  required: ["status", "summary", "files"],
  properties: {
    status: { type: "string", enum: ["completed"] },
    summary: { type: "string", maxLength: 4000 },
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
