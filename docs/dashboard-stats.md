# 管理仪表盘统计

管理员首页并行加载两个接口。概要返回后先显示顶部的请求量、成功率、平均响应时间和失败数；图表和其他统计卡片独立加载和重试。

| 管理接口 | 用途 |
| --- | --- |
| `GET /api/admin/config/stats/summary?period=24h` | 返回 `period`、`stats`，包括请求和 Token 概要及 MySQL 状态。 |
| `GET /api/admin/config/stats/dashboard?period=24h&metric=requests` | 返回 `period`、`trend`、`modelStats`、`piiProtectionCount`、`threatIpStats`、`costStats`。支持 `24h`（默认）、`7d`、`30d`，以及 `requests`（默认）、`tokens`；无效参数返回 `400`。 |
| `GET /api/admin/config/stats/model-latency` | 流量分析的延迟散点。返回 `samples`，包含最近 30 天内最多 2,000 条成功且允许展示日志的请求，按事件时间降序。 |
| `GET /api/admin/config/ops-metrics/request-sources` | 运维页的请求来源，可以按时间窗口、虚拟密钥、模型和供应商筛选。 |

概要和图表使用相同的滚动窗口长度，各自以请求到达时刻为窗口终点。切换请求数 / Token 指标时只更新图表和详情。首页统计继续使用 MySQL；独立的[并发趋势](virtual-key-concurrency-trend.md)只使用 Redis。

旧入口 `GET /api/admin/config/stats` 和 `GET /api/dashboard/stats` 已移除。发布前请检查连续 7 天访问日志：排除探针后，两条旧路径的调用量应为 0。需要概览的调用方改用 `/stats/summary`，需要延迟散点的调用方改用 `/stats/model-latency`。
