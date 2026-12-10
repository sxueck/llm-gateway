import { createHash, randomUUID } from "node:crypto";
import { EXPERT_ROUTING_ANONYMOUS_SCOPE } from "@llm-gateway/shared";
import type { Redis } from "ioredis";
import { getGatewayRedisClient } from "./redis-connection.js";

interface ContextBindingKey {
  virtualKeyScope: string;
  sessionId: string;
}

export interface SessionBindingKey extends ContextBindingKey {
  expertRoutingId: string;
}

interface BindingRow {
  virtual_key_scope: string;
  session_id: string;
  created_at: number;
  last_seen_at: number;
  idle_expires_at: number;
  absolute_expires_at: number;
}

interface ContextBindingRow extends BindingRow {
  fingerprint: string;
  protocol: string;
  context_version: number;
}

interface SessionBindingRow extends BindingRow {
  expert_routing_id: string;
  expert_id: string;
  route_source: string;
  difficulty: string | null;
  tier: string | null;
}

interface ExpertCandidate {
  expertId: string;
  routeSource: string;
  difficulty?: string | null;
  tier?: string | null;
}

interface ExpertSessionBindingStore {
  getActiveBinding(key: SessionBindingKey, idleSeconds: number, now?: number): Promise<SessionBindingRow | null>;
  createOrSelectBinding(key: SessionBindingKey, candidate: ExpertCandidate, idleSeconds: number, absoluteSeconds: number, now?: number): Promise<{ row: SessionBindingRow; winner: boolean }>;
  escalateBindingTier(key: SessionBindingKey, update: ExpertCandidate & { tier: string }, now?: number): Promise<number>;
  deleteBinding(key: SessionBindingKey): Promise<void>;
  deleteByExpert(expertRoutingId: string, expertId: string): Promise<boolean>;
  deleteByConfig(expertRoutingId: string): Promise<boolean>;
}

interface ContextSessionBindingStore {
  getActiveBinding(key: ContextBindingKey, idleSeconds: number, now?: number): Promise<ContextBindingRow | null>;
  createBinding(key: ContextBindingKey, fingerprint: string, protocol: string, idleSeconds: number, absoluteSeconds: number, now?: number): Promise<ContextBindingRow>;
  updateBindingOnSwitch(key: ContextBindingKey, fingerprint: string, protocol: string, idleSeconds: number, now?: number): Promise<ContextBindingRow | null>;
  deleteBindingsByScope(scope: string): Promise<boolean>;
}

export function resolveBindingScope(virtualKeyId: string | undefined | null): string {
  return virtualKeyId && virtualKeyId.trim() ? virtualKeyId : EXPERT_ROUTING_ANONYMOUS_SCOPE;
}

const PREFIX = "llm-gateway:session-bindings:v1:";

// Generation keys outlive all binding rows that refer to them. Replacing one
// invalidates a whole scope without scanning; a missing marker never matches.
const MUTATE = `
local key, scopeKey = KEYS[1], KEYS[2]
local op, now, idleMs = ARGV[1], tonumber(ARGV[2]), tonumber(ARGV[3])
local targetPrefix, payload, nonce = ARGV[4], ARGV[5], ARGV[6]

local function targetKey(expertId)
  return targetPrefix .. redis.sha1hex(expertId)
end

local function generation(key, deadline)
  local value = redis.call('GET', key)
  if not value then
    redis.call('SET', key, nonce, 'PXAT', deadline)
    return nonce
  end
  if redis.call('PEXPIRETIME', key) < deadline then
    redis.call('PEXPIREAT', key, deadline)
  end
  return value
end

local function save(state)
  redis.call('SET', key, cjson.encode(state), 'PXAT', state.row.idle_expires_at)
  return cjson.encode(state.row)
end

local raw = redis.call('GET', key)
local state = raw and cjson.decode(raw) or nil
if state then
  local row = state.row
  if row.idle_expires_at <= now or row.absolute_expires_at <= now
    or redis.call('GET', scopeKey) ~= state.scope
    or (targetPrefix ~= '' and redis.call('GET', targetKey(row.expert_id)) ~= state.target) then
    redis.call('DEL', key)
    state = nil
  end
end

if not state then
  if op ~= 'expert-create' and op ~= 'context-create' then return false end
  local row = cjson.decode(payload)
  state = {row = row, scope = generation(scopeKey, row.absolute_expires_at)}
  if targetPrefix ~= '' then
    state.target = generation(targetKey(row.expert_id), row.absolute_expires_at)
  end
  return {save(state), 1}
end

local row = state.row
if op == 'expert-create' then return {cjson.encode(row), 0} end
row.last_seen_at = now
if op == 'expert-escalate' then
  local patch = cjson.decode(payload)
  row.expert_id = patch.expert_id
  row.tier = patch.tier
  row.route_source = patch.route_source
  if patch.difficulty ~= cjson.null then row.difficulty = patch.difficulty end
  state.target = generation(targetKey(row.expert_id), row.absolute_expires_at)
  save(state)
  return 1
end

if op == 'context-create' then
  row.idle_expires_at = math.min(cjson.decode(payload).idle_expires_at, row.absolute_expires_at)
  return {save(state), 0}
end
row.idle_expires_at = math.min(now + idleMs, row.absolute_expires_at)
if op == 'context-switch' then
  local patch = cjson.decode(payload)
  row.fingerprint = patch.fingerprint
  row.protocol = patch.protocol
  row.context_version = row.context_version + 1
end
return save(state)
`;

const INVALIDATE = `return redis.call('SET', KEYS[1], ARGV[1], 'XX', 'KEEPTTL') and 1 or 0`;
const DELETE = `return redis.call('DEL', KEYS[1])`;

function hash(algorithm: "sha1" | "sha256", value: string): string {
  return createHash(algorithm).update(value).digest("hex");
}

function expertKeys(key: SessionBindingKey) {
  const scope = PREFIX + "expert:" + hash("sha256", key.expertRoutingId);
  return {
    record: scope + ":session:" + hash("sha256", JSON.stringify([key.virtualKeyScope, key.sessionId])),
    scope,
    targetPrefix: scope + ":target:",
  };
}

function contextScope(scope: string): string {
  return PREFIX + "context:" + hash("sha256", scope);
}

function contextKeys(key: ContextBindingKey) {
  const scope = contextScope(key.virtualKeyScope);
  return { record: scope + ":session:" + hash("sha256", key.sessionId), scope, targetPrefix: "" };
}

function expiration(now: number, idleSeconds: number, absoluteSeconds: number) {
  const absolute = now + Math.floor(absoluteSeconds * 1000);
  return {
    created_at: now,
    last_seen_at: now,
    idle_expires_at: Math.min(now + Math.floor(idleSeconds * 1000), absolute),
    absolute_expires_at: absolute,
  };
}

export function createRedisSessionBindingStores(getClient: () => Pick<Redis, "eval">): {
  expert: ExpertSessionBindingStore;
  context: ContextSessionBindingStore;
} {
  function mutate(
    keys: ReturnType<typeof expertKeys>, op: string, now: number, idleSeconds = 0, payload?: object,
  ): Promise<unknown> {
    return getClient().eval(
      MUTATE, 2, keys.record, keys.scope, op, now, Math.floor(idleSeconds * 1000), keys.targetPrefix,
      payload ? JSON.stringify(payload) : "", payload ? randomUUID() : "",
    );
  }

  async function invalidate(key: string): Promise<boolean> {
    return await getClient().eval(INVALIDATE, 1, key, randomUUID()) === 1;
  }

  const expert: ExpertSessionBindingStore = {
    async getActiveBinding(key, idleSeconds, now = Date.now()) {
      const result = await mutate(expertKeys(key), "renew", now, idleSeconds) as string | null;
      return result === null ? null : JSON.parse(result) as SessionBindingRow;
    },
    async createOrSelectBinding(key, candidate, idleSeconds, absoluteSeconds, now = Date.now()) {
      const [row, winner] = await mutate(expertKeys(key), "expert-create", now, idleSeconds, {
        expert_routing_id: key.expertRoutingId,
        virtual_key_scope: key.virtualKeyScope,
        session_id: key.sessionId,
        expert_id: candidate.expertId,
        route_source: candidate.routeSource,
        difficulty: candidate.difficulty || null,
        tier: candidate.tier || null,
        ...expiration(now, idleSeconds, absoluteSeconds),
      }) as [string, number];
      return { row: JSON.parse(row) as SessionBindingRow, winner: winner === 1 };
    },
    async escalateBindingTier(key, update, now = Date.now()) {
      return Number(await mutate(expertKeys(key), "expert-escalate", now, 0, {
        expert_id: update.expertId,
        tier: update.tier,
        difficulty: update.difficulty ?? null,
        route_source: update.routeSource,
      }));
    },
    async deleteBinding(key) {
      await getClient().eval(DELETE, 1, expertKeys(key).record);
    },
    deleteByExpert(expertRoutingId, expertId) {
      return invalidate(PREFIX + "expert:" + hash("sha256", expertRoutingId) + ":target:" + hash("sha1", expertId));
    },
    deleteByConfig(expertRoutingId) {
      return invalidate(PREFIX + "expert:" + hash("sha256", expertRoutingId));
    },
  };

  const context: ContextSessionBindingStore = {
    async getActiveBinding(key, idleSeconds, now = Date.now()) {
      const result = await mutate(contextKeys(key), "renew", now, idleSeconds) as string | null;
      return result === null ? null : JSON.parse(result) as ContextBindingRow;
    },
    async createBinding(key, fingerprint, protocol, idleSeconds, absoluteSeconds, now = Date.now()) {
      const [row] = await mutate(contextKeys(key), "context-create", now, idleSeconds, {
        virtual_key_scope: key.virtualKeyScope,
        session_id: key.sessionId,
        fingerprint,
        protocol,
        context_version: 1,
        ...expiration(now, idleSeconds, absoluteSeconds),
      }) as [string, number];
      return JSON.parse(row) as ContextBindingRow;
    },
    async updateBindingOnSwitch(key, fingerprint, protocol, idleSeconds, now = Date.now()) {
      const result = await mutate(contextKeys(key), "context-switch", now, idleSeconds, { fingerprint, protocol }) as string | null;
      return result === null ? null : JSON.parse(result) as ContextBindingRow;
    },
    deleteBindingsByScope(scope) {
      return invalidate(contextScope(scope));
    },
  };

  return { expert, context };
}

export const redisSessionBindings = createRedisSessionBindingStores(getGatewayRedisClient);
