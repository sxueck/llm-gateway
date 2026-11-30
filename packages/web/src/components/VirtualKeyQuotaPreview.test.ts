import { createSSRApp, defineComponent, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { describe, expect, it, vi } from 'vitest';
import { deriveQuotaHealth, deriveQuotaPreview } from '@/utils/virtual-key-quota';

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => `${key}${params ? JSON.stringify(params) : ''}` }) }));
vi.mock('lucide-vue-next', () => ({ Gauge: 'icon-speedometer' }));
vi.mock('naive-ui', () => {
  const stub = defineComponent({ inheritAttrs: false, setup(_, { attrs, slots }) {
    return () => h('div', attrs, [...(slots.trigger?.() ?? []), ...(slots.default?.() ?? [])]);
  } });
  return { NButton: stub, NIcon: stub, NTooltip: stub };
});
import VirtualKeyQuotaButton from './VirtualKeyQuotaButton.vue';

const quota = (model: string, limitMillions: number | null, usedTokens: number) => ({ model, limitMillions, usedTokens, requestCount: 0 });

describe('quota preview', () => {
  it('groups windows, ranks by worst utilization, and renders only three distinct models', async () => {
    const daily = [quota('low', 1, 100_000), quota('both-long-model-name', 1, 200_000), quota('exhausted', 1, 1_100_000), quota('middle', 1, 500_000), quota('absent', null, 0)];
    const weekly = [quota('both-long-model-name', 1, 900_000), quota('exhausted', null, 0)];
    const preview = deriveQuotaPreview(daily, weekly);
    expect(preview.map(x => x.model)).toEqual(['exhausted', 'both-long-model-name', 'middle', 'low']);
    expect(preview[0].daily?.remainingTokens).toBe(0);
    expect(preview[0].weekly).toBeUndefined();
    expect(preview[1].weekly?.remainingTokens).toBe(100_000);
    const html = await renderToString(createSSRApp({ render: () => h(VirtualKeyQuotaButton, { status: { phase: 'loaded', health: deriveQuotaHealth(daily, weekly) }, preview }) }));
    expect(html).toContain('both-long-model-name');
    expect(html).not.toContain('>low<');
    expect(html).toContain('quotaStatus.more');
    expect(html).toContain('&quot;n&quot;:1');
    expect(html.match(/quotaStatus.remainingWeekly/g)).toHaveLength(1);
    expect(html).toContain('quotaStatus.openDialog');
  });
});
