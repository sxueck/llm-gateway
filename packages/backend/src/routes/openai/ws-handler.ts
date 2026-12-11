import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket as WsWebSocket } from "@fastify/websocket";
import { WebSocket } from "ws";
import {
  formatRetryDuration,
  runProxyAuthentication,
  type ProxyPreflightContext,
} from "../proxy/pipeline.js";
import { resolveModelAndProvider } from "../proxy/model-resolver.js";
import { buildProviderConfig } from "../proxy/provider-config-builder.js";
import { memoryLogger } from "../../services/logger.js";
import { virtualKeyRateLimiter } from "../../services/virtual-key-rate-limiter.js";
import { virtualKeyConcurrency } from "../../services/virtual-key-concurrency.js";
import { virtualKeyQuota } from "../../services/virtual-key-quota.js";
import { debugModeService } from "../../services/debug-mode.js";
import { logApiRequestAsync } from "../../services/api-request-logger.js";
import { nanoid } from "nanoid";
import {
  parseClientWebSocketEvent,
  normalizeResponseCreate,
  buildErrorEvent,
  ERROR_CODES,
  ERROR_TYPES,
  WS_CLOSE_CODES,
} from "../../services/responses-transport/index.js";
import { isNormalTerminalEventType } from "../../services/responses-transport/helpers.js";
import { resolveTransportMode } from "../../services/responses-transport/mode-resolver.js";
import { runResponsesTransport } from "../../services/responses-transport/orchestrator.js";
import { releaseDownstreamWs } from "../../services/responses-transport/upstream-ws-adapter.js";
import { responsesWsReuseConfig } from "../../services/responses-ws-reuse-config.js";
import { sendResponsesWsFrame, writeEventsToWebSocket } from "../../services/responses-transport/downstream-ws-writer.js";
import type {
  NormalizedResponsesRequest,
  ResponsesStreamResult,
} from "../../services/responses-transport/types.js";
import { CLIENT_ABORTED_MESSAGE } from "../../utils/client-abort.js";

export interface WsTurnConfig {
  provider: any;
  providerId: string;
  currentModel?: any;
  /** Addressed model name — the daily token quota is measured per model. */
  modelName?: string;
  protocolConfig: any;
  path: string;
}

export async function registerResponsesWebSocketRoutes(
  fastify: FastifyInstance,
) {
  const preHandler = async (request: FastifyRequest, reply: any) => {
    const result = await runProxyAuthentication(request, reply, {
      onAntiBotBlock: ({ reply: r }) => {
        r.code(403).send({
          error: {
            message: "Access denied: Bot detected",
            type: "access_denied",
            param: "user-agent",
            code: "bot_detected",
          },
        });
      },
      onAuthError: ({ reply: r, authError }) => {
        r.code(authError.code).send(authError.body);
      },
    });

    if (!result.ok) {
      return;
    }

    (request as any).wsProxyContext = result.context;
  };

  const wsHandler = async (socket: WsWebSocket, request: FastifyRequest) => {
    const context = (request as any).wsProxyContext;
    if (!context) {
      socket.close(WS_CLOSE_CODES.INTERNAL_ERROR, "missing_proxy_context");
      return;
    }

    await handleResponsesWebSocket(socket, request, context);
  };

  fastify.get("/responses", { websocket: true, preHandler }, wsHandler);
  fastify.get("/v1/responses", { websocket: true, preHandler }, wsHandler);
}

export async function handleResponsesWebSocket(
  socket: WsWebSocket,
  request: FastifyRequest,
  context: ProxyPreflightContext,
): Promise<void> {
  const { requestIp, requestUserAgent, virtualKey, virtualKeyValue } = context;

  const vkDisplay =
    virtualKeyValue && virtualKeyValue.length > 10
      ? `${virtualKeyValue.slice(0, 6)}...${virtualKeyValue.slice(-4)}`
      : virtualKeyValue;

  const logPrefix = `WS handler | vk=${vkDisplay}`;

  const pendingMessages: Array<{ data: WebSocket.RawData; isBinary: boolean }> =
    [];
  let dispatchMessage:
    ((data: WebSocket.RawData, isBinary: boolean) => void) | null = null;

  socket.on("message", (data: WebSocket.RawData, isBinary: boolean) => {
    if (dispatchMessage) {
      dispatchMessage(data, isBinary);
    } else {
      pendingMessages.push({ data, isBinary });
    }
  });

  const downstream = new AbortController();
  const sessionId = nanoid();
  socket.once("close", () => {
    downstream.abort();
    releaseDownstreamWs(downstream.signal);
  });

  try {
    if (downstream.signal.aborted) return;

    const maxDurationMs = 10 * 60 * 1000;
    const idleTimeoutMs = 5 * 60 * 1000;
    let inFlight = false;
    let activeAbortController: AbortController | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;

    function resetIdleTimer() {
      if (idleTimer) clearTimeout(idleTimer);
      if (inFlight || socket.readyState !== WebSocket.OPEN) return;
      idleTimer = setTimeout(() => {
        try {
          if (socket.readyState === WebSocket.OPEN) {
            sendErrorAndClose(
              socket,
              "Idle timeout",
              ERROR_CODES.IDLE_TIMEOUT,
              WS_CLOSE_CODES.INTERNAL_ERROR,
            );
          }
        } catch (_e) {}
      }, idleTimeoutMs);
    }

    function handleCancel() {
      if (!activeAbortController) {
        sendGatewayError(
          socket,
          "No response is in progress",
          ERROR_CODES.NOTHING_TO_CANCEL,
        );
        return;
      }

      memoryLogger.info(
        `${logPrefix} | Cancelling in-flight response`,
        "WebSocket",
      );
      activeAbortController.abort(errorFromGatewayPayload(
        "Response cancelled",
        ERROR_CODES.RESPONSE_CANCELLED,
      ));
    }

    async function handleResponseCreate(requestBody: any) {
      if (inFlight) {
        sendGatewayError(
          socket,
          "A response is already in progress on this WebSocket",
          ERROR_CODES.RESPONSE_IN_PROGRESS,
        );
        return;
      }

      const rateLimit = virtualKeyRateLimiter.check(virtualKey.id, virtualKey.rate_limit);
      if (!rateLimit.allowed) {
        sendGatewayError(
          socket,
          `Rate limit exceeded for this virtual key (limit: ${virtualKey.rate_limit} requests/min). Retry after ${rateLimit.retryAfterSeconds}s.`,
          "rate_limit_exceeded",
          ERROR_TYPES.RATE_LIMIT_ERROR,
        );
        return;
      }

      inFlight = true;
      resetIdleTimer();
      const turnStartTime = Date.now();
      const abortController = new AbortController();
      activeAbortController = abortController;
      let clientDisconnected = false;
      const closeAbortHandler = () => {
        clientDisconnected = true;
        abortController.abort();
      };
      socket.once("close", closeAbortHandler);
      const maxDurationTimer = setTimeout(() => {
        abortController.abort(errorFromGatewayPayload(
          "Maximum response duration exceeded",
          ERROR_CODES.MAX_DURATION,
        ));
      }, maxDurationMs);

      let result: ResponsesStreamResult | undefined;
      let success = false;
      let turnConfig: WsTurnConfig | undefined;
      let releaseConcurrencySlot: (() => void) | undefined;

      try {
        // The abort controller and its socket-close listener are already live
        // above, so a response.cancel or disconnect also cancels the queue wait.
        // inFlight stays true throughout, keeping a second response.create at
        // RESPONSE_IN_PROGRESS while this one waits for its slot.
        if (virtualKey.max_concurrency && virtualKey.max_concurrency > 0) {
          const acquired = await virtualKeyConcurrency.acquire(virtualKey.id, {
            limit: virtualKey.max_concurrency,
            queueEnabled: !!virtualKey.queue_enabled,
            queueTimeoutMs: virtualKey.queue_timeout_ms,
            maxQueueSize: virtualKey.max_queue_size,
            signal: abortController.signal,
          });
          if (!acquired.ok) {
            if (acquired.reason === "aborted") {
              if (!clientDisconnected) {
                sendGatewayError(
                  socket,
                  "Response cancelled",
                  ERROR_CODES.RESPONSE_CANCELLED,
                );
              }
            } else {
              const timedOut = acquired.reason === "timeout";
              memoryLogger.warn(
                `虚拟密钥并发限制触发(WebSocket) | keyId: ${virtualKey.id} | limit: ${virtualKey.max_concurrency} | reason: ${acquired.reason}`,
                "Concurrency",
              );
              sendGatewayError(
                socket,
                timedOut
                  ? `Timed out waiting in queue for this virtual key (limit: ${virtualKey.max_concurrency} concurrent requests).`
                  : `Concurrency limit exceeded for this virtual key (limit: ${virtualKey.max_concurrency} concurrent requests).`,
                timedOut
                  ? "concurrency_queue_timeout"
                  : "concurrency_limit_exceeded",
                ERROR_TYPES.RATE_LIMIT_ERROR,
              );
            }
            return;
          }
          releaseConcurrencySlot = acquired.release;
        } else {
          // Track uncapped turns without deferring the start of model resolution.
          releaseConcurrencySlot = virtualKeyConcurrency.trackUnlimited(virtualKey.id);
        }

        const normalizedRequest = normalizeResponseCreate(requestBody);
        const signal = abortController.signal;
        turnConfig = await waitForTurn(
          resolveWebSocketTurnConfig(request, virtualKey, virtualKeyValue, normalizedRequest, signal),
          signal,
        );
        signal.throwIfAborted();
        const { protocolConfig, path, providerId } = turnConfig;
        const providerLogPrefix = `${logPrefix} | provider=${providerId}`;
        const mode = resolveTransportMode(
          true,
          protocolConfig.upstreamTransport ?? "http_sse",
        );

        memoryLogger.info(
          `${providerLogPrefix} | Transport mode: ${mode}`,
          "WebSocket",
        );

        const reuseScope = mode === "ws_to_ws" && await waitForTurn(responsesWsReuseConfig.isEnabled(), signal)
          ? { virtualKeyId: virtualKey.id, providerId, sessionId, downstream: downstream.signal }
          : undefined;
        signal.throwIfAborted();
        const eventStream = runResponsesTransport(
          mode,
          protocolConfig,
          normalizedRequest,
          signal,
          { reuseScope, requestId: request.id },
        );
        result = await writeEventsToWebSocket(eventStream, {
          socket,
          closeOnTerminal: false,
        });
        if (!result.terminalEventReceived) {
          abortController.signal.throwIfAborted();
          throw errorFromGatewayPayload(
            "Upstream stream ended before a terminal event",
            ERROR_CODES.UPSTREAM_STREAM_CLOSED,
          );
        }
        success = isNormalTerminalEventType(result.terminalEventType);

        const duration = Date.now() - turnStartTime;

        if (debugModeService.isActive()) {
          try {
            debugModeService.broadcast({
              type: "api_request",
              id: nanoid(),
              timestamp: Date.now(),
              protocol: "openai-responses-ws",
              method: "WS",
              path,
              stream: true,
              success,
              statusCode: success ? 200 : 500,
              fromCache: false,
              virtualKeyId: virtualKey.id,
              virtualKeyName: (virtualKey as any).name,
              providerId,
              model: protocolConfig.model || "unknown",
              durationMs: duration,
              requestBody: undefined,
              responseBody: undefined,
              requestHeaders: request.headers,
            });
          } catch (_e) {}
        }

        logApiRequestAsync({
          request,
          virtualKey,
          providerId,
          model: protocolConfig.model || "unknown",
          quotaModel: turnConfig.modelName,
          tokenCount: result?.tokenUsage
            ? {
                promptTokens: result.tokenUsage.promptTokens,
                completionTokens: result.tokenUsage.completionTokens,
                totalTokens: result.tokenUsage.totalTokens,
              }
            : { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          cachedTokens: result?.tokenUsage.cachedTokens,
          status: success ? "success" : "error",
          errorMessage: success ? undefined : `Upstream returned ${result.terminalEventType}`,
          responseTime: duration,
          tffbMs: result?.tffbMs,
          requestType: "openai-responses-ws",
          ip: requestIp,
          userAgent: requestUserAgent,
        });
      } catch (err: any) {
        const error = abortController.signal.aborted ? abortController.signal.reason : err;
        const message = clientDisconnected ? CLIENT_ABORTED_MESSAGE : error?.message || "Response error";
        memoryLogger.error(`${logPrefix} | Response error: ${message}`, "WebSocket");
        const duration = Date.now() - turnStartTime;
        logApiRequestAsync({
          request,
          virtualKey,
          providerId: turnConfig?.providerId || "unknown",
          quotaModel: turnConfig?.modelName,
          model:
            turnConfig?.protocolConfig?.model ||
            normalizedModelFromRequest(requestBody) ||
            "unknown",
          tokenCount: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          status: "error",
          responseTime: duration,
          errorMessage: message,
          requestType: "openai-responses-ws",
          ip: requestIp,
          userAgent: requestUserAgent,
        });

        sendGatewayError(
          socket,
          message,
          typeof error?.code === "string" ? error.code : ERROR_CODES.HANDLER_ERROR,
        );
      } finally {
        clearTimeout(maxDurationTimer);
        socket.off("close", closeAbortHandler);
        releaseConcurrencySlot?.();
        inFlight = false;
        activeAbortController = undefined;
        resetIdleTimer();
      }
    }

    async function handleClientMessage(
      data: WebSocket.RawData,
      isBinary: boolean,
    ) {
      resetIdleTimer();

      let clientEvent;
      try {
        clientEvent = parseClientWebSocketEvent(data, isBinary);
      } catch (err: any) {
        const code = (err as any).code || ERROR_CODES.HANDLER_ERROR;
        const wsCloseCode =
          (err as any).wsCloseCode || WS_CLOSE_CODES.INTERNAL_ERROR;
        sendErrorAndClose(socket, err.message, code, wsCloseCode);
        return;
      }

      if (clientEvent.type === "response.create") {
        await handleResponseCreate(clientEvent);
      } else if (clientEvent.type === "response.cancel") {
        handleCancel();
      }
    }

    resetIdleTimer();

    dispatchMessage = (data, isBinary) => {
      handleClientMessage(data, isBinary).catch((err: any) => {
        memoryLogger.error(
          `${logPrefix} | ${err?.message || String(err)}`,
          "WebSocket",
        );
        sendErrorAndClose(
          socket,
          err?.message || "Handler error",
          ERROR_CODES.HANDLER_ERROR,
          WS_CLOSE_CODES.INTERNAL_ERROR,
        );
      });
    };
    for (const pending of pendingMessages) {
      dispatchMessage(pending.data, pending.isBinary);
    }

    await new Promise<void>((resolve) => {
      socket.once("close", () => {
        if (idleTimer) clearTimeout(idleTimer);
        resolve();
      });
    });
  } catch (err: any) {
    const errorMessage = err?.message || String(err);
    memoryLogger.error(`${logPrefix} | ${errorMessage}`, "WebSocket");

    if (socket.readyState === WebSocket.OPEN) {
      sendErrorAndClose(
        socket,
        errorMessage,
        ERROR_CODES.HANDLER_ERROR,
        WS_CLOSE_CODES.INTERNAL_ERROR,
      );
    }
  }
}

// Cancel the wait even when an in-progress database query cannot be cancelled.
async function waitForTurn<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([pending, aborted]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export async function resolveWebSocketTurnConfig(
  request: FastifyRequest,
  virtualKey: any,
  virtualKeyValue: string,
  normalizedRequest: NormalizedResponsesRequest,
  signal?: AbortSignal,
): Promise<WsTurnConfig> {
  signal?.throwIfAborted();
  const turnRequest = buildTurnRequest(request, normalizedRequest.body);
  const modelResult = await resolveModelAndProvider(
    virtualKey,
    turnRequest,
    virtualKeyValue,
  );
  signal?.throwIfAborted();

  if ("code" in modelResult) {
    throw errorFromGatewayPayload(
      modelResult.body.error.message,
      ERROR_CODES.UNSUPPORTED_CLIENT_EVENT,
    );
  }

  const { provider, providerId, currentModel, addressedModelName } = modelResult;

  const clientModel =
    typeof (normalizedRequest.body as any)?.model === "string"
      ? (normalizedRequest.body as any).model
      : undefined;
  const quotaModel = addressedModelName ?? clientModel;
  const quota = await virtualKeyQuota.check(virtualKey.id, quotaModel);
  signal?.throwIfAborted();
  if (!quota.allowed) {
    const weekly = quota.period === "weekly";
    memoryLogger.warn(
      `虚拟密钥模型${weekly ? "每周" : "每日"} token 额度耗尽(WebSocket) | keyId: ${virtualKey.id} | model: ${quotaModel} | used: ${quota.usedTokens}/${quota.limitTokens}`,
      "Quota",
    );
    throw errorFromGatewayPayload(
      `Model has reached this virtual key's ${weekly ? "weekly" : "daily"} token quota. Retry after ${formatRetryDuration(quota.retryAfterSeconds)}.`,
      // Weekly verdicts carry their own code; daily keeps the historical one.
      weekly
        ? "model_weekly_token_quota_exceeded"
        : ERROR_CODES.MODEL_QUOTA_EXCEEDED,
    );
  }
  const configResult = await buildProviderConfig(
    provider,
    virtualKey,
    virtualKeyValue,
    providerId,
    turnRequest,
    currentModel,
    "openai",
  );
  signal?.throwIfAborted();

  if ("code" in configResult) {
    throw errorFromGatewayPayload(
      configResult.body.error.message,
      ERROR_CODES.PROVIDER_CONFIG_ERROR,
    );
  }

  const { protocolConfig, path } = configResult;

  if (!protocolConfig.baseUrl) {
    throw errorFromGatewayPayload(
      "Provider has no base URL configured",
      ERROR_CODES.MISSING_UPSTREAM,
    );
  }

  if (!protocolConfig.apiKey) {
    throw errorFromGatewayPayload(
      "Provider has no API key configured",
      ERROR_CODES.MISSING_UPSTREAM,
    );
  }

  return {
    provider,
    providerId,
    currentModel,
    modelName: quotaModel,
    protocolConfig,
    path,
  };
}

function buildTurnRequest(request: FastifyRequest, body: any): FastifyRequest {
  return {
    body,
    headers: request.headers,
    url: request.url,
    method: request.method,
    protocol: "openai",
  } as any;
}

function errorFromGatewayPayload(message: string, code: string): Error {
  const error = new Error(message);
  (error as any).code = code;
  return error;
}

function normalizedModelFromRequest(requestBody: any): string | undefined {
  if (
    requestBody?.type === "response.create" &&
    requestBody?.response &&
    typeof requestBody.response === "object"
  ) {
    return typeof requestBody.response.model === "string"
      ? requestBody.response.model
      : undefined;
  }
  return typeof requestBody?.model === "string" ? requestBody.model : undefined;
}

function sendGatewayError(socket: WsWebSocket, message: string, code: string, type?: string) {
  if (socket.readyState !== WebSocket.OPEN) return;
  try {
    sendResponsesWsFrame(socket, buildErrorEvent(message, code, type));
  } catch (_e) {}
}

function sendErrorAndClose(
  socket: WsWebSocket,
  message: string,
  code: string,
  wsCloseCode: number,
) {
  if (socket.readyState === WebSocket.OPEN) {
    try {
      sendResponsesWsFrame(socket, buildErrorEvent(message, code));
    } catch (_e) {}
    try {
      socket.close(wsCloseCode, code);
    } catch (_e) {}
  }
}
