<template>
  <div class="dashboard-view">
    <PageHeader eyebrow="OVERVIEW" :title="t('menu.dashboard')" :subtitle="t('dashboard.overviewSubtitle')">
      <template #actions>
        <Select
          :model-value="selectedPeriod"
          :options="periodOptions"
          option-label="label"
          option-value="value"
          :aria-label="t('dashboard.periodLabel')"
          :disabled="requestLoading"
          @update:model-value="changePeriod"
        />
        <Button size="small" severity="secondary" variant="outlined" :disabled="refreshing || requestLoading" @click="refreshDashboard">
          <LoaderCircle v-if="refreshing" :size="14" class="dashboard-spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          <span>{{ t('common.refresh') }}</span>
        </Button>
      </template>
    </PageHeader>

    <Message v-if="affectedTargetCount" severity="warn" class="dashboard-incident">
      <div class="dashboard-incident__line">
        <TriangleAlert :size="16" aria-hidden="true" />
        <strong>{{ t('dashboard.circuitIncident', { count: affectedTargetCount }) }}</strong>
        <RouterLink :to="{ name: 'VirtualModels' }" class="dashboard-link">{{ t('menu.virtualModels') }} <ArrowUpRight :size="13" aria-hidden="true" /></RouterLink>
      </div>
    </Message>
    <Message v-if="showLowCacheAlert" severity="warn" class="dashboard-incident">
      <div class="dashboard-incident__line">
        <TriangleAlert :size="16" aria-hidden="true" />
        <strong>{{ lowCacheAlertMessage }}</strong>
        <RouterLink :to="{ name: 'OperationsMonitoring' }" class="dashboard-link">{{ t('menu.operationsMonitoring') }} <ArrowUpRight :size="13" aria-hidden="true" /></RouterLink>
      </div>
    </Message>
    <Message v-if="loadError && stats" severity="error">{{ loadError }}</Message>
    <Message v-if="stats?.legacyTokenSemantics || (isTokenCardFlipped && statsAllTime?.legacyTokenSemantics)" severity="warn">
      {{ t('dashboard.legacyTokenWarning') }}
    </Message>

    <StatsStrip :aria-label="t('dashboard.signals')" :aria-busy="requestLoading">
      <div class="dashboard-kpi">
        <dt>{{ t('dashboard.totalRequests') }}</dt>
        <dd class="dashboard-kpi__value">
          <Skeleton v-if="loading" width="4.5rem" height="1.5rem" />
          <span v-else>{{ stats ? formatNumber(stats.totalRequests) : '—' }}</span>
        </dd>
      </div>
      <div class="dashboard-kpi">
        <dt>{{ t('dashboard.successRate') }}</dt>
        <dd class="dashboard-kpi__value">
          <Skeleton v-if="loading" width="4.5rem" height="1.5rem" />
          <span v-else>{{ stats?.totalRequests ? formatPercentage(successRate) + '%' : '—' }}</span>
        </dd>
      </div>
      <div class="dashboard-kpi">
        <dt>{{ t('dashboard.avgResponseTime') }}</dt>
        <dd class="dashboard-kpi__value">
          <Skeleton v-if="loading" width="4.5rem" height="1.5rem" />
          <span v-else-if="stats?.totalRequests">{{ formatResponseTime(avgResponseTime) }} <small>{{ avgResponseTime >= 1000 ? 's' : 'ms' }}</small></span>
          <span v-else>—</span>
        </dd>
      </div>
      <div class="dashboard-kpi">
        <dt>{{ t('dashboard.failedRequests') }}</dt>
        <dd class="dashboard-kpi__value" :class="{ 'dashboard-kpi__value--error': stats?.failedRequests }">
          <Skeleton v-if="loading" width="4.5rem" height="1.5rem" />
          <span v-else>{{ stats ? formatNumber(stats.failedRequests) : '—' }}</span>
        </dd>
      </div>
    </StatsStrip>

    <div class="dashboard-board">
      <Panel :title="t('dashboard.requestTrend')" class="dashboard-trend">
        <template #actions>
          <SelectButton
            v-model="chartMetric"
            :options="chartMetricOptions"
            option-label="label"
            option-value="value"
            :allow-empty="false"
            :disabled="requestLoading"
            :aria-label="t('dashboard.trendMetric')"
            size="small"
          />
        </template>
        <div v-if="loading" class="dashboard-chart-state" role="status" :aria-label="t('common.loading')">
          <Skeleton width="100%" height="100%" />
        </div>
        <div v-else-if="loadError && !stats" class="dashboard-chart-state dashboard-empty" role="alert">
          <span>{{ loadError }}</span>
          <Button size="small" severity="secondary" variant="outlined" @click="loadStats()">{{ t('dashboard.reload') }}</Button>
        </div>
        <VChart v-else-if="trendData.length" :option="chartOption" autoresize class="dashboard-chart" />
        <div v-else class="dashboard-chart-state dashboard-empty">{{ t('common.noData') }}</div>
      </Panel>

      <Panel :title="t('dashboard.routingHealth')" class="dashboard-routing" :aria-busy="routingLoading">
        <template #actions>
          <RouterLink :to="{ name: 'VirtualModels' }" class="dashboard-link">{{ t('menu.virtualModels') }} <ArrowUpRight :size="13" aria-hidden="true" /></RouterLink>
        </template>
        <div v-if="routingLoading && !routingTargets.length" class="dashboard-empty" role="status">
          {{ t('common.loading') }}
        </div>
        <div v-else-if="routingError" class="dashboard-empty" role="alert">
          <span>{{ t('dashboard.routingStatusError') }}</span>
          <Button size="small" severity="secondary" variant="outlined" @click="loadRoutingHealth">{{ t('dashboard.reload') }}</Button>
        </div>
        <ul v-else-if="routingTargets.length" class="dashboard-targets">
          <li v-for="target in routingTargets" :key="target.key">
            <div class="dashboard-target-name">
              <strong :title="providerNames.get(target.providerId) || target.providerId">{{ providerNames.get(target.providerId) || target.providerId }}</strong>
              <span v-if="target.model" class="dashboard-mono" :title="target.model">{{ target.model }}</span>
            </div>
            <Tag
              :severity="target.state === 'OPEN' ? 'danger' : target.state === 'HALF_OPEN' ? 'warn' : 'secondary'"
              :value="t(target.state === 'OPEN' ? 'virtualModels.circuitOpen' : target.state === 'HALF_OPEN' ? 'virtualModels.circuitHalfOpen' : 'virtualModels.circuitClosed')"
            />
          </li>
        </ul>
        <div v-else class="dashboard-empty">{{ t('dashboard.noRoutingTargets') }}</div>
      </Panel>
    </div>

    <DashboardFailedRequests :start-time="failureWindow.startTime" :end-time="failureWindow.endTime" />

    <Panel :title="t('dashboard.systemOverview')" class="dashboard-system">
      <template #actions>
        <Button
          size="small"
          severity="secondary"
          variant="outlined"
          :disabled="requestLoading || tokenSummaryLoading"
          @click="toggleTokenCard"
        >
          <ArrowLeftRight :size="13" aria-hidden="true" />
          <span>{{ t(isTokenCardFlipped ? 'dashboard.showPeriodTokens' : 'dashboard.showAllTimeTokens') }}</span>
        </Button>
      </template>
      <div class="dashboard-metrics">
        <dl class="dashboard-metric">
          <dt>{{ t(isTokenCardFlipped ? 'dashboard.allTimeConsumption' : 'dashboard.tokenConsumption') }}</dt>
          <dd class="dashboard-metric__value">
            <Skeleton v-if="loading || tokenSummaryLoading" width="4.5rem" height="1.25rem" />
            <span v-else>{{ tokenStats ? formatTokenNumber(tokenStats.totalTokens || 0) : '—' }}</span>
          </dd>
          <dd v-if="tokenStats" class="dashboard-metric__detail">
            {{ t('dashboard.input') }} · {{ formatTokenNumber(tokenStats.promptTokens || 0) }} / {{ t('dashboard.output') }} · {{ formatTokenNumber(tokenStats.completionTokens || 0) }}
          </dd>
        </dl>
        <dl v-for="metric in secondaryMetrics" :key="metric.key" class="dashboard-metric">
          <dt>
            <span>{{ metric.label }}</span>
            <Tag v-if="metric.badge && !metric.loading" severity="warn" :value="metric.badge" />
          </dt>
          <dd class="dashboard-metric__value" :class="{ 'dashboard-metric__value--warn': metric.warn }" :title="metric.value">
            <Skeleton v-if="metric.loading" width="4.5rem" height="1.25rem" />
            <span v-else>{{ metric.value }}</span>
          </dd>
          <dd v-if="!metric.loading && metric.detail" class="dashboard-metric__detail" :title="metric.hint || metric.detail">
            {{ metric.detail }}
          </dd>
        </dl>
      </div>
    </Panel>

    <DashboardModelDistribution
      :model-stats="modelStats"
      :cost-stats="costStats"
      :metric="chartMetric"
      :loading="loading"
      :error-text="loadError && !stats ? t('dashboard.statsFetchFailed') : null"
    />
    <RequestHeatmap ref="heatmapRef" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { ArrowLeftRight, ArrowUpRight, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-vue-next'
import Button from 'primevue/button'
import Message from 'primevue/message'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import Skeleton from 'primevue/skeleton'
import Tag from 'primevue/tag'
import VChart from '@/components/ui/chart-component'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import StatsStrip from '@/components/ui/StatsStrip.vue'
import RequestHeatmap from '@/components/RequestHeatmap.vue'
import DashboardFailedRequests from '@/components/dashboard/DashboardFailedRequests.vue'
import DashboardModelDistribution from '@/components/dashboard/DashboardModelDistribution.vue'
import { formatModelCost } from '@/components/dashboard/model-distribution'
import { collectRoutingTargets } from '@/components/dashboard/routing-targets'
import { evaluatePromptCacheHealth, evaluateScopedPromptCacheHealth, DEFAULT_PROMPT_CACHE_ALERT_RULE, type PromptCacheAlertRuleConfig } from '@llm-gateway/shared'
import { alertsApi } from '@/api/alerts'
import { useProviderStore } from '@/stores/provider'
import { useDebouncedWindowSize } from '@/composables/useDebouncedWindowSize'
import { useNotify } from '@/composables/useNotify'
import { brandScale, chartPalette, neutralScale } from '@/styles/color-tokens'
import {
  configApi,
  type ApiStats,
  type Period,
  type VirtualKeyTrend,
  type ModelStat,
  type CostStats,
  type ThreatIpStats
} from '@/api/config'
import { agentMetricsApi, type CodingAgentSummary, type CodingAgentTotals } from '@/api/agent-metrics'
import { formatNumber, formatTokenNumber, formatPercentage, formatResponseTime, formatTimestamp, formatUptime } from '@/utils/format'

type DashboardPeriod = Exclude<Period, 'all'>
type ChartMetric = 'requests' | 'tokens'
type SecondaryMetric = {
  key: string
  label: string
  value: string
  detail?: string
  hint?: string
  loading?: boolean
  warn?: boolean
  badge?: string
}

const PERIOD_DAYS: Record<DashboardPeriod, number> = { '24h': 1, '7d': 7, '30d': 30 }
const DAY_MS = 24 * 60 * 60 * 1000
const DASH = '—'
const { t } = useI18n()
const notify = useNotify()
const providerStore = useProviderStore()
const stats = ref<ApiStats | null>(null)
const statsAllTime = ref<ApiStats | null>(null)
const isTokenCardFlipped = ref(false)
const tokenSummaryLoading = ref(false)
const tokenStats = computed(() => isTokenCardFlipped.value ? statsAllTime.value : stats.value)
const trendData = ref<VirtualKeyTrend[]>([])
const agentTotals = ref<CodingAgentTotals | null>(null)
const codingAgents = ref<CodingAgentSummary[]>([])
const topAgent = ref<CodingAgentSummary | null>(null)
const promptCacheRule = ref<PromptCacheAlertRuleConfig>({ ...DEFAULT_PROMPT_CACHE_ALERT_RULE })
const agentRequestLoading = ref(true)
const agentStatsError = ref<string | null>(null)
let agentLoadId = 0
const modelStats = ref<ModelStat[]>([])
const costStats = ref<CostStats | null>(null)
const threatIpStats = ref<ThreatIpStats | null>(null)
const piiProtectionCount = ref(0)
const selectedPeriod = ref<DashboardPeriod>('24h')
const failureWindow = ref(makeFailureWindow(selectedPeriod.value))
const chartMetric = ref<ChartMetric>('requests')
const requestLoading = ref(true)
const refreshing = ref(false)
const loading = computed(() => requestLoading.value && !stats.value)
const loadError = ref<string | null>(null)
const { windowWidth } = useDebouncedWindowSize()
const heatmapRef = ref<{ load: () => Promise<void> } | null>(null)
const routingTargets = ref<ReturnType<typeof collectRoutingTargets>>([])
const routingLoading = ref(true)
const routingError = ref(false)
let routingLoadId = 0
const providerNames = computed(() => new Map(providerStore.providers.map(provider => [provider.id, provider.name])))
const affectedTargetCount = computed(() => routingError.value ? 0 : routingTargets.value.filter(target => target.state !== 'CLOSED').length)
const successRate = computed(() => stats.value?.totalRequests ? stats.value.successfulRequests / stats.value.totalRequests * 100 : 0)
const avgResponseTime = computed(() => Number(stats.value?.avgResponseTime || 0))
const codingAgentCacheInput = computed(() => {
  let totalRequests = 0
  let promptTokens = 0
  let cachedTokens = 0
  for (const agent of codingAgents.value) {
    if (agent.category !== 'coding-agent') continue
    totalRequests += Number(agent.requests || 0)
    promptTokens += Number(agent.promptTokens || 0)
    cachedTokens += Number(agent.cachedTokens || 0)
  }
  return { totalRequests, promptTokens, cachedTokens }
})
const cacheHealth = computed(() =>
  evaluateScopedPromptCacheHealth(
    {
      codingAgent: codingAgentCacheInput.value,
      overall: stats.value
    },
    promptCacheRule.value
  )
)
const showLowCacheAlert = computed(() =>
  !agentRequestLoading.value && Boolean(stats.value) && cacheHealth.value.isLow
)
const lowCacheAlertMessage = computed(() => {
  if (cacheHealth.value.scope === 'coding-agent') {
    return t('dashboard.lowAgentCacheAlert', {
      rate: formatPercentage(cacheHealth.value.hitRate),
      threshold: cacheHealth.value.thresholdPercent,
      tokens: formatTokenNumber(cacheHealth.value.inputTokens)
    })
  }
  return t('dashboard.lowCacheAlert', {
    rate: formatPercentage(cacheHealth.value.hitRate),
    threshold: cacheHealth.value.thresholdPercent,
    avgTokens: formatNumber(Math.round(cacheHealth.value.avgInputTokens))
  })
})

const periodOptions = computed(() => [
  { label: t('dashboard.period.last24Hours'), value: '24h' },
  { label: t('dashboard.period.last7Days'), value: '7d' },
  { label: t('dashboard.period.last30Days'), value: '30d' }
])

const chartMetricOptions = computed(() => [
  { label: t('dashboard.requestCount'), value: 'requests' },
  { label: t('dashboard.tokenMetric'), value: 'tokens' }
])

function makeFailureWindow(period: DashboardPeriod) {
  const endTime = Date.now()
  return { startTime: endTime - PERIOD_DAYS[period] * DAY_MS, endTime }
}

async function toggleTokenCard() {
  if (tokenSummaryLoading.value || requestLoading.value) return
  if (!isTokenCardFlipped.value && !statsAllTime.value) {
    tokenSummaryLoading.value = true
    try {
      const result = await configApi.getStatsSummary('all')
      if (!result?.stats) throw new Error(t('dashboard.allTimeLoadFailed'))
      statsAllTime.value = result.stats
    } catch (error) {
      console.error('Failed to load all-time stats', error)
      notify.error(t('dashboard.allTimeLoadFailed'))
      return
    } finally {
      tokenSummaryLoading.value = false
    }
  }
  isTokenCardFlipped.value = !isTokenCardFlipped.value
}

// Agent 归因独立加载，慢查询和失败都不会阻塞主统计。
async function loadAgentStats() {
  const loadId = ++agentLoadId
  agentRequestLoading.value = true
  agentStatsError.value = null
  try {
    const result = await agentMetricsApi.getCodingAgents({ period: selectedPeriod.value })
    if (loadId !== agentLoadId) return
    agentTotals.value = result.totals || null
    codingAgents.value = result.agents || []
    topAgent.value = [...codingAgents.value].sort((a, b) => b.requests - a.requests)[0] || null
  } catch (error) {
    if (loadId !== agentLoadId) return
    agentStatsError.value = error instanceof Error ? error.message : t('dashboard.agentStatsFailed')
  } finally {
    if (loadId === agentLoadId) agentRequestLoading.value = false
  }
}

async function loadRoutingHealth() {
  const loadId = ++routingLoadId
  routingLoading.value = true
  routingError.value = false
  try {
    const [status, configs] = await Promise.all([configApi.getRoutingStatus(), configApi.getRoutingConfigs()])
    if (loadId !== routingLoadId) return
    const enabledIds = new Set<string>(configs.configs.filter(config => config.enabled).map(config => String(config.id)))
    routingTargets.value = collectRoutingTargets(status.configs, enabledIds)
  } catch {
    if (loadId !== routingLoadId) return
    routingTargets.value = []
    routingError.value = true
  } finally {
    if (loadId === routingLoadId) routingLoading.value = false
  }
}

async function loadResources() {
  await providerStore.fetchProviders().catch(() => undefined)
}

const secondaryMetrics = computed<SecondaryMetric[]>(() => {
  const current = stats.value
  const requests = current?.totalRequests || 0
  const cached = Number(current?.cachedTokens || 0)
  const { hitRate } = evaluatePromptCacheHealth(current)
  const average = (value: number | undefined) => formatNumber(requests ? Math.round(Number(value || 0) / requests) : 0)
  const model = current ? modelStats.value[0] : undefined
  const agents = agentTotals.value
  const top = topAgent.value

  return [
    {
      key: 'cache', label: t('dashboard.cachedTokens'), loading: loading.value,
      value: current ? formatTokenNumber(cached) : DASH,
      detail: current ? t('dashboard.cacheHits') + ' · ' + formatNumber(current.promptCacheHits || 0) + ' / ' + t('dashboard.hitRate') + ' · ' + formatPercentage(hitRate) + '%' : undefined,
      warn: showLowCacheAlert.value,
      badge: showLowCacheAlert.value ? t('dashboard.lowCacheBadge') : undefined
    },
    {
      key: 'efficiency', label: t('dashboard.avgEfficiency'), loading: loading.value,
      value: current ? average(current.totalTokens) + ' Tk/Req' : DASH,
      detail: current ? t('dashboard.input') + ' · ' + average(current.promptTokens) + ' / ' + t('dashboard.output') + ' · ' + average(current.completionTokens) : undefined
    },
    {
      key: 'agents', label: t('dashboard.activeAgents'), loading: agentRequestLoading.value && !agents,
      value: agents ? formatNumber(agents.agentCount) : DASH,
      detail: agentStatsError.value || (agents ? (top ? top.label + ' · ' + t('dashboard.agentRequests', { count: formatNumber(top.requests) }) : t('dashboard.agentNone')) + ' / ' + t('dashboard.unattributed') + ' · ' + formatNumber(agents.unattributed?.requests || 0) : undefined),
      hint: agentStatsError.value || t('dashboard.unattributedHint')
    },
    {
      key: 'model', label: t('dashboard.popularModel'), loading: loading.value,
      value: model?.model || DASH,
      detail: model ? [model.provider_name, t('dashboard.requests') + ' · ' + formatNumber(Number(model.request_count || 0)), t('dashboard.tokenMetric') + ' · ' + formatTokenNumber(Number(model.total_tokens || 0))].filter(Boolean).join(' / ') : undefined
    },
    {
      key: 'security', label: t('dashboard.piiProtections'), loading: loading.value,
      value: current ? formatNumber(piiProtectionCount.value) : DASH,
      detail: current ? t('dashboard.securityBlocks') + ' · ' + formatNumber(Number(threatIpStats.value?.blockedCount || 0)) : undefined
    },
    {
      key: 'cost', label: t('dashboard.costAnalysis'), loading: loading.value,
      value: costStats.value && current ? formatModelCost(costStats.value.totalCost) + ' USD' : DASH,
      detail: costStats.value && current ? t('dashboard.billedModels') + ' · ' + t('dashboard.itemCount', { count: costStats.value.modelCosts.length }) : undefined
    },
    {
      key: 'db', label: t('dashboard.dbStatus'), loading: loading.value,
      value: current?.dbSize !== undefined ? current.dbSize + ' MB' : DASH,
      detail: current?.dbUptime !== undefined ? t('dashboard.uptime') + ' · ' + formatUptime(current.dbUptime) : undefined
    }
  ]
})

const tooltipStyle = {
  renderMode: 'richText',
  backgroundColor: neutralScale[0],
  borderColor: neutralScale[200],
  textStyle: { color: neutralScale[800], fontSize: 12 },
  valueFormatter: (value: unknown) => chartMetric.value === 'requests' ? formatNumber(Number(value)) : formatTokenNumber(Number(value))
}

const chartOption = computed(() => {
  const timestamps = trendData.value[0]?.data.map(point => point.timestamp) || []
  const requests = chartMetric.value === 'requests'
  return {
    color: chartPalette.map(color => color.line),
    tooltip: { ...tooltipStyle, trigger: 'axis' },
    legend: {
      type: 'scroll', top: 4,
      textStyle: { color: neutralScale[700], fontSize: 11 },
      pageIconColor: brandScale[600], pageIconInactiveColor: neutralScale[300]
    },
    grid: { left: 10, right: 14, top: 42, bottom: 10 },
    xAxis: {
      type: 'category', boundaryGap: false,
      data: timestamps.map(timestamp => formatTimestamp(timestamp, selectedPeriod.value)),
      axisLine: { lineStyle: { color: neutralScale[200] } },
      axisTick: { show: false },
      axisLabel: { color: neutralScale[700], fontSize: windowWidth.value < 640 ? 10 : 11, hideOverlap: true }
    },
    yAxis: {
      type: 'value', minInterval: 1,
      axisLabel: { color: neutralScale[700], fontSize: 11, formatter: requests ? formatNumber : formatTokenNumber },
      splitLine: { lineStyle: { color: neutralScale[200] } }
    },
    series: trendData.value.map((entry, index) => {
      const color = chartPalette[index % chartPalette.length]
      return {
        name: entry.virtualKeyName,
        type: 'line', smooth: true, showSymbol: false,
        lineStyle: { width: 2 },
        emphasis: { focus: 'series' },
        areaStyle: {
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [{ offset: 0, color: color.gradient[0] }, { offset: 1, color: color.gradient[1] }]
          }
        },
        data: entry.data.map(point => requests ? point.requestCount : point.tokenCount)
      }
    })
  }
})

function changePeriod(period: DashboardPeriod) {
  if (selectedPeriod.value === period) return
  selectedPeriod.value = period
  failureWindow.value = makeFailureWindow(period)
  stats.value = null
  trendData.value = []
  modelStats.value = []
  agentTotals.value = null
  codingAgents.value = []
  topAgent.value = null
  void loadStats()
  void loadAgentStats()
}

async function loadAlertRules() {
  try {
    const res = await alertsApi.getRules()
    if (res?.promptCache) promptCacheRule.value = res.promptCache
  } catch {
    // Fallback to DEFAULT_PROMPT_CACHE_ALERT_RULE when alert rules endpoint is unavailable
  }
}

async function refreshDashboard() {
  refreshing.value = true
  failureWindow.value = makeFailureWindow(selectedPeriod.value)
  void loadAgentStats()
  void loadAlertRules()
  try {
    await Promise.all([loadResources(), loadStats(), loadRoutingHealth(), heatmapRef.value?.load()])
  } finally {
    refreshing.value = false
  }
}

async function loadStats(opts: { silent?: boolean } = {}) {
  requestLoading.value = true
  loadError.value = null
  try {
    const result = await configApi.getStats(selectedPeriod.value, chartMetric.value)
    if (!result?.stats) throw new Error(t('dashboard.statsFetchFailed'))

    stats.value = result.stats
    trendData.value = result.trend || []
    modelStats.value = result.modelStats || []
    costStats.value = result.costStats || null
    threatIpStats.value = result.threatIpStats || null
    piiProtectionCount.value = result.piiProtectionCount || 0
  } catch (error) {
    const message = error instanceof Error ? error.message : t('dashboard.dataLoadFailed')
    loadError.value = message
    if (!opts.silent) notify.error(message)
  } finally {
    requestLoading.value = false
  }
}

// 趋势与占比取服务端按指标截断的 Top N，切换指标需重新拉取。
watch(chartMetric, () => { void loadStats({ silent: true }) })

onMounted(() => {
  void loadResources()
  void loadStats()
  void loadAgentStats()
  void loadAlertRules()
  void loadRoutingHealth()
})
</script>

<style scoped src="@/styles/dashboard.css"></style>
