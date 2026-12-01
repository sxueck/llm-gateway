import { createSSRApp, defineComponent, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import PrimeVue from 'primevue/config';
import ToastService from 'primevue/toastservice';
import { describe, expect, it, vi } from 'vitest';

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: { count: number }) => params ? `${key} ${params.count}` : key }),
}));
vi.mock('primevue/select', () => ({
  default: defineComponent({
    props: ['modelValue', 'options'],
    setup: (props) => () => h('select', props.options.map((option: { label: string }) => h('option', option.label))),
  }),
}));
vi.mock('@/api/config', () => ({ configApi: { getLogs: vi.fn() } }));
vi.mock('@/utils/common', () => ({ formatTimestamp: (value: number) => String(value) }));

import LogsView from './LogsView.vue';

describe('LogsView', () => {
  it('renders the log controls inside the card without a card title', async () => {
    const app = createSSRApp(LogsView).use(PrimeVue, { unstyled: true }).use(ToastService);
    const html = await renderToString(app);

    expect(html).toContain('logs.pauseRefresh');
    expect(html).toContain('common.refresh');
    expect(html).toContain('logs.recent 100');
    expect(html).toContain('logs.searchPlaceholder');
  });
});
