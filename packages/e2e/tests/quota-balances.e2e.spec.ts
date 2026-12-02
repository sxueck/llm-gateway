import { expect, test } from "vitest";
import { withConnection } from "../src/helpers/db.js";
import { ctx } from "./helpers.js";

const quotaPath = "/me/quota-balances";
const dayMs = 24 * 60 * 60 * 1000;

function api(token?: string) {
  return (path: string, method = "GET", body?: unknown) => fetch(`${ctx().gatewayBaseUrl}/api${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function json(response: Promise<Response>) {
  const res = await response;
  expect(res.status, res.url).toBe(200);
  return res.json();
}

test("model quota balances read current committed day and week without widening personal access", async () => {
  const guest = api();
  expect((await guest(quotaPath)).status).toBe(401);
  const password = "e2e-password-123456";
  const { token } = await json(guest("/auth/login", "POST", { username: "e2e-admin", password }));
  const admin = api(token);
  const settings = "/admin/config/system-settings";
  const { gatewayTimezone, allowRegistration } = await json(admin(settings));
  await json(admin(settings, "POST", { allowRegistration: true }));
  const register = (username: string) => json(guest("/auth/register", "POST", { username, password }));
  const [alice, bob] = await Promise.all([register("balance-alice"), register("balance-bob")])
    .finally(() => json(admin(settings, "POST", { allowRegistration })));
  const self = api(alice.token);
  const other = api(bob.token);
  const issue = async (name: string, personalOwnerId?: string, disableLogging = false): Promise<string> =>
    (await json(admin("/admin/virtual-keys", "POST", { name, keyType: "auto", personalOwnerId, disableLogging }))).virtualKey.id;
  const personal = await issue("Alice quota", alice.user.id);
  const unlimited = await issue("Alice unlimited", alice.user.id);
  const unlogged = await issue("Logging off", alice.user.id, true);
  const outside = await issue("Bob quota", bob.user.id);
  const shared = await issue("Shared quota");
  const access = "/admin/user-access";
  const bind = () => json(admin(`${access}/bindings`, "POST", { userId: alice.user.id, virtualKeyIds: [shared] }));
  await bind();

  const setQuota = (virtualKeyIds: string[], period: "daily" | "weekly", model: string, limitMillions: number) =>
    json(admin("/admin/virtual-keys/quotas/bulk", "PUT", { virtualKeyIds, period, quotas: [{ model, limitMillions }] }));
  await setQuota([personal, unlogged, shared, outside], "daily", "chat", 0.001);
  await setQuota([personal], "weekly", "chat", 0.004);
  await setQuota([personal], "weekly", "other", 0.001);

  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: gatewayTimezone, year: "numeric", month: "2-digit", day: "2-digit" }).format();
  const date = new Date(`${today}T00:00:00Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  const daysAgo = (days: number) => new Date(date.getTime() - days * dayMs).toISOString().slice(0, 10);
  const beforeThisWeek = daysAgo(daysSinceMonday + 1);
  await withConnection(ctx().mysql, async (conn) => {
    await conn.query(`INSERT INTO virtual_key_model_daily_usage
      (usage_date, virtual_key_id, model, consumed_tokens, daily_reset_tokens, weekly_reset_tokens)
      VALUES ?`, [[
      [today, personal, "chat", 800, 100, 200],
      ...(daysSinceMonday ? [[daysAgo(1), personal, "chat", 1200, 0, 100]] : []),
      [beforeThisWeek, personal, "chat", 9000, 0, 0],
      [today, personal, "other", 1500, 0, 0],
      [today, unlogged, "chat", 234, 0, 0],
      [today, shared, "chat", 345, 0, 0],
      [today, outside, "chat", 456, 0, 0],
    ]]);
  });

  const response = await self(quotaPath);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { balances } = await response.json();
  const weeklyChat = { limitTokens: 4000, remainingTokens: daysSinceMonday ? 2300 : 3400 };
  expect(balances).toHaveLength(5);
  expect(balances).toEqual(expect.arrayContaining([
    { virtualKeyId: personal, virtualKeyName: "Alice quota", enabled: true, model: "chat", daily: { limitTokens: 1000, remainingTokens: 300 }, weekly: weeklyChat },
    { virtualKeyId: personal, virtualKeyName: "Alice quota", enabled: true, model: "other", daily: null, weekly: { limitTokens: 1000, remainingTokens: 0 } },
    { virtualKeyId: unlogged, virtualKeyName: "Logging off", enabled: true, model: "chat", daily: { limitTokens: 1000, remainingTokens: null }, weekly: null },
    { virtualKeyId: shared, virtualKeyName: "Shared quota", enabled: true, model: "chat", daily: { limitTokens: 1000, remainingTokens: null }, weekly: null },
    { virtualKeyId: unlimited, virtualKeyName: "Alice unlimited", enabled: true, model: null, daily: null, weekly: null },
  ]));
  expect((await json(other(quotaPath))).balances).toEqual([
    { virtualKeyId: outside, virtualKeyName: "Bob quota", enabled: true, model: "chat", daily: { limitTokens: 1000, remainingTokens: 544 }, weekly: null },
  ]);

  await json(admin("/admin/virtual-keys/quotas/reset-usage", "POST", { virtualKeyId: personal, model: "chat", period: "daily" }));
  expect((await json(self(quotaPath))).balances).toContainEqual({
    virtualKeyId: personal, virtualKeyName: "Alice quota", enabled: true, model: "chat", daily: { limitTokens: 1000, remainingTokens: 1000 }, weekly: weeklyChat,
  });
  await json(admin(`${access}/users/${alice.user.id}/bindings/${personal}`, "DELETE"));
  expect((await json(self(quotaPath))).balances.map((row: { virtualKeyId: string }) => row.virtualKeyId)).not.toContain(personal);
});
