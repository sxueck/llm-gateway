import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateSearchRunRequest } from '@llm-gateway/shared';

// 让 getMasterKey 走 env 分支；放在 vi.hoisted 中以保证先于被测模块加载。
vi.hoisted(() => {
  process.env.AGENT_SNAPSHOT_MASTER_KEY ||= '0123456789abcdef'.repeat(4);
});

const mocks = vi.hoisted(() => ({
  getByName: vi.fn(),
  resolvePlugin: vi.fn(),
}));

vi.mock('../../db/index.js', () => ({
  modelDb: { getByName: mocks.getByName },
  agentSearchRunDb: {},
  agentSearchUsageDb: {},
  repositorySnapshotDb: {},
  systemConfigDb: {},
  userPluginEnrollmentDb: {},
  workerPluginDb: {},
}));

vi.mock('../plugins/store.js', () => ({
  PluginStoreError: class extends Error {},
  resolvePlugin: mocks.resolvePlugin,
}));

vi.mock('../snapshot/snapshot.service.js', () => ({
  buildWorkspace: vi.fn(),
  getOwnedSnapshot: vi.fn(async () => ({
    id: 'snap_1',
    status: 'ready',
    expires_at: Date.now() + 60_000,
    head_commit: null,
  })),
  touchSnapshot: vi.fn(),
  SNAPSHOT_RETENTION_MS: 24 * 60 * 60 * 1000,
}));

import { RunError, validateRunInputs } from './run.service.js';

interface ModelPolicy {
  profile: string;
  allow_client_override: boolean;
  allowed_profiles?: string[];
}

/** 模拟 resolvePlugin 的返回：未声明白名单的存量 manifest 没有该键（而非 undefined 占位）。 */
function pluginWith(policy: ModelPolicy) {
  const { allowed_profiles, ...rest } = policy;
  const manifest: Record<string, unknown> = { id: 'com.llm-gateway.review', version: '1.0.0' };
  manifest.model_policy = allowed_profiles ? { ...rest, allowed_profiles } : rest;
  return { manifest, digest: 'sha256:' + 'a'.repeat(64), files: {} };
}

const RESTRICTED: ModelPolicy = {
  profile: 'search-fast',
  allow_client_override: true,
  allowed_profiles: ['search-fast', 'search-deep'],
};

function body(modelProfile?: string): CreateSearchRunRequest {
  return {
    plugin: { id: 'com.llm-gateway.review', version: 'latest' },
    source: { type: 'snapshot', snapshot_id: 'snap_1' },
    query: 'review the change',
    options: { ...(modelProfile ? { model_profile: modelProfile } : {}), params: {} },
  };
}

async function catchRunError(promise: Promise<unknown>): Promise<RunError> {
  const error = await promise.then(
    () => {
      throw new Error('expected validateRunInputs to reject');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(RunError);
  return error as RunError;
}

beforeEach(() => {
  mocks.getByName.mockReset().mockResolvedValue({ id: 1, enabled: true });
  mocks.resolvePlugin.mockReset();
});

describe('validateRunInputs model_policy.allowed_profiles', () => {
  it('uses the manifest default through the model lookup when no override is requested', async () => {
    mocks.resolvePlugin.mockResolvedValue(pluginWith(RESTRICTED));
    const { profile } = await validateRunInputs({ virtualKeyId: 'vk-1' }, body());
    expect(profile).toBe('search-fast');
    expect(mocks.getByName).toHaveBeenCalledTimes(1);
    expect(mocks.getByName).toHaveBeenCalledWith('search-fast');
  });

  it('accepts an override inside the allowlist and still resolves it through the model lookup', async () => {
    mocks.resolvePlugin.mockResolvedValue(pluginWith(RESTRICTED));
    const { profile } = await validateRunInputs({ virtualKeyId: 'vk-1' }, body('search-deep'));
    expect(profile).toBe('search-deep');
    expect(mocks.getByName).toHaveBeenCalledTimes(1);
    expect(mocks.getByName).toHaveBeenCalledWith('search-deep');
  });

  it('rejects an out-of-list override as model_profile_override_forbidden before the model lookup', async () => {
    mocks.resolvePlugin.mockResolvedValue(pluginWith(RESTRICTED));
    const error = await catchRunError(
      validateRunInputs({ virtualKeyId: 'vk-1' }, body('plan-x')),
    );
    expect(error.opError.code).toBe('model_profile_override_forbidden');
    expect(error.opError.message).toBe(
      'plugin com.llm-gateway.review only allows model_profile override within: search-fast, search-deep',
    );
    // 白名单在查模型之前生效：越界 profile 不触发 getByName，也不泄露其是否已配置
    expect(mocks.getByName).not.toHaveBeenCalled();
  });

  it('still fails with model_profile_not_configured when an allowed override has no enabled model', async () => {
    mocks.resolvePlugin.mockResolvedValue(pluginWith(RESTRICTED));
    mocks.getByName.mockResolvedValue(undefined);
    const error = await catchRunError(
      validateRunInputs({ virtualKeyId: 'vk-1' }, body('search-deep')),
    );
    expect(error.opError.code).toBe('model_profile_not_configured');
    expect(error.opError.message).toContain('model profile "search-deep" is not configured');
    expect(mocks.getByName).toHaveBeenCalledWith('search-deep');
  });

  it('keeps allow_client_override=false authoritative even when the override is listed', async () => {
    mocks.resolvePlugin.mockResolvedValue(pluginWith({ ...RESTRICTED, allow_client_override: false }));
    const error = await catchRunError(
      validateRunInputs({ virtualKeyId: 'vk-1' }, body('search-deep')),
    );
    expect(error.opError.code).toBe('model_profile_override_forbidden');
    expect(error.opError.message).toBe(
      'plugin com.llm-gateway.review does not allow client model_profile override',
    );
    expect(mocks.getByName).not.toHaveBeenCalled();
  });

  it('does not restrict overrides for legacy manifests without an allowlist', async () => {
    mocks.resolvePlugin.mockResolvedValue(
      pluginWith({ profile: 'search-fast', allow_client_override: true }),
    );
    const { profile } = await validateRunInputs({ virtualKeyId: 'vk-1' }, body('anything-enabled'));
    expect(profile).toBe('anything-enabled');
    expect(mocks.getByName).toHaveBeenCalledWith('anything-enabled');
  });
});
