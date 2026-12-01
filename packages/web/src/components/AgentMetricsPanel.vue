<template>
  <div class="agent-metrics-panel">
    <Skeleton v-if="codingLoading" height="46px" class="summary-loading" />
    <div v-else-if="codingOverview" class="summary">
      <StatsStrip>
        <div class="summary-item">
          <dt>{{ t("agentMetrics.summary.agentCount") }}</dt>
          <dd>{{ formatNumber(codingOverview.totals.agentCount) }}</dd>
        </div>
        <div class="summary-item">
          <dt>{{ t("agentMetrics.summary.requests") }}</dt>
          <dd>{{ formatNumber(codingOverview.totals.requests) }}</dd>
        </div>
        <div class="summary-item">
          <dt>{{ t("agentMetrics.summary.tokens") }}</dt>
          <dd>{{ formatTokenNumber(codingOverview.totals.totalTokens) }}</dd>
        </div>
        <div class="summary-item">
          <dt>{{ t("agentMetrics.summary.cost") }}</dt>
          <dd>{{ formatCost(codingOverview.totals.estimatedCost) }}</dd>
        </div>
      </StatsStrip>
      <Tag
        v-if="codingOverview.costCoverage !== 'full'"
        class="coverage-warning"
        severity="warn"
        :value="t('agentMetrics.costCoverageWarning')"
      />
    </div>

    <Tabs value="codingAgents" lazy>
      <TabList>
        <Tab value="codingAgents">{{ t("agentMetrics.tabs.codingAgents") }}</Tab>
        <Tab value="workerRuns">{{ t("agentMetrics.tabs.workerRuns") }}</Tab>
      </TabList>
      <TabPanels :pt="{ root: { class: 'metrics-tab-panels' } }">
        <TabPanel value="codingAgents" :pt="{ root: { 'aria-busy': codingLoading } }">
          <Message v-if="codingError" severity="error" :closable="false" :pt="errorMessagePt">
            <div class="error-row">
              <span>{{ t("agentMetrics.error.loadFailed") }}：{{ codingError }}</span>
              <Button size="small" severity="danger" outlined @click="loadCoding">{{ t('agentMetrics.retry') }}</Button>
            </div>
          </Message>

          <div v-else-if="codingLoading" class="agent-grid">
            <Skeleton v-for="i in 6" :key="i" height="136px" />
          </div>

          <Empty
            v-else-if="codingAgents.length === 0"
            :description="t('agentMetrics.agents.empty')"
            class="block-empty"
          />

          <div v-else class="agent-grid">
            <button
              v-for="agent in codingAgents"
              :key="agent.key"
              type="button"
              class="agent-card"
              aria-haspopup="dialog"
              @click="openAgent(agent)"
            >
              <span class="agent-card-head">
                <span class="agent-label" :title="agent.label">{{ agent.label }}</span>
                <Tag
                  :severity="categoryTagSeverities[agent.category]"
                  :value="t(`agentMetrics.category.${agent.category}`)"
                />
              </span>
              <span class="agent-stats">
                <span class="agent-stat">
                  <span class="stat-k">{{ t("agentMetrics.agents.requests") }}</span>
                  <span class="stat-v">{{ formatNumber(agent.requests) }}</span>
                </span>
                <span class="agent-stat">
                  <span class="stat-k">{{ t("agentMetrics.agents.tokens") }}</span>
                  <span class="stat-v">{{ formatTokenNumber(agent.totalTokens) }}</span>
                </span>
                <span class="agent-stat">
                  <span class="stat-k">{{ t("agentMetrics.agents.cost") }}</span>
                  <span class="stat-v">{{ formatCost(agent.estimatedCost) }}</span>
                </span>
              </span>
              <span class="agent-foot">
                {{ t("agentMetrics.agents.lastActive") }}：{{ formatRelativeTime(agent.lastActiveAt) }}
              </span>
            </button>
          </div>
        </TabPanel>

        <TabPanel value="workerRuns" :pt="{ root: { 'aria-busy': workerLoading } }">
          <Message v-if="workerError" severity="error" :closable="false" :pt="errorMessagePt">
            <div class="error-row">
              <span>{{ t("agentMetrics.error.loadFailed") }}：{{ workerError }}</span>
              <Button size="small" severity="danger" outlined @click="loadWorkerRuns">{{ t('agentMetrics.retry') }}</Button>
            </div>
          </Message>

          <div v-else-if="workerLoading" class="loading-stack">
            <Skeleton height="22px" />
            <Skeleton height="280px" />
            <Skeleton height="220px" />
          </div>

          <template v-else-if="workerOverview">
            <Empty
              v-if="workerOverview.totals.runs === 0"
              :description="t('agentMetrics.worker.empty')"
              class="block-empty"
            />

            <template v-else>
              <dl class="worker-totals">
                <div v-for="item in workerTotalsLine" :key="item.label" class="totals-item">
                  <dt>{{ item.label }}</dt>
                  <dd>{{ item.value }}</dd>
                </div>
              </dl>

              <!-- 趋势：runs（柱）+ cost（线，右轴） -->
              <Panel :title="t('agentMetrics.trend.title')">
                <v-chart
                  v-if="hasTrendData"
                  class="trend-chart"
                  :option="trendChartOption"
                  autoresize
                />
                <Empty v-else size="small" :description="t('agentMetrics.trend.empty')" class="section-empty" />
              </Panel>

              <Panel :title="t('agentMetrics.worker.byPluginTitle')" flush>
                <DataTable
                  :value="pluginRows"
                  data-key="key"
                  size="small"
                  scrollable
                  removable-sort
                  table-style="min-width: 1060px"
                >
                  <Column field="pluginId" :header="t('agentMetrics.worker.col.plugin')" style="min-width: 210px">
                    <template #body="{ data }">
                      <div class="plugin-id">{{ data.pluginId }}</div>
                      <code class="vk-code">@v{{ data.version }}</code>
                    </template>
                  </Column>
                  <Column
                    v-for="column in pluginColumns"
                    :key="column.field"
                    :field="column.field"
                    :header="column.header"
                    :style="{ width: column.width }"
                    sortable
                  >
                    <template #body="{ data }">{{ column.format(data) }}</template>
                  </Column>
                  <template #empty>
                    <Empty size="small" :description="t('agentMetrics.worker.empty')" />
                  </template>
                </DataTable>
              </Panel>

              <div class="breakdown-grid">
                <div class="breakdown-block">
                  <h3 class="section-title">{{ t("agentMetrics.worker.byStatusTitle") }}</h3>
                  <div class="tag-list">
                    <Tag
                      v-for="row in workerOverview.byStatus"
                      :key="row.status"
                      :severity="statusTagSeverity(row.status)"
                      :value="`${statusLabel(row.status)} · ${formatNumber(row.runs)}`"
                    />
                  </div>

                  <template v-if="workerOverview.errorCodes.length > 0">
                    <h3 class="section-title">{{ t("agentMetrics.worker.errorCodesTitle") }}</h3>
                    <div class="tag-list">
                      <Tag
                        v-for="ec in workerOverview.errorCodes"
                        :key="ec.errorCode"
                        severity="danger"
                        :value="`${ec.errorCode} · ${formatNumber(ec.count)}`"
                      />
                    </div>
                  </template>
                </div>

                <Panel :title="t('agentMetrics.worker.byModelProfileTitle')" flush class="breakdown-block">
                  <DataTable
                    :value="workerOverview.byModelProfile"
                    data-key="profile"
                    size="small"
                    scrollable
                    table-style="min-width: 420px"
                  >
                    <Column field="profile" :header="t('agentMetrics.worker.col.profile')" style="min-width: 160px">
                      <template #body="{ data }">
                        <span class="profile-name" :title="data.profile">{{ data.profile }}</span>
                      </template>
                    </Column>
                    <Column
                      v-for="column in profileColumns"
                      :key="column.field"
                      :field="column.field"
                      :header="column.header"
                      :style="{ width: column.width }"
                    >
                      <template #body="{ data }">{{ column.format(data) }}</template>
                    </Column>
                    <template #empty>
                      <Empty size="small" :description="t('agentMetrics.worker.empty')" />
                    </template>
                  </DataTable>
                </Panel>
              </div>
            </template>
          </template>
        </TabPanel>
      </TabPanels>
    </Tabs>

    <Drawer
      v-model:visible="drawerVisible"
      position="right"
      :header="drawerTitle"
      :aria-label="drawerTitle"
      :style="{ width: `${drawerWidth}px`, maxWidth: '100vw' }"
      :close-button-props="{ severity: 'secondary', text: true, rounded: true, iconOnly: true, 'aria-label': t('common.close') }"
      block-scroll
    >
      <div v-if="drawerAgent" :aria-busy="sessionsLoading">
        <div class="ua-samples">
          <h3 class="ua-title">{{ t("agentMetrics.drawer.uaSamples") }}</h3>
          <span v-for="(ua, index) in drawerAgent.userAgents.slice(0, 3)" :key="index" class="ua-line">
            {{ ua }}
          </span>
        </div>

        <Message v-if="sessionsError" severity="error" :closable="false" :pt="errorMessagePt">
          <div class="error-row">
            <span>{{ t("agentMetrics.error.loadFailed") }}：{{ sessionsError }}</span>
            <Button size="small" severity="danger" outlined @click="loadSessions">{{ t('agentMetrics.retry') }}</Button>
          </div>
        </Message>

        <div v-else-if="sessionsLoading && sessions.length === 0" class="loading-stack session-loading">
          <Skeleton v-for="i in 6" :key="i" height="1em" />
        </div>

        <DataTable
          v-else
          :value="sessions"
          :loading="sessionsLoading"
          data-key="sessionId"
          size="small"
          scrollable
          table-style="min-width: 1120px"
        >
          <Column
            v-for="column in sessionColumns"
            :key="column.field"
            :field="column.field"
            :header="column.header"
            :style="{ width: column.width }"
          >
            <template #body="{ data }">{{ column.format(data) }}</template>
          </Column>
          <Column field="models" :header="t('agentMetrics.sessions.models')" style="min-width: 220px">
            <template #body="{ data }">
              <span v-if="data.models.length === 0">—</span>
              <div v-else class="model-tags">
                <Tag v-for="model in data.models.slice(0, 3)" :key="model" severity="secondary" :value="model" />
                <Tag
                  v-if="data.models.length > 3"
                  severity="secondary"
                  class="model-tags-more"
                  :value="`+${data.models.length - 3}`"
                />
              </div>
            </template>
          </Column>
          <Column field="ip" :header="t('agentMetrics.sessions.ip')" style="width: 130px">
            <template #body="{ data }">{{ data.ip ?? "—" }}</template>
          </Column>
          <Column field="virtualKeyId" :header="t('agentMetrics.sessions.virtualKey')" style="width: 170px">
            <template #body="{ data }">
              <code v-if="data.virtualKeyId" class="vk-code">{{ data.virtualKeyId }}</code>
              <span v-else>—</span>
            </template>
          </Column>
          <template #empty>
            <Empty size="small" :description="t('agentMetrics.sessions.empty')" />
          </template>
        </DataTable>
      </div>
    </Drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Drawer from "primevue/drawer";
import Message from "primevue/message";
import Skeleton from "primevue/skeleton";
import Tab from "primevue/tab";
import TabList from "primevue/tablist";
import TabPanel from "primevue/tabpanel";
import TabPanels from "primevue/tabpanels";
import Tabs from "primevue/tabs";
import Tag from "primevue/tag";
import Panel from "@/components/ui/Panel.vue";
import StatsStrip from "@/components/ui/StatsStrip.vue";
import { Empty } from "@/components/ui/empty";
import { statefulColors } from "@/styles/color-tokens";
// echarts 组件已在 main.ts 全局 use([...]) 注册（含 BarChart/LineChart 等），
// 此处仅需引入 VChart，与 OperationsMonitoringView 的用法一致。
import VChart from "@/components/ui/chart-component";
import {
  agentMetricsApi,
  type AgentMetricsPeriod,
  type AgentSessionSummary,
  type CodingAgentOverviewResponse,
  type CodingAgentSummary,
  type WorkerRunOverviewResponse,
} from "@/api/agent-metrics";
import { formatNumber, formatTokenNumber } from "@/utils/format";
import { formatDateTime } from "@/utils/date";
import { useDebouncedWindowSize } from "@/composables/useDebouncedWindowSize";

type WorkerPluginRow = WorkerRunOverviewResponse["byPlugin"][number] & { key: string; tokens: number };
type WorkerProfileRow = WorkerRunOverviewResponse["byModelProfile"][number];
type MetricColumn<Row> = {
  field: keyof Row & string;
  header: string;
  width: string;
  format: (row: Row) => string;
};
type MetricTagSeverity = "secondary" | "info" | "success" | "warn" | "danger";

const errorMessagePt = { root: { class: "section-error" }, text: { class: "error-message-text" } };

const props = defineProps<{
  period: AgentMetricsPeriod;
  /** 同一刷新周期内固定的采样时刻；不传则组件在单次加载内自行固定。 */
  endTime?: number;
  /** 父组件刷新周期令牌，仅作依赖占位；重拉由 period/endTime 驱动，避免周期内重复拉数。 */
  loadingToken?: string | number;
}>();

const { t, te, locale } = useI18n();

const codingOverview = ref<CodingAgentOverviewResponse | null>(null);
const codingLoading = ref(false);
const codingError = ref<string | null>(null);
let codingRequestId = 0;

const workerOverview = ref<WorkerRunOverviewResponse | null>(null);
const workerLoading = ref(false);
const workerError = ref<string | null>(null);
let workerRequestId = 0;

// endTime prop 缺失时一次刷新周期内固定，供两路请求与 sessions 明细共用。
let pinnedEndTime: number | null = null;

function resolveEndTime(): number {
  if (props.endTime !== undefined) return props.endTime;
  if (pinnedEndTime === null) pinnedEndTime = Date.now();
  return pinnedEndTime;
}

function currentQuery(): { period: AgentMetricsPeriod; endTime: number } {
  return { period: props.period, endTime: resolveEndTime() };
}

// 两路请求各自 try/catch：一路失败不拖垮另一路（分区各自展示错误与重试）。
async function loadCoding(): Promise<void> {
  const requestId = ++codingRequestId;
  codingLoading.value = true;
  codingError.value = null;
  try {
    const response = await agentMetricsApi.getCodingAgents(currentQuery());
    if (requestId !== codingRequestId) return;
    codingOverview.value = response;
  } catch (error) {
    if (requestId === codingRequestId) codingError.value = errorMessage(error);
  } finally {
    if (requestId === codingRequestId) codingLoading.value = false;
  }
}

async function loadWorkerRuns(): Promise<void> {
  const requestId = ++workerRequestId;
  workerLoading.value = true;
  workerError.value = null;
  try {
    const response = await agentMetricsApi.getWorkerRuns(currentQuery());
    if (requestId !== workerRequestId) return;
    workerOverview.value = response;
  } catch (error) {
    if (requestId === workerRequestId) workerError.value = errorMessage(error);
  } finally {
    if (requestId === workerRequestId) workerLoading.value = false;
  }
}

function load(): void {
  pinnedEndTime = Date.now();
  void Promise.all([loadCoding(), loadWorkerRuns()]);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const codingAgents = computed<CodingAgentSummary[]>(
  () => codingOverview.value?.agents ?? [],
);

onMounted(load);

const drawerVisible = ref(false);
const drawerAgent = ref<CodingAgentSummary | null>(null);
const sessions = ref<AgentSessionSummary[]>([]);
const sessionsLoading = ref(false);
const sessionsError = ref<string | null>(null);
let sessionsRequestId = 0;

const { windowWidth } = useDebouncedWindowSize(200);
const drawerWidth = computed(() =>
  Math.min(880, Math.max(360, Math.floor(windowWidth.value * 0.68))),
);

const drawerTitle = computed(() =>
  t("agentMetrics.drawer.title", { label: drawerAgent.value?.label ?? "" }),
);

function openAgent(agent: CodingAgentSummary): void {
  drawerAgent.value = agent;
  sessions.value = [];
  drawerVisible.value = true;
  void loadSessions();
}

async function loadSessions(): Promise<void> {
  const agent = drawerAgent.value;
  if (!agent) return;
  const requestId = ++sessionsRequestId;
  sessionsLoading.value = true;
  sessionsError.value = null;
  try {
    const response = await agentMetricsApi.getAgentSessions(
      agent.key,
      currentQuery(),
    );
    if (requestId !== sessionsRequestId) return;
    sessions.value = response.sessions;
  } catch (error) {
    if (requestId === sessionsRequestId)
      sessionsError.value = errorMessage(error);
  } finally {
    if (requestId === sessionsRequestId) sessionsLoading.value = false;
  }
}

const sessionColumns = computed<MetricColumn<AgentSessionSummary>[]>(() => [
  { field: "startedAt", header: t("agentMetrics.sessions.startedAt"), width: "150px", format: (row) => formatDateTime(row.startedAt) },
  { field: "durationMs", header: t("agentMetrics.sessions.duration"), width: "100px", format: (row) => formatDurationMs(row.durationMs) },
  { field: "requests", header: t("agentMetrics.sessions.requests"), width: "90px", format: (row) => formatNumber(row.requests) },
  { field: "totalTokens", header: t("agentMetrics.sessions.tokens"), width: "100px", format: (row) => formatTokenNumber(row.totalTokens) },
  { field: "estimatedCost", header: t("agentMetrics.sessions.cost"), width: "100px", format: (row) => formatCost(row.estimatedCost) },
]);

const workerTotalsLine = computed(() => {
  const totals = workerOverview.value?.totals;
  if (!totals) return [];
  return [
    { label: t("agentMetrics.worker.totals.runs"), value: formatNumber(totals.runs) },
    { label: t("agentMetrics.worker.totals.completed"), value: formatNumber(totals.completed) },
    { label: t("agentMetrics.worker.totals.failed"), value: formatNumber(totals.failed) },
    { label: t("agentMetrics.worker.totals.cancelled"), value: formatNumber(totals.cancelled) },
    { label: t("agentMetrics.worker.totals.running"), value: formatNumber(totals.running) },
    { label: t("agentMetrics.worker.totals.queued"), value: formatNumber(totals.queued) },
    { label: t("agentMetrics.worker.totals.other"), value: formatNumber(totals.other) },
    { label: t("agentMetrics.worker.totals.turns"), value: formatNumber(totals.turns) },
    { label: t("agentMetrics.worker.totals.toolCalls"), value: formatNumber(totals.toolCalls) },
    // 后端只有 input/output 两列，totals 的 tokens 口径取两者之和
    { label: t("agentMetrics.worker.totals.tokens"), value: formatTokenNumber(totals.inputTokens + totals.outputTokens) },
    { label: t("agentMetrics.worker.totals.cost"), value: formatCost(totals.cost) },
    { label: t("agentMetrics.worker.totals.avgDuration"), value: formatDurationMs(totals.avgDurationMs) },
  ];
});

const pluginRows = computed<WorkerPluginRow[]>(() =>
  (workerOverview.value?.byPlugin ?? []).map((row) => ({
    ...row,
    key: `${row.pluginId}@${row.version}`,
    // PrimeVue sorts on the raw value of the column, not its formatted text.
    tokens: row.inputTokens + row.outputTokens,
  })),
);

const pluginColumns = computed<MetricColumn<WorkerPluginRow>[]>(() => [
  { field: "runs", header: t("agentMetrics.worker.col.runs"), width: "90px", format: (row) => formatNumber(row.runs) },
  { field: "completed", header: t("agentMetrics.worker.col.completed"), width: "90px", format: (row) => formatNumber(row.completed) },
  { field: "failed", header: t("agentMetrics.worker.col.failed"), width: "90px", format: (row) => formatNumber(row.failed) },
  { field: "turns", header: t("agentMetrics.worker.col.turns"), width: "90px", format: (row) => formatNumber(row.turns) },
  { field: "toolCalls", header: t("agentMetrics.worker.col.toolCalls"), width: "100px", format: (row) => formatNumber(row.toolCalls) },
  { field: "tokens", header: t("agentMetrics.worker.col.tokens"), width: "110px", format: (row) => formatTokenNumber(row.tokens) },
  { field: "cost", header: t("agentMetrics.worker.col.cost"), width: "100px", format: (row) => formatCost(row.cost) },
  { field: "avgDurationMs", header: t("agentMetrics.worker.col.avgDuration"), width: "110px", format: (row) => formatDurationMs(row.avgDurationMs) },
]);

const profileColumns = computed<MetricColumn<WorkerProfileRow>[]>(() => [
  { field: "runs", header: t("agentMetrics.worker.col.runs"), width: "80px", format: (row) => formatNumber(row.runs) },
  { field: "tokens", header: t("agentMetrics.worker.col.tokens"), width: "90px", format: (row) => formatTokenNumber(row.tokens) },
  { field: "cost", header: t("agentMetrics.worker.col.cost"), width: "90px", format: (row) => formatCost(row.cost) },
]);

const statusTagSeverities = new Map<string, MetricTagSeverity>([
  ["running", "info"],
  ["completed", "success"],
  ["failed", "danger"],
  ["cancelled", "warn"],
  ["timed_out", "danger"],
  ["budget_exceeded", "warn"],
]);

function statusTagSeverity(status: string): MetricTagSeverity {
  return statusTagSeverities.get(status) ?? "secondary";
}

// byStatus 的 status 是开放字符串，未知状态回落为原值展示
function statusLabel(status: string): string {
  const key = `agentMetrics.status.${status}`;
  return te(key) ? t(key) : status;
}

const categoryTagSeverities: Record<CodingAgentSummary["category"], MetricTagSeverity> = {
  "coding-agent": "success",
  sdk: "info",
  script: "warn",
  browser: "info",
  worker: "secondary",
  unknown: "secondary",
};

const hasTrendData = computed(() =>
  (workerOverview.value?.trend ?? []).some(
    (point) => point.runs > 0 || point.cost > 0,
  ),
);

// bucketStart 为 epoch ms；粒度来自响应 granularity（24h→hour，7d/30d→day）
function bucketLabel(ts: number, granularity: "hour" | "day"): string {
  return new Intl.DateTimeFormat(locale.value === "zh-CN" ? "zh-CN" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    ...(granularity === "hour" ? { hour: "2-digit", minute: "2-digit" } : {}),
    hour12: false,
  }).format(new Date(ts));
}

const trendChartOption = computed(() => {
  const overview = workerOverview.value;
  if (!overview || overview.trend.length === 0) return {};
  const granularity = overview.granularity;
  const labels = overview.trend.map((point) =>
    bucketLabel(point.bucketStart, granularity),
  );
  const costs = overview.trend.map((point) => Number(point.cost.toFixed(4)));

  return {
    tooltip: {
      trigger: "axis",
      confine: true,
      formatter: (params: Array<{ dataIndex: number }>) => {
        const point = overview.trend[params[0]?.dataIndex ?? 0];
        if (!point) return "";
        return [
          bucketLabel(point.bucketStart, granularity),
          `${t("agentMetrics.trend.runs")}: ${formatNumber(point.runs)}`,
          `${t("agentMetrics.worker.col.completed")}: ${formatNumber(point.completed)}`,
          `${t("agentMetrics.worker.col.failed")}: ${formatNumber(point.failed)}`,
          `${t("agentMetrics.worker.col.tokens")}: ${formatTokenNumber(point.tokens)}`,
          `${t("agentMetrics.trend.cost")}: ${formatCost(point.cost)}`,
        ].join("<br/>");
      },
    },
    legend: {
      data: [t("agentMetrics.trend.runs"), t("agentMetrics.trend.cost")],
      bottom: 0,
    },
    grid: { left: "3%", right: "4%", bottom: "12%", top: "12%", containLabel: true },
    xAxis: {
      type: "category",
      data: labels,
      axisLabel: {
        rotate: granularity === "day" && props.period === "30d" ? 45 : 0,
        fontSize: 11,
      },
    },
    yAxis: [
      { type: "value", name: t("agentMetrics.trend.runs") },
      {
        type: "value",
        name: t("agentMetrics.trend.cost"),
        splitLine: { show: false },
        axisLabel: { formatter: "${value}" },
      },
    ],
    series: [
      {
        name: t("agentMetrics.trend.runs"),
        type: "bar",
        data: overview.trend.map((point) => point.runs),
        itemStyle: { color: statefulColors.info.base, borderRadius: [3, 3, 0, 0] },
      },
      {
        name: t("agentMetrics.trend.cost"),
        type: "line",
        yAxisIndex: 1,
        data: costs,
        itemStyle: { color: statefulColors.warning.base },
        lineStyle: { color: statefulColors.warning.base, width: 2 },
      },
    ],
  };
});

// estimatedCost === null 表示至少一个模型缺价，宁缺勿假
function formatCost(value: number | null): string {
  if (value === null) return t("agentMetrics.costUnknown");
  return `$${value.toFixed(4)}`;
}

// 与 WorkerMonitoringView 的本地 formatDuration 同口径（该函数未抽到 utils）
function formatDurationMs(value: number | null): string {
  if (value === null) return "—";
  if (value < 1000) return `${Math.round(value)} ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(1)} s`;
  return `${Math.floor(value / 60_000)}m ${Math.floor((value % 60_000) / 1000)}s`;
}

// 仓库无现成相对时间工具（utils/format、utils/date 均为绝对格式），本地实现；
// 以采样窗口 endTime 充当“现在”，避免接口往返耗时造成的新鲜度漂移。
function formatRelativeTime(ts: number | null): string {
  if (ts === null) return t("agentMetrics.neverActive");
  const now = codingOverview.value?.window.endTime ?? Date.now();
  const diffMs = Math.max(0, now - ts);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return t("agentMetrics.relative.justNow");
  if (minutes < 60) return t("agentMetrics.relative.minutesAgo", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("agentMetrics.relative.hoursAgo", { n: hours });
  return t("agentMetrics.relative.daysAgo", { n: Math.floor(hours / 24) });
}

// 抽屉状态声明在前，避免 watch 回调前向引用
watch(
  () => [props.period, props.endTime] as const,
  () => {
    drawerVisible.value = false; // 窗口口径变化后，抽屉里的旧会话明细不再成立
    load();
  },
);
</script>

<style scoped>
.agent-metrics-panel {
  width: 100%;
  min-width: 0;
}
.summary-loading,
.summary {
  margin-bottom: var(--space-md);
}
.summary {
  display: grid;
  gap: var(--space-sm);
}
.coverage-warning {
  justify-self: start;
}
.summary-item {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding: var(--space-sm) var(--space-md);
}
.summary-item dt {
  font-size: 12px;
  color: var(--color-muted);
}
.summary-item dd {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--color-ink);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.agent-metrics-panel :deep(.metrics-tab-panels) {
  padding-inline: 0;
}

:deep(.section-error) {
  margin-bottom: var(--space-md);
}
:deep(.error-message-text) {
  width: 100%;
}
.error-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.loading-stack {
  display: grid;
  gap: var(--space-lg);
}
.session-loading {
  gap: var(--space-sm);
}
.block-empty {
  padding-block: 40px;
}
.section-empty {
  padding-block: var(--space-lg);
}

.agent-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-md);
}
@media (min-width: 640px) {
  .agent-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (min-width: 1024px) {
  .agent-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
.agent-card {
  min-width: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  padding: var(--space-md) var(--space-lg);
  text-align: start;
  cursor: pointer;
}
.agent-card:hover {
  background: var(--color-row-hover);
}
.agent-card:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.agent-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-bottom: var(--space-sm);
}
.agent-label,
.profile-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-label {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-ink);
}
.profile-name {
  display: block;
  max-width: 240px;
}
.agent-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-sm);
  overflow-wrap: anywhere;
}
.stat-k {
  display: block;
  font-size: 12px;
  color: var(--color-muted);
}
.stat-v {
  font-size: 15px;
  font-weight: 600;
  color: var(--color-ink);
  font-variant-numeric: tabular-nums;
}
.agent-foot {
  display: block;
  margin-top: var(--space-sm);
  color: var(--color-muted);
  font-size: 12px;
}

.worker-totals {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs) var(--space-lg);
  padding: var(--space-sm) var(--space-md);
  margin: 0 0 var(--space-md);
  background: var(--color-fog);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-lg);
  font-size: 12px;
  color: var(--color-muted);
}
.totals-item {
  display: flex;
  gap: var(--space-xs);
}
.totals-item dd {
  margin: 0;
  font-weight: 600;
  color: var(--color-ink);
  font-variant-numeric: tabular-nums;
}
.section-title {
  margin: var(--space-md) 0 var(--space-sm);
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink);
}
.trend-chart {
  width: 100%;
  height: 280px;
}
.breakdown-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  align-items: start;
  gap: var(--space-md) var(--space-xl);
}
.breakdown-block {
  min-width: 0;
}
.tag-list,
.model-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
}
.tag-list {
  overflow-wrap: anywhere;
}

.ua-samples {
  margin-bottom: var(--space-md);
  padding: var(--space-sm) var(--space-md);
  background: var(--color-fog);
  border-radius: var(--radius-lg);
}
.ua-title {
  margin: 0 0 var(--space-xs);
  font-size: 12px;
  color: var(--color-muted);
}
.ua-line {
  display: block;
  font-size: 12px;
  line-height: 1.6;
  word-break: break-all;
}
.model-tags {
  gap: var(--space-xs);
}
.model-tags-more {
  border: 1px dashed var(--color-edge);
}
.plugin-id {
  font-weight: 500;
}
.vk-code {
  font: 12px var(--font-mono);
}
</style>
