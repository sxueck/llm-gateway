import { renderToString } from '@vue/server-renderer'
import { createSSRApp, h } from 'vue'
import { createI18n } from 'vue-i18n'
import PrimeVue from 'primevue/config'
import { expect, it } from 'vitest'
import type { MyApiRequest } from '@/api/me'
import enUS from '@/i18n/locales/en-US'
import RequestTable from './RequestTable.vue'

it('renders personal cache rate, response-cache hits and timing from numeric metrics only', async () => {
  const row: MyApiRequest = {
    id: 'request', virtual_key_id: 'key', virtual_key_name: 'Personal test key', model: 'demo-chat',
    created_at: 1700000000000, status: 'success', prompt_tokens: 100, completion_tokens: 20,
    total_tokens: 120, response_time: 90,
    metrics: { cacheHit: false, cachedTokens: 25, tffbMs: 42, compressionSavedTokens: 85 },
  }
  const requests = [
    { ...row, provider_name: 'internal-provider', response_body: 'internal-body' },
    { ...row, id: 'cache-replay', metrics: { ...row.metrics!, cacheHit: true, cachedTokens: 0 } },
  ]
  const app = createSSRApp({ render: () => h(RequestTable, { personal: true, requests, loading: false, page: 1, pageSize: 20, total: 2 }) })
  app.use(PrimeVue, { unstyled: true })
  app.use(createI18n({ legacy: false, locale: 'en-US', messages: { 'en-US': enUS } }))
  const html = await renderToString(app)
  for (const item of ['25.0%', '100%', '42 ms']) expect(html).toContain(item)
  expect(html).toMatch(/Saved[^<]*85/i)
  expect(html).not.toContain('internal-provider')
  expect(html).not.toContain('internal-body')
})
