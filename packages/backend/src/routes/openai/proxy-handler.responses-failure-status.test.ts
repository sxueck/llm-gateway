import Fastify from "fastify";
import OpenAI from "openai";
import { WebSocketServer, type WebSocket } from "ws";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { logApiRequestAsync } from "../../services/api-request-logger.js";
import { circuitBreaker } from "../../services/circuit-breaker.js";
import { HttpClientFactory } from "../../services/http-client-factory.js";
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

function mockRoute(transport: Transport) {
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
          model: "test-model",
          protocol: "openai",
          ...(transport === "websocket" && { upstreamTransport: "websocket" }),
          modelAttributes: { responses_empty_retry_limit: 2 },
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

async function requestResponses() {
  const app = Fastify();
  try {
    app.post("/v1/responses", createOpenAIProxyHandler());
    return await app.inject({
      method: "POST", url: "/v1/responses", headers: { authorization: `Bearer ${key}` },
      payload: { model: "test-model", input: "hi", stream: true },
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
