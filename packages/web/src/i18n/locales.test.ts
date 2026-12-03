import { createI18n } from 'vue-i18n';
import { describe, expect, it } from 'vitest';
import zhCN from './locales/zh-CN';
import enUS from './locales/en-US';

describe('workerPlugins i18n messages', () => {
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'zh-CN',
    messages: {
      'zh-CN': zhCN,
      'en-US': enUS,
    },
  });

  const keys = [
    'workerPlugins.statusUpdated',
    'workerPlugins.deleted',
    'workerPlugins.published',
    'workerPlugins.deleteConfirm',
  ] as const;

  it.each(['zh-CN', 'en-US'] as const)(
    'interpolates literal @ in %s without linked-format errors',
    (locale) => {
      i18n.global.locale.value = locale;
      for (const key of keys) {
        const rendered = i18n.global.t(key, {
          id: 'com.llm-gateway.code-search',
          version: '1.0.7',
        });
        expect(rendered).toContain('com.llm-gateway.code-search@1.0.7');
      }
    },
  );
});
