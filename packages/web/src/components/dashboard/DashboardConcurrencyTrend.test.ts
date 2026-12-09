import { createRenderer, h, nextTick, ref, ssrContextKey, type ComponentPublicInstance } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import DashboardConcurrencyTrend from '@/components/dashboard/DashboardConcurrencyTrend.vue'

const getTrend = vi.hoisted(() => vi.fn())
vi.mock('@/api/virtual-key', () => ({ virtualKeyApi: { getConcurrencyTrend: getTrend } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: { value: 'en' }, n: String }) }))

function mountTrend() {
  type State = { disabled: boolean; loadError: boolean; trend: { points: unknown[] } | null }
  const renderer = createRenderer<object, object>({
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText() {}, setElementText() {}, patchProp() {}, insert() {}, remove() {},
    parentNode: () => null, nextSibling: () => null,
  })
  const panel = ref<ComponentPublicInstance>()
  const previousRender = DashboardConcurrencyTrend.render
  DashboardConcurrencyTrend.render = () => null
  const app = renderer.createApp({ render: () => h(DashboardConcurrencyTrend, { ref: panel }) })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({})
  const state = (panel.value!.$ as unknown as { setupState: State }).setupState
  return { state, unmount: () => { app.unmount(); DashboardConcurrencyTrend.render = previousRender } }
}

async function settle() {
  await Promise.resolve()
  await nextTick()
}

function unavailable(code: string) {
  return { isAxiosError: true, response: { status: 503, data: { error: { code } } } }
}

beforeEach(() => {
  getTrend.mockReset()
  vi.useFakeTimers()
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('stops polling when Redis is not configured', async () => {
  getTrend.mockRejectedValue(unavailable('concurrency_trend_disabled'))
  const wrapper = mountTrend()
  try {
    await settle()
    expect(wrapper.state.disabled).toBe(true)
    expect(wrapper.state.loadError).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(getTrend).toHaveBeenCalledTimes(1)
  } finally {
    wrapper.unmount()
  }
})

it('keeps polling through a temporary Redis outage', async () => {
  getTrend.mockRejectedValueOnce(unavailable('concurrency_trend_unavailable')).mockResolvedValue({
    intervalMs: 30_000, startTime: 30_000, endTime: 60_000, points: [],
  })
  const wrapper = mountTrend()
  try {
    await settle()
    expect(wrapper.state.loadError).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(getTrend).toHaveBeenCalledTimes(2)
    expect(wrapper.state.loadError).toBe(false)
    expect(wrapper.state.trend?.points).toEqual([])
  } finally {
    wrapper.unmount()
  }
})
