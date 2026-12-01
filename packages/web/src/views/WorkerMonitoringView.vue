<template>
  <div class="worker-monitoring-view">
    <PageHeader
      class="worker-monitoring-page-header"
      eyebrow="AGENT RUNTIME"
      :title="t('workerMonitoring.title')"
      :subtitle="t('workerMonitoring.subtitle')"
    >
      <template #actions>
        <span class="refresh-badge">
          <span class="refresh-dot" />{{ t('workerMonitoring.autoRefresh') }}
        </span>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading" @click="load()">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
      </template>
    </PageHeader>

    <div class="stat-panel">
      <section
        v-for="group in statGroups"
        :key="group.title"
        class="stat-group"
      >
        <div class="stat-group-title">{{ group.title }}</div>
        <div class="stat-grid">
          <div
            v-for="item in group.items"
            :key="item.label"
            class="stat-cell"
          >
            <div class="stat-label">
              <span v-if="item.tone" class="stat-dot" :class="item.tone" />{{
                item.label
              }}
            </div>
            <div class="stat-value">{{ item.value }}</div>
          </div>
        </div>
      </section>
    </div>

    <Panel class="runs-panel" :title="t('workerMonitoring.runs')" flush>
      <template #actions>
        <Select
          :model-value="status"
          :options="statusOptions"
          option-label="label"
          option-value="value"
          size="small"
          show-clear
          :placeholder="t('workerMonitoring.allStatuses')"
          :aria-label="t('workerMonitoring.table.status')"
          class="status-filter"
          @update:model-value="handleStatusChange"
        />
        <Button size="small" severity="secondary" variant="outlined" :disabled="exporting" @click="exportCsv">
          <LoaderCircle v-if="exporting" :size="14" class="spin" aria-hidden="true" />
          <Download v-else :size="14" aria-hidden="true" />
          {{ t('workerMonitoring.exportCsv') }}
        </Button>
      </template>
      <DataTable
        :value="data?.items ?? []"
        :loading="loading"
        lazy
        paginator
        :rows="pageSize"
        :first="(page - 1) * pageSize"
        :total-records="data?.summary.total ?? 0"
        :paginator-template="paginatorTemplate"
        current-page-report-template="{currentPage} / {totalPages}"
        size="small"
        data-key="id"
        row-hover
        table-style="min-width: 1280px"
        :pt="{
          tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('workerMonitoring.runs') },
          bodyRow: { class: 'run-row' },
          pcPaginator: {
            prev: { 'aria-label': t('common.previous') },
            next: { 'aria-label': t('common.next') },
          },
        }"
        @page="handlePageChange"
        @row-click="openDetail($event.data)"
      >
        <Column field="plugin_id" :header="t('workerMonitoring.table.plugin')" style="min-width: 210px">
          <template #body="{ data: row }">
            <strong class="plugin-name">{{ row.plugin_id }}</strong>
            <code class="run-meta">{{ row.id }} · v{{ row.plugin_version }} · {{ row.model_profile }}</code>
          </template>
        </Column>
        <Column field="status" :header="t('workerMonitoring.table.status')">
          <template #body="{ data: row }">
            <Tag :severity="statusSeverity[row.status as AgentRunStatus]" :value="t(`workerMonitoring.status.${row.status}`)" />
          </template>
        </Column>
        <Column field="created_at" :header="t('workerMonitoring.table.createdAt')">
          <template #body="{ data: row }"><time class="num">{{ formatTime(row.created_at) }}</time></template>
        </Column>
        <Column field="duration_ms" :header="t('workerMonitoring.table.duration')">
          <template #body="{ data: row }"><span class="num">{{ formatDuration(row.duration_ms) }}</span></template>
        </Column>
        <Column :header="t('workerMonitoring.table.inputTokens')">
          <template #body="{ data: row }"><span class="num">{{ formatNumber(row.usage?.input_tokens ?? 0) }}</span></template>
        </Column>
        <Column :header="t('workerMonitoring.table.outputTokens')">
          <template #body="{ data: row }"><span class="num">{{ formatNumber(row.usage?.output_tokens ?? 0) }}</span></template>
        </Column>
        <Column :header="t('workerMonitoring.table.turnsTools')">
          <template #body="{ data: row }"><span class="num">{{ row.usage?.turn_count ?? 0 }} / {{ row.usage?.tool_call_count ?? 0 }}</span></template>
        </Column>
        <Column :header="t('workerMonitoring.table.cost')">
          <template #body="{ data: row }"><span class="num">{{ formatCost(row.usage?.cost ?? 0) }}</span></template>
        </Column>
        <Column field="error_message" :header="t('workerMonitoring.table.error')">
          <template #body="{ data: row }">
            <span class="error-cell" :title="row.error_message || undefined">{{ row.error_message || '—' }}</span>
          </template>
        </Column>
        <Column :header="t('workerMonitoring.table.actions')">
          <template #body="{ data: row }">
            <Button size="small" variant="text" @click.stop="openDetail(row)">{{ t('workerMonitoring.viewRun') }}</Button>
          </template>
        </Column>
        <template #empty><div class="table-empty">{{ t('common.noData') }}</div></template>
      </DataTable>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable, { type DataTablePageEvent } from "primevue/datatable";
import Select from "primevue/select";
import Tag from "primevue/tag";
import { Download, LoaderCircle, RefreshCw } from "lucide-vue-next";
import { useI18n } from "vue-i18n";
import {
  configApi,
  type AgentRunMonitoringItem,
  type AgentRunMonitoringResponse,
  type AgentRunStatus,
} from "@/api/config";
import PageHeader from "@/components/PageHeader.vue";

import Panel from "@/components/ui/Panel.vue";
import { useNotify } from "@/composables/useNotify";

const notify = useNotify();
const router = useRouter();
const { t } = useI18n();
const loading = ref(false);
const exporting = ref(false);
const status = ref<AgentRunStatus | null>(null);
const data = ref<AgentRunMonitoringResponse | null>(null);
const page = ref(1);
const pageSize = 20;
let refreshTimer: ReturnType<typeof setInterval> | undefined;
let latestRequest: symbol | undefined;

type StatTone = "info" | "warning" | "success";
interface StatItem {
  label: string;
  value: string;
  tone?: StatTone;
}
interface StatGroup {
  title: string;
  items: StatItem[];
}

const statGroups = computed<StatGroup[]>(() => {
  const s = data.value?.summary;
  const reuseRate =
    s && s.total > 0
      ? `${((s.snapshot_runs / s.total) * 100).toFixed(1)}%`
      : "—";
  return [
    {
      title: t("workerMonitoring.groups.tasks"),
      items: [
        {
          label: t("workerMonitoring.stats.totalTasks"),
          value: formatNumber(s?.total ?? 0),
        },
        {
          label: t("workerMonitoring.stats.running"),
          value: formatNumber(s?.running ?? 0),
          tone: "info",
        },
        {
          label: t("workerMonitoring.stats.queued"),
          value: formatNumber(s?.queued ?? 0),
          tone: "warning",
        },
        {
          label: t("workerMonitoring.stats.completed"),
          value: formatNumber(s?.completed ?? 0),
          tone: "success",
        },
      ],
    },
    {
      title: t("workerMonitoring.groups.usage"),
      items: [
        {
          label: t("workerMonitoring.stats.inputTokens"),
          value: formatNumber(s?.input_tokens ?? 0),
        },
        {
          label: t("workerMonitoring.stats.outputTokens"),
          value: formatNumber(s?.output_tokens ?? 0),
        },
        {
          label: t("workerMonitoring.stats.totalCost"),
          value: formatCost(s?.cost ?? 0),
        },
        {
          label: t("workerMonitoring.stats.avgDuration"),
          value:
            s?.avg_duration_ms == null
              ? "—"
              : formatDuration(Math.round(s.avg_duration_ms)),
        },
      ],
    },
    {
      title: t("workerMonitoring.groups.snapshots"),
      items: [
        {
          label: t("workerMonitoring.stats.snapshotsReady"),
          value: formatNumber(s?.snapshots.ready ?? 0),
        },
        {
          label: t("workerMonitoring.stats.snapshotSize"),
          value: formatSize(s?.snapshots.total_size ?? 0),
        },
        {
          label: t("workerMonitoring.stats.fileCount"),
          value: formatNumber(s?.snapshots.file_count ?? 0),
        },
        {
          label: t("workerMonitoring.stats.reuseRate"),
          value: reuseRate,
        },
      ],
    },
  ];
});

const paginatorTemplate = {
  "560px": "PrevPageLink CurrentPageReport NextPageLink",
  default: "PrevPageLink PageLinks NextPageLink",
};

function handlePageChange(event: DataTablePageEvent) {
  page.value = event.page + 1;
  void load(true);
}

const statusOptions = computed(() => [
  { label: t("workerMonitoring.allStatuses"), value: null },
  ...Object.keys(statusSeverity).map((value) => ({
    label: t(`workerMonitoring.status.${value}`),
    value,
  })),
]);

const statusSeverity: Record<
  AgentRunStatus,
  "secondary" | "info" | "success" | "warn" | "danger"
> = {
  queued: "secondary",
  running: "info",
  completed: "success",
  failed: "danger",
  cancelled: "warn",
  timed_out: "danger",
  budget_exceeded: "warn",
  expired: "secondary",
};

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function formatCost(value: number): string {
  return `$${value.toFixed(4)}`;
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10));
  return `${(bytes / 2 ** (10 * i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDuration(value: number | null): string {
  if (value === null) return "—";
  if (value < 1000) return `${value} ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(1)} s`;
  return `${Math.floor(value / 60_000)}m ${Math.floor((value % 60_000) / 1000)}s`;
}

function formatTime(value: number): string {
  return new Date(value).toLocaleString();
}

function openDetail(row: AgentRunMonitoringItem) {
  router.push({ name: "AgentRunDetail", params: { id: row.id } });
}

// 导出的是当前筛选下的全量行（分页拉取），而非仅当前已加载页；
// 上限防住异常大的导出 —— 超出时管理员应先收窄筛选。
const CSV_EXPORT_ROW_CAP = 2000;

async function exportCsv() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const rows: AgentRunMonitoringItem[] = [];
    const exportStatus = status.value ?? undefined;
    for (;;) {
      const page = await configApi.getAgentRunMonitoring({
        status: exportStatus,
        limit: 100,
        offset: rows.length,
      });
      rows.push(...page.items);
      if (page.items.length < 100 || rows.length >= CSV_EXPORT_ROW_CAP) break;
    }
    downloadCsv(rows);
    notify.success(
      t("workerMonitoring.exportDone", { count: rows.length }),
    );
  } catch (error: any) {
    notify.error(error?.message || t("workerMonitoring.exportFailed"));
  } finally {
    exporting.value = false;
  }
}

function csvEscape(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  // 防 CSV 公式注入：危险前缀且非纯数字时补单引号
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCsv(rows: AgentRunMonitoringItem[]) {
  const header = [
    "run_id",
    "plugin_id",
    "plugin_version",
    "model_profile",
    "source_type",
    "status",
    "created_at",
    "started_at",
    "completed_at",
    "duration_ms",
    "turn_count",
    "tool_call_count",
    "input_tokens",
    "output_tokens",
    "cost_usd",
    "error_code",
    "error_message",
  ];
  const lines = [header.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.plugin_id,
        row.plugin_version,
        row.model_profile,
        row.source_type,
        row.status,
        row.created_at ? new Date(row.created_at).toISOString() : "",
        row.started_at ? new Date(row.started_at).toISOString() : "",
        row.completed_at ? new Date(row.completed_at).toISOString() : "",
        row.duration_ms ?? "",
        row.usage?.turn_count ?? "",
        row.usage?.tool_call_count ?? "",
        row.usage?.input_tokens ?? "",
        row.usage?.output_tokens ?? "",
        row.usage?.cost ?? "",
        row.error_code ?? "",
        row.error_message ?? "",
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  // BOM 保证 Excel 中文不乱码
  const blob = new Blob([`\uFEFF${lines.join("\n")}`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  anchor.download = `agent-runs-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

// Place user-selected filters and pages ahead of any in-flight auto-refresh.
async function load(replacePending = false) {
  if (loading.value && !replacePending) return;
  const request = Symbol();
  latestRequest = request;
  loading.value = true;
  try {
    const result = await configApi.getAgentRunMonitoring({
      status: status.value ?? undefined,
      limit: pageSize,
      offset: (page.value - 1) * pageSize,
    });
    if (latestRequest === request) data.value = result;
  } catch (error: any) {
    if (latestRequest === request) notify.error(error?.message || t("workerMonitoring.loadFailed"));
  } finally {
    if (latestRequest === request) loading.value = false;
  }
}

// 切换状态筛选时结果集变化，回到第一页避免 offset 越界
function handleStatusChange(value: AgentRunStatus | null) {
  status.value = value;
  page.value = 1;
  void load(true);
}

onMounted(() => {
  load();
  refreshTimer = setInterval(load, 10_000);
});

onBeforeUnmount(() => {
  latestRequest = undefined;
  if (refreshTimer !== undefined) clearInterval(refreshTimer);
});
</script>

<style scoped>
.worker-monitoring-view {
  min-width: 0;
  padding-bottom: 32px;
}
.worker-monitoring-page-header {
  margin-bottom: 24px;
}

.refresh-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--color-neutral-200);
  border-radius: 999px;
  background: var(--color-neutral-0);
  font-size: 12px;
  color: var(--color-neutral-700);
}
.refresh-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success);
}

.stat-panel {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: 12px;
}
.stat-group {
  min-width: 0;
  padding: 14px 20px 16px;
}
.stat-group + .stat-group {
  border-left: 1px solid var(--color-neutral-200);
}
.stat-group-title {
  margin-bottom: 12px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--color-neutral-700);
}
.stat-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 16px;
}
.stat-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--color-neutral-700);
  overflow-wrap: anywhere;
}
.stat-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.stat-dot.info {
  background: var(--color-info);
}
.stat-dot.warning {
  background: var(--color-warning);
}
.stat-dot.success {
  background: var(--color-success);
}
.stat-value {
  margin-top: 2px;
  font-size: 20px;
  font-weight: 600;
  color: var(--color-neutral-900);
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

.runs-panel {
  margin-top: 16px;
}
.status-filter {
  width: 11rem;
  max-width: 100%;
}
.runs-panel :deep(.run-row) {
  cursor: pointer;
}
.plugin-name {
  font-weight: 600;
}
.run-meta {
  display: block;
  font-size: 12px;
  color: var(--color-muted);
  overflow-wrap: anywhere;
}
.error-cell {
  display: block;
  width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.table-empty {
  padding: 24px 0;
  color: var(--color-muted);
  text-align: center;
}
.num {
  font-family: var(--font-mono);
  white-space: nowrap;
}

@media (max-width: 960px) {
  .stat-panel {
    grid-template-columns: 1fr;
  }
  .stat-group + .stat-group {
    border-left: none;
    border-top: 1px solid var(--color-neutral-200);
  }
}
@media (max-width: 560px) {
  .runs-panel :deep(.panel__head) {
    flex-wrap: wrap;
    padding-block: 10px;
  }
  .runs-panel :deep(.panel__actions) {
    justify-content: flex-start;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .spin {
    animation: spin 0.9s linear infinite;
  }
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
