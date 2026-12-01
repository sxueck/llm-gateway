import { createSSRApp, defineComponent, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('lucide-vue-next', () => ({ Gauge: 'icon-speedometer', LoaderCircle: 'icon-loader' }));
vi.mock('primevue/button', () => ({ default: defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) { return () => h('button', attrs, slots.default?.()); },
}) }));

import VirtualKeyQuotaButton from './VirtualKeyQuotaButton.vue';
import { computeQuotaTooltipPosition } from './quota-tooltip-position';
import type { VirtualKeyQuotaStatus } from '@/composables/useVirtualKeyQuotaStatus';

async function renderButton(status: VirtualKeyQuotaStatus | null) {
  return renderToString(createSSRApp({ render: () => h(VirtualKeyQuotaButton, { status }) }));
}

describe('VirtualKeyQuotaButton', () => {
  it('shows pending rather than an error before the status is fetched', async () => {
    const html = await renderButton(null);
    expect(html).toContain('aria-label="virtualKeys.quotaStatus.loading"');
    expect(html).not.toContain('virtualKeys.quotaStatus.loadError');
    expect(html).toContain('icon-only');
    expect(html).not.toContain('rounded');
    expect(html).toMatch(/<icon-loader[^>]*size="15"/);
  });

  it('distinguishes a failed fetch from an active quota', async () => {
    expect(await renderButton({ phase: 'error', message: 'boom' })).toContain('aria-label="virtualKeys.quotaStatus.loadError"');
    const html = await renderButton({
      phase: 'loaded',
      health: { state: 'active', ratio: 0.5, detail: { model: 'm', period: 'daily', usedTokens: 500_000, limitTokens: 1_000_000 } },
    });
    expect(html).toContain('aria-label="virtualKeys.quotaStatus.usage"');
    expect(html).toContain('color:#f0a020');
    expect(html).toContain('icon-only');
    expect(html).not.toContain('rounded');
    expect(html).toMatch(/<icon-speedometer[^>]*size="15"/);
  });
});

describe('computeQuotaTooltipPosition', () => {
  it('opens downward by default for top-row triggers', () => {
    const pos = computeQuotaTooltipPosition(
      { top: 140, bottom: 168, right: 900 },
      { width: 220, height: 120 },
      { width: 1280, height: 800 }
    );
    expect(pos).toEqual({
      placement: 'bottom',
      top: 174,
      left: 680,
    });
  });

  it('flips upward when near the bottom viewport edge with more space above', () => {
    const pos = computeQuotaTooltipPosition(
      { top: 690, bottom: 718, right: 900 },
      { width: 220, height: 120 },
      { width: 1280, height: 800 }
    );
    expect(pos).toEqual({
      placement: 'top',
      top: 564,
      left: 680,
    });
  });

  it('clamps horizontal position within viewport margins', () => {
    const pos = computeQuotaTooltipPosition(
      { top: 140, bottom: 168, right: 120 },
      { width: 240, height: 90 },
      { width: 1280, height: 800 }
    );
    expect(pos).toEqual({
      placement: 'bottom',
      top: 174,
      left: 8,
    });
  });
});
