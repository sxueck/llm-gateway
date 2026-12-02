import { expect, test } from "vitest";
import { withConnection } from "../src/helpers/db.js";
import { ctx } from "./helpers.js";

function client(token?: string) {
  return async (path: string, method = "GET", body?: unknown, status = 200) => {
    const response = await fetch(`${ctx().gatewayBaseUrl}/api${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: JSON.stringify(body),
    });
    expect(response.status, path).toBe(status);
    return response.json();
  };
}

const password = "e2e-password-123456";
const statsPath = "/me/stats?includeUsage=true";

test("personal cache and model usage respect the bound request window; model limits are read-only configuration", async () => {
  const guest = client();
  const { token } = await guest("/auth/login", "POST", { username: "e2e-admin", password });
  const admin = client(token);
  const settings = "/admin/config/system-settings";
  await admin(settings, "POST", { allowRegistration: true });
  const register = (username: string) => guest("/auth/register", "POST", { username, password });
  const [alice, bob] = await Promise.all([register("usage-alice"), register("usage-bob")])
    .finally(() => admin(settings, "POST", { allowRegistration: false }));
  const self = client(alice.token);
  const other = client(bob.token);
  const issue = async (name: string, personalOwnerId?: string, disableLogging = false): Promise<string> =>
    (await admin("/admin/virtual-keys", "POST", { name, keyType: "auto", personalOwnerId, disableLogging })).virtualKey.id;
  const ownId = await issue("Alice's usage key", alice.user.id);
  const otherId = await issue("Bob's usage key", bob.user.id);
  const offId = await issue("Logging off", alice.user.id, true);
  const sharedId = await issue("Shared usage key");
  const access = "/admin/user-access";
  await admin(`${access}/bindings`, "POST", { userId: alice.user.id, virtualKeyIds: [sharedId] });

  const quotas = "/admin/virtual-keys/quotas/bulk";
  await admin(quotas, "PUT", { virtualKeyIds: [ownId], period: "daily", quotas: [{ model: "model-a", limitMillions: 1.234 }] });
  await admin(quotas, "PUT", { virtualKeyIds: [ownId], period: "weekly", quotas: [{ model: "model-a", limitMillions: 3 }, { model: "model-b", limitMillions: 0.5 }] });
  await admin(quotas, "PUT", { virtualKeyIds: [otherId], period: "daily", quotas: [{ model: "other-only", limitMillions: 1 }] });
  await admin(quotas, "PUT", { virtualKeyIds: [sharedId], period: "weekly", quotas: [{ model: "shared-only", limitMillions: 2 }] });

  const keys = Object.fromEntries((await self("/me/virtual-keys")).virtualKeys.map((key: { id: string; modelQuotas: unknown }) => [key.id, key.modelQuotas]));
  expect(keys).toEqual({
    [ownId]: [
      { model: "model-a", limitMillions: 1.234, weeklyLimitMillions: 3 },
      { model: "model-b", limitMillions: null, weeklyLimitMillions: 0.5 },
    ],
    [offId]: [],
    [sharedId]: [{ model: "shared-only", limitMillions: null, weeklyLimitMillions: 2 }],
  });
  expect((await other("/me/virtual-keys")).virtualKeys.map((key: { id: string }) => key.id)).toEqual([otherId]);
  await self(quotas, "PUT", {}, 403);

  await withConnection(ctx().mysql, async (conn) => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    await conn.query("UPDATE user_virtual_keys SET created_at = ? WHERE user_id = ? AND virtual_key_id = ?", [now - 3 * day, alice.user.id, ownId]);
    await conn.query(`INSERT INTO api_requests
      (id, virtual_key_id, model, created_at, status, prompt_tokens, completion_tokens, cached_tokens, cache_hit)
      VALUES ?`, [[
      ["usage-recent", ownId, "model-a", now, "success", 100, 25, 20, 0],
      ["usage-replay", ownId, "model-a", now, "success", 1000, 100, 0, 1],
      ["usage-older", ownId, "model-b", now - 2 * day, "error", 300, 50, 150, 0],
      ["usage-prebind", ownId, "prebind-only", now - 4 * day, "success", 900, 50, 700, 0],
      ["usage-other", otherId, "other-only", now, "success", 900, 50, 800, 0],
      ["usage-off", offId, "off-only", now, "success", 900, 50, 850, 0],
      ["usage-shared", sharedId, "shared-only", now, "success", 900, 50, 900, 0],
    ]]);
  });

  const expanded = await self(statsPath);
  const figures = {
    last24h: { totalRequests: 3, failedRequests: 0, totalTokens: 1075 },
    last7d: { totalRequests: 5, failedRequests: 1, totalTokens: 2375 },
    sharedLast7d: { totalRequests: 0, failedRequests: 0, totalTokens: 0 },
  };
  expect(expanded).toMatchObject(figures);
  expect(expanded.usage).toEqual({
    cache24h: { promptTokens: 1000, cachedTokens: 920 },
    cache7d: { promptTokens: 2200, cachedTokens: 1770 },
    models7d: [
      { model: "prebind-only", totalRequests: 1, totalTokens: 950 },
      { model: "shared-only", totalRequests: 1, totalTokens: 950 },
      { model: "model-b", totalRequests: 1, totalTokens: 350 },
      { model: "model-a", totalRequests: 2, totalTokens: 125 },
    ],
  });
  const legacy = await self("/me/stats");
  expect(legacy).toMatchObject(figures);
  expect(legacy).not.toHaveProperty("usage");
  expect((await other(statsPath)).usage.models7d).toEqual([{ model: "other-only", totalRequests: 1, totalTokens: 950 }]);
  await guest(statsPath, "GET", undefined, 401);

  const binding = `${access}/users/${alice.user.id}/bindings/${ownId}`;
  await admin(binding, "DELETE");
  expect((await self(statsPath)).usage.models7d).toEqual([{ model: "shared-only", totalRequests: 1, totalTokens: 950 }]);
  expect((await self("/me/virtual-keys")).virtualKeys.map((key: { id: string }) => key.id)).not.toContain(ownId);
  await admin(`${access}/bindings`, "POST", { userId: alice.user.id, virtualKeyIds: [ownId] });
  expect((await self(statsPath)).usage.models7d).toEqual([
    { model: "prebind-only", totalRequests: 1, totalTokens: 950 },
    { model: "shared-only", totalRequests: 1, totalTokens: 950 },
    { model: "model-b", totalRequests: 1, totalTokens: 350 },
    { model: "model-a", totalRequests: 2, totalTokens: 125 },
  ]);
});
