import { describe, expect, it } from 'vitest';
import { contrastRatio, cssColorVars, primaryButtonColor, statusPalette } from './color-tokens';

describe('冷调墨绿主题的前景对比度', () => {
  const backgrounds = [
    '--color-canvas',
    '--color-brand-50',
    '--color-brand-100',
    '--color-row-hover',
    '--color-surface'
  ];

  it('区分画布、表面、描边与三档文字', () => {
    expect(cssColorVars).toMatchObject({
      '--color-canvas': '#f8fafc', '--color-surface': '#ffffff', '--color-bg-subtle': '#f1f5f9',
      '--color-border-default': '#e2e8f0', '--color-border-strong': '#cbd5e1',
      '--color-text-primary': '#0f172a', '--color-text-secondary': '#475569', '--color-text-muted': '#94a3b8'
    });
  });

  it('四类状态文字在各自浅底上均达到 4.5:1', () => {
    for (const tone of Object.values(statusPalette)) {
      expect(contrastRatio(tone.color, tone.background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(backgrounds)('%s 上的正文、次要文字与链接达到 4.5:1，焦点环达到 3:1', (background) => {
    for (const foreground of ['--color-ink', '--color-muted', '--color-link']) {
      expect(contrastRatio(cssColorVars[foreground], cssColorVars[background]), foreground)
        .toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(cssColorVars['--color-focus'], cssColorVars[background])).toBeGreaterThanOrEqual(3);
  });

  it('实心主按钮的常态、悬停和按下状态均与白字保持 4.5:1', () => {
    for (const state of ['base', 'hover', 'pressed'] as const) {
      expect(contrastRatio(primaryButtonColor[state], cssColorVars['--color-neutral-0']), state)
        .toBeGreaterThanOrEqual(4.5);
    }
  });
});
