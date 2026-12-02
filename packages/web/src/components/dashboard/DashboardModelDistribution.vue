<template>
  <Panel :title="title || t('dashboard.modelDistribution')" class="model-distribution-panel">
    <template #actions>
      <slot name="actions-prefix" />
      <SelectButton
        v-model="viewMode"
        :options="viewOptions"
        option-label="label"
        option-value="value"
        :allow-empty="false"
        :aria-label="t('dashboard.modelDistributionView')"
        size="small"
      />
    </template>

    <div v-if="loading" class="dashboard-chart-state" role="status" :aria-label="t('common.loading')">
      <Skeleton width="100%" height="100%" />
    </div>

    <div v-else-if="errorText && !modelStats.length" class="dashboard-chart-state dashboard-empty">
      {{ errorText }}
    </div>

    <template v-else-if="viewMode === 'usage'">
      <div v-if="!items.length" class="dashboard-chart-state dashboard-empty">
        {{ t('common.noData') }}
      </div>
      <div v-else-if="usageChart === 'donut'" class="model-donut-layout">
        <div class="model-donut-chart">
          <VChart :option="usageDonutOption" autoresize class="model-donut-canvas" />
          <div class="model-donut-center" aria-hidden="true">
            <strong class="model-mono">{{ usageTotalLabel }}</strong>
            <span>{{ metric === 'requests' ? t('dashboard.requests') : 'Tokens' }}</span>
          </div>
        </div>
        <ul class="model-meter-legend model-donut-legend">
          <li v-for="entry in meterItems" :key="entry.item.key" class="model-meter-legend__item">
            <div class="model-meter-legend__head">
              <span class="model-meter-legend__dot" :style="{ backgroundColor: entry.color }" aria-hidden="true" />
              <span class="model-meter-legend__model model-mono" :title="entry.item.model">{{ entry.item.model }}</span>
              <span class="model-meter-legend__share model-mono">{{ formatPercentage(entry.item.share) }}%</span>
            </div>
            <div class="model-meter-legend__meta">
              <span
                v-if="showProvider"
                class="model-meter-legend__provider"
                :title="entry.item.providerName || t('dashboard.unknownProvider')"
              >
                {{ entry.item.providerName || t('dashboard.unknownProvider') }}
              </span>
              <span v-else class="model-meter-legend__provider model-mono">
                {{ formatSecondaryMetric(entry.item) }}
              </span>
              <span class="model-meter-legend__stats model-mono">
                {{ formatPrimaryMetric(entry.item) }}
                <template v-if="entry.item.avgResponseTime > 0"> · {{ formatLatency(entry.item.avgResponseTime) }}</template>
                <template v-if="entry.item.cost !== null"> · ${{ formatModelCost(entry.item.cost) }}</template>
              </span>
            </div>
          </li>
        </ul>
      </div>
      <div v-else class="model-meter-wrap">
        <MeterGroup :value="meterItems" :max="100" class="model-meter-group">
          <template #label="{ value }">
            <ul class="model-meter-legend">
              <li v-for="entry in asMeterEntries(value)" :key="entry.item.key" class="model-meter-legend__item">
                <div class="model-meter-legend__head">
                  <span class="model-meter-legend__dot" :style="{ backgroundColor: entry.color }" aria-hidden="true" />
                  <span class="model-meter-legend__model model-mono" :title="entry.item.model">{{ entry.item.model }}</span>
                  <span class="model-meter-legend__share model-mono">{{ formatPercentage(entry.item.share) }}%</span>
                </div>
                <div class="model-meter-legend__meta">
                  <span
                    v-if="showProvider"
                    class="model-meter-legend__provider"
                    :title="entry.item.providerName || t('dashboard.unknownProvider')"
                  >
                    {{ entry.item.providerName || t('dashboard.unknownProvider') }}
                  </span>
                  <span v-else class="model-meter-legend__provider model-mono">
                    {{ formatSecondaryMetric(entry.item) }}
                  </span>
                  <span class="model-meter-legend__stats model-mono">
                    {{ formatPrimaryMetric(entry.item) }}
                    <template v-if="entry.item.avgResponseTime > 0"> · {{ formatLatency(entry.item.avgResponseTime) }}</template>
                    <template v-if="entry.item.cost !== null"> · ${{ formatModelCost(entry.item.cost) }}</template>
                  </span>
                </div>
              </li>
            </ul>
          </template>
        </MeterGroup>
      </div>
    </template>

    <template v-else-if="viewMode === 'cost'">
      <div v-if="!costItems.length" class="dashboard-chart-state dashboard-empty">
        {{ t('dashboard.noCostDistributionData') }}
      </div>
      <div v-else class="model-cost-wrap">
        <VChart :option="costPieOption" autoresize class="dashboard-chart" />
        <p v-if="unpricedModelCount" class="model-distribution-note">
          {{ t('dashboard.unpricedModelsNote', { count: unpricedModelCount }) }}
        </p>
      </div>
    </template>

    <template v-else-if="viewMode === 'latency'">
      <div v-if="!latencyItems.length" class="dashboard-chart-state dashboard-empty">
        {{ t('dashboard.noLatencyDistributionData') }}
      </div>
      <VChart
        v-else
        :option="latencyBarOption"
        autoresize
        class="dashboard-chart model-bar-chart"
        :style="{ height: latencyBarChartHeight + 'px' }"
      />
    </template>

    <template v-else>
      <div v-if="!items.length" class="dashboard-chart-state dashboard-empty">
        {{ t('common.noData') }}
      </div>
      <DataTable
        v-else
        :value="items"
        data-key="key"
        size="small"
        removable-sort
        sort-field="value"
        :sort-order="-1"
        :table-style="allowedViews.includes('latency') || allowedViews.includes('cost') ? 'min-width: 38rem' : 'min-width: 24rem'"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': title || t('dashboard.modelDistribution') } }"
      >
        <Column field="model" :header="t('dashboard.colModel')" sortable>
          <template #body="{ data }">
            <div class="model-table-name">
              <span class="model-table-dot" :style="{ backgroundColor: data.color }" aria-hidden="true" />
              <div class="model-table-name__text">
                <strong class="model-mono" :title="data.model">{{ data.model }}</strong>
                <span v-if="showProvider" :title="data.providerName || t('dashboard.unknownProvider')">{{ data.providerName || t('dashboard.unknownProvider') }}</span>
              </div>
            </div>
          </template>
        </Column>
        <Column field="share" :header="t('dashboard.colShare')" sortable>
          <template #body="{ data }">
            <div class="model-share-cell">
              <ProgressBar
                :value="Math.min(100, Number(data.share.toFixed(1)))"
                :show-value="false"
                class="model-share-bar"
              />
              <span class="model-mono">{{ formatPercentage(data.share) }}%</span>
            </div>
          </template>
        </Column>
        <Column field="requestCount" :header="t('dashboard.requestCount')" sortable>
          <template #body="{ data }">
            <span class="model-mono">{{ formatNumber(data.requestCount) }}</span>
          </template>
        </Column>
        <Column field="totalTokens" :header="t('dashboard.tokenMetric')" sortable>
          <template #body="{ data }">
            <span class="model-mono">{{ formatTokenNumber(data.totalTokens) }}</span>
          </template>
        </Column>
        <Column v-if="allowedViews.includes('latency')" field="avgResponseTime" :header="t('dashboard.colAvgLatency')" sortable>
          <template #body="{ data }">
            <span class="model-mono">{{ formatLatency(data.avgResponseTime) }}</span>
          </template>
        </Column>
        <Column v-if="allowedViews.includes('cost')" field="cost" :header="t('dashboard.colEstCost')" sortable>
          <template #body="{ data }">
            <span class="model-mono">{{ data.cost !== null ? '$' + formatModelCost(data.cost) : '—' }}</span>
          </template>
        </Column>
      </DataTable>
    </template>
  </Panel>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import MeterGroup, { type MeterItem } from 'primevue/metergroup'
import ProgressBar from 'primevue/progressbar'
import SelectButton from 'primevue/selectbutton'
import Skeleton from 'primevue/skeleton'
import VChart from '@/components/ui/chart-component'
import Panel from '@/components/ui/Panel.vue'
import type { CostStats, ModelStat } from '@/api/config'
import { brandScale, chartPalette, neutralScale } from '@/styles/color-tokens'
import { formatNumber, formatPercentage, formatResponseTime, formatTokenNumber } from '@/utils/format'
import {
  MODEL_DISTRIBUTION_VIEW_STORAGE_KEY,
  buildModelCostItems,
  buildModelDistributionItems,
  buildModelLatencyItems,
  formatModelCost,
  parseStoredDistributionView,
  type ModelDistributionItem,
  type ModelDistributionMetric,
  type ModelDistributionView
} from './model-distribution'

interface ModelMeterEntry extends MeterItem {
  item: ModelDistributionItem
}

const props = withDefaults(defineProps<{
  title?: string
  modelStats: ModelStat[]
  costStats: CostStats | null
  metric: ModelDistributionMetric
  loading: boolean
  errorText?: string | null
  initialView?: ModelDistributionView
  availableViews?: ModelDistributionView[]
  showProvider?: boolean
  storageKey?: string | null
  usageChart?: 'meter' | 'donut'
}>(), {
  showProvider: true,
  storageKey: MODEL_DISTRIBUTION_VIEW_STORAGE_KEY,
  usageChart: 'meter'
})

const { t } = useI18n()

const ALL_VIEWS: ModelDistributionView[] = ['usage', 'cost', 'latency', 'detail']
const allowedViews = computed<ModelDistributionView[]>(() =>
  props.availableViews?.length ? props.availableViews : ALL_VIEWS
)

function resolveValidView(candidate: ModelDistributionView | null | undefined): ModelDistributionView {
  const allowed = allowedViews.value
  if (candidate && allowed.includes(candidate)) return candidate
  return allowed[0] ?? 'usage'
}

function readInitialView(): ModelDistributionView {
  if (props.initialView) return resolveValidView(props.initialView)
  if (!props.storageKey) return allowedViews.value[0] ?? 'usage'
  try {
    return resolveValidView(parseStoredDistributionView(localStorage.getItem(props.storageKey)))
  } catch {
    return allowedViews.value[0] ?? 'usage'
  }
}

const viewMode = ref<ModelDistributionView>(readInitialView())

watch(allowedViews, (allowed) => {
  if (!allowed.includes(viewMode.value)) {
    viewMode.value = allowed[0] ?? 'usage'
  }
})

watch(viewMode, (next) => {
  if (!props.storageKey) return
  try {
    localStorage.setItem(props.storageKey, next)
  } catch {
    // Ignore storage quota or SSR absence
  }
})

const allViewOptions = computed<Array<{ label: string; value: ModelDistributionView }>>(() => [
  { label: t('dashboard.tabUsage'), value: 'usage' },
  { label: t('dashboard.tabCost'), value: 'cost' },
  { label: t('dashboard.tabLatency'), value: 'latency' },
  { label: t('dashboard.tabDetail'), value: 'detail' }
])

const viewOptions = computed(() =>
  allViewOptions.value.filter(option => allowedViews.value.includes(option.value))
)

const paletteColors = chartPalette.map(color => color.line)

const items = computed(() =>
  buildModelDistributionItems(props.modelStats, props.costStats, props.metric, paletteColors)
)

const costItems = computed(() => buildModelCostItems(props.costStats, paletteColors))
const unpricedModelCount = computed(() => props.costStats?.unpricedModels?.length || 0)
const latencyItems = computed(() => buildModelLatencyItems(props.modelStats, paletteColors))

const meterItems = computed<ModelMeterEntry[]>(() =>
  items.value.map(item => ({
    label: item.model,
    value: item.share,
    color: item.color,
    item
  }))
)

const usageTotalValue = computed(() => items.value.reduce((sum, item) => sum + item.value, 0))
const usageTotalLabel = computed(() =>
  props.metric === 'requests' ? formatNumber(usageTotalValue.value) : formatTokenNumber(usageTotalValue.value)
)

function asMeterEntries(value: MeterItem[]): ModelMeterEntry[] {
  return value as ModelMeterEntry[]
}

function formatPrimaryMetric(item: ModelDistributionItem): string {
  return props.metric === 'requests'
    ? formatNumber(item.requestCount)
    : formatTokenNumber(item.totalTokens)
}

function formatSecondaryMetric(item: ModelDistributionItem): string {
  return props.metric === 'requests'
    ? `${formatTokenNumber(item.totalTokens)} Tokens`
    : `${formatNumber(item.requestCount)} ${t('dashboard.requests')}`
}

function formatLatency(ms: number): string {
  if (!ms || ms <= 0) return '—'
  return `${formatResponseTime(ms)}${ms >= 1000 ? 's' : 'ms'}`
}

function truncateLabel(name: string, maxLength = 24): string {
  return name.length > maxLength ? name.slice(0, maxLength) + '…' : name
}

const tooltipBase = {
  renderMode: 'richText',
  backgroundColor: neutralScale[0],
  borderColor: neutralScale[200],
  textStyle: { color: neutralScale[800], fontSize: 12 }
}

const usageDonutOption = computed(() => {
  if (!items.value.length) return undefined
  return {
    color: items.value.map(item => item.color),
    tooltip: {
      ...tooltipBase,
      trigger: 'item',
      confine: true,
      formatter: (params: { dataIndex: number }) => {
        const entry = items.value[params.dataIndex]
        if (!entry) return ''
        const meta = props.showProvider
          ? (entry.providerName || t('dashboard.unknownProvider'))
          : formatSecondaryMetric(entry)
        return `${entry.model}\n${formatPrimaryMetric(entry)} (${formatPercentage(entry.share)}%)\n${meta}`
      }
    },
    series: [{
      type: 'pie',
      radius: ['62%', '84%'],
      center: ['50%', '50%'],
      itemStyle: { borderRadius: 4, borderColor: neutralScale[0], borderWidth: 2 },
      label: { show: false },
      emphasis: { scaleSize: 4 },
      data: items.value.map(item => ({ name: item.model, value: item.value }))
    }]
  }
})

const costPieOption = computed(() => {
  if (!costItems.value.length) return undefined
  return {
    color: costItems.value.map(item => item.color),
    tooltip: {
      ...tooltipBase,
      trigger: 'item',
      formatter: (params: { dataIndex: number }) => {
        const entry = costItems.value[params.dataIndex]
        if (!entry) return ''
        return `${entry.model}\n$${formatModelCost(entry.cost)} (${formatPercentage(entry.share)}%)\n${t('dashboard.input')}: ${formatTokenNumber(entry.promptTokens)} / ${t('dashboard.output')}: ${formatTokenNumber(entry.completionTokens)} / ${t('dashboard.cachedTokens')}: ${formatTokenNumber(entry.cachedTokens)}`
      }
    },
    legend: {
      type: 'scroll',
      bottom: 4,
      textStyle: { color: neutralScale[700], fontSize: 11 },
      formatter: (name: string) => truncateLabel(name)
    },
    series: [{
      type: 'pie',
      radius: ['42%', '63%'],
      center: ['50%', '44%'],
      itemStyle: { borderRadius: 3, borderColor: neutralScale[0], borderWidth: 2 },
      label: { show: false, position: 'center' },
      emphasis: { label: { show: true, fontSize: 14, fontWeight: 600, color: brandScale[700], formatter: '{d}%' } },
      data: costItems.value.map(item => ({ name: item.model, value: item.cost }))
    }]
  }
})

const latencyBarChartHeight = computed(() => Math.max(252, latencyItems.value.length * 32 + 36))

const latencyBarOption = computed(() => {
  if (!latencyItems.value.length) return undefined
  const ordered = [...latencyItems.value].reverse()
  return {
    tooltip: {
      ...tooltipBase,
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: Array<{ dataIndex: number }> | { dataIndex: number }) => {
        const first = Array.isArray(params) ? params[0] : params
        const entry = first ? ordered[first.dataIndex] : undefined
        if (!entry) return ''
        const provider = entry.providerName || t('dashboard.unknownProvider')
        return `${entry.model}\n${provider}\n${t('dashboard.colAvgLatency')}: ${formatLatency(entry.avgResponseTime)}\n${t('dashboard.requestCount')}: ${formatNumber(entry.requestCount)} · ${t('dashboard.tokenMetric')}: ${formatTokenNumber(entry.totalTokens)}`
      }
    },
    grid: { left: 12, right: 76, top: 12, bottom: 16, containLabel: true },
    xAxis: {
      type: 'value',
      axisLabel: {
        color: neutralScale[700],
        fontSize: 11,
        formatter: (value: number) => formatLatency(value)
      },
      splitLine: { lineStyle: { color: neutralScale[200] } }
    },
    yAxis: {
      type: 'category',
      data: ordered.map(item => truncateLabel(item.model)),
      axisLine: { lineStyle: { color: neutralScale[200] } },
      axisTick: { show: false },
      axisLabel: { color: neutralScale[700], fontSize: 11 }
    },
    series: [{
      type: 'bar',
      barMaxWidth: 18,
      data: ordered.map(item => ({
        value: item.avgResponseTime,
        itemStyle: { color: item.color, borderRadius: [0, 4, 4, 0] }
      })),
      label: {
        show: true,
        position: 'right',
        color: neutralScale[700],
        fontSize: 11,
        formatter: (params: { dataIndex: number }) => {
          const entry = ordered[params.dataIndex]
          return entry ? formatLatency(entry.avgResponseTime) : ''
        }
      }
    }]
  }
})
</script>

<style scoped>
.model-distribution-panel {
  min-width: 0;
}

.dashboard-chart,
.dashboard-chart-state {
  min-width: 0;
  height: 252px;
}

.dashboard-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 20px 8px;
  color: var(--color-muted);
  font-size: 13px;
  text-align: center;
}

.model-mono {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.model-meter-wrap {
  padding-top: 6px;
}

.model-donut-layout {
  display: grid;
  grid-template-columns: 176px minmax(0, 1fr);
  align-items: center;
  gap: 20px;
  padding: 8px 4px;
}

.model-donut-chart {
  position: relative;
  width: 176px;
  height: 176px;
  flex: none;
}

.model-donut-canvas {
  width: 100%;
  height: 100%;
}

.model-donut-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  pointer-events: none;
  text-align: center;
}

.model-donut-center strong {
  font-size: 18px;
  font-weight: 600;
  line-height: 1.15;
  color: var(--color-ink);
}

.model-donut-center span {
  font-size: 11px;
  color: var(--color-muted);
}

.model-donut-legend {
  margin: 0;
}

.model-meter-legend {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}

.model-meter-legend__item {
  display: grid;
  gap: 4px;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.model-meter-legend__head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.model-meter-legend__dot,
.model-table-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 999px;
}

.model-meter-legend__model {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink);
}

.model-meter-legend__share {
  flex: none;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-ink);
}

.model-meter-legend__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  font-size: 11px;
  color: var(--color-muted);
}

.model-meter-legend__provider {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-meter-legend__stats {
  flex: none;
}

.model-distribution-note {
  margin: 6px 0 0;
  color: var(--color-muted);
  font-size: 12px;
  text-align: center;
}

.model-table-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.model-table-name__text {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.model-table-name__text strong,
.model-table-name__text span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-table-name__text span {
  font-size: 11px;
  color: var(--color-muted);
}

.model-share-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 120px;
}

.model-share-bar {
  flex: 1;
  height: 6px;
}

@media (max-width: 640px) {
  .model-donut-layout {
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
    gap: 14px;
  }

  .model-donut-legend {
    width: 100%;
  }
}

@media (max-width: 480px) {
  .dashboard-chart,
  .dashboard-chart-state {
    height: 218px;
  }

  .model-meter-legend {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
