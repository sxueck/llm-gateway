<template>
  <div class="traffic-analysis-view">
    <PageHeader eyebrow="MONITORING" :title="t('trafficAnalysis.title')" :subtitle="t('trafficAnalysis.subtitle')" />
    <Panel class="traffic-panel" :aria-busy="loading">
      <template #title>
        <Tag
          v-if="data?.region"
          severity="info"
          :value="`${t('trafficAnalysis.regionLabel')}: ${data.region}`"
        />
        <Tag v-else severity="secondary" :value="t('trafficAnalysis.noRegion')" />
      </template>
      <template #actions>
        <div class="overlay-toggle">
          <Checkbox v-model="overlayMode" input-id="traffic-overlay" binary />
          <label for="traffic-overlay">{{ t('trafficAnalysis.overlayMode') }}</label>
        </div>
        <Select
          v-if="overlayMode"
          v-model="overlayDayOffset"
          :options="overlayDayOptions"
          option-label="label"
          option-value="value"
          :aria-label="t('trafficAnalysis.overlayMode')"
          size="small"
          class="overlay-day-select"
          :loading="overlayLoading"
        />
        <Button size="small" severity="secondary" variant="outlined" class="traffic-refresh" :disabled="loading || latencyLoading" @click="refresh">
          <span v-if="loading" class="traffic-spinner" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          <span>{{ t('common.refresh') }}</span>
        </Button>
      </template>

      <Message v-if="data?.dataQuality === 'insufficient'" severity="warn">
        {{ t('trafficAnalysis.dataInsufficient') }}
      </Message>
      <Message v-else-if="data?.dataQuality === 'low'" severity="info">
        {{ t('trafficAnalysis.dataLow') }}
      </Message>

      <StatsStrip v-if="data && !loading" class="traffic-stats">
        <div v-for="stat in summaryStats" :key="stat.label" class="traffic-stat">
          <dt><span v-tooltip="stat.tip" class="stat-label-hint">{{ stat.label }}</span></dt>
          <dd :style="stat.style">
            {{ stat.value }} <small v-if="stat.suffix">{{ stat.suffix }}</small>
          </dd>
        </div>
      </StatsStrip>

      <div v-if="loading" role="status" :aria-label="t('common.loading')">
        <Skeleton :height="`${chartHeight}px`" />
      </div>
      <Message v-else-if="error" severity="error">
        <strong>{{ t('common.error') }}</strong>
        <div>{{ error }}</div>
      </Message>
      <VChart
        v-else-if="chartOption"
        :option="chartOption"
        class="traffic-chart"
        :style="{ height: chartHeight + 'px' }"
        autoresize
      />
    </Panel>

    <Panel class="traffic-panel" :aria-busy="latencyLoading">
      <template #title>
        <span>{{ t('trafficAnalysis.latencyDistribution') }}</span>
        <span class="chart-header-note">({{ t('trafficAnalysis.latencyNote') }})</span>
      </template>
      <template #actions>
        <Select
          v-model="selectedLatencyModel"
          :options="latencyModelOptions"
          option-label="label"
          option-value="value"
          show-clear
          size="small"
          class="latency-model-select"
          :placeholder="t('trafficAnalysis.selectModel')"
          :aria-label="t('trafficAnalysis.selectModel')"
        />
      </template>
      <div v-if="latencyLoading" class="trend-loading" role="status" :aria-label="t('common.loading')">
        <ProgressSpinner class="trend-spinner" aria-hidden="true" />
      </div>
      <Message v-else-if="latencyError" severity="error">{{ latencyError }}</Message>
      <div v-else-if="filteredLatencyData.length > 0" class="trend-chart-container">
        <VChart :option="latencyDistributionOption" :autoresize="true" class="trend-chart" />
      </div>
      <Empty v-else :description="t('trafficAnalysis.noLatencyData')" :show-icon="false" />
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import PageHeader from '@/components/PageHeader.vue';
import Panel from '@/components/ui/Panel.vue';
import StatsStrip from '@/components/ui/StatsStrip.vue';
import { Empty } from '@/components/ui/empty';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import Message from 'primevue/message';
import ProgressSpinner from 'primevue/progressspinner';
import Select from 'primevue/select';
import Skeleton from 'primevue/skeleton';
import Tag from 'primevue/tag';
import Tooltip from 'primevue/tooltip';
import { RefreshCw } from 'lucide-vue-next';
import VChart from '@/components/ui/chart-component';
import { configApi, type TrafficAnalysisResponse, type TrafficAnalysisHistoryDayResponse, type ModelResponseTimeStat } from '@/api/config';
import { formatResponseTime } from '@/utils/format';
import { useDebouncedWindowSize } from '@/composables/useDebouncedWindowSize';
import { CHART_LINE_COLORS, neutralScale, warningColor, withAlpha } from '@/styles/color-tokens';

const { t, locale } = useI18n();
const vTooltip = Tooltip;

const loading = ref(false);
const error = ref<string | null>(null);
const data = ref<TrafficAnalysisResponse | null>(null);
const { windowWidth } = useDebouncedWindowSize();
const overlayMode = ref(false);
const overlayDayOffset = ref(0);
const overlayDayData = ref<TrafficAnalysisHistoryDayResponse | null>(null);
const overlayLoading = ref(false);

const chartHeight = computed(() => (windowWidth.value < 640 ? 260 : 380));

const latencyLoading = ref(false);
const latencyError = ref<string | null>(null);
const latencyData = ref<ModelResponseTimeStat[]>([]);
const selectedLatencyModel = ref<string | null>(null);

const latencyModelOptions = computed(() => {
  const seen = new Set<string>();
  const options: { label: string; value: string }[] = [];
  for (const item of latencyData.value) {
    if (!item.model) continue;
    if (seen.has(item.model)) continue;
    seen.add(item.model);
    options.push({ label: item.model, value: item.model });
  }
  return options;
});

const filteredLatencyData = computed(() => {
  if (!selectedLatencyModel.value) return latencyData.value;
  return latencyData.value.filter(item => item.model === selectedLatencyModel.value);
});

const [ACTUAL_LINE, PREDICTED_LINE, OVERLAY_ACTUAL_LINE, OVERLAY_PREDICTED_LINE] = CHART_LINE_COLORS;

// 图表坐标轴跟随网关时区（后端随响应返回）；未加载时回退默认值。
function displayTimeZone(): string {
  return data.value?.timezone || 'Asia/Shanghai';
}

function formatHour(ts: number): string {
  return new Date(ts).toLocaleTimeString(locale.value, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: displayTimeZone(),
  });
}

function formatTimestampLocal(ts: number): string {
  return new Date(ts).toLocaleString(locale.value, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: displayTimeZone(),
  });
}

const accuracyText = computed(() => {
  if (!data.value?.accuracy) return '-';
  return (data.value.accuracy.r2 * 100).toFixed(1) + '%';
});

const wapeText = computed(() => {
  if (!data.value?.accuracy) return '-';
  return data.value.accuracy.wape.toFixed(1) + '%';
});

const accuracyColor = computed(() => {
  if (!data.value?.accuracy) return {};
  const r2 = data.value.accuracy.r2;
  if (r2 >= 0.8) return { color: 'var(--color-brand-700)' };
  if (r2 >= 0.5) return { color: 'var(--color-warning)' };
  return { color: 'var(--color-error)' };
});

const summaryStats = computed(() => {
  if (!data.value) return [];
  return [
    { label: t('trafficAnalysis.availableDays'), tip: t('trafficAnalysis.availableDaysTip'), value: data.value.availableDays, suffix: t('trafficAnalysis.daysSuffix') },
    { label: t('trafficAnalysis.trainingSamples'), tip: t('trafficAnalysis.trainingSamplesTip'), value: data.value.modelInfo.trainingSamples },
    { label: t('trafficAnalysis.predictionAccuracy'), tip: t('trafficAnalysis.predictionAccuracyTip'), value: accuracyText.value, style: accuracyColor.value },
    { label: t('trafficAnalysis.wape'), tip: t('trafficAnalysis.wapeTip'), value: wapeText.value },
  ];
});

const overlayDayOptions = computed(() => {
  const opts: { label: string; value: number }[] = [];
  const maxDays = Math.min(6, data.value?.availableDays ?? 0);
  for (let i = 0; i <= maxDays; i++) {
    opts.push({ label: i === 0 ? t('trafficAnalysis.today') : t('trafficAnalysis.daysAgo', { n: i }), value: i });
  }
  return opts;
});

async function fetchOverlayDay() {
  if (!overlayMode.value) return;
  overlayLoading.value = true;
  try {
    overlayDayData.value = await configApi.getTrafficAnalysisHistoryDay(overlayDayOffset.value);
  } catch {
    overlayDayData.value = null;
  } finally {
    overlayLoading.value = false;
  }
}

watch([overlayMode, overlayDayOffset], () => {
  if (overlayMode.value) fetchOverlayDay();
  else overlayDayData.value = null;
});

const chartOption = computed(() => {
  if (!data.value) return null;

  const { actual, prediction, peaks } = data.value;
  const nowMs = Date.now();

  const actualData = actual.map(p => [p.timestamp, p.count]);
  const predData = prediction.map(p => [p.timestamp, p.predictedCount]);

  const markAreas = peaks.map(peak => [
    { xAxis: peak.startTimestamp, itemStyle: { color: withAlpha(warningColor.base, 0.15) } },
    { xAxis: peak.endTimestamp + 3600000 },
  ]);

  const isSmall = windowWidth.value < 640;

  const legendData = [t('trafficAnalysis.actualSeries'), t('trafficAnalysis.predictedSeries')];
  const series: any[] = [
    {
      name: t('trafficAnalysis.actualSeries'),
      type: 'line',
      data: actualData,
      smooth: true,
      symbol: 'none',
      lineStyle: { color: ACTUAL_LINE, width: 2, type: 'solid' },
      itemStyle: { color: ACTUAL_LINE },
      markLine: {
        silent: true,
        symbol: 'none',
        lineStyle: { color: neutralScale[500], type: 'dashed', width: 1 },
        data: [{ xAxis: Math.floor(nowMs / 3600000) * 3600000, name: 'now' }],
        label: { show: false },
      },
    },
    {
      name: t('trafficAnalysis.predictedSeries'),
      type: 'line',
      data: predData,
      smooth: true,
      symbol: 'none',
      lineStyle: { color: PREDICTED_LINE, width: 2, type: 'dashed' },
      itemStyle: { color: PREDICTED_LINE },
      markArea: markAreas.length > 0 ? {
        silent: true,
        data: markAreas,
      } : undefined,
    },
  ];

  if (overlayMode.value && overlayDayData.value) {
    const histActual = overlayDayData.value.actual.map(p => [p.timestamp, p.count]);
    const histPred = overlayDayData.value.predicted.map(p => [p.timestamp, p.predictedCount]);
    const histActualName = t('trafficAnalysis.overlayActual', { day: overlayDayOffset.value });
    const histPredName = t('trafficAnalysis.overlayPredicted', { day: overlayDayOffset.value });
    legendData.push(histActualName, histPredName);
    series.push(
      {
        name: histActualName,
        type: 'line',
        data: histActual,
        smooth: true,
        symbol: 'none',
        lineStyle: { color: OVERLAY_ACTUAL_LINE, width: 2, type: 'solid' },
        itemStyle: { color: OVERLAY_ACTUAL_LINE },
      },
      {
        name: histPredName,
        type: 'line',
        data: histPred,
        smooth: true,
        symbol: 'none',
        lineStyle: { color: OVERLAY_PREDICTED_LINE, width: 2, type: 'dashed' },
        itemStyle: { color: OVERLAY_PREDICTED_LINE },
      },
    );
  }

  return {
    tooltip: {
      trigger: 'axis',
      formatter: (params: any[]) => {
        const ts = params[0]?.value?.[0];
        if (!ts) return '';
        const lines = params.map((p: any) => {
          const val = Math.round(p.value?.[1] ?? 0);
          return `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${p.color};margin-right:6px;"></span>${p.seriesName}: <strong>${val}</strong>`;
        });
        return `<div style="font-size:13px;">${formatTimestampLocal(ts)}<br>${lines.join('<br>')}</div>`;
      },
    },
    legend: {
      data: legendData,
      bottom: 4,
      itemWidth: isSmall ? 16 : 20,
      textStyle: { fontSize: isSmall ? 11 : 13 },
    },
    grid: { left: 50, right: 20, top: 20, bottom: 48 },
    xAxis: {
      type: 'time',
      axisLabel: {
        fontSize: isSmall ? 10 : 12,
        formatter: (val: number) => formatHour(val),
      },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      axisLabel: { fontSize: isSmall ? 10 : 12 },
    },
    series,
  };
});

const latencyDistributionOption = computed(() => {
  if (!filteredLatencyData.value || filteredLatencyData.value.length === 0) {
    return {};
  }

  const isMobile = windowWidth.value < 640;

  const scatterData = filteredLatencyData.value.map(item => [
    item.created_at,
    item.response_time,
    item.model,
  ]);

  return {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      backgroundColor: withAlpha(neutralScale[0], 0.95),
      borderColor: neutralScale[200],
      borderWidth: 1,
      extraCssText: 'backdrop-filter: blur(8px);',
      textStyle: {
        color: neutralScale[800],
        fontSize: isMobile ? 11 : 13,
      },
      formatter: (params: any) => {
        const [time, duration, model] = params.data;
        const date = new Date(time);
        const timeStr = `${date.getHours()}:${date.getMinutes().toString().padStart(2, '0')}:${date.getSeconds().toString().padStart(2, '0')}`;
        return `<div style="font-weight: 600; color: var(--color-neutral-900);">${model}</div>
                <div style="margin-top: 4px; color: var(--color-neutral-700);">
                  ${t('common.time')}: ${timeStr}<br/>
                  ${t('trafficAnalysis.latency')}: ${duration >= 1000 ? (duration / 1000).toFixed(2) + 's' : formatResponseTime(duration) + 'ms'}
                </div>`;
      },
    },
    grid: {
      left: isMobile ? '2%' : '4%',
      right: isMobile ? '4%' : '4%',
      bottom: isMobile ? '3%' : '8%',
      top: isMobile ? 30 : 40,
      containLabel: true,
    },
    xAxis: {
      type: 'time',
      boundaryGap: false,
      axisLine: {
        lineStyle: {
          color: neutralScale[200],
          width: 1,
        },
      },
      axisLabel: {
        color: neutralScale[500],
        fontSize: isMobile ? 10 : 12,
        formatter: (value: number) => {
          const date = new Date(value);
          return `${date.getHours()}:${date.getMinutes().toString().padStart(2, '0')}`;
        },
      },
      splitLine: {
        show: false,
      },
    },
    yAxis: {
      type: 'value',
      name: t('trafficAnalysis.latency'),
      nameTextStyle: {
        color: neutralScale[500],
        align: 'right',
        padding: [0, 0, 0, 6],
      },
      axisLine: {
        show: true,
      },
      axisTick: {
        show: false,
      },
      axisLabel: {
        show: false,
      },
      splitLine: {
        lineStyle: {
          color: neutralScale[100],
          width: 1,
          type: 'dashed',
        },
      },
    },
    series: [
      {
        name: t('common.responseTime'),
        type: 'scatter',
        symbolSize: isMobile ? 5 : 8,
        itemStyle: {
          color: (params: any) => {
            const modelName = params.data[2] as string;
            let hash = 0;
            for (let i = 0; i < modelName.length; i++) {
              hash = modelName.charCodeAt(i) + ((hash << 5) - hash);
            }
            return CHART_LINE_COLORS[Math.abs(hash) % CHART_LINE_COLORS.length];
          },
          opacity: 0.6,
          borderColor: neutralScale[0],
          borderWidth: 1,
        },
        emphasis: {
          focus: 'series',
          itemStyle: {
            opacity: 1,
            borderWidth: 2,
          },
        },
        data: scatterData,
      },
    ],
  };
});

async function loadTraffic() {
  loading.value = true;
  error.value = null;
  try {
    data.value = await configApi.getTrafficAnalysis();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : t('common.error');
  } finally {
    loading.value = false;
  }
}

async function loadLatency() {
  latencyLoading.value = true;
  latencyError.value = null;
  try {
    const { samples } = await configApi.getModelLatency();
    latencyData.value = samples;
  } catch (cause) {
    latencyError.value = cause instanceof Error ? cause.message : t('common.error');
  } finally {
    latencyLoading.value = false;
  }
}

function refresh() {
  void loadTraffic();
  void loadLatency();
}

onMounted(() => {
  refresh();
});
</script>

<style scoped>
.traffic-analysis-view {
  min-width: 0;
  padding-bottom: var(--space-2xl);
}

.traffic-panel :deep(.panel__head) {
  flex-wrap: wrap;
  padding-block: var(--space-sm);
}

.traffic-panel :deep(.panel__title) {
  flex-wrap: wrap;
}

.traffic-panel > .p-message:not(:last-child),
.traffic-panel > .traffic-stats {
  margin-bottom: var(--space-lg);
}

.overlay-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
}

.overlay-toggle label {
  cursor: pointer;
}

.overlay-day-select {
  width: 110px;
}

.traffic-stat {
  padding: var(--space-md);
}

.traffic-stat dt {
  color: var(--color-muted);
  font-size: 12px;
}

.traffic-stat dd {
  margin: var(--space-xs) 0 0;
  color: var(--color-ink);
  font-size: 20px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.traffic-stat small {
  font-size: 12px;
  font-weight: 400;
}

.stat-label-hint {
  border-bottom: 1px dashed currentColor;
  cursor: help;
}

.chart-header-note {
  color: var(--color-muted);
  font-size: 12px;
  font-weight: 400;
}

.latency-model-select {
  width: 220px;
}

.trend-loading {
  display: grid;
  place-items: center;
  height: 300px;
}

.trend-spinner {
  width: 40px;
  height: 40px;
}

.traffic-refresh { flex: none; white-space: nowrap; }

.traffic-spinner {
  width: 14px;
  height: 14px;
  border: 2px solid currentColor;
  border-inline-end-color: transparent;
  border-radius: 50%;
  animation: traffic-spin 0.8s linear infinite;
}

@keyframes traffic-spin { to { transform: rotate(360deg); } }

.traffic-chart,
.trend-chart-container {
  width: 100%;
  min-width: 0;
  overflow: hidden;
}

.trend-chart-container { height: 340px; }

.trend-chart {
  width: 100%;
  height: 100%;
}

@media (max-width: 640px) {
  .latency-model-select {
    width: 160px;
  }

  .trend-chart-container {
    height: 260px;
  }
}
</style>
