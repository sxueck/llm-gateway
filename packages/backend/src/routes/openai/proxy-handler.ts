import { FastifyRequest, FastifyReply } from "fastify";
import { nanoid } from "nanoid";
import { memoryLogger } from "../../services/logger.js";
import { debugModeService } from "../../services/debug-mode.js";
import { assignResponsesRequestParams } from "../../services/protocol-adapter.js";
import {
  truncateRequestBody,
  truncateResponseBody,
  accumulateStreamResponse,
  buildFullRequestBody,
  accumulateResponsesStream,
  stripFieldRecursively,
} from "../../utils/request-logger.js";
import {
  messageCompressor,
  KEEP_RECENT_WINDOW,
} from "../../services/message-compressor.js";
import { checkContextBudget } from "../../services/context-budget.js";
import { extractIp } from "../../utils/ip.js";
import { getRequestUserAgent } from "../../utils/http.js";
import {
  makeHttpRequest,
  makeStreamHttpRequest,
  makeImageGenerationProxyRequest,
} from "../proxy/http-client.js";
import { detectImageSizeMismatch } from "../../utils/image-size.js";
import { requestHeaderForwardingService } from "../../services/request-header-forwarding.js";
import { responsesWsReuseConfig } from "../../services/responses-ws-reuse-config.js";
import {
  checkCache,
  checkCacheWithKey,
  computeLogicalCacheKey,
  getCacheStatus,
  hasCachedEntry,
  releaseCacheLock,
  setCacheIfNeeded,
  tryAcquireCacheLock,
  waitForCacheFill,
} from "../proxy/cache.js";
import { formatRetryDuration, runProxyPipeline } from "../proxy/pipeline.js";
import { calculateTokensIfNeeded } from "../proxy/token-calculator.js";
import { circuitBreaker, httpFailureError } from "../../services/circuit-breaker.js";
import { applyRouteHeaders, modelFieldForClient } from "../../services/expert-router/exposure.js";
import {
  shouldLogRequestBody,
  getModelForLogging,
} from "../proxy/handlers/shared.js";
import { logApiRequestAsync } from "../../services/api-request-logger.js";
import { currentQuotaModel } from "../../services/virtual-key-quota.js";
import { normalizeUsageCounts } from "../../utils/usage-normalizer.js";
import {
  isChatCompletionsPath,
  isResponsesApiPath,
  isResponsesCompactPath,
  isEmbeddingsPath,
  isImagesPath,
  shouldBypassGatewayCache,
} from "../../utils/path-detector.js";
import {
  maskRequestBodyInPlace,
  restoreResponseBodyInPlace,
} from "../../services/pii-protection-service.js";
import {
  maybeCompressImagesInOpenAIRequestBodyInPlace,
  logImageCompressionStats,
} from "../../services/image-compression.js";
import { applyContextNormalization } from "../../services/context-normalization/index.js";
import {
  clampMaxTokensFields,
  resolveServingLimits,
} from "../../utils/serving-limits.js";
import { applyDisableThinking } from "../../utils/thinking-control.js";
import {
  CLIENT_ABORTED_MESSAGE,
  isClientAbort,
} from "../../utils/client-abort.js";

const MESSAGE_COMPRESSION_MIN_TOKENS = parseInt(
  process.env.MESSAGE_COMPRESSION_MIN_TOKENS || "8192",
  10,
);

function shouldApplyPiiProtection(
  path: string,
  protocolConfig: any,
  isResponsesApi: boolean,
  isEmbeddingsRequest: boolean,
  virtualKey: any,
): boolean {
  // Enable PII protection for OpenAI Chat Completions and Responses API.
  // Keep Embeddings excluded.
  if (isEmbeddingsRequest) return false;
  if (!isChatCompletionsPath(path) && !isResponsesApi) return false;
  if (virtualKey?.pii_protection_enabled !== 1) return false;
  // Be strict: don't guess "openai" when protocol is missing.
  return protocolConfig?.protocol === "openai";
}

/** Responses 流失败信号的来源：处理器显式字段，或续写后录制帧中的失败终态。 */
export type ResponsesResumeFailureSource = "processor" | "chunk-tape";

export interface ResponsesResumeFailureSignal {
  message: string;
  source: ResponsesResumeFailureSource;
}

const RESPONSES_RESUME_FAILURE_FALLBACK_MESSAGE =
  "Responses stream ended with a synthesized failure terminal";

/** HTTP 和 WS 处理器均可显式报告失败；仅在已续写且没有显式信号时检查录制帧。 */
export function detectResponsesResumeFailure(tokenUsage: {
  streamResumed?: boolean;
  streamFailed?: boolean;
  streamFailure?: { code?: string; message?: string };
  streamChunks?: string[];
}): ResponsesResumeFailureSignal | null {
  if (!tokenUsage?.streamResumed && tokenUsage?.streamFailed !== true) {
    return null;
  }

  if (tokenUsage.streamFailed === true) {
    const explicit =
      typeof tokenUsage.streamFailure?.message === "string" &&
      tokenUsage.streamFailure.message.trim().length > 0
        ? tokenUsage.streamFailure.message
        : "";
    return {
      message: explicit || RESPONSES_RESUME_FAILURE_FALLBACK_MESSAGE,
      source: "processor",
    };
  }

  const chunks = Array.isArray(tokenUsage.streamChunks)
    ? tokenUsage.streamChunks
    : [];
  for (let i = chunks.length - 1; i >= 0; i--) {
    for (const line of chunks[i].split("\n")) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const parsed = JSON.parse(data);
        if (parsed?.type !== "response.failed") continue;
        const message =
          typeof parsed?.response?.error?.message === "string" &&
          parsed.response.error.message
            ? parsed.response.error.message
            : "";
        return {
          message: message || RESPONSES_RESUME_FAILURE_FALLBACK_MESSAGE,
          source: "chunk-tape",
        };
      } catch {
        continue;
      }
    }
  }
  return null;
}

/**
 * 阈值判断只统计历史窗口（去掉最近 KEEP_RECENT_WINDOW 条）：system prompt 若在历史内会计入，
 * 但最近消息不受压缩影响、不应把短对话撑过阈值。估算口径与 chars/4 对齐。
 */
function estimateTokensForMessages(
  messages: any[],
  keepRecent: number,
): number {
  if (!Array.isArray(messages) || messages.length === 0) {
    return 0;
  }

  const history = messages.slice(0, Math.max(0, messages.length - keepRecent));
  let totalChars = 0;
  for (const message of history) {
    if (!message) continue;
    if (typeof message.content === "string") {
      totalChars += message.content.length;
    } else if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block && typeof block.text === "string") {
          totalChars += block.text.length;
        }
      }
    }
  }

  return Math.ceil(totalChars / 4);
}

function buildRequestBodyForLogging(
  requestBody: any,
  modelAttributes: any,
  shouldLogBody: boolean,
) {
  if (shouldLogBody || debugModeService.isActive()) {
    return buildFullRequestBody(requestBody, modelAttributes);
  }
  return requestBody;
}

function parseModelAttributes(currentModel?: any): any | undefined {
  if (!currentModel?.model_attributes) {
    return undefined;
  }

  try {
    return JSON.parse(currentModel.model_attributes);
  } catch (e: any) {
    memoryLogger.warn(`解析模型属性失败: ${e?.message || e}`, "Proxy");
    return undefined;
  }
}
function buildResponsesOptions(body: any, includePrevId: boolean) {
  const options: any = {};
  assignResponsesRequestParams(options, body, includePrevId);
  return options;
}

// ─── ProxyRequestContext: aggregates shared request state ─────────────────
// Replaces the 13-14 positional parameters passed to handle{Stream,NonStream}Request.

export interface ProxyRequestContext {
  request: FastifyRequest;
  reply: FastifyReply;
  protocolConfig: any;
  path: string;
  virtualKey: any;
  providerId: string;
  /** Display name of the serving provider (X-Gateway-Provider, opt-in). */
  providerName?: string | null;
  startTime: number;
  compressionStats?: { originalTokens: number; savedTokens: number };
  currentModel?: any;
  modelResult?: any;
  virtualKeyValue: string;
  modelAttributes?: any;
  /** Serving completion cap enforced on this request (from model attributes), echoed to clients. */
  effectiveMaxCompletionTokens?: number;
  /**
   * Pristine, globally-normalized request body captured before target-specific
   * mutations (serving-cap clamp, model attributes, PII masking). Threaded through
   * RetryContext so every smart-routing retry replays the same pristine body.
   */
  retryBodySnapshot?: any;
  /**
   * Identity of the response-cache lock held by this request (cache coalescing).
   * Carried across smart-routing retries so the re-entered handler keeps
   * leadership instead of waiting on its own lock.
   */
  cacheLockKey?: string;
  cacheLockOwner?: string;
  /**
   * Logical response-cache key computed from the pristine client body in the
   * route's afterAuth hook — before model resolution / smart routing rewrite
   * request.body. Stable across retries so lookups, locks and fills share one
   * key regardless of routing target. Null when caching is not applicable.
   */
  logicalCacheKey?: string | null;
  /**
   * Exactly-once audit guard (unified api_requests logging): set as soon
   * as this attempt has written its audit row. The route's outer catch
   * consults it so a rethrown/late error (post-log setCacheIfNeeded /
   * reply.send, rethrown transport failures) never produces a second row for
   * the same attempt — the outer catch remains the fallback for errors thrown
   * before/outside the audited handlers.
   */
  auditLogged?: boolean;
}

// ─── Smart-routing retry-safe body snapshot ─────────────────────────────────

const RETRY_BODY_SNAPSHOT = Symbol("openaiSmartRoutingRetryBodySnapshot");

/** Deep-clone a request body for retry snapshot use; undefined when uncloneable. */
export function cloneOpenAIRetryBody(body: any): any {
  if (body === undefined || body === null) return body;
  try {
    return structuredClone(body);
  } catch {
    try {
      return JSON.parse(JSON.stringify(body));
    // ast-grep-ignore: no-catch-swallow — uncloneable retry bodies must disable snapshots
    } catch {
      return undefined;
    }
  }
}

/**
 * Capture the request body as a retry-safe snapshot. Must be called immediately
 * before the first target-specific mutation (serving-cap clamp / model attributes
 * application / PII masking) so retries replay a pristine, globally-normalized
 * body. Transformations with global semantics that ran earlier (pipeline
 * normalization, message compression, zero-temperature interception) are
 * intentionally retained in the snapshot. Only the first capture wins; later
 * invocations (retries) reuse it untouched.
 */
export function captureOpenAIRetryBodySnapshot(
  request: FastifyRequest,
): any | undefined {
  const existing = (request as any)[RETRY_BODY_SNAPSHOT];
  if (existing !== undefined) {
    return existing;
  }
  const snapshot = cloneOpenAIRetryBody(request.body);
  if (snapshot !== undefined) {
    (request as any)[RETRY_BODY_SNAPSHOT] = snapshot;
  }
  return snapshot;
}

export interface OpenAITargetMutationResult {
  modelAttributes?: any;
  effectiveMaxCompletionTokens?: number;
}

/**
 * Apply target-specific request-body mutations derived from the resolved (real)
 * model: serving-cap clamp on max_tokens/max_completion_tokens plus model
 * attributes (extra_body reasoning switches, disable_thinking). Used by both the
 * initial dispatch and smart-routing retries so a retried target receives the
 * same transformation semantics as a first attempt. Mutates request.body in place
 * (attributes application replaces it via a shallow merge).
 */
export function applyOpenAITargetModelMutations(
  request: FastifyRequest,
  currentModel: any,
  parsedModelAttributes?: any,
): OpenAITargetMutationResult {
  const modelAttributes =
    parsedModelAttributes ?? parseModelAttributes(currentModel);

  // Clamp oversized max_tokens/max_completion_tokens to the model's serving cap
  // (sourced from model_attributes.max_completion_tokens).
  const servingLimits = resolveServingLimits(modelAttributes);
  let didClampMaxTokens = clampMaxTokensFields(
    request.body,
    servingLimits.maxCompletionTokens,
  );
  const body = request.body as any;
  const cap = servingLimits.maxCompletionTokens;
  if (isResponsesApiPath(request.url || "") && cap !== undefined &&
      typeof body?.max_output_tokens === "number" && Number.isFinite(body.max_output_tokens) &&
      body.max_output_tokens > cap) {
    body.max_output_tokens = cap;
    didClampMaxTokens = true;
  }
  if (didClampMaxTokens) {
    memoryLogger.info(
      `Request max tokens exceeded serving cap; clamped to ${servingLimits.maxCompletionTokens} | 模型: ${currentModel?.name}`,
      "Proxy",
    );
  }

  if (modelAttributes) {
    try {
      const enhancedRequestBody = buildFullRequestBody(
        request.body,
        modelAttributes,
      );
      request.body = enhancedRequestBody;

      if (modelAttributes.disable_thinking) {
        const didDisable = applyDisableThinking(request.body, "openai");
        if (didDisable) {
          memoryLogger.info(
            `已禁用思考 (disable_thinking) | 模型: ${currentModel?.name}`,
            "Proxy",
          );
        }
      }

      if (modelAttributes.supports_prompt_caching) {
        const messageCount = (request.body as any)?.messages?.length || 0;
        const toolsCount = (request.body as any)?.tools?.length || 0;

        memoryLogger.info(
          `Prompt Caching 已启用 | 模型: ${currentModel?.name} | ` +
            `消息数: ${messageCount} | 工具数: ${toolsCount}`,
          "Proxy",
        );
      }
    } catch (e: any) {
      memoryLogger.error(`应用模型属性失败: ${e.message}`, "Proxy");
    }
  }

  return {
    modelAttributes,
    effectiveMaxCompletionTokens: servingLimits.maxCompletionTokens,
  };
}

// ─── Shared helpers ───────────────────────────────────────────────────────

function computeVkDisplay(virtualKey: any): string {
  const kv = virtualKey?.key_value;
  if (!kv) return "";
  return kv.length > 10 ? `${kv.slice(0, 6)}...${kv.slice(-4)}` : kv;
}

/** Build the common options object for Chat Completions (stream + non-stream).
 *  Call sites add protocol-specific extras (stream_options for stream, user for non-stream). */
function buildChatCompletionBaseOptions(body: any): any {
  return {
    temperature: body?.temperature,
    max_tokens: body?.max_tokens,
    max_completion_tokens: body?.max_completion_tokens,
    top_p: body?.top_p,
    frequency_penalty: body?.frequency_penalty,
    presence_penalty: body?.presence_penalty,
    stop: body?.stop,
    response_format: body?.response_format,
    store: body?.store,
    service_tier: body?.service_tier,
    prompt_cache_key: body?.prompt_cache_key,
    safety_identifier: body?.safety_identifier,
    reasoning_effort: body?.reasoning_effort,
    verbosity: body?.verbosity,
    thinking: body?.thinking,
    enable_thinking: body?.enable_thinking,
    tools: body?.tools,
    tool_choice: body?.tool_choice,
    parallel_tool_calls: body?.parallel_tool_calls,
    n: body?.n,
    seed: body?.seed,
    logit_bias: body?.logit_bias,
    logprobs: body?.logprobs,
    top_logprobs: body?.top_logprobs,
    metadata: body?.metadata,
    user: body?.user,
  };
}

/** Add Gemini-native fields (contents, systemInstruction, generationConfig) to options. */
function applyGeminiNativeFields(options: any, body: any): void {
  if (body?.contents) options.contents = body.contents;
  if (body?.systemInstruction)
    options.systemInstruction = body.systemInstruction;
  if (body?.generationConfig) Object.assign(options, body.generationConfig);
}

/** Filter upstream response headers (strip hop-by-hop, encoding/cookie headers and content-length/type). */
const UNFORWARDED_RESPONSE_HEADERS = new Set([
  "content-length",
  "content-encoding",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "upgrade",
  "set-cookie",
  "set-cookie2",
]);

function filterResponseHeaders(
  headers: Record<string, string | string[]>,
  stripContentType = false,
): Record<string, string> {
  const result: Record<string, string> = {};
  Object.entries(headers).forEach(([key, value]) => {
    const lowerKey = key.toLowerCase();
    if (
      !lowerKey.startsWith("transfer-encoding") &&
      !lowerKey.startsWith("connection") &&
      !UNFORWARDED_RESPONSE_HEADERS.has(lowerKey) &&
      (!stripContentType || lowerKey !== "content-type")
    ) {
      result[key] = Array.isArray(value) ? value[0] : value;
    }
  });
  return result;
}

/** True when a 2xx payload is an error envelope or not an object — the upstream failed despite the status code. */
function isUnusableUpstreamPayload(data: unknown): boolean {
  if (!data || typeof data !== "object") return true;
  const error = (data as { error?: unknown }).error;
  if (typeof error === "string") return error.length > 0;
  return !!error && typeof error === "object";
}

/** Parse a string response body into a data object, handling JSON and non-JSON. */
function parseResponseBody(
  responseBody: string,
  contentType: string,
): any | { __raw: string; __send: true } {
  const isJsonResponse =
    contentType.includes("application/json") || contentType.includes("json");

  if (responseBody.length > 500) {
    memoryLogger.debug(
      `Raw response body: ${responseBody.substring(0, 500)}... (total length: ${responseBody.length} chars)`,
      "Proxy",
    );
  } else {
    memoryLogger.debug(`Raw response body: ${responseBody}`, "Proxy");
  }

  if (!isJsonResponse && responseBody) {
    memoryLogger.warn(
      `Upstream returned non-JSON response: Content-Type=${contentType}`,
      "Proxy",
    );
    return { __raw: responseBody, __send: true };
  }

  try {
    return responseBody
      ? JSON.parse(responseBody)
      : { error: { message: "Empty response body" } };
  } catch (parseError) {
    memoryLogger.error(
      `JSON parse failed: ${parseError} | response: ${responseBody.substring(0, 200)}`,
      "Proxy",
    );
    return {
      error: {
        message: "Invalid JSON response from upstream",
        type: "api_error",
        param: null,
        code: "invalid_response",
      },
    };
  }
}

const piFullReplayRequests = new WeakSet<FastifyRequest>();

export function createOpenAIProxyHandler() {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    // Routing and retry can replace body.model on the same request.
    if (request.headers["x-pi-responses-replay"] === "full" &&
        (request.body as { model?: unknown } | undefined)?.model === "gpt-6.1-terra") {
      piFullReplayRequests.add(request);
    }
    const startTime = Date.now();
    let virtualKeyValue: string | undefined;
    let providerId: string | undefined;
    let compressionStats:
      { originalTokens: number; savedTokens: number } | undefined;
    let currentModel: any | undefined;
    let parsedModelAttributes: any | undefined;
    let requestIp = "unknown";
    let requestUserAgent = "";
    let logicalCacheKeyForRequest: string | null | undefined;
    let proxyCtx: ProxyRequestContext | undefined;

    try {
      const pipelineResult = await runProxyPipeline(request, reply, {
        protocol: "openai",
        handlers: {
          onAntiBotBlock: ({ reply }) => {
            reply.code(403).send({
              error: {
                message: "Access denied: Bot detected",
                type: "access_denied",
                param: "user-agent",
                code: "bot_detected",
              },
            });
          },
          onAuthError: ({ reply, authError }) => {
            reply.code(authError.code).send(authError.body);
          },
          onRateLimited: ({ reply, limitPerMinute, retryAfterSeconds }) => {
            reply.code(429).send({
              error: {
                message: `Rate limit exceeded for this virtual key (limit: ${limitPerMinute} requests/min). Retry after ${retryAfterSeconds}s.`,
                type: "rate_limit_error",
                param: null,
                code: "rate_limit_exceeded",
              },
            });
          },
          onConcurrencyLimited: ({ reply, limit, reason }) => {
            const timedOut = reason === "timeout";
            reply.code(429).send({
              error: {
                message: timedOut
                  ? `Timed out waiting in queue for this virtual key (limit: ${limit} concurrent requests).`
                  : `Concurrency limit exceeded for this virtual key (limit: ${limit} concurrent requests).`,
                type: "rate_limit_error",
                param: null,
                code: timedOut
                  ? "concurrency_queue_timeout"
                  : "concurrency_limit_exceeded",
              },
            });
          },

          onQuotaExceeded: ({ reply, modelName, retryAfterSeconds, period }) => {
            const weekly = period === "weekly";
            reply.code(429).send({
              error: {
                message: `Model "${modelName}" has reached this virtual key's ${weekly ? "weekly" : "daily"} token quota. Retry after ${formatRetryDuration(retryAfterSeconds)}.`,
                type: "rate_limit_error",
                param: "model",
                code: weekly
                  ? "model_weekly_token_quota_exceeded"
                  : "model_daily_token_quota_exceeded",
              },
            });
          },
          onModelError: ({ reply, modelError }) => {
            reply.code(modelError.code).send(modelError.body);
          },
          onProviderConfigError: ({ reply, providerConfigError }) => {
            reply.code(providerConfigError.code).send(providerConfigError.body);
          },
        },
        afterAuth: async ({
          request,
          reply,
          requestIp,
          requestUserAgent,
          virtualKey,
          virtualKeyValue: vkValue,
          checkQuota,
        }): Promise<boolean | void> => {
          virtualKeyValue = vkValue;

          // Best-effort: shrink base64 images early so cache key + payload are smaller.
          try {
            const vkDisplayPre =
              virtualKey.key_value && virtualKey.key_value.length > 10
                ? `${virtualKey.key_value.slice(0, 6)}...${virtualKey.key_value.slice(-4)}`
                : virtualKey.key_value;
            const imageStats =
              await maybeCompressImagesInOpenAIRequestBodyInPlace(
                request.body,
                virtualKey as any,
              );
            if (imageStats) {
              logImageCompressionStats(imageStats, {
                vkDisplay: vkDisplayPre,
                protocol: "openai",
              });
            }
          } catch (e: any) {
            memoryLogger.warn(
              `图像压缩预处理失败(已跳过): ${e?.message || e}`,
              "Proxy",
            );
          }
          // Response cache: compute the logical key from the pristine client body
          // BEFORE model resolution / smart routing rewrite request.body, so one
          // logical request maps to exactly one cache entry regardless of which
          // target wins. A hit returns here and skips target selection entirely.
          logicalCacheKeyForRequest = computeLogicalCacheKey(
            virtualKey,
            request.body,
            (request.body as any)?.stream === true,
            shouldBypassGatewayCache(request.url || "") || isResponsesApiPath(request.url || ""),
          );
          if (
            logicalCacheKeyForRequest &&
            hasCachedEntry(logicalCacheKeyForRequest)
          ) {
            const early = checkCacheWithKey(
              virtualKey,
              logicalCacheKeyForRequest,
            );
            if (early.cached) {
              // Only legacy entries lack a stamp; the client body string is
              // their fallback.
              const earlyQuotaModel =
                early.cached.quotaModel ??
                (typeof (request.body as any)?.model === 'string'
                  ? (request.body as any).model
                  : undefined);
              if (!(await checkQuota(earlyQuotaModel))) {
                return false;
              }
              await sendNonStreamCacheHit({
                request,
                reply,
                startTime,
                virtualKey,
                providerId: undefined,
                providerName: null,
                currentModel: undefined,
                modelAttributes: undefined,
                cached: early.cached,
                routeInfo: null,
                ip: requestIp,
                userAgent: requestUserAgent,
              });
              return false;
            }
          }
          return;
        },
      });
      if (!pipelineResult.ok) {
        return;
      }

      const {
        requestIp: pipelineIp,
        requestUserAgent: pipelineUa,
        virtualKey,
        virtualKeyValue: vkValue,
        provider: resolvedProvider,
        providerId: resolvedProviderId,
        currentModel: resolvedModel,
        modelResult,
        configResult,
      } = pipelineResult.context;

      requestIp = pipelineIp;
      requestUserAgent = pipelineUa;
      virtualKeyValue = vkValue;
      providerId = resolvedProviderId;
      currentModel = resolvedModel;
      const providerName = resolvedProvider?.name ?? null;

      const normalization = await applyContextNormalization({
        protocol: "openai",
        request,
        body: request.body,
        providerId: resolvedProviderId,
        model: (request.body as any)?.model,
        forcedReasoningEffort: modelResult?.forcedReasoningEffort,
        virtualKey,
      });
      if (normalization.blocked) {
        return reply.code(normalization.status).send(normalization.body);
      }

      parsedModelAttributes = parseModelAttributes(currentModel);

      const { protocolConfig, path, vkDisplay, isStreamRequest } = configResult;

      // gateway_name exposure: rewrite streamed chunk `model` fields when the
      // route opts in; absent = upstream identifier passthrough (byte-identical).
      const openAIClientModel = modelFieldForClient(
        protocolConfig?.model,
        modelResult?.routeInfo,
      );
      if (
        protocolConfig &&
        openAIClientModel &&
        openAIClientModel !== protocolConfig.model
      ) {
        protocolConfig.clientModel = openAIClientModel;
      }

      const contextBudgetTokens = Number(virtualKey.context_budget_tokens) || 0;
      if (
        currentModel &&
        (request.body as any)?.messages &&
        isChatCompletionsPath(path)
      ) {
        const approxTokens = estimateTokensForMessages(
          (request.body as any).messages,
          KEEP_RECENT_WINDOW,
        );
        // 预算判定复用压缩统计的消息计数，避免整段历史重复分词
        let forwardedMessageTokens: number | undefined;

        if (contextBudgetTokens > 0) {
          if (approxTokens >= MESSAGE_COMPRESSION_MIN_TOKENS) {
            try {
              const {
                messages: compressedMessages,
                stats,
                cache: compressionCache,
              } = await messageCompressor.compressMessages(
                (request.body as any).messages,
              );

              (request.body as any).messages = compressedMessages;

              compressionStats = {
                originalTokens: stats.originalTokenEstimate,
                savedTokens:
                  stats.originalTokenEstimate - stats.compressedTokenEstimate,
              };
              forwardedMessageTokens = stats.compressedTokenEstimate;

              memoryLogger.info(
                `消息压缩完成 | 虚拟密钥: ${vkDisplay} | 压缩率: ${(stats.compressionRatio * 100).toFixed(1)}% | ` +
                  `Token 节省: ${compressionStats.savedTokens} | 压缩缓存: ${compressionCache.hit ? `命中(复用${compressionCache.reusedMessages}条)` : "未命中"}`,
                "Proxy",
              );
            } catch (compressionError: any) {
              memoryLogger.error(
                `消息压缩失败: ${compressionError.message}`,
                "Proxy",
              );
            }
          } else {
            memoryLogger.debug(
              `跳过消息压缩 | 虚拟密钥: ${vkDisplay} | 历史估算 tokens: ${approxTokens} < 阈值 ${MESSAGE_COMPRESSION_MIN_TOKENS}`,
              "Proxy",
            );
          }

          // 上下文预算判定（去重之后、目标级改写之前，不重试重判）：
          // 只在用户轮次边界拦截，超预算返回 context_length_exceeded，
          // 客户端自动压缩后重试。
          // tools 定义随请求转发，必须计入输入预算。
          const budgetVerdict = await checkContextBudget({
            virtualKeyId: virtualKey.id,
            messages: (request.body as any).messages,
            tools: (request.body as any)?.tools,
            budgetTokens: contextBudgetTokens,
            contextWindow: resolveServingLimits(
              parsedModelAttributes,
            ).contextWindow,
            messagesTokens: forwardedMessageTokens,
          });
          if (budgetVerdict.action === "block") {
            memoryLogger.info(
              `上下文预算拦截 | 虚拟密钥: ${vkDisplay} | 分类: ${budgetVerdict.classification} | ` +
                `估算: ${budgetVerdict.estimatedTokens} tokens > 生效预算: ${budgetVerdict.effectiveBudget} (配置: ${contextBudgetTokens})`,
              "Proxy",
            );
            reply.header("x-should-retry", "false");
            reply.header("x-gateway-budget", "enforced");
            return reply.code(400).send(budgetVerdict.body);
          }
        }
      }

      // 上下文预算判定（OpenAI Responses API，结构与 Chat 分支对齐）：只在
      // 用户轮次边界拦截；instructions、tools、function_call 参数与回包、
      // reasoning 文本、input/output 文本全部计入输入预算。previous_response_id /
      // conversation 的历史保存在上游会话状态里，网关不可见也无法计入——这类
      // 请求按 unknown 放行只告警，预算上限只对客户端内联完整历史的请求生效。
      // /v1/responses/compact 是客户端压缩入口，直接豁免；不改写转发历史。
      if (
        contextBudgetTokens > 0 &&
        isResponsesApiPath(path) &&
        !isResponsesCompactPath(path)
      ) {
        const responsesBody = request.body as any;
        const budgetVerdict = await checkContextBudget({
          virtualKeyId: virtualKey.id,
          protocol: "responses",
          input: responsesBody?.input,
          instructions: responsesBody?.instructions,
          tools: responsesBody?.tools,
          hasUpstreamConversationState: Boolean(
            responsesBody?.previous_response_id || responsesBody?.conversation,
          ),
          budgetTokens: contextBudgetTokens,
          contextWindow: resolveServingLimits(parsedModelAttributes)
            .contextWindow,
        });
        if (budgetVerdict.action === "block") {
          memoryLogger.info(
            `上下文预算拦截 | 虚拟密钥: ${vkDisplay} | 协议: responses | 分类: ${budgetVerdict.classification} | ` +
              `估算: ${budgetVerdict.estimatedTokens} tokens > 生效预算: ${budgetVerdict.effectiveBudget} (配置: ${contextBudgetTokens})`,
            "Proxy",
          );
          reply.header("x-should-retry", "false");
          reply.header("x-gateway-budget", "enforced");
          return reply.code(400).send(budgetVerdict.body);
        }
      }
      if (
        virtualKey.intercept_zero_temperature === 1 &&
        virtualKey.zero_temperature_replacement !== null &&
        (request.body as any)?.temperature === 0
      ) {
        // 仅在替换阶段确保数值类型，避免被上游解析为字符串
        const replacement =
          typeof virtualKey.zero_temperature_replacement === "number"
            ? virtualKey.zero_temperature_replacement
            : Number(String(virtualKey.zero_temperature_replacement));
        (request.body as any).temperature = replacement;
        memoryLogger.info(
          `拦截Zero温度: 将 temperature=0 替换为 ${replacement} | 虚拟密钥: ${vkDisplay}`,
          "Proxy",
        );
      }

      // Smart-routing retry safety: snapshot the globally-normalized body (context
      // normalization, compression, zero-temperature interception) BEFORE any
      // target-specific mutation (serving-cap clamp, model attributes, PII masking)
      // so a retry to the next target replays a pristine request instead of the
      // failed target's residue (attributes, PII surrogates).
      const retryBodySnapshot = captureOpenAIRetryBodySnapshot(request);

      // Target-specific mutations: clamp oversized max_tokens/max_completion_tokens
      // to the model's serving cap and apply model attributes (extra_body switches,
      // disable_thinking). The enforced cap is echoed back to the client, so clients
      // no longer have to learn caps via 400s.
      const { effectiveMaxCompletionTokens } = applyOpenAITargetModelMutations(
        request,
        currentModel,
        parsedModelAttributes,
      );

      if (request.method !== "GET" && request.method !== "HEAD") {
        const truncatedBody = truncateRequestBody(request.body);
        memoryLogger.debug(`Request body: ${truncatedBody}`, "Proxy");
      }

      memoryLogger.debug(
        `转发请求: ${request.method} ${path} | stream: ${isStreamRequest}`,
        "Proxy",
      );

      proxyCtx = {
        request,
        reply,
        protocolConfig,
        path,
        virtualKey,
        providerId: resolvedProviderId,
        providerName,
        startTime,
        compressionStats,
        currentModel,
        modelResult,
        virtualKeyValue: virtualKeyValue!,
        modelAttributes: parsedModelAttributes,
        effectiveMaxCompletionTokens,
        retryBodySnapshot,
        logicalCacheKey: logicalCacheKeyForRequest,
      };

      if (isStreamRequest) {
        return await handleStreamRequest(proxyCtx);
      }

      return await handleNonStreamRequest(proxyCtx);
    } catch (error: any) {
      // A thrown request never reaches a release point; free the cache lock
      // here or waiters poll their full wait budget before proceeding unlocked.
      if (proxyCtx?.cacheLockKey && proxyCtx.cacheLockOwner) {
        releaseCacheLock(proxyCtx.cacheLockKey, proxyCtx.cacheLockOwner);
      }
      const duration = Date.now() - startTime;

      memoryLogger.error(`Proxy request failed: ${error.message}`, "Proxy", {
        error: error.stack,
      });

      // Best-effort audit of the failed request. Fire-and-forget and fully guarded:
      // an audit/logging outage must never change the response delivered to the client.
      // Skipped when the dispatched handlers already audited this attempt
      // (proxyCtx.auditLogged) so a thrown error produces exactly one row.
      try {
        if (virtualKeyValue && providerId && !proxyCtx?.auditLogged) {
          const { virtualKeyDb } = await import("../../db/index.js");
          const virtualKey = await virtualKeyDb.getByKeyValue(virtualKeyValue);
          if (virtualKey) {
            const shouldLogBody = shouldLogRequestBody(virtualKey);

            const fullRequestBody = buildRequestBodyForLogging(
              request.body,
              parsedModelAttributes,
              shouldLogBody,
            );
            const truncatedRequest = shouldLogBody
              ? truncateRequestBody(fullRequestBody)
              : undefined;

            const tokenCount = await calculateTokensIfNeeded(0, request.body);

            logApiRequestAsync({
              virtualKey,
              providerId,
              model: getModelForLogging(request.body, currentModel),
              tokenCount,
              status: "error",
              responseTime: duration,
              errorMessage: error.message,
              truncatedRequest,
              cacheHit: 0,
              compressionStats,
              ip: requestIp,
              userAgent: requestUserAgent,
              request,
              piiMaskedCount: 0,
            });
          }
        }
      } catch (auditError: any) {
        memoryLogger.warn(
          `失败请求审计记录异常(已忽略): ${auditError?.message || auditError}`,
          "Proxy",
        );
      }

      // 检查是否已经发送响应(流式请求会直接写入 raw 响应)
      if (!reply.sent) {
        return reply.code(500).send({
          error: {
            message: error.message || "代理请求失败",
            type: "internal_error",
            param: null,
            code: "proxy_error",
          },
        });
      }
      return;
    }
  };
}

export async function handleStreamRequest(ctx: ProxyRequestContext) {
  const {
    request,
    reply,
    protocolConfig,
    path,
    virtualKey,
    providerId,
    startTime,
    compressionStats,
    currentModel,
    modelResult,
    virtualKeyValue: virtualKeyValueParam,
    modelAttributes: modelAttributesParam,
  } = ctx;

  const vkDisplay = computeVkDisplay(virtualKey);
  const isResponsesApi = isResponsesApiPath(path);
  const circuitBreakerKey = modelResult?.circuitBreakerKey || providerId;
  const modelAttributes =
    modelAttributesParam ?? parseModelAttributes(currentModel);
  let piiMaskedCount = 0;

  // Advertise the enforced completion cap on chat completions streams before the
  // first byte is written; headers cannot be added once SSE starts.
  // Streams are written via reply.raw.writeHead(), which skips Fastify-managed
  // headers, so set on the raw response too (writeHead merges setHeader values).
  if (!isResponsesApi && ctx.effectiveMaxCompletionTokens !== undefined) {
    const capHeader = String(ctx.effectiveMaxCompletionTokens);
    reply.header("X-Max-Completion-Tokens", capHeader);
    reply.raw.setHeader("X-Max-Completion-Tokens", capHeader);
  }

  // Route exposure headers: written before the first byte so they
  // survive the raw writeHead below; upstreamModel reflects any retry rewrite.
  applyRouteHeaders(reply, {
    routeInfo: modelResult?.routeInfo,
    upstreamModel: protocolConfig.model ?? (request.body as any)?.model,
    providerName: ctx.providerName,
  });
  // Opt-in SSE debug comment line (default off).
  if (modelResult?.routeInfo?.exposure?.sse_comment) {
    protocolConfig.sseComment = `x-gateway-route ${JSON.stringify({
      model: protocolConfig.model ?? (request.body as any)?.model ?? "",
      tier: modelResult.routeInfo.tier ?? "",
      source: modelResult.routeInfo.routeSource,
    })}`;
  }

  memoryLogger.info(
    `流式请求开始: ${path} | virtual key: ${vkDisplay}`,
    "Proxy",
  );

  const streamRequestUserAgent = getRequestUserAgent(request);
  const streamRequestIp = extractIp(request);
  const forwardedHeaders = requestHeaderForwardingService.buildForwardedHeaders(
    request.headers as any,
  );

  const abortController = new AbortController();
  let closedByGateway = false;
  reply.raw.on("close", () => {
    if (!reply.raw.writableEnded && !closedByGateway) {
      abortController.abort();
      memoryLogger.info("客户端断开连接，取消上游请求", "Proxy");
    }
  });

  try {
    let tokenUsage: any;

    if (isResponsesApi) {
      const piiEnabled = shouldApplyPiiProtection(
        path,
        protocolConfig,
        true,
        false,
        virtualKey,
      );
      const piiResult = piiEnabled
        ? maskRequestBodyInPlace(request.body, true)
        : { applied: false, context: null, maskedCount: 0 };
      piiMaskedCount = piiResult.maskedCount;
      const input = (request.body as any)?.input;

      const options = buildResponsesOptions(request.body as any, true);
      // 模型名后缀解析的强制思考深度，覆盖客户端传入的 reasoning.effort。
      // Responses 错误始终经 normalizeResponsesError，不走 Chat 的原样透传。
      if (modelResult?.forcedReasoningEffort) {
        const existingReasoning = options.reasoning;
        options.reasoning = {
          ...(existingReasoning && typeof existingReasoning === "object"
            ? existingReasoning
            : {}),
          effort: modelResult.forcedReasoningEffort,
        };
      }
      (options as any).__forwardedHeaders = forwardedHeaders;

      if (piiResult.context) {
        options.__pii = piiResult.context;
        memoryLogger.debug(
          `PII protection masked ${piiResult.maskedCount} items for Responses stream request`,
          "PII",
        );
      }

      if (typeof options.instructions === "string" && options.instructions) {
        memoryLogger.debug(
          `Responses API instructions (${options.instructions.length} 字符): ${options.instructions.substring(0, 100)}...`,
          "Proxy",
        );
      }
      if (options.tools && Array.isArray(options.tools)) {
        memoryLogger.info(
          `Responses API tools: ${options.tools.length} 个工具 - ${options.tools.map((t: any) => t.name || t.function?.name).join(", ")}`,
          "Proxy",
        );
      } else {
        memoryLogger.warn(
          `Responses API: 没有检测到 tools 参数，上游可能无法使用工具功能`,
          "Proxy",
        );
      }

      const useUpstreamWebSocket =
        protocolConfig.upstreamTransport === "websocket";

      if (useUpstreamWebSocket) {
        memoryLogger.info(
          `Responses API using upstream WebSocket | model: ${protocolConfig.model} | vk: ${vkDisplay}`,
          "Proxy",
        );
        const { streamResponsesViaWebSocket } =
          await import("../../services/responses-ws-adapter.js");
        const sessionId = [request.headers["x-session-id"], request.headers["session-id"]].find(
          (value): value is string => typeof value === "string" &&
            value.length <= 256 && !value.includes(",") && value.trim().length > 0,
        )?.trim();
        const reuseScope = sessionId && typeof virtualKey.id === "string" && virtualKey.id && providerId &&
          await responsesWsReuseConfig.isEnabled()
          ? { sessionId, virtualKeyId: virtualKey.id, providerId }
          : undefined;
        try {
          tokenUsage = await streamResponsesViaWebSocket(
            protocolConfig,
            modelResult?.forcedReasoningEffort
              ? { ...(request.body as object), reasoning: options.reasoning }
              : request.body,
            reply,
            abortController.signal,
            { reuseScope, requestId: request.id, fullReplay: piFullReplayRequests.has(request) },
          );
        } catch (wsErr: any) {
          if (
            wsErr?.wsCloseCode === 1009 &&
            !reply.raw.headersSent &&
            !reply.raw.writableEnded &&
            !abortController.signal.aborted
          ) {
            memoryLogger.warn(
              `Responses API upstream WebSocket closed with 1009 (message too big) before first byte; falling back to HTTP SSE | ${request.id} | model: ${protocolConfig.model} | vk: ${vkDisplay}`,
              "Proxy",
            );
            tokenUsage = await makeStreamHttpRequest(
              { ...protocolConfig, upstreamTransport: "http_sse" },
              [],
              options,
              reply,
              input,
              true,
              abortController.signal,
            );
          } else {
            throw wsErr;
          }
        }
      } else {
        tokenUsage = await makeStreamHttpRequest(
          protocolConfig,
          [],
          options,
          reply,
          input,
          true,
          abortController.signal,
        );
      }
    } else {
      const messages = (request.body as any)?.messages || [];

      const piiEnabled = shouldApplyPiiProtection(
        path,
        protocolConfig,
        false,
        false,
        virtualKey,
      );
      const piiResult = piiEnabled
        ? maskRequestBodyInPlace(request.body, true)
        : { applied: false, context: null, maskedCount: 0 };
      piiMaskedCount = piiResult.maskedCount;

      const options: any = {
        ...buildChatCompletionBaseOptions(request.body as any),
        stream_options: (request.body as any)?.stream_options,
      };

      // 模型名后缀解析的强制 reasoning_effort，覆盖客户端传入的值
      if (modelResult?.forcedReasoningEffort) {
        options.reasoning_effort = modelResult.forcedReasoningEffort;
        options.__skipErrorNormalization = true;
      }

      options.__forwardedHeaders = forwardedHeaders;

      if (piiResult.context) {
        options.__pii = piiResult.context;
        memoryLogger.debug(
          `PII protection masked ${piiResult.maskedCount} items for stream request`,
          "PII",
        );
      }

      applyGeminiNativeFields(options, request.body as any);

      tokenUsage = await makeStreamHttpRequest(
        protocolConfig,
        messages,
        options,
        reply,
        undefined,
        false,
        abortController.signal,
      );
    }

    const duration = Date.now() - startTime;

    // 已转发的失败终态可能以 HTTP 200 返回，仍须按失败审计。
    if (
      isResponsesApi &&
      (tokenUsage?.streamResumed || tokenUsage?.streamFailed === true)
    ) {
      const resumeFailure = detectResponsesResumeFailure(tokenUsage);
      if (resumeFailure) {
        // 续写没有可合并的上游 usage；非续写终态如果包含 usage 则保留。
        const resumeFailureTokenCount = await calculateTokensIfNeeded(
          tokenUsage.streamResumed ? 0 : tokenUsage.totalTokens,
          request.body,
          undefined,
          tokenUsage.streamChunks,
          tokenUsage.streamResumed ? undefined : tokenUsage.promptTokens,
          tokenUsage.streamResumed ? undefined : tokenUsage.completionTokens,
          tokenUsage.deliveredOutputText,
        );

        circuitBreaker.recordFailure(
          circuitBreakerKey,
          Object.assign(new Error(resumeFailure.message), {
            statusCode: tokenUsage.streamFailure?.statusCode,
          }),
        );

        const resumeFailureShouldLogBody = shouldLogRequestBody(virtualKey);
        const resumeFailureFullRequestBody = buildRequestBodyForLogging(
          request.body,
          modelAttributes,
          resumeFailureShouldLogBody,
        );

        logApiRequestAsync({
          request,
          virtualKey,
          providerId,
          model: getModelForLogging(request.body, currentModel),
          tokenCount: resumeFailureTokenCount,
          status: "error",
          routeLogId: modelResult?.routeInfo?.logId ?? undefined,
          routeTier: modelResult?.routeInfo?.tier ?? undefined,
          responseTime: duration,
          tffbMs: tokenUsage.tffbMs,
          errorMessage: resumeFailure.message,
          truncatedRequest: resumeFailureShouldLogBody
            ? truncateRequestBody(resumeFailureFullRequestBody)
            : undefined,
          truncatedResponse: resumeFailureShouldLogBody
            ? accumulateResponsesStream(tokenUsage.streamChunks)
            : undefined,
          cacheHit: 0,
          compressionStats,
          ip: streamRequestIp,
          userAgent: streamRequestUserAgent,
          piiMaskedCount,
          ...(tokenUsage.streamResumed || tokenUsage.streamResumeAttempts !== undefined
            ? {
                streamResume: {
                  attempts: tokenUsage.streamResumeAttempts ?? 1,
                  chars: tokenUsage.streamResumeChars ?? 0,
                },
              }
            : {}),
        });
        ctx.auditLogged = true;

        memoryLogger.warn(
          `流式请求结束(失败终态): ${duration}ms | tokens: ${resumeFailureTokenCount.totalTokens} | ` +
            `${resumeFailure.message} | 信号: ${resumeFailure.source}`,
          "Proxy",
        );
        return;
      }
    }

    const tokenCount = await calculateTokensIfNeeded(
      tokenUsage.streamResumed ? 0 : tokenUsage.totalTokens,
      request.body,
      undefined,
      tokenUsage.streamChunks,
      tokenUsage.streamResumed ? undefined : tokenUsage.promptTokens,
      tokenUsage.streamResumed ? undefined : tokenUsage.completionTokens,
      // 续传估算必须完整：已交付输出不能只依赖被 256KiB 录制上限截断的
      // 磁带，传入完整已交付文本（clientText 全量）用真实分词器计数
      //（F2）。非续传路径不传，行为不变（上游 usage 优先）。
      tokenUsage.streamResumed ? tokenUsage.deliveredOutputText : undefined,
    );

    if (tokenUsage?.streamResumed) {
      // 诚实续传估算的显式留痕：续写行没有可合并的上游 usage（原始段 usage
      // 从未到达，续写段 usage 只覆盖重发的 prompt），这里的 tokens 是网关
      // 估算 —— 原客户端 prompt 计一次 + 完整已交付文本 —— 不等于上游
      // 真实花费。
      memoryLogger.info(
        `断点续传计费(网关估算): prompt=${tokenCount.promptTokens} completion=${tokenCount.completionTokens} | ` +
          `attempts: ${tokenUsage.streamResumeAttempts ?? 1} | 非上游真实用量`,
        "Proxy",
      );
    }

    circuitBreaker.recordSuccess(circuitBreakerKey);

    memoryLogger.info(
      `流式请求完成: ${duration}ms | tokens: ${tokenCount.totalTokens}`,
      "Proxy",
    );

    const shouldLogBody = shouldLogRequestBody(virtualKey);

    const fullRequestBody = buildRequestBodyForLogging(
      request.body,
      modelAttributes,
      shouldLogBody,
    );
    const truncatedRequest = shouldLogBody
      ? truncateRequestBody(fullRequestBody)
      : undefined;
    const truncatedResponse = shouldLogBody
      ? isResponsesApi
        ? accumulateResponsesStream(tokenUsage.streamChunks)
        : accumulateStreamResponse(tokenUsage.streamChunks)
      : undefined;

    logApiRequestAsync({
      request,
      virtualKey,
      providerId,
      model: getModelForLogging(request.body, currentModel),
      tokenCount,
      status: "success",
      routeLogId: modelResult?.routeInfo?.logId ?? undefined,
      routeTier: modelResult?.routeInfo?.tier ?? undefined,
      responseTime: duration,
      tffbMs: tokenUsage.tffbMs,
      truncatedRequest,
      truncatedResponse,
      cacheHit: 0,
      cachedTokens: tokenUsage.cachedTokens,
      compressionStats,
      ip: streamRequestIp,
      userAgent: streamRequestUserAgent,
      piiMaskedCount,
      streamResume: tokenUsage.streamResumed
        ? {
            attempts: tokenUsage.streamResumeAttempts ?? 1,
            chars: tokenUsage.streamResumeChars ?? 0,
          }
        : undefined,
    });
    ctx.auditLogged = true;

    // Broadcast full, untruncated event to debug WebSocket clients when debug mode is active
    if (debugModeService.isActive()) {
      try {
        debugModeService.broadcast({
          type: "api_request",
          id: nanoid(),
          timestamp: Date.now(),
          protocol: isResponsesApi ? "openai-responses" : "openai",
          method: request.method,
          path,
          stream: true,
          success: true,
          statusCode: 200,
          streamResumed: tokenUsage.streamResumed === true,
          fromCache: false,
          virtualKeyId: virtualKey.id,
          virtualKeyName: (virtualKey as any).name,
          providerId,
          model: getModelForLogging(request.body, currentModel),
          durationMs: duration,
          requestBody: fullRequestBody,
          // For stream we forward raw chunks to keep all content
          responseBody: tokenUsage.streamChunks,
          requestHeaders: request.headers,
        });
      } catch (_e) {
        memoryLogger.debug(
          `Debug broadcast failed: ${(_e as Error)?.message || _e}`,
          "Proxy",
        );
      }
    }

    return;
  } catch (streamError: any) {
    const duration = Date.now() - startTime;

    // Client abort (unified api_requests logging): exactly one error row, no
    // breaker verdict and no smart-routing retry — the client is gone. The
    // abort signal is driven exclusively by the client-close listener here.
    if (isClientAbort(streamError, abortController.signal, reply.raw.destroyed)) {
      memoryLogger.info("流式请求被客户端取消", "Proxy");

      const abortShouldLogBody = shouldLogRequestBody(virtualKey);
      const abortFullRequestBody = buildRequestBodyForLogging(
        request.body,
        modelAttributes,
        abortShouldLogBody,
      );
      const abortTokenCount = await calculateTokensIfNeeded(0, request.body);

      logApiRequestAsync({
        request,
        virtualKey,
        providerId,
        model: getModelForLogging(request.body, currentModel),
        tokenCount: abortTokenCount,
        status: "error",
        responseTime: duration,
        errorMessage: CLIENT_ABORTED_MESSAGE,
        truncatedRequest: abortShouldLogBody
          ? truncateRequestBody(abortFullRequestBody)
          : undefined,
        cacheHit: 0,
        compressionStats,
        ip: streamRequestIp,
        userAgent: streamRequestUserAgent,
        piiMaskedCount,
      });
      ctx.auditLogged = true;
      return;
    }

    circuitBreaker.recordFailure(circuitBreakerKey, streamError);

    memoryLogger.error(`流式请求失败: ${streamError.message}`, "Proxy", {
      error: streamError.stack,
    });

    const statusForRetry = (streamError?.statusCode ||
      streamError?.status ||
      500) as number;
    try {
      const { shouldRetrySmartRouting } = await import("../proxy/routing.js");
      if (
        modelResult?.canRetry &&
        virtualKeyValueParam &&
        shouldRetrySmartRouting(statusForRetry) &&
        !reply.sent &&
        !reply.raw.headersSent
      ) {
        const { handleStreamRetry } = await import("../proxy/retry-handler.js");
        const retried = await handleStreamRetry(
          request,
          reply,
          statusForRetry,
          {
            virtualKey,
            virtualKeyValue: virtualKeyValueParam,
            vkDisplay,
            modelResult,
            currentModel,
            compressionStats,
            startTime,
            isResponsesApi,
            entrypointProtocol: "openai",
            retryBodySnapshot: ctx.retryBodySnapshot,
          },
        );
        if (retried) {
          return;
        }
      }
    } catch (retryError: any) {
      memoryLogger.debug(
        `Stream retry dispatch failed: ${retryError?.message || retryError}`,
        "Proxy",
      );
    }

    const shouldLogBody = shouldLogRequestBody(virtualKey);

    const fullRequestBody = buildRequestBodyForLogging(
      request.body,
      modelAttributes,
      shouldLogBody,
    );
    const truncatedRequest = shouldLogBody
      ? truncateRequestBody(fullRequestBody)
      : undefined;

    const tokenCount = await calculateTokensIfNeeded(0, request.body);

    logApiRequestAsync({
      request,
      virtualKey,
      providerId,
      model: getModelForLogging(request.body, currentModel),
      tokenCount,
      status: "error",
      responseTime: duration,
      errorMessage: streamError.message,
      truncatedRequest,
      cacheHit: 0,
      compressionStats,
      ip: streamRequestIp,
      userAgent: streamRequestUserAgent,
      piiMaskedCount,
    });
    ctx.auditLogged = true;

    if (debugModeService.isActive()) {
      try {
        debugModeService.broadcast({
          type: "api_request",
          id: nanoid(),
          timestamp: Date.now(),
          protocol: isResponsesApi ? "openai-responses" : "openai",
          method: request.method,
          path,
          stream: true,
          success: false,
          statusCode: statusForRetry || 500,
          fromCache: false,
          virtualKeyId: virtualKey.id,
          virtualKeyName: (virtualKey as any).name,
          providerId,
          model: getModelForLogging(request.body, currentModel),
          durationMs: duration,
          requestBody: fullRequestBody,
          error: streamError.message,
          requestHeaders: request.headers,
        });
      } catch (_e) {
        memoryLogger.debug(
          `Debug broadcast failed: ${(_e as Error)?.message || _e}`,
          "Proxy",
        );
      }
    }

    const errorPayload = streamError?.errorResponse || {
      error: {
        message: streamError?.message || "Stream request failed",
        type: "api_error",
        param: null,
        code: "stream_error",
      },
    };

    if (!reply.raw.headersSent && !reply.sent) {
      const finalStatus = statusForRetry || 500;
      reply.raw.writeHead(finalStatus, {
        "Content-Type": "application/json",
        ...streamError?.retryHeaders,
      });
      reply.raw.write(JSON.stringify(errorPayload));
      reply.raw.end();
    } else if (
      isResponsesApi &&
      protocolConfig.upstreamTransport === "websocket" &&
      reply.raw.writableNeedDrain
    ) {
      // The failure was audited above; an error frame would only queue behind blocked output.
      closedByGateway = true;
      reply.raw.destroy();
    } else if (!reply.raw.writableEnded) {
      try {
        reply.raw.write(
          `event: error\ndata: ${JSON.stringify(errorPayload)}\n\n`,
        );
      } catch (_e) {
        memoryLogger.debug(
          `Failed to write SSE error event: ${(_e as Error)?.message || _e}`,
          "Proxy",
        );
      }
      reply.raw.end();
    }

    return;
  }
}

interface NonStreamCacheHitArgs {
  request: FastifyRequest;
  reply: FastifyReply;
  startTime: number;
  virtualKey: any;
  /** Undefined on an early hit, where model resolution was skipped entirely. */
  providerId?: string;
  currentModel?: any;
  modelAttributes?: any;
  compressionStats?: { originalTokens: number; savedTokens: number };
  cached: { response: any; headers: Record<string, string>; quotaModel?: string };
  /** Present when a retry re-entry found the entry filled by another request. */
  retryLock?: { key: string; owner: string };
  ip: string;
  userAgent: string;
  /**
   * Exactly-once audit guard shared with the dispatching handler's context:
   * marked as soon as the cache-hit audit row below is written, so a late
   * reply.send failure cannot produce a second row via the outer catch.
   */
  auditState?: { auditLogged?: boolean };
  /** Difficulty-routing facts when the hit came after model resolution. */
  routeInfo?: import("../../services/expert-router/exposure.js").ExpertRouteInfo | null;
  providerName?: string | null;
}

/** Serve a non-stream response from the cache. Shared by the early hit path
 *  (afterAuth, before routing) and the in-handler hit path (incl. retry re-entry). */
async function sendNonStreamCacheHit(
  args: NonStreamCacheHitArgs,
): Promise<unknown> {
  const {
    request,
    reply,
    startTime,
    virtualKey,
    providerId,
    currentModel,
    modelAttributes,
    compressionStats,
    cached,
    retryLock,
    ip,
    userAgent,
    auditState,
  } = args;

  if (retryLock) {
    releaseCacheLock(retryLock.key, retryLock.owner);
  }
  reply.headers({
    ...cached.headers,
    "X-Cache-Status": "HIT",
  });
  reply.code(200);

  // Route exposure headers: cache hits report source=cache; the
  // upstream model comes from the cached response body itself.
  applyRouteHeaders(reply, {
    routeInfo: args.routeInfo ?? null,
    upstreamModel: cached.response?.model ?? null,
    routeSourceOverride: "cache",
    fallbackRoutedModel: (request.body as any)?.model,
    providerName: args.providerName ?? null,
  });
  if (
    cached.response &&
    typeof cached.response === "object" &&
    typeof cached.response.model === "string"
  ) {
    const modelForClient = modelFieldForClient(
      cached.response.model,
      args.routeInfo ?? null,
    );
    if (modelForClient) cached.response.model = modelForClient;
  }

  // 在返回与记录前净化缓存响应，去除上游调试 instructions 字段
  let cachedResponseForClient: any = cached.response;
  try {
    stripFieldRecursively(cachedResponseForClient, "instructions");
  } catch (_e) {
    memoryLogger.debug(
      `Strip cached instructions failed: ${(_e as Error)?.message || _e}`,
      "Proxy",
    );
  }

  const duration = Date.now() - startTime;
  const shouldLogBody = shouldLogRequestBody(virtualKey);

  const fullRequestBody = buildRequestBodyForLogging(
    request.body,
    modelAttributes,
    shouldLogBody,
  );
  const truncatedRequest = shouldLogBody
    ? truncateRequestBody(fullRequestBody)
    : undefined;
  const truncatedResponse = shouldLogBody
    ? truncateResponseBody(cachedResponseForClient)
    : undefined;

  // 使用统一归一化解析 usage，兼容 Responses 与 Chat Completions
  const normCached = normalizeUsageCounts(cached.response?.usage);
  const tokenCount = await calculateTokensIfNeeded(
    normCached.totalTokens,
    request.body,
    cached.response,
    undefined,
    normCached.promptTokens,
    normCached.completionTokens,
  );

  logApiRequestAsync({
    virtualKey,
    providerId,
    model: getModelForLogging(request.body, currentModel),
    quotaModel: cached.quotaModel,
    tokenCount,
    status: "success",
    routeLogId: args.routeInfo?.logId ?? undefined,
    routeTier: args.routeInfo?.tier ?? undefined,
    responseTime: duration,
    truncatedRequest,
    truncatedResponse,
    cacheHit: 1,
    cachedTokens: normCached.cachedTokens,
    request,
    compressionStats,
    ip,
    userAgent,
    piiMaskedCount: 0,
  });
  if (auditState) {
    auditState.auditLogged = true;
  }

  memoryLogger.info(
    `请求完成: 200 | ${duration}ms | tokens: ${tokenCount.totalTokens} | 缓存命中`,
    "Proxy",
  );

  return reply.send(cachedResponseForClient);
}

export async function handleNonStreamRequest(ctx: ProxyRequestContext) {
  const {
    request,
    reply,
    protocolConfig,
    path,
    virtualKey,
    providerId,
    startTime,
    compressionStats,
    currentModel,
    modelResult,
    virtualKeyValue: virtualKeyValueParam,
    modelAttributes: modelAttributesParam,
  } = ctx;

  let fromCache = false;
  const modelAttributes =
    modelAttributesParam ?? parseModelAttributes(currentModel);
  const isEmbeddingsRequest = isEmbeddingsPath(path);
  const isResponsesCompactRequest = isResponsesCompactPath(path);
  const isResponsesRequest = isResponsesApiPath(path) && !isResponsesCompactRequest;
  const bypassGatewayCache = shouldBypassGatewayCache(path) || isResponsesRequest;
  const nonStreamRequestUserAgent = getRequestUserAgent(request);

  // Advertise the enforced completion cap (serving cap of this model) on all
  // non-stream responses, including cache hits.
  if (ctx.effectiveMaxCompletionTokens !== undefined) {
    reply.header(
      "X-Max-Completion-Tokens",
      String(ctx.effectiveMaxCompletionTokens),
    );
  }
  const nonStreamRequestIp = extractIp(request);
  const forwardedHeaders = requestHeaderForwardingService.buildForwardedHeaders(
    request.headers as any,
  );

  const vkDisplay = computeVkDisplay(virtualKey);
  const virtualKeyValue = virtualKeyValueParam || virtualKey.key_value;
  const circuitBreakerKey = modelResult?.circuitBreakerKey || providerId;

  // Images API non-stream branch (bypasses cache and token counting)
  if (isImagesPath(path)) {
    const normalizedPath = path.toLowerCase();
    const isGenerations = normalizedPath.includes("/images/generations");

    if (!isGenerations) {
      return reply.code(400).send({
        error: {
          message:
            "Images edits and variations are not supported in this phase. Only image generation is supported.",
          type: "invalid_request_error",
          param: null,
          code: "images_multipart_not_supported",
        },
      });
    }

    const contentType = String(
      request.headers["content-type"] || "",
    ).toLowerCase();
    if (!contentType.includes("application/json")) {
      return reply.code(415).send({
        error: {
          message:
            "Unsupported content type for image generation. Only application/json is supported.",
          type: "invalid_request_error",
          param: "content-type",
          code: "unsupported_images_content_type",
        },
      });
    }

    const abortController = new AbortController();
    // reply.raw 'close' with the writableEnded guard isolates real client
    // disconnects; request.raw 'close' also fires on body completion.
    reply.raw.on("close", () => {
      if (!reply.raw.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const requestBody = { ...((request.body as any) || {}) };
      if (protocolConfig.model) {
        requestBody.model = protocolConfig.model;
      }

      const response = await makeImageGenerationProxyRequest(
        protocolConfig,
        path,
        requestBody,
        forwardedHeaders,
        abortController.signal,
      );

      const responseHeaders = filterResponseHeaders(response.headers);
      reply.headers(responseHeaders);
      reply.code(response.statusCode);

      const isSuccess = response.statusCode >= 200 && response.statusCode < 300;
      const duration = Date.now() - startTime;

      if (!isSuccess) {
        circuitBreaker.recordFailure(
          circuitBreakerKey,
          httpFailureError(response.statusCode),
        );
      } else {
        circuitBreaker.recordSuccess(circuitBreakerKey);
      }

      // Some upstream channels silently drop `size` and return model-chosen
      // dimensions; surface the mismatch instead of passing it through quietly.
      if (isSuccess && response.body && typeof response.body === "object") {
        const sizeMismatch = detectImageSizeMismatch(
          (requestBody as any)?.size,
          (response.body as any)?.data,
        );
        if (sizeMismatch) {
          (response.body as any).size_mismatch = sizeMismatch;
          memoryLogger.warn(
            `Image size mismatch: requested ${sizeMismatch.requested}, upstream returned ${sizeMismatch.actual} | model: ${protocolConfig.model}`,
            "Proxy",
          );
        }
      }

      const shouldLogBody = shouldLogRequestBody(virtualKey);
      const truncatedRequest = shouldLogBody
        ? truncateRequestBody(requestBody)
        : undefined;
      const truncatedResponse = shouldLogBody
        ? truncateResponseBody(response.body)
        : undefined;

      logApiRequestAsync({
        virtualKey,
        providerId,
        model: protocolConfig.model,
        tokenCount: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        status: isSuccess ? "success" : "error",
        responseTime: duration,
        errorMessage: isSuccess
          ? undefined
          : (typeof response.body === "string"
              ? response.body
              : JSON.stringify(response.body)
            ).substring(0, 500),
        request,
        truncatedRequest,
        truncatedResponse,
        cacheHit: 0,
        ip: nonStreamRequestIp,
        userAgent: nonStreamRequestUserAgent,
        piiMaskedCount: 0,
      });
      ctx.auditLogged = true;

      memoryLogger.info(
        `Image generation ${isSuccess ? "complete" : "failed"}: ${response.statusCode} | ${duration}ms | model: ${protocolConfig.model}`,
        "Proxy",
      );

      return reply.send(response.body);
    } catch (error: any) {
      const duration = Date.now() - startTime;

      if (abortController.signal.aborted) {
        memoryLogger.info(
          "Image generation request cancelled by client",
          "Proxy",
        );
        // Unified abort semantics: the client is gone, but the consumed attempt
        // still gets exactly one error row; no breaker verdict, no retry.
        // A row already written before reply.send threw must not be doubled.
        if (ctx.auditLogged) {
          return;
        }
        logApiRequestAsync({
          virtualKey,
          providerId,
          model: protocolConfig.model,
          tokenCount: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          status: "error",
          responseTime: duration,
          errorMessage: CLIENT_ABORTED_MESSAGE,
          cacheHit: 0,
          request,
          ip: nonStreamRequestIp,
          userAgent: nonStreamRequestUserAgent,
          piiMaskedCount: 0,
        });
        ctx.auditLogged = true;
        return;
      }

      memoryLogger.error(
        `Image generation proxy failed: ${error.message}`,
        "Proxy",
        { error: error.stack },
      );

      const shouldLogBody = shouldLogRequestBody(virtualKey);
      const truncatedRequest = shouldLogBody
        ? truncateRequestBody(request.body)
        : undefined;

      logApiRequestAsync({
        virtualKey,
        providerId,
        model: protocolConfig.model,
        tokenCount: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        status: "error",
        responseTime: duration,
        errorMessage: error.message,
        truncatedRequest,
        request,
        cacheHit: 0,
        ip: nonStreamRequestIp,
        userAgent: nonStreamRequestUserAgent,
        piiMaskedCount: 0,
      });

      if (!reply.sent) {
        return reply.code(500).send({
          error: {
            message: error.message || "Image generation proxy failed",
            type: "internal_error",
            param: null,
            code: "proxy_error",
          },
        });
      }
      return;
    }
  }

  // Use the logical key computed from the pristine client body (afterAuth) —
  // request.body may already carry routing-target mutations by this point.
  let cacheResult =
    ctx.logicalCacheKey != null
      ? checkCacheWithKey(virtualKey, ctx.logicalCacheKey)
      : checkCache(
          virtualKey,
          false, // isStreamRequest — always false in the non-stream path
          bypassGatewayCache,
          request.body,
          vkDisplay,
        );

  // Cache coalescing (single-flight lite): when another identical request is
  // filling this cache entry, wait for it instead of stampeding the provider.
  let cacheLockKey: string | undefined;
  let cacheLockOwner: string | undefined;
  if (!cacheResult.cached && cacheResult.shouldCache && cacheResult.cacheKey) {
    if (ctx.cacheLockKey === cacheResult.cacheKey && ctx.cacheLockOwner) {
      // Smart-routing retry re-entry of the lock-holding request.
      cacheLockKey = ctx.cacheLockKey;
      cacheLockOwner = ctx.cacheLockOwner;
    } else {
      let owner = tryAcquireCacheLock(cacheResult.cacheKey);
      if (!owner) {
        const outcome = await waitForCacheFill(cacheResult.cacheKey);
        if (outcome === "filled") {
          cacheResult =
            ctx.logicalCacheKey != null
              ? checkCacheWithKey(virtualKey, ctx.logicalCacheKey)
              : checkCache(
                  virtualKey,
                  false,
                  bypassGatewayCache,
                  request.body,
                  vkDisplay,
                );
        } else if (outcome === "released") {
          owner = tryAcquireCacheLock(cacheResult.cacheKey);
        }
        // 'timeout': proceed unlocked — same behavior as before the lock existed.
      }
      if (owner) {
        // cacheKey was truthy at the outer guard; TS loses the narrowing across the await.
        cacheLockKey = cacheResult.cacheKey!;
        cacheLockOwner = owner;
        ctx.cacheLockKey = cacheLockKey;
        ctx.cacheLockOwner = cacheLockOwner;
      }
    }
  }

  if (cacheResult.cached) {
    fromCache = true;
    return await sendNonStreamCacheHit({
      request,
      reply,
      startTime,
      virtualKey,
      providerId,
      providerName: ctx.providerName,
      currentModel,
      modelAttributes,
      compressionStats,
      cached: cacheResult.cached,
      routeInfo: modelResult?.routeInfo ?? null,
      retryLock:
        cacheLockKey && cacheLockOwner
          ? { key: cacheLockKey, owner: cacheLockOwner }
          : undefined,
      ip: nonStreamRequestIp,
      userAgent: nonStreamRequestUserAgent,
      auditState: ctx,
    });
  }

  const abortController = new AbortController();
  // request.raw 'close' fires on body completion in Node 22; only a socket
  // closing before the reply finished writing is a real client disconnect.
  reply.raw.on("close", () => {
    if (!reply.raw.writableEnded) {
      abortController.abort();
    }
  });
  let response: any;
  let piiResult: { applied: boolean; context: any; maskedCount: number } = {
    applied: false,
    context: null,
    maskedCount: 0,
  };

  if (isResponsesCompactRequest) {
    const piiEnabled = shouldApplyPiiProtection(
      path,
      protocolConfig,
      true,
      false,
      virtualKey,
    );
    piiResult = piiEnabled
      ? maskRequestBodyInPlace(request.body, true)
      : { applied: false, context: null, maskedCount: 0 };
    const input = (request.body as any)?.input;

    const options: any = {
      ...(request.body as any),
      __forwardedHeaders: forwardedHeaders,
    };
    delete options.input;
    delete options.model;
    delete options.stream;

    if (piiResult.context) {
      options.__pii = piiResult.context;
      memoryLogger.debug(
        `PII protection masked ${piiResult.maskedCount} items for Responses compact request`,
        "PII",
      );
    }

    response = await makeHttpRequest(
      protocolConfig,
      [],
      options,
      false,
      input,
      false,
      abortController.signal,
      true,
    );

    if (piiResult.context) {
      (response as any).__piiContext = piiResult.context;
    }
  } else if (isResponsesRequest) {
    const piiEnabled = shouldApplyPiiProtection(
      path, protocolConfig, true, false, virtualKey,
    );
    piiResult = piiEnabled
      ? maskRequestBodyInPlace(request.body, true)
      : { applied: false, context: null, maskedCount: 0 };
    const options = buildResponsesOptions(request.body as any, true);
    if (modelResult?.forcedReasoningEffort) {
      const reasoning = options.reasoning;
      options.reasoning = {
        ...(reasoning && typeof reasoning === "object" ? reasoning : {}),
        effort: modelResult.forcedReasoningEffort,
      };
    }
    options.__forwardedHeaders = forwardedHeaders;
    if (piiResult.context) options.__pii = piiResult.context;
    response = await makeHttpRequest(
      protocolConfig, [], options, false, (request.body as any)?.input,
      true, abortController.signal,
    );
  } else if (isEmbeddingsRequest) {
    const messages = (request.body as any)?.messages || [];
    const options = {
      encoding_format: (request.body as any)?.encoding_format,
      dimensions: (request.body as any)?.dimensions,
      user: (request.body as any)?.user,
    };
    (options as any).__forwardedHeaders = forwardedHeaders;
    const input = (request.body as any)?.input;

    response = await makeHttpRequest(
      protocolConfig,
      messages,
      options,
      true,
      input,
      false,
      abortController.signal,
    );
  } else {
    const messages = (request.body as any)?.messages || [];

    // PII protection: only apply after cache miss so cache key is derived from the original request.
    // User requirement: only apply for OpenAI Chat Completions.
    const piiEnabled = shouldApplyPiiProtection(
      path,
      protocolConfig,
      false,
      false,
      virtualKey,
    );
    piiResult = piiEnabled
      ? maskRequestBodyInPlace(request.body, true)
      : { applied: false, context: null, maskedCount: 0 };

    const options: any = buildChatCompletionBaseOptions(request.body as any);

    // 模型名后缀解析的强制 reasoning_effort，覆盖客户端传入的值
    if (modelResult?.forcedReasoningEffort) {
      options.reasoning_effort = modelResult.forcedReasoningEffort;
      options.__skipErrorNormalization = true;
    }

    options.__forwardedHeaders = forwardedHeaders;

    if (piiResult.context) {
      options.__pii = piiResult.context;
      memoryLogger.debug(
        `PII protection masked ${piiResult.maskedCount} items for non-stream request`,
        "PII",
      );
    }

    applyGeminiNativeFields(options, request.body as any);

    response = await makeHttpRequest(
      protocolConfig,
      messages,
      options,
      false,
      undefined,
      false,
      abortController.signal,
    );
  }

  // Client abort (unified api_requests logging): the client socket closed
  // before the upstream answered. Write exactly one error row before any
  // breaker verdict or smart-routing retry dispatch — the client is gone.
  if (abortController.signal.aborted && !ctx.auditLogged) {
    const abortShouldLogBody = shouldLogRequestBody(virtualKey);
    logApiRequestAsync({
      virtualKey,
      providerId,
      model: getModelForLogging(request.body, currentModel),
      tokenCount: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      status: "error",
      responseTime: Date.now() - startTime,
      errorMessage: CLIENT_ABORTED_MESSAGE,
      truncatedRequest: abortShouldLogBody
        ? truncateRequestBody(request.body)
        : undefined,
      cacheHit: fromCache ? 1 : 0,
      ip: nonStreamRequestIp,
      userAgent: nonStreamRequestUserAgent,
      piiMaskedCount: piiResult.maskedCount,
      request,
    });
    ctx.auditLogged = true;
    if (cacheLockKey && cacheLockOwner) {
      releaseCacheLock(cacheLockKey, cacheLockOwner);
    }
    memoryLogger.info("OpenAI 非流式请求被取消（客户端断开）", "Proxy");
    return;
  }

  const responseHeaders = filterResponseHeaders(response.headers, true);

  reply.headers(responseHeaders);
  reply.code(response.statusCode);

  let responseData: any;
  const responseBody = response.body;

  const contentType = String(
    response.headers["content-type"] || "",
  ).toLowerCase();

  if (typeof responseBody === "string") {
    const parsed = parseResponseBody(responseBody, contentType);
    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed as any).__send === true &&
      typeof (parsed as any).__raw === "string"
    ) {
      // Raw passthroughs are never cached — free waiters to take over.
      if (cacheLockKey && cacheLockOwner)
        releaseCacheLock(cacheLockKey, cacheLockOwner);
      reply.header("Content-Type", contentType || "text/plain");
      return reply.send(parsed.__raw);
    }
    responseData = parsed;
  } else {
    responseData = responseBody ?? {
      error: { message: "Empty response body" },
    };
    const rawResponseBody = JSON.stringify(responseData);
    const truncatedResponseText =
      rawResponseBody.length > 500
        ? `${rawResponseBody.substring(0, 500)}... (total length: ${rawResponseBody.length} chars)`
        : rawResponseBody;
    memoryLogger.debug(`Raw response body: ${truncatedResponseText}`, "Proxy");
  }

  try {
    if (!isResponsesApiPath(path)) {
      try {
        stripFieldRecursively(responseData, "instructions");
      } catch (_e) {
        memoryLogger.debug(
          `Strip instructions failed: ${(_e as Error)?.message || _e}`,
          "Proxy",
        );
      }
    }

    const piiContext = piiResult?.context || (response as any)?.__piiContext;
    if (piiContext) {
      try {
        restoreResponseBodyInPlace(responseData, piiContext);
      } catch (e: any) {
        memoryLogger.error(`PII restore failed: ${e.message}`, "Proxy");
      }
    }

    const responseDataStr = JSON.stringify(responseData);
    let logMessage = "";

    if (responseDataStr.length > 1000) {
      const summary = {
        id: responseData.id,
        model: responseData.model,
        choices_count: responseData.choices?.length || 0,
        first_message_preview:
          responseData.choices?.[0]?.message?.content?.substring(0, 100),
        usage: responseData.usage,
        total_length: responseDataStr.length,
      };
      logMessage = `Response summary: ${JSON.stringify(summary)}`;
    } else {
      logMessage = `Full response: ${responseDataStr}`;
    }

    memoryLogger.debug(logMessage, "Proxy");
  } catch (postProcessError) {
    memoryLogger.error(
      `Response post-process failed: ${postProcessError}`,
      "Proxy",
    );
  }
  const duration = Date.now() - startTime;
  const payloadUnusable =
    response.statusCode >= 200 &&
    response.statusCode < 300 &&
    !(isResponsesRequest && responseData?.object === "response") &&
    isUnusableUpstreamPayload(responseData);
  const outcomeStatus = payloadUnusable ? 502 : response.statusCode;
  if (payloadUnusable) {
    reply.code(502);
  }
  const isSuccess = outcomeStatus >= 200 && outcomeStatus < 300 &&
    !(isResponsesRequest && responseData?.object === "response" && responseData.status === "failed");

  const shouldLogBody = shouldLogRequestBody(virtualKey);

  const fullRequestBody = buildRequestBodyForLogging(
    request.body,
    modelAttributes,
    shouldLogBody,
  );
  const truncatedRequest = shouldLogBody
    ? truncateRequestBody(fullRequestBody)
    : undefined;
  const truncatedResponse = shouldLogBody
    ? truncateResponseBody(responseData)
    : undefined;

  // 统一归一化解析 usage，兼容两种协议字段
  const norm = normalizeUsageCounts(responseData?.usage);
  const tokenCount = await calculateTokensIfNeeded(
    norm.totalTokens,
    request.body,
    responseData,
    undefined,
    norm.promptTokens,
    norm.completionTokens,
  );

  // A retry-eligible failure means this target definitively failed: record the
  // circuit-breaker failure and audit the failed attempt BEFORE dispatching the
  // retry. Previously a successful retry returned early and skipped both, and an
  // awaited audit could alter delivery. Both are now done up front; the audit is
  // fire-and-forget so an observability outage cannot change the outcome.
  let failedAttemptAccountedFor = false;
  if (!isSuccess && modelResult && virtualKeyValue) {
    const { shouldRetrySmartRouting } = await import("../proxy/routing.js");
    if (modelResult.canRetry && shouldRetrySmartRouting(outcomeStatus)) {
      memoryLogger.info(
        `智能路由重试: 检测到失败 (${outcomeStatus})，尝试下一个目标`,
        "Proxy",
      );

      circuitBreaker.recordFailure(
        circuitBreakerKey,
        httpFailureError(outcomeStatus),
      );
      logApiRequestAsync({
        virtualKey,
        providerId,
        model: getModelForLogging(request.body, currentModel),
        tokenCount,
        status: "error",
        responseTime: duration,
        errorMessage: JSON.stringify(responseData),
        truncatedRequest,
        truncatedResponse,
        cacheHit: fromCache ? 1 : 0,
        cachedTokens: norm.cachedTokens,
        compressionStats,
        ip: nonStreamRequestIp,
        userAgent: nonStreamRequestUserAgent,
        piiMaskedCount: piiResult?.maskedCount || 0,
        request,
      });
      ctx.auditLogged = true;
      failedAttemptAccountedFor = true;

      const { handleNonStreamRetry } =
        await import("../proxy/retry-handler.js");
      const retried = await handleNonStreamRetry(
        request,
        reply,
        outcomeStatus,
        {
          virtualKey,
          virtualKeyValue,
          vkDisplay,
          modelResult,
          currentModel,
          compressionStats,
          startTime,
          entrypointProtocol: "openai",
          retryBodySnapshot: ctx.retryBodySnapshot,
          logicalCacheKey: ctx.logicalCacheKey,
          cacheLockKey: cacheLockKey || undefined,
          cacheLockOwner: cacheLockOwner || undefined,
        },
      );

      if (retried) {
        return;
      }

      memoryLogger.warn(`智能路由重试失败: 没有更多可用目标`, "Proxy");
    }
  }

  // Developer debug mode: send full event (no truncation) to WS clients
  if (debugModeService.isActive()) {
    try {
      debugModeService.broadcast({
        type: "api_request",
        id: nanoid(),
        timestamp: Date.now(),
        protocol: "openai",
        method: request.method,
        path,
        stream: false,
        success: isSuccess,
        statusCode: outcomeStatus,
        fromCache,
        virtualKeyId: virtualKey.id,
        virtualKeyName: (virtualKey as any).name,
        providerId,
        model: getModelForLogging(request.body, currentModel),
        durationMs: duration,
        requestBody: fullRequestBody,
        responseBody: responseData,
        error: isSuccess ? undefined : JSON.stringify(responseData),
        requestHeaders: request.headers,
      });
    } catch (_e) {
      memoryLogger.debug(
        `Debug broadcast failed: ${(_e as Error)?.message || _e}`,
        "Proxy",
      );
    }
  }

  // Audit the final outcome exactly once: the failed attempt was already audited
  // above when a retry was dispatched, so only log here when no retry occurred.
  if (!failedAttemptAccountedFor) {
    logApiRequestAsync({
      request,
      virtualKey,
      providerId,
      model: getModelForLogging(request.body, currentModel),
      tokenCount,
      status: isSuccess ? "success" : "error",
      routeLogId: modelResult?.routeInfo?.logId ?? undefined,
      routeTier: modelResult?.routeInfo?.tier ?? undefined,
      responseTime: duration,
      errorMessage: isSuccess ? undefined : JSON.stringify(responseData),
      truncatedRequest,
      truncatedResponse,
      cacheHit: fromCache ? 1 : 0,
      cachedTokens: norm.cachedTokens,
      compressionStats,
      ip: nonStreamRequestIp,
      userAgent: nonStreamRequestUserAgent,
      piiMaskedCount: piiResult?.maskedCount || 0,
    });
    ctx.auditLogged = true;
  }

  if (isSuccess) {
    circuitBreaker.recordSuccess(circuitBreakerKey);

    setCacheIfNeeded(
      cacheResult.cacheKey,
      cacheResult.shouldCache,
      fromCache,
      responseData,
      responseHeaders,
      currentQuotaModel(),
    );

    if (cacheResult.cacheKey && cacheResult.shouldCache && !fromCache) {
      reply.header("X-Cache-Status", "MISS");
    }

    const cacheStatus = getCacheStatus(fromCache, cacheResult.shouldCache);
    memoryLogger.info(
      `请求完成: ${response.statusCode} | ${duration}ms | tokens: ${tokenCount.totalTokens} | ${cacheStatus}`,
      "Proxy",
    );
  } else {
    // The breaker failure was already recorded before the retry dispatch when one
    // was attempted; only record it here when no retry-eligible failure path ran.
    if (!failedAttemptAccountedFor) {
      circuitBreaker.recordFailure(
        circuitBreakerKey,
        httpFailureError(outcomeStatus),
      );
    }

    const errorStr = JSON.stringify(responseData);
    const truncatedError =
      errorStr.length > 500
        ? `${errorStr.substring(0, 500)}... (total length: ${errorStr.length} chars)`
        : errorStr;
    memoryLogger.error(
      `请求失败: ${outcomeStatus} | ${duration}ms | error: ${truncatedError}`,
      "Proxy",
    );
  }

  // Route exposure headers + body model field: applied at the final
  // send point so any smart-routing retry has already settled the body model.
  applyRouteHeaders(reply, {
    routeInfo: modelResult?.routeInfo,
    upstreamModel: protocolConfig?.model ?? (request.body as any)?.model,
    providerName: ctx.providerName,
  });
  if (
    responseData &&
    typeof responseData === "object" &&
    typeof responseData.model === "string"
  ) {
    const modelForClient = modelFieldForClient(
      responseData.model,
      modelResult?.routeInfo,
    );
    if (modelForClient) responseData.model = modelForClient;
  }

  reply.header("Content-Type", "application/json");
  if (response.retryHeaders) reply.headers(response.retryHeaders);

  memoryLogger.debug(
    `Response structure sent to client: ${JSON.stringify({
      has_id: !!responseData.id,
      has_object: !!responseData.object,
      object_value: responseData.object,
      has_choices: !!responseData.choices,
      choices_length: responseData.choices?.length,
      has_message: !!responseData.choices?.[0]?.message,
      message_role: responseData.choices?.[0]?.message?.role,
      message_content_length:
        responseData.choices?.[0]?.message?.content?.length,
      has_reasoning_content:
        !!responseData.choices?.[0]?.message?.reasoning_content,
      reasoning_content_length:
        responseData.choices?.[0]?.message?.reasoning_content?.length,
      has_thinking_blocks:
        !!responseData.choices?.[0]?.message?.thinking_blocks,
      thinking_blocks_count:
        responseData.choices?.[0]?.message?.thinking_blocks?.length,
      has_tool_calls: !!responseData.choices?.[0]?.message?.tool_calls,
      tool_calls_length: responseData.choices?.[0]?.message?.tool_calls?.length,
      has_usage: !!responseData.usage,
      usage: responseData.usage,
    })}`,
    "Proxy",
  );

  if (cacheLockKey && cacheLockOwner) {
    releaseCacheLock(cacheLockKey, cacheLockOwner);
  }

  return reply.send(responseData);
}
