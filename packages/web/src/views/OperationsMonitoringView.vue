<template>
  <div class="ops-monitoring-container">
    <PageHeader
      class="ops-page-header"
      eyebrow="MONITORING"
      :title="t('operationsMonitoring.title')"
      :subtitle="t('operationsMonitoring.subtitle')"
    >
      <template #actions>
        <div class="page-actions">
          <SelectButton
            v-model="period"
            :options="periodOptions"
            option-label="label"
            option-value="value"
            :allow-empty="false"
            :aria-label="t('operationsMonitoring.window.range')"
          />
          <Button severity="secondary" @click="refresh()" :disabled="loading">
            <span v-if="loading" class="ui-button-spinner" aria-hidden="true" />
            <template v-else><RefreshOutline :size="16" aria-hidden="true" /></template>
            {{ t('common.refresh') }}
          </Button>
        </div>
      </template>
    </PageHeader>

    <!-- Metadata and coverage use the same pinned window as the tables. -->
    <div v-if="overview" class="window-info-bar">
      <span class="window-info-item">
        {{ t("operationsMonitoring.window.range") }}:
        <strong>{{ formatShanghaiTime(overview.window.startTime) }} ~ {{ formatShanghaiTime(overview.window.endTime) }}</strong>
        <span class="muted">{{ overview.window.timezone }}</span>
      </span>
      <Tag severity="warn">{{ t("operationsMonitoring.window.samplingNote") }}</Tag>
      <span class="window-info-item">
        {{ t("operationsMonitoring.window.updated") }}:
        <strong>{{ formatShanghaiDateTime(overview.updatedAt) }}</strong>
      </span>
      <Tag v-if="coverage?.exact" severity="success">{{ t("operationsMonitoring.coverage.exact") }}</Tag>
    </div>

    <Message v-if="coverage && !coverage.exact" severity="warn" class="coverage-alert">
      <template #icon><TriangleAlert :size="16" aria-hidden="true" /></template>
      {{ t("operationsMonitoring.coverage.gapWarning") }}
      <template v-if="coverage.gaps.length > 0">
        {{ t("operationsMonitoring.coverage.gapCount", { count: coverage.gaps.length }) }}
      </template>
      <div class="coverage-detail">
        {{ t("operationsMonitoring.coverage.detailSince") }}
        {{ formatShanghaiDateTime(coverage.detailStart) }}
        <template v-if="coverage.hourlyFrom && coverage.hourlyTo">
          · {{ t("operationsMonitoring.coverage.hourlyRange") }}
          {{ formatShanghaiTime(coverage.hourlyFrom) }} ~ {{ formatShanghaiTime(coverage.hourlyTo) }}
        </template>
      </div>
    </Message>
    <Message v-if="overview && !loading && overview.metrics.requestCount === 0" severity="info" class="coverage-alert">
      <template #icon><InformationCircleOutline :size="16" aria-hidden="true" /></template>
      {{ t("operationsMonitoring.empty.zeroRequests") }}
    </Message>

    <Panel class="filter-card">
      <div class="filter-row">
        <div v-for="filter in filterControls" :key="filter.dim" class="filter-item">
          <label :for="`ops-filter-${filter.dim}`" class="filter-label">{{ filter.label }}</label>
          <AutoComplete
            v-model="filterDrafts[filter.dim]"
            :input-id="`ops-filter-${filter.dim}`"
            :suggestions="filter.suggestions"
            option-label="label"
            data-key="value"
            :placeholder="filter.placeholder"
            :empty-search-message="t('common.noData')"
            :delay="0"
            dropdown
            show-clear
            fluid
            :pt="{
              option: { onMousedown: (event: MouseEvent) => event.preventDefault() },
              dropdown: { 'aria-label': filter.label },
            }"
            @complete="handleFilterComplete(filter.dim, $event)"
            @option-select="selectFilter(filter.dim, $event.value)"
            @clear="selectFilter(filter.dim, null)"
            @blur="restoreFilterDraft(filter.dim)"
          >
            <template #clearicon="{ clearCallback }">
              <button
                class="p-autocomplete-clear-icon clear-filter"
                :aria-label="t('common.clear')"
                type="button"
                @mousedown.prevent
                @click="clearCallback"
              ><CloseOutline :size="14" aria-hidden="true" /></button>
            </template>
          </AutoComplete>
        </div>
        <Button severity="secondary" :disabled="!hasActiveFilters" @click="clearFilters">
          <CloseOutline :size="16" aria-hidden="true" />
          {{ t("operationsMonitoring.filters.clear") }}
        </Button>
      </div>
    </Panel>

    <Panel flush class="tabs-card">
      <Tabs v-model:value="activeTab" lazy scrollable class="ops-tabs">
        <TabList>
          <Tab value="overview" class="overview-tab">{{ t("operationsMonitoring.tabs.overview") }}</Tab>
          <Tab v-for="dim in DIMENSIONS" :key="dim" :value="dim">{{ dimensionLabels[dim] }}</Tab>
          <Tab v-if="!dashboardHideRequestSourceCard" value="requestSources">
            {{ t("operationsMonitoring.requestSource.tab") }}
          </Tab>
          <Tab value="agents">{{ t("operationsMonitoring.tabs.agents") }}</Tab>
        </TabList>
        <TabPanels class="ops-tab-panels">
          <TabPanel value="overview">
            <div v-if="loading" class="loading-container" role="status" :aria-label="t('common.loading')">
              <Skeleton v-for="row in 2" :key="row" height="96px" />
              <Skeleton height="340px" />
            </div>
            <template v-else-if="overview">
              <StatsStrip>
                <div v-for="card in metricCards" :key="card.key" class="summary-card">
                  <dt class="summary-header">
                    {{ card.label }}
                    <InformationCircleOutline v-if="card.tip" v-tooltip="card.tip" :size="14" :aria-label="card.tip" />
                  </dt>
                  <dd class="summary-value">
                    {{ card.value }}<span v-if="card.unit" class="summary-unit">{{ card.unit }}</span>
                  </dd>
                  <dd v-if="card.sub" class="summary-sub">{{ card.sub }}</dd>
                </div>
              </StatsStrip>

              <Panel :title="t('operationsMonitoring.trend.title')" class="trend-card">
                <template #actions>
                  <span class="trend-legend-hint">
                    <span class="partial-dot" />
                    {{ t("operationsMonitoring.trend.partial") }}
                    <span class="gap-dot" />
                    {{ t("operationsMonitoring.trend.gap") }}
                  </span>
                  <span class="muted table-note">
                    {{ trend?.granularity === "hour" ? t("operationsMonitoring.period.last24h") : granularityDayLabel }}
                  </span>
                </template>
                <VChart v-if="hasTrendData" class="trend-chart" :option="trendChartOption" autoresize @click="handleTrendClick" />
                <Empty v-else :description="t('operationsMonitoring.trend.empty')" class="section-empty" />
              </Panel>

              <Panel v-for="ranking in rankings" :key="ranking.dim" :title="ranking.title" class="ranking-card">
                <template #actions>
                  <SelectButton
                    v-if="ranking.dim === 'model'"
                    :model-value="rankingSort"
                    :options="rankingSortOptions"
                    option-label="label"
                    option-value="value"
                    :allow-empty="false"
                    :aria-label="ranking.title"
                    size="small"
                    @update:model-value="handleRankingSortChange"
                  />
                  <Button variant="text" size="small" @click="goToTab(ranking.dim)">
                    {{ t("operationsMonitoring.ranking.more") }}
                  </Button>
                </template>
                <div v-if="ranking.items.length === 0" class="ranking-empty">—</div>
                <button
                  v-for="item in ranking.items"
                  :key="item.id ?? '__unknown__'"
                  type="button"
                  class="ranking-row"
                  :disabled="ranking.dim === 'provider' && item.id === null"
                  @click="ranking.dim === 'model' ? setModelFilter(item.name) : setProviderFilter(item.id)"
                >
                  <span class="ranking-name" :title="item.name">{{ item.name }}</span>
                  <span class="ranking-metrics">
                    <span class="ranking-count">{{ formatCount(item.requestCount) }}</span>
                    <span
                      class="ranking-rate"
                      :class="{ 'ranking-rate-bad': item.successRate !== null && item.failureCount > 0 && item.successRate < 0.9 }"
                    >{{ formatSuccessRate(item.successRate) }}</span>
                  </span>
                </button>
              </Panel>
            </template>
          </TabPanel>

          <TabPanel v-for="dim in DIMENSIONS" :key="dim" :value="dim">
            <div class="dimension-toolbar">
              <IconField class="dimension-search">
                <InputIcon><SearchOutline :size="14" aria-hidden="true" /></InputIcon>
                <InputText
                  :model-value="dimStates[dim].search"
                  :placeholder="dimensionSearchLabels[dim]"
                  :aria-label="dimensionSearchLabels[dim]"
                  @update:model-value="handleDimensionSearch(dim, $event ?? '')"
                />
                <Button
                  v-if="dimStates[dim].search"
                  class="clear-search"
                  variant="text"
                  severity="secondary"
                  size="small"
                  :aria-label="t('common.clear')"
                  @click="handleDimensionSearch(dim, '')"
                ><CloseOutline :size="14" aria-hidden="true" /></Button>
              </IconField>
              <span class="muted table-note">{{ t("operationsMonitoring.window.samplingNote") }}</span>
            </div>
            <DataTable
              :value="dimStates[dim].items"
              :loading="dimStates[dim].loading"
              :data-key="dimensionRowKey"
              lazy
              paginator
              :first="(dimStates[dim].page - 1) * dimStates[dim].pageSize"
              :rows="dimStates[dim].pageSize"
              :total-records="dimStates[dim].total"
              :rows-per-page-options="[10, 20, 50, 100]"
              :sort-field="dimStates[dim].sortBy"
              :sort-order="dimensionSortOrder(dim)"
              removable-sort
              striped-rows
              scrollable
              scroll-height="560px"
              :class="{ 'dimension-table--empty': !dimStates[dim].items.length }"
              :table-style="dimStates[dim].items.length ? { minWidth: dim === 'virtualKey' ? '1280px' : '1500px' } : undefined"
              @page="handleDimensionPage(dim, $event)"
              @sort="handleDimensionSorter(dim, $event)"
            >
              <template #paginatorstart>
                <span class="muted table-note">{{ t("common.totalCount", { count: dimStates[dim].total }) }}</span>
              </template>
              <template #empty>
                <p class="dimension-empty">{{ t("operationsMonitoring.empty.noData") }}</p>
              </template>
              <Column
                v-for="column in dimensionColumns[dim]"
                :key="column.key"
                :field="column.key"
                :header="column.title"
                :sortable="column.sortable"
                :hidden="!dimStates[dim].items.length && column.key === 'actions'"
                :style="dimStates[dim].items.length ? { minWidth: `${column.width}px` } : undefined"
              >
                <template #body="{ data }"><div class="dimension-cell"><DimensionCell :content="column.render(data)" /></div></template>
              </Column>
            </DataTable>
          </TabPanel>

          <!-- Request sources share the period selector and pinned endTime. -->
          <TabPanel v-if="!dashboardHideRequestSourceCard" value="requestSources">
            <div v-if="requestSourcesLoading" class="loading-container" role="status" :aria-label="t('common.loading')">
              <Skeleton v-for="row in 2" :key="row" height="96px" />
              <Skeleton height="260px" />
            </div>
            <div v-else-if="requestSourceStats" class="source-content">
              <div class="source-grid">
                <div v-for="source in sourceSummaries" :key="source.kind" class="source-info-item">
                  <div class="source-label">{{ source.title }}</div>
                  <div class="source-value" :class="{ 'source-value-danger': source.kind === 'blocked' }">
                    {{ formatGeoLocation(source.entry?.geo) }}
                  </div>
                  <div class="source-sub">{{ source.entry?.ip || source.empty }}</div>
                  <div class="source-time">{{ source.entry?.timestamp ? formatSourceTime(source.entry.timestamp) : '---' }}</div>
                  <div v-if="source.kind === 'request'" class="source-client">
                    {{ t("operationsMonitoring.requestSource.client", { agent: source.entry?.userAgent || t("operationsMonitoring.requestSource.unknown") }) }}
                  </div>
                </div>
              </div>
              <div>
                <div class="source-table-header">
                  <div class="source-table-title">{{ t("operationsMonitoring.requestSource.recentTitle") }}</div>
                  <div class="source-table-desc">{{ t("operationsMonitoring.requestSource.recentDesc") }}</div>
                </div>
                <DataTable
                  v-if="requestSourceTableData.length > 0"
                  :value="requestSourceTableData"
                  data-key="ip"
                  size="small"
                  scrollable
                  :table-style="{ minWidth: '1100px' }"
                >
                  <Column :header="t('operationsMonitoring.requestSource.col.ip')" style="min-width: 220px">
                    <template #body="{ data }">
                      <div class="source-ip-cell">
                        <div class="source-ip-row">
                          <Button
                            class="ip-clickable"
                            variant="link"
                            :title="t('operationsMonitoring.requestSource.lookupHint')"
                            :disabled="(lookupLoadingIp === data.ip) || (!data.ip)"
                            @click="handleLookupIp(data.ip)">
                            <span v-if="lookupLoadingIp === data.ip" class="ui-button-spinner" aria-hidden="true" />
                            {{ data.ip || '-' }}
                          </Button>
                          <Tag :severity="data.type === 'blocked' ? 'danger' : 'success'">
                            {{ data.type === 'blocked' ? t('operationsMonitoring.requestSource.tag.blocked') : t('operationsMonitoring.requestSource.tag.normal') }}
                          </Tag>
                        </div>
                        <div class="muted table-note">
                          {{ data.type === 'blocked' ? t('operationsMonitoring.requestSource.blockedByPolicy') : t('operationsMonitoring.requestSource.recentCount', { n: data.count || 0 }) }}
                        </div>
                      </div>
                    </template>
                  </Column>
                  <Column :header="t('operationsMonitoring.requestSource.col.location')" style="min-width: 160px">
                    <template #body="{ data }">{{ data.geo?.locationZh || t('operationsMonitoring.requestSource.unknown') }}</template>
                  </Column>
                  <Column :header="t('operationsMonitoring.requestSource.col.isp')" style="min-width: 160px">
                    <template #body="{ data }">{{ data.geo?.ispZh || data.geo?.isp || '-' }}</template>
                  </Column>
                  <Column :header="t('operationsMonitoring.requestSource.col.lastSeen')" style="min-width: 160px">
                    <template #body="{ data }">{{ data.timestamp ? formatSourceTime(data.timestamp) : '-' }}</template>
                  </Column>
                  <Column :header="t('operationsMonitoring.requestSource.col.client')" style="min-width: 220px">
                    <template #body="{ data }">
                      <div v-if="data.userAgent" v-tooltip="data.userAgent" class="source-agent">
                        {{ data.userAgent.length > 60 ? `${data.userAgent.slice(0, 60)}...` : data.userAgent }}
                      </div>
                      <span v-else>{{ t('operationsMonitoring.requestSource.unknown') }}</span>
                    </template>
                  </Column>
                </DataTable>
                <Empty v-else :description="t('operationsMonitoring.requestSource.empty')" :show-icon="false" />
              </div>
            </div>
            <Empty v-else :description="t('operationsMonitoring.requestSource.empty')" :show-icon="false" class="section-empty" />
          </TabPanel>

          <TabPanel value="agents">
            <AgentMetricsPanel :period="period" :end-time="sampledAt ?? undefined" />
          </TabPanel>
        </TabPanels>
      </Tabs>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  reactive,
  computed,
  watch,
  onMounted,
  onBeforeUnmount,
  h,
  type VNode,
} from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import AutoComplete, { type AutoCompleteCompleteEvent } from "primevue/autocomplete";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable, { type DataTablePageEvent, type DataTableSortEvent } from "primevue/datatable";
import IconField from "primevue/iconfield";
import InputIcon from "primevue/inputicon";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import SelectButton from "primevue/selectbutton";
import Skeleton from "primevue/skeleton";
import Tab from "primevue/tab";
import TabList from "primevue/tablist";
import TabPanel from "primevue/tabpanel";
import TabPanels from "primevue/tabpanels";
import Tabs from "primevue/tabs";
import Tag from "primevue/tag";
import vTooltip from "primevue/tooltip";
import { Empty } from "@/components/ui/empty";
import VChart from "@/components/ui/chart-component";
import {
  RefreshCw as RefreshOutline,
  X as CloseOutline,
  Search as SearchOutline,
  Info as InformationCircleOutline,
  Copy as CopyOutline,
  FileText as DocumentTextOutline,
  TrendingUp as TrendingUpOutline,
  TriangleAlert,
} from 'lucide-vue-next';
import {
  opsMetricsApi,
  type OpsPeriod,
  type OpsDimension,
  type OpsOverviewResponse,
  type OpsTrendResponse,
  type OpsTrendPoint,
  type OpsDimensionItem,
  type OpsCoverage,
  type OpsFilters,
  type OpsRequestSourceEntry,
  type OpsRequestSourceStats,
  type OpsRequestSourcesResponse,
} from "@/api/ops-metrics";
import { configApi } from "@/api/config";
import { infoColor, successColor, withAlpha } from "@/styles/color-tokens";
import { useNotify } from "@/composables/useNotify";
import { useSystemConfig } from "@/composables/useSystemConfig";
import { copyToClipboard } from "@/utils/common";
import { formatTokenNumber, formatTimestamp } from "@/utils/format";
import PageHeader from "@/components/PageHeader.vue";
import Panel from "@/components/ui/Panel.vue";
import StatsStrip from "@/components/ui/StatsStrip.vue";
import AgentMetricsPanel from "@/components/AgentMetricsPanel.vue";

const { t, locale } = useI18n();
const notify = useNotify();
const router = useRouter();
const { dashboardHideRequestSourceCard } = useSystemConfig();

type TabKey = "overview" | OpsDimension | "requestSources" | "agents";

interface DimState {
  items: OpsDimensionItem[];
  total: number;
  page: number;
  pageSize: number;
  sortBy: string | undefined;
  sortOrder: "asc" | "desc" | undefined;
  search: string;
  loading: boolean;
  searchTimer: ReturnType<typeof setTimeout> | null;
  loadedSig: string | null;
  requestId: number;
}

const loading = ref(false);
const period = ref<OpsPeriod>("24h");
const periodOptions = computed(() => [
  { value: "24h", label: t("operationsMonitoring.period.last24h") },
  { value: "7d", label: t("operationsMonitoring.period.last7d") },
  { value: "30d", label: t("operationsMonitoring.period.last30d") },
]);
const activeTab = ref<TabKey>("overview");

const filterVirtualKeyId = ref<string | null>(null);
const filterModel = ref<string | null>(null);
const filterProviderId = ref<string | null>(null);

const overview = ref<OpsOverviewResponse | null>(null);
const trend = ref<OpsTrendResponse | null>(null);

// Sampling instant pinned once per refresh/condition change so every card,
// chart and table of this cycle reports the identical window.
let pinnedEndTime: number | null = null;
// pinnedEndTime 本身不是响应式的；AgentMetricsPanel 需要响应信号才能在“刷新”时重拉，
// 因此每次刷新把同一采样时刻镜像到 sampledAt（两者始终同值）。
const sampledAt = ref<number | null>(null);
let refreshId = 0;

const DIMENSIONS: readonly OpsDimension[] = ["virtualKey", "model", "provider"];
const dimensionLabels = computed(() => ({
  virtualKey: t("operationsMonitoring.tabs.virtualKeys"),
  model: t("operationsMonitoring.tabs.models"),
  provider: t("operationsMonitoring.tabs.providers"),
}));
const dimensionSearchLabels = computed(() => ({
  virtualKey: t("operationsMonitoring.filters.searchVirtualKey"),
  model: t("operationsMonitoring.filters.searchModel"),
  provider: t("operationsMonitoring.filters.searchProvider"),
}));

function createDimState(): DimState {
  return {
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
    sortBy: undefined,
    sortOrder: undefined,
    search: "",
    loading: false,
    searchTimer: null,
    loadedSig: null,
    requestId: 0,
  };
}

const dimStates = reactive<Record<OpsDimension, DimState>>({
  virtualKey: createDimState(),
  model: createDimState(),
  provider: createDimState(),
});

const rankingSort = ref<"requestCount" | "failureCount">("requestCount");
const modelRanking = ref<OpsDimensionItem[]>([]);
const providerRanking = ref<OpsDimensionItem[]>([]);
let rankingSig: string | null = null;

interface FilterOption {
  label: string;
  value: string;
}

const rankingSortOptions = computed(() => [
  { value: "requestCount", label: t("operationsMonitoring.ranking.byRequests") },
  { value: "failureCount", label: t("operationsMonitoring.ranking.byFailures") },
]);
const rankings = computed(() => [
  { dim: "model" as const, title: t("operationsMonitoring.ranking.topModels"), items: modelRanking.value },
  { dim: "provider" as const, title: t("operationsMonitoring.ranking.topProviders"), items: providerRanking.value },
]);

const keyOptions = ref<FilterOption[]>([]);
const modelOptions = ref<FilterOption[]>([]);
const providerOptions = ref<FilterOption[]>([]);
const filterOptions = { virtualKey: keyOptions, model: modelOptions, provider: providerOptions };
const filterValues = { virtualKey: filterVirtualKeyId, model: filterModel, provider: filterProviderId };
// AutoComplete writes typed text to v-model; only selecting an option (or clearing)
// commits dashboard filters. A synthetic suggestion preserves free-form model names.
const filterDrafts = reactive<Record<OpsDimension, FilterOption | string | null>>({
  virtualKey: null,
  model: null,
  provider: null,
});
const filterControls = computed(() => {
  const draft = filterDrafts.model;
  const typedModel = typeof draft === "string" ? draft.trim() : "";
  const models = modelOptions.value;
  const modelSuggestions = typedModel && !models.some((option) => option.value === typedModel)
    ? [...models, { label: typedModel, value: typedModel }]
    : models;
  return [
    { dim: "virtualKey" as const, label: t("operationsMonitoring.filters.virtualKey"), placeholder: t("operationsMonitoring.filters.allVirtualKeys"), suggestions: keyOptions.value },
    { dim: "model" as const, label: t("operationsMonitoring.filters.model"), placeholder: t("operationsMonitoring.filters.allModels"), suggestions: modelSuggestions },
    { dim: "provider" as const, label: t("operationsMonitoring.filters.provider"), placeholder: t("operationsMonitoring.filters.allProviders"), suggestions: providerOptions.value },
  ];
});

function restoreFilterDraft(dim: OpsDimension) {
  const value = filterValues[dim].value;
  filterDrafts[dim] = value === null ? null :
    filterOptions[dim].value.find((option) => option.value === value) ?? { label: value, value };
}

for (const dim of DIMENSIONS) {
  watch(filterValues[dim], () => restoreFilterDraft(dim));
}

function selectFilter(dim: OpsDimension, option: FilterOption | null) {
  clearTimeout(filterSearchTimers[dim]);
  ++filterOptionRequests[dim];
  filterValues[dim].value = option?.value ?? null;
  filterDrafts[dim] = option;
}

function handleFilterComplete(dim: OpsDimension, { query, originalEvent }: AutoCompleteCompleteEvent) {
  // Ignore a deferred input completion if the user has since left the field.
  if (originalEvent.type === "input" && filterDrafts[dim] !== query) return;
  handleFilterSearch(dim, query);
}

const filterOptionRequests: Record<OpsDimension, number> = {
  virtualKey: 0,
  model: 0,
  provider: 0,
};
const filterSearchTimers: Partial<Record<OpsDimension, ReturnType<typeof setTimeout>>> = {};

const coverage = computed<OpsCoverage | null>(
  () => overview.value?.dataCoverage ?? null,
);

const hasActiveFilters = computed(
  () =>
    filterVirtualKeyId.value !== null ||
    filterModel.value !== null ||
    filterProviderId.value !== null,
);

function currentFilters(): OpsFilters {
  const filters: OpsFilters = {};
  if (filterVirtualKeyId.value) filters.virtualKeyId = filterVirtualKeyId.value;
  if (filterModel.value) filters.model = filterModel.value;
  if (filterProviderId.value) filters.providerId = filterProviderId.value;
  return filters;
}

function baseQuery() {
  return {
    period: period.value,
    endTime: pinnedEndTime ?? Date.now(),
    ...currentFilters(),
  };
}

function currentSignature() {
  return [
    period.value,
    filterVirtualKeyId.value ?? "",
    filterModel.value ?? "",
    filterProviderId.value ?? "",
    pinnedEndTime ?? "",
  ].join("|");
}

const shanghaiLocale = computed(() =>
  locale.value === "zh-CN" ? "zh-CN" : "en-US",
);

// 时间轴展示跟随网关时区（后端随响应窗口返回）；未加载时回退默认值。
function displayTimeZone(): string {
  return (
    overview.value?.window.timezone ||
    trend.value?.window.timezone ||
    "Asia/Shanghai"
  );
}

function formatShanghaiTime(ts: number): string {
  return new Intl.DateTimeFormat(shanghaiLocale.value, {
    timeZone: displayTimeZone(),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ts));
}

function formatShanghaiDateTime(ts: number): string {
  return new Intl.DateTimeFormat(shanghaiLocale.value, {
    timeZone: displayTimeZone(),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ts));
}

function formatCount(num: number): string {
  return formatTokenNumber(num);
}

function formatSuccessRate(rate: number | null): string {
  if (rate === null) return t("operationsMonitoring.metrics.noValue");
  return `${(rate * 100).toFixed(1)}%`;
}

function formatSpeed(value: number | null): string {
  if (value === null) return t("operationsMonitoring.metrics.noValue");
  return `${value.toFixed(1)} tok/s`;
}

function formatLastUsed(ts: number | null): string {
  if (ts === null) return t("operationsMonitoring.metrics.noValue");
  return formatShanghaiDateTime(ts);
}

async function refresh(force = false) {
  if (loading.value && !force) return;
  loading.value = true;
  const requestId = ++refreshId;
  pinnedEndTime = Date.now();
  sampledAt.value = pinnedEndTime;
  const sig = currentSignature();
  const base = baseQuery();
  try {
    await Promise.all([
      opsMetricsApi.getOverview(base).then((result) => {
        if (requestId === refreshId) overview.value = result;
      }),
      opsMetricsApi.getTrend(base).then((result) => {
        if (requestId === refreshId) trend.value = result;
      }),
      loadFilterOptions(),
      activeTab.value === "overview"
        ? loadRankings(sig)
        : activeTab.value === "requestSources"
          ? loadRequestSources(sig)
          : activeTab.value !== "agents"
            ? loadDimension(activeTab.value, sig)
            : undefined,
    ]);
  } catch (error) {
    if (requestId === refreshId) {
      console.error("Failed to load ops metrics:", error);
      notify.error(t("operationsMonitoring.loadFailed"));
    }
  } finally {
    if (requestId === refreshId) loading.value = false;
  }
}

async function loadFilterOptions() {
  await Promise.all(DIMENSIONS.map((dim) => loadFilterOption(dim, "")));
}

async function loadFilterOption(dim: OpsDimension, search: string) {
  // The dimension endpoint supplies masked keys only; search server-side
  // because the initial page is capped at 100 options.
  const requestId = ++filterOptionRequests[dim];
  const sig = currentSignature();
  const query = baseQuery();
  if (dim === "virtualKey") delete query.virtualKeyId;
  if (dim === "model") delete query.model;
  if (dim === "provider") delete query.providerId;
  const result = await opsMetricsApi.getDimensionList(dim, {
    ...query,
    search: search || undefined,
    pageSize: 100,
  });
  if (requestId !== filterOptionRequests[dim] || sig !== currentSignature())
    return;
  const options = filterOptions[dim];
  const selected = filterValues[dim].value;
  const previous = options.value.find((option) => option.value === selected);
  const next = result.items
    .filter((item) => item.id !== null)
    .map((item) => ({
      label:
        dim === "virtualKey" && item.maskedKey
          ? `${item.name} (${item.maskedKey})`
          : item.name,
      value: item.id as string,
    }));
  if (selected && !next.some((option) => option.value === selected)) {
    next.unshift(previous ?? { label: selected, value: selected });
  }
  options.value = next;
  if (typeof filterDrafts[dim] !== "string") restoreFilterDraft(dim);
}

function handleFilterSearch(dim: OpsDimension, search: string) {
  clearTimeout(filterSearchTimers[dim]);
  ++filterOptionRequests[dim];
  filterSearchTimers[dim] = setTimeout(() => {
    loadFilterOption(dim, search).catch(() => {
      notify.error(t("operationsMonitoring.loadFailed"));
    });
  }, 300);
}

async function loadDimension(dim: OpsDimension, sig: string) {
  const state = dimStates[dim];
  if (state.loadedSig === sig && !state.loading) return;
  state.loading = true;
  const requestId = ++state.requestId;
  try {
    const res = await opsMetricsApi.getDimensionList(dim, {
      ...baseQuery(),
      search: state.search || undefined,
      sortBy: state.sortBy,
      sortOrder: state.sortOrder,
      page: state.page,
      pageSize: state.pageSize,
    });
    if (requestId === state.requestId && sig === currentSignature()) {
      state.items = res.items;
      state.total = res.pagination.total;
      state.loadedSig = sig;
    }
  } finally {
    if (requestId === state.requestId) state.loading = false;
  }
}

async function loadRankings(sig: string) {
  const sortField = rankingSort.value;
  const rankingKey = `${sig}|${sortField}`;
  if (rankingSig === rankingKey) return;
  const base = baseQuery();
  const [models, providers] = await Promise.all([
    opsMetricsApi.getDimensionList("model", {
      ...base,
      pageSize: 5,
      sortBy: sortField,
    }),
    opsMetricsApi.getDimensionList("provider", {
      ...base,
      pageSize: 5,
      sortBy: sortField,
    }),
  ]);
  if (sig !== currentSignature() || sortField !== rankingSort.value) return;
  modelRanking.value = models.items;
  providerRanking.value = providers.items;
  rankingSig = rankingKey;
}

function handleRankingSortChange(sort: "requestCount" | "failureCount") {
  rankingSort.value = sort;
  loadRankings(currentSignature()).catch(() => {
    notify.error(t("operationsMonitoring.loadFailed"));
  });
}

const requestSources = ref<OpsRequestSourcesResponse | null>(null);
const requestSourcesLoading = ref(false);
let requestSourcesSig: string | null = null;
const lookupLoadingIp = ref<string | null>(null);

const requestSourceStats = computed<OpsRequestSourceStats | null>(
  () => requestSources.value?.requestSourceStats ?? null,
);

const requestSourceTableData = computed<OpsRequestSourceEntry[]>(
  () => requestSourceStats.value?.recentSources ?? [],
);

function formatSourceTime(ts: number): string {
  return formatTimestamp(ts, period.value);
}

function formatGeoLocation(
  geo: OpsRequestSourceEntry["geo"] | undefined,
): string {
  if (!geo) return t("operationsMonitoring.requestSource.unknown");
  if (geo.locationZh) return geo.locationZh;
  const parts = [geo.country, geo.province, geo.city].filter(Boolean);
  return parts.length > 0
    ? parts.join(" · ")
    : t("operationsMonitoring.requestSource.unknown");
}

async function loadRequestSources(sig: string) {
  if (requestSourcesSig === sig && !requestSourcesLoading.value) return;
  requestSourcesLoading.value = true;
  try {
    const res = await opsMetricsApi.getRequestSources(baseQuery());
    if (sig === currentSignature()) {
      requestSources.value = res;
      requestSourcesSig = sig;
    }
  } finally {
    requestSourcesLoading.value = false;
  }
}

function buildUpdatedSources(ip: string, patch: Partial<OpsRequestSourceEntry>) {
  const recentSources = requestSourceStats.value?.recentSources ?? [];
  return recentSources.map((entry) =>
    entry.ip === ip ? { ...entry, ...patch } : entry,
  );
}

function applyUpdatedSources(
  ip: string,
  patch: Partial<OpsRequestSourceEntry>,
  extra?: Partial<OpsRequestSourceStats>,
) {
  const updatedSources = buildUpdatedSources(ip, patch);
  requestSources.value = {
    ...requestSources.value!,
    requestSourceStats: {
      ...requestSourceStats.value!,
      recentSources: updatedSources,
      ...extra,
    },
  };
}

async function handleLookupIp(ip?: string) {
  if (!ip) return;
  lookupLoadingIp.value = ip;
  try {
    // Reuses the dashboard-era lookup endpoint; no second geo API.
    const result = await configApi.lookupRequestSource(ip);
    applyUpdatedSources(ip, {
      geo: result.geo,
      timestamp: result.lastSeen || Date.now(),
      userAgent: result.userAgent || null,
    });
    const locationText = formatGeoLocation(result.geo || undefined);
    const asnText = result.geo?.asn
      ? `${result.geo.asn}${result.geo.asOrganization ? ` · ${result.geo.asOrganization}` : ""}`
      : "";
    notify.success(
      t("operationsMonitoring.requestSource.lookupSuccess", {
        result: `${locationText}${asnText ? ` | ${asnText}` : ""}`,
      }),
    );
  } catch (error: any) {
    const errorMsg =
      error?.response?.data?.error?.message ||
      error?.message ||
      t("operationsMonitoring.requestSource.lookupFailed");
    notify.error(errorMsg);
  } finally {
    lookupLoadingIp.value = null;
  }
}

const sourceSummaries = computed(() => [
  {
    kind: "request" as const,
    title: t("operationsMonitoring.requestSource.lastRequest"),
    empty: t("operationsMonitoring.requestSource.noRecord"),
    entry: requestSourceStats.value?.lastRequest,
  },
  {
    kind: "blocked" as const,
    title: t("operationsMonitoring.requestSource.lastBlocked"),
    empty: t("operationsMonitoring.requestSource.noBlock"),
    entry: requestSourceStats.value?.lastBlocked,
  },
]);

function handleTabChange(tab: TabKey) {
  const sig = currentSignature();
  if (tab === "overview") {
    if (overview.value) loadRankings(sig).catch(() => {});
  } else if (tab === "requestSources") {
    loadRequestSources(sig).catch(() => {
      notify.error(t("operationsMonitoring.loadFailed"));
    });
  } else if (tab !== "agents") {
    loadDimension(tab, sig).catch(() => {});
  }
}

function handleDimensionSearch(dim: OpsDimension, search: string) {
  const state = dimStates[dim];
  state.search = search;
  if (state.searchTimer) clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(() => {
    state.searchTimer = null;
    state.page = 1;
    reloadDimension(dim);
  }, 400);
}

function handleDimensionSorter(dim: OpsDimension, { sortField, sortOrder }: DataTableSortEvent) {
  const state = dimStates[dim];
  state.sortBy = sortOrder && typeof sortField === "string" ? sortField : undefined;
  state.sortOrder = state.sortBy ? (sortOrder === 1 ? "asc" : "desc") : undefined;
  state.page = 1;
  reloadDimension(dim);
}

function handleDimensionPage(dim: OpsDimension, { page, rows }: DataTablePageEvent) {
  const state = dimStates[dim];
  state.page = rows === state.pageSize ? page + 1 : 1;
  state.pageSize = rows;
  reloadDimension(dim);
}

function reloadDimension(dim: OpsDimension) {
  dimStates[dim].loadedSig = null;
  loadDimension(dim, currentSignature()).catch(() => {});
}

function dimensionSortOrder(dim: OpsDimension) {
  const order = dimStates[dim].sortOrder;
  return order === "asc" ? 1 : order === "desc" ? -1 : undefined;
}

function dimensionRowKey(row: OpsDimensionItem) {
  return row.id ?? "__unknown__";
}

function clearFilters() {
  for (const dim of DIMENSIONS) selectFilter(dim, null);
}

function setModelFilter(model: string) {
  filterModel.value = model;
  activeTab.value = "model";
}

function setProviderFilter(providerId: string | null) {
  if (providerId === null) return;
  filterProviderId.value = providerId;
  activeTab.value = "provider";
}

function goToTab(tab: TabKey) {
  activeTab.value = tab;
}

// Filter changes re-pin endTime (fixed on refresh or condition change). If a
// drilldown also switches tabs, refresh owns the destination tab's first query.
watch([period, filterVirtualKeyId, filterModel, filterProviderId, activeTab], (next, previous) => {
  if (next.slice(0, 4).some((value, index) => value !== previous[index])) {
    refresh(true);
  } else {
    handleTabChange(activeTab.value);
  }
});

interface MetricCard {
  key: string;
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tip?: string;
}

const granularityDayLabel = computed(() =>
  period.value === "7d"
    ? t("operationsMonitoring.period.last7d")
    : t("operationsMonitoring.period.last30d"),
);

const metricCards = computed<MetricCard[]>(() => {
  const m = overview.value?.metrics;
  if (!m) return [];
  return [
    {
      key: "requestCount",
      label: t("operationsMonitoring.metrics.requestCount"),
      value: formatCount(m.requestCount),
    },
    {
      key: "successCount",
      label: t("operationsMonitoring.metrics.successCount"),
      value: formatCount(m.successCount),
    },
    {
      key: "failureCount",
      label: t("operationsMonitoring.metrics.failureCount"),
      value: formatCount(m.failureCount),
    },
    {
      key: "successRate",
      label: t("operationsMonitoring.metrics.successRate"),
      value: formatSuccessRate(m.successRate),
      sub: `${t("operationsMonitoring.metrics.successCount")} ${formatCount(m.successCount)} / ${t("operationsMonitoring.metrics.requestCount")} ${formatCount(m.requestCount)}`,
    },
    {
      key: "totalTokens",
      label: t("operationsMonitoring.metrics.totalTokens"),
      value: formatCount(m.totalTokens),
      tip: t("operationsMonitoring.metrics.tokenNote"),
    },
    {
      key: "promptTokens",
      label: t("operationsMonitoring.metrics.promptTokens"),
      value: formatCount(m.promptTokens),
    },
    {
      key: "completionTokens",
      label: t("operationsMonitoring.metrics.completionTokens"),
      value: formatCount(m.completionTokens),
    },
    {
      key: "cachedTokens",
      label: t("operationsMonitoring.metrics.cachedTokens"),
      value: formatCount(m.cachedTokens),
    },
    {
      key: "avgTffbMs",
      label: t("operationsMonitoring.metrics.avgTffb"),
      value:
        m.avgTffbMs === null
          ? t("operationsMonitoring.metrics.noValue")
          : Math.round(m.avgTffbMs).toLocaleString(),
      unit: m.avgTffbMs === null ? undefined : "ms",
      sub: t("operationsMonitoring.metrics.samples", {
        n: formatCount(m.validTffbCount),
      }),
    },
    {
      key: "avgResponseTimeMs",
      label: t("operationsMonitoring.metrics.avgResponseTime"),
      value:
        m.avgResponseTimeMs === null
          ? t("operationsMonitoring.metrics.noValue")
          : Math.round(m.avgResponseTimeMs).toLocaleString(),
      unit: m.avgResponseTimeMs === null ? undefined : "ms",
      sub: t("operationsMonitoring.metrics.samples", {
        n: formatCount(m.validResponseTimeCount),
      }),
    },
    {
      key: "avgOutputSpeed",
      label: t("operationsMonitoring.metrics.avgOutputSpeed"),
      value: formatSpeed(m.avgOutputSpeed).replace(" tok/s", ""),
      unit: m.avgOutputSpeed === null ? undefined : "tok/s",
      sub: t("operationsMonitoring.metrics.perRequestSpeed"),
    },
  ];
});

const hasTrendData = computed(
  () =>
    !!trend.value &&
    trend.value.points.some(
      (p) => p.requestCount !== null && p.requestCount > 0,
    ),
);

function bucketLabel(
  point: OpsTrendPoint,
  granularity: "hour" | "day",
): string {
  return new Intl.DateTimeFormat(shanghaiLocale.value, {
    timeZone: displayTimeZone(),
    month: "2-digit",
    day: "2-digit",
    ...(granularity === "hour" ? { hour: "2-digit", minute: "2-digit" } : {}),
    hour12: false,
  }).format(new Date(point.bucketStart));
}

const trendChartOption = computed(() => {
  if (!trend.value) return {};
  const granularity = trend.value.granularity;
  const labels = trend.value.points.map((p) => bucketLabel(p, granularity));
  const barData = trendBarDataWithStyle(trend.value.points);
  const rates = trend.value.points.map((p) =>
    p.successRate === null ? null : Number((p.successRate * 100).toFixed(2)),
  );

  return {
    tooltip: {
      trigger: "axis",
      confine: true,
      formatter: (params: Array<{ dataIndex: number }>) => {
        const idx = params[0]?.dataIndex ?? 0;
        const p = trend.value?.points[idx];
        if (!p) return "";
        const lines = [
          `${formatShanghaiTime(p.bucketStart)} ~ ${formatShanghaiTime(p.bucketEnd)}`,
        ];
        if (p.gap) {
          lines.push(t("operationsMonitoring.trend.gap"));
        } else if (p.requestCount === null) {
          lines.push(t("operationsMonitoring.trend.empty"));
        } else {
          lines.push(
            `${t("operationsMonitoring.trend.requests")}: ${p.requestCount.toLocaleString()}`,
          );
          if (p.successRate !== null) {
            lines.push(
              `${t("operationsMonitoring.trend.successRate")}: ${(p.successRate * 100).toFixed(1)}%`,
            );
          }
        }
        if (p.partial) {
          lines.push(t("operationsMonitoring.trend.partial"));
        }
        return lines.join("<br/>");
      },
    },
    legend: {
      data: [
        t("operationsMonitoring.trend.requests"),
        t("operationsMonitoring.trend.successRate"),
      ],
      bottom: 0,
    },
    grid: {
      left: "3%",
      right: "4%",
      bottom: "12%",
      top: "10%",
      containLabel: true,
    },
    xAxis: {
      type: "category",
      data: labels,
      axisLabel: {
        rotate: granularity === "day" && period.value === "30d" ? 45 : 0,
        fontSize: 11,
      },
    },
    yAxis: [
      { type: "value", name: t("operationsMonitoring.trend.requests") },
      {
        type: "value",
        name: "%",
        min: 0,
        max: 100,
        axisLabel: { formatter: "{value}%" },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: t("operationsMonitoring.trend.requests"),
        type: "bar",
        data: barData,
        itemStyle: { color: infoColor.base, borderRadius: [3, 3, 0, 0] },
      },
      {
        name: t("operationsMonitoring.trend.successRate"),
        type: "line",
        yAxisIndex: 1,
        data: rates,
        connectNulls: false,
        itemStyle: { color: successColor.base },
        lineStyle: { color: successColor.base, width: 2 },
      },
    ],
  };
});

// Per-datum bar styles: null = no data (bucket not drawn); gap buckets are
// invisible; partial edge buckets render translucent so a half-day never
// reads as a full day of data.
function trendBarDataWithStyle(points: OpsTrendPoint[]) {
  return points.map((p) => {
    if (p.requestCount === null) return null;
    if (p.gap)
      return { value: p.requestCount, itemStyle: { color: "transparent" } };
    if (p.partial)
      return {
        value: p.requestCount,
        itemStyle: { color: withAlpha(infoColor.base, 0.4) },
      };
    return p.requestCount;
  });
}

function drillToLogs(options: {
  startTime: number;
  endTime: number;
  status?: "error";
  filters?: OpsFilters;
}) {
  const detailStart = overview.value?.dataCoverage.detailStart;
  let start = options.startTime;
  let clamped = false;
  if (detailStart && start < detailStart) {
    start = detailStart;
    clamped = true;
  }
  if (options.endTime <= start) {
    notify.warning(t("operationsMonitoring.drill.clampedNotice"));
    return;
  }
  if (clamped) {
    notify.info(t("operationsMonitoring.drill.clampedNotice"));
  }
  const filters = { ...currentFilters(), ...options.filters };
  router.push({
    name: "ApiRequests",
    query: {
      startTime: String(start),
      endTime: String(options.endTime),
      ...(filters.virtualKeyId ? { virtualKeyId: filters.virtualKeyId } : {}),
      ...(filters.model ? { model: filters.model } : {}),
      ...(filters.providerId ? { providerId: filters.providerId } : {}),
      ...(options.status ? { status: options.status } : {}),
    },
  });
}

function handleTrendClick(params: { dataIndex: number }) {
  if (!trend.value) return;
  const p = trend.value.points[params.dataIndex];
  if (!p || p.gap || p.requestCount === null) return;
  drillToLogs({ startTime: p.bucketStart, endTime: p.bucketEnd });
}

function renderMetricWithSamples(
  value: number | null,
  samples: number,
  formatter: (v: number) => string,
) {
  return h("div", { class: "metric-cell" }, [
    h(
      "div",
      { class: "metric-value" },
      value === null
        ? t("operationsMonitoring.metrics.noValue")
        : formatter(value),
    ),
    h(
      "div",
      { class: "metric-samples" },
      t("operationsMonitoring.metrics.samples", {
        n: samples.toLocaleString(),
      }),
    ),
  ]);
}

function renderSuccessRateCell(row: OpsDimensionItem) {
  return h("div", { class: "metric-cell" }, [
    h("div", { class: "metric-value" }, formatSuccessRate(row.successRate)),
    h(
      "div",
      { class: "metric-samples" },
      `${t("operationsMonitoring.table.successCount")} ${row.successCount.toLocaleString()} · ${t("operationsMonitoring.table.failureCount")} ${row.failureCount.toLocaleString()}`,
    ),
  ]);
}

function renderNameCell(row: OpsDimensionItem, dim: OpsDimension) {
  if (dim === "virtualKey") {
    return h("div", { class: "metric-cell" }, [
      h("div", { class: "metric-value metric-name", title: row.name }, row.name),
      row.maskedKey
        ? h("code", { class: "metric-masked" }, row.maskedKey)
        : null,
    ]);
  }
  return h("code", { class: "metric-name-code metric-name", title: row.name }, row.name);
}

async function copyInternalId(id: string) {
  try {
    await copyToClipboard(id);
    notify.success(t("operationsMonitoring.table.copied"));
  } catch {
    notify.error(t("messages.copyFailed"));
  }
}

function renderInternalIdCell(row: OpsDimensionItem) {
  const id = row.id;
  if (id === null) return h("span", { class: "metric-samples" }, "—");
  const label = t("operationsMonitoring.table.copy");
  return h("div", { class: "internal-id-cell" }, [
    h("code", { class: "metric-id-code" }, id),
    h(Button, {
      size: "small",
      variant: "text",
      severity: "secondary",
      title: label,
      "aria-label": label,
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        return copyInternalId(id);
      },
    }, { default: () => h(CopyOutline, { size: 14, "aria-hidden": true }) }),
  ]);
}

function renderRowActions(row: OpsDimensionItem, dim: OpsDimension) {
  const buttons: VNode[] = [];
  function action(label: string, run: () => void, options: {
    icon?: typeof CopyOutline;
    severity?: "secondary" | "danger";
    disabled?: boolean;
  } = {}) {
    const { icon, ...props } = options;
    buttons.push(h(Button, {
      ...props,
      size: "small",
      variant: "text",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        run();
      },
    }, {
      default: () => [icon ? h(icon, { size: 14, "aria-hidden": true }) : null, h("span", label)],
    }));
  }

  if (dim === "virtualKey" && row.id !== null) {
    action(t("operationsMonitoring.trend.title"), () => {
      filterVirtualKeyId.value = row.id;
      activeTab.value = "overview";
    }, { icon: TrendingUpOutline });
  }
  if (dim === "model") {
    action(t("operationsMonitoring.tabs.providers"), () => {
      setModelFilter(row.name);
      activeTab.value = "provider";
    });
  }
  if (dim === "provider" && row.id !== null) {
    action(t("operationsMonitoring.tabs.models"), () => {
      setProviderFilter(row.id);
      activeTab.value = "model";
    });
  }
  action(t("operationsMonitoring.table.toLogs"), () => drillDimensionRow(row, dim), {
    icon: DocumentTextOutline,
    severity: "secondary",
    disabled: row.id === null,
  });
  action(t("operationsMonitoring.table.failedToLogs"), () => drillDimensionRow(row, dim, "error"), {
    severity: "danger",
    disabled: row.id === null,
  });
  return h("div", { class: "row-actions" }, buttons);
}

function drillDimensionRow(
  row: OpsDimensionItem,
  dim: OpsDimension,
  status?: "error",
) {
  if (row.id === null) return;
  const windowInfo = overview.value?.window;
  drillToLogs({
    startTime: windowInfo?.startTime ?? Date.now() - 24 * 3600 * 1000,
    endTime: windowInfo?.endTime ?? Date.now(),
    status,
    filters:
      dim === "virtualKey"
        ? { virtualKeyId: row.id }
        : dim === "model"
          ? { model: row.id }
          : { providerId: row.id },
  });
}

interface DimensionColumn {
  title: string;
  key: string;
  width: number;
  sortable?: boolean;
  render: (row: OpsDimensionItem) => string | VNode;
}

// Function component lets a PrimeVue body slot display either text or the
// richer cells without treating a string as a component name.
const DimensionCell = ({ content }: { content: string | VNode }) => content;

const dimensionColumns = computed(() => {
  const commonColumns: DimensionColumn[] = [
    { title: t("operationsMonitoring.table.requestCount"), key: "requestCount", width: 100, sortable: true, render: (row) => formatCount(row.requestCount) },
    { title: t("operationsMonitoring.table.successCount"), key: "successCount", width: 90, sortable: true, render: (row) => row.successCount.toLocaleString() },
    { title: t("operationsMonitoring.table.failureCount"), key: "failureCount", width: 90, sortable: true, render: (row) => row.failureCount.toLocaleString() },
    { title: t("operationsMonitoring.table.successRate"), key: "successRate", width: 140, sortable: true, render: renderSuccessRateCell },
    { title: t("operationsMonitoring.table.promptTokens"), key: "promptTokens", width: 110, sortable: true, render: (row) => formatCount(row.promptTokens) },
    { title: t("operationsMonitoring.table.completionTokens"), key: "completionTokens", width: 110, sortable: true, render: (row) => formatCount(row.completionTokens) },
    { title: t("operationsMonitoring.table.cachedTokens"), key: "cachedTokens", width: 110, sortable: true, render: (row) => formatCount(row.cachedTokens) },
    { title: t("operationsMonitoring.table.totalTokens"), key: "totalTokens", width: 110, sortable: true, render: (row) => formatCount(row.totalTokens) },
  ];
  const latency = (value: number) => `${Math.round(value).toLocaleString()} ms`;
  const performanceColumns: DimensionColumn[] = [
    {
      title: t("operationsMonitoring.table.avgTffb"), key: "avgTffbMs", width: 150, sortable: true,
      render: (row) => renderMetricWithSamples(row.avgTffbMs, row.validTffbCount, latency),
    },
    {
      title: t("operationsMonitoring.table.avgResponseTime"), key: "avgResponseTimeMs", width: 150, sortable: true,
      render: (row) => renderMetricWithSamples(row.avgResponseTimeMs, row.validResponseTimeCount, latency),
    },
    {
      title: t("operationsMonitoring.table.avgOutputSpeed"), key: "avgOutputSpeed", width: 150, sortable: true,
      render: (row) => renderMetricWithSamples(row.avgOutputSpeed, row.validSpeedCount, (v) => `${v.toFixed(1)} tok/s`),
    },
  ];
  function columnsFor(dim: OpsDimension): DimensionColumn[] {
    const columns: DimensionColumn[] = [
      { title: t("operationsMonitoring.table.name"), key: "name", width: dim === "model" ? 220 : 200, render: (row) => renderNameCell(row, dim) },
    ];
    if (dim === "virtualKey") {
      columns.push({ title: t("operationsMonitoring.table.internalId"), key: "internalId", width: 250, render: renderInternalIdCell });
    }
    columns.push(...commonColumns);
    if (dim !== "virtualKey") columns.push(...performanceColumns);
    columns.push(
      { title: t("operationsMonitoring.table.lastUsedAt"), key: "lastUsedAt", width: 150, sortable: true, render: (row) => formatLastUsed(row.lastUsedAt) },
      { title: "", key: "actions", width: dim === "virtualKey" ? 210 : 180, render: (row) => renderRowActions(row, dim) },
    );
    return columns;
  }
  return { virtualKey: columnsFor("virtualKey"), model: columnsFor("model"), provider: columnsFor("provider") };
});

onMounted(() => {
  refresh();
});

onBeforeUnmount(() => {
  for (const dim of DIMENSIONS) {
    if (dimStates[dim].searchTimer) clearTimeout(dimStates[dim].searchTimer);
    clearTimeout(filterSearchTimers[dim]);
  }
});
</script>

<style scoped>
.ops-monitoring-container {
  min-width: 0;
  padding: 0 0 32px 0;
}

.ops-page-header {
  margin-bottom: 24px;
}

.page-actions {
  display: flex;
  flex-wrap: wrap;
  max-width: 100%;
  gap: 12px;
  align-items: center;
}

.window-info-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  margin-bottom: 12px;
  font-size: 13px;
  color: var(--color-ink);
}

.window-info-item {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
}

.coverage-alert {
  margin-bottom: 12px;
}

.coverage-detail {
  margin-top: 4px;
  font-size: 12.5px;
  opacity: 0.85;
}

.muted {
  color: var(--color-muted);
}

.table-note {
  font-size: 12px;
}

.filter-card {
  padding-top: 14px;
  margin-bottom: var(--space-lg);
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-md);
}

.filter-item {
  display: grid;
  gap: 4px;
  flex: 1 1 200px;
  max-width: 260px;
  min-width: 0;
}

.filter-label {
  font-size: 12px;
  color: var(--color-muted);
  font-weight: 500;
}

.clear-filter {
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

/* Clip the tab bar to the card corners without padding its scroll container. */
.tabs-card {
  overflow: hidden;
}

.ops-tabs {
  min-width: 0;
}

.overview-tab {
  margin-inline-start: 10px;
}

.ops-tab-panels {
  padding: var(--space-lg) 14px 14px;
  background: transparent;
}

.ops-tab-panels :deep(.p-tabpanel) {
  min-width: 0;
  padding: 0;
}

/* Loading skeleton mirrors the loaded layout: two stat rows plus a card. */
.ops-tab-panels .loading-container {
  display: grid;
  gap: var(--space-lg);
  padding: 0;
}

.ops-tab-panels .loading-container :deep(.p-skeleton) {
  border-radius: var(--radius-lg);
  margin: 0;
}

.summary-card {
  padding: 14px 16px;
}

.summary-header {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--color-muted);
  margin-bottom: 8px;
}

.summary-value {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
  color: var(--color-ink);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.summary-unit {
  font-size: 13px;
  font-weight: 400;
  color: var(--color-muted);
  margin-left: 4px;
}

.summary-sub {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--color-muted);
  font-variant-numeric: tabular-nums;
}

.trend-card {
  margin-top: var(--space-lg);
}

.section-empty {
  padding: 56px 0;
}

.ranking-card:last-child {
  margin-bottom: 0;
}

.trend-chart {
  width: 100%;
  height: 340px;
}

.trend-legend-hint {
  font-size: 12px;
  color: var(--color-muted);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.partial-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-info) 40%, transparent);
}

.gap-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  border: 1px dashed var(--color-neutral-400);
  background: transparent;
}

.ranking-card :deep(.panel__head) {
  flex-wrap: wrap;
}

.ranking-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  padding: 8px 4px;
  border: 0;
  border-bottom: 1px solid var(--color-line);
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s;
}

.ranking-row:last-child {
  border-bottom: none;
}

.ranking-row:not(:disabled):hover {
  background-color: var(--color-neutral-50);
}

.ranking-row:disabled {
  cursor: default;
}

.ranking-name {
  font-size: 13px;
  color: var(--color-ink);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 60%;
}

.ranking-metrics {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  font-variant-numeric: tabular-nums;
}

.ranking-count {
  font-size: 13px;
  color: var(--color-ink);
  font-weight: 600;
}

.ranking-rate {
  font-size: 12.5px;
  color: var(--color-success);
  min-width: 52px;
  text-align: right;
}

.ranking-rate-bad {
  color: var(--color-error);
}

.ranking-empty {
  padding: 24px 0;
  text-align: center;
  color: var(--color-muted);
}

.dimension-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 14px;
}

.dimension-table--empty {
  container-type: inline-size;
}

.dimension-table--empty :deep(.p-datatable-column-title) {
  overflow-wrap: anywhere;
}

@container (max-width: 42rem) {
  .dimension-table--empty :deep(.p-datatable-thead) { display: none; }
}

.dimension-empty {
  padding: var(--space-xs) 0;
  color: var(--color-muted);
  text-align: start;
}

.dimension-search {
  width: min(260px, 100%);
}

.dimension-search :deep(.p-inputtext) {
  width: 100%;
  padding-inline-end: 2.5rem;
}

.clear-search {
  position: absolute;
  inset-inline-end: 4px;
  top: 50%;
  transform: translateY(-50%);
}

.dimension-cell :deep(.row-actions),
.dimension-cell :deep(.internal-id-cell) {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dimension-cell :deep(.row-actions) {
  white-space: nowrap;
}

.dimension-cell :deep(.metric-cell) {
  line-height: 1.4;
}

.dimension-cell :deep(.metric-value) {
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  color: var(--color-ink);
}

.dimension-cell :deep(.metric-samples) {
  font-size: 11.5px;
  color: var(--color-muted);
  font-variant-numeric: tabular-nums;
}

.dimension-cell :deep(.metric-name) {
  display: block;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dimension-cell :deep(.metric-name-code) {
  font-size: 12.5px;
  color: var(--color-ink);
}

.dimension-cell :deep(.metric-masked) {
  font-size: 11.5px;
  color: var(--color-muted);
  background: var(--color-neutral-100);
  border-radius: var(--radius-sm);
  padding: 1px 6px;
}

.dimension-cell :deep(.metric-id-code) {
  font-size: 11.5px;
  color: var(--color-muted);
  overflow-wrap: anywhere;
}

.source-content,
.source-grid {
  display: grid;
  min-width: 0;
  gap: var(--space-lg);
}

.source-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.source-ip-cell {
  display: grid;
  gap: 4px;
}

.source-ip-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ip-clickable {
  padding: 0;
  text-decoration: underline;
  text-underline-offset: 4px;
}

.source-agent {
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

/* Request-source card styles: equivalent copies of the rules that used to
   live in styles/dashboard.css (kept there untouched for the dashboard). */
.source-info-item {
  padding: 4px 2px;
}

.source-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-muted);
  margin-bottom: 6px;
  line-height: 1.45;
  letter-spacing: 0.01em;
}

.source-value {
  font-size: 20px;
  font-weight: 600;
  color: var(--color-ink);
  line-height: 1.3;
  letter-spacing: -0.01em;
  word-break: break-word;
}

.source-value-danger {
  color: var(--color-error);
}

.source-sub {
  margin-top: 2px;
  font-size: 13px;
  color: var(--color-muted);
  line-height: 1.5;
  word-break: break-all;
}

.source-time {
  margin-top: 4px;
  font-size: 12px;
  color: var(--color-muted);
  line-height: 1.5;
}

.source-client {
  margin-top: 8px;
  font-size: 12px;
  color: var(--color-muted);
  line-height: 1.5;
  word-break: break-all;
}

.source-table-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.source-table-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--color-ink);
  line-height: 1.35;
  letter-spacing: -0.01em;
}

.source-table-desc {
  font-size: 12px;
  color: var(--color-muted);
  line-height: 1.5;
}

@media (max-width: 639px) {
  .source-grid {
    grid-template-columns: 1fr;
  }

  .source-value {
    font-size: 18px;
  }

  .source-table-title {
    font-size: 14px;
  }
}

@media (max-width: 768px) {
  .page-actions {
    width: 100%;
    justify-content: flex-start;
  }

  .filter-item {
    flex-basis: 100%;
    max-width: none;
  }

  .ops-tab-panels {
    padding: var(--space-md) 10px 10px;
  }

  .overview-tab {
    margin-inline-start: 6px;
  }

  .trend-chart {
    height: 260px;
  }

  .ranking-name {
    max-width: 55%;
  }
}
</style>
