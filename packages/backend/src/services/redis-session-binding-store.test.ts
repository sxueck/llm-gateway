import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGatewayRedisConnection } from "./redis-connection.js";
import { createRedisSessionBindingStores, redisSessionBindings } from "./redis-session-binding-store.js";

const testRedisUrl = process.env.TEST_REDIS_URL;
const low = { expertId: "low", routeSource: "jev", tier: "low", difficulty: "easy" };
const high = { expertId: "high", routeSource: "manual", tier: "high" };

it("rejects session binding access before gateway Redis is initialized", async () => {
  const key = { expertRoutingId: "config", virtualKeyScope: "key", sessionId: "session" };
  await expect(redisSessionBindings.expert.getActiveBinding(key, 60)).rejects.toThrow("Redis connection is not initialized");
  await expect(redisSessionBindings.context.createBinding(key, "fp", "openai", 60, 120)).rejects.toThrow("Redis connection is not initialized");
});

describe.skipIf(!testRedisUrl)("session binding stores on Redis 7", () => {
  let gateway: ReturnType<typeof createGatewayRedisConnection> | undefined;
  let peer: Redis | undefined;
  let a: ReturnType<typeof createRedisSessionBindingStores>;
  let b: typeof a;

  beforeAll(async () => {
    gateway = createGatewayRedisConnection(testRedisUrl!);
    const client = new Redis(testRedisUrl!, {
      lazyConnect: true,
      connectTimeout: 1_000,
      retryStrategy: () => null,
    });
    peer = client;
    gateway.start();
    await client.connect();
    await vi.waitFor(gateway.getClient);
    a = createRedisSessionBindingStores(gateway.getClient);
    b = createRedisSessionBindingStores(() => client);
  });

  afterAll(() => {
    gateway?.stop();
    peer?.disconnect();
  });

  it("picks one expert across connections and renews only up to the absolute deadline", async () => {
    const key = { expertRoutingId: randomUUID(), virtualKeyScope: "vk", sessionId: "same" };
    const now = Date.now();
    const results = await Promise.all([
      a.expert.createOrSelectBinding(key, low, 60, 90, now),
      b.expert.createOrSelectBinding(key, high, 60, 90, now),
    ]);
    expect(results.filter(({ winner }) => winner)).toHaveLength(1);
    expect(results[0].row).toEqual(results[1].row);
    expect(results[0].row.idle_expires_at).toBe(now + 60_000);

    expect(await b.expert.getActiveBinding(key, 60, now + 50_000)).toMatchObject({
      expert_id: results[0].row.expert_id,
      idle_expires_at: now + 90_000,
      absolute_expires_at: now + 90_000,
    });
    expect(await a.expert.getActiveBinding(key, 60, now + 90_000)).toBeNull();
    expect((await b.expert.createOrSelectBinding(key, high, 60, 90, now + 90_000)).winner).toBe(true);
  });

  it("keeps an expert promotion when the old expert is invalidated and scopes bulk invalidation", async () => {
    const key = { expertRoutingId: randomUUID(), virtualKeyScope: "vk", sessionId: "promoted" };
    const stillLow = { ...key, sessionId: "still-low" };
    const otherConfig = { ...key, expertRoutingId: randomUUID() };
    await a.expert.createOrSelectBinding(key, low, 30, 60);
    await a.expert.createOrSelectBinding(stillLow, low, 30, 60);
    await a.expert.createOrSelectBinding(otherConfig, low, 30, 60);

    expect(await b.expert.escalateBindingTier(key, high)).toBe(1);
    expect(await a.expert.deleteByExpert(key.expertRoutingId, low.expertId)).toBe(true);
    expect(await b.expert.getActiveBinding(key, 30)).toMatchObject({ expert_id: "high", tier: "high", difficulty: "easy" });
    expect(await b.expert.escalateBindingTier(stillLow, high)).toBe(0);
    expect(await a.expert.deleteByConfig(key.expertRoutingId)).toBe(true);
    expect(await b.expert.getActiveBinding(key, 30)).toBeNull();
    expect(await b.expert.getActiveBinding(otherConfig, 30)).not.toBeNull();
    await a.expert.deleteBinding(otherConfig);
    expect(await b.expert.getActiveBinding(otherConfig, 30)).toBeNull();
  });

  it("keeps the first context, increments versions atomically, and invalidates only the requested scope", async () => {
    const key = { virtualKeyScope: randomUUID(), sessionId: "same" };
    const otherScope = { ...key, virtualKeyScope: randomUUID() };
    const now = Date.now();
    const rows = await Promise.all([
      a.context.createBinding(key, "fp-1", "openai", 30, 60, now),
      b.context.createBinding(key, "fp-2", "anthropic", 30, 60, now),
    ]);
    expect(rows[0]).toEqual(rows[1]);
    const switches = await Promise.all([
      b.context.updateBindingOnSwitch(key, "fp-3", "anthropic", 30, now + 20_000),
      a.context.updateBindingOnSwitch(key, "fp-4", "openai", 30, now + 20_000),
    ]);
    expect(switches.map((row) => row?.context_version).sort()).toEqual([2, 3]);
    expect(await b.context.getActiveBinding(key, 30, now + 45_000)).toMatchObject({
      context_version: 3,
      idle_expires_at: now + 60_000,
      absolute_expires_at: now + 60_000,
    });
    await a.context.createBinding(otherScope, "other", "openai", 30, 60, now);
    expect(await b.context.deleteBindingsByScope(key.virtualKeyScope)).toBe(true);
    expect(await a.context.updateBindingOnSwitch(key, "fp-ignored", "openai", 30)).toBeNull();
    expect(await a.context.getActiveBinding(otherScope, 30)).toMatchObject({ fingerprint: "other" });
    expect(await a.context.createBinding(key, "fresh", "openai", 30, 60)).toMatchObject({ context_version: 1 });
  });

  it("expires a Redis binding without any access or SQL cleanup", async () => {
    const key = { virtualKeyScope: randomUUID(), sessionId: "idle" };
    const now = Date.now();
    await a.context.createBinding(key, "fp", "openai", 0.05, 60, now);
    await delay(100);
    // Read using the original logical timestamp; only Redis's real TTL can make this a miss.
    expect(await b.context.getActiveBinding(key, 30, now)).toBeNull();
  });
});
