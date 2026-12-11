# Responses 上游 WebSocket 与复用

1. 在 **模型管理 → 编辑模型 → 模型属性配置 → 高级属性** 中开启 **上游 WebSocket**，让网关对该模型的 Responses 流式请求使用上游 WebSocket。如果通过虚拟模型路由，请编辑实际承载请求的上游模型。
2. 在 **通用设置 → 接口兼容** 中开启 **复用上游 WebSocket**，让所有已启用上游 WebSocket 的模型复用符合条件的连接。全局开关默认关闭；从模型级开关升级后，在这里重新开启。

客户端可通过 WebSocket 或 HTTP/SSE 连接网关。全局开关保存在 MySQL 的 `system_config` 中，对当前网关进程的后续请求立即生效，其他实例的复用开关缓存 5 秒后到期。管理员可通过 `GET /api/admin/config/system-settings` 读取 `upstreamWebsocketReuseEnabled`，或通过 `POST` 到同一接口保存布尔值。

## 客户端续传

从第二轮起，将上一轮 `response.completed` 的 `response.id` 填入 `previous_response_id`，并把新增输入（例如工具结果）放在 `input` 数组里。

- **原生 WebSocket**：连接 `/v1/responses`，在同一条连接上逐轮发送 `response.create`；不需要会话头或 Pi 专用头。网关为每条客户端连接隔离上游复用作用域，客户端断开时释放其空闲上游连接。
- **HTTP/SSE**：`POST /v1/responses`，各轮发送相同的 `X-Session-Id` 或 `Session-Id`。如果当前请求已符合上游 WS 复用配置，网关在 SSE 响应头返回 `X-Responses-Continuation: websocket`；显式发送续传字段不需要等待这个通告。
- 虚拟 Key、会话、上游路由和上一轮响应 ID 均匹配时才复用。连接空闲 60 秒后关闭；每个网关进程最多保留 128 条空闲连接。多实例部署下，同一会话的请求需要命中同一网关进程才能复用。
- 缺少或未命中续传 ID 时，网关新建连接。如果上游已丢失续传上下文并返回错误，客户端可发送完整历史、不带 `previous_response_id` 重开一轮。

### Pi 自动续传

更新网关并在 Pi 执行 `/reload` 后，经 `gateway` 使用 `openai-responses` 的 GPT 系列模型仍通过 HTTP/SSE 请求。收到 `X-Responses-Continuation: websocket` 且上一轮正常完成后，插件会保存该轮的响应 ID 和用于比较的短期摘要。如果会话、请求配置和完整历史前缀均匹配，下一轮发送标准 `previous_response_id` 和新增 `input`。

没有该响应头、历史改变或上游输出不完整时，插件继续发送完整输入。若 HTTP 错误或第一个 SSE 事件明确返回 `previous_response_not_found`，插件用完整输入重试一次。只发送完整输入、未带 `previous_response_id` 的客户端会开启新的上游请求，不走增量续传。

验证时在同一连接或 Pi 会话连续发两轮，检查第二轮 `Responses WS start` 的 `connection: reused` 和 `continuation: client`。

## 网关日志

在后台日志中搜索 `ResponsesWS` 或请求 ID。各阶段的 `elapsedMs` 均从网关开始建连或取得复用连接时计算：

| 阶段 | 含义 |
| --- | --- |
| `start` | 开始一轮；`connection` 为 `new` 或 `reused`。 |
| `open` | 新连接握手成功。统计该阶段即可得到网关到上游的成功握手数；复用不产生此阶段。 |
| `first_event` | 收到首个合法上游事件，可能是 `response.created`。 |
| `first_delta` | 收到首个正文、拒答或工具输入增量；没有这些增量时不记录。 |
| `end` | WS 分支结束，包含结果；连接失败或提前关闭时还会记录可用的状态码或关闭码。 |
