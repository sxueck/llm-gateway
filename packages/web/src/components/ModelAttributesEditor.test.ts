import { renderToString } from '@vue/server-renderer';
import PrimeVue from 'primevue/config';
import { expect, it } from 'vitest';
import { createSSRApp, h } from 'vue';
import { createI18n } from 'vue-i18n';
import zhCN from '@/i18n/locales/zh-CN';
import enUS from '@/i18n/locales/en-US';
import ModelAttributesEditor from './ModelAttributesEditor.vue';

it.each([
  ['zh-CN', zhCN, '上游 WebSocket'],
  ['en-US', enUS, 'Upstream WebSocket'],
] as const)('renders only the model WebSocket transport switch in %s', async (locale, messages, label) => {
  const app = createSSRApp({
    render: () => h(ModelAttributesEditor, {
      modelValue: { upstream_websocket_enabled: true },
    }),
  });
  app.use(createI18n({ legacy: false, locale, messages: { [locale]: messages } }));
  app.use(PrimeVue, { unstyled: true });

  const html = await renderToString(app);
  expect(html).not.toContain('upstream_websocket_reuse_enabled');
  const input = html.match(/<input\b[^>]*id="([^"]+-upstream_websocket_enabled)"[^>]*>/);
  expect(input?.[0]).toContain('checked');
  expect(html).toMatch(new RegExp(`<label\\b[^>]*for="${input?.[1]}"[^>]*>\\s*${label}`));
});

it('renders the limits and costs before advanced options, with units linked to their inputs', async () => {
  const app = createSSRApp({
    render: () => h(ModelAttributesEditor, {
      modelValue: {
        max_completion_tokens: 4096,
        context_window: 32768,
        input_cost_per_token: 0.00000125,
        output_cost_per_token: 0.000003,
        input_cost_per_token_cache_hit: 0.0000005,
      },
    }),
  });
  app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } }));
  app.use(PrimeVue, { unstyled: true });

  const html = (await renderToString(app)).replace(/<!--.*?-->/g, '');
  const advanced = html.indexOf('高级属性');
  expect(advanced).toBeGreaterThan(-1);
  const fields = html.slice(0, advanced);
  for (const [key, label, value, unit] of [
    ['max_completion_tokens', '实际输出上限', '4096', 'tokens'],
    ['context_window', '上下文窗口', '32768', 'tokens'],
    ['input_cost_per_token', '输入成本', '1.25', '$/Mtoken'],
    ['output_cost_per_token', '输出成本', '3', '$/Mtoken'],
    ['input_cost_per_token_cache_hit', '缓存命中成本', '0.5', '$/Mtoken'],
  ]) {
    const input = fields.match(new RegExp(`<input\\b[^>]*id="([^"]+-${key})"[^>]*>`));
    expect(input, label).not.toBeNull();
    const id = input![1];
    expect(fields).toMatch(new RegExp(`<label\\b[^>]*for="${id}"[^>]*>\\s*${label}`));
    expect(input![0]).toContain(`aria-describedby="${id}-unit"`);
    expect(input![0]).toContain(`value="${value}"`);
    expect(fields).toMatch(new RegExp(`id="${id}-unit"[^>]*>\\s*${unit.replace('$', '\\$')}\\s*<`));
  }
});
