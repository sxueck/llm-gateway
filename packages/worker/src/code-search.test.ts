import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkerPluginManifest } from '@llm-gateway/shared';
import { CODE_SEARCH_MANIFEST, CODE_SEARCH_OUTPUT_SCHEMA, CODE_SEARCH_PROMPT_MD } from '../../backend/src/agent/plugins/code-search.js';
import { IMPACT_TRACE_MANIFEST, IMPACT_TRACE_OUTPUT_SCHEMA, IMPACT_TRACE_PROMPT_MD } from '../../backend/src/agent/plugins/impact-trace.js';
import { TEST_LOCATOR_MANIFEST, TEST_LOCATOR_OUTPUT_SCHEMA, TEST_LOCATOR_PROMPT_MD } from '../../backend/src/agent/plugins/test-locator.js';
import { runSearchAgent } from './agent.js';

let workspace: string;

beforeEach(async () => { workspace = await mkdtemp(path.join(tmpdir(), 'ranked-code-search-')); });
afterEach(async () => { await rm(workspace, { recursive: true, force: true }); });

async function save(relative: string, text: string): Promise<void> {
  const file = path.join(workspace, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

function tool(id: string, name: string, args: object) {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

function cite(path: string, start_line: number, end_line = start_line) {
  return {
    status: 'completed',
    summary: 'Matching source.',
    files: [{ path, start_line, end_line, reason: 'Relevant to the query.' }],
  };
}

function submit(result: unknown) {
  return tool('submit', 'submit_result', { result });
}

type Message = { role: string; content: string; tool_call_id?: string };
type Step = (messages: Message[]) => ReturnType<typeof tool>[] | string;

type Plugin = { manifest: WorkerPluginManifest; schema: unknown; prompt: string };

async function run(query: string, steps: Step[], plugin: Plugin = {
  manifest: CODE_SEARCH_MANIFEST, schema: CODE_SEARCH_OUTPUT_SCHEMA, prompt: CODE_SEARCH_PROMPT_MD,
}) {
  const reports: Record<string, unknown>[] = [];
  let turn = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body));
    if (url.endsWith('/report')) reports.push(body);
    if (!url.endsWith('/completions')) return Response.json({});
    const value = steps[turn++]?.(body.messages);
    if (value === undefined) throw new Error(`unexpected model turn ${turn}`);
    const message = typeof value === 'string'
      ? { role: 'assistant', content: value }
      : { role: 'assistant', content: null, tool_calls: value };
    return Response.json({ choices: [{ message }] });
  };
  await runSearchAgent({
    runId: 'search', query, modelProfile: 'search-fast',
    manifest: plugin.manifest,
    promptMd: plugin.prompt,
    outputSchemaJson: JSON.stringify(plugin.schema),
    workspaceRoot: workspace,
    baseUrl: 'http://gateway.test', serviceToken: 'test', fetchImpl,
  });
  return reports;
}

const output = (messages: Message[], id: string) => messages.find((m) => m.tool_call_id === id)!.content;

describe('Code Search ranked retrieval', () => {
  it('returns a production definition first without sending a hot document or requiring another lookup', async () => {
    await save('docs/notes.md', 'refreshSession is described here.\n'.repeat(400));
    await save('src/session.test.ts', 'refreshSession();\n'.repeat(10));
    await save('src/session.ts', 'export function refreshSession() {\n  return refreshSession();\n}\n');
    for (let i = 0; i < 32; i++) {
      await save(`docs/archive/${i}.md`, 'refreshSession is also mentioned here.\n');
    }
    const reports = await run('Where is refreshSession implemented?', [
      () => [tool('find', 'grep_search', { pattern: '\\brefreshSession\\b', context_lines: 2 })],
      (messages) => {
        const hits = output(messages, 'find');
        expect(hits.split('\n')[1]).toContain('src/session.ts:1:');
        expect(hits).toContain('src/session.ts-2-');
        expect(hits).toContain('capped');
        expect(hits.match(/^docs\/notes\.md:\d+:/gm)?.length ?? 0).toBeLessThanOrEqual(3);
        expect(hits.length).toBeLessThan(12_100);
        return [submit(cite('src/session.ts', 1, 3))];
      },
    ]);
    expect(reports).toMatchObject([{ kind: 'completed', usage: { turns: 2, tool_calls: 1 } }]);
  });

  it('favors tests for a test query and keeps policy-excluded files out of ranked grep', async () => {
    await save('src/session.ts', 'refreshSession();\n');
    await save('src/session.test.ts', 'refreshSession();\n');
    await save('node_modules/refreshSession.test.ts', 'refreshSession();\n');
    await save('.env', 'refreshSession\n');
    const reports = await run('Find the refreshSession test cases', [
      () => [tool('find', 'grep_search', { pattern: 'refreshSession', glob: '**/*.ts' })],
      (messages) => {
        const hits = output(messages, 'find');
        expect(hits.split('\n')[1]).toContain('src/session.test.ts:1:');
        expect(hits).toContain('src/session.ts:1:');
        expect(hits).not.toMatch(/node_modules|\.env/);
        return [submit(cite('src/session.test.ts', 1))];
      },
    ]);
    expect(reports).toMatchObject([{ kind: 'completed' }]);
  });

  it('rejects an evidence gap before accepting a narrow read of the same range', async () => {
    await save('src/session.ts', 'refreshSession();\nrecover();\nrefreshSession();\nrefreshSession();\n');
    const result = cite('src/session.ts', 1, 3);
    const reports = await run('Find refreshSession', [
      () => [tool('find', 'grep_search', { pattern: 'refreshSession' })],
      () => [submit(result)],
      (messages) => {
        expect(output(messages, 'submit')).toContain('includes a line not shown');
        return [tool('window', 'read_file', { path: 'src/session.ts', offset: 1, limit: 3 })];
      },
      () => [submit(result)],
    ]);
    expect(reports).toMatchObject([{ kind: 'completed', result }]);
  });

  it('does not accept lines cut from a read or citations supplied as plain JSON without evidence', async () => {
    await save('src/session.ts', `${'a'.repeat(410)}\n`.repeat(90));
    const result = cite('src/session.ts', 75);
    const reports = await run('Find the last line', [
      () => [tool('read', 'read_file', { path: 'src/session.ts', limit: 90 })],
      (messages) => {
        expect(output(messages, 'read')).toContain('[output truncated');
        expect(output(messages, 'read')).not.toContain('\n75:');
        return JSON.stringify(result);
      },
      (messages) => {
        expect(messages.at(-1)?.content).toContain('line not shown');
        return [submit(cite('src/session.ts', 1))];
      },
    ]);
    expect(reports).toMatchObject([{ kind: 'completed', result: { files: [{ start_line: 1 }] } }]);
  });

  it('keeps module directories in a capped map and lets a no-match query finish without citations', async () => {
    await save('src/session.ts', 'export const value = true;\n');
    await Promise.all(Array.from({ length: 180 }, (_, i) => save(`a-${i}.md`, 'doc\n')));
    const reports = await run('Locate a missing symbol', [
      (messages) => {
        const map = messages[1]?.content;
        expect(map).toContain('\nsrc/\n');
        expect(map).toContain('repository map capped');
        expect(map.length).toBeLessThan(6100);
        return [tool('find', 'grep_search', { pattern: 'missingSymbol' })];
      },
      (messages) => {
        expect(output(messages, 'find')).toBe('0 match(es)');
        return [submit({ status: 'completed', summary: 'No matches found.', files: [] })];
      },
    ]);
    expect(reports).toMatchObject([{ kind: 'completed', result: { files: [] } }]);
  });

  it('checks the output structure before evaluating cited ranges', async () => {
    await save('src/session.ts', 'refreshSession();\n');
    const reports = await run('Find refreshSession', [
      () => [tool('read', 'read_file', { path: 'src/session.ts' })],
      () => [submit(cite('src/session.ts', 2, 1))],
      (messages) => {
        expect(output(messages, 'submit')).toContain('end_line must be >= start_line');
        return [submit(cite('src/session.ts', 1))];
      },
    ]);
    expect(reports).toMatchObject([{ kind: 'completed', result: { files: [{ start_line: 1, end_line: 1 }] } }]);
  });
});

describe('Plugin-specific evidence', () => {
  const file = 'src/session.test.ts';
  const range = { path: file, start_line: 2, end_line: 3 };

  it.each([
    {
      field: 'callers',
      plugin: { manifest: IMPACT_TRACE_MANIFEST, schema: IMPACT_TRACE_OUTPUT_SCHEMA, prompt: IMPACT_TRACE_PROMPT_MD },
      details: {
        callers: [{ ...range, symbol: 'refreshSession', relationship: 'caller', note: 'calls refreshSession' }],
        affected_tests: [{ path: file, reason: 'covers refreshSession' }],
      },
    },
    {
      field: 'reference_patterns',
      plugin: { manifest: TEST_LOCATOR_MANIFEST, schema: TEST_LOCATOR_OUTPUT_SCHEMA, prompt: TEST_LOCATOR_PROMPT_MD },
      details: {
        reference_patterns: [{ ...range, pattern: 'it() block' }],
        test_files: [{ path: file, kind: 'unit', reason: 'calls refreshSession', match_confidence: 'direct' }],
      },
    },
  ])('rejects $field until the cited lines are shown, even with files: []', async ({ field, plugin, details }) => {
    await save(file, 'import { refreshSession } from "./session";\nit("refreshes", () => {\n  refreshSession();\n});\n');
    const result = { status: 'completed', summary: 'Found refreshSession.', files: [], ...details };
    const reports = await run('Locate refreshSession references', [
      () => [tool('find', 'glob_files', { pattern: file })],
      () => [submit(result)],
      (messages) => {
        expect(output(messages, 'find')).toContain(file);
        expect(output(messages, 'submit')).toContain(`rejected: ${field}[0] must cite a path and line range shown`);
        return [tool('window', 'read_file', { path: file, offset: 2, limit: 2 })];
      },
      () => [submit(result)],
    ], plugin);
    expect(reports).toMatchObject([{ kind: 'completed', result }]);
  });
});
