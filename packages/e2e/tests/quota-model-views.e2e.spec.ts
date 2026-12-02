import { expect, test } from "vitest";
import type { RowDataPacket } from "mysql2/promise";
import { withConnection } from "../src/helpers/db.js";
import { ctx } from "./helpers.js";

async function invoke(path: string, token?: string, method = "GET", data?: unknown) {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (data !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(new URL(`/api${path}`, ctx().gatewayBaseUrl), { method, headers, body: JSON.stringify(data) });
  expect(response.status, path).toBe(200);
  return response.json();
}

test("quota views include unmetered bound model names without returning unrelated catalog models", async () => {
  const password = "e2e-password-123456";
  const { token: admin } = await invoke("/auth/login", undefined, "POST", { username: "e2e-admin", password });
  const settings = "/admin/config/system-settings";
  const { allowRegistration } = await invoke(settings, admin);
  await invoke(settings, admin, "POST", { allowRegistration: true });
  const { token, user } = await invoke("/auth/register", undefined, "POST", { username: "quota-model-views-user", password })
    .finally(() => invoke(settings, admin, "POST", { allowRegistration }));
  const { openai, anthropic } = ctx().models;
  const modelIds = await withConnection(ctx().mysql, async conn => {
    const [rows] = await conn.query<RowDataPacket[]>("SELECT id FROM models WHERE name IN (?)", [[openai, anthropic]]);
    return rows.map(row => row.id);
  });
  expect(modelIds).toHaveLength(2);
  const { virtualKey } = await invoke("/admin/virtual-keys", admin, "POST", {
    name: "Quota model demo", keyType: "auto", personalOwnerId: user.id, modelIds,
  });
  await invoke("/admin/virtual-keys/quotas/bulk", admin, "PUT", {
    virtualKeyIds: [virtualKey.id], period: "weekly", quotas: [{ model: openai, limitMillions: 0.2 }],
  });
  const { balances } = await invoke("/me/quota-balances", token);
  expect(balances).toEqual([
    { virtualKeyId: virtualKey.id, virtualKeyName: "Quota model demo", enabled: true, model: openai, daily: null, weekly: { limitTokens: 200_000, remainingTokens: 200_000 } },
    { virtualKeyId: virtualKey.id, virtualKeyName: "Quota model demo", enabled: true, model: anthropic, daily: null, weekly: null },
  ]);
});
