import { renderToString } from '@vue/server-renderer'
import { createSSRApp, h } from 'vue'
import PrimeVue from 'primevue/config'
import { describe, expect, it, vi } from 'vitest'
import AlertRulesView from './AlertRulesView.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, te: () => true }) }))
vi.mock('@/composables/useNotify', () => ({ useNotify: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/api/alerts', () => ({
  alertsApi: {
    getRules: vi.fn().mockResolvedValue({
      promptCache: {
        enabled: true,
        thresholdPercent: 60,
        agentMinRequests: 20,
        agentMinInputTokens: 500_000,
        agentMinAvgInputTokens: 2_000,
        fallbackMinRequests: 30,
        fallbackMinInputTokens: 1_000_000,
        fallbackMinAvgInputTokens: 2_000
      },
      rules: []
    }),
    updatePromptCacheRule: vi.fn()
  }
}))

describe('AlertRulesView', () => {
  it('renders the Prompt cache rule form with default 60% threshold and rules catalog panel', async () => {
    const app = createSSRApp({ render: () => h(AlertRulesView) })
    app.use(PrimeVue, { unstyled: true })
    const html = await renderToString(app)

    expect(html).toContain('alertRules.title')
    expect(html).toContain('alertRules.promptCache.title')
    expect(html).toContain('alertRules.catalog.title')
    expect(html).toContain('rule-threshold-percent')
    expect(html).toContain('60%')
  })
})
