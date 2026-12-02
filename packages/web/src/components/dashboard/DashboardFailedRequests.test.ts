import { renderToString } from '@vue/server-renderer'
import { createRenderer, createSSRApp, h, nextTick, ref, ssrContextKey, type ComponentPublicInstance } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import PrimeVue from 'primevue/config'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiRequest, ApiRequestListResponse } from '@/api/api-request'
import DashboardFailedRequests from './DashboardFailedRequests.vue'

const { getAll } = vi.hoisted(() => ({ getAll: vi.fn() }))
vi.mock('@/api/api-request', () => ({ apiRequestApi: { getAll } }))
vi.mock('@/utils/common', () => ({ formatTimestamp: (value: number) => String(value) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('primevue/skeleton', () => ({ default: { render: () => h('span') } }))

const range = { startTime: 1_700_000_000_000, endTime: 1_700_086_400_000 }
const emptyPage = { data: [], total: 0, page: 1, pageSize: 5, totalPages: 0 }
const baseQuery = { page: 1, pageSize: 5, status: 'error' }

function pageOf(id: string): ApiRequestListResponse {
  const request = { id } as ApiRequest
  return { ...emptyPage, data: [request], total: 1, totalPages: 1 }
}

async function settle() {
  await Promise.resolve()
  await nextTick()
}

function mount() {
  type State = { load: () => Promise<void>; loading: boolean; error: boolean; requests: ApiRequest[] }
  const renderer = createRenderer<object, object>({
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText() {}, setElementText() {}, patchProp() {}, insert() {}, remove() {},
    parentNode: () => null, nextSibling: () => null
  })
  const currentRange = ref(range)
  const panel = ref<ComponentPublicInstance>()
  const previousRender = DashboardFailedRequests.render
  DashboardFailedRequests.render = () => null
  const app = renderer.createApp({ render: () => h(DashboardFailedRequests, { ...currentRange.value, ref: panel }) })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({})
  const state = (panel.value!.$ as unknown as { setupState: State }).setupState
  return {
    state,
    setRange: (next: typeof range) => { currentRange.value = next },
    unmount: () => { app.unmount(); DashboardFailedRequests.render = previousRender }
  }
}

async function renderPanel(props: Record<string, unknown> = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/tools/api-requests', name: 'ApiRequests', component: { render: () => null } },
    { path: '/me/api-requests', name: 'MyApiRequests', component: { render: () => null } }
  ] })
  await router.push('/tools/api-requests')
  const app = createSSRApp({ render: () => h(DashboardFailedRequests, { ...range, ...props }) })
  app.use(router)
  app.use(PrimeVue, { unstyled: true })
  app.mixin({ async serverPrefetch() {} })
  return renderToString(app)
}

beforeEach(() => getAll.mockReset())

describe('DashboardFailedRequests', () => {
  it('renders a loading status and a link to the same error window', async () => {
    getAll.mockImplementationOnce(() => new Promise(() => {}))
    const html = await renderPanel()
    expect(getAll).toHaveBeenCalledWith({ ...baseQuery, ...range })
    expect(html).toContain('role="status"')
    expect(html).toContain('dashboard.recentFailedRequests')
    expect(html).toContain('/tools/api-requests?status=error&amp;startTime=1700000000000&amp;endTime=1700086400000')
    expect(html).not.toContain('<table')
  })

  it('renders failure metadata without request or response bodies', async () => {
    const page = pageOf('failed')
    Object.assign(page.data[0], {
      created_at: range.startTime, model: 'test-model', provider_name: 'test-provider',
      error_message: 'Upstream timed out', request_body: 'request-body-marker', response_body: 'response-body-marker'
    })
    getAll.mockResolvedValueOnce(page)
    const html = await renderPanel()
    expect(html).toContain('<table')
    expect(html).toContain('test-model')
    expect(html).toContain('test-provider')
    expect(html).toContain('Upstream timed out')
    expect(html).not.toContain('body-marker')
  })

  it('ignores an older response after switching windows', async () => {
    let finishOld!: (page: ApiRequestListResponse) => void
    getAll.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve }))
    getAll.mockResolvedValueOnce(pageOf('new'))
    const view = mount()
    try {
      expect(view.state.loading).toBe(true)
      const next = { startTime: range.startTime - 3_600_000, endTime: range.endTime }
      view.setRange(next)
      await settle()
      expect(getAll).toHaveBeenLastCalledWith({ ...baseQuery, ...next })
      finishOld(pageOf('stale'))
      await settle()
      expect(view.state.requests.map(request => request.id)).toEqual(['new'])
      expect(view.state.loading).toBe(false)
    } finally {
      view.unmount()
    }
  })

  it('can retry an independent failure and resolve to the empty state', async () => {
    getAll.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(emptyPage)
    const view = mount()
    try {
      await settle()
      expect(view.state.error).toBe(true)
      await view.state.load()
      expect(getAll).toHaveBeenCalledTimes(2)
      expect(view.state.error).toBe(false)
      expect(view.state.loading).toBe(false)
      expect(view.state.requests).toEqual([])
    } finally {
      view.unmount()
    }
  })

  it('supports custom fetcher, custom route, and hiding provider and error columns', async () => {
    const customFetcher = vi.fn().mockResolvedValueOnce({
      data: [{
        id: 'my-fail-1',
        created_at: range.startTime,
        model: 'personal-model',
        virtual_key_id: 'vk-1',
        virtual_key_name: 'Personal Key',
        provider_name: 'hidden-provider',
        response_time: 320,
        error_message: 'hidden-error'
      }],
      total: 1
    })
    const html = await renderPanel({
      fetcher: customFetcher,
      viewAllRoute: { path: '/me/api-requests', query: { status: 'error' } },
      showProvider: false,
      showErrorMessage: false
    })
    expect(customFetcher).toHaveBeenCalledWith({ ...baseQuery, ...range })
    expect(getAll).not.toHaveBeenCalled()
    expect(html).toContain('/me/api-requests?status=error')
    expect(html).toContain('personal-model')
    expect(html).toContain('Personal Key')
    expect(html).not.toContain('apiRequests.colProvider')
    expect(html).not.toContain('apiRequests.errorMessage')
    expect(html).not.toContain('hidden-provider')
    expect(html).not.toContain('hidden-error')
  })
})
