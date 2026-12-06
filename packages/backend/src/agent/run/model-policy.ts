import { createHash } from 'node:crypto';
import { modelProfileListSchema, type PluginModelPolicy } from '@llm-gateway/shared';
import { systemConfigDb } from '../../db/index.js';

// Plugin IDs already use up to the full system_config key length.
function configKey(pluginId: string): string {
  return `worker_plugin_model_profiles:${createHash('sha256').update(pluginId).digest('hex')}`;
}

export async function readPluginModelPolicyConfig(pluginId: string): Promise<string | undefined> {
  return (await systemConfigDb.get(configKey(pluginId)))?.value;
}

export async function savePluginModelPolicyConfig(pluginId: string, profiles: readonly string[]): Promise<void> {
  await systemConfigDb.set(configKey(pluginId), JSON.stringify(profiles), `Worker model profiles for ${pluginId}`);
}

type EffectiveModelPolicy = {
  ok: true;
  profile: string;
  // null 表示旧 manifest 未声明白名单，保留原先的覆盖规则。
  allowedProfiles: readonly string[] | null;
  allowClientOverride: boolean;
};

export function resolveEffectiveModelPolicy(
  { id, model_policy: policy }: { id: string; model_policy: PluginModelPolicy },
  raw?: string,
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

  const unconfigured = () => fail(`configure model profiles for plugin ${id} in the Worker Plugin Center`);
  if (raw === undefined) return unconfigured();
  let config: unknown;
  try {
    config = JSON.parse(raw);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return unconfigured();
  }
  const parsed = modelProfileListSchema.safeParse(config);
  if (!parsed.success) return unconfigured();
  const profiles = parsed.data;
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
