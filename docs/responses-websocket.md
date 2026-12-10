# Responses 上游 WebSocket 与复用

1. 在 **模型管理 → 编辑模型 → 模型属性配置 → 高级属性** 中开启 **上游 WebSocket**，让网关对该模型的 Responses 流式请求使用上游 WebSocket。如果通过虚拟模型路由，请编辑实际承载请求的上游模型。
2. 在 **通用设置 → 接口兼容** 中开启 **复用上游 WebSocket**，让所有已启用上游 WebSocket 的模型复用符合条件的连接。全局开关默认关闭；从模型级开关升级后，在这里重新开启。

客户端仍通过 HTTP/SSE 连接网关。全局开关保存在 MySQL 的 `system_config` 中，对当前网关进程的后续请求立即生效，其他实例的复用开关缓存 5 秒后到期。管理员可通过 `GET /api/admin/config/system-settings` 读取 `upstreamWebsocketReuseEnabled`，或通过 `POST` 到同一接口保存布尔值。

## 客户端续传

一次 Responses 请求算一轮。一个 agent 会话可以有多轮：模型发出工具调用后，客户端把工具结果作为下一次 Responses 请求的输入。

- 每轮发送相同的 `X-Session-Id` 或 `Session-Id`。从第二轮起，将上一轮 `response.completed` 的 `response.id` 填入 `previous_response_id`，并把新增输入放在 `input` 数组里。
- 虚拟 Key、会话、上游路由和上一轮响应 ID 均匹配时才复用。连接空闲 60 秒后关闭；每个网关进程最多保留 128 条空闲连接。多实例部署下，同一会话的请求需要命中同一网关进程才能复用。
- 缺少或未命中续传 ID 时，网关新建连接。如果上游已丢失续传上下文并返回错误，客户端可发送完整历史、不带 `previous_response_id` 重开一轮。

### Pi 完整历史试点

安装带试点支持的 `llm-gateway` Pi 插件后，`gateway/gpt-6.1-terra` 的 `openai-responses` 请求带 `x-pi-responses-replay: full`，仍发送完整 `input`；不需要客户端保存续传 ID。未更新的客户端可继续发送原来的请求。

开启上述两个网关开关后，只有上一轮正常完成、同一作用域的空闲连接仍可用、请求配置未变，而且本轮 `input` 的前缀与「上一轮完整 `input` + `response.completed.response.output`」匹配并有新增项时，网关才在该连接上发送上一轮 ID 和新增项。网关在连接池里只保留用于比较的摘要和项数，不保存历史正文。工具结果也可以是新增项。

连接过期、路由或历史改变、上游没有返回可比对的完整输出，都会让试点回到新连接，发送完整输入，不补 `previous_response_id`。若上游在首个事件明确返回 `previous_response_not_found`，网关用完整输入在新连接重试一次；已经转发事件时不重试。客户端显式传 `previous_response_id` 时仍按原有续传规则处理。验证时看第二轮 `Responses WS start` 的 `connection`，不需要开启正文日志。

## 网关日志

在后台日志中搜索 `ResponsesWS` 或请求 ID。各阶段的 `elapsedMs` 均从网关开始建连或取得复用连接时计算：

| 阶段 | 含义 |
| --- | --- |
| `start` | 开始一轮；`connection` 为 `new` 或 `reused`。 |
| `open` | 新连接握手成功。统计该阶段即可得到网关到上游的成功握手数；复用不产生此阶段。 |
| `first_event` | 收到首个合法上游事件，可能是 `response.created`。 |
| `first_delta` | 收到首个正文、拒答或工具输入增量；没有这些增量时不记录。 |
| `end` | WS 分支结束，包含结果；连接失败或提前关闭时还会记录可用的状态码或关闭码。 |
