import { renderToString } from '@vue/server-renderer'
import { createSSRApp, h } from 'vue'
import { createI18n } from 'vue-i18n'
import PrimeVue from 'primevue/config'
import { describe, expect, it } from 'vitest'
import type { MyQuotaBalance } from '@/api/me'
import zhCN from '@/i18n/locales/zh-CN'
import UserQuotaBalancesPanel from './UserQuotaBalancesPanel.vue'

async function render(
  balances: MyQuotaBalance[],
  { loading = false, error = false, sharedKeyIds }: { loading?: boolean; error?: boolean; sharedKeyIds?: ReadonlySet<string> } = {},
) {
  const app = createSSRApp({ render: () => h(UserQuotaBalancesPanel, { balances, loading, error, sharedKeyIds }) })
  app.use(PrimeVue, { unstyled: true })
  app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } }))
  return renderToString(app)
}

const rows: MyQuotaBalance[] = [
  {
    virtualKeyId: 'personal', virtualKeyName: '个人测试密钥', enabled: true, model: 'demo-model',
    daily: { limitTokens: 20000, remainingTokens: 12345 }, weekly: { limitTokens: 50000, remainingTokens: 0 },
  },
  {
    virtualKeyId: 'shared', virtualKeyName: '共享测试密钥', enabled: true, model: 'demo-model',
    daily: { limitTokens: 10000, remainingTokens: null }, weekly: null,
  },
  {
    virtualKeyId: 'unlimited', virtualKeyName: '不限量测试密钥', enabled: false, model: null,
    daily: null, weekly: null,
  },
]

describe('personal quota balance panel', () => {
  it('distinguishes precise, exhausted, hidden and unlimited balances', async () => {
    const html = await render(rows, { sharedKeyIds: new Set(['shared']) })
    expect(html).toContain('单位：Token')
    expect(html).toContain('共享')
    expect(html).toContain('今日剩余')
    expect(html).toContain('本周剩余')
    expect(html).toContain('12,345')
    expect(html).toContain('上限 20,000')
    expect(html).toMatch(/balance-amount--exhausted[^>]*>0<\/strong>/)
    expect(html).toMatch(/balance-percent--exhausted[^>]*>0%/)
    expect(html).toContain('不显示余额')
    expect(html.match(/>无限量</g)).toHaveLength(3)
    expect(html).toContain('所有可用模型')
    expect(html).toContain('已禁用')
  })

  it('reports fetch failures and empty bindings without displaying an unlimited balance', async () => {
    const failed = await render(rows, { error: true })
    expect(failed).toContain('剩余额度加载失败')
    expect(failed).toContain('重试')
    expect(failed).not.toContain('无限量')
    expect(failed).not.toContain('个人测试密钥')
    const empty = await render([])
    expect(empty).toContain('还没有绑定任何密钥')
    expect(empty).not.toContain('无限量')
  })

  it('guards against zero limitTokens without rendering NaN%', async () => {
    const html = await render([{
      virtualKeyId: 'zero-limit',
      virtualKeyName: '零限额密钥',
      enabled: true,
      model: 'demo-model',
      daily: { limitTokens: 0, remainingTokens: 0 },
      weekly: null,
    }])
    expect(html).not.toContain('NaN')
    expect(html).toContain('上限 0')
  })
})
