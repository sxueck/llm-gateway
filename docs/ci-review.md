# CI Review：在流水线中审计代码

`com.llm-gateway.review@1.0.0` 随后端启动发布。它按给定范围审计仓库快照，重点检查代码回归、数据完整性、防御性安全控制和关键回归测试缺口。Worker 只读源码，不运行项目代码；报告为每个问题提供严重级别、文件行号、影响和修复建议。

## 配置网关和模型

1. 更新网关后端和 `craft-worker` 镜像，并[启用 Worker](docker-deployment.md#启用-agent-search-craft-worker)。生产环境使用 Docker 执行器。
2. 在网关创建并启用名为 `search-fast` 的模型作为默认 profile。需要第二个选项时，另建并启用 `search-deep`。这些是**网关模型名**，不是上游模型 ID 或别名；请选支持工具调用的模型。也可以只部署 `search-deep`，但调用者必须显式指定它。
3. 为流水线创建专用虚拟密钥，通过 CI secret 注入。运行费用记在此密钥下。只上传允许发送到网关及所选模型服务的代码，不要上传含密钥或其他敏感内容的快照。

Worker 插件的版本清单使用 `model_policy` 配置模型。内置 Review 的配置为：

```json
{
  "model_policy": {
    "profile": "search-fast",
    "allow_client_override": true,
    "allowed_profiles": ["search-fast", "search-deep"]
  }
}
```

- `profile` 是缺省值；`allowed_profiles` 存在时必须包含它，条目不能重复。`allow_client_override: false` 时只能用缺省值。
- 不在名单内的覆盖请求返回 `403 model_profile_override_forbidden`；选了名单内尚未启用的 profile 返回 `400 model_profile_not_configured`。不会自动改用另一 profile。
- 管理员可在 Worker 插件页或用 `POST /api/admin/worker-plugins` 发布包含自定义模型名单的同一插件新版本。发布版本不可变；在 CI 中用 `REVIEW_PLUGIN_VERSION` 固定选用的具体版本，且保留下文的报告契约。可在 Worker 插件详情查看名单。未声明名单的旧插件沿用原先的覆盖规则。

## 在 CI 中运行

先用同一虚拟密钥为要审核的提交[上传并 finalize 快照](agent-search-api.md#step-1上传代码快照)，保存 `snapshot_id`。快照可以包含相关依赖文件；用查询指定本次变更中需要审计的路径和重点。客户端不会自行上传工作区，也不会从服务端返回的链接跳转。

将 `scripts/ci-review.mjs` 放在 CI 信任的代码路径，使用 Node.js 24 运行。以下 GitHub Actions 步骤假定上一步 `snapshot` 已输出 `snapshot_id`，且可信代码已签出：

```yaml
- name: Audit repository snapshot
  env:
    GATEWAY_URL: ${{ vars.GATEWAY_URL }}
    GATEWAY_VIRTUAL_KEY: ${{ secrets.GATEWAY_CI_VIRTUAL_KEY }}
    REVIEW_SNAPSHOT_ID: ${{ steps.snapshot.outputs.snapshot_id }}
    REVIEW_QUERY: 'Review src/retry.ts and src/retry.test.ts for retry limits, cancellation, and regressions.'
    REVIEW_MODEL_PROFILE: search-deep
  run: node scripts/ci-review.mjs > ci-review.json
```

不要在能执行不受信任的 PR 代码的 job 中注入密钥。审计源码作为快照数据传入，不需要执行源码。`GATEWAY_URL` 应填写受信任网关的 origin（不含路径）。客户端仅允许环回地址使用 HTTP，远程网关必须使用 HTTPS。

| 环境变量 | 用途 |
| --- | --- |
| `GATEWAY_URL`、`GATEWAY_VIRTUAL_KEY` | 受信任网关地址及虚拟密钥；必填 |
| `REVIEW_SNAPSHOT_ID`、`REVIEW_QUERY` | 已 finalize 的快照 ID 及审计范围；必填 |
| `REVIEW_MODEL_PROFILE` | 可选；不传时使用插件默认 profile |
| `REVIEW_PLUGIN_VERSION` | 可选；默认 `1.0.0`，不使用 `latest` |
| `REVIEW_FAIL_ON` | 阻断阈值，`low` / `medium` / `high` / `critical`，默认 `high` |
| `REVIEW_TIMEOUT_SECONDS` | 创建请求与轮询的总超时，1–1800 秒，默认 300 秒 |

客户端调用现有 `POST /api/agent/searches` 创建 run，再轮询 `GET /api/agent/searches/:id`。完整或部分报告以 JSON 输出到 stdout；诊断写到 stderr。若需要保留报告，给 CI 添加在失败时也上传 `ci-review.json` 的步骤，并限制产物访问权限。超时包含排队时间；网关较忙时可调高超时。客户端超时不会取消已创建的 run。

| 退出码 | 含义 |
| --- | --- |
| `0` | 审计结果声明覆盖完整，且无达到阈值的问题 |
| `1` | 覆盖完整，至少有一个问题达到阈值 |
| `2` | 覆盖不完整，或配置错误、超时、请求/运行失败、报告无效 |

报告中 `coverage` 是 `complete` 或 `partial`；`uncertainties` 解释覆盖缺口。`findings` 项含 `severity`、`title`、`path`、`start_line`、`end_line`、`reason` 和 `recommendation`；`files` 可提供额外证据；覆盖完整但没有发现问题时，至少要提供一处已审阅的源码范围。网关校验结构，新版 Worker 核对行号是否出现在此次读取的源码中。覆盖度、问题是否成立及严重级别仍是模型判断；不能把结果当作人工审查、确定性测试或安全扫描的替代。较大的变更建议拆成多个有明确文件范围的审计任务。
