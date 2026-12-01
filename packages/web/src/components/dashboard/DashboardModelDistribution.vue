<template>
  <Panel :title="t('dashboard.modelDistribution')" class="model-distribution-panel">
    <template #actions>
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
                  <span class="model-meter-legend__provider" :title="entry.item.providerName || t('dashboard.unknownProvider')">
                    {{ entry.item.providerName || t('dashboard.unknownProvider') }}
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
        table-style="min-width: 38rem"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('dashboard.modelDistribution') } }"
      >
        <Column field="model" :header="t('dashboard.colModel')" sortable>
          <template #body="{ data }">
            <div class="model-table-name">
              <span class="model-table-dot" :style="{ backgroundColor: data.color }" aria-hidden="true" />
              <div class="model-table-name__text">
                <strong class="model-mono" :title="data.model">{{ data.model }}</strong>
                <span :title="data.providerName || t('dashboard.unknownProvider')">{{ data.providerName || t('dashboard.unknownProvider') }}</span>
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
        <Column field="avgResponseTime" :header="t('dashboard.colAvgLatency')" sortable>
          <template #body="{ data }">
            <span class="model-mono">{{ formatLatency(data.avgResponseTime) }}</span>
          </template>
        </Column>
        <Column field="cost" :header="t('dashboard.colEstCost')" sortable>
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

const props = defineProps<{
  modelStats: ModelStat[]
  costStats: CostStats | null
  metric: ModelDistributionMetric
  loading: boolean
  errorText?: string | null
  initialView?: ModelDistributionView
}>()

const { t } = useI18n()

function readInitialView(): ModelDistributionView {
  if (props.initialView) return props.initialView
  try {
    return parseStoredDistributionView(localStorage.getItem(MODEL_DISTRIBUTION_VIEW_STORAGE_KEY))
  } catch {
    return 'usage'
  }
}

const viewMode = ref<ModelDistributionView>(readInitialView())

watch(viewMode, (next) => {
  try {
    localStorage.setItem(MODEL_DISTRIBUTION_VIEW_STORAGE_KEY, next)
  } catch {
    // Ignore storage quota or SSR absence
  }
})

const viewOptions = computed<Array<{ label: string; value: ModelDistributionView }>>(() => [
  { label: t('dashboard.tabUsage'), value: 'usage' },
  { label: t('dashboard.tabCost'), value: 'cost' },
  { label: t('dashboard.tabLatency'), value: 'latency' },
  { label: t('dashboard.tabDetail'), value: 'detail' }
])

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

function asMeterEntries(value: MeterItem[]): ModelMeterEntry[] {
  return value as ModelMeterEntry[]
}

function formatPrimaryMetric(item: ModelDistributionItem): string {
  return props.metric === 'requests'
    ? formatNumber(item.requestCount)
    : formatTokenNumber(item.totalTokens)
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
