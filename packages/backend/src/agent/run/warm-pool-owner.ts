import { randomBytes } from "crypto";
import { constants } from "fs";
import { mkdir, open, readFile, readdir, rm, rmdir, writeFile } from "fs/promises";
import { createConnection, createServer } from "net";
import path from "path";
import type Docker from "dockerode";

const OWNER_ID = /^[a-f0-9]{16}$/;
const SLOT_ID = /^[a-f0-9-]{12}$/;
const DAEMON_FILE = "daemon";

export const WARM_OWNER_LABEL = "com.llm-gateway.warm-pool-owner";
export const WARM_SLOT_LABEL = "com.llm-gateway.warm-pool-slot";

export type WarmPoolDocker = Pick<Docker, "info" | "getContainer">;

function hasCode(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === code;
}

async function protectPoolRoot(pool: string): Promise<void> {
  // The worker bind-mounts a child directly; it need not traverse this host-only parent.
  const dir = await open(pool, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const stat = await dir.stat();
    if (stat.uid !== process.getuid?.()) throw new Error("Warm pool directory must be owned by the gateway UID");
    if ((stat.mode & 0o7777) !== 0o700) await dir.chmod(0o700);
  } finally {
    await dir.close();
  }
}

export function warmContainerName(slot: string): string {
  return `craft-worker-warm-${slot}`;
}

async function daemonId(docker: WarmPoolDocker): Promise<string> {
  const { ID } = await docker.info();
  if (typeof ID !== "string" || ID === "") throw new Error("Cannot identify the Docker daemon for warm pool ownership");
  return ID;
}

export async function createWarmPoolOwner(workspace: string, docker: WarmPoolDocker) {
  await mkdir(workspace, { recursive: true });
  const pool = path.resolve(workspace, ".warm-pool");
  await mkdir(pool, { mode: 0o700 }).catch((error: unknown) => {
    if (!hasCode(error, "EEXIST")) throw error;
  });
  await protectPoolRoot(pool);
  const daemon = await daemonId(docker);
  const id = randomBytes(8).toString("hex");
  const dir = path.resolve(pool, id);
  const socketPath = `${dir}.sock`;
  // libuv can truncate an overlong pathname instead of rejecting it.
  if (Buffer.byteLength(socketPath) > 103) throw new Error("Warm pool socket path is too long");
  const server = createServer((socket) => socket.destroy());
  // A sweeper could otherwise reclaim the directory before its owner starts listening.
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
  server.unref();
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    await mkdir(dir, { mode: 0o700 });
    await writeFile(path.join(dir, DAEMON_FILE), daemon, { flag: "wx", mode: 0o600 });
  } catch (error) {
    await close();
    throw error;
  }
  return { id, dir, close };
}

export type WarmPoolOwner = Awaited<ReturnType<typeof createWarmPoolOwner>>;

function ownerIsGone(socketPath: string): Promise<boolean> {
  if (Buffer.byteLength(socketPath) > 103) return Promise.reject(new Error("Warm pool socket path is too long"));
  return new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    socket.once("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ECONNREFUSED" || error.code === "ENOENT") resolve(true);
      else reject(error);
    });
    socket.setTimeout(1000, () => {
      socket.destroy();
      reject(new Error("Warm pool owner probe timed out"));
    });
  });
}

export async function removeWarmContainer(container: Docker.Container): Promise<void> {
  await container.remove({ force: true }).catch((error: { statusCode?: number }) => {
    if (error.statusCode !== 404) throw error;
  });
}

async function reclaimOwner(docker: WarmPoolDocker, pool: string, id: string, daemon: string): Promise<void> {
  const dir = path.join(pool, id);
  const marker = path.join(dir, DAEMON_FILE);
  const registeredDaemon = await readFile(marker, "utf8").catch((error: unknown) => {
    if (!hasCode(error, "ENOENT")) throw error;
  });
  if (registeredDaemon === undefined) {
    // A crash before recording the daemon cannot have created a slot.
    await rmdir(dir).catch((error: unknown) => {
      if (!hasCode(error, "ENOENT") && !hasCode(error, "ENOTEMPTY")) throw error;
    });
  } else if (registeredDaemon === daemon) {
    for (const slot of await readdir(dir, { withFileTypes: true })) {
      if (slot.name === DAEMON_FILE) continue;
      if (!slot.isDirectory() || !SLOT_ID.test(slot.name)) throw new Error(`Unexpected warm pool entry: ${slot.name}`);
      const container = await docker.getContainer(warmContainerName(slot.name)).inspect().catch((error: { statusCode?: number }) => {
        if (error.statusCode !== 404) throw error;
      });
      if (container) {
        const labels = container.Config.Labels;
        if (labels?.[WARM_OWNER_LABEL] !== id || labels[WARM_SLOT_LABEL] !== slot.name) {
          throw new Error(`Warm pool container ownership mismatch: ${slot.name}`);
        }
        await removeWarmContainer(docker.getContainer(container.Id));
      }
      await rm(path.join(dir, slot.name), { recursive: true, force: true });
    }
    await rm(marker, { force: true });
    await rmdir(dir);
  } else {
    return;
  }
  await rm(`${dir}.sock`, { force: true });
}

export async function reclaimWarmPoolOrphans(workspace: string, docker: WarmPoolDocker): Promise<void> {
  const pool = path.resolve(workspace, ".warm-pool");
  try {
    await protectPoolRoot(pool);
  } catch (error) {
    if (hasCode(error, "ENOENT")) return;
    throw error;
  }
  const orphans: string[] = [];
  const errors: unknown[] = [];
  for (const owner of await readdir(pool, { withFileTypes: true })) {
    if (!owner.isDirectory() || !OWNER_ID.test(owner.name)) continue;
    try {
      if (await ownerIsGone(path.join(pool, `${owner.name}.sock`))) orphans.push(owner.name);
    } catch (error) {
      errors.push(error);
    }
  }
  if (orphans.length) {
    const daemon = await daemonId(docker);
    const results = await Promise.allSettled(orphans.map((id) => reclaimOwner(docker, pool, id, daemon)));
    for (const result of results) {
      if (result.status === "rejected") errors.push(result.reason);
    }
  }
  if (errors.length) throw new AggregateError(errors, errors.map(String).join("; "));
}
