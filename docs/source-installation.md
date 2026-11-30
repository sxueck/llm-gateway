# 源码运行与构建

## 环境

- Node.js 24.22.1 或更新版本
- Bun（仓库镜像使用 1.3.5）
- MySQL 8.x

## 本地开发

从仓库根目录安装依赖：

```bash
git clone https://github.com/sxueck/llm-gateway.git
cd llm-gateway
bun install --frozen-lockfile
cp .env.example .env
```

在 MySQL 中创建数据库，为连接用户授予该数据库的访问权限。编辑 `.env`：

- 将 `MYSQL_HOST`、`MYSQL_PORT`、`MYSQL_USER`、`MYSQL_PASSWORD`、`MYSQL_DATABASE` 设为实际连接参数。
- 为 `JWT_SECRET` 设置至少 32 个字符的随机值。

```bash
npm run dev:all
```

Web 控制台在 <http://localhost:5173>，后端在 <http://localhost:3000>。单独运行时使用 `npm run dev:backend` 或 `npm run dev:web`。

按[第一次调用](../README.md#第一次调用)创建虚拟密钥，并将请求地址换成 `http://localhost:3000/v1/chat/completions`。

## 生产构建

```bash
npm run build
```

前端产物位于 `packages/web/dist`。由网关统一提供控制台时，将前端产物复制到后端静态目录，再启动后端：

```bash
mkdir -p packages/backend/public
cp -R packages/web/dist/. packages/backend/public/
NODE_ENV=production npm run start
```

前后端分离部署时，用静态文件服务发布 `packages/web/dist`，将 `/api/` 管理接口和 `/v1/` 模型接口代理到网关。将 `PUBLIC_URL` 设为实际访问地址。容器部署见 [Docker 部署指南](docker-deployment.md)，完整配置见[环境变量](environment-variables.md)。
