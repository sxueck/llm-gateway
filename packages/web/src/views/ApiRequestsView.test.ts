import { createRenderer, ssrContextKey } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ApiRequestsView from './ApiRequestsView.vue'

const { list, query } = vi.hoisted(() => ({ list: vi.fn(), query: {} as Record<string, string> }))
vi.mock('@/api/api-request', () => ({ apiRequestApi: { getAll: list } }))
vi.mock('@/api/virtual-key', () => ({ virtualKeyApi: { getAll: async () => ({ virtualKeys: [] }) } }))
vi.mock('@/api/provider', () => ({ providerApi: { getAll: async () => ({ providers: [] }) } }))
vi.mock('@/api/model', () => ({ modelApi: { getAll: async () => ({ models: [] }) } }))
vi.mock('@/composables/useNotify', () => ({ useNotify: () => ({ error: vi.fn() }) }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query }), useRouter: () => ({}) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const renderer = createRenderer<object, object>({
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null,
})

function mount() {
  const app = renderer.createApp({ ...ApiRequestsView, render: () => null })
  app.provide(ssrContextKey, { modules: new Set() })
  const { $ } = app.mount({})
  const { setupState: state } = $ as unknown as { setupState: {
    windowKey: '15m' | 'custom'
    applyWindow: (key: '15m') => void
    onPage: (event: { page: number; rows: number }) => void
    refreshRequests: () => void
  } }
  return { state, unmount: () => app.unmount() }
}

const time = Date.UTC(2026, 9, 21, 10)
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(time)
  list.mockReset().mockResolvedValue({ data: [], total: 100 })
})
afterEach(() => {
  vi.useRealTimers()
  for (const key of Object.keys(query)) delete query[key]
})

it('slides a relative request window on refresh, not on pagination', () => {
  const { state, unmount } = mount()
  try {
    state.windowKey = '15m'
    state.applyWindow('15m')
    vi.setSystemTime(time + 5 * 60_000)
    state.onPage({ page: 1, rows: 20 })
    expect(list).toHaveBeenLastCalledWith({ page: 2, pageSize: 20, startTime: time - 15 * 60_000, endTime: time })
    state.refreshRequests()
    expect(list).toHaveBeenLastCalledWith({ page: 1, pageSize: 20, startTime: time - 10 * 60_000, endTime: time + 5 * 60_000 })
  } finally { unmount() }
})

it('retains an absolute drill-down window, filter and page on refresh', () => {
  Object.assign(query, { startTime: String(time - 3600_000), endTime: String(time), status: 'error' })
  const { state, unmount } = mount()
  try {
    vi.setSystemTime(time + 5 * 60_000)
    state.onPage({ page: 1, rows: 20 })
    state.refreshRequests()
    expect(list).toHaveBeenLastCalledWith({ page: 2, pageSize: 20, startTime: time - 3600_000, endTime: time, status: 'error' })
  } finally { unmount() }
})
