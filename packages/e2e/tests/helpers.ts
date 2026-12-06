import { beforeEach } from "vitest";
import { loadContext, type E2EContext } from "../src/helpers/context.js";
import { fetchJournal, resetJournal, setJevFailMode, type JournalEntry } from "../src/helpers/mock-upstream.js";
import { pollApiRequestRow } from "../src/helpers/db.js";

let cached: E2EContext | null = null;

export function ctx(): E2EContext {
  if (!cached) cached = loadContext(process.env.E2E_CONTEXT_FILE);
  return cached;
}

export function resetJournalBeforeEach(): void {
  beforeEach(async () => {
    await resetJournal(ctx().mockBaseUrl);
  });
}

export function journal(): Promise<JournalEntry[]> {
  return fetchJournal(ctx().mockBaseUrl);
}

export function journalOf(kind: JournalEntry["kind"]): Promise<JournalEntry[]> {
  return journal().then((all) => all.filter((e) => e.kind === kind));
}

export function bearerHeaders(chain: "openai" | "expert"): Record<string, string> {
  return { "content-type": "application/json", authorization: `Bearer ${virtualKeyFor(chain)}` };
}

/** Anthropic 客户端用 x-api-key，Gemini 客户端用 x-goog-api-key；网关均应识别为虚拟密钥。 */
export function nativeKeyHeader(name: "x-api-key" | "x-goog-api-key", chain: "anthropic" | "gemini"): Record<string, string> {
  return { "content-type": "application/json", [name]: virtualKeyFor(chain) };
}

function virtualKeyFor(chain: "openai" | "anthropic" | "gemini" | "expert"): string {
  const c = ctx();
  const model = chain === "expert" ? c.expertVirtualModel : c.models[chain];
  const key = c.virtualKeys[model];
  if (!key) throw new Error(`no virtual key seeded for ${chain} (model ${model})`);
  return key;
}

/** 上游收到的鉴权值（三种原生协议头取其一，Bearer 前缀去掉后比较）。 */
export function upstreamAuthValue(e: JournalEntry): string | null {
  const raw = e.authorization ?? e.xApiKey ?? e.xGoogApiKey;
  return raw === null ? null : raw.replace(/^Bearer /, "");
}

/** SSE 文本 → data: 载荷列表（保留 [DONE] 原文）。 */
export function sseDataPayloads(text: string): string[] {
  return text
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trim());
}

export { pollApiRequestRow, setJevFailMode };

/** ─── Worker 插件模型策略（管理员边界）──────────────────────────────────────────
 * global-setup 播种的管理员；非管理员凭据由用例临时注册（见 quota-balances 用例）。
 */
export const E2E_ADMIN_CREDENTIALS = { username: "e2e-admin", password: "e2e-password-123456" };

export function apiClient(gatewayBaseUrl: string, token?: string) {
  return (path: string, method = "GET", body?: unknown) =>
    fetch(`${gatewayBaseUrl}/api${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
}

export async function loginAdmin(): Promise<string> {
  const res = await apiClient(ctx().gatewayBaseUrl)("/auth/login", "POST", E2E_ADMIN_CREDENTIALS);
  if (res.status !== 200) throw new Error(`admin login failed: HTTP ${res.status} ${await res.text()}`);
  return ((await res.json()) as { token: string }).token;
}

export interface WorkerPluginCatalogEntry {
  id: string;
  version: string;
  status: string;
  model_profile: string | null;
  profile_source?: "deployment";
  allowed_profiles?: string[];
  allow_client_override: boolean;
}

/** 目录里与 GET /admin/worker-plugins 相同的字段；未知坐标返回 undefined。 */
export async function workerPluginEntry(token: string, id: string, version: string): Promise<WorkerPluginCatalogEntry | undefined> {
  const res = await apiClient(ctx().gatewayBaseUrl, token)("/admin/worker-plugins");
  if (res.status !== 200) throw new Error(`worker plugin catalog failed: HTTP ${res.status} ${await res.text()}`);
  const { plugins } = (await res.json()) as { plugins: WorkerPluginCatalogEntry[] };
  return plugins.find((p) => p.id === id && p.version === version);
}

/** PUT /admin/worker-plugins/:id/:version/model-policy（成功 204）；默认 first，其余为允许覆盖的 profile。 */
export function saveModelPolicy(token: string, id: string, version: string, modelProfiles: unknown): Promise<Response> {
  return apiClient(ctx().gatewayBaseUrl, token)(`/admin/worker-plugins/${id}/${version}/model-policy`, "PUT", { model_profiles: modelProfiles });
}
