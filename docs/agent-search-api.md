# Agent Search（代码检索）API 使用教程

## 概述

Agent Search 是网关提供的**只读跨文件代码检索**能力：其将一个代码库以「快照」形式上传到网关，然后用虚拟密钥发起一次检索 run，网关在沙箱容器（pi-worker）中运行内置的 `code-search` 插件——一个多轮 tool-use 检索 agent，最终在仓库内定位并解释与查询相关的代码证据，返回结构化结果（summary + 带行号的文件证据列表）。

完整链路：

```
上传快照 → finalize → 创建检索 run → (SSE 事件流) → 轮询结果
```

特点：

- **只读安全**：worker 以只读 workspace 运行，禁止写文件、执行 shell、访问网络；可用工具仅 `grep_search` / `read_file` / `list_directory` / `glob_files`。
- **密钥隔离**：全程只需一个虚拟密钥（`Authorization: Bearer <key>`），worker 接触不到 provider key，也接触不到你的虚拟密钥。
- **计量归户**：检索消耗的模型 token / 费用记账到发起 run 的虚拟密钥名下，可在管理端查看。

需要在流水线中做代码审计时，使用内置 [CI Review 插件和客户端](ci-review.md)。

## 前置条件

1. **虚拟密钥**：在 Web UI 或 `/api/admin/virtual-keys` 创建一个启用状态的虚拟密钥。
2. **内置插件已 seed**：`com.llm-gateway.code-search@1.0.9` 在后端启动时自动发布（幂等 seed），无需手动操作（同时也会内置 seed `com.llm-gateway.plan-mode@0.1.0`）。可用管理端 `GET /api/admin/worker-plugins` 查看当前可用版本。使用 `latest` 可解析到最新可运行版本；若固定了旧版本，需要显式升级。请同时部署新版后端和 `craft-worker` 镜像，以启用新版提示词、排序、证据校验和 ripgrep 正则支持。
3. **模型 profile 已配置**：插件固定使用模型 profile `search-fast`（`allow_client_override: false`，客户端不可覆盖）。网关中必须存在一个**名称恰好为 `search-fast` 且启用**的模型（`models` 表按 `name` 精确匹配，不走别名），建议将其绑定到一个快速、非 reasoning 的模型上，否则检索会很慢。未配置时创建 run 会返回 `model_profile_not_configured`。
4. **Docker 可用**：每个 run 由网关通过 dockerode 启动一个一次性容器（`craft-worker-<runId>`）执行。compose 部署已带 `/var/run/docker.sock` 挂载；二进制部署需要本机 Docker。

## Step 1：上传代码快照

快照是检索的代码来源（当前仅支持 `pi_local_worktree` 类型，即客户端本地工作区打包上传）。快照创建后 **24 小时过期**，且每被一次检索 run 消费就会**滑动续期 24 小时**（只延长、不缩短）：持续使用的快照不会过期，空闲 24 小时后在清理任务的下一次执行时被回收。

### 1.0 增量上传（可选，强烈建议）

在 `POST` body 里加 `base_snapshot_id`（同一虚拟密钥名下已 `ready` 的快照 id），服务端会把 base 中 **sha256 相同**的对象直接复用到新快照，不必重传：

```json
{
  "source": "pi_local_worktree",
  "repository": { "display_name": "my-repo", "head_commit": "a1b2c3d" },
  "manifest": { "format_version": 1, "files": [ /* ... */ ], "excluded": [] },
  "base_snapshot_id": "snap_previous"
}
```

响应多出两个字段，直接决定要 PUT 哪些文件：

- `reused_paths`：服务端已从 base 复制的路径，**不要再 PUT**。
- `upload_paths`：仍需 PUT 的路径全集（不传 base 时等于 manifest 全量）。

复用是按字节重加密的（一快照一 DEK），不是共享密文。base 不满足条件时（不存在、不属于本密钥、非 `ready`）会静默降级为全量上传，`upload_paths` 即为全量。只改一个文件时 `upload_paths` 通常只有那一个文件——把上传从「整仓」降到「增量」，这是冷启动之外最大的耗时来源。

### 1.1 创建快照

`POST /api/agent/snapshots`

```bash
curl -X POST http://localhost:3000/api/agent/snapshots \
  -H "Authorization: Bearer $VKEY" \
  -H "Content-Type: application/json" \
  -d @snapshot-request.json
```

`snapshot-request.json`（manifest 列出每个文件的 path / sha256 / size，以及被排除的文件和原因）：

```json
{
  "source": "pi_local_worktree",
  "repository": {
    "display_name": "my-repo",
    "git_remote": "https://github.com/acme/my-repo.git",
    "head_commit": "a1b2c3d"
  },
  "manifest": {
    "format_version": 1,
    "files": [
      { "path": "src/index.ts", "sha256": "<sha256-hex>", "size": 1234, "language": "typescript" }
    ],
    "excluded": [
      { "path": ".env", "reason": "forbidden by platform policy" }
    ]
  }
}
```

限制与强制排除（服务端会拒绝接收）：

- 单快照最多 **20,000 个文件**、总大小 **200 MB**、单文件 **10 MB**。
- 强制排除：`.env`、`.env.*`、`.git/**`、`node_modules/**`、`dist/**`、`build/**`、`coverage/**`、`*.pem` / `*.key` / `*.p12` / `*.crt`、`id_rsa*`、`credentials*`、`auth.json`（对任意目录深度生效）。

响应 `201`：

```json
{
  "snapshot_id": "snap_xxx",
  "status": "uploading",
  "file_count": 120,
  "total_size": 345678,
  "expires_at": 1735689600000,
  "object_bundle_format": "sha256-gzip-v1",
  "object_upload_path_template": "/api/agent/snapshots/snap_xxx/objects/{file_path}",
  "finalize_url": "/api/agent/snapshots/snap_xxx/finalize"
}
```

### 1.2 上传文件内容：逐文件 PUT 或 gzip 批量 PUT

两种方式可以用于同一快照，均只上传创建响应中 `upload_paths` 指定的对象。确认上传成功后再 finalize。`scripts/ci-snapshot.mjs` 仅在收到 `object_bundle_format: "sha256-gzip-v1"` 时选择 gzip 批量上传；未宣告时使用逐文件上传。

#### 原版：逐文件上传

`PUT /api/agent/snapshots/:id/objects/<url-encoded 相对路径>`，body 为原始文件字节（`application/octet-stream`）。服务端校验 sha256，不匹配返回 `hash_mismatch`。

```bash
curl -X PUT "http://localhost:3000/api/agent/snapshots/snap_xxx/objects/src%2Findex.ts" \
  -H "Authorization: Bearer $VKEY" \
  -H "Content-Type: application/octet-stream" \
  --data-binary @src/index.ts
```

#### 新版：gzip 批量上传

`PUT /api/agent/snapshots/:id/object-bundles`，请求头 `Content-Type: application/gzip`，body 为 gzip 压缩的二进制批次。解压后依次拼接以下记录，不加分隔符或路径：

1. 对象 SHA-256 的 32 个原始字节（不是 64 字符的十六进制字符串）。
2. 对象的完整原始内容，长度取快照清单中该 SHA-256 对应的 `size`。

每批压缩后最多 11 MiB，解压后最多 10 MiB + 32 字节（含每条记录的 SHA-256）。客户端通常以 8 MiB 为批次目标；允许超过目标的单个文件独立成批。内容相同的文件只发送一份对象。网关核对快照归属、状态、容量、记录边界和 SHA-256，校验通过后加密保存，成功返回 `204`。同一个对象批次可重新发送；不要把 POST 创建快照或 POST 创建审计任务作为同样的重试操作。

以下示例从两个已列在清单中且内容不同的文件生成并上传一个批次：

```bash
node -e '
  const { readFileSync } = require("node:fs");
  const { createHash } = require("node:crypto");
  const { gzipSync } = require("node:zlib");
  const frames = process.argv.slice(1).flatMap((file) => {
    const data = readFileSync(file);
    return [createHash("sha256").update(data).digest(), data];
  });
  process.stdout.write(gzipSync(Buffer.concat(frames), { level: 3 }));
' src/a.ts src/b.ts > snapshot-objects.gz

curl -f -X PUT "$GW/api/agent/snapshots/$SNAP_ID/object-bundles" \
  -H "Authorization: Bearer $VKEY" \
  -H "Content-Type: application/gzip" \
  --data-binary @snapshot-objects.gz
```

### 1.3  finalize

所有文件上传完成后 finalize，状态变为 `ready` 才能用于检索：

```bash
curl -X POST http://localhost:3000/api/agent/snapshots/snap_xxx/finalize \
  -H "Authorization: Bearer $VKEY"
```

漏传文件会返回 `incomplete`。随时可用 `GET /api/agent/snapshots/:id` 查询状态（该响应的 `expires_at` 是服务端权威值，可能因检索消费而晚于创建时返回的那个）；`DELETE /api/agent/snapshots/:id` 删除。

> 批量上传示例脚本见文末「端到端示例」。

## Step 2：创建检索 run

`POST /api/agent/searches`

```bash
curl -X POST http://localhost:3000/api/agent/searches \
  -H "Authorization: Bearer $VKEY" \
  -H "Content-Type: application/json" \
  -d '{
    "plugin": { "id": "com.llm-gateway.code-search", "version": "latest" },
    "source": { "type": "snapshot", "snapshot_id": "snap_xxx" },
    "query": "请求从 /v1/chat/completions 进入后是如何路由到具体 provider 的？",
    "options": {
      "params": {
        "breadth": "medium"
      }
    }
  }'
```

字段说明：

- `plugin.id` / `plugin.version`：插件坐标；`version` 传具体已发布版本，或 `"latest"`（服务端解析为最新可运行版本——非 draft/revoked 中 created_at 最新者；run 记录保存解析后的具体版本）。
- `source.type`：目前仅支持 `"snapshot"`。
- `query`：检索问题（1–8000 字符）。好的 query 是具体的行为/调用链问题，而不是关键词堆砌。
- `options.params`：可选，键值对字典（最多 4 个键），键名和枚举值均按插件 `role.params` 声明校验。`code-search` 支持可选参数 `breadth`：`"quick"`（单轮定向定位）、`"medium"`（默认，适度探索与核实）、`"thorough"`（覆盖备选命名与多位置）。
- `options.model_profile`：可选。`code-search` 固定 `search-fast` 且 `allow_client_override: false`——不传或传同名 `"search-fast"` 均可，传入其他值会返回 `model_profile_override_forbidden`（403）；对开启了 `allow_client_override: true` 的插件（如 `plan-mode`）可用于覆盖默认模型 profile；声明 `model_policy.allowed_profiles` 或 `model_policy.profile_source: "deployment"` 的版本只能从名单选择。`deployment` 名单由管理员保存在网关配置中（Web UI「Worker 插件中心」，或 [`PUT /api/admin/worker-plugins/:id/:version/model-policy`](#worker-插件模型策略)），首项为默认值，保存即生效、无需重启；环境变量 `AGENT_WORKER_MODEL_PROFILES` 已不再读取。所选 profile 必须是已启用的网关模型。

响应 `202`（异步受理）：

```json
{
  "run_id": "asr_xxx",
  "status": "queued",
  "plugin": { "id": "com.llm-gateway.code-search", "version": "1.0.9", "digest": "sha256:..." },
  "model_profile": "search-fast",
  "events_url": "/api/agent/searches/asr_xxx/events",
  "result_url": "/api/agent/searches/asr_xxx",
  "expires_at": 1735689600000
}
```

常见错误：

| HTTP | code | 含义 |
| --- | --- | --- |
| 400 | `unknown_plugin` | 插件 id/version 未发布 |
| 403 | `plugin_revoked` | 插件已被吊销 |
| 400 | `invalid_run_param` | `options.params` 包含插件未声明的键、非法枚举值或缺少必填参数 |
| 403 | `model_profile_override_forbidden` | 插件禁止覆盖 `model_profile`，或所选 profile 不在该插件版本的名单内 |
| 400 | `model_profile_not_configured` | 插件尚未保存模型名单，或选中的网关模型不存在或未启用 |
| 409 | `snapshot_not_ready` | 快照未 finalize |
| 410 | `snapshot_expired` | 快照已过期 |
| 429 | `queue_full` | 排队 run 超过 200 上限 |

## Step 3：获取结果

### 3.1 轮询（推荐）

`GET /api/agent/searches/:id`

```bash
curl http://localhost:3000/api/agent/searches/asr_xxx \
  -H "Authorization: Bearer $VKEY"
```

响应（completed）：

```json
{
  "run_id": "asr_xxx",
  "status": "completed",
  "plugin": { "id": "...", "version": "1.0.9", "digest": "sha256:..." },
  "source": { "type": "snapshot", "snapshot_id": "snap_xxx", "commit": "a1b2c3d" },
  "model_profile": "search-fast",
  "created_at": 1735603200000,
  "started_at": 1735603203000,
  "completed_at": 1735603212000,
  "expires_at": 1735689600000,
  "cancellation_requested_at": null,
  "error": null,
  "usage": { "turns": 4, "tool_calls": 7, "input_tokens": 31204, "output_tokens": 1203, "cost": 0.0018 },
  "result": {
    "run_id": "asr_xxx",
    "status": "completed",
    "repository": { "source_type": "snapshot", "snapshot_id": "snap_xxx", "commit": "a1b2c3d" },
    "summary": "请求在 routes/proxy/... 中经过 model-resolver 解析……",
    "files": [
      {
        "path": "packages/backend/src/routes/proxy/index.ts",
        "start_line": 88,
        "end_line": 142,
        "reason": "chat completions 路由入口，调用 model-resolver",
        "evidence": "const resolved = await resolveModel(...)"
      }
    ],
    "uncertainties": [],
    "next_questions": ["fallback 策略在 resolveProvider 中如何选择下一个 provider？"],
    "usage": { "plugin": "com.llm-gateway.code-search", "model_profile": "search-fast", "turns": 4, "tool_calls": 7, "input_tokens": 31204, "output_tokens": 1203, "cost": 0.0018 }
  }
}
```

- `status` 生命周期：`queued → running → completed / failed / cancelled / timed_out / budget_exceeded`；run 结果的 `expires_at` 固定为创建后 24 小时，**不随查询续期**（滑动续期仅适用于快照，见 Step 1）；终止态超过 `expires_at` 后返回 `expired`，且 `result` 不再可读——请及时取回结果。
- `result.files[].path` 为仓库根相对路径；`start_line`/`end_line` 是 agent 实际读过的行区间。
- `result` 只有 `completed` 时非空；失败时看 `error.code` / `error.message`。

### 3.2 SSE 事件流（需要实时进度时）

`GET /api/agent/searches/:id/events`，标准 Server-Sent Events：

```bash
curl -N http://localhost:3000/api/agent/searches/asr_xxx/events \
  -H "Authorization: Bearer $VKEY"
```

每条事件格式：

```
id: 12
event: tool.completed
data: {"run_id":"asr_xxx","seq":12,"type":"tool.completed","payload":{...},"created_at":1735603204000}
```

事件类型：`run.queued`、`run.started`、`source.resolved`、`worker.started`、`tool.started`、`tool.completed`、`model.completed`（进度类），终态事件 `run.completed` / `run.failed` / `run.cancelled` 后服务端自动关闭流。断线重连用请求头 `Last-Event-ID` 或查询参数 `?after=<seq>` 从上次序号续传；流内有 15s 心跳注释 `: ping`。

### 3.3 取消

`POST /api/agent/searches/:id/cancel`（幂等，对终止态 run 是 no-op）：

```bash
curl -X POST http://localhost:3000/api/agent/searches/asr_xxx/cancel \
  -H "Authorization: Bearer $VKEY"
```

## Worker 插件模型策略

`profile_source: "deployment"` 的插件版本（如 Review 1.1.0）没有固定模型，名单由管理员保存到网关配置。`GET /api/admin/worker-plugins` 的字段不变：`model_profile` 为默认（名单首项），`allowed_profiles` 为完整名单。

`PUT /api/admin/worker-plugins/:id/:version/model-policy`（管理员 JWT）：

```bash
curl -X PUT http://localhost:3000/api/admin/worker-plugins/com.llm-gateway.review/1.1.0/model-policy \
  -H "Authorization: Bearer $ADMIN_JWT" -H "Content-Type: application/json" \
  -d '{"model_profiles":["ci-audit","ci-audit-deep"]}'
```

- 请求体 `model_profiles`：非空、无重复、最多 100 项的字符串数组。首项为默认模型，其余为允许客户端覆盖的 profile；每一项都必须是**已启用**的网关模型名。
- 只能从 `published` 或 `deprecated` 的 `deployment` 版本保存。成功返回 `204`。同一插件 ID 下的 `deployment` 版本共用该名单；无需重启，只影响之后创建的 run。
- 错误：`400 invalid_request`（请求体不符合 schema）、`400 model_profile_not_configured`（任一模型不存在或未启用，整份名单不保存）、`403 forbidden`（非管理员，名单不变）、`404`（插件或版本不存在）、`409 model_policy_not_editable`（插件 manifest 不是 `deployment` 来源，或版本已吊销等不可编辑状态）。

名单存于数据库 `system_config`，随网关配置备份导出；旧的环境变量 `AGENT_WORKER_MODEL_PROFILES` 已不再读取，升级步骤见 [CI Review](ci-review.md#从旧版本升级)。

## 配额与行为说明

Code Search v1.0.9 的预算和检索行为：

- 最多 **8 轮**对话、总超时 **120 秒**。读预算为 **60 次文件读取 / 累计 9000 行**，结果上限 **4000 tokens**。可通过 `options.params.breadth`（`quick` / `medium` / `thorough`）在 8 轮预算内调节探索深度；已有足够证据时直接提交，最后一轮仅提交结果。
- `grep_search` 使用 ripgrep 正则语法（如 `(?i)name` 表示不区分大小写）。它先限制每个文件的候选数量，再按定义、调用、路径和查询意图排序。每次最多返回 **24 条匹配**、每文件最多 **3 条**；`context_lines`（0–3）可同时拿到相邻行。标记 `capped` 说明不是穷尽结果，需要时应缩小路径或模式。
- Worker 核对 `files` 中的每个引用范围是否都出现在本次 `grep_search` 或 `read_file` 的输出中。仍使用原结果结构；这项校验不判断 `summary` 的推理是否正确。

参见 [Pi Auto 测试集与实测结果](code-search-evaluation.md)。

## 端到端示例

以下脚本把一个 git 仓库打包成快照并发起检索：

```bash
#!/usr/bin/env bash
set -euo pipefail
GW=${GW:-http://localhost:3000}
VKEY=${VKEY:?set VKEY to your virtual key}
REPO_DIR=${1:?usage: $0 <repo-dir> <query>}
QUERY=${2:?usage: $0 <repo-dir> <query>}
cd "$REPO_DIR"

# 生成 manifest：仅收集未被强制排除的文件
FILES_JSON=$(git ls-files -z \
  | grep -zvE '(^|/)(\.env(\..*)?|\.git/|node_modules/|dist/|build/|coverage/)' \
  | grep -zvE '\.(pem|key|p12|crt)$' \
  | while IFS= read -r -d '' f; do
      sha=$(sha256sum "$f" | cut -d' ' -f1)
      size=$(stat -c%s "$f")
      printf '{"path":"%s","sha256":"%s","size":%s},' "$f" "$sha" "$size"
    done | sed 's/,$//')

SNAP=$(curl -sf -X POST "$GW/api/agent/snapshots" \
  -H "Authorization: Bearer $VKEY" -H "Content-Type: application/json" \
  -d "{\"source\":\"pi_local_worktree\",\"repository\":{\"display_name\":\"$(basename "$PWD")\",\"head_commit\":\"$(git rev-parse --short HEAD 2>/dev/null || true)\"},\"manifest\":{\"format_version\":1,\"files\":[${FILES_JSON}],\"excluded\":[]}}")
SNAP_ID=$(echo "$SNAP" | python3 -c 'import sys,json;print(json.load(sys.stdin)["snapshot_id"])')
echo "snapshot: $SNAP_ID"

git ls-files -z \
  | grep -zvE '(^|/)(\.env(\..*)?|\.git/|node_modules/|dist/|build/|coverage/)' \
  | grep -zvE '\.(pem|key|p12|crt)$' \
  | while IFS= read -r -d '' f; do
      curl -sf -X PUT "$GW/api/agent/snapshots/$SNAP_ID/objects/$(python3 -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=""))' "$f")" \
        -H "Authorization: Bearer $VKEY" -H "Content-Type: application/octet-stream" \
        --data-binary "@$f"
    done
curl -sf -X POST "$GW/api/agent/snapshots/$SNAP_ID/finalize" -H "Authorization: Bearer $VKEY" > /dev/null
echo "snapshot ready"

RUN=$(curl -sf -X POST "$GW/api/agent/searches" \
  -H "Authorization: Bearer $VKEY" -H "Content-Type: application/json" \
  -d "{\"plugin\":{\"id\":\"com.llm-gateway.code-search\",\"version\":\"latest\"},\"source\":{\"type\":\"snapshot\",\"snapshot_id\":\"$SNAP_ID\"},\"query\":$(python3 -c 'import json,sys;print(json.dumps(sys.argv[1]))' "$QUERY")}")
RUN_ID=$(echo "$RUN" | python3 -c 'import sys,json;print(json.load(sys.stdin)["run_id"])')
echo "run: $RUN_ID"

while :; do
  STATUS=$(curl -sf "$GW/api/agent/searches/$RUN_ID" -H "Authorization: Bearer $VKEY")
  S=$(echo "$STATUS" | python3 -c 'import sys,json;print(json.load(sys.stdin)["status"])')
  echo "status: $S"
  case "$S" in
    completed|failed|cancelled|timed_out|budget_exceeded|expired) break ;;
  esac
  sleep 3
done
echo "$STATUS" | python3 -m json.tool
```

## 附录：worker 内部协议（自定义 worker 开发参考）

以下端点面向网关拉起的 worker 容器，**不面向终端用户**，鉴权使用一次性 service token（`X-Agent-Service-Token` 头，由网关在创建 run 时生成并注入容器环境变量 `AGENT_SERVICE_TOKEN`）。列出仅供开发自定义插件/worker 时参考：

| 端点 | 说明 |
| --- | --- |
| `POST /api/internal/agent/completions` | worker 的模型通道。body 需含 `run_id`、`model_profile`（必须与 run 绑定值一致）、`turn`、`messages`、`tools`、`max_tokens`。网关注入 `x-agent-loopback` 后借道 `/v1/chat/completions` 的完整路由/fallback/计量链路，用量记账到 run 归属的虚拟密钥。响应为 OpenAI chat completion JSON（非流式）。 |
| `POST /api/internal/agent/runs/:runId/events` | 上报进度事件，仅白名单 `tool.started` / `tool.completed` / `model.completed`（204）。 |
| `POST /api/internal/agent/runs/:runId/report` | 上报终态：`kind` 为 `completed`（带 result + usage）/ `failed`（error_code + error_message）/ `budget_exceeded`。终态必须送达，否则 scheduler 按 `worker_exited_without_result` 判失败。 |

worker 容器启动环境变量：`AGENT_PLUGIN_FILE`（插件 bundle + query 的 JSON 文件）、`AGENT_RUN_ID`、`AGENT_GATEWAY_INTERNAL_URL`（内部地址，走 host-gateway）、`AGENT_SERVICE_TOKEN`、`AGENT_WORKSPACE_ROOT`（默认 `/workspace/repo`，只读挂载）。参考实现见 `packages/worker/src/`。

> 注意：`x-agent-loopback` token 是单进程内存随机值，模型 profile 的 loopback 解析仅在网关单进程部署下生效。
