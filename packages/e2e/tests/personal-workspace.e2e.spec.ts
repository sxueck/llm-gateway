import { expect, test } from "vitest";
import { withConnection } from "../src/helpers/db.js";
import { ctx } from "./helpers.js";

function api(path: string, token?: string, method = "GET", body?: unknown) {
  return fetch(`${ctx().gatewayBaseUrl}/api${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function ok(path: string, token?: string, method?: string, body?: unknown) {
  const res = await api(path, token, method, body);
  expect(res.status, path).toBe(200);
  return res.json();
}

test("two accounts see bound personal and shared requests/stats; unbinding revokes access and admin diagnostics stay separate", async () => {
  const password = "e2e-password-123456";
  const { token: admin } = await ok("/auth/login", undefined, "POST", { username: "e2e-admin", password });
  const settings = "/admin/config/system-settings";
  const access = "/admin/user-access";
  await ok(settings, admin, "POST", { allowRegistration: true });
  const register = (username: string) => ok("/auth/register", undefined, "POST", { username, password });
  const [a, b] = await Promise.all([register("workspace-a"), register("workspace-b")])
    .finally(() => ok(settings, admin, "POST", { allowRegistration: false }));
  expect([a.user.role, b.user.role]).toEqual(["user", "user"]);
  const issue = async (name: string, personalOwnerId?: string): Promise<string> =>
    (await ok("/admin/virtual-keys", admin, "POST", { name, keyType: "auto", personalOwnerId })).virtualKey.id;
  const aKey = await issue("A personal", a.user.id);
  const bKey = await issue("B personal", b.user.id);
  const shared = await issue("Shared usage only");
  const bind = (userId: string, ...virtualKeyIds: string[]) => api(`${access}/bindings`, admin, "POST", { userId, virtualKeyIds });
  expect((await bind(b.user.id, shared, aKey)).status).toBe(409);
  expect((await ok("/me/virtual-keys", b.token)).virtualKeys.map((k: { id: string }) => k.id)).toEqual([bKey]);
  expect((await bind(a.user.id, shared)).status).toBe(200);
  expect((await bind(b.user.id, shared)).status).toBe(200);

  // Seed deterministic retained rows, including one from before the shared binding.
  await withConnection(ctx().mysql, async (conn) => {
    const now = Date.now();
    await conn.query(`INSERT INTO api_requests
      (id, virtual_key_id, created_at, status, prompt_tokens, completion_tokens, request_body, response_body, error_message)
      VALUES ?`, [[
      ["pw-a", aKey, now, "error", 3, 2, "private input", "private output", "upstream timeout: private endpoint"],
      ["pw-b", bKey, now, "success", 30, 20, "private B", null, null],
      ["pw-shared", shared, now, "success", 100, 200, "shared request", null, null],
      ["pw-old", shared, now - 60000, "error", 50, 50, null, null, null],
    ]]);
  });
  const list = "/me/api-requests";
  const zero = { totalRequests: 0, failedRequests: 0, totalTokens: 0 };
  const aStats = { totalRequests: 3, failedRequests: 2, totalTokens: 405 };
  const bStats = { totalRequests: 3, failedRequests: 1, totalTokens: 450 };
  const metadata = await ok(list, a.token);
  expect(metadata.total).toBe(3);
  expect(metadata.data.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining(["pw-a", "pw-shared", "pw-old"]));
  const detail = await ok(`${list}/pw-a`, a.token);
  expect(detail.id).toBe("pw-a");
  expect(detail.failureCategory).toBeTruthy();
  for (const record of [metadata.data[0], detail]) {
    for (const field of ["request_body", "response_body", "request_params_json", "response_meta_json", "error_message", "ip", "session_id"]) {
      expect(record).not.toHaveProperty(field);
    }
    expect(JSON.stringify(record)).not.toContain("private");
  }
  expect(await ok("/me/stats", a.token)).toMatchObject({ last24h: aStats, last7d: aStats, sharedLast7d: zero });
  expect(await ok("/me/stats", b.token)).toMatchObject({ last24h: bStats, last7d: bStats, sharedLast7d: zero });
  expect(await ok(`${list}?virtualKeyId=${aKey}`, b.token)).toMatchObject({ data: [], total: 0 });
  for (const id of ["pw-a", "no-such-record"]) expect((await api(`${list}/${id}`, b.token)).status).toBe(404);
  expect((await api(`${list}/pw-old`, b.token)).status).toBe(200);
  expect((await api("/admin/config/stats/dashboard", b.token)).status).toBe(403);
  expect((await api("/admin/config/logs", b.token)).status).toBe(403);
  expect((await api("/admin/config/stats/dashboard", admin)).status).toBe(200);
  expect((await api("/me/stats")).status).toBe(401);

  // Logging policy and revocation affect already-retained rows without renewing the JWT.
  await ok(`/admin/virtual-keys/${bKey}`, admin, "PUT", { disableLogging: true });
  expect(await ok("/me/stats", b.token)).toMatchObject({ last7d: { totalRequests: 2, failedRequests: 1, totalTokens: 400 } });
  expect((await api(`${list}/pw-b`, b.token)).status).toBe(404);
  await ok(`${access}/users/${a.user.id}/bindings/${aKey}`, admin, "DELETE");
  expect((await api(`${list}/pw-a`, a.token)).status).toBe(404);
  expect(await ok("/me/stats", a.token)).toMatchObject({ last7d: { totalRequests: 2, failedRequests: 1, totalTokens: 400 }, sharedLast7d: zero });
});
