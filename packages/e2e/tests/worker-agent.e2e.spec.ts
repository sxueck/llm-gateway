import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { ctx } from "./helpers.js";

const api = (path: string, token?: string, method = "GET", body?: unknown) =>
  fetch(`${ctx().gatewayBaseUrl}/api${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

function probeBundle(id: string, version: string) {
  return {
    manifest: {
      schema_version: "1",
      id,
      name: "E2E Probe",
      version,
      runtime: { kind: "pi-worker" },
      role: {
        system_prompt: "./prompt.md",
        input_schema: "./input.schema.json",
        output_schema: "./output.schema.json",
      },
      tool_policy: { allow: ["grep_search", "read_file"], deny: [], max_parallel_calls: 2 },
      workspace_policy: { mode: "read_only", allowed_roots: ["/workspace/repo"], exclude_globs: [] },
      execution_policy: {
        max_turns: 4,
        timeout_seconds: 30,
        max_files_read: 10,
        max_total_read_lines: 1000,
        max_result_tokens: 1000,
      },
      model_policy: { profile: "search-fast", allow_client_override: false },
    },
    files: {
      "prompt.md": "Read-only probe prompt.",
      "input.schema.json": JSON.stringify({ type: "object", required: ["query"], properties: { query: { type: "string" } } }),
      "output.schema.json": JSON.stringify({
        type: "object",
        required: ["status", "summary", "files"],
        properties: {
          status: { type: "string", enum: ["completed"] },
          summary: { type: "string", maxLength: 4000 },
          files: {
            type: "array",
            items: {
              type: "object",
              required: ["path", "reason"],
              properties: { path: { type: "string" }, reason: { type: "string" } },
            },
          },
        },
      }),
    },
  };
}

test("worker plugin lifecycle: publish, deprecate, republish, enrollment guard, and delete", async () => {
  expect((await api("/admin/worker-plugins")).status).toBe(401);

  const loginRes = await api("/auth/login", undefined, "POST", {
    username: "e2e-admin",
    password: "e2e-password-123456",
  });
  expect(loginRes.status).toBe(200);
  const { token } = (await loginRes.json()) as { token: string };

  const initialList = (await (await api("/admin/worker-plugins", token)).json()) as { plugins: Array<{ id: string }> };
  expect(initialList.plugins.some((p) => p.id === "com.llm-gateway.code-search")).toBe(true);

  const id = "com.llm-gateway.e2e-probe";
  const version = "1.0.0";
  const pubRes = await api("/admin/worker-plugins", token, "POST", probeBundle(id, version));
  expect(pubRes.status).toBe(201);
  expect(((await pubRes.json()) as { status: string }).status).toBe("published");

  const depRes = await api(`/admin/worker-plugins/${id}/${version}/deprecate`, token, "POST");
  expect(depRes.status).toBe(200);
  expect(((await depRes.json()) as { status: string }).status).toBe("deprecated");

  const repRes = await api(`/admin/worker-plugins/${id}/${version}/republish`, token, "POST");
  expect(repRes.status).toBe(200);
  expect(((await repRes.json()) as { status: string }).status).toBe("published");

  const enrollRes = await api(`/admin/worker-plugins/enrollments/${id}`, token, "PUT", {
    version,
    enabled: true,
    is_default: true,
  });
  expect(enrollRes.status).toBe(200);

  const blockedDel = await api(`/admin/worker-plugins/${id}/${version}`, token, "DELETE");
  expect(blockedDel.status).toBe(409);
  expect(((await blockedDel.json()) as { error: { code: string } }).error.code).toBe("plugin_in_use");

  expect((await api(`/admin/worker-plugins/enrollments/${id}`, token, "DELETE")).status).toBe(200);

  const delRes = await api(`/admin/worker-plugins/${id}/${version}`, token, "DELETE");
  expect(delRes.status).toBe(200);
  expect(((await delRes.json()) as { deleted: boolean }).deleted).toBe(true);

  const afterList = (await (await api("/admin/worker-plugins", token)).json()) as { plugins: Array<{ id: string }> };
  expect(afterList.plugins.some((p) => p.id === id)).toBe(false);
});

test("agent snapshots: cold upload, incremental base_snapshot_id reuse, finalize, and delete", async () => {
  expect((await api("/agent/snapshots", undefined, "POST", {})).status).toBe(401);

  const vk = ctx().virtualKeys[ctx().models.openai];
  const putObject = (id: string, path: string, content: string) =>
    fetch(`${ctx().gatewayBaseUrl}/api/agent/snapshots/${id}/objects/${path}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${vk}`, "content-type": "application/octet-stream" },
      body: content,
    });

  const fileA = "export const a = 1;\n";
  const fileBv1 = "export const b = 1;\n";
  const fileBv2 = "export const b = 2;\n";
  const createdIds: string[] = [];

  try {
    const create1 = await api("/agent/snapshots", vk, "POST", {
      source: "pi_local_worktree",
      repository: { display_name: "e2e-repo", head_commit: "a".repeat(40) },
      manifest: {
        format_version: 1,
        files: [
          { path: "a.ts", sha256: sha256(fileA), size: Buffer.byteLength(fileA) },
          { path: "b.ts", sha256: sha256(fileBv1), size: Buffer.byteLength(fileBv1) },
        ],
        excluded: [],
      },
    });
    expect(create1.status).toBe(201);
    const snap1 = (await create1.json()) as { snapshot_id: string; reused_paths: string[]; upload_paths: string[] };
    createdIds.push(snap1.snapshot_id);
    expect(snap1.reused_paths).toEqual([]);
    expect(snap1.upload_paths.sort()).toEqual(["a.ts", "b.ts"]);

    expect((await putObject(snap1.snapshot_id, "a.ts", fileA)).status).toBe(204);
    expect((await putObject(snap1.snapshot_id, "b.ts", fileBv1)).status).toBe(204);

    const fin1 = await api(`/agent/snapshots/${snap1.snapshot_id}/finalize`, vk, "POST", {});
    expect(fin1.status).toBe(200);
    expect(((await fin1.json()) as { status: string }).status).toBe("ready");

    const get1 = await api(`/agent/snapshots/${snap1.snapshot_id}`, vk);
    expect(get1.status).toBe(200);
    expect(((await get1.json()) as { file_count: number }).file_count).toBe(2);

    const create2 = await api("/agent/snapshots", vk, "POST", {
      source: "pi_local_worktree",
      repository: { display_name: "e2e-repo", head_commit: "b".repeat(40) },
      base_snapshot_id: snap1.snapshot_id,
      manifest: {
        format_version: 1,
        files: [
          { path: "a.ts", sha256: sha256(fileA), size: Buffer.byteLength(fileA) },
          { path: "b.ts", sha256: sha256(fileBv2), size: Buffer.byteLength(fileBv2) },
        ],
        excluded: [],
      },
    });
    expect(create2.status).toBe(201);
    const snap2 = (await create2.json()) as { snapshot_id: string; reused_paths: string[]; upload_paths: string[] };
    createdIds.push(snap2.snapshot_id);
    expect(snap2.reused_paths).toEqual(["a.ts"]);
    expect(snap2.upload_paths).toEqual(["b.ts"]);

    expect((await putObject(snap2.snapshot_id, "b.ts", fileBv2)).status).toBe(204);

    const fin2 = await api(`/agent/snapshots/${snap2.snapshot_id}/finalize`, vk, "POST", {});
    expect(fin2.status).toBe(200);
    expect(((await fin2.json()) as { status: string }).status).toBe("ready");

    const get2 = await api(`/agent/snapshots/${snap2.snapshot_id}`, vk);
    expect(get2.status).toBe(200);
    expect(((await get2.json()) as { file_count: number }).file_count).toBe(2);
  } finally {
    for (const id of createdIds) {
      expect((await api(`/agent/snapshots/${id}`, vk, "DELETE")).status).toBe(204);
    }
  }
});
