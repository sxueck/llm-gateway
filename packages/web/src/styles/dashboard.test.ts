import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./dashboard.css', import.meta.url), 'utf8');
const strip = readFileSync(new URL('../components/ui/StatsStrip.vue', import.meta.url), 'utf8');

describe('dashboard visual hierarchy', () => {
  it('uses a bordered KPI strip with shared surface and number tokens', () => {
    expect(strip).toMatch(/\.stats-strip\s*\{[^}]*border:\s*1px solid var\(--color-edge\)/);
    expect(strip).toMatch(/:slotted\(\*\)\s*\{[^}]*background:\s*var\(--color-surface\)/);
    expect(css).toMatch(/\.dashboard-kpi__value,[^{}]*\{[^}]*font-family:\s*var\(--font-mono\)/);
  });

  it('truncates system metric details before they can add another line', () => {
    const detail = css.match(/\.dashboard-metric__detail\s*\{([^}]+)\}/)?.[1];
    expect(detail).toContain('overflow: hidden');
    expect(detail).toContain('text-overflow: ellipsis');
    expect(detail).toContain('white-space: nowrap');
  });

  it('stacks the chart and routing panels on narrow screens', () => {
    expect(css).toMatch(/\.dashboard-board\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1\.9fr\) minmax\(0, 1fr\)/);
    expect(css).toMatch(/@media \(max-width: 980px\)\s*\{\s*\.dashboard-board\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  });
});
