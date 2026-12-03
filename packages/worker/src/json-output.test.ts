import { describe, expect, it } from 'vitest';
import { extractJson, lightValidateResult, normalizeResult } from './json-output.js';

describe('extractJson', () => {
  it('parses direct JSON', () => {
    const r = extractJson('{"a":1}');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ a: 1 });
  });

  it('parses fenced json blocks', () => {
    const r = extractJson('Here you go:\n```json\n{"summary": "x", "files": []}\n```\nmore text');
    expect(r.ok).toBe(true);
  });

  it('parses the first balanced object in prose', () => {
    const r = extractJson('Result: {"files": [{"path":"a.ts"}]} trailing');
    expect(r.ok).toBe(true);
  });

  it('fails when no object exists', () => {
    expect(extractJson('no json here').ok).toBe(false);
  });

  it('handles braces inside strings', () => {
    const r = extractJson('{"summary": "brace } inside"}');
    expect(r.ok).toBe(true);
  });
});

describe('lightValidateResult', () => {
  const base = {
    status: 'completed',
    summary: 'ok',
    files: [{ path: 'a.ts', start_line: 1, end_line: 5, reason: 'r' }],
  };

  it('accepts a valid result', () => {
    expect(lightValidateResult(base)).toEqual([]);
  });

  it('requires summary and files', () => {
    expect(lightValidateResult({ status: 'completed' }).join(' ')).toContain('summary');
    expect(lightValidateResult({ ...base, files: 'x' }).join(' ')).toContain('files');
  });

  it('rejects absolute or traversing paths', () => {
    const errors = lightValidateResult({
      ...base,
      files: [{ path: '/etc/passwd', start_line: 1, end_line: 2, reason: 'r' }],
    });
    expect(errors.join(' ')).toContain('workspace-relative');
  });

  it('rejects inverted line ranges', () => {
    const errors = lightValidateResult({
      ...base,
      files: [{ path: 'a.ts', start_line: 10, end_line: 2, reason: 'r' }],
    });
    expect(errors.join(' ')).toContain('end_line');
  });

  it('accepts plan-style files without line ranges and keeps extras', () => {
    const result = {
      status: 'completed',
      summary: 'plan',
      steps: [{ action: 'do it', files: ['a.ts'] }],
      verification: 'npm test',
      files: [{ path: 'a.ts', reason: 'critical file' }],
    };
    expect(lightValidateResult(result)).toEqual([]);
  });

  it('rejects half-present line ranges', () => {
    const errors = lightValidateResult({
      ...base,
      files: [{ path: 'a.ts', start_line: 3, reason: 'r' }],
    });
    expect(errors.join(' ')).toContain('together');
  });
});

describe('normalizeResult', () => {
  it('truncates over-long summary, reason, evidence, and list items while preserving extras', () => {
    const normalized = normalizeResult({
      status: 'completed',
      summary: 's'.repeat(4500),
      files: Array.from({ length: 55 }, (_, i) => ({
        path: `${'p'.repeat(1100)}_${i}`,
        start_line: 1,
        end_line: 2,
        reason: 'r'.repeat(2300),
        evidence: 'e'.repeat(4400),
      })),
      uncertainties: Array.from({ length: 25 }, () => 'u'.repeat(1200)),
      next_questions: Array.from({ length: 25 }, () => 'q'.repeat(1200)),
      custom_field: { kept: true },
    });

    expect((normalized.summary as string).length).toBeLessThanOrEqual(4000);
    expect(normalized.summary as string).toContain('[truncated]');
    const files = normalized.files as Array<Record<string, unknown>>;
    expect(files).toHaveLength(50);
    expect((files[0].path as string).length).toBeLessThanOrEqual(1024);
    expect((files[0].reason as string).length).toBeLessThanOrEqual(2000);
    expect((files[0].evidence as string).length).toBeLessThanOrEqual(4000);
    const uncertainties = normalized.uncertainties as string[];
    const nextQuestions = normalized.next_questions as string[];
    expect(uncertainties).toHaveLength(20);
    expect(uncertainties[0].length).toBeLessThanOrEqual(1000);
    expect(nextQuestions).toHaveLength(20);
    expect(nextQuestions[0].length).toBeLessThanOrEqual(1000);
    expect(normalized.custom_field).toEqual({ kept: true });
  });
});
