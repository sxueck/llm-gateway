import { createRenderer, nextTick, ssrContextKey, type Component } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiRequest, ApiRequestListResponse } from '@/api/api-request'
import ApiRequestsView from '@/views/ApiRequestsView.vue'
import MyApiRequestsView from '@/views/MyApiRequestsView.vue'

const mocks = vi.hoisted(() => ({
  adminList: vi.fn(), adminDetail: vi.fn(), adminSession: vi.fn(),
  meList: vi.fn(), meDetail: vi.fn(), meKeys: vi.fn(),
  query: {} as Record<string, string>, replace: vi.fn()
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.query, path: '/records' }),
  useRouter: () => ({ replace: mocks.replace })
}))
vi.mock('@/composables/useNotify', () => ({ useNotify: () => ({ error: vi.fn(), success: vi.fn() }) }))
vi.mock('@/utils/common', () => ({ formatJson: String, formatTimestamp: String }))
vi.mock('@/api/api-request', () => ({ apiRequestApi: {
  getAll: mocks.adminList, getById: mocks.adminDetail, getSession: mocks.adminSession
} }))
vi.mock('@/api/me', () => ({ meApi: {
  getApiRequests: mocks.meList, getApiRequestById: mocks.meDetail, getVirtualKeys: mocks.meKeys
} }))
vi.mock('@/api/virtual-key', () => ({ virtualKeyApi: { getAll: async () => ({ virtualKeys: [] }) } }))
vi.mock('@/api/provider', () => ({ providerApi: { getAll: async () => ({ providers: [] }) } }))
vi.mock('@/api/model', () => ({ modelApi: { getAll: async () => ({ models: [] }) } }))

const row = (id: string) => ({ id } as ApiRequest)
const page = (data: ApiRequest[] = []): ApiRequestListResponse => ({ data, total: data.length, page: 1, pageSize: 20, totalPages: 1 })

const renderer = createRenderer<object, object>({
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null
})

function mount(component: Component) {
  const app = renderer.createApp({ ...component, render: () => null })
  app.provide(ssrContextKey, { modules: new Set() })
  const instance = app.mount({})
  const { setupState: state } = instance.$ as unknown as { setupState: {
    requests: ApiRequest[]
    selectedRequest: ApiRequest | null
    openRequestById: (id: string) => Promise<void>
    onPage: (event: { page: number; rows: number }) => void
  } }
  return { state, unmount: app.unmount }
}

async function flush() {
  await Promise.resolve()
  await nextTick()
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.query = {}
  mocks.adminList.mockResolvedValue(page())
  mocks.meList.mockResolvedValue(page())
  mocks.meKeys.mockResolvedValue({ virtualKeys: [] })
  mocks.adminSession.mockResolvedValue({ sessionId: null, requests: [], anchorIndex: -1 })
})

describe('request history route boundaries', () => {
  it('loads a personal deep link and opens details exclusively through the me API', async () => {
    mocks.query = { virtualKeyId: 'bound-key', providerId: 'admin-only', ip: '192.0.2.80', status: 'error' }
    mocks.meDetail.mockResolvedValue(row('personal-entry'))
    const view = mount(MyApiRequestsView)
    try {
      await flush()
      expect(mocks.meList).toHaveBeenCalledWith({ page: 1, pageSize: 20, virtualKeyId: 'bound-key', status: 'error', startTime: expect.any(Number), endTime: expect.any(Number) })
      await view.state.openRequestById('personal-entry')
      expect(view.state.selectedRequest?.id).toBe('personal-entry')
      expect(mocks.meDetail).toHaveBeenCalledWith('personal-entry')
      expect(mocks.adminList).not.toHaveBeenCalled()
      expect(mocks.adminDetail).not.toHaveBeenCalled()
      expect(mocks.adminSession).not.toHaveBeenCalled()
    } finally {
      view.unmount()
    }
  })

  it('preserves the admin drill-down parameters and ignores a stale page response', async () => {
    mocks.query = { providerId: 'provider-1', status: 'error', startTime: '1700000000000', endTime: '1700086400000' }
    let resolveOld!: (response: ApiRequestListResponse) => void
    mocks.adminList.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    mocks.adminList.mockResolvedValueOnce(page([row('newer-page')]))
    mocks.adminDetail.mockResolvedValue(row('newer-page'))
    const view = mount(ApiRequestsView)
    try {
      expect(mocks.adminList).toHaveBeenCalledWith({ page: 1, pageSize: 20, providerId: 'provider-1', status: 'error', startTime: 1700000000000, endTime: 1700086400000 })
      view.state.onPage({ page: 1, rows: 20 })
      await flush()
      resolveOld(page([row('old-page')]))
      await flush()
      expect(view.state.requests.map(({ id }) => id)).toEqual(['newer-page'])
      view.state.onPage({ page: 1, rows: 50 })
      expect(mocks.adminList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, pageSize: 50 }))
      await view.state.openRequestById('newer-page')
      expect(mocks.adminDetail).toHaveBeenCalledWith('newer-page')
      expect(mocks.adminSession).toHaveBeenCalledWith('newer-page')
      expect(mocks.meDetail).not.toHaveBeenCalled()
    } finally {
      view.unmount()
    }
  })
})
