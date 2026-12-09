<template>
  <Panel :title="t('dashboard.concurrencyTrend')">
    <template #actions>
      <SelectButton
        v-if="!disabled"
        v-model="period"
        :options="periodOptions"
        option-label="label"
        option-value="value"
        :allow-empty="false"
        :aria-label="t('dashboard.concurrencyTrendPeriod')"
        size="small"
      />
    </template>
    <p class="trend-scope">{{ t('dashboard.concurrencyTrendScope') }}</p>
    <p v-if="disabled" class="trend-empty">{{ t('dashboard.concurrencyTrendDisabled') }}</p>
    <div v-if="loadError" class="trend-error" role="alert">
      <span>{{ t('dashboard.concurrencyTrendError') }}</span>
      <Button severity="secondary" variant="outlined" size="small" @click="loadTrend()">
        {{ t('dashboard.reload') }}
      </Button>
    </div>
    <div v-if="loading && !trend" class="trend-chart" role="status" :aria-label="t('common.loading')">
      <Skeleton width="100%" height="100%" />
    </div>
    <VChart v-else-if="trend?.points.length" :option="chartOption" autoresize class="trend-chart" />
    <div v-else-if="!loadError && !disabled" class="trend-empty">{{ t('dashboard.concurrencyTrendEmpty') }}</div>
  </Panel>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isAxiosError } from 'axios'
import type { EChartsOption } from 'echarts'
import Button from 'primevue/button'
import SelectButton from 'primevue/selectbutton'
import Skeleton from 'primevue/skeleton'
import { virtualKeyApi, type ConcurrencyTrendPeriod, type VirtualKeyConcurrencyTrend } from '@/api/virtual-key'
import Panel from '@/components/ui/Panel.vue'
import VChart from '@/components/ui/chart-component'
import { chartPalette, neutralScale } from '@/styles/color-tokens'
import { alignConcurrencySamples } from './concurrency-trend'

const { t, locale, n } = useI18n()
const period = ref<ConcurrencyTrendPeriod>('1h')
const periodOptions = computed(() => [
  { value: '1h', label: t('dashboard.concurrencyTrendHour') },
  { value: '24h', label: t('dashboard.concurrencyTrendDay') },
])
const trend = ref<VirtualKeyConcurrencyTrend | null>(null)
const loading = ref(true)
const loadError = ref(false)
const disabled = ref(false)
let activeRequest: AbortController | undefined
let timer: ReturnType<typeof setInterval> | undefined

const timeline = computed(() => trend.value ? alignConcurrencySamples(trend.value) : [])
const axisTime = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }))
const tooltipTime = computed(() => new Intl.DateTimeFormat(locale.value, {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
}))

const chartOption = computed<EChartsOption>(() => ({
  color: [chartPalette[0].line, chartPalette[3].line],
  legend: { top: 0 },
  grid: { top: 38, right: 16, bottom: 26, left: 12, containLabel: true },
  tooltip: {
    trigger: 'axis', confine: true, renderMode: 'richText',
    formatter: (params) => {
      const item = Array.isArray(params) ? params[0] : params
      const point = timeline.value[item?.dataIndex ?? -1]
      if (!point) return ''
      const time = tooltipTime.value.format(point.timestamp)
      if (point.active == null || point.queued == null) return `${time}\n${t('dashboard.concurrencyTrendMissing')}`
      return [
        time,
        `${t('dashboard.concurrencyTrendActive')}: ${n(point.active)}`,
        `${t('dashboard.concurrencyTrendQueued')}: ${n(point.queued)}`,
        t('dashboard.concurrencyTrendCoverage', { n: n(point.reportingInstances) }),
      ].join('\n')
    },
  },
  xAxis: {
    type: 'time', min: trend.value?.startTime, max: trend.value?.endTime,
    axisLabel: { formatter: (value: number) => axisTime.value.format(value), hideOverlap: true },
  },
  yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: neutralScale[200] } } },
  series: [
    {
      name: t('dashboard.concurrencyTrendActive'), type: 'line', connectNulls: false,
      symbolSize: 3, data: timeline.value.map(point => [point.timestamp, point.active]),
    },
    {
      name: t('dashboard.concurrencyTrendQueued'), type: 'line', connectNulls: false,
      lineStyle: { type: 'dashed' }, symbolSize: 3, data: timeline.value.map(point => [point.timestamp, point.queued]),
    },
  ],
}))

async function loadTrend() {
  if (activeRequest || disabled.value) return
  const controller = new AbortController()
  activeRequest = controller
  loading.value = true
  loadError.value = false
  try {
    const response = await virtualKeyApi.getConcurrencyTrend(period.value, controller.signal)
    if (!controller.signal.aborted) trend.value = response
  } catch (error) {
    if (controller.signal.aborted) return
    if (isAxiosError<{ error?: { code?: string } }>(error) &&
      error.response?.data?.error?.code === 'concurrency_trend_disabled') {
      disabled.value = true
      trend.value = null
      clearInterval(timer)
    } else {
      loadError.value = true
    }
  } finally {
    if (activeRequest === controller) {
      activeRequest = undefined
      loading.value = false
    }
  }
}

function refreshVisible() {
  if (document.visibilityState === 'visible') void loadTrend()
}

watch(period, () => {
  activeRequest?.abort()
  activeRequest = undefined
  trend.value = null
  void loadTrend()
})

onMounted(() => {
  void loadTrend()
  timer = setInterval(refreshVisible, 30_000)
  document.addEventListener('visibilitychange', refreshVisible)
})

onUnmounted(() => {
  activeRequest?.abort()
  clearInterval(timer)
  document.removeEventListener('visibilitychange', refreshVisible)
})
</script>

<style scoped>
.trend-scope,
.trend-empty {
  color: var(--color-muted);
  font-size: 13px;
}

.trend-scope { margin: 0 0 12px; }
.trend-chart { height: 252px; min-width: 0; overflow: clip; }
.trend-empty { padding: 20px 0; text-align: center; }
.trend-error { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
</style>
