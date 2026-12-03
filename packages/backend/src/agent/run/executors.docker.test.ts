import { execFile } from "child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { PassThrough } from "stream";
import { Writable } from "stream";
import { promisify } from "util";
import { WARM_WORKER_READY } from "@llm-gateway/shared";
import { describe, expect, it, vi } from "vitest";
import { createDockerExecutor, type DockerClient } from "./executors.js";
import { createWarmPoolOwner, warmContainerName, WARM_OWNER_LABEL, WARM_SLOT_LABEL } from "./warm-pool-owner.js";
import type Dockerode from "dockerode";

interface FakeContainer {
  createConfig: Dockerode.ContainerCreateOptions;
  attachOpts: Record<string, unknown>;
  stderr: PassThrough;
  killSignals: unknown[];
  removeOpts: unknown[];
  resolveWait: (statusCode: number) => void;
}

/** 最小假 dockerode 客户端：记录 createContainer 入参，容器方法可控可观测。 */
function fakeDocker(warmExitCode?: number): {
  client: DockerClient;
  /** 须在 executor.start() 之后访问（createContainer 被调用后才有值）。 */
  readonly container: FakeContainer;
  readonly containers: FakeContainer[];
} {
  const containers: FakeContainer[] = [];
  const byId = new Map<string, Dockerode.Container>();
  const client: DockerClient = {
    info: (async () => ({ ID: "fake-daemon" })) as DockerClient["info"],
    getContainer(id) {
      return byId.get(id) ?? {
        async inspect() { throw Object.assign(new Error("no such container"), { statusCode: 404 }); },
      } as unknown as Dockerode.Container;
    },
    async createContainer(config) {
      const c: FakeContainer = {
        createConfig: config,
        attachOpts: {},
        stderr: new PassThrough(),
        killSignals: [],
        removeOpts: [],
        resolveWait: () => {},
      };
      containers.push(c);
      const warm = config.Env?.includes("AGENT_WARM_DISPATCH_FILE=/slot/dispatch.json");
      let stdout: Writable;
      const id = `container-${containers.length}`;
      const container = {
        modem: {
          demuxStream: (stream: PassThrough, out: Writable, err: Writable) => {
            stdout = out;
            stream.on("data", (d) => err.write(d));
          },
        },
        async attach(opts: Record<string, unknown>) {
          c.attachOpts = opts;
          return c.stderr;
        },
        async start() {
          if (warm && warmExitCode === undefined) {
            stdout.write(WARM_WORKER_READY.slice(0, 8));
            stdout.write(`${WARM_WORKER_READY.slice(8)}\n`);
          }
        },
        async wait() {
          if (warm && warmExitCode !== undefined) return { StatusCode: warmExitCode };
          return new Promise((resolve) => {
            c.resolveWait = (statusCode) => resolve({ StatusCode: statusCode });
          });
        },
        async kill(opts: unknown) {
          c.killSignals.push(opts);
        },
        async remove(opts: unknown) {
          c.removeOpts.push(opts);
        },
        async inspect() {
          return { Id: id, Config: { Labels: config.Labels } };
        },
      } as unknown as Dockerode.Container;
      byId.set(id, container);
      if (config.name) byId.set(config.name, container);
      return container;
    },
  };
  return {
    client,
    containers,
    get container(): FakeContainer {
      const latest = containers.at(-1);
      if (!latest) throw new Error("createContainer not called yet");
      return latest;
    },
  };
}

function startContext(): Parameters<
  ReturnType<typeof createDockerExecutor>["start"]
>[0] {
  return {
    runId: "asr_docker",
    workspaceDir: "/tmp/ws",
    runDir: "/tmp/ws/run",
    env: { AGENT_RUN_ID: "asr_docker", AGENT_SERVICE_TOKEN: "tok" },
  };
}

describe("createDockerExecutor", () => {
  it("creates an isolated container with env, read-only binds and host-gateway", async () => {
    const fake = fakeDocker();
    const handle = await createDockerExecutor(
      "worker-img:1",
      () => fake.client,
    ).start(startContext());
    const { container } = fake;

    expect(container.createConfig.Image).toBe("worker-img:1");
    expect(container.createConfig.name).toBe("craft-worker-asr_docker");
    expect(container.createConfig.Env).toEqual(
      expect.arrayContaining([
        "AGENT_RUN_ID=asr_docker",
        "AGENT_SERVICE_TOKEN=tok",
        "AGENT_PLUGIN_FILE=/run/plugin.json",
        "AGENT_WORKSPACE_ROOT=/workspace/repo",
      ]),
    );
    const host = container.createConfig.HostConfig!;
    expect(host.NetworkMode).toBe("bridge");
    expect(host.ExtraHosts).toEqual(["host.docker.internal:host-gateway"]);
    expect(host.ReadonlyRootfs).toBe(true);
    expect(host.Binds).toEqual([
      "/tmp/ws/repo:/workspace/repo:ro",
      "/tmp/ws/run:/run:ro",
    ]);
    // attach 在 start 前建立，仅订阅 stderr
    expect(container.attachOpts).toEqual({
      stream: true,
      stdin: false,
      stdout: false,
      stderr: true,
    });

    container.resolveWait(0);
    const exited = await handle.exited;
    expect(exited.code).toBe(0);
  });

  it("defaults the gateway URL to the host-gateway published port and honors overrides", async () => {
    const a = fakeDocker();
    await createDockerExecutor("img", () => a.client).start(startContext());
    const envA = a.container.createConfig.Env as string[];
    expect(envA).toContain(
      `AGENT_GATEWAY_INTERNAL_URL=http://host.docker.internal:${process.env.PORT || 3000}`,
    );

    const b = fakeDocker();
    await createDockerExecutor("img", () => b.client).start({
      ...startContext(),
      env: {
        AGENT_RUN_ID: "asr_docker",
        AGENT_SERVICE_TOKEN: "tok",
        AGENT_GATEWAY_INTERNAL_URL: "http://override.example:9",
      },
    });
    expect(b.container.createConfig.Env).toContain(
      "AGENT_GATEWAY_INTERNAL_URL=http://override.example:9",
    );
  });

  it("forwards demuxed container stderr to process stderr with the run prefix", async () => {
    const fake = fakeDocker();
    const spy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      await createDockerExecutor("img", () => fake.client).start(
        startContext(),
      );
      fake.container.stderr.write("boom");
      await new Promise((r) => setImmediate(r));
      expect(spy).toHaveBeenCalledWith("[craft-worker-asr_docker] boom\n");
    } finally {
      spy.mockRestore();
    }
  });

  it("kills with SIGKILL and removes the container after wait settles (--rm parity)", async () => {
    const fake = fakeDocker();
    const handle = await createDockerExecutor("img", () => fake.client).start(
      startContext(),
    );
    const { container } = fake;

    await handle.kill();
    expect(container.killSignals).toEqual([{ signal: "SIGKILL" }]);
    container.resolveWait(137);
    await handle.exited;
    expect(container.removeOpts).toEqual([{ force: true }]);
  });

  it("pre-warms 1 idle container, dispatches via dispatch.json, replenishes, and cleans up on exit", async () => {
    const fake = fakeDocker();
    const base = await mkdtemp(path.join(tmpdir(), "wp-"));
    const executor = createDockerExecutor("worker-img:1", () => fake.client, {
      warmPoolSize: 1,
      workspaceBase: base,
    });
    try {
      const pool = path.join(base, ".warm-pool");
      await mkdir(pool);
      await chmod(pool, 0o755);
      await executor.warmUp?.();
      expect((await stat(pool)).mode & 0o777).toBe(0o700);
      expect(fake.containers).toHaveLength(1);
      const warm1 = fake.containers[0]!;
      expect(warm1.createConfig.name).toMatch(/^craft-worker-warm-/);
      expect(warm1.createConfig.Env).toEqual(["AGENT_WARM_DISPATCH_FILE=/slot/dispatch.json"]);
      const bind = warm1.createConfig.HostConfig!.Binds![0]!;
      const slotDir = bind.replace(/:\/slot:ro$/, "");

      const runWs = path.join(base, "asr_warm_1");
      await mkdir(path.join(runWs, "repo"), { recursive: true });
      await mkdir(path.join(runWs, "run"), { recursive: true });
      await writeFile(path.join(runWs, "repo", "a.ts"), "export const a = 1;\n");
      await writeFile(path.join(runWs, "run", "plugin.json"), '{"run_id":"asr_warm_1"}');

      const handle = await executor.start({
        runId: "asr_warm_1",
        workspaceDir: runWs,
        runDir: path.join(runWs, "run"),
        env: { AGENT_RUN_ID: "asr_warm_1", AGENT_SERVICE_TOKEN: "tok_warm" },
      });

      const dispatchRaw = await readFile(path.join(slotDir, "dispatch.json"), "utf8");
      expect(JSON.parse(dispatchRaw)).toEqual({
        run_id: "asr_warm_1",
        service_token: "tok_warm",
        gateway_internal_url: `http://host.docker.internal:${process.env.PORT || 3000}`,
        plugin_file: "/slot/job/run/plugin.json",
        workspace_root: "/slot/job/repo",
      });
      expect(await readFile(path.join(slotDir, "job", "repo", "a.ts"), "utf8")).toBe("export const a = 1;\n");

      await executor.warmUp?.();
      expect(fake.containers).toHaveLength(2);
      expect(fake.containers[1]!.createConfig.name).toMatch(/^craft-worker-warm-/);

      warm1.resolveWait(0);
      expect(await handle.exited).toEqual({ code: 0, signal: null });
      await vi.waitFor(async () => {
        expect(warm1.removeOpts).toEqual([{ force: true }]);
        await expect(stat(slotDir)).rejects.toThrow();
      });
    } finally {
      await executor.close?.();
      await rm(base, { recursive: true, force: true });
    }
  });

  it("falls back to cold container on burst exceeding pool size and drains idle slots on close", async () => {
    const fake = fakeDocker();
    const base = await mkdtemp(path.join(tmpdir(), "wb-"));
    const executor = createDockerExecutor("worker-img:1", () => fake.client, {
      warmPoolSize: 1,
      workspaceBase: base,
    });
    try {
      await executor.warmUp?.();
      const warm1 = fake.containers[0]!;

      const ws1 = path.join(base, "asr_1");
      await mkdir(path.join(ws1, "repo"), { recursive: true });
      await mkdir(path.join(ws1, "run"), { recursive: true });
      const ws2 = path.join(base, "asr_2");
      await mkdir(path.join(ws2, "repo"), { recursive: true });
      await mkdir(path.join(ws2, "run"), { recursive: true });

      const [h1, h2] = await Promise.all([
        executor.start({
          runId: "asr_1",
          workspaceDir: ws1,
          runDir: path.join(ws1, "run"),
          env: { AGENT_RUN_ID: "asr_1", AGENT_SERVICE_TOKEN: "t1" },
        }),
        executor.start({
          runId: "asr_2",
          workspaceDir: ws2,
          runDir: path.join(ws2, "run"),
          env: { AGENT_RUN_ID: "asr_2", AGENT_SERVICE_TOKEN: "t2" },
        }),
      ]);
      const cold = fake.containers.find((c) => c.createConfig.name === "craft-worker-asr_2");
      expect(cold).toBeDefined();

      await executor.warmUp?.();
      const warmReplenished = fake.containers.find(
        (c) => c !== warm1 && c.createConfig.name?.startsWith("craft-worker-warm-"),
      );
      expect(warmReplenished).toBeDefined();
      const warmReplenishedDir = warmReplenished!.createConfig.HostConfig!.Binds![0]!.replace(/:\/slot:ro$/, "");

      await executor.close?.();
      expect(warmReplenished!.killSignals).toEqual([{ signal: "SIGKILL" }]);
      expect(warmReplenished!.removeOpts).toEqual([{ force: true }]);
      await expect(stat(warmReplenishedDir)).rejects.toThrow();

      warm1.resolveWait(0);
      cold!.resolveWait(0);
      await Promise.all([h1.exited, h2.exited]);
    } finally {
      await executor.close?.();
      await rm(base, { recursive: true, force: true });
    }
  });

  it("retries a failed slot removal while its owner is still live", async () => {
    const fake = fakeDocker();
    const base = await mkdtemp(path.join(tmpdir(), "wt-"));
    const executor = createDockerExecutor("worker-img:1", () => fake.client, {
      workspaceBase: base,
      warmPoolSize: 1,
    });
    try {
      await executor.warmUp?.();
      const warm = fake.container;
      const slotDir = warm.createConfig.HostConfig!.Binds![0]!.replace(/:\/slot:ro$/, "");
      const remove = vi.spyOn(fake.client.getContainer(warm.createConfig.name!), "remove")
        .mockRejectedValueOnce(new Error("Docker temporarily unavailable"));
      const workspaceDir = path.join(base, "asr_retry");
      const runDir = path.join(workspaceDir, "run");
      await mkdir(runDir, { recursive: true });
      const handle = await executor.start({ ...startContext(), workspaceDir, runDir });
      warm.resolveWait(0);
      await handle.exited;
      expect(remove).toHaveBeenCalledTimes(1);
      await expect(stat(slotDir)).resolves.toBeDefined();

      await executor.cleanupWarmSlots();

      expect(remove).toHaveBeenCalledTimes(2);
      await expect(stat(slotDir)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await executor.close?.();
      await rm(base, { recursive: true, force: true });
    }
  });

  it("does not start cold containers after shutdown", async () => {
    const fake = fakeDocker();
    const executor = createDockerExecutor("worker-img:1", () => fake.client);

    await executor.close?.();

    await expect(executor.start(startContext())).rejects.toThrow("Docker worker executor is closed");
    expect(fake.containers).toHaveLength(0);
  });

  it("uses cold starts for an older image and does not bypass warm retry backoff", async () => {
    const fake = fakeDocker(2);
    const base = await mkdtemp(path.join(tmpdir(), "wo-"));
    const executor = createDockerExecutor("old-worker", () => fake.client, {
      workspaceBase: base,
      warmPoolSize: 1,
    });
    try {
      await executor.warmUp?.();
      const [warm] = fake.containers;
      expect(warm?.removeOpts).toEqual([{ force: true }]);
      const handle = await executor.start(startContext());
      const cold = fake.container;
      expect(cold.createConfig.name).toBe("craft-worker-asr_docker");
      await executor.warmUp?.();
      expect(fake.containers).toHaveLength(2);
      cold.resolveWait(0);
      await expect(handle.exited).resolves.toEqual({ code: 0, signal: null });
    } finally {
      await executor.close?.();
      await rm(base, { recursive: true, force: true });
    }
  });

  it("does not provision warm containers for an unbounded pool", async () => {
    // An unexpected warm attempt must exit rather than let the test fill an unbounded pool.
    const fake = fakeDocker(2);
    const base = await mkdtemp(path.join(tmpdir(), "wi-"));
    const executor = createDockerExecutor("worker-img:1", () => fake.client, {
      workspaceBase: base,
      warmPoolSize: Infinity,
    });
    try {
      await executor.warmUp?.();
      expect(fake.containers).toHaveLength(0);
    } finally {
      await executor.close?.();
      await rm(base, { recursive: true, force: true });
    }
  });

  it("does not follow a symlink in place of the private warm pool root", async () => {
    const fake = fakeDocker();
    const base = await mkdtemp(path.join(tmpdir(), "wl-"));
    const executor = createDockerExecutor("worker-img:1", () => fake.client, {
      workspaceBase: base,
      warmPoolSize: 1,
    });
    try {
      const target = path.join(base, "not-the-pool");
      await mkdir(target);
      await chmod(target, 0o755);
      await symlink(target, path.join(base, ".warm-pool"), "dir");
      await executor.warmUp?.();
      expect(fake.containers).toHaveLength(0);
      expect((await stat(target)).mode & 0o777).toBe(0o755);
    } finally {
      await executor.close?.();
      await rm(base, { recursive: true, force: true });
    }
  });

  it.skipIf(process.getuid?.() !== 0)("denies another host UID access to a dispatched token", async () => {
    const fake = fakeDocker();
    const base = await mkdtemp(path.join(tmpdir(), "wu-"));
    const executor = createDockerExecutor("worker-img:1", () => fake.client, {
      workspaceBase: base,
      warmPoolSize: 1,
    });
    try {
      await chmod(base, 0o755);
      const runDir = path.join(base, "asr_docker", "run");
      await mkdir(runDir, { recursive: true });
      await executor.warmUp?.();
      const slotDir = fake.container.createConfig.HostConfig!.Binds![0]!.replace(/:\/slot:ro$/, "");
      const slot = fake.container;
      const handle = await executor.start({ ...startContext(), workspaceDir: path.dirname(runDir), runDir });
      const dispatch = path.join(slotDir, "dispatch.json");
      await expect(stat(dispatch)).resolves.toBeDefined();
      const readAsNobody = promisify(execFile)(process.execPath, [
        "-e", "require('node:fs').readFileSync(process.argv[1])", dispatch,
      ], { uid: 65534, gid: 65534 });
      await expect(readAsNobody).rejects.toMatchObject({ stderr: expect.stringContaining("EACCES") });
      slot.resolveWait(0);
      await handle.exited;
    } finally {
      await executor.close?.();
      await rm(base, { recursive: true, force: true });
    }
  });

  it("reclaims a dead owner on this daemon without touching a live or foreign owner", async () => {
    const fake = fakeDocker();
    const base = await mkdtemp(path.join(tmpdir(), "wr-"));
    const executor = createDockerExecutor("worker-img:1", () => fake.client, { workspaceBase: base });
    const old = await createWarmPoolOwner(base, fake.client);
    const live = await createWarmPoolOwner(base, fake.client);
    const foreign = await createWarmPoolOwner(base, {
      ...fake.client,
      info: (async () => ({ ID: "another-daemon" })) as DockerClient["info"],
    });
    try {
      const oldSlot = "aaaaaaa0-000";
      const liveSlot = "bbbbbbb0-000";
      const foreignSlot = "ccccccc0-000";
      for (const [owner, slot] of [[old, oldSlot], [live, liveSlot], [foreign, foreignSlot]] as const) {
        const dir = path.join(owner.dir, slot, "job");
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, "plugin.json"), "{}");
        await fake.client.createContainer({
          name: warmContainerName(slot),
          Labels: { [WARM_OWNER_LABEL]: owner.id, [WARM_SLOT_LABEL]: slot },
        });
      }
      // Lose the owner's process-held socket without giving it a chance to clean its slots.
      await old.close();
      await foreign.close();
      await executor.cleanupWarmSlots();
      expect(fake.containers.map((container) => container.removeOpts)).toEqual([[{ force: true }], [], []]);
      await expect(stat(old.dir)).rejects.toMatchObject({ code: "ENOENT" });
      for (const [owner, slot] of [[live, liveSlot], [foreign, foreignSlot]] as const) {
        await expect(readFile(path.join(owner.dir, slot, "job", "plugin.json"), "utf8")).resolves.toBe("{}");
      }
    } finally {
      await old.close();
      await live.close();
      await foreign.close();
      await executor.close?.();
      await rm(base, { recursive: true, force: true });
    }
  });
});
