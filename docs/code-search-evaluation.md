# Code Search v1.0.9 实测记录

## 方法

- 对照 v1.0.8 和 v1.0.9。每组用同一个本地评估目录，包含 8 个合成查询（订单、渲染、缓存，以及 200 份旧文档和 1 份高频干扰文档）和 2 个取自本仓库的流式处理查询。源码基线为 `8d0f734`，其中评估用到的三个业务文件未改动。
- 用 `runSearchAgent` 的 `fetchImpl` 将 completions 交给 Pi SDK 的 `flash/auto` 虚拟路由。一组最多并发 3 个查询；每个查询独立记录路由状态。两组都由 `gateway/deepseek-flash` 回答，Auto 选择的思考档位为 `high` 或 `max`，未锁定档位或缓存。
- Worker 仍执行真实的本地 `rg`、目录扫描、读取、轮次限制和证据校验。耗时从开始 Worker 到收到终态；不含 Pi 初始化、上传快照、网关排队、拉镜像或启动容器。它不是线上 API 端到端延迟。
- 预先标注应引用的文件和行号。若 `files` 有引用窗口覆盖该行，即命中一个证据点；另检查关键结论、空结果和超出问题范围的引用。相关的 `anthropic-usage.ts` 辅助证据不算超范围引用。

## 结果

| 查询 | 关键证据 | v1.0.8 轮 / 秒 | v1.0.9 轮 / 秒 |
|---|---|---:|---:|
| 精确符号：`distinctById` 在哪，重复时保留哪一项 | `packages/orders/query.ts:3`：保留首个同 ID 的行 | 5 / 22.73 | 3 / 13.97 |
| 调用链：从 `GET /api/orders` 追到去重 | `apps/http/routes/list.ts:3`、`packages/orders/index.ts:5`、`packages/orders/query.ts:3` | 6 / 26.73 | 3 / 16.59 |
| 测试：哪个断言验证重复订单 | `packages/orders/query.test.ts:3`，不要求引用生产实现 | 6 / 21.91 | 5 / 15.34 |
| 错误：`nothing to print` 从哪抛出 | `packages/reports/handler.ts:3`：`items` 是空数组时命中守卫 | 5 / 19.03 | 3 / 12.08 |
| 中文概念：缓存多久失效、边界是什么 | `packages/cache/memory.ts:4`、`packages/cache/lifetime.ts:3`：120 秒整仍可用 | 6 / 27.14 | 4 / 15.75 |
| 无命中：查 `sendWeeklyDigestEmail` | 无实现，`files` 应为空 | 6 / 18.65 | 6 / 27.59 |
| 已知范围：`packages/render/labels.ts` 第 1–4 行如何处理空值 | `packages/render/labels.ts:2`：返回 `(unspecified)` | 5 / 14.74 | 2 / 5.44 |
| 留出调用链：`exportReport` 正常返回时标签在哪规整、用什么分隔 | `packages/reports/handler.ts:4`、`packages/reports/render.ts:3`、`packages/render/labels.ts:2`：换行分隔 | 6 / 32.55 | 4 / 10.31 |
| 项目：Anthropic 混合块怎样拆分、收到 `message_stop` 后怎样结束 | `packages/backend/src/routes/anthropic/stream-normalizer.ts:139`、`:57`：独立递增索引，结束前补开/关闭活跃块 | 6 / 60.72 | 4 / 16.33 |
| 项目：Playground 怎样合并两类流式用量 | `packages/backend/src/services/playground-metrics.ts:172`、`:189`：取最后一个 OpenAI usage；合并 Anthropic 两处累积快照 | 6 / 45.12 | 6 / 29.55 |

两组均完成 **10/10**，命中关键证据 **16/16**，无命中项均未引用文件。v1.0.9 的中位耗时 **24.73 → 15.55 秒**、中位轮数 **6 → 4**、工具调用 **90 → 51**、超范围引用文件数 **9 → 3**。全量每组只跑一遍，模型采样、缓存及网络未控制，耗时不应视为线上 SLA。

另用 v1.0.9 重跑无命中项和两条项目查询：3/3 完成、4/4 证据命中，无命中仍正确返回空文件列表。三例分别耗时 13.45、22.38、33.46 秒，说明单次查询耗时仍会波动。

## 发现与回归

- v1.0.8 常在找到足够证据后继续搜其他测试、调用方或无关实现。v1.0.9 提示词把停止条件放在开头，明确已知范围直接读取、只为未解问题补证据。仅换提示词的试验同样命中 16/16 个证据点，中位 4 轮。
- 基线无命中项调用 `grep_search` 时使用了 ripgrep 合法的 `(?i)`，却被 JavaScript `RegExp` 预校验拒绝。现在由 ripgrep 解析，保留无 shell 的参数传递、路径范围、排除规则和错误返回。`npm run test --workspace @llm-gateway/craft-worker` 中的 `src/grep-syntax.test.ts` 用真实 ripgrep 验证了两种检索模式、排除路径和无效正则。
- 已上报的文件行号真实可读，不代表摘要的每个推断都正确。基线错误查询把缺失 `items` 说成指定错误；新版该例已正确限定为空数组。新版无命中项仍会多跑几轮，并可能把“本次没找到”写成“仓库中不存在”，不适合把空结果视为存在性证明。
