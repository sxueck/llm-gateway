# 虚拟密钥并发趋势

管理仪表盘每 30 秒展示一次配置了并发上限的虚拟密钥占用：**处理中**是已获得并发槽的请求数，**排队中**是等待槽的请求数。图表可查看近 1 小时或近 24 小时。

每个网关进程在 UTC 时间的 30 秒边界采集本地快照。正常采集但没有流量时记为 0；没有存入样本的时间点留空。多实例使用同一采样存储时，同一采样点汇总已成功上报的进程；图表用上报实例数说明覆盖范围。只采集各实例的瞬时水位，短于 30 秒的波峰可能没有被采到。

## 存储配置

- 并发趋势与[会话绑定](redis-session-bindings.md)共用启动时必填的 `REDIS_URL`；采样和趋势查询只访问 Redis。支持单节点 Redis 7，例如 `redis://127.0.0.1:6379/0`，TLS 使用 `rediss://`。同一套网关的所有实例使用同一 Redis 逻辑库，不同部署分别使用独立的库或实例。Redis 键按 UTC 小时存放，在对应小时结束 7 天后过期。
- Docker Compose 默认使用内置 `redis` 服务（`redis://redis:6379/0`），可在 Compose 的 `.env` 中设置 `REDIS_URL` 覆盖为外部实例。使用 Redis ACL 时，账号须能执行 `PING`（就绪检查）、`INFO`、`SELECT`（非默认库）、`EVAL`、`HSET`、`PEXPIREAT` 和 `HGETALL`；数据键为 `llm-gateway:virtual-key-concurrency:v1:*`。
- Redis 暂时不可用时返回 `503 concurrency_trend_unavailable`，重连后继续采样；网关就绪检查依据 Redis `PING` 结果，因此 Redis 长时间不可用会让网关就绪检查失败，负载均衡据此摘除副本。
- 趋势从 Redis 中的样本开始展示；旧 MySQL 表 `virtual_key_concurrency_samples` 留作回滚，不再用于采样和趋势查询。网关就绪检查同时检查 Redis（`PING`）和 MySQL，API 请求日志、审计与事件仍写 MySQL。

## 管理 API

`GET /api/admin/virtual-keys/concurrency/trend?period=1h` 需要管理员 JWT。支持 `1h`（默认）和 `24h`；其他值返回 `400`。

响应字段：

| 字段 | 含义 |
| --- | --- |
| `intervalMs` | 采样间隔，固定为 `30000` |
| `startTime` / `endTime` | 查询窗口的首尾采样时刻，均包含，Unix 毫秒 |
| `points` | 按时间升序排列的已采集点；无样本的时刻不会返回 |
| `points[].timestamp` | 采样时刻，Unix 毫秒 |
| `points[].active` / `points[].queued` | 已上报实例的处理中 / 排队中总数 |
| `points[].reportingInstances` | 该点成功上报的实例数 |

管理端现有 `GET /api/admin/virtual-keys/concurrency` 仍返回当前实例按密钥划分的实时快照。
