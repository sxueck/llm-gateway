import { createSSRApp, h } from 'vue';
import { fileURLToPath } from 'node:url';
import { renderToString } from 'vue/server-renderer';
import { createI18n } from 'vue-i18n';
import PrimeVue from 'primevue/config';
import ToastService from 'primevue/toastservice';
import { describe, expect, it, vi } from 'vitest';
import { resolveConfig } from 'vite';
import TierModelCard from '../components/TierModelCard.vue';
import SessionPolicyForm from '../components/SessionPolicyForm.vue';
import RoutingLogTable from '../components/RoutingLogTable.vue';
import ExpertRoutingStatistics from '../components/ExpertRoutingStatistics.vue';
import zhCN from '../i18n/locales/zh-CN';
import enUS from '../i18n/locales/en-US';

vi.mock('@/utils/request', () => ({ default: { get: vi.fn() } }));

// TierModelCard 已迁到 PrimeVue：SSR 需要装插件（unstyled 省掉主题样式注入），不再依赖 NConfigProvider。
async function renderCard(locale = 'zh-CN', first = true, last = false) {
  const app = createSSRApp({
    render: () => h(TierModelCard, {
      expert: { id: 'candidate-1', band: 'low', type: 'real', provider_id: 'provider', model: 'model' },
      label: 'A long model name',
      priority: 1,
      first,
      last,
    }),
  });
  app.use(PrimeVue, { unstyled: true });
  app.use(createI18n({ legacy: false, locale, messages: { 'zh-CN': zhCN, 'en-US': enUS } }));
  return renderToString(app);
}

describe('tiered routing UI', () => {
  it('shows model identity and priority without duplicating the column band', async () => {
    const html = await renderCard();
    expect(html).toContain('A long model name');
    expect(html).toContain('实际模型');
    expect(html).toContain('provider / model');
    expect(html).toContain('优先级 1');
    expect(html).not.toContain('低档');
    expect(html).toContain('aria-label="上移"');
    expect(html).toContain('title="移除"');
  });

  it('keeps reorder boundaries disabled and localizes English actions', async () => {
    const html = await renderCard('en-US', true, true);
    expect(html).toContain('Priority 1');
    expect(html).toContain('aria-label="Move up"');
    expect(html).toContain('aria-label="Move down"');
    // PrimeVue 的 Button 在 SSR 里按 as="BUTTON" 原样输出大写标签名，匹配不区分大小写
    expect(html.match(/<button[^>]* disabled(?: |>|=)/gi)).toHaveLength(2);
  });

  it('keeps the selected session mode description alongside its controls', async () => {
    const app = createSSRApp({
      render: () => h(SessionPolicyForm, {
        policy: { mode: 'sticky', idle_ttl_seconds: 86400, absolute_ttl_seconds: 604800 },
      }),
    });
    app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } }));
    app.use(PrimeVue, { unstyled: true });
    const html = await renderToString(app);
    expect(html).toContain('判决方式');
    expect(html).toContain('首个请求选定档位后绑定会话');
    expect(html).toContain('value="24"');
    expect(html).toContain('value="7"');
  });

  it.each([RoutingLogTable, ExpertRoutingStatistics])('renders one localized empty log state without pagination', async (component) => {
    const app = createSSRApp({
      render: () => h(component, { configId: 'preview' }),
    });
    app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } }));
    // ExpertRoutingStatistics 已迁到 PrimeVue：SSR 需要装插件，ToastService 供 useNotify() 注入。
    app.use(PrimeVue, { unstyled: true });
    app.use(ToastService);
    const html = await renderToString(app);
    expect(html.match(/暂无路由日志/g)).toHaveLength(1);
    expect(html).not.toContain('expertRouting.band');
    expect(html).not.toContain('No Data');
    expect(html).not.toMatch(/class="[^"]*\bp-paginator\b/);
  });

  it('resolves production assets from the root even on nested detail URLs', async () => {
    const config = await resolveConfig({ configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)) }, 'build');
    expect(config.base).toBe('/');
    const url = new URL(`${config.base}assets/index.js`, 'https://example.com/expert-routing/config-id');
    expect(url.pathname).toBe('/assets/index.js');
  });
});
