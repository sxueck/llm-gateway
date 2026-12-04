import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { REVIEW_MANIFEST, REVIEW_OUTPUT_SCHEMA, REVIEW_PROMPT_MD } from '../../backend/src/agent/plugins/review.js';
import { runSearchAgent } from './agent.js';

function call(id: string, name: string, args: object) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

it('requires observed source lines for a review finding before sending the report', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'gateway-review-'));
  const finding = {
    path: 'limits.ts', start_line: 1, end_line: 1,
    severity: 'high', title: 'Retry limit is unbounded',
    reason: 'The computed limit never caps retries.', recommendation: 'Use a finite positive limit.',
  };
  const result = {
    status: 'completed', coverage: 'complete', summary: 'Reviewed retry limits.', files: [],
    uncertainties: [], findings: [finding],
  };
  const reports: unknown[] = [];
  try {
    await writeFile(path.join(workspace, finding.path), 'export const retryLimit = Infinity;\n');
    const fetchImpl: typeof fetch = async (url, init) => {
      const body = JSON.parse(String(init?.body));
      if (String(url).endsWith('/report')) reports.push(body);
      if (!String(url).endsWith('/completions')) return Response.json({});
      expect(body.model_profile).toBe('search-deep');
      if (body.turn === 2) {
        expect(body.messages.at(-1).content).toContain('findings[0] must cite a path and line range shown');
      }
      if (body.turn === 3) expect(body.messages.at(-1).content).toContain('export const retryLimit');
      const toolCall = body.turn === 2
        ? call('read', 'read_file', { path: finding.path })
        : call(`submit-${body.turn}`, 'submit_result', { result });
      return Response.json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [toolCall] } }] });
    };
    await runSearchAgent({
      runId: 'review-test', query: 'Audit limits.ts', modelProfile: 'search-deep',
      manifest: REVIEW_MANIFEST, promptMd: REVIEW_PROMPT_MD,
      outputSchemaJson: JSON.stringify(REVIEW_OUTPUT_SCHEMA), workspaceRoot: workspace,
      baseUrl: 'http://gateway.test', serviceToken: 'test', fetchImpl,
    });
    expect(reports).toEqual([
      { kind: 'completed', result: { ...result, run_id: 'review-test' }, usage: { turns: 3, tool_calls: 1 } },
    ]);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
