import Fastify from "fastify";
import OpenAI from "openai";
import { WebSocketServer, type WebSocket } from "ws";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { logApiRequestAsync } from "../../services/api-request-logger.js";
import { circuitBreaker } from "../../services/circuit-breaker.js";
import { HttpClientFactory } from "../../services/http-client-factory.js";
import { memoryLogger } from "../../services/logger.js";
import { responsesWsReuseConfig } from "../../services/responses-ws-reuse-config.js";
import { runProxyPipeline } from "../proxy/pipeline.js";
import { createOpenAIProxyHandler } from "./proxy-handler.js";

vi.hoisted(() => {
  process.env.MYSQL_PASSWORD ??= "vitest-placeholder";
  process.env.JWT_SECRET ??= "vitest-placeholder-secret-32-chars!!";
});
vi.mock("../../db/index.js", () => ({ apiRequestDb: { create: vi.fn() } }));
vi.mock("../../services/api-request-logger.js", () => ({ logApiRequestAsync: vi.fn() }));
vi.mock("../../services/context-normalization/index.js", () => ({
  applyContextNormalization: vi.fn(async () => ({ blocked: false })),
}));
vi.mock("../../services/request-header-forwarding.js", () => ({
  requestHeaderForwardingService: { buildForwardedHeaders: vi.fn(() => undefined) },
}));
vi.mock("../proxy/handlers/shared.js", () => ({
  shouldLogRequestBody: vi.fn(() => false),
  getModelForLogging: vi.fn(() => "test-model"),
}));
vi.mock("../proxy/pipeline.js", () => ({ runProxyPipeline: vi.fn() }));
vi.mock("../proxy/provider-config-builder.js", () => ({ buildProviderConfig: vi.fn() }));
vi.mock("../proxy/model-resolver.js", () => ({ retrySmartRouting: vi.fn() }));

// 黑盒回归：同一上游失败终态经 HTTP SSE 处理器与上游 WebSocket 桥到达时，
// 必须得到同一份熔断状态码（utils/responses-failure-status.ts），
// 同时下游报文、审计消息与 Retry-After 头部行为保持不变。
// 入口为真实的 /v1/responses 路由：HTTP 走真实 OpenAI SDK（mock fetch），
// WebSocket 走真实上游 WebSocketServer。

const key = "gateway-unit-test";
const BREAKER_KEY = "primary";
const DEFAULT_MESSAGE = "Upstream returned response.failed";
const upstream = vi.fn<typeof fetch>();

type Transport = "http_sse" | "websocket";

interface FailureCase {
  name: string;
  /** `response.error` carried by the `response.failed` terminal. */
  error: Record<string, unknown>;
  /** Extra top-level fields on the terminal event. */
  event?: Record<string, unknown>;
  status: number;
}

const FAILURE_CASES: FailureCase[] = [
  // HTTP 处理器原有规则（overload / slow_down）。
  { name: "server_is_overloaded", error: { code: "server_is_overloaded", message: "overloaded" }, status: 503 },
  { name: "slow_down", error: { code: "slow_down", message: "please slow down" }, status: 429 },
  // WebSocket 桥原有规则（401/403/429/500，按 code 或 type）。
  { name: "rate_limit_exceeded", error: { code: "rate_limit_exceeded", message: "quota" }, status: 429 },
  { name: "type rate_limit_error", error: { type: "rate_limit_error", message: "quota" }, status: 429 },
  { name: "invalid_api_key", error: { code: "invalid_api_key", message: "bad key" }, status: 401 },
  { name: "type authentication_error", error: { type: "authentication_error", message: "bad key" }, status: 401 },
  { name: "insufficient_permissions", error: { code: "insufficient_permissions", message: "no access" }, status: 403 },
  { name: "type permission_error", error: { type: "permission_error", message: "no access" }, status: 403 },
  { name: "server_error", error: { code: "server_error", message: "boom" }, status: 500 },
  { name: "internal_server_error", error: { code: "internal_server_error", message: "boom" }, status: 500 },
  { name: "type server_error", error: { type: "server_error", message: "boom" }, status: 500 },
  // 未知失败：进审计日志，但不算目标故障。
  { name: "unclassified code", error: { code: "some_future_error", message: "odd" }, status: 400 },
  { name: "no code or type", error: { message: "odd" }, status: 400 },
  { name: "non-string code", error: { code: 500, message: "odd" }, status: 400 },
  // 显式 4xx/5xx 优先于 code/type 映射。
  { name: "explicit error.statusCode wins", error: { code: "server_error", statusCode: 529, message: "overloaded" }, status: 529 },
  { name: "explicit error.status beats overload code", error: { code: "server_is_overloaded", status: 502, message: "bad gateway" }, status: 502 },
  { name: "explicit terminal status", event: { status: 418 }, error: { code: "some_future_error", message: "teapot" }, status: 418 },
  { name: "explicit values outside 4xx/5xx are ignored", error: { code: "server_error", status: 200, statusCode: "503", message: "boom" }, status: 500 },
];

let wsServer: WebSocketServer;
let wsBaseUrl: string;
let wsConnections: WebSocket[] = [];
let wsRequests: any[] = [];

function failedEvent(error: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { type: "response.failed", ...extra, response: { id: "resp_fail", status: "failed", output: [], error } };
}

function auditMessage(error: Record<string, unknown>) {
  return typeof error.message === "string" && error.message ? error.message : DEFAULT_MESSAGE;
}

function mockRoute(transport: Transport, legacyReuseEnabled?: boolean, model = "test-model") {
  vi.mocked(runProxyPipeline).mockResolvedValue({
    ok: true,
    context: {
      requestIp: "127.0.0.1",
      requestUserAgent: "vitest",
      virtualKey: { id: "test-vk", key_value: key, enabled: 1, cache_enabled: 0 },
      virtualKeyValue: key,
      provider: { name: BREAKER_KEY },
      providerId: BREAKER_KEY,
      currentModel: { id: 1, name: "Test", model_identifier: "test-model" },
      modelResult: { canRetry: false, circuitBreakerKey: BREAKER_KEY, modelId: 1, excludeTargetKeys: new Set([BREAKER_KEY]) },
      configResult: {
        protocolConfig: {
          provider: "test",
          apiKey: "test-key",
          baseUrl: transport === "websocket" ? wsBaseUrl : "https://upstream.test/v1",
          model,
          protocol: "openai",
          ...(transport === "websocket" && { upstreamTransport: "websocket" }),
          modelAttributes: {
            responses_empty_retry_limit: 2,
            ...(legacyReuseEnabled !== undefined && { upstream_websocket_reuse_enabled: legacyReuseEnabled }),
          },
        },
        path: "/v1/responses",
        vkDisplay: "test-key",
        isStreamRequest: true,
      },
    },
  } as any);
}

/** HTTP SSE upstream: the real OpenAI SDK consumes this through a mocked fetch. */
function upstreamSse(events: Array<{ type: string }>) {
  upstream.mockResolvedValueOnce(new Response(
    events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n",
    { headers: { "Content-Type": "text/event-stream" } },
  ));
}

/** Upstream WebSocket: a real server answering `response.create` with the events. */
function upstreamWs(events: unknown[]) {
  wsServer.once("connection", (socket) => {
    wsConnections.push(socket);
    socket.once("message", (data) => {
      wsRequests.push(JSON.parse(String(data)));
      for (const event of events) socket.send(JSON.stringify(event));
    });
  });
}

async function requestResponses(options?: {
  sessionId?: string; previousResponseId?: string; textInput?: boolean;
  model?: string; legacyReplayHeader?: boolean; input?: unknown[];
}) {
  const app = Fastify();
  try {
    app.post("/v1/responses", createOpenAIProxyHandler());
    return await app.inject({
      method: "POST", url: "/v1/responses",
      headers: {
        authorization: `Bearer ${key}`,
        ...(options?.sessionId && { "session-id": options.sessionId }),
        ...(options?.legacyReplayHeader && { "x-pi-responses-replay": "full" }),
      },
      payload: {
        model: options?.model ?? "test-model", stream: true,
        input: options?.input ?? (options && !options.textInput ? [{ role: "user", content: "hi" }] : "hi"),
        ...(options?.previousResponseId && { previous_response_id: options.previousResponseId }),
      },
    });
  } finally {
    await app.close();
  }
}

function dataFrames(body: string): any[] {
  return body.split("\n").filter((line) => line.startsWith("data: {")).map((line) => JSON.parse(line.slice(6)));
}

/** Both transports: HTTP 200, upstream events relayed verbatim, [DONE], audited as a failure. */
function expectRelayedFailure(res: { statusCode: number; body: string; headers: Record<string, any> }, events: any[], status: number, message: string) {
  expect(res.statusCode).toBe(200);
  expect(res.headers["content-type"]).toContain("text/event-stream");
  expect(dataFrames(res.body)).toEqual(events);
  expect(res.body).toContain("data: [DONE]");
  expect(circuitBreaker.recordFailure).toHaveBeenCalledExactlyOnceWith(
    BREAKER_KEY, expect.objectContaining({ statusCode: status, message }),
  );
  expect(circuitBreaker.recordSuccess).not.toHaveBeenCalled();
  expect(logApiRequestAsync).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: "error", errorMessage: message }),
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  upstream.mockReset();
  wsConnections = [];
  wsRequests = [];
  wsServer = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => wsServer.once("listening", resolve));
  const address = wsServer.address();
  if (typeof address === "string" || !address) throw new Error("No WebSocket server port");
  wsBaseUrl = `http://127.0.0.1:${address.port}/v1`;
  vi.spyOn(HttpClientFactory.prototype, "getOpenAIClient").mockReturnValue(new OpenAI({
    apiKey: "test-key", baseURL: "https://upstream.test/v1", maxRetries: 0, fetch: upstream,
  }));
  vi.spyOn(circuitBreaker, "recordSuccess").mockImplementation(() => {});
  vi.spyOn(circuitBreaker, "recordFailure").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const client of wsServer.clients) client.terminate();
  await new Promise<void>((resolve) => wsServer.close(() => resolve()));
});

test("logs the Responses WS stages once per request, without recording the stream payload", async () => {
  const info = vi.spyOn(memoryLogger, "info");
  mockRoute("websocket");
  upstreamWs([
    { type: "response.created" },
    { type: "response.output_text.delta", delta: "sample payload" },
    { type: "response.output_text.delta", delta: "more text" },
    { type: "response.completed", response: { id: "r1" } },
  ]);

  expect((await requestResponses()).statusCode).toBe(200);

  const stages = info.mock.calls.filter(([, module]) => module === "ResponsesWS");
  expect(stages.map(([message]) => message)).toEqual([
    "Responses WS start | req-1",
    "Responses WS open | req-1",
    "Responses WS first_event | req-1",
    "Responses WS first_delta | req-1",
    "Responses WS end | req-1",
  ]);
  for (const [, , metadata] of stages) {
    expect(metadata).toMatchObject({ connection: "new", elapsedMs: expect.any(Number) });
  }
  expect(stages[4]?.[2]).toMatchObject({ outcome: "response.completed" });
  expect(JSON.stringify(stages)).not.toContain("sample payload");
});

test.each([
  { name: "enabled without a legacy flag", enabled: true, handshakes: 1 },
  { name: "enabled despite a legacy false flag", enabled: true, legacyEnabled: false, handshakes: 1 },
  { name: "disabled despite a legacy true flag", enabled: false, legacyEnabled: true, handshakes: 2 },
  { name: "disabled between turns", enabled: true, disableAfterFirst: true, handshakes: 2 },
  { name: "different upstream model", enabled: true, nextModel: "other-test-model", handshakes: 2 },
  { name: "no session id", enabled: true, noSession: true, handshakes: 2 },
  { name: "text input", enabled: true, textInput: true, handshakes: 2 },
])("global Responses WS reuse: $name → $handshakes handshake(s)", async ({ enabled, legacyEnabled, disableAfterFirst, nextModel, noSession, textInput, handshakes }) => {
  const info = vi.spyOn(memoryLogger, "info");
  const isEnabled = vi.spyOn(responsesWsReuseConfig, "isEnabled").mockResolvedValue(enabled);
  const sessionId = noSession ? undefined : "test-session";
  mockRoute("websocket", legacyEnabled);
  wsServer.on("connection", (socket) => {
    wsConnections.push(socket);
    socket.on("message", (data) => {
      wsRequests.push(JSON.parse(String(data)));
      socket.send(JSON.stringify({ type: "response.completed", response: { id: `r${wsRequests.length}` } }));
    });
  });

  const first = await requestResponses({ sessionId });
  if (disableAfterFirst) isEnabled.mockResolvedValue(false);
  if (nextModel) mockRoute("websocket", legacyEnabled, nextModel);
  const second = await requestResponses({ sessionId, previousResponseId: "r1", textInput });
  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(200);
  expect(first.headers["x-responses-continuation"]).toBe(enabled && !noSession ? "websocket" : undefined);
  expect(second.headers["x-responses-continuation"]).toBe(enabled && !noSession && !disableAfterFirst ? "websocket" : undefined);
  expect(dataFrames(second.body)[0]?.response?.id).toBe("r2");
  expect(wsConnections).toHaveLength(handshakes);
  expect(wsRequests[1]?.previous_response_id).toBe("r1");
  const stages = info.mock.calls.filter(([, module]) => module === "ResponsesWS");
  expect(stages.filter(([message]) => message.startsWith("Responses WS open"))).toHaveLength(handshakes);
  expect(stages.filter(([message]) => message.startsWith("Responses WS start")).map(([, , metadata]) => metadata?.connection))
    .toEqual(["new", handshakes === 1 ? "reused" : "new"]);
});

test("ignores the retired Pi request header and forwards full input", async () => {
  const request = { model: "gpt-6.1-terra", sessionId: "pi-session", legacyReplayHeader: true };
  vi.spyOn(responsesWsReuseConfig, "isEnabled").mockResolvedValue(true);
  mockRoute("websocket", undefined, "upstream-model");
  const assistant = {
    type: "message", role: "assistant", id: "msg_1", status: "completed",
    content: [{ type: "output_text", text: "answer", annotations: [] }],
  };
  wsServer.on("connection", (socket) => {
    wsConnections.push(socket);
    socket.on("message", (data) => {
      wsRequests.push(JSON.parse(String(data)));
      socket.send(JSON.stringify({ type: "response.completed", response: { id: `r${wsRequests.length}`, output: [assistant] } }));
    });
  });

  const first = { role: "user", content: "first" };
  const next = { role: "user", content: "next" };
  const history = [first, assistant, next];
  expect((await requestResponses({ ...request, input: [first] })).statusCode).toBe(200);
  expect((await requestResponses({ ...request, input: history })).statusCode).toBe(200);
  expect(wsConnections).toHaveLength(2);
  expect(wsRequests[1]).toMatchObject({ model: "upstream-model", input: history });
  expect(wsRequests[1]).not.toHaveProperty("previous_response_id");
});

test.each([false, true])("WS rejects explicit continuation (SSE already started: %s)", async (started) => {
  mockRoute("websocket");
  const error = { type: "invalid_request_error", code: "previous_response_not_found", message: "Previous response expired" };
  const terminal = { type: "error", error };
  const created = { type: "response.created", response: { id: "r1" } };
  wsServer.on("connection", (socket) => {
    socket.on("message", () => {
      if (started) socket.send(JSON.stringify(created));
      socket.send(JSON.stringify(terminal));
    });
  });
  const response = await requestResponses({ sessionId: "explicit", previousResponseId: "expired" });
  if (started) {
    expectRelayedFailure(response, [created, terminal], 400, error.message);
  } else {
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect(logApiRequestAsync).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "error", errorMessage: error.message }));
  }
});

describe.each(["http_sse", "websocket"] as const)("Responses failure terminal via upstream %s", (transport) => {
  test.each(FAILURE_CASES)("$name → $status", async ({ error, event, status }) => {
    mockRoute(transport);
    const terminal = failedEvent(error, event);
    const events = transport === "http_sse"
      ? [{ type: "response.created", response: { id: "resp_fail", object: "response", status: "in_progress", output: [] } }, terminal]
      : [terminal];
    if (transport === "http_sse") upstreamSse(events);
    else upstreamWs(events);

    const res = await requestResponses();

    expectRelayedFailure(res, events, status, auditMessage(error));
    if (transport === "http_sse") {
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(wsConnections).toHaveLength(0);
    } else {
      expect(upstream).not.toHaveBeenCalled();
      expect(wsRequests.map((request) => request.type)).toEqual(["response.create"]);
    }
  });
});

describe("Responses failure terminal — payload handling stays transport-specific", () => {
  test("HTTP: relays only retry-after advice from error.headers and classifies from the code", async () => {
    mockRoute("http_sse");
    const error = { code: "rate_limit_exceeded", message: "quota", headers: { "Retry-After": "7", "X-Unsafe": "private" } };
    upstreamSse([failedEvent(error)]);

    const res = await requestResponses();

    expectRelayedFailure(res, [failedEvent({ ...error, headers: { "retry-after": "7" } })], 429, "quota");
    expect(res.body).not.toContain("X-Unsafe");
    expect(res.body).not.toContain("private");
  });

  test("HTTP: a failure terminal without a message is audited with the default message", async () => {
    mockRoute("http_sse");
    const terminal = failedEvent({ code: "server_is_overloaded" });
    upstreamSse([terminal]);

    const res = await requestResponses();

    expectRelayedFailure(res, [terminal], 503, DEFAULT_MESSAGE);
  });

  test("WebSocket: a top-level error on response.failed is classified and audited with the default message", async () => {
    mockRoute("websocket");
    const terminal = { type: "response.failed", error: { code: "insufficient_permissions" } };
    upstreamWs([terminal]);

    const res = await requestResponses();

    expectRelayedFailure(res, [terminal], 403, DEFAULT_MESSAGE);
  });

  test("WebSocket: an `error` terminal keeps its own message and is classified by type", async () => {
    mockRoute("websocket");
    const terminal = { type: "error", error: { type: "permission_error", message: "no access" } };
    upstreamWs([terminal]);

    const res = await requestResponses();

    expectRelayedFailure(res, [terminal], 403, "no access");
  });

  test("WebSocket: normal terminals are never audited as failures", async () => {
    mockRoute("websocket");
    const terminal = { type: "response.completed", response: { id: "resp_ok", status: "completed", error: { code: "server_error", message: "ignored" } } };
    upstreamWs([terminal]);

    const res = await requestResponses();

    expect(res.statusCode).toBe(200);
    expect(dataFrames(res.body)).toEqual([terminal]);
    expect(res.body).toContain("data: [DONE]");
    expect(circuitBreaker.recordFailure).not.toHaveBeenCalled();
    expect(logApiRequestAsync).not.toHaveBeenCalledWith(expect.objectContaining({ status: "error" }));
  });
});

describe("WebSocket 1009 fallback to HTTP SSE", () => {
  test("falls back to HTTP SSE when upstream WebSocket closes with 1009 before first byte", async () => {
    const info = vi.spyOn(memoryLogger, "info");
    mockRoute("websocket");
    wsServer.once("connection", (socket) => {
      wsConnections.push(socket);
      socket.once("message", (data) => {
        wsRequests.push(JSON.parse(String(data)));
        socket.close(1009, "message too big");
      });
    });

    const fallbackEvents = [
      { type: "response.created", response: { id: "resp_http_fallback", object: "response", status: "in_progress", output: [] } },
      {
        type: "response.completed",
        response: {
          id: "resp_http_fallback",
          object: "response",
          status: "completed",
          output: [{ type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "ok" }] }],
          usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 },
        },
      },
    ];
    upstreamSse(fallbackEvents);

    const res = await requestResponses();

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(dataFrames(res.body)).toEqual(fallbackEvents);
    expect(res.body).toContain("data: [DONE]");
    expect(wsRequests).toHaveLength(1);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith("Responses WS end | req-1", "ResponsesWS", expect.objectContaining({
      connection: "new", outcome: "upstream_error", wsCloseCode: 1009,
    }));
    expect(circuitBreaker.recordSuccess).toHaveBeenCalledExactlyOnceWith(BREAKER_KEY);
    expect(circuitBreaker.recordFailure).not.toHaveBeenCalled();
  });

  test("does not fall back to HTTP SSE when upstream WebSocket closes with 1009 after first byte", async () => {
    mockRoute("websocket");
    wsServer.once("connection", (socket) => {
      wsConnections.push(socket);
      socket.once("message", (data) => {
        wsRequests.push(JSON.parse(String(data)));
        socket.send(JSON.stringify({ type: "response.created", response: { id: "resp_partial", status: "in_progress", output: [] } }));
        setTimeout(() => socket.close(1009, "message too big"), 10);
      });
    });

    const res = await requestResponses();

    expect(res.statusCode).toBe(200);
    expect(upstream).not.toHaveBeenCalled();
    expect(res.body).not.toContain("data: [DONE]");
    expect(circuitBreaker.recordFailure).toHaveBeenCalledTimes(1);
  });
});
