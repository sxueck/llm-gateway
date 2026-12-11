import { once } from "node:events";
import type { AddressInfo } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { expect, test, vi } from "vitest";
import { handleResponsesWebSocket } from "./ws-handler.js";
import { resolveModelAndProvider } from "../proxy/model-resolver.js";
import { buildProviderConfig } from "../proxy/provider-config-builder.js";
import { responsesWsReuseConfig } from "../../services/responses-ws-reuse-config.js";
import { virtualKeyRateLimiter } from "../../services/virtual-key-rate-limiter.js";

vi.mock("../proxy/model-resolver.js", () => ({ resolveModelAndProvider: vi.fn() }));
vi.mock("../proxy/provider-config-builder.js", () => ({ buildProviderConfig: vi.fn() }));
vi.mock("../../services/api-request-logger.js", () => ({ logApiRequestAsync: vi.fn() }));
vi.mock("../../services/debug-mode.js", () => ({ debugModeService: { isActive: () => false } }));
vi.mock("../../services/virtual-key-quota.js", () => ({ virtualKeyQuota: { check: vi.fn().mockResolvedValue({ allowed: true }) } }));
vi.mock("../../services/upstream-ssl-config.js", () => ({ upstreamSslConfigService: { isSkipVerify: () => false } }));
vi.mock("../../services/responses-ws-reuse-config.js", () => ({ responsesWsReuseConfig: { isEnabled: vi.fn() } }));

async function listen() {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  return { server, port: (server.address() as AddressInfo).port };
}

async function stop(server: WebSocketServer) {
  for (const client of server.clients) client.terminate();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function turn(client: WebSocket, text: string, previousResponseId?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error("Missing response.completed")), 2_000);
    function finish(error: Error | undefined, id?: string) {
      clearTimeout(timer);
      client.off("message", onMessage);
      if (error) reject(error);
      else resolve(id!);
    }
    function onMessage(data: WebSocket.RawData) {
      const event = JSON.parse(data.toString());
      if (event.type === "response.completed") finish(undefined, event.response.id);
      else if (event.type === "error" || event.type === "response.failed") finish(new Error(JSON.stringify(event)));
    }
    client.on("message", onMessage);
    client.send(JSON.stringify({ type: "response.create", model: "test-model", previous_response_id: previousResponseId, input: [{ role: "user", content: text }] }));
  });
}

test.each([true, false])("native Responses WS uses upstream reuse only when enabled (%s)", async (enabled) => {
  const upstream = await listen();
  const downstream = await listen();
  const turns: Array<{ connection: number; body: unknown }> = [];
  let connections = 0;
  const active = new Set<Promise<void>>();
  const input = (content: string) => [{ role: "user", content }];
  const clients: WebSocket[] = [];
  try {
    virtualKeyRateLimiter.reset();
    vi.mocked(responsesWsReuseConfig.isEnabled).mockResolvedValue(enabled);
    vi.mocked(resolveModelAndProvider).mockResolvedValue({ provider: { id: "provider-ws" }, providerId: "provider-ws" } as any);
    vi.mocked(buildProviderConfig).mockResolvedValue({
      protocolConfig: { baseUrl: `http://127.0.0.1:${upstream.port}/v1`, apiKey: "fixture", model: "upstream-model", upstreamTransport: "websocket" },
      path: "/v1/responses",
    } as any);
    upstream.server.on("connection", (socket) => {
      const connection = ++connections;
      socket.on("message", (data) => {
        turns.push({ connection, body: JSON.parse(data.toString()) });
        const response = { id: `resp_${turns.length}`, output: [] };
        socket.send(JSON.stringify({ type: "response.created", response }));
        socket.send(JSON.stringify({ type: "response.completed", response }));
      });
    });
    downstream.server.on("connection", (socket) => {
      const request = { headers: { "session-id": "same-client-header" }, url: "/v1/responses", method: "GET", id: "req-ws" } as any;
      const context = { requestIp: "127.0.0.1", requestUserAgent: "reuse-test", virtualKeyValue: "vk-reuse-value-1234", virtualKey: { id: "vk-reuse", rate_limit: 100 } } as any;
      const run = handleResponsesWebSocket(socket, request, context).finally(() => active.delete(run));
      active.add(run);
    });
    async function connect() {
      const client = new WebSocket(`ws://127.0.0.1:${downstream.port}`);
      clients.push(client);
      await once(client, "open");
      return client;
    }
    const a = await connect();
    const first = await turn(a, "first");
    const second = await turn(a, "second", first);
    expect(second).toBe("resp_2");
    expect(connections).toBe(enabled ? 1 : 2);
    expect(turns[1]).toMatchObject({ connection: enabled ? 1 : 2, body: { previous_response_id: first, input: input("second") } });

    if (enabled) {
      const b = await connect();
      await turn(b, "other", second);
      expect(turns[2]).toMatchObject({ connection: 2, body: { previous_response_id: second } });
      expect(upstream.server.clients.size).toBe(2);
      a.close();
      await vi.waitFor(() => expect(upstream.server.clients.size).toBe(1));
      b.close();
    }
    await vi.waitFor(() => expect(upstream.server.clients.size).toBe(0));
  } finally {
    for (const client of clients) client.terminate();
    await stop(downstream.server);
    await Promise.allSettled([...active]);
    await stop(upstream.server);
    virtualKeyRateLimiter.reset();
  }
});
