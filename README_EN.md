# LLM Gateway

**English** · [中文](README.md) · [GitHub Wiki](https://github.com/sxueck/llm-gateway/wiki)

LLM Gateway is a self-hosted LLM gateway with a web console for connecting model providers, managing access and quotas with virtual API keys, configuring routes, and tracking usage and costs.

[Quick start](#quick-start) · [Make your first request](#make-your-first-request) · [Documentation](#documentation)

![LLM Gateway dashboard](docs/assets/dashboard.png)

## Core features

- **Provider integration:** Manage OpenAI, Anthropic, Google, DeepSeek, and other providers through APIs such as Chat Completions, Responses, and Anthropic Messages
- **Model routing:** Configure weighted load balancing, failover, session affinity, and tier-based routing with Jev
- **Access management:** Use virtual keys to assign model access, rate limits, and token quotas, with optional masking of personal information
- **Usage and costs:** View traffic, costs, request logs, and system alerts in the console

## Architecture

The Vue 3 console manages configuration through `/api`, and the Fastify gateway accepts model requests on `/v1`, validates virtual keys, applies rate limits, and routes requests to providers; MySQL stores configuration and usage records, and Agent Search runs in a separate Docker container for each task.

## Quick start

Use Docker Compose to start the gateway, MySQL, and Redis:

```bash
git clone https://github.com/sxueck/llm-gateway.git
cd llm-gateway/compose
cp .env.example .env
```

In `.env`, set `JWT_SECRET` to a random value of at least 32 characters, set `MYSQL_PASSWORD`, and set `PUBLIC_URL` to the address clients will use (`http://localhost:13030` for local use). `REDIS_URL` defaults to the bundled Redis service, so no change is needed; set it in `.env` only when pointing the gateway at an external Redis.

> **PrimeVue 5 License Notice**: The web console uses PrimeVue 5 (licensed under PrimeUI terms). To avoid embedding or redistributing personal license keys in this open-source repository or public Docker images, public images **do not** include a PrimeVue license key. Obtain your own free Community or Commercial key from [PrimeUI Licenses](https://primeui.dev/licenses) according to your eligibility, and set `PRIMEVUE_LICENSE` in `.env`:
> - The key is injected at runtime by the backend, so to renew it, update `compose/.env` and run `docker compose up -d` from `compose/` to recreate the affected container. No image rebuild is needed; `docker compose restart` alone does not reload environment variables;
> - Leaving it unset displays a PrimeUI license notice banner in the web console, without affecting `/v1` gateway API traffic.

```bash
docker compose up -d mysql redis llm-gateway
docker compose exec -T redis redis-cli ping
```

The Redis check should return `PONG`. Open <http://localhost:13030> and register the first account to set up administrator access.

See also: [Run and build from source](docs/source-installation.md) · [Set up Agent Search](docs/docker-deployment.md#启用-agent-search-craft-worker)

## Make your first request

1. Add a provider that supports Chat Completions and enter its API base URL and key
2. Add a model such as `deepseek-chat` and create a virtual key with access to it
3. Replace `VIRTUAL_KEY` and `model` with your virtual key and model name

```bash
VIRTUAL_KEY='your-virtual-key'
curl http://localhost:13030/v1/chat/completions \
  -H "Authorization: Bearer $VIRTUAL_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"deepseek-chat","messages":[{"role":"user","content":"Hello!"}]}'
```

For OpenAI-compatible clients, set the base URL to `http://localhost:13030/v1` and use your virtual key as the API key.

## Documentation

| Task | Guides |
| --- | --- |
| Deploy and operate | [Docker deployment](docs/docker-deployment.md) · [Run and build from source](docs/source-installation.md) · [Environment variables](docs/environment-variables.md) · [Database upgrades](docs/database-v2-upgrade.md) |
| Manage virtual key quotas | [Query and reset quotas](docs/quota-summary-api.md) |
| Configure routing | [Load balancing and failover](docs/load-balancing-modes.md) · [Jev routing configuration](docs/environment-variables.md#jev-专家路由) |
| Use the APIs | [Anthropic Messages](docs/anthropic-api.md) · [Agent Search](docs/agent-search-api.md) |
| Explore the console | [More screenshots](docs/screenshot.md) |

## Contributing and license

[Issues](https://github.com/sxueck/llm-gateway/issues) and [pull requests](https://github.com/sxueck/llm-gateway/pulls) are welcome. The project is licensed under [MIT](LICENSE) and uses [Fastify](https://fastify.dev/) and [PrimeVue 5](https://primevue.org/) (PrimeVue 5 is governed by PrimeUI Community/Commercial license terms; self-hosters must configure their own `PRIMEVUE_LICENSE`).
