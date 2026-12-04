import { describe, expect, it } from 'vitest';
import { pluginModelPolicySchema } from '@llm-gateway/shared';
import { REVIEW_MANIFEST } from '../plugins/review.js';
import { resolveEffectiveModelPolicy, resolveRequestedProfile } from './model-policy.js';

const id = REVIEW_MANIFEST.id;
const config = JSON.stringify({ [id]: ['ci-audit', 'ci-audit-deep'] });

it('validates deployment manifests without substituting static fields', () => {
  const policy = REVIEW_MANIFEST.model_policy;
  expect(pluginModelPolicySchema.parse(policy)).toEqual(policy);
  expect(pluginModelPolicySchema.safeParse({ ...policy, profile: 'ci-audit' }).success).toBe(false);
  expect(pluginModelPolicySchema.safeParse({ ...policy, allowed_profiles: ['ci-audit'] }).success).toBe(false);
  expect(pluginModelPolicySchema.safeParse({ allow_client_override: true }).success).toBe(false);
});

describe('deployment model profiles', () => {
  it('takes the first configured model as the default and allows another listed name', () => {
    const policy = resolveEffectiveModelPolicy(REVIEW_MANIFEST, config);
    expect(policy).toMatchObject({ ok: true, profile: 'ci-audit', allowedProfiles: ['ci-audit', 'ci-audit-deep'] });
    if (!policy.ok) throw new Error(policy.message);
    expect(resolveRequestedProfile(id, policy, undefined)).toEqual({ ok: true, profile: 'ci-audit' });
    expect(resolveRequestedProfile(id, policy, 'ci-audit-deep')).toEqual({ ok: true, profile: 'ci-audit-deep' });
    expect(resolveRequestedProfile(id, policy, 'search-fast')).toMatchObject({ ok: false, code: 'model_profile_override_forbidden' });
  });

  it('respects a deployment manifest that disables client overrides', () => {
    const manifest = { id, model_policy: { ...REVIEW_MANIFEST.model_policy, allow_client_override: false } };
    const policy = resolveEffectiveModelPolicy(manifest, config);
    if (!policy.ok) throw new Error(policy.message);
    expect(resolveRequestedProfile(id, policy, 'ci-audit-deep')).toMatchObject({ ok: false, code: 'model_profile_override_forbidden' });
  });

  it.each([
    '', '{unset', '{}', '[]',
    JSON.stringify({ '*': ['ci-audit'] }),
    JSON.stringify({ [id]: [] }),
    JSON.stringify({ [id]: ['ci-audit', 'ci-audit'] }),
    JSON.stringify({ [id]: ['x'.repeat(129)] }),
    JSON.stringify({ 'accidental-secret-value': ['ci-audit'] }),
  ])('rejects missing or invalid deployment configuration: %s', (raw) => {
    const policy = resolveEffectiveModelPolicy(REVIEW_MANIFEST, raw);
    expect(policy).toMatchObject({ ok: false, code: 'model_profile_not_configured', message: expect.stringContaining('AGENT_WORKER_MODEL_PROFILES') });
    if (!policy.ok) expect(policy.message).not.toContain('accidental-secret-value');
  });
});
