import { renderToString } from '@vue/server-renderer';
import PrimeVue from 'primevue/config';
import { describe, expect, it } from 'vitest';
import { createSSRApp, h } from 'vue';
import { createI18n } from 'vue-i18n';
import RoutingConfigEditor from './RoutingConfigEditor.vue';
import zhCN from '@/i18n/locales/zh-CN';
import { createDefaultVirtualModelForm } from '@/types/virtual-model';

describe('智能路由编辑器', () => {
  it('为添加目标按钮同时渲染可见文案和图标', async () => {
    const app = createSSRApp({
      render: () => h(RoutingConfigEditor, {
        configType: 'loadbalance',
        formValue: createDefaultVirtualModelForm(),
        providerOptions: [],
        getModelOptionsByProvider: () => [],
        statusCodeOptions: [],
        saving: false,
      }),
    });
    app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } }));
    app.use(PrimeVue, { unstyled: true });

    const html = await renderToString(app);
    const button = html.match(/<button\b[^>]*aria-label="添加目标"[^>]*>.*?<\/button>/i)?.[0];
    expect(button).toContain('<svg');
    expect(button).toContain('>添加目标</span>');
    expect(button).not.toContain('icon-only');
  });
});
