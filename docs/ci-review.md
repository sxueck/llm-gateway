# CI Review：在流水线中审计代码

`com.llm-gateway.review@1.1.0` 随后端启动发布，不再绑定任何固定模型名。它按给定范围审计仓库快照，重点检查代码回归、数据完整性、防御性安全控制和关键回归测试缺口。Worker 只读源码，不运行项目代码；报告为每个问题提供严重级别、文件行号、影响和修复建议。

## 配置网关和模型

1. 更新网关后端和 `craft-worker` 镜像，并[启用 Worker](docker-deployment.md#启用-agent-search-craft-worker)。生产环境使用 Docker 执行器。
2. 在网关启用要用于审计的模型（需要支持工具调用）。把**网关模型名**填入插件模型名单，名称不限；不要填上游模型 ID 或别名。
3. 为流水线创建专用虚拟密钥，通过 CI secret 注入。运行费用记在此密钥下。只上传允许发送到网关及所选模型服务的代码，不要上传含密钥或其他敏感内容的快照。

管理员登录 Web UI，进入 **Worker 插件中心 → CI Review → 详情 → 模型策略**，选择**默认模型**（例如 `ci-audit`）并保存。需要让 CI 选用其他模型时，在**其他允许的模型**中选中它（例如 `ci-audit-deep`），再用 `REVIEW_MODEL_PROFILE`（直接调用 API 用 `options.model_profile`）指定该网关模型。
- 名单保存在网关配置（数据库 `system_config`）中，随网关的配置备份一起导出和恢复，不再有对应的环境变量。修改**保存即生效，不需要重启后端**；已创建的 run 沿用创建时的模型，新 run 立即使用新名单。
- 保存的规则：名单非空、不重复，且每一项都必须是**已启用**的网关模型，否则整份名单不保存并提示 `model_profile_not_configured`；只有管理员可以修改。
- 名单外的选择返回 `403 model_profile_override_forbidden`；未配置名单或选中的模型未启用均返回 `400 model_profile_not_configured`，不会回退到其他模型。遇到该错误时，检查插件中心里的名单和模型启用状态，再重跑 CI；`Audit snapshot` 应输出 `run created`。

### 从旧版本升级

旧版本通过后端环境变量 `AGENT_WORKER_MODEL_PROFILES` 配置名单，新版本**不再读取**该变量，留在 `.env` 或 Compose 环境中不生效。升级前请记下原名单（首项为默认），升级后在 Worker 插件中心重新填入并保存。CI 侧的 Secrets（`GATEWAY_URL`、`GATEWAY_CI_VIRTUAL_KEY` 等）和 `REVIEW_MODEL_PROFILE` 无需改动；重新保存名单之前，审计 run 会以 `model_profile_not_configured` 失败。

## 在 CI 中运行

三个客户端脚本都放在 CI 信任的代码路径，使用 Node.js 24 运行：`scripts/ci-review-scope.mjs` 按提交范围生成审计查询，`scripts/ci-snapshot.mjs` 把 `git ls-files` 的文件上传并 finalize 为快照，`scripts/ci-review.mjs` 发起审计并输出报告。客户端只把源码当作快照数据上传，不执行源码，也不从服务端返回的链接跳转。

快照跳过任意层级以 `.` 开头的目录（如 `.github/` 和 `packages/web/.cache/`），以及 PNG、WOFF、PDF、ZIP 等常见二进制资源。这些路径只记入 `manifest.excluded`，既不上传内容，也不列入自动生成的审计范围。隐藏目录之外的普通点文件（如 `.dockerignore`）、SVG 和锁文件仍可上传。若一次提交只改了被排除的路径，自动范围为空，CI 会跳过审计。

| 上传方式 | CI 如何选择 | 行为 |
| --- | --- | --- |
| **新版：gzip 批量上传** | 创建快照返回 `object_bundle_format: "sha256-gzip-v1"` | 客户端将待上传文件按 SHA-256 去重，gzip 压缩后分批 `PUT /api/agent/snapshots/:id/object-bundles`。网关解压并检查清单、大小和 SHA-256，再加密保存。审计 Worker 读取原始文件，无需升级插件或放宽权限。 |
| **原版：逐文件上传** | 创建快照未宣告该格式（例如尚未升级网关） | 客户端继续用未压缩的 `PUT /api/agent/snapshots/:id/objects/<path>`，同样校验并 finalize。原有 API 客户端在升级网关后仍可使用这个接口。 |

两种方式共用 `GATEWAY_URL` 和 `GATEWAY_CI_VIRTUAL_KEY`，无需新增 Secrets。CI 上传日志显示选中的方式、已确认文件数、批次或请求数、有效载荷字节数和耗时，上传期间每 5 秒输出进度；字节数只计成功的请求，不含 HTTP 开销或重试流量。审计日志显示 run ID、排队／运行／终态，每 3 秒查询状态，状态不变时每 15 秒输出耗时。快照 ID 和审计 JSON 仍各自写到 stdout，进度写到 stderr，可直接在 GitHub Actions 日志查看。直接调用的格式见 [Agent Search 快照 API](agent-search-api.md#step-1上传代码快照)。

`.github/workflows/docker.yml` 中，`review` 与 `docker`、`worker` 两个镜像 job 并行运行。默认情况下，有效的 `partial` 报告若没有问题达到阈值，只在 GitHub Actions 标记告警；达到阈值或未取得有效报告时，`review` 失败。两个镜像 job 独立构建和推送。完整和部分报告均以 artifact `ci-review-report` 保留 14 天。checkout 需要 `fetch-depth: 0`，核心步骤如下：

```yaml
- name: Resolve audit scope
  id: scope
  env:
    CI_REVIEW_QUERY: ${{ vars.CI_REVIEW_QUERY }}
    CI_REVIEW_BASE: ${{ vars.CI_REVIEW_BASE }}
    REVIEW_BEFORE: ${{ github.event.before }}
    REVIEW_DEFAULT_BRANCH: ${{ github.event.repository.default_branch }}
  run: |
    query="$CI_REVIEW_QUERY"
    if [ -z "$query" ]; then query=$(node scripts/ci-review-scope.mjs); fi
    delim="REVIEW_SCOPE_$RANDOM"
    {
      echo "query<<$delim"
      echo "$query"
      echo "$delim"
    } >> "$GITHUB_OUTPUT"

- name: Upload snapshot
  id: snapshot
  if: steps.scope.outputs.query != ''
  env:
    GATEWAY_URL: ${{ secrets.GATEWAY_URL }}
    GATEWAY_VIRTUAL_KEY: ${{ secrets.GATEWAY_CI_VIRTUAL_KEY }}
  run: |
    snapshot_id=$(node scripts/ci-snapshot.mjs)
    echo "snapshot_id=$snapshot_id" >> "$GITHUB_OUTPUT"

- name: Audit snapshot
  if: steps.scope.outputs.query != ''
  env:
    GATEWAY_URL: ${{ secrets.GATEWAY_URL }}
    GATEWAY_VIRTUAL_KEY: ${{ secrets.GATEWAY_CI_VIRTUAL_KEY }}
    REVIEW_SNAPSHOT_ID: ${{ steps.snapshot.outputs.snapshot_id }}
    REVIEW_QUERY: ${{ steps.scope.outputs.query }}
    REVIEW_PARTIAL: ${{ vars.CI_REVIEW_PARTIAL || 'warn' }}
  run: node scripts/ci-review.mjs > ci-review.json
```

范围基准依次为：`CI_REVIEW_BASE` → 推送前的提交（分支推送，取 `github.event.before` 与 `HEAD` 的 merge-base）→ 默认分支上的分叉点（新分支、tag、手动触发）。查询列出提交、变更文件和删除文件；对变更文件附上 Git diff 的新旧行范围，供审计器定位快照中的改动。快照不含 Git 历史，查询不携带补丁正文。二进制、锁文件和进不了快照的路径（平台禁传、空文件、超过 10 MB）不列。落在默认分支上的 tag 没有新改动时，上传和审计步骤跳过。变更、删除路径分别最多列 60 个，变更列表文档排最后；总长最多 8000 字符，超限时标明省略内容。要审计遗漏的范围，用 `CI_REVIEW_BASE` 缩小提交区间或用 `CI_REVIEW_QUERY` 指定文件后重跑。

| GitHub 配置 | 用途 |
| --- | --- |
| `secrets.GATEWAY_URL`、`secrets.GATEWAY_CI_VIRTUAL_KEY` | 受信任网关 origin 及专用虚拟密钥；必填 |
| `vars.CI_REVIEW_MODEL_PROFILE` | 可选；不设时用网关名单首项 |
| `vars.CI_REVIEW_FAIL_ON` | 可选；默认 `high` |
| `vars.CI_REVIEW_PARTIAL` | 可选；默认 `warn`，设为 `fail` 时要求覆盖完整 |
| `vars.CI_REVIEW_BASE` | 可选；覆盖自动推断的范围基准（分支、tag 或提交） |
| `vars.CI_REVIEW_QUERY` | 可选；整段替换查询，设置后不再按提交范围生成 |

不要在能执行不受信任的 PR 代码的 job 中注入密钥：`docker.yml` 只由 push 和手动触发，脚本来自被推送的分支，不要给它加 `pull_request` 触发。`GATEWAY_URL` 应填写受信任网关的 origin（不含路径）。客户端仅允许环回地址使用 HTTP，远程网关必须使用 HTTPS。

| 环境变量 | 用途 |
| --- | --- |
| `GATEWAY_URL`、`GATEWAY_VIRTUAL_KEY` | 受信任网关地址及虚拟密钥；三个脚本共用；必填 |
| `REVIEW_BASE`、`REVIEW_BEFORE`、`REVIEW_DEFAULT_BRANCH` | `ci-review-scope.mjs` 的范围候选，依次尝试；`node scripts/ci-review-scope.mjs [repo-dir]` 把查询写到 stdout，无改动时不输出 |
| `SNAPSHOT_TIMEOUT_SECONDS` | `ci-snapshot.mjs` 的上传总超时，1–3600 秒，默认 600 秒；stdout 只输出 `snapshot_id` |
| `REVIEW_SNAPSHOT_ID`、`REVIEW_QUERY` | `ci-review.mjs` 的已 finalize 快照 ID 及审计范围；必填 |
| `REVIEW_MODEL_PROFILE` | 可选；不传时使用插件默认 profile |
| `REVIEW_PLUGIN_VERSION` | 可选；默认 `1.1.0` |
| `REVIEW_FAIL_ON` | 审计失败阈值，`low` / `medium` / `high` / `critical`，默认 `high` |
| `REVIEW_PARTIAL` | `fail`（脚本默认）或 `warn`；仅影响有效的 `partial` 报告且无问题达到失败阈值时的退出码 |
| `REVIEW_TIMEOUT_SECONDS` | 创建请求与轮询的总超时，1–7200 秒，默认 2400 秒 |

客户端调用现有 `POST /api/agent/searches` 创建 run，再轮询 `GET /api/agent/searches/:id`。完整或部分报告以 JSON 输出到 stdout；诊断写到 stderr。若需要保留报告，给 CI 添加在失败时也上传 `ci-review.json` 的步骤，并限制产物访问权限。插件 `1.1.0` 单次审计的 Worker 预算为 20 轮、1800 秒，每次模型调用最多 16000 个输出 token（reasoning 模型的推理也计入）。客户端超时包含排队时间，默认值已覆盖该预算并预留 10 分钟排队；网关较忙时继续调高。客户端超时不会取消已创建的 run，run 结果在创建 24 小时内可取回。

| 退出码 | 含义 |
| --- | --- |
| `0` | 无问题达到阈值，且覆盖完整或 `REVIEW_PARTIAL=warn`（覆盖不完整时有告警） |
| `1` | 至少有一个问题达到阈值，完整和部分报告均适用 |
| `2` | 覆盖不完整且 `REVIEW_PARTIAL=fail`，或配置错误、超时、请求/运行失败、报告无效 |

报告中 `coverage` 是 `complete` 或 `partial`；`uncertainties` 解释覆盖缺口。`findings` 项含 `severity`、`title`、`path`、`start_line`、`end_line`、`reason` 和 `recommendation`；`files` 可提供额外证据；覆盖完整但没有发现问题时，至少要提供一处已审阅的源码范围。网关校验结构，新版 Worker 核对行号是否出现在此次读取的源码中。覆盖度、问题是否成立及严重级别仍是模型判断；不能把结果当作人工审查、确定性测试或安全扫描的替代。较大的变更建议拆成多个有明确文件范围的审计任务。
