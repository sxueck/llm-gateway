# LLM Gateway

**中文** · [English](README_EN.md) · [GitHub Wiki](https://github.com/sxueck/llm-gateway/wiki)

LLM Gateway 是一个带 Web 控制台的自托管 LLM 网关，用于统一接入模型供应商、分配虚拟密钥和额度，以及管理路由、用量和成本。

[快速开始](#快速开始) · [第一次调用](#第一次调用) · [文档](#文档)

![LLM Gateway 运行总览](docs/assets/dashboard.png)

## 核心能力

- **统一接入**：管理 OpenAI、Anthropic、Google、DeepSeek 等供应商和模型，提供 OpenAI Chat Completions、Responses 和 Anthropic Messages 等 API
- **模型路由**：配置加权负载均衡、故障转移、会话亲和和 Jev 智能分级
- **访问管理**：用虚拟密钥分配模型访问权限、请求速率和 Token 额度，按需开启请求脱敏
- **用量与成本**：在控制台查看流量、费用、请求日志和系统告警

## 架构概览

Vue 3 控制台通过 `/api` 管理配置，Fastify 网关通过 `/v1` 接收模型请求，校验虚拟密钥、执行限流并路由到上游；MySQL 保存配置和用量记录，Agent Search 在按任务启动的 Docker 容器中运行。

## 快速开始

使用 Docker Compose 启动网关、MySQL 和 Redis：

```bash
git clone https://github.com/sxueck/llm-gateway.git
cd llm-gateway/compose
cp .env.example .env
```

编辑 `.env`，为 `JWT_SECRET` 设置至少 32 个字符的随机值，设置 `MYSQL_PASSWORD`，并添加 `PUBLIC_URL`（本机使用 `http://localhost:13030`，服务器使用实际访问地址）。`REDIS_URL` 默认指向 Compose 内置的 Redis 服务，无需修改；仅当改用外部 Redis 时才在 `.env` 中设置。

> **PrimeVue 5 许可说明**：Web 控制台使用 PrimeVue 5（遵循 PrimeUI 许可协议）。为避免在开源仓库和公开 Docker 镜像中暴露或转授个人密钥，公开镜像**不包含** PrimeVue 许可 key。请根据自身或组织的使用条件前往 [PrimeUI Licenses](https://primeui.dev/licenses) 自行申请免费的社区版或商业版 key，并写入 `.env` 的 `PRIMEVUE_LICENSE` 中：
> - 该变量通过后端运行时注入前端，续期时更新 `compose/.env`，在 `compose/` 目录执行 `docker compose up -d` 以重建配置已变更的容器；无需重建镜像。仅执行 `docker compose restart` 不会加载新的环境变量；
> - 若暂不配置，控制台页面会显示 PrimeUI 许可提示横幅，但不影响 `/v1` 网关 API 服务本身。

```bash
docker compose up -d mysql redis llm-gateway
docker compose exec -T redis redis-cli ping
```

Redis 就绪后应返回 `PONG`。打开 <http://localhost:13030> 注册第一个账号，该账号自动获得管理员权限。

其他指南：[源码运行与构建](docs/source-installation.md) · [Agent Search 首次使用配置](docs/docker-deployment.md#启用-agent-search-craft-worker) · [CI 代码审计](docs/ci-review.md)

## 第一次调用

1. 在控制台添加支持 Chat Completions 的供应商，填入其 API 基址和密钥
2. 添加模型（如 `deepseek-chat`），创建可访问该模型的虚拟密钥
3. 将示例中的 `VIRTUAL_KEY` 和 `model` 换成你的虚拟密钥和模型名称

```bash
VIRTUAL_KEY='your-virtual-key'
curl http://localhost:13030/v1/chat/completions \
  -H "Authorization: Bearer $VIRTUAL_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"deepseek-chat","messages":[{"role":"user","content":"你好！"}]}'
```

OpenAI 兼容客户端的 Base URL 填 `http://localhost:13030/v1`，API Key 填虚拟密钥。

## 文档

| 任务 | 指南 |
| --- | --- |
| 部署与运维 | [Docker 部署](docs/docker-deployment.md) · [源码运行与构建](docs/source-installation.md) · [环境变量](docs/environment-variables.md) · [数据库升级](docs/database-v2-upgrade.md) |
| 开通普通用户工作区 | [专属密钥、个人用量与请求诊断](docs/personal-workspace.md) |
| 管理虚拟密钥额度 | [额度查询与手动清零](docs/quota-summary-api.md) |
| 配置模型路由 | [负载均衡与故障转移](docs/load-balancing-modes.md) · [Jev 专家路由配置](docs/environment-variables.md#jev-专家路由) |
| 接入 API | [Anthropic Messages](docs/anthropic-api.md) · [Agent Search 代码检索](docs/agent-search-api.md) |
| 查看界面 | [更多截图](docs/screenshot.md) |

## 贡献与许可证

欢迎提交 [Issue](https://github.com/sxueck/llm-gateway/issues) 和 [Pull Request](https://github.com/sxueck/llm-gateway/pulls)。项目采用 [MIT 许可证](LICENSE)，使用 [Fastify](https://fastify.dev/) 和 [PrimeVue 5](https://primevue.org/)（PrimeVue 5 受 PrimeUI 社区/商业许可条款约束，自部署需自行配置 `PRIMEVUE_LICENSE`）。
