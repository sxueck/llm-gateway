import Fastify from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.JWT_SECRET ??= "system-settings-test-secret-at-least-32-characters";
  process.env.MYSQL_PASSWORD ??= "system-settings-test-password";
});
vi.mock("../services/threat-ip-blocker.js", () => ({ threatIpBlocker: {} }));

import { systemConfigDb } from "../db/index.js";
import { responsesWsReuseConfig } from "../services/responses-ws-reuse-config.js";
import { configRoutes } from "./config.js";

const field = "upstreamWebsocketReuseEnabled";
const configKey = "upstream_websocket_reuse_enabled";
const url = "/system-settings";
const rows = new Map<string, string>();

function buildApp() {
  const app = Fastify();
  app.decorate("authenticate", async () => {});
  app.register(configRoutes);
  return app;
}

beforeEach(() => {
  rows.clear();
  vi.spyOn(systemConfigDb, "get").mockImplementation(async (key) => {
    const value = rows.get(key);
    return value === undefined ? undefined : { key, value, description: null, updated_at: 0 };
  });
  vi.spyOn(systemConfigDb, "set").mockImplementation(async (key, value) => {
    rows.set(key, value);
  });
});

afterEach(() => vi.restoreAllMocks());

it("defaults to off and persists both values of the global WebSocket reuse setting", async () => {
  const app = buildApp();
  try {
    expect((await app.inject(url)).json()[field]).toBe(false);
    expect(await responsesWsReuseConfig.isEnabled()).toBe(false);
    for (const enabled of [true, false]) {
      const response = await app.inject({ method: "POST", url, payload: { [field]: enabled } });
      expect(response.statusCode).toBe(200);
      expect(rows.get(configKey)).toBe(String(enabled));
      expect(await responsesWsReuseConfig.isEnabled()).toBe(enabled);
      expect((await app.inject(url)).json()[field]).toBe(enabled);
    }
  } finally {
    await app.close();
  }
});

it("refreshes the cached setting from another instance and shares concurrent refreshes", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  await responsesWsReuseConfig.save(false);
  rows.set(configKey, "true");
  clock.mockReturnValue(now + 4_999);
  expect(await responsesWsReuseConfig.isEnabled()).toBe(false);
  expect(systemConfigDb.get).not.toHaveBeenCalled();

  clock.mockReturnValue(now + 5_000);
  expect(await Promise.all([responsesWsReuseConfig.isEnabled(), responsesWsReuseConfig.isEnabled()]))
    .toEqual([true, true]);
  expect(systemConfigDb.get).toHaveBeenCalledExactlyOnceWith(configKey);
});

it("stops reusing connections when a cache refresh cannot read the setting", async () => {
  await responsesWsReuseConfig.save(true);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5_000);
  vi.mocked(systemConfigDb.get).mockRejectedValueOnce(new Error("database unavailable"));

  expect(await responsesWsReuseConfig.isEnabled()).toBe(false);
  expect(systemConfigDb.get).toHaveBeenCalledExactlyOnceWith(configKey);
});

it("rejects non-boolean WebSocket reuse settings before writing any settings", async () => {
  const app = buildApp();
  try {
    const response = await app.inject({
      method: "POST", url, payload: { [field]: "false", allowRegistration: false },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.param).toBe(field);
    expect(systemConfigDb.set).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
