import { describe, expect, it } from "vitest";
import { compileOutputSchema } from "./output-schema.js";
import { REVIEW_OUTPUT_SCHEMA } from "./review.js";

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
