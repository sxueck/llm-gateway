import Fastify from "fastify";
import OpenAI from "openai";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { logApiRequestAsync } from "../../services/api-request-logger.js";
import { circuitBreaker } from "../../services/circuit-breaker.js";
import { HttpClientFactory } from "../../services/http-client-factory.js";
import { retrySmartRouting } from "../proxy/model-resolver.js";
import { runProxyPipeline } from "../proxy/pipeline.js";
import { buildProviderConfig } from "../proxy/provider-config-builder.js";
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

const key = "gateway-unit-test";
const failure = { code: "server_is_overloaded", message: "Upstream temporarily overloaded" };
const upstream = vi.fn<typeof fetch>();

function configFor(stream: boolean, model = "test-model") {
  return {
    protocolConfig: {
      provider: "test",
      apiKey: "test-key",
      baseUrl: "https://upstream.test/v1",
      model,
      protocol: "openai",
      modelAttributes: { responses_empty_retry_limit: 2 },
    },
    path: "/v1/responses",
    vkDisplay: "test-key",
    isStreamRequest: stream,
  };
}

function mockRoute(stream: boolean, canRetry = false) {
  vi.mocked(runProxyPipeline).mockResolvedValue({
    ok: true,
    context: {
      requestIp: "127.0.0.1",
      requestUserAgent: "vitest",
      virtualKey: { id: "test-vk", key_value: key, enabled: 1, cache_enabled: 0 },
      virtualKeyValue: key,
      provider: { name: "primary" },
      providerId: "primary",
      currentModel: { id: 1, name: "Test", model_identifier: "test-model" },
      modelResult: { canRetry, circuitBreakerKey: "primary", modelId: 1, excludeTargetKeys: new Set(["primary"]) },
      configResult: configFor(stream),
    },
  } as any);
}

function rejected(headers?: Record<string, string>) {
  return Response.json({ error: failure }, { status: 503, headers });
}

async function requestResponses(stream: boolean) {
  const app = Fastify();
  try {
    app.post("/v1/responses", createOpenAIProxyHandler());
    return await app.inject({
      method: "POST", url: "/v1/responses", headers: { authorization: `Bearer ${key}` },
      payload: { model: "test-model", input: "hi", stream },
    });
  } finally {
    await app.close();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  upstream.mockReset();
  vi.spyOn(HttpClientFactory.prototype, "getOpenAIClient").mockReturnValue(new OpenAI({
    apiKey: "test-key", baseURL: "https://upstream.test/v1", maxRetries: 0, fetch: upstream,
  }));
  vi.spyOn(circuitBreaker, "recordSuccess").mockImplementation(() => {});
  vi.spyOn(circuitBreaker, "recordFailure").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("Responses upstream overload", () => {
  test.each([true, false])("forwards final HTTP retry advice with stream=%s", async (stream) => {
    mockRoute(stream);
    upstream.mockResolvedValueOnce(rejected({ "Retry-After": "2", "Retry-After-Ms": "1250", "X-Upstream-Internal": "private" }));

    const res = await requestResponses(stream);
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: failure });
    expect(res.headers["retry-after"]).toBe("2");
    expect(res.headers["retry-after-ms"]).toBe("1250");
    expect(res.headers["x-upstream-internal"]).toBeUndefined();
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  test("omits invalid HTTP retry advice", async () => {
    mockRoute(true);
    upstream.mockResolvedValueOnce(rejected({ "Retry-After": "2, 3", "Retry-After-Ms": "500ms" }));

    const res = await requestResponses(true);
    expect(res.statusCode).toBe(503);
    expect(res.headers["retry-after"]).toBeUndefined();
    expect(res.headers["retry-after-ms"]).toBeUndefined();
  });

  test("does not attach the first failed target's advice to a successful fallback", async () => {
    mockRoute(false, true);
    vi.mocked(retrySmartRouting).mockResolvedValueOnce({
      provider: { name: "fallback" }, providerId: "fallback", canRetry: false,
      currentModel: { model_identifier: "fallback-model" },
    } as any);
    vi.mocked(buildProviderConfig).mockResolvedValueOnce(configFor(false, "fallback-model") as any);
    upstream.mockResolvedValueOnce(rejected({ "Retry-After": "30", "Retry-After-Ms": "30000" }));
    upstream.mockResolvedValueOnce(Response.json({ id: "resp_fallback", object: "response", status: "completed", output: [] }));

    const res = await requestResponses(false);
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe("resp_fallback");
    expect(res.headers["retry-after"]).toBeUndefined();
    expect(res.headers["retry-after-ms"]).toBeUndefined();
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  test.each([false, true])("relays and audits a failure terminal with prior output=%s", async (hasOutput) => {
    mockRoute(true);
    const events = [
      { type: "response.created", response: { id: "resp_first", status: "in_progress", output: [] } },
      ...(hasOutput ? [{ type: "response.output_text.delta", delta: "partial text" }] : []),
      {
        type: "response.failed",
        response: {
          id: "resp_first", status: "failed", output: [],
          error: { ...failure, headers: { "Retry-After": "4", "Retry-After-Ms": "bad", "X-Unsafe": "private" } },
        },
      },
    ];
    upstream.mockResolvedValueOnce(new Response(
      events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n",
      { headers: { "Content-Type": "text/event-stream" } },
    ));

    const res = await requestResponses(true);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    const downstream = res.body.split("\n")
      .filter((line) => line.startsWith("data: {")).map((line) => JSON.parse(line.slice(6)));
    expect(downstream.map((event) => event.type)).toEqual(events.map((event) => event.type));
    expect(downstream.at(-1).response).toEqual({
      id: "resp_first", status: "failed", output: [], error: { ...failure, headers: { "retry-after": "4" } },
    });
    if (hasOutput) expect(downstream[1].delta).toBe("partial text");
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(logApiRequestAsync).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: "error", errorMessage: failure.message,
    }));
    expect(circuitBreaker.recordFailure).toHaveBeenCalledExactlyOnceWith("primary", expect.objectContaining({ statusCode: 503 }));
    expect(circuitBreaker.recordSuccess).not.toHaveBeenCalled();
  });
});
