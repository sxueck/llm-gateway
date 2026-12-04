import { extractJson, lightValidateResult, normalizeResult } from './json-output.js';
import { Reporter } from './reporter.js';
import { SearchEvidence } from './search-evidence.js';
import {
  Budget,
  TOOL_DEFINITIONS,
  TOOL_IMPLEMENTATIONS,
  ToolError,
  createToolContext,
  listRepoStructure,
} from './tools.js';
import type { WorkerPluginManifest } from '@llm-gateway/shared';

export interface WorkerRunConfig {
  runId: string;
  query: string;
  modelProfile: string;
  /** 插件声明、创建时枚举校验过的 run 参数；以 <run_params> 注入首条用户消息。 */
  params?: Record<string, string>;
  manifest: WorkerPluginManifest;
  promptMd: string;
  outputSchemaJson: string;
  workspaceRoot: string;
  baseUrl: string;
  serviceToken: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface WorkerRunStats {
  turns: number;
  toolCalls: number;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

const SUBMIT_TOOL_DEF = {
  type: 'function',
  function: {
    name: 'submit_result',
    description:
      'Submit the final structured search result as JSON. Call this exactly once when the search is done.',
    parameters: {
      type: 'object',
      properties: {
        result: { type: 'object', description: 'The structured result JSON' },
      },
      required: ['result'],
      additionalProperties: false,
    },
  },
} as const;

const RANKED_SEARCH_FIELDS = new Map<string, readonly string[]>([
  ['com.llm-gateway.code-search', []],
  ['com.llm-gateway.impact-trace', ['callers']],
  ['com.llm-gateway.test-locator', ['reference_patterns']],
  ['com.llm-gateway.review', ['findings']],
]);

export async function runSearchAgent(config: WorkerRunConfig): Promise<void> {
  const reporter = new Reporter(config.baseUrl, config.runId, config.serviceToken, config.fetchImpl);
  const fetchImpl = config.fetchImpl ?? fetch;
  const now = config.now ?? Date.now;
  const exec = config.manifest.execution_policy;
  const deadline = now() + exec.timeout_seconds * 1000 - 5_000;

  const budget = new Budget(exec.max_files_read, exec.max_total_read_lines);
  const toolCtx = createToolContext(
    config.workspaceRoot,
    config.manifest.workspace_policy.exclude_globs,
    budget,
    deadline,
  );
  const extraEvidenceFields = RANKED_SEARCH_FIELDS.get(config.manifest.id);
  const evidence = extraEvidenceFields ? new SearchEvidence() : undefined;
  if (evidence) {
    toolCtx.rankedSearch = { query: config.query, record: (path, line) => evidence.record(path, line) };
  }
  const validateResult = (value: unknown): string[] => {
    const errors = lightValidateResult(value);
    return errors.length || !evidence ? errors : evidence.validate(value, extraEvidenceFields);
  };

  const allowedTools = config.manifest.tool_policy.allow
    .filter((name) => name in TOOL_IMPLEMENTATIONS)
    .map((name) => TOOL_DEFINITIONS.find((t) => t.function.name === name))
    .filter((t): t is (typeof TOOL_DEFINITIONS)[number] => t !== undefined);

  // 首条用户消息携带深度 2 的 <repo_structure> 全局地图（WarpGrep 协议设计），
  // 让 turn 1 的检索直接瞄准目标，省掉对根目录的盲探索；run 参数紧随其后，
  // 任务本体放最后，保持“地图→参数→任务”的注意力顺序。
  const repoStructure = await listRepoStructure(toolCtx, 2, evidence ? 160 : 1000);
  const firstUserParts = [`<repo_structure>\n${repoStructure}\n</repo_structure>`];
  if (config.params && Object.keys(config.params).length > 0) {
    firstUserParts.push(
      `<run_params>\n${JSON.stringify(config.params)}\n</run_params>`,
    );
  }
  firstUserParts.push(`<task_string>\n${config.query}\n</task_string>`);
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `${config.promptMd}\n\n# Output schema\n\nYour submit_result.result must validate against this JSON Schema:\n\n${config.outputSchemaJson}`,
    },
    {
      role: 'user',
      content: firstUserParts.join('\n\n'),
    },
  ];

  let repairAttempted = false;
  const stats: WorkerRunStats = { turns: 0, toolCalls: 0 };

  // Convergence enforcement: discovery tools are hard-disabled in the final quarter of
  // the turn budget so late-turn wandering cannot consume the remaining budget.
  const DISCOVERY_TOOLS = new Set(['grep_search', 'glob_files', 'list_directory']);
  const convergeTurn = Math.max(2, Math.ceil(exec.max_turns * 0.75));
  let convergeNudged = false;
  const rejectDiscovery = () =>
    `error: discovery tools are disabled from turn ${convergeTurn} (turn budget: ${exec.max_turns}); converge now: read narrow windows with read_file or call submit_result`;
  type ToolCall = NonNullable<ChatMessage['tool_calls']>[number];
  const isDiscoveryCall = (call: ToolCall, currentTurn: number) =>
    currentTurn >= convergeTurn && DISCOVERY_TOOLS.has(call.function.name);

  const failRun = async (errorCode: string, errorMessage: string) => {
    await reporter.report({
      kind: 'failed',
      error_code: errorCode,
      error_message: errorMessage,
      usage: { turns: stats.turns, tool_calls: stats.toolCalls },
    });
  };

  // Rejected calls still count toward usage; serial and parallel turns must enforce
  // the same tool policy and deadline before emitting execution events.
  const executeToolCall = async (call: ToolCall, turn: number): Promise<string> => {
    stats.toolCalls++;
    if (isDiscoveryCall(call, turn)) {
      return rejectDiscovery();
    }
    const impl = TOOL_IMPLEMENTATIONS[call.function.name];
    if (!impl || !config.manifest.tool_policy.allow.includes(call.function.name)) {
      return `error: tool "${call.function.name}" is not allowed by plugin tool policy`;
    }
    if (now() > deadline) return 'error: run deadline exceeded';
    await reporter.event('tool.started', { tool: call.function.name });
    let output: string;
    try {
      output = await impl(toolCtx, safeParseParams(call.function.arguments));
    } catch (e) {
      output = e instanceof ToolError ? `error: ${e.message}` : `error: ${e instanceof Error ? e.message : String(e)}`;
    }
    await reporter.event('tool.completed', { tool: call.function.name, bytes: output.length });
    return output;
  };

  for (let turn = 1; turn <= exec.max_turns; turn++) {
    if (now() > deadline) {
      await failRun('timeout', 'worker deadline exceeded before model call');
      return;
    }
    stats.turns = turn;

    const isFinalTurn = exec.max_turns >= 2 && turn === exec.max_turns;
    if (isFinalTurn) {
      messages.push({
        role: 'user',
        content:
          'Final turn: all inspection tools are now disabled. Call submit_result now with the best evidence you have gathered and list any gaps in uncertainties.',
      });
    } else if (turn === convergeTurn && !convergeNudged) {
      convergeNudged = true;
      messages.push({
        role: 'user',
        content: `Convergence phase: ${exec.max_turns - turn + 1} turn(s) remain. Discovery tools (grep_search, glob_files, list_directory) are now disabled. Read only the candidate windows you already have and submit_result.`,
      });
    }

    const turnTools = isFinalTurn
      ? [SUBMIT_TOOL_DEF]
      : turn >= convergeTurn
        ? [...allowedTools.filter((t) => !DISCOVERY_TOOLS.has(t.function.name)), SUBMIT_TOOL_DEF]
        : [...allowedTools, SUBMIT_TOOL_DEF];

    const choice = await callModel(fetchImpl, config, messages, turnTools, turn, deadline, now);
    if (choice === null) {
      await failRun('model_call_failed', 'no completion choice returned');
      return;
    }

    const assistantMessage = choice.message as ChatMessage;
    messages.push(assistantMessage);

    const toolCalls = assistantMessage.tool_calls ?? [];
    if (toolCalls.length === 0) {
      const text = assistantMessage.content ?? '';
      let feedback = '';
      if (text.trim().length > 0) {
        const extracted = extractJson(text);
        if (extracted.ok) {
          const errors = validateResult(extracted.value);
          if (errors.length === 0) {
            await submitValidated(reporter, config, extracted.value, stats);
            return;
          }
          if (evidence) feedback = ` Fix the result first: ${errors.join('; ')}.`;
        }
      }
      messages.push({
        role: 'user',
        content: `Call the submit_result tool with the final JSON result. Do not reply with plain text.${feedback}`,
      });
      continue;
    }

    // 提交轮保持串行，避免先前工具尚未完成就提交结果。
    if (!toolCalls.some((call) => call.function.name === 'submit_result')) {
      const limit = config.manifest.tool_policy.max_parallel_calls;
      const accepted = toolCalls.slice(0, limit);
      const overflow = toolCalls.slice(limit);
      const results = await Promise.all(
        accepted.map(async (call) => ({ id: call.id, output: await executeToolCall(call, turn) })),
      );
      for (const result of results) messages.push(toolResult(result.id, result.output));
      for (const call of overflow) {
        stats.toolCalls++;
        messages.push(toolResult(call.id, `error: max_parallel_calls is ${limit}`));
      }
      continue;
    }

    for (const call of toolCalls) {
      if (call.function.name === 'submit_result') {
        const extracted = extractJson(call.function.arguments);
        let value: unknown = null;
        let parseError = '';
        if (extracted.ok && extracted.value && typeof extracted.value === 'object' && 'result' in (extracted.value as Record<string, unknown>)) {
          value = (extracted.value as Record<string, unknown>).result;
        } else if (extracted.ok) {
          value = extracted.value;
        } else {
          parseError = extracted.error;
        }

        if (value !== null) {
          const errors = validateResult(value);
          if (errors.length === 0) {
            messages.push(toolResult(call.id, 'accepted'));
            await submitValidated(reporter, config, value, stats);
            return;
          }
          if (!repairAttempted) {
            repairAttempted = true;
            messages.push(
              toolResult(
                call.id,
                `rejected: ${errors.join('; ')}. Return a corrected result via submit_result.`,
              ),
            );
            continue;
          }
          await failRun('output_validation_failed', `result failed validation: ${errors.join('; ')}`);
          return;
        }
        if (!repairAttempted) {
          repairAttempted = true;
          messages.push(toolResult(call.id, `rejected: ${parseError}. Return corrected JSON via submit_result.`));
          continue;
        }
        await failRun('output_validation_failed', `submit_result arguments not parseable: ${parseError}`);
        return;
      }

      messages.push(toolResult(call.id, await executeToolCall(call, turn)));
    }
  }

  await reporter.report({
    kind: 'budget_exceeded',
    error_message: `turn budget exhausted (${exec.max_turns} turns) without a valid result`,
    usage: { turns: stats.turns, tool_calls: stats.toolCalls },
  });
}

async function submitValidated(
  reporter: Reporter,
  config: WorkerRunConfig,
  result: unknown,
  stats: WorkerRunStats,
): Promise<void> {
  const payload = normalizeResult(result as Record<string, unknown>);
  payload.run_id = config.runId;
  await reporter.report({
    kind: 'completed',
    result: payload,
    usage: { turns: stats.turns, tool_calls: stats.toolCalls },
  });
}

function toolResult(id: string, content: string): ChatMessage {
  return { role: 'tool', tool_call_id: id, content };
}

function safeParseParams(args: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(args);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

const MODEL_RETRY_BACKOFFS_MS = [500, 1500];

function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

async function callModel(
  fetchImpl: typeof fetch,
  config: WorkerRunConfig,
  messages: ChatMessage[],
  tools: unknown[],
  turn: number,
  deadline: number,
  now: () => number,
): Promise<{ message: ChatMessage } | null> {
  const url = `${config.baseUrl}/api/internal/agent/completions`;
  const bodyJson = JSON.stringify({
    run_id: config.runId,
    model_profile: config.modelProfile,
    turn,
    messages,
    tools,
    max_tokens: config.manifest.execution_policy.max_result_tokens,
  });

  for (let attempt = 0; ; attempt++) {
    const remaining = Math.max(1000, deadline - now());
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-agent-service-token': config.serviceToken,
        },
        body: bodyJson,
        signal: AbortSignal.timeout(remaining),
      });
    } catch (error) {
      const backoff = MODEL_RETRY_BACKOFFS_MS[attempt];
      if (!isAbortError(error) && backoff !== undefined && now() + backoff < deadline) {
        await new Promise((resolve) => setTimeout(resolve, backoff));
        continue;
      }
      throw error;
    }

    if (res.ok) {
      const body = (await res.json()) as { choices?: { message: ChatMessage }[] };
      const choice = body?.choices?.[0];
      return choice ?? null;
    }

    const backoff = MODEL_RETRY_BACKOFFS_MS[attempt];
    if (isTransientStatus(res.status) && backoff !== undefined && now() + backoff < deadline) {
      await res.text().catch(() => '');
      await new Promise((resolve) => setTimeout(resolve, backoff));
      continue;
    }

    const detail = (await res.text().catch(() => '')).trim().slice(0, 500);
    throw new Error(detail ? `model call failed: ${res.status}: ${detail}` : `model call failed: ${res.status}`);
  }
}
