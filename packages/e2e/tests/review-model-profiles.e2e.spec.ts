import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { ctx } from "./helpers.js";

const review = { id: "com.llm-gateway.review", version: "1.1.0" };

test.skipIf(!process.env.AGENT_WORKER_MODEL_PROFILES)("Review 1.1.0 admits and persists only deployment-selected gateway models", async () => {
  const { gatewayBaseUrl, virtualKeys, models } = ctx();
  const key = virtualKeys[models.openai];
  const api = (path: string, token: string | undefined, method = "GET", body?: object) =>
    fetch(`${gatewayBaseUrl}/api${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const login = await api("/auth/login", undefined, "POST", { username: "e2e-admin", password: "e2e-password-123456" });
  expect(login.status).toBe(200);
  const { token } = await login.json() as { token: string };
  const catalog = await api("/admin/worker-plugins", token);
  expect(catalog.status).toBe(200);
  expect(await catalog.json()).toMatchObject({ plugins: expect.arrayContaining([expect.objectContaining({
    ...review, profile_source: "deployment", model_profile: models.openai,
    allowed_profiles: [models.openai, models.anthropic, "missing-ci-model", "search-deep"],
  })]) });

  const path = "retry.ts";
  const content = "export const maxRetries = 3;\n";
  const snapshot = await api("/agent/snapshots", key, "POST", {
    source: "pi_local_worktree", repository: { display_name: "review-model-e2e" },
    manifest: { format_version: 1, files: [{ path, sha256: createHash("sha256").update(content).digest("hex"), size: Buffer.byteLength(content) }] },
  });
  expect(snapshot.status).toBe(201);
  const { snapshot_id: snapshotId } = await snapshot.json() as { snapshot_id: string };
  const runIds: string[] = [];
  try {
    const uploaded = await fetch(`${gatewayBaseUrl}/api/agent/snapshots/${snapshotId}/objects/${path}`, {
      method: "PUT", headers: { authorization: `Bearer ${key}`, "content-type": "application/octet-stream" }, body: content,
    });
    expect(uploaded.status).toBe(204);
    expect((await api(`/agent/snapshots/${snapshotId}/finalize`, key, "POST", {})).status).toBe(200);
    const payload = {
      plugin: review,
      source: { type: "snapshot", snapshot_id: snapshotId },
      query: "Review the retry budget.",
    };
    const forbidden = await api("/agent/searches", key, "POST", { ...payload, options: { model_profile: models.gemini } });
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({ error: { code: "model_profile_override_forbidden" } });
    const missing = await api("/agent/searches", key, "POST", { ...payload, options: { model_profile: "missing-ci-model" } });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: { code: "model_profile_not_configured" } });

    for (const override of [undefined, models.anthropic]) {
      const expected = override ?? models.openai;
      const created = await api("/agent/searches", key, "POST", {
        ...payload, ...(override ? { options: { model_profile: override } } : {}),
      });
      expect(created.status).toBe(202);
      const run = await created.json() as { run_id: string };
      runIds.push(run.run_id);
      expect(run).toMatchObject({ model_profile: expected, plugin: review });
      const stored = await api(`/agent/searches/${run.run_id}`, key);
      expect(stored.status).toBe(200);
      expect(await stored.json()).toMatchObject({ model_profile: expected, plugin: review });
    }
  } finally {
    for (const id of runIds) await api(`/agent/searches/${id}/cancel`, key, "POST", {});
    expect((await api(`/agent/snapshots/${snapshotId}`, key, "DELETE")).status).toBe(204);
  }
});
