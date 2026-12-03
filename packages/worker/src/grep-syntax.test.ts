import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { Budget, createToolContext, grepSearch } from './tools.js';

describe('grep_search uses ripgrep regex syntax', () => {
  it('supports inline case flags in ranked and unranked searches', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'code-search-regex-'));
    try {
      await writeFile(path.join(root, 'labels.ts'), 'export const WeeklyDigestLabel = "Weekly report";\n');
      await writeFile(path.join(root, '.env'), 'WEEKLYDIGESTLABEL=excluded\n');
      const legacy = createToolContext(root, ['.env'], new Budget(5, 100), Date.now() + 10_000);
      const ranked = { ...legacy, rankedSearch: { query: 'Find label', record: () => {} } };
      for (const context of [legacy, ranked]) {
        const result = await grepSearch(context, { pattern: '(?i)weeklydigestlabel' });
        expect(result).toContain('labels.ts:1:');
        expect(result).not.toContain('.env');
        await expect(grepSearch(context, { pattern: '(' })).rejects.toThrow('invalid regex');
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
