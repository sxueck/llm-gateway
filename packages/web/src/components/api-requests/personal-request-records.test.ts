import { renderToString } from '@vue/server-renderer'
import { createSSRApp, defineComponent, h, type VNode } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import PrimeVue from 'primevue/config'
import { describe, expect, it, vi } from 'vitest'
import type { MyApiRequestDetail } from '@/api/me'
import RequestTable from './RequestTable.vue'
import RequestDetailDrawer from './RequestDetailDrawer.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/utils/common', () => ({ formatJson: String, formatTimestamp: String }))
vi.mock('primevue/drawer', () => ({
  default: defineComponent({
    props: { visible: Boolean },
    setup(props, { slots }) {
      return () => props.visible ? h('aside', slots.default?.()) : null
    }
  })
}))

const personalRecord: MyApiRequestDetail = {
  id: 'personal-request', virtual_key_id: 'owned-key', virtual_key_name: 'My key',
  model: 'model-a', created_at: 1700000000000, status: 'error', failureCategory: 'timeout',
  prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, response_time: 123
}
const recordWithDiagnostics = {
  ...personalRecord, provider_name: 'private-provider', provider_id: 'private-provider-id',
  ip: 'private-ip', user_agent: 'private-ua', session_id: 'private-session',
  request_body: '{"prompt":"private-prompt"}', response_body: '{"usage":{"prompt_tokens":9876}}',
  request_params_json: { stream_resumed: true }, error_message: 'private-error', cache_hit: 1,
  cached_tokens: 100, compression_saved_tokens: 301, tffb_ms: 456
}

async function render(view: () => VNode) {
  const app = createSSRApp({ render: view })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/me/virtual-keys', component: { render: () => null } }],
  })
  app.use(router).use(PrimeVue, { unstyled: true })
  return renderToString(app)
}

describe('personal mode of shared request records', () => {
  it('keeps the request-time detail link and renders only the personal columns', async () => {
    const html = await render(() => h(RequestTable, {
      requests: [recordWithDiagnostics], loading: false, page: 1, pageSize: 20, total: 1,
      personal: true, admin: true,
    }))
    expect(html).toMatch(/<button[^>]*aria-label="apiRequests\.requestDetail 1700000000000"/)
    expect(html).toContain('model-a')
    expect(html).toContain('My key')
    for (const hidden of ['apiRequests.colProvider', 'apiRequests.tffb', 'apiRequests.colCacheRate', 'apiRequests.saved', 'private-provider', '9,876']) {
      expect(html).not.toContain(hidden)
    }
  })

  it('preserves the failure category and key link without rendering diagnostic data or slots', async () => {
    const html = await render(() => h(RequestDetailDrawer, {
      request: recordWithDiagnostics, visible: true, personal: true, admin: true,
    }, { session: () => h('div', 'private-session-slot') }))
    for (const visible of ['personal-request', 'myRequests.failureCategories.timeout', 'myRequests.totalTokens', '/me/virtual-keys?q=My+key']) {
      expect(html).toContain(visible)
    }
    for (const hidden of ['private-', 'apiRequests.requestPreview', 'apiRequests.requestBody', 'apiRequests.responseBody', 'apiRequests.cachedTokens', '9,876']) {
      expect(html).not.toContain(hidden)
    }
  })
})
