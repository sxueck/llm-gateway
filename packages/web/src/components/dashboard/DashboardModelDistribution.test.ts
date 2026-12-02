import { renderToString } from '@vue/server-renderer'
import { createSSRApp, defineComponent, h } from 'vue'
import PrimeVue from 'primevue/config'
import { describe, expect, it, vi } from 'vitest'
import type { CostStats, ModelStat } from '@/api/config'
import DashboardModelDistribution from './DashboardModelDistribution.vue'
import type { ModelDistributionView } from './model-distribution'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('primevue/skeleton', () => ({ default: { render: () => h('span', { class: 'skeleton-stub' }) } }))
vi.mock('@/components/ui/chart-component', () => ({
  default: defineComponent({
    name: 'VChart',
    props: { option: { type: Object, default: null } },
    render() {
      return h('div', { class: 'vchart-stub' })
    }
  })
}))

const sampleModels: ModelStat[] = [
  { model: 'claude-3-7-sonnet', provider_name: 'anthropic', request_count: 30, total_tokens: 15000, avg_response_time: 1200 },
  { model: 'gpt-4o-mini', provider_name: 'openai', request_count: 10, total_tokens: 5000, avg_response_time: 450 }
]

const sampleCosts: CostStats = {
  totalCost: 0.45,
  modelCosts: [
    { model: 'claude-3-7-sonnet', cost: 0.35, promptTokens: 10000, completionTokens: 5000, cachedTokens: 0 },
    { model: 'gpt-4o-mini', cost: 0.1, promptTokens: 4000, completionTokens: 1000, cachedTokens: 0 }
  ],
  unpricedModels: [
    { model: 'custom-local', promptTokens: 500, completionTokens: 200, cachedTokens: 0 }
  ]
}

async function renderComponent(props: {
  title?: string
  modelStats?: ModelStat[]
  costStats?: CostStats | null
  metric?: 'requests' | 'tokens'
  loading?: boolean
  errorText?: string | null
  initialView?: ModelDistributionView
  availableViews?: ModelDistributionView[]
  showProvider?: boolean
  storageKey?: string | null
  usageChart?: 'meter' | 'donut'
}) {
  const app = createSSRApp({
    render: () => h(DashboardModelDistribution, {
      title: props.title,
      modelStats: props.modelStats ?? sampleModels,
      costStats: props.costStats === undefined ? sampleCosts : props.costStats,
      metric: props.metric ?? 'requests',
      loading: props.loading ?? false,
      errorText: props.errorText ?? null,
      initialView: props.initialView,
      availableViews: props.availableViews,
      showProvider: props.showProvider,
      storageKey: props.storageKey,
      usageChart: props.usageChart
    })
  })
  app.use(PrimeVue, { unstyled: true })
  return renderToString(app)
}

describe('DashboardModelDistribution', () => {
  it('renders loading skeleton state', async () => {
    const html = await renderComponent({ loading: true })
    expect(html).toContain('role="status"')
    expect(html).toContain('skeleton-stub')
  })

  it('renders error or empty state when no model items exist', async () => {
    const errorHtml = await renderComponent({ modelStats: [], errorText: 'dashboard.statsFetchFailed' })
    expect(errorHtml).toContain('dashboard.statsFetchFailed')

    const emptyHtml = await renderComponent({ modelStats: [] })
    expect(emptyHtml).toContain('common.noData')
  })

  it('renders usage tab with PrimeVue MeterGroup and business dimension labels', async () => {
    const html = await renderComponent({ initialView: 'usage' })
    expect(html).toContain('dashboard.tabUsage')
    expect(html).toContain('dashboard.tabCost')
    expect(html).toContain('dashboard.tabLatency')
    expect(html).toContain('dashboard.tabDetail')
    expect(html).toContain('data-pc-name="metergroup"')
    expect(html).toContain('role="meter"')
    expect(html).toContain('claude-3-7-sonnet')
    expect(html).toContain('anthropic')
    expect(html).toContain('75%')
    expect(html).toContain('$0.35')
  })

  it('renders cost tab with chart and unpriced note, or empty cost state', async () => {
    const html = await renderComponent({ initialView: 'cost' })
    expect(html).toContain('vchart-stub')
    expect(html).toContain('dashboard.unpricedModelsNote')

    const emptyCostHtml = await renderComponent({ initialView: 'cost', costStats: null })
    expect(emptyCostHtml).toContain('dashboard.noCostDistributionData')
  })

  it('renders latency tab with chart, or empty latency state when all latencies are zero', async () => {
    const html = await renderComponent({ initialView: 'latency' })
    expect(html).toContain('vchart-stub')

    const zeroLatencyModels: ModelStat[] = [
      { model: 'm1', provider_name: 'p1', request_count: 5, total_tokens: 1000, avg_response_time: 0 }
    ]
    const emptyLatencyHtml = await renderComponent({ initialView: 'latency', modelStats: zeroLatencyModels })
    expect(emptyLatencyHtml).toContain('dashboard.noLatencyDistributionData')
  })

  it('renders detail tab with PrimeVue DataTable and model metrics', async () => {
    const html = await renderComponent({ initialView: 'detail' })
    expect(html).toContain('<table')
    expect(html).toContain('claude-3-7-sonnet')
    expect(html).toContain('gpt-4o-mini')
    expect(html).toContain('1.20s')
    expect(html).toContain('$0.10')
  })

  it('supports restricted views, custom title, and hiding provider metadata', async () => {
    const usageHtml = await renderComponent({
      title: 'My model usage',
      availableViews: ['usage', 'detail'],
      showProvider: false,
      storageKey: null,
      metric: 'tokens',
      initialView: 'usage',
      costStats: null,
    })
    expect(usageHtml).toContain('My model usage')
    expect(usageHtml).toContain('dashboard.tabUsage')
    expect(usageHtml).toContain('dashboard.tabDetail')
    expect(usageHtml).not.toContain('dashboard.tabCost')
    expect(usageHtml).not.toContain('dashboard.tabLatency')
    expect(usageHtml).not.toContain('anthropic')
    expect(usageHtml).toContain('30 dashboard.requests')

    const detailHtml = await renderComponent({
      title: 'My model usage',
      availableViews: ['usage', 'detail'],
      showProvider: false,
      storageKey: null,
      initialView: 'detail',
      costStats: null,
    })
    expect(detailHtml).toContain('<table')
    expect(detailHtml).not.toContain('anthropic')
    expect(detailHtml).not.toContain('dashboard.colAvgLatency')
    expect(detailHtml).not.toContain('dashboard.colEstCost')
  })

  it('renders donut usage mode with centered total and legend without MeterGroup', async () => {
    const html = await renderComponent({
      usageChart: 'donut',
      metric: 'tokens',
      initialView: 'usage',
      showProvider: false,
      costStats: null,
    })
    expect(html).toContain('vchart-stub')
    expect(html).not.toContain('data-pc-name="metergroup"')
    expect(html).toContain('20.00K')
    expect(html).toContain('claude-3-7-sonnet')
    expect(html).toContain('75%')
  })
})
