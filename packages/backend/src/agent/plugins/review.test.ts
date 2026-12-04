import { describe, expect, it } from "vitest";
import { compileOutputSchema } from "./output-schema.js";
import { pluginExecutionPolicySchema, workerPluginManifestSchema } from "@llm-gateway/shared";
import { REVIEW_MANIFEST, REVIEW_OUTPUT_SCHEMA } from "./review.js";

const validate = compileOutputSchema(JSON.stringify(REVIEW_OUTPUT_SCHEMA));
const finding = {
  path: "src/limits.ts",
  start_line: 4,
  end_line: 5,
  title: "Invalid limit is accepted",
  severity: "high",
  reason: "Negative limits make the condition always true.",
  recommendation: "Require a positive integer and test the boundary.",
};
const report = {
  status: "completed",
  summary: "Reviewed the configured limits.",
  coverage: "complete",
  findings: [finding],
  files: [],
  uncertainties: [],
};

describe("Review plugin budgets", () => {
  it("validates the Review 1.1.0 manifest and its audit budget", () => {
    expect(REVIEW_MANIFEST.version).toBe("1.1.0");
    expect(REVIEW_MANIFEST.execution_policy).toMatchObject({
      max_turns: 20,
      timeout_seconds: 1800,
      max_result_tokens: 16_000,
    });
    expect(workerPluginManifestSchema.safeParse(REVIEW_MANIFEST).success).toBe(true);
  });

  it("accepts execution timeouts up to one hour", () => {
    const policy = REVIEW_MANIFEST.execution_policy;
    expect(pluginExecutionPolicySchema.safeParse({ ...policy, timeout_seconds: 3600 }).success).toBe(true);
    expect(pluginExecutionPolicySchema.safeParse({ ...policy, timeout_seconds: 3601 }).success).toBe(false);
    expect(pluginExecutionPolicySchema.safeParse({ ...policy, max_turns: 21 }).success).toBe(false);
  });
});

describe("Review plugin output contract", () => {
  it("requires a finding or supporting evidence for complete coverage", () => {
    expect(validate(report)).toBe(true);
    expect(validate({ ...report, findings: [] })).toBe(false);
    const { path, start_line, end_line, reason } = finding;
    expect(validate({ ...report, findings: [], files: [{ path, start_line, end_line, reason }] })).toBe(true);
  });

  it("requires coverage, machine-readable severity, a citation and remediation", () => {
    expect(validate({ ...report, coverage: undefined })).toBe(false);
    expect(validate({ ...report, findings: [{ ...finding, severity: "urgent" }] })).toBe(false);
    expect(validate({ ...report, findings: [{ ...finding, start_line: 0 }] })).toBe(false);
    expect(validate({ ...report, findings: [{ ...finding, recommendation: undefined }] })).toBe(false);
  });

  it("separates a partial report from complete coverage", () => {
    expect(validate({ ...report, coverage: "partial" })).toBe(false);
    expect(validate({ ...report, uncertainties: ["Missing a dependency."] })).toBe(false);
    expect(validate({ ...report, coverage: "partial", uncertainties: ["Missing a dependency."] })).toBe(true);
  });
});
