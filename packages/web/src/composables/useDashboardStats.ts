import { onScopeDispose, ref, shallowRef } from 'vue'
import { configApi, type ApiStats, type DashboardStatsDetails, type Period } from '@/api/config'

export type DashboardPeriod = Exclude<Period, 'all'>
export type ChartMetric = 'requests' | 'tokens'

function useDashboardRequest<T>(failureMessage: () => string) {
  const data = shallowRef<T | null>(null)
  const loading = ref(true)
  const error = ref<string | null>(null)
  let active: AbortController | undefined

  onScopeDispose(() => active?.abort())

  async function load(fetchData: (signal: AbortSignal) => Promise<T>, reset: boolean) {
    active?.abort()
    const controller = new AbortController()
    active = controller
    if (reset) data.value = null
    loading.value = true
    error.value = null
    try {
      const result = await fetchData(controller.signal)
      if (!controller.signal.aborted) data.value = result
    } catch (cause) {
      if (!controller.signal.aborted) {
        error.value = cause instanceof Error && cause.message ? cause.message : failureMessage()
      }
    } finally {
      if (!controller.signal.aborted) {
        loading.value = false
        active = undefined
      }
    }
  }

  return { data, loading, error, load }
}

export function useDashboardStats(failureMessage: () => string) {
  const summary = useDashboardRequest<ApiStats>(failureMessage)
  const details = useDashboardRequest<DashboardStatsDetails>(failureMessage)

  function loadDetails(period: DashboardPeriod, metric: ChartMetric, reset = false) {
    return details.load((signal) => configApi.getDashboardStats(period, metric, signal), reset)
  }

  function load(period: DashboardPeriod, metric: ChartMetric, reset = false) {
    return Promise.all([
      summary.load(async (signal) => {
        const result = await configApi.getStatsSummary(period, signal)
        if (!result?.stats) throw new Error(failureMessage())
        return result.stats
      }, reset),
      loadDetails(period, metric, reset),
    ])
  }

  return { summary, details, load, loadDetails }
}
