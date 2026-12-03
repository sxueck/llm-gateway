import { spawn } from "child_process";
import { randomUUID } from "crypto";
import { existsSync } from "fs";
import { mkdir, rename, rm, writeFile } from "fs/promises";
import type { ChildProcess } from "child_process";
import { Writable } from "stream";
import path from "path";
import Docker from "dockerode";
import { WARM_WORKER_READY } from "@llm-gateway/shared";
import { memoryLogger } from "../../services/logger.js";
import { isValidWarmPoolSize } from "./settings.js";
import {
  createWarmPoolOwner,
  reclaimWarmPoolOrphans,
  removeWarmContainer,
  warmContainerName,
  WARM_OWNER_LABEL,
  WARM_SLOT_LABEL,
  type WarmPoolDocker,
  type WarmPoolOwner,
} from "./warm-pool-owner.js";

export interface ExecutorStartContext {
  runId: string;
  /** 宿主机目录，其内 repo/ 子目录为 worker 的只读 workspace 源。 */
  workspaceDir: string;
  /** 宿主机目录，内含 plugin.json（manifest+prompt+schemas+digest+run 输入）。 */
  runDir: string;
  /** 与 worker 约定的基础 env：AGENT_RUN_ID、AGENT_SERVICE_TOKEN，可选 AGENT_GATEWAY_INTERNAL_URL 覆盖。 */
  env: Record<string, string>;
}

export interface ExecutorHandle {
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  kill(): Promise<void>;
}

export interface RunExecutor {
  readonly name: string;
  start(ctx: ExecutorStartContext): Promise<ExecutorHandle>;
  warmUp?(): Promise<void>;
  close?(): Promise<void>;
}

function childHandle(child: ChildProcess): ExecutorHandle {
  return {
    exited: new Promise((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
    }),
    kill: async () => {
      child.kill("SIGKILL");
    },
  };
}

export type DockerClient = Pick<Docker, "createContainer"> & WarmPoolDocker;

export interface DockerExecutorOptions {
  warmPoolSize?: number;
  /** 与宿主机使用同一路径，因为 bind mount 由 Docker daemon 解析。 */
  workspaceBase?: string;
}

interface WarmSlot {
  slotDir: string;
  container: Docker.Container;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  setLogPrefix: (prefix: string) => void;
  dead: boolean;
}

async function attachContainerLogs(
  container: Docker.Container,
  getPrefix: () => string,
  onStdout?: (chunk: Buffer) => void,
): Promise<void> {
  const stream = await container.attach({
    stream: true,
    stdin: false,
    stdout: Boolean(onStdout),
    stderr: true,
  });
  // 任务进度走 internal API；容器 stdout 只在需要就绪信号时订阅。
  container.modem.demuxStream(
    stream,
    new Writable({
      write(chunk, _enc, cb) {
        onStdout?.(chunk);
        cb();
      },
    }),
    new Writable({
      write(chunk, _enc, cb) {
        const text = chunk.toString().trim();
        if (text) process.stderr.write(`[${getPrefix()}] ${text}\n`);
        cb();
      },
    }),
  );
}

function defaultGatewayInternalUrl(): string {
  return `http://host.docker.internal:${process.env.PORT || 3000}`;
}

function waitForDockerExit(container: Docker.Container): ExecutorHandle["exited"] {
  return container.wait().then(
    (res: { StatusCode?: number }) => ({ code: res.StatusCode ?? -1, signal: null }),
    () => ({ code: -1, signal: null }),
  );
}

function warmReadiness() {
  let accept!: () => void;
  const ready = new Promise<void>((resolve) => { accept = resolve; });
  let partial = "";
  return {
    observe(chunk: Buffer) {
      const lines = (partial + chunk.toString()).split("\n");
      // Cap an unterminated line without mistaking its suffix for a marker.
      partial = lines.pop()!.slice(0, WARM_WORKER_READY.length + 1);
      if (lines.includes(WARM_WORKER_READY)) accept();
    },
    async wait(exited: ExecutorHandle["exited"]) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          ready,
          exited.then(({ code }) => { throw new Error(`Warm worker exited before ready (code ${code})`); }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error("Warm worker readiness timed out")), 5_000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function createDockerExecutor(
  image: string,
  createClient: () => DockerClient = () => new Docker(),
  options: DockerExecutorOptions = {},
): RunExecutor & { cleanupWarmSlots(): Promise<void> } {
  const requestedSize = options.warmPoolSize ?? 0;
  const warmPoolSize = isValidWarmPoolSize(requestedSize) ? requestedSize : 0;
  const workspaceBase = options.workspaceBase;
  const warmEnabled = warmPoolSize > 0 && Boolean(workspaceBase);

  const idle: WarmSlot[] = [];
  const pendingDisposals = new Map<string, { container?: Docker.Container; attempt?: Promise<void> }>();
  let closing: Promise<void> | undefined;
  let consecutiveFailures = 0;
  let replenishTimer: ReturnType<typeof setTimeout> | undefined;
  let activeReplenish: Promise<void> | null = null;
  let activeCleanup: Promise<void> | null = null;
  let warmClient: DockerClient | undefined;
  let owner: WarmPoolOwner | undefined;
  const getWarmClient = () => warmClient ??= createClient();

  async function startCold(ctx: ExecutorStartContext): Promise<ExecutorHandle> {
    const containerName = `craft-worker-${ctx.runId}`;
    const env: Record<string, string> = {
      ...ctx.env,
      AGENT_GATEWAY_INTERNAL_URL:
        ctx.env.AGENT_GATEWAY_INTERNAL_URL ?? defaultGatewayInternalUrl(),
      AGENT_PLUGIN_FILE: "/run/plugin.json",
      AGENT_WORKSPACE_ROOT: "/workspace/repo",
    };
    const container = await createClient().createContainer({
      Image: image,
      name: containerName,
      Env: Object.entries(env).map(([k, v]) => `${k}=${v}`),
      HostConfig: {
        // 与 compose 网络隔离：worker 只经 host-gateway 回连网关发布端口
        NetworkMode: "bridge",
        // Linux 上 host.docker.internal 仅在显式映射 host-gateway 后可解析
        ExtraHosts: ["host.docker.internal:host-gateway"],
        ReadonlyRootfs: true,
        Binds: [
          `${ctx.workspaceDir}/repo:/workspace/repo:ro`,
          `${ctx.runDir}:/run:ro`,
        ],
      },
    });
    await attachContainerLogs(container, () => containerName);
    await container.start();
    const exited = waitForDockerExit(container).finally(() => {
      // 对应 docker run --rm：wait 终态后兜底清理（force 幂等，与 kill 路径重复无害）
      void container.remove({ force: true }).catch(() => {});
    });
    return {
      exited,
      kill: async () => {
        // 容器已退出/已移除时 kill 返回 404/409，按已终止处理
        await container.kill({ signal: "SIGKILL" }).catch(() => {});
      },
    };
  }

  function disposeWarmSlot(slotDir: string, container?: Docker.Container): Promise<void> {
    const disposal = pendingDisposals.get(slotDir) ?? { container };
    // If removal fails, keep the slot for the next sweep, which skips live owners.
    pendingDisposals.set(slotDir, disposal);
    return disposal.attempt ??= (async () => {
      if (disposal.container) await removeWarmContainer(disposal.container);
      await rm(slotDir, { recursive: true, force: true });
      pendingDisposals.delete(slotDir);
    })().finally(() => { disposal.attempt = undefined; });
  }

  function logWarmCleanupFailure(err: unknown): void {
    memoryLogger.warn(`Warm worker cleanup failed: ${err}`, "AgentSearch");
  }

  async function spawnWarmSlot(): Promise<void> {
    if (!workspaceBase || closing) return;
    owner ??= await createWarmPoolOwner(workspaceBase, getWarmClient());
    if (closing) return;
    const slotId = randomUUID().slice(0, 12);
    const slotDir = path.join(owner.dir, slotId);
    const containerName = warmContainerName(slotId);
    let logPrefix = containerName;
    await mkdir(slotDir, { mode: 0o755 });
    let container: Docker.Container | undefined;
    try {
      container = await getWarmClient().createContainer({
        Image: image,
        name: containerName,
        Labels: { [WARM_OWNER_LABEL]: owner.id, [WARM_SLOT_LABEL]: slotId },
        Env: ["AGENT_WARM_DISPATCH_FILE=/slot/dispatch.json"],
        HostConfig: {
          NetworkMode: "bridge",
          ExtraHosts: ["host.docker.internal:host-gateway"],
          ReadonlyRootfs: true,
          Binds: [`${slotDir}:/slot:ro`],
        },
      });
      const readiness = warmReadiness();
      await attachContainerLogs(container, () => logPrefix, readiness.observe);
      await container.start();
      const exited = waitForDockerExit(container);
      // 旧镜像也能被 Docker 启动，但不能接收预热派发。
      await readiness.wait(exited);
      if (closing) {
        await disposeWarmSlot(slotDir, container).catch(logWarmCleanupFailure);
        return;
      }

      const slot: WarmSlot = {
        slotDir,
        container,
        exited: exited.finally(() => {
          slot.dead = true;
          const idx = idle.indexOf(slot);
          if (idx !== -1) {
            idle.splice(idx, 1);
            if (!closing) scheduleRetry(new Error("Warm worker exited while idle"));
          }
          void disposeWarmSlot(slotDir, slot.container).catch(logWarmCleanupFailure);
        }),
        setLogPrefix: (prefix) => { logPrefix = prefix; },
        dead: false,
      };
      idle.push(slot);
    } catch (err) {
      await disposeWarmSlot(slotDir, container).catch(logWarmCleanupFailure);
      throw err;
    }
  }

  function scheduleRetry(err: unknown): void {
    consecutiveFailures += 1;
    memoryLogger.warn(`Warm worker unavailable (${consecutiveFailures}): ${err}`, "AgentSearch");
    scheduleReplenish(Math.min(30_000, 1_000 * 2 ** (consecutiveFailures - 1)));
  }

  function scheduleReplenish(delayMs = 0): void {
    if (!warmEnabled || closing || replenishTimer) return;
    if (delayMs > 0) {
      replenishTimer = setTimeout(() => {
        replenishTimer = undefined;
        void replenish();
      }, delayMs);
      replenishTimer.unref?.();
      return;
    }
    void replenish();
  }

  async function replenish(): Promise<void> {
    if (!warmEnabled || closing || replenishTimer) return;
    if (activeReplenish) return activeReplenish;
    activeReplenish = (async () => {
      while (!closing && !replenishTimer && idle.length < warmPoolSize) {
        try {
          await spawnWarmSlot();
          consecutiveFailures = 0;
        } catch (err) {
          if (!closing) scheduleRetry(err);
          break;
        }
      }
    })().finally(() => {
      activeReplenish = null;
    });
    return activeReplenish;
  }

  function claimIdleSlot(): WarmSlot | undefined {
    while (idle.length > 0) {
      const slot = idle.shift()!;
      if (!slot.dead) return slot;
    }
    return undefined;
  }

  async function startOnWarmSlot(
    slot: WarmSlot,
    ctx: ExecutorStartContext,
  ): Promise<ExecutorHandle> {
    slot.setLogPrefix(`craft-worker-${ctx.runId}`);
    try {
      const jobDir = path.join(slot.slotDir, "job");
      if (path.resolve(ctx.runDir) === path.resolve(ctx.workspaceDir, "run")) {
        await rename(ctx.workspaceDir, jobDir);
      } else {
        await mkdir(jobDir, { recursive: true });
        await rename(
          path.join(ctx.workspaceDir, "repo"),
          path.join(jobDir, "repo"),
        );
        await rename(ctx.runDir, path.join(jobDir, "run"));
      }
      const dispatchPath = path.join(slot.slotDir, "dispatch.json");
      const dispatchTmp = path.join(slot.slotDir, "dispatch.json.tmp");
      await writeFile(
        dispatchTmp,
        JSON.stringify({
          run_id: ctx.runId,
          service_token: ctx.env.AGENT_SERVICE_TOKEN,
          gateway_internal_url:
            ctx.env.AGENT_GATEWAY_INTERNAL_URL ?? defaultGatewayInternalUrl(),
          plugin_file: "/slot/job/run/plugin.json",
          workspace_root: "/slot/job/repo",
        }),
        { mode: 0o444 },
      );
      await rename(dispatchTmp, dispatchPath);
      return {
        exited: slot.exited,
        kill: async () => {
          await slot.container.kill({ signal: "SIGKILL" }).catch(() => {});
        },
      };
    } catch (err) {
      slot.dead = true;
      await slot.container.kill({ signal: "SIGKILL" }).catch(() => {});
      await disposeWarmSlot(slot.slotDir, slot.container).catch(logWarmCleanupFailure);
      throw err;
    }
  }

  return {
    name: "docker",
    async start(ctx: ExecutorStartContext) {
      if (closing) throw new Error("Docker worker executor is closed");
      if (warmEnabled) {
        const slot = claimIdleSlot();
        scheduleReplenish();
        if (slot) {
          return startOnWarmSlot(slot, ctx);
        }
      }
      return startCold(ctx);
    },
    warmUp: replenish,
    cleanupWarmSlots() {
      if (!workspaceBase || closing) return Promise.resolve();
      activeCleanup ??= (async () => {
        const results = await Promise.allSettled([
          reclaimWarmPoolOrphans(workspaceBase, getWarmClient()),
          ...[...pendingDisposals.keys()].map((dir) => disposeWarmSlot(dir)),
        ]);
        const errors = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
        if (errors.length) throw new AggregateError(errors, errors.map(String).join("; "));
      })().finally(() => { activeCleanup = null; });
      return activeCleanup;
    },
    close() {
      return closing ??= (async () => {
        clearTimeout(replenishTimer);
        replenishTimer = undefined;
        await activeReplenish;
        const toDrain = idle.splice(0, idle.length);
        await Promise.all(toDrain.map(async (slot) => {
          slot.dead = true;
          await slot.container.kill({ signal: "SIGKILL" }).catch(() => {});
          await disposeWarmSlot(slot.slotDir, slot.container).catch(logWarmCleanupFailure);
        }));
        // Keep the owner live until any running sweep has finished probing it.
        await activeCleanup?.catch(() => {});
        await owner?.close();
      })();
    },
  };
}

/**
 * 本地进程执行器：不经 Docker 直接以子进程运行 worker 入口（开发/测试用）。
 * 隔离性弱于容器，仅建议在受控环境通过 AGENT_WORKER_LOCAL=1 启用。
 */
function resolveLocalWorkerEntry(): string {
  const explicit = process.env.AGENT_WORKER_ENTRY;
  if (explicit) return explicit;
  // cwd 可能是仓库根（bun run dev:all）或 packages/backend（bun run dev），逐一探测
  const candidates = [
    path.resolve(process.cwd(), "packages/worker/dist/index.js"),
    path.resolve(process.cwd(), "../worker/dist/index.js"),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
}

export function createLocalProcessExecutor(): RunExecutor {
  return {
    name: "local",
    async start(ctx: ExecutorStartContext) {
      const entry = resolveLocalWorkerEntry();
      const env = {
        ...process.env,
        ...ctx.env,
        AGENT_GATEWAY_INTERNAL_URL:
          ctx.env.AGENT_GATEWAY_INTERNAL_URL ??
          `http://127.0.0.1:${process.env.PORT || 3000}`,
        AGENT_PLUGIN_FILE: path.join(ctx.runDir, "plugin.json"),
        AGENT_WORKSPACE_ROOT: path.join(ctx.workspaceDir, "repo"),
      };
      const child = spawn(process.execPath, [entry], {
        cwd: process.cwd(),
        env,
        stdio: ["ignore", "ignore", "pipe"],
      });
      child.stderr?.on("data", (d) => {
        const text = d.toString().trim();
        if (text) process.stderr.write(`[craft-worker-local] ${text}\n`);
      });
      return childHandle(child);
    },
  };
}
