import { renderToString } from '@vue/server-renderer'
import { createSSRApp, defineComponent, h } from 'vue'
import PrimeVue from 'primevue/config'
import { describe, expect, it, vi } from 'vitest'
import type { ApiRequest } from '@/api/api-request'
import RequestTable from './RequestTable.vue'
import RequestDetailDrawer from './RequestDetailDrawer.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/utils/common', () => ({
  formatJson: (value: string) => value,
  formatTimestamp: (value: number) => String(value)
}))
vi.mock('primevue/drawer', () => ({
  default: defineComponent({
    props: { visible: Boolean },
    setup(props, { slots }) {
      return () => props.visible ? h('aside', slots.default?.()) : null
    }
  })
}))

const request: ApiRequest = {
  id: 'request-1', model: 'sample-model', status: 'success', response_time: 123, tffb_ms: 31,
  created_at: 1_700_000_000_000, provider_id: 'provider-1', provider_name: 'sample-provider',
  virtual_key_id: 'key-1', virtual_key_name: 'sample-virtual-key', session_id: 'sample-session',
  ip: '192.0.2.80', user_agent: 'sample-ua', request_body: '{"messages":[{"role":"user","content":"request-payload"}]}',
  response_body: '{"content":"response-payload"}', error_message: null, prompt_tokens: 4,
  completion_tokens: 5, total_tokens: 9, cached_tokens: 0, cache_hit: 0,
  compression_original_tokens: 16, compression_saved_tokens: 7, request_type: 'chat',
  request_params_json: { reasoning_effort: 'low', stream_resumed: true, stream_resume_chars: 17 }
}

async function render(component: () => ReturnType<typeof h>) {
  const app = createSSRApp({ render: component })
  app.use(PrimeVue, { unstyled: true })
  return renderToString(app)
}

const tableProps = { requests: [request], loading: false, page: 1, pageSize: 20, total: 1 }

describe('shared request records', () => {
  it('opens details from the request time without showing request IDs or previews in either table', async () => {
    const personal = await render(() => h(RequestTable, tableProps))
    const admin = await render(() => h(RequestTable, { ...tableProps, admin: true }))
    for (const html of [personal, admin]) {
      expect(html).toContain('sample-model')
      expect(html).toContain('sample-virtual-key')
      expect(html).toContain('apiRequests.colCacheRate')
      expect(html).toContain('0%')
      expect(html).toMatch(/<button[^>]*aria-label="apiRequests\.requestDetail 1700000000000"[^>]*>1700000000000<\/button>/)
      expect(html).not.toContain('apiRequests.requestId')
      expect(html).not.toContain('apiRequests.requestPreview')
      expect(html).not.toContain('request-payload')
      expect(html).not.toContain('apiRequests.colSession')
      expect(html).not.toContain('sample-session')
    }
    for (const label of ['apiRequests.colProvider', 'apiRequests.tffb', 'apiRequests.saved']) {
      expect(admin).toContain(label)
      expect(personal).not.toContain(label)
    }
    expect(admin).toContain('sample-provider')
    expect(admin).toContain('sample-model (Low)')
    expect(personal).not.toContain('sample-model (Low)')
    expect(personal).not.toContain('sample-provider')
  })

  it('renders cache rate variants in the request table', async () => {
    const rows: ApiRequest[] = [
      { ...request, id: 'req-prompt-cache', prompt_tokens: 1000, cached_tokens: 750, cache_hit: 0 },
      { ...request, id: 'req-zero-cache', prompt_tokens: 1000, cached_tokens: 0, cache_hit: 0 },
      { ...request, id: 'req-empty', prompt_tokens: 0, cached_tokens: 0, cache_hit: 0 },
      { ...request, id: 'req-response-cache', prompt_tokens: 0, cached_tokens: 0, cache_hit: 1 }
    ]
    const html = await render(() => h(RequestTable, { ...tableProps, requests: rows, total: rows.length }))
    expect(html).toContain('75.0%')
    expect(html).toContain('0%')
    expect(html).toContain('>-<')
    expect(html).toContain('100%')
  })

  it('never renders admin-only detail fields or the session slot in the default personal drawer', async () => {
    const cachedRequest: ApiRequest = { ...request, prompt_tokens: 1000, cached_tokens: 750 }
    const slots = { session: () => h('section', 'session-replay-marker') }
    const personal = await render(() => h(RequestDetailDrawer, { request: cachedRequest, visible: true }, slots))
    const admin = await render(() => h(RequestDetailDrawer, { request: cachedRequest, visible: true, admin: true }, slots))
    for (const html of [personal, admin]) {
      expect(html).toContain('apiRequests.requestId')
      expect(html).toContain(request.id)
      expect(html).toContain('apiRequests.requestPreview')
      expect(html).toContain('apiRequests.requestBody')
      expect(html).toContain('request-payload')
      expect(html).toContain('response-payload')
      expect(html).toContain('sample-virtual-key')
      expect(html).toContain('750 (75.0%)')
    }
    for (const field of ['192.0.2.80', 'sample-ua', 'sample-provider', 'sample-session', 'session-replay-marker', 'apiRequests.filterSessionId', 'apiRequests.tffb', 'apiRequests.streamResume', 'apiRequests.compressionSavedTokens']) {
      expect(admin).toContain(field)
      expect(personal).not.toContain(field)
    }
  })
})
