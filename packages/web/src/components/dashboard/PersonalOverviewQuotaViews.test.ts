import { renderToString } from '@vue/server-renderer'
import { createSSRApp, h } from 'vue'
import { createI18n } from 'vue-i18n'
import PrimeVue from 'primevue/config'
import { expect, it } from 'vitest'
import type { MyQuotaBalance } from '@/api/me'
import enUS from '@/i18n/locales/en-US'
import UserQuotaBalancesPanel from './UserQuotaBalancesPanel.vue'

it('prioritizes limited keys and models while showing progress only for visible balances', async () => {
  const unrestricted = { daily: null, weekly: null, enabled: true }
  const balances: MyQuotaBalance[] = [
    { ...unrestricted, virtualKeyId: 'unlimited', virtualKeyName: 'Unlimited key', model: 'model-unlimited' },
    { ...unrestricted, virtualKeyId: 'limited', virtualKeyName: 'Limited key', model: 'model-free' },
    { ...unrestricted, virtualKeyId: 'limited', virtualKeyName: 'Limited key', model: 'model-metered', daily: { limitTokens: 200, remainingTokens: 50 }, weekly: { limitTokens: 400, remainingTokens: null } },
  ]
  const app = createSSRApp({ render: () => h(UserQuotaBalancesPanel, { balances, loading: false, error: false }) })
  app.use(PrimeVue, { unstyled: true })
  app.use(createI18n({ legacy: false, locale: 'en-US', messages: { 'en-US': enUS } }))
  const html = await renderToString(app)
  expect(html.indexOf('Limited key')).toBeLessThan(html.indexOf('Unlimited key'))
  expect(html.indexOf('model-metered')).toBeLessThan(html.indexOf('model-free'))
  expect(html).toMatch(/<button[^>]*aria-selected="true"[^>]*>[\s\S]*?Limited key/i)
  expect(html.match(/role="progressbar"/g)).toHaveLength(1)
  expect(html).toContain('aria-valuenow="25"')
  expect(html).toContain('aria-valuetext="50 / 200 Token"')
})
