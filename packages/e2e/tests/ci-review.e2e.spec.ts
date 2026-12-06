import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { MOCK_UPSTREAM_KEY } from "../src/helpers/env.js";
import { ctx } from "./helpers.js";

const exec = promisify(execFile);
const script = fileURLToPath(new URL("../../../scripts/ci-review.mjs", import.meta.url));
const model = "search-deep";
const upstreamModel = "mock-review";
const path = "retry.ts";
const content = "export const retries = Infinity;\n";
const report = {
  status: "completed",
  coverage: "complete",
  summary: "Reviewed the retry limit.",
  findings: [{
    path, start_line: 1, end_line: 1, severity: "high", title: "Unbounded retries",
    reason: "Retries never reach the limit.", recommendation: "Set a finite number of retries.",
  }],
  files: [],
  uncertainties: [],
};

function startReviewUpstream() {
  const calls: Array<{ model: string; messages: Array<{ role: string; content: string | null }> }> = [];
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const tool = calls.length === 1
      ? { name: "read_file", arguments: JSON.stringify({ path }) }
      : { name: "submit_result", arguments: JSON.stringify({ result: report }) };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      id: `chatcmpl-review-${calls.length}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: upstreamModel,
      choices: [{
        index: 0,
        message: { role: "assistant", content: null, tool_calls: [{ id: `call_${calls.length}`, type: "function", function: tool }] },
        finish_reason: "tool_calls",
      }],
      usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
    }));
  }).listen(0, "127.0.0.1");
  return { calls, server };
}

test.skipIf(process.env.AGENT_WORKER_LOCAL !== "1")("CI Review uses the selected model and returns a cited report through the gateway", async () => {
  const { gatewayBaseUrl, virtualKeys, models } = ctx();
  const key = virtualKeys[models.openai];
  const jsonApi = (endpoint: string, method: string, token: string | undefined, body: object) =>
    fetch(`${gatewayBaseUrl}/api${endpoint}`, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const { server, calls } = startReviewUpstream();
  let snapshotId: string | undefined;
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("mock upstream did not bind to TCP");
    const upstreamUrl = `http://127.0.0.1:${address.port}/v1`;
    const login = await jsonApi("/auth/login", "POST", undefined, { username: "e2e-admin", password: "e2e-password-123456" });
    expect(login.status).toBe(200);
    const { token } = await login.json() as { token: string };
    const catalog = await fetch(`${gatewayBaseUrl}/api/admin/worker-plugins`, { headers: { authorization: `Bearer ${token}` } });
    expect(catalog.status).toBe(200);
    expect(await catalog.json()).toMatchObject({ plugins: expect.arrayContaining([expect.objectContaining({
      id: "com.llm-gateway.review", version: "1.1.0", model_profile: models.openai,
      allowed_profiles: expect.arrayContaining([model]),
    })]) });
    const provider = await jsonApi("/admin/providers", "POST", token, {
      id: "prov-e2e-review", name: "E2E CI Review", apiKey: MOCK_UPSTREAM_KEY,
      baseUrl: upstreamUrl, protocolMappings: { openai: upstreamUrl }, enabled: true,
    });
    expect(provider.ok, await provider.text()).toBe(true);
    const createModel = await jsonApi("/admin/models", "POST", token, {
      name: model, providerId: "prov-e2e-review", modelIdentifier: upstreamModel, enabled: true,
    });
    expect(createModel.ok, await createModel.text()).toBe(true);

    const snapshot = await jsonApi("/agent/snapshots", "POST", key, {
      source: "pi_local_worktree", repository: { display_name: "ci-review-e2e", head_commit: "a".repeat(40) },
      manifest: { format_version: 1, files: [{ path, sha256: createHash("sha256").update(content).digest("hex"), size: Buffer.byteLength(content) }] },
    });
    expect(snapshot.status).toBe(201);
    ({ snapshot_id: snapshotId } = await snapshot.json() as { snapshot_id: string });
    const upload = await fetch(`${gatewayBaseUrl}/api/agent/snapshots/${snapshotId}/objects/${path}`, {
      method: "PUT", headers: { authorization: `Bearer ${key}`, "content-type": "application/octet-stream" }, body: content,
    });
    expect(upload.status).toBe(204);
    expect((await jsonApi(`/agent/snapshots/${snapshotId}/finalize`, "POST", key, {})).status).toBe(200);

    const rejected = await jsonApi("/agent/searches", "POST", key, {
      plugin: { id: "com.llm-gateway.review", version: "1.1.0" },
      source: { type: "snapshot", snapshot_id: snapshotId },
      query: "Audit retry.ts for retry budget regressions.",
      options: { model_profile: models.gemini },
    });
    expect(rejected.status).toBe(403);
    expect(await rejected.json()).toMatchObject({ error: { code: "model_profile_override_forbidden" } });

    const { stdout, stderr } = await exec(process.execPath, [script], {
      timeout: 30_000,
      env: {
        GATEWAY_URL: gatewayBaseUrl, GATEWAY_VIRTUAL_KEY: key, REVIEW_SNAPSHOT_ID: snapshotId,
        REVIEW_QUERY: "Audit retry.ts for retry budget regressions.", REVIEW_MODEL_PROFILE: model,
        REVIEW_FAIL_ON: "critical", REVIEW_TIMEOUT_SECONDS: "25",
      },
    });
    expect(stderr).toMatch(/^CI Review asr_[\w-]+: passed \(1 findings\)$/m);
    expect(JSON.parse(stdout)).toMatchObject({ ...report, usage: { model_profile: model } });
    expect(calls.map((call) => call.model)).toEqual([upstreamModel, upstreamModel]);
    expect(calls[1].messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "tool", content: expect.stringContaining(content.trim()) }),
    ]));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (snapshotId) {
      const deleted = await fetch(`${gatewayBaseUrl}/api/agent/snapshots/${snapshotId}`, {
        method: "DELETE", headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(3000),
      });
      expect(deleted.status).toBe(204);
    }
  }
});
