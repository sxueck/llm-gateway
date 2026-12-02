import { expect, test } from "vitest";
import { withConnection } from "../src/helpers/db.js";
import { ctx } from "./helpers.js";

const base = "/me/api-requests";
const min = 60_000;

function api(token?: string) {
  return (path: string, method = "GET", data?: unknown) => {
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    if (data !== undefined) headers.set("Content-Type", "application/json");
    return fetch(new URL(`/api${path}`, ctx().gatewayBaseUrl), { method, headers, body: JSON.stringify(data) });
  };
}

async function read(response: Promise<Response>) {
  const result = await response;
  expect(result.status, result.url).toBe(200);
  return result.json();
}

test("personal request context and sessions are confined to the current personal binding", async () => {
  const guest = api();
  const password = "e2e-password-123456";
  const { token: adminToken } = await read(guest("/auth/login", "POST", { username: "e2e-admin", password }));
  const admin = api(adminToken);
  const settings = "/admin/config/system-settings";
  const { allowRegistration } = await read(admin(settings));
  await read(admin(settings, "POST", { allowRegistration: true }));
  const register = (username: string) => read(guest("/auth/register", "POST", { username, password }));
  const [alice, bob] = await Promise.all([register("forensics-alice"), register("forensics-bob")])
    .finally(() => read(admin(settings, "POST", { allowRegistration })));
  const self = api(alice.token);
  const issue = async (name: string, personalOwnerId?: string, disableLogging = false): Promise<string> =>
    (await read(admin("/admin/virtual-keys", "POST", { name, keyType: "auto", personalOwnerId, disableLogging }))).virtualKey.id;
  const main = await issue("Forensics personal", alice.user.id);
  const secondary = await issue("Forensics secondary", alice.user.id);
  const other = await issue("Forensics private B", bob.user.id);
  const shared = await issue("Forensics shared");
  const unlogged = await issue("Forensics unlogged", alice.user.id, true);
  const bindings = "/admin/user-access/bindings";
  const bind = (key: string) => read(admin(bindings, "POST", { userId: alice.user.id, virtualKeyIds: [key] }));
  await bind(shared);

  await withConnection(ctx().mysql, async conn => {
    const now = Date.now();
    await conn.query("UPDATE user_virtual_keys SET created_at = ? WHERE user_id = ? AND virtual_key_id IN (?)",
      [now - 180 * min, alice.user.id, [main, secondary, shared, unlogged]]);
    await conn.query("UPDATE user_virtual_keys SET created_at = ? WHERE user_id = ? AND virtual_key_id = ?",
      [now - 180 * min, bob.user.id, other]);
    const row = (id: string, key: string, minutesAgo: number, ip: string | null, sessionId: string | null) =>
      [id, key, now - minutesAgo * min, ip, sessionId, "model", "success", 200, 40, 80, 0, 36, 70, "legacy request", "legacy response", "private upstream error"];
    await conn.query(`INSERT INTO api_requests (id, virtual_key_id, created_at, ip, session_id, model, status,
      prompt_tokens, completion_tokens, cached_tokens, cache_hit, tffb_ms, compression_saved_tokens, request_body, response_body, error_message)
      VALUES ?`, [[
      row("forensics-explicit-1", main, 12, "192.0.2.21", "same-session"),
      row("forensics-explicit-2", main, 11, "192.0.2.21", "same-session"),
      row("forensics-before-bind", main, 181, "192.0.2.21", "same-session"),
      row("forensics-other-key", secondary, 10, "192.0.2.21", "same-session"),
      row("forensics-other-user", other, 10, "192.0.2.21", "same-session"),
      row("forensics-shared", shared, 10, "192.0.2.21", "same-session"),
      row("forensics-unlogged", unlogged, 10, "192.0.2.21", "same-session"),
      row("forensics-heuristic-old", main, 80, null, null),
      row("forensics-heuristic-1", main, 10, null, null),
      row("forensics-heuristic-2", main, 9, null, null),
      row("forensics-heuristic-other-key", secondary, 8, null, null),
    ]]);
    await conn.query("INSERT INTO api_request_payloads (request_id, request_body, response_body, created_at) VALUES (?, ?, ?, ?)",
      ["forensics-explicit-1", "preferred request", null, now]);
  });

  const id = "forensics-explicit-1";
  const context = `${base}/${id}/context`;
  const metrics = { cachedTokens: 80, cacheHit: false, tffbMs: 36, compressionSavedTokens: 70 };
  const detail = await read(self(`${base}/${id}`));
  expect(detail.metrics).toEqual(metrics);
  for (const field of ["ip", "session_id", "request_body", "response_body", "error_message"]) expect(detail).not.toHaveProperty(field);
  const listing = await read(self(`${base}?virtualKeyId=${main}`));
  expect(listing.data.find((row: { id: string }) => row.id === id).metrics).toEqual(metrics);
  const response = await self(context);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await read(Promise.resolve(response))).toEqual({ requestBody: "preferred request", responseBody: "legacy response", ip: "192.0.2.21", sessionId: "same-session" });
  expect(await read(self(`${base}/${id}/session`))).toMatchObject({
    sessionId: "same-session", strategy: "explicit", anchorIndex: 1,
    requests: [{ id: "forensics-before-bind" }, { id }, { id: "forensics-explicit-2" }],
  });
  expect(await read(self(`${base}/forensics-heuristic-2/session`))).toMatchObject({
    sessionId: null, strategy: "heuristic", anchorIndex: 1,
    requests: [{ id: "forensics-heuristic-1" }, { id: "forensics-heuristic-2" }],
  });
  for (const suffix of ["context", "session"]) {
    expect((await guest(`${base}/${id}/${suffix}`)).status).toBe(401);
    for (const allowed of ["before-bind", "shared"]) {
      expect((await self(`${base}/forensics-${allowed}/${suffix}`)).status).toBe(200);
    }
    for (const blocked of ["other-user", "unlogged", "does-not-exist"]) {
      expect((await self(`${base}/forensics-${blocked}/${suffix}`)).status).toBe(404);
    }
  }
  await read(admin(`/admin/user-access/users/${alice.user.id}/bindings/${main}`, "DELETE"));
  expect((await self(context)).status).toBe(404);
  await bind(main);
  expect((await self(context)).status).toBe(200);
  expect((await self(`${base}/${id}/session`)).status).toBe(200);
});
