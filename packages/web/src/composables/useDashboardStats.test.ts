import { effectScope } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { ApiStats, DashboardStatsDetails } from '@/api/config'
import { useDashboardStats } from '@/composables/useDashboardStats'

const api = vi.hoisted(() => ({ getStatsSummary: vi.fn(), getDashboardStats: vi.fn() }))
vi.mock('@/api/config', () => ({ configApi: api }))

const overview: ApiStats = {
  totalRequests: 8, successfulRequests: 7, failedRequests: 1, avgResponseTime: 35,
  totalTokens: 110, promptTokens: 100, completionTokens: 10, cachedTokens: 20,
  cacheHits: 2, promptCacheHits: 2, cacheSavedTokens: 0,
}
const detail: DashboardStatsDetails = { period: '24h', trend: [], modelStats: [], piiProtectionCount: 2, costStats: null }
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

let scope: ReturnType<typeof effectScope>
function setup() {
  scope = effectScope()
  return scope.run(() => useDashboardStats(() => 'Unavailable'))!
}

afterEach(() => {
  scope?.stop()
  vi.resetAllMocks()
})

it('publishes the overview while details are pending and keeps it after a details error', async () => {
  const details = deferred<DashboardStatsDetails>()
  api.getStatsSummary.mockResolvedValue({ stats: overview })
  api.getDashboardStats.mockReturnValue(details.promise)
  const state = setup()
  const loading = state.load('24h', 'requests')

  await vi.waitFor(() => expect(state.summary.data.value).toEqual(overview))
  expect(state.summary.loading.value).toBe(false)
  expect(state.details.loading.value).toBe(true)
  details.reject(new Error('Details failed'))
  await loading
  expect(state.details.loading.value).toBe(false)
  expect(state.details.error.value).toBe('Details failed')
  expect(state.summary.data.value).toEqual(overview)
  expect(state.summary.error.value).toBeNull()
})

it('switches chart metrics without reloading overview or rendering a stale response', async () => {
  const previous = deferred<DashboardStatsDetails>()
  const current = { ...detail, piiProtectionCount: 3 }
  api.getStatsSummary.mockResolvedValue({ stats: overview })
  api.getDashboardStats.mockReturnValueOnce(previous.promise).mockResolvedValueOnce(current)
  const state = setup()
  const oldLoad = state.load('24h', 'requests')
  await state.loadDetails('24h', 'tokens', true)
  expect(api.getDashboardStats).toHaveBeenLastCalledWith('24h', 'tokens', expect.any(AbortSignal))
  expect(api.getDashboardStats.mock.calls[0][2].aborted).toBe(true)
  previous.resolve(detail)
  await oldLoad

  expect(api.getStatsSummary).toHaveBeenCalledTimes(1)
  expect(state.details.data.value).toEqual(current)
  expect(state.summary.data.value).toEqual(overview)
})

it('cancels pending overview and details when the dashboard is unmounted', async () => {
  const summary = deferred<{ stats: ApiStats }>()
  const details = deferred<DashboardStatsDetails>()
  api.getStatsSummary.mockReturnValue(summary.promise)
  api.getDashboardStats.mockReturnValue(details.promise)
  const state = setup()
  const loading = state.load('7d', 'requests')
  scope.stop()
  expect(api.getStatsSummary.mock.calls[0][1].aborted).toBe(true)
  expect(api.getDashboardStats.mock.calls[0][2].aborted).toBe(true)
  summary.resolve({ stats: overview })
  details.resolve(detail)
  await loading
  expect(state.summary.data.value).toBeNull()
  expect(state.details.data.value).toBeNull()
})
