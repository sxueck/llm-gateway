import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { apiClient, ctx, loginAdmin, saveModelPolicy, workerPluginEntry } from "./helpers.js";

const review = { id: "com.llm-gateway.review", version: "1.1.0" };

async function expectError(res: Response, status: number, code: string): Promise<void> {
  const body = await res.json();
  expect(res.status, JSON.stringify(body)).toBe(status);
  expect(body).toMatchObject({ error: { code } });
}

test("model policies are administrator-only and disallow invalid changes", async () => {
  const { gatewayBaseUrl, models } = ctx();
  const token = await loginAdmin();
  const admin = apiClient(gatewayBaseUrl, token);
  const guest = apiClient(gatewayBaseUrl);
  const settings = "/admin/config/system-settings";
  const policy = `/admin/worker-plugins/${review.id}/${review.version}/model-policy`;
  const save = (profiles: string[]) => saveModelPolicy(token, review.id, review.version, profiles);
  const profiles = [models.openai, models.anthropic];
  expect((await save(profiles)).status).toBe(204);
  expect((await guest(policy, "PUT", { model_profiles: [models.gemini] })).status).toBe(401);

  const { allowRegistration } = await (await admin(settings)).json() as { allowRegistration: boolean };
  expect((await admin(settings, "POST", { allowRegistration: true })).status).toBe(200);
  const member = await guest("/auth/register", "POST", { username: "policy-member", password: "e2e-password-123456" })
    .finally(() => admin(settings, "POST", { allowRegistration }));
  expect(member.status).toBe(200);
  const { token: memberToken } = await member.json() as { token: string };
  await expectError(await saveModelPolicy(memberToken, review.id, review.version, [models.gemini]), 403, "forbidden");

  for (const body of [{}, { model_profiles: [] }, { model_profiles: [models.openai, models.openai] }]) {
    await expectError(await admin(policy, "PUT", body), 400, "invalid_request");
  }
  await expectError(await save([models.gemini, "missing-ci-model"]), 400, "model_profile_not_configured");
  const created = await admin("/admin/models", "POST", {
    name: "disabled-policy-model", providerId: "prov-e2e-mock", modelIdentifier: "mock-gpt", enabled: false,
  });
  expect(created.status).toBe(200);
  const { id } = await created.json() as { id: string };
  try {
    await expectError(await save([models.gemini, "disabled-policy-model"]), 400, "model_profile_not_configured");
  } finally {
    expect((await admin(`/admin/models/${id}`, "DELETE")).status).toBe(200);
  }
  await expectError(await saveModelPolicy(token, review.id, "9.9.9", profiles), 404, "not_found");

  const catalog = await admin("/admin/worker-plugins");
  expect(catalog.status).toBe(200);
  const { plugins } = await catalog.json() as { plugins: Array<{ id: string; version: string; profile_source?: string }> };
  const staticPlugin = plugins.find((plugin) => plugin.id === "com.llm-gateway.code-search" && !plugin.profile_source)!;
  await expectError(await saveModelPolicy(token, staticPlugin.id, staticPlugin.version, profiles), 409, "model_policy_not_editable");
  expect(await workerPluginEntry(token, review.id, review.version)).toMatchObject({
    model_profile: models.openai, allowed_profiles: profiles, profile_source: "deployment", allow_client_override: true,
  });
});

test("Review uses persisted model settings for new runs without changing existing runs", async () => {
  const { gatewayBaseUrl, virtualKeys, models } = ctx();
  const token = await loginAdmin();
  const save = (profiles: string[]) => saveModelPolicy(token, review.id, review.version, profiles);
  expect((await save([models.openai, models.anthropic])).status).toBe(204);

  const path = "retry.ts";
  const content = "export const maxRetries = 3;\n";
  const key = virtualKeys[models.openai];
  const api = apiClient(gatewayBaseUrl, key);
  const snapshot = await api("/agent/snapshots", "POST", {
    source: "pi_local_worktree", repository: { display_name: "review-policy-e2e" },
    manifest: { format_version: 1, files: [{ path, sha256: createHash("sha256").update(content).digest("hex"), size: Buffer.byteLength(content) }] },
  });
  expect(snapshot.status).toBe(201);
  const { snapshot_id: snapshotId } = await snapshot.json() as { snapshot_id: string };
  const runIds: string[] = [];
  const createRun = (modelProfile?: string) => api("/agent/searches", "POST", {
    plugin: review, source: { type: "snapshot", snapshot_id: snapshotId }, query: "Review the retry budget.",
    ...(modelProfile ? { options: { model_profile: modelProfile } } : {}),
  });
  const expectRun = async (res: Response, profile: string) => {
    const body = await res.json() as { run_id: string; model_profile: string };
    expect(res.status, JSON.stringify(body)).toBe(202);
    runIds.push(body.run_id);
    expect(body).toMatchObject({ model_profile: profile, plugin: review });
    return body.run_id;
  };
  try {
    const uploaded = await fetch(`${gatewayBaseUrl}/api/agent/snapshots/${snapshotId}/objects/${path}`, {
      method: "PUT", headers: { authorization: `Bearer ${key}`, "content-type": "application/octet-stream" }, body: content,
    });
    expect(uploaded.status).toBe(204);
    expect((await api(`/agent/snapshots/${snapshotId}/finalize`, "POST", {})).status).toBe(200);
    await expectError(await createRun(models.gemini), 403, "model_profile_override_forbidden");
    const initial = await expectRun(await createRun(), models.openai);
    await expectRun(await createRun(models.anthropic), models.anthropic);

    expect((await save([models.anthropic])).status).toBe(204);
    expect(await workerPluginEntry(token, review.id, review.version)).toMatchObject({
      model_profile: models.anthropic, allowed_profiles: [models.anthropic],
    });
    await expectRun(await createRun(), models.anthropic);
    await expectError(await createRun(models.openai), 403, "model_profile_override_forbidden");
    const stored = await api(`/agent/searches/${initial}`);
    expect(stored.status).toBe(200);
    expect(await stored.json()).toMatchObject({ model_profile: models.openai, plugin: review });
  } finally {
    for (const id of runIds) await api(`/agent/searches/${id}/cancel`, "POST", {});
    expect((await api(`/agent/snapshots/${snapshotId}`, "DELETE")).status).toBe(204);
  }
});
