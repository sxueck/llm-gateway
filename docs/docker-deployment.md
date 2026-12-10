# Docker 部署指南

使用仓库的 Compose 配置启动 LLM Gateway、MySQL 8.0 和 Redis 7。网关从 GitHub Container Registry 拉取镜像，并在同一端口提供 Web 控制台和 API。

## 前置要求

- Docker 20.10 或更高版本
- Docker Compose 2.0 或更高版本
- 至少 2GB 可用内存
- 至少 5GB 可用磁盘空间

## 快速开始

### 1. 克隆仓库

```bash
git clone https://github.com/sxueck/llm-gateway.git
cd llm-gateway/compose
```

### 2. 配置环境变量

```bash
cp .env.example .env
```

编辑 `.env`：

- `JWT_SECRET`：设置至少 32 个字符的随机值。该值用于签名和加密，迁移或恢复时沿用原值。
- `MYSQL_PASSWORD`：设置 MySQL 密码。
- `PUBLIC_URL`：新增此项并填入实际访问地址，本机使用 `http://localhost:13030`。

### 3. 启动 MySQL、Redis 和网关

```bash
docker compose up -d mysql redis llm-gateway
docker compose ps mysql redis llm-gateway
docker compose exec -T redis redis-cli ping
```

Compose 会启动内置的 `redis` 服务。Redis 就绪后，最后一条命令应返回 `PONG`。如果只想先启动存储服务，可以执行 `docker compose up -d mysql redis`。
### 4. 查看日志

```bash
docker compose logs -f
```

### 5. 访问应用

- Web 控制台：<http://localhost:13030>
- OpenAI 兼容 API Base URL：`http://localhost:13030/v1`
- 管理 API 前缀：`http://localhost:13030/api`

注册管理员账号，按[第一次调用](../README.md#第一次调用)配置模型和虚拟密钥。

## 服务说明

### MySQL

- **镜像**: `mysql:8.0`
- **端口**: 3306（映射至 `127.0.0.1`）
- **功能**: 核心 LLM 存储服务，保存配置、用量、审计、事件和 API 请求日志
- **持久化**: `mysql-data` 卷，容器重建后保留

### Redis

- **镜像**: `redis:7-alpine`
- **端口**: 不映射到宿主机，仅供网关经内部网络访问（`redis://redis:6379/0`）
- **功能**: 会话绑定与虚拟密钥并发趋势
- **持久化**: 关闭（`--save "" --appendonly no`）。Redis 进程重启会清空短期状态，后续请求会重新建立会话绑定；仅重启网关不会清空 Redis
- **健康检查**: `redis-cli ping`，网关在 MySQL 和 Redis 都健康后才启动

### LLM Gateway

- **镜像**：`ghcr.io/sxueck/llm-gateway:latest`
- **容器名**: `llm-gateway`
- **端口**: 13030 (映射到容器内 3000)
- **功能**: 管理界面和 API,提供提供商管理、虚拟密钥、路由配置等功能

## 环境变量说明

| 变量名                           | 说明                                           | 默认值                                         |
| -------------------------------- | ---------------------------------------------- | ---------------------------------------------- |
| `JWT_SECRET`                     | JWT 签名与加密密钥，至少 32 个字符             | 部署时设置                                     |
| `PUBLIC_URL`                     | 网关实际访问地址                              | 本机部署设为 `http://localhost:13030`          |
| `NODE_ENV`                       | 运行环境                                       | production                                     |
| `PORT`                           | 服务端口                                       | 3000                                           |
| `LOG_LEVEL`                      | 日志级别                                       | info                                           |
| `API_REQUEST_LOG_RETENTION_DAYS` | API 请求日志保留天数                           | 14                                             |
| `MYSQL_PASSWORD`                 | MySQL root 密码                                | your-mysql-password                            |
| `REDIS_URL`                      | 网关使用的 Redis 地址，默认指向内置 `redis` 服务 | redis://redis:6379/0                           |
| `DOCKER_GID`                     | 宿主机 docker 组 gid,用于读写 docker.sock      | 999                                            |
| `AGENT_WORKSPACE_DIR`            | Agent Search worker workspace 目录(两侧同路径) | /opt/llm-gateway/agent-workspaces              |
| `AGENT_SNAPSHOT_STORAGE_DIR`     | Agent Search 快照对象存储目录(须位于 /app/data 挂载卷内) | /app/data/agent-snapshots            |
| `AGENT_WORKER_IMAGE`             | craft-worker 镜像                              | ghcr.io/sxueck/llm-gateway/craft-worker:latest |
| `AGENT_WORKER_GATEWAY_URL`       | worker 回连网关的地址                          | http://host.docker.internal:13030              |

## 启用 Agent Search (craft-worker)

Compose 默认启用 Agent Search:网关通过挂载的 `/var/run/docker.sock` 以 Docker SDK 拉起隔离的 `craft-worker` 容器。首次部署前需完成以下准备:

### 1. 准备 workspace 目录

worker 的 workspace 会被 Docker daemon 按**宿主机路径**挂载进 worker 容器,因此网关容器内必须与宿主机使用完全一致的绝对路径:

```bash
mkdir -p /opt/llm-gateway/agent-workspaces
# 网关容器内以 uid 1001 (nodejs) 运行
sudo chown -R 1001:1001 /opt/llm-gateway/agent-workspaces
```

如需换目录,同步修改 `.env` 中的 `AGENT_WORKSPACE_DIR` 即可(compose 会自动两侧同路径挂载)。

### 2. 快照存储持久化

Agent Search 的代码快照对象默认存储在 `/app/data/agent-snapshots`(compose 已挂载 `../data:/app/data` 并设置 `AGENT_SNAPSHOT_STORAGE_DIR`,无需额外操作)。

> **注意**:快照文件必须落在宿主机挂载卷覆盖的路径内。若自行把 `AGENT_SNAPSHOT_STORAGE_DIR` 改到未挂载路径,对象会写入容器临时层,`docker compose up -d` 重建容器后全部丢失,发起搜索时报 `workspace_preparation_failed ... .enc (ENOENT)`。

### 3. 准备 worker 镜像

网关通过 Docker SDK 直接 `createContainer` 拉起 worker,**不会自动拉取镜像**,宿主机上必须提前备好 `AGENT_WORKER_IMAGE` 指向的镜像,否则发起搜索时报 `No such image`:

> 配了 `AGENT_WORKER_IMAGE` 但宿主机没这个镜像、或者 `docker.sock` 没挂进来时,控制台顶部铃铛(系统告警)会直接给出 `worker_image_missing` / `worker_docker_unavailable`,不必等到 run 失败才发现。

```bash
# 拉取官方镜像(私有包需先 docker login ghcr.io)
docker pull ghcr.io/sxueck/llm-gateway/craft-worker:latest

# 或从仓库本地构建
docker build -t ghcr.io/sxueck/llm-gateway/craft-worker:latest packages/worker
```

### 4. 配置 docker.sock 权限

查宿主机 docker 组 gid 并写入 `.env` 的 `DOCKER_GID`:

```bash
getent group docker | cut -d: -f3
```

> 安全提示:挂载 docker.sock 等同于赋予网关容器宿主机 root 级能力,请仅在自己可信的主机上启用。

### 5. 模型调用计费

无需预置内部密钥:worker 的模型调用由网关 internal 通道自动放行到**创建 run 的虚拟密钥**,用量与费用记账到该密钥。只需确保发起 Agent Search 的 virtual key 已绑定插件所需的模型(如 `search-fast`)。

### 6. 启动并验证

```bash
docker compose up -d
docker compose logs llm-gateway | grep "Agent search executor"
# 预期输出: Agent search executor: docker (ghcr.io/sxueck/llm-gateway/craft-worker:latest)
```

之后在 Web UI 的 Agent Search 页面发起一次搜索,`docker ps` 中应出现短暂的 `craft-worker-<runId>` 容器。

## 数据库 v2 重建升级

包含 v2 改动的新镜像提供 `node dist/upgrade.js export|rebuild`，无需源码或 tsx。旧镜像不含此入口，需先发布新镜像。升级时停止全部网关副本、保留 MySQL 运行，使用一次性 Compose 容器导出配置、演练并重建恢复；备份必须保存到持久化私有目录。完整命令、SQL 灾备与权限要求见 [数据库 v2 升级指南](database-v2-upgrade.md#线上-docker--compose-升级)。不要使用 `docker compose down -v` 清库。

## 生产环境部署建议

### 使用反向代理

关于反代配置的疑点，可以参考 [Issue #23](https://github.com/sxueck/llm-gateway/issues/23)

建议使用 Nginx 作为反向代理,配置 HTTPS:

```nginx
server {
    listen 80;
    server_name your-domain.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name your-domain.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        proxy_pass http://localhost:13030;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
