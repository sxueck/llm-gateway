import { z } from 'zod';
import { modelProfileListSchema, workerPluginManifestSchema, type PluginModelPolicy } from '@llm-gateway/shared';

export const WORKER_MODEL_PROFILES_ENV = 'AGENT_WORKER_MODEL_PROFILES';
const deploymentProfilesSchema = z.record(
  workerPluginManifestSchema.shape.id,
  modelProfileListSchema,
);

type EffectiveModelPolicy = {
  ok: true;
  profile: string;
  // null 表示旧 manifest 未声明白名单，保留原先的覆盖规则。
  allowedProfiles: readonly string[] | null;
  allowClientOverride: boolean;
};

export function resolveEffectiveModelPolicy(
  { id, model_policy: policy }: { id: string; model_policy: PluginModelPolicy },
  raw = process.env[WORKER_MODEL_PROFILES_ENV],
): EffectiveModelPolicy | { ok: false; code: 'model_profile_not_configured'; message: string } {
  const fail = (message: string) => ({ ok: false, code: 'model_profile_not_configured', message } as const);
  if (policy.profile_source !== 'deployment') {
    if (policy.profile === undefined) return fail(`plugin ${id} has no default model profile`);
    return {
      ok: true,
      profile: policy.profile,
      allowedProfiles: policy.allowed_profiles ?? null,
      allowClientOverride: policy.allow_client_override,
    };
  }

  const missing = () => fail(`set ${WORKER_MODEL_PROFILES_ENV} with a model list for plugin ${id}`);
  if (!raw?.trim()) return missing();
  let config: unknown;
  try {
    config = JSON.parse(raw);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return fail(`${WORKER_MODEL_PROFILES_ENV} must be valid JSON`);
  }
  const parsed = deploymentProfilesSchema.safeParse(config);
  // Never echo config values or keys in an error returned to callers.
  if (!parsed.success) return fail(`${WORKER_MODEL_PROFILES_ENV} must map plugin IDs to non-empty lists of unique model names (1–128 characters)`);
  if (!Object.hasOwn(parsed.data, id)) return missing();
  const profiles = parsed.data[id];
  return { ok: true, profile: profiles[0], allowedProfiles: profiles, allowClientOverride: policy.allow_client_override };
}

export function resolveRequestedProfile(
  manifestId: string,
  effective: EffectiveModelPolicy,
  override: string | undefined,
): { ok: true; profile: string } | { ok: false; code: 'model_profile_override_forbidden'; message: string } {
  if (!override || override === effective.profile) return { ok: true, profile: effective.profile };
  const code = 'model_profile_override_forbidden' as const;
  if (!effective.allowClientOverride) {
    return { ok: false, code, message: `plugin ${manifestId} does not allow client model_profile override` };
  }
  if (effective.allowedProfiles && !effective.allowedProfiles.includes(override)) {
    return {
      ok: false,
      code,
      message: `plugin ${manifestId} only allows model_profile override within: ${effective.allowedProfiles.join(', ')}`,
    };
  }
  return { ok: true, profile: override };
}
