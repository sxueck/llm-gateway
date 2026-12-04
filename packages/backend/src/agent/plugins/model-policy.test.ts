import { describe, expect, it } from "vitest";
import {
  pluginModelPolicySchema,
  publishWorkerPluginRequestSchema,
  workerPluginManifestSchema,
} from "@llm-gateway/shared";
import { computeBundleDigest, validatePluginBundle } from "./registry.js";
import {
  CODE_SEARCH_INPUT_SCHEMA,
  CODE_SEARCH_MANIFEST,
  CODE_SEARCH_OUTPUT_SCHEMA,
  CODE_SEARCH_PROMPT_MD,
} from "./code-search.js";
import {
  PLAN_MODE_INPUT_SCHEMA,
  PLAN_MODE_MANIFEST,
  PLAN_MODE_OUTPUT_SCHEMA,
  PLAN_MODE_PROMPT_MD,
} from "./plan-mode.js";

/**
 * model_policy.allowed_profiles 契约：可选白名单，省略时旧 manifest 原样通过且 digest 不变；
 * 出现时为非空、去重、1–128 字符的 profile 名列表，且必须包含默认 profile。
 */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const filesOf = (source: {
  PROMPT: string;
  INPUT: unknown;
  OUTPUT: unknown;
}): Record<string, string> => ({
  "prompt.md": source.PROMPT,
  "input.schema.json": JSON.stringify(source.INPUT, null, 2),
  "output.schema.json": JSON.stringify(source.OUTPUT, null, 2),
});

/** code-search 不允许 override，且是未声明白名单的存量契约基线。 */
function legacyBundle() {
  return {
    manifest: clone(CODE_SEARCH_MANIFEST),
    files: filesOf({
      PROMPT: CODE_SEARCH_PROMPT_MD,
      INPUT: CODE_SEARCH_INPUT_SCHEMA,
      OUTPUT: CODE_SEARCH_OUTPUT_SCHEMA,
    }),
  };
}

/** plan-mode 默认 profile 为 search-deep 且允许 override，是携带白名单的合法基线。 */
function allowlistBundle(allowedProfiles?: string[]) {
  const manifest = clone(PLAN_MODE_MANIFEST);
  manifest.model_policy.allowed_profiles = allowedProfiles;
  return {
    manifest,
    files: filesOf({
      PROMPT: PLAN_MODE_PROMPT_MD,
      INPUT: PLAN_MODE_INPUT_SCHEMA,
      OUTPUT: PLAN_MODE_OUTPUT_SCHEMA,
    }),
  };
}

describe("pluginModelPolicySchema.allowed_profiles", () => {
  it("accepts a legacy policy untouched and emits no allowed_profiles key", () => {
    const parsed = pluginModelPolicySchema.parse({
      profile: "search-fast",
      allow_client_override: true,
    });
    expect(parsed).toEqual({ profile: "search-fast", allow_client_override: true });
    expect("allowed_profiles" in parsed).toBe(false);
  });

  it("accepts a unique non-empty list containing the default profile", () => {
    const parsed = pluginModelPolicySchema.parse({
      profile: "search-fast",
      allowed_profiles: ["search-fast", "search-deep"],
    });
    expect(parsed).toEqual({
      profile: "search-fast",
      allow_client_override: false,
      allowed_profiles: ["search-fast", "search-deep"],
    });
  });

  it("rejects an empty list, duplicates, and names outside 1–128 chars", () => {
    const base = { profile: "search-fast" };
    const ok = (allowed_profiles: unknown) =>
      pluginModelPolicySchema.safeParse({ ...base, allowed_profiles }).success;
    expect(ok([])).toBe(false);
    expect(ok(["search-fast", "search-fast"])).toBe(false);
    expect(ok(["search-fast", ""])).toBe(false);
    expect(ok(["search-fast", "x".repeat(129)])).toBe(false);
    expect(ok(["search-fast", "x".repeat(128)])).toBe(true);
  });

  it("rejects a list that omits the default profile, pointing at allowed_profiles", () => {
    const result = pluginModelPolicySchema.safeParse({
      profile: "search-fast",
      allowed_profiles: ["search-deep"],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["allowed_profiles"]);
      expect(result.error.issues[0].message).toContain("default profile");
    }
  });

  it("round-trips through the manifest schema and bundle validation", () => {
    const valid = allowlistBundle(["search-deep", "search-fast"]);
    expect(validatePluginBundle(valid)).toEqual([]);
    expect(
      workerPluginManifestSchema.parse(valid.manifest).model_policy.allowed_profiles,
    ).toEqual(["search-deep", "search-fast"]);

    const missingDefault = allowlistBundle(["search-fast"]);
    expect(validatePluginBundle(missingDefault).join(" ")).toContain(
      "model_policy.allowed_profiles must contain the default profile",
    );
    expect(validatePluginBundle(allowlistBundle(["search-deep", "search-deep"])).join(" ")).toContain(
      "duplicate profile names",
    );
  });

  it("keeps the published digest unchanged when allowed_profiles is omitted", () => {
    // 发布路由以 publishWorkerPluginRequestSchema 的解析输出计算 digest；optional（而非
    // default）保证省略白名单的旧 manifest 解析后不会多出键，存量版本的 digest 不漂移。
    const bundle = legacyBundle();
    const publishInput = publishWorkerPluginRequestSchema.parse({
      manifest: bundle.manifest,
      files: bundle.files,
    });
    expect("allowed_profiles" in publishInput.manifest.model_policy).toBe(false);
    expect(
      computeBundleDigest({ manifest: publishInput.manifest, files: publishInput.files }),
    ).toBe(computeBundleDigest(bundle));
  });

  it("only enters the digest when declared, so adding it requires a new version", () => {
    const legacy = allowlistBundle();
    const declared = allowlistBundle(["search-deep", "search-fast"]);
    expect(computeBundleDigest(declared)).not.toBe(computeBundleDigest(legacy));
    expect(computeBundleDigest(clone(declared))).toBe(computeBundleDigest(declared));
  });

  it("keeps the built-in manifests valid under the extended policy", () => {
    for (const manifest of [CODE_SEARCH_MANIFEST, PLAN_MODE_MANIFEST]) {
      expect(workerPluginManifestSchema.safeParse(manifest).success).toBe(true);
    }
  });
});
