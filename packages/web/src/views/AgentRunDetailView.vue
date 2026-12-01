<template>
  <div class="agent-run-detail-view">
    <PageHeader
      class="agent-run-page-header"
      eyebrow="AGENT RUNTIME"
      :title="t('agentRunDetail.title')"
    >
      <template #prefix>
        <Button size="small" variant="text" rounded :aria-label="t('agentRunDetail.backToList')" @click="goBack">
          <ArrowLeft :size="16" aria-hidden="true" />
        </Button>
      </template>
      <template #title-extra>
        <code class="run-id">{{ runId }}</code>
        <Tag v-if="run" :severity="statusSeverity[run.status]" :value="t(`workerMonitoring.status.${run.status}`)" />
      </template>
      <template v-if="run" #subtitle>
        <code>{{ run.plugin.id }}@{{ run.plugin.version }}</code>
        · {{ run.model_profile }}
        · {{ sourceLabel }}
      </template>
      <template #actions>
        <span v-if="isActive" class="refresh-badge">
          <span class="refresh-dot" />{{ t('agentRunDetail.liveBadge') }}
        </span>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading" @click="load()">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
      </template>
    </PageHeader>

    <Message v-if="run?.error" severity="error" :closable="false" class="error-alert">
      <strong>{{ run.error.code }}</strong>
      <div>{{ run.error.message || '—' }}</div>
    </Message>

    <div class="stat-panel">
      <div v-for="item in summaryItems" :key="item.label" class="stat-cell">
        <div class="stat-label">{{ item.label }}</div>
        <div class="stat-value">{{ item.value }}</div>
      </div>
    </div>

    <div class="body-grid">
      <div class="side-column">
        <Panel :title="t('agentRunDetail.lifecycle')">
          <Timeline v-if="lifecycleSteps.length" :value="lifecycleSteps" data-key="key" class="lifecycle">
            <template #marker="{ item }">
              <span class="lifecycle-marker" :class="[item.type, { pending: item.pending }]" aria-hidden="true" />
            </template>
            <template #connector="{ item }">
              <span class="lifecycle-connector" :class="{ pending: item.pending }" aria-hidden="true" />
            </template>
            <template #content="{ item }">
              <div class="lifecycle-step">
                <strong>{{ item.title }}</strong>
                <span class="num">{{ item.time }}</span>
              </div>
            </template>
          </Timeline>
        </Panel>

        <Panel v-if="run" :title="t('agentRunDetail.meta')">
          <DescriptionList single>
            <DescriptionItem
              :label="t('agentRunDetail.metaFields.plugin')"
            >
              <code>{{ run.plugin.id }}@{{ run.plugin.version }}</code>
            </DescriptionItem>
            <DescriptionItem
              :label="t('agentRunDetail.metaFields.digest')"
            >
              <code class="digest">{{ run.plugin.digest }}</code>
            </DescriptionItem>
            <DescriptionItem
              :label="t('agentRunDetail.metaFields.sourceType')"
            >
              {{ sourceLabel }}
            </DescriptionItem>
            <DescriptionItem
              v-if="run.source.snapshot_id"
              :label="t('agentRunDetail.metaFields.snapshot')"
            >
              <code>{{ run.source.snapshot_id }}</code>
            </DescriptionItem>
            <DescriptionItem
              v-if="run.source.requested_ref"
              :label="t('agentRunDetail.metaFields.requestedRef')"
            >
              <code>{{ run.source.requested_ref }}</code>
            </DescriptionItem>
            <DescriptionItem
              v-if="run.source.commit"
              :label="t('agentRunDetail.metaFields.commit')"
            >
              <code>{{ run.source.commit }}</code>
            </DescriptionItem>
            <DescriptionItem
              :label="t('agentRunDetail.metaFields.modelProfile')"
            >
              <code>{{ run.model_profile }}</code>
            </DescriptionItem>
            <DescriptionItem
              :label="t('agentRunDetail.metaFields.user')"
            >
              {{ run.user_id }}
            </DescriptionItem>
            <DescriptionItem
              :label="t('agentRunDetail.metaFields.virtualKey')"
            >
              {{ run.virtual_key_id }}
            </DescriptionItem>
            <DescriptionItem
              :label="t('agentRunDetail.metaFields.createdAt')"
            >
              {{ formatTime(run.created_at) }}
            </DescriptionItem>
            <DescriptionItem
              v-if="run.started_at"
              :label="t('agentRunDetail.metaFields.startedAt')"
            >
              {{ formatTime(run.started_at) }}
            </DescriptionItem>
            <DescriptionItem
              v-if="run.completed_at"
              :label="t('agentRunDetail.metaFields.completedAt')"
            >
              {{ formatTime(run.completed_at) }}
            </DescriptionItem>
            <DescriptionItem
              v-if="run.cancellation_requested_at"
              :label="t('agentRunDetail.metaFields.cancelRequestedAt')"
            >
              {{ formatTime(run.cancellation_requested_at) }}
            </DescriptionItem>
            <DescriptionItem
              :label="t('agentRunDetail.metaFields.expiresAt')"
            >
              {{ formatTime(run.expires_at) }}
            </DescriptionItem>
          </DescriptionList>
        </Panel>
      </div>

      <Panel class="events-panel" :title="t('agentRunDetail.events')">
        <template v-if="detail?.events_truncated" #actions>
          <Tag severity="warn" :value="t('agentRunDetail.eventsTruncated', { max: detail.events.length })" />
        </template>
        <div class="events-body">
          <Empty
            v-if="detail && detail.events.length === 0"
            :description="t('agentRunDetail.eventsEmpty')"
            class="events-empty"
          />
          <AgentRunEventTrace v-else :events="detail?.events ?? []" />
        </div>
      </Panel>
    </div>

    <Panel class="related-panel" :title="t('agentRunDetail.relatedRequests')" flush>
      <template #actions>
        <span class="num">{{ relatedTotal }}</span>
      </template>
      <Empty
        v-if="relatedRequests.length === 0 && !relatedLoading"
        :description="t('agentRunDetail.relatedRequestsEmpty')"
        class="related-empty"
      />
      <DataTable
        v-else
        :value="relatedRequests"
        :loading="relatedLoading"
        size="small"
        data-key="id"
        table-style="min-width: 830px"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('agentRunDetail.relatedRequests') } }"
      >
        <Column field="created_at" :header="t('agentRunDetail.relatedTable.time')">
          <template #body="{ data }"><time class="num">{{ formatTime(data.created_at) }}</time></template>
        </Column>
        <Column field="model" :header="t('agentRunDetail.relatedTable.model')">
          <template #body="{ data }"><code class="related-model" :title="data.model || undefined">{{ data.model || '—' }}</code></template>
        </Column>
        <Column field="status" :header="t('agentRunDetail.relatedTable.status')">
          <template #body="{ data }">
            <Tag :severity="data.status === 'success' ? 'success' : 'danger'" :value="t(data.status === 'success' ? 'common.success' : 'common.failed')" />
          </template>
        </Column>
        <Column :header="t('agentRunDetail.relatedTable.tokens')">
          <template #body="{ data }"><span class="num">{{ formatNumber(data.prompt_tokens) }} / {{ formatNumber(data.completion_tokens) }}</span></template>
        </Column>
        <Column field="response_time" :header="t('agentRunDetail.relatedTable.latency')">
          <template #body="{ data }"><span class="num">{{ formatDuration(data.response_time) }}</span></template>
        </Column>
        <Column field="cache_hit" :header="t('agentRunDetail.relatedTable.cache')">
          <template #body="{ data }">{{ data.cache_hit === 1 ? t('apiRequests.filterCacheHit') : '—' }}</template>
        </Column>
      </DataTable>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Message from "primevue/message";
import Tag from "primevue/tag";
import Timeline from "primevue/timeline";
import { ArrowLeft, LoaderCircle, RefreshCw } from "lucide-vue-next";
import AgentRunEventTrace from "./AgentRunEventTrace.vue";
import PageHeader from "@/components/PageHeader.vue";
import DescriptionItem from "@/components/ui/DescriptionItem.vue";
import DescriptionList from "@/components/ui/DescriptionList.vue";
import Panel from "@/components/ui/Panel.vue";
import { Empty } from "@/components/ui/empty";
import { useNotify } from "@/composables/useNotify";
import { useAuthStore } from "@/stores/auth";
import { streamSSE } from "@/utils/sse";
import {
  configApi,
  type AgentRunDetailResponse,
  type AgentRunEvent,
  type AgentRunStatus,
} from "@/api/config";
import {
  apiRequestApi,
  type ApiRequest,
} from "@/api/api-request";

const POLL_INTERVAL_MS = 5000;
const ACTIVE_STATUSES: readonly AgentRunStatus[] = ["queued", "running"];
// 镜像 shared 的 TERMINAL_RUN_EVENT_TYPES：收到终局事件后拉一次最终状态并停止实时
const TERMINAL_EVENT_TYPES = new Set(["run.completed", "run.failed", "run.cancelled"]);

const route = useRoute();
const router = useRouter();
const notify = useNotify();
const authStore = useAuthStore();
const { t } = useI18n();

const loading = ref(false);
const detail = ref<AgentRunDetailResponse | null>(null);
const relatedRequests = ref<ApiRequest[]>([]);
const relatedTotal = ref(0);
const relatedLoading = ref(false);
let pollTimer: ReturnType<typeof setInterval> | undefined;
let streamAbort: AbortController | null = null;
let latestRequest: symbol | undefined;
let latestRelatedRequest: symbol | undefined;

const runId = computed(() => String(route.params.id ?? ""));
const run = computed(() => detail.value?.run ?? null);
const isActive = computed(
  () => run.value !== null && ACTIVE_STATUSES.includes(run.value.status),
);

const sourceLabel = computed(() => {
  if (!run.value) return "";
  return run.value.source.type === "snapshot"
    ? t("agentRunDetail.sourceTypes.snapshot", "Snapshot")
    : t("agentRunDetail.sourceTypes.publicGit", "Public Git");
});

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

interface StatItem {
  label: string;
  value: string;
}

const summaryItems = computed<StatItem[]>(() => {
  const r = run.value;
  const usage = r?.usage ?? null;
  const durationMs = r?.duration_ms ?? null;
  const throughput =
    usage && durationMs && durationMs > 0 && r?.completed_at
      ? (usage.output_tokens / (durationMs / 1000)).toFixed(1)
      : null;
  return [
    {
      label: t("agentRunDetail.summary.duration"),
      value: formatDuration(durationMs),
    },
    {
      label: t("agentRunDetail.summary.turns"),
      value: formatNumber(usage?.turn_count ?? 0),
    },
    {
      label: t("agentRunDetail.summary.toolCalls"),
      value: formatNumber(usage?.tool_call_count ?? 0),
    },
    {
      label: t("agentRunDetail.summary.inputTokens"),
      value: formatNumber(usage?.input_tokens ?? 0),
    },
    {
      label: t("agentRunDetail.summary.outputTokens"),
      value: formatNumber(usage?.output_tokens ?? 0),
    },
    {
      label: t("agentRunDetail.summary.cost"),
      value: formatCost(usage?.cost ?? 0),
    },
    {
      label: t("agentRunDetail.summary.throughput"),
      value: throughput ?? "—",
    },
  ];
});

interface LifecycleStep {
  key: string;
  title: string;
  time: string;
  type: "default" | "info" | "success" | "warning" | "error";
  pending: boolean;
}

const lifecycleSteps = computed<LifecycleStep[]>(() => {
  const r = run.value;
  if (!r) return [];
  const steps: LifecycleStep[] = [
    {
      key: "queued",
      title: t("agentRunDetail.lifecycleSteps.queued"),
      time: formatTime(r.created_at),
      type: "default",
      pending: false,
    },
  ];
  if (r.started_at !== null) {
    steps.push({
      key: "started",
      title: t("agentRunDetail.lifecycleSteps.started"),
      time: formatTime(r.started_at),
      type: "info",
      pending: false,
    });
  } else {
    steps.push({
      key: "started",
      title: t("agentRunDetail.lifecycleSteps.started"),
      time: "—",
      type: "info",
      pending: true,
    });
  }
  if (r.cancellation_requested_at !== null) {
    steps.push({
      key: "cancel",
      title: t("agentRunDetail.lifecycleSteps.cancelRequested"),
      time: formatTime(r.cancellation_requested_at),
      type: "warning",
      pending: false,
    });
  }
  const terminalTime = r.completed_at;
  steps.push({
    key: "terminal",
    title: `${t("agentRunDetail.lifecycleSteps.terminal")} · ${t(
      `workerMonitoring.status.${r.status}`,
    )}`,
    time: terminalTime !== null ? formatTime(terminalTime) : "—",
    type:
      r.status === "completed"
        ? "success"
        : r.status === "cancelled" || r.status === "budget_exceeded"
          ? "warning"
          : r.status === "queued" || r.status === "running"
            ? "info"
            : "error",
    pending: terminalTime === null,
  });
  return steps;
});

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function formatCost(value: number): string {
  return `$${value.toFixed(4)}`;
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

function stopPolling() {
  if (pollTimer !== undefined) {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }
}

function stopLive() {
  stopPolling();
  if (streamAbort) {
    streamAbort.abort();
    streamAbort = null;
  }
}

function maxEventSeq(): number {
  return (detail.value?.events ?? []).reduce(
    (max, event) => Math.max(max, event.seq),
    0,
  );
}

function mergeStreamEvent(incoming: AgentRunEvent) {
  const events = detail.value?.events;
  if (!events) return;
  if (events.some((event) => event.seq === incoming.seq)) return;
  events.push(incoming);
  events.sort((a, b) => a.seq - b.seq);
}

function schedulePolling() {
  stopPolling();
  if (isActive.value) {
    pollTimer = setInterval(() => load(), POLL_INTERVAL_MS);
  }
}

// 实时优先：SSE 订阅（lastEventId 续传 + seq 去重）；断流时降级 5s 轮询，
// 每次轮询刷新都会重试 SSE，自愈。
function startLive() {
  stopLive();
  if (!isActive.value || !runId.value) return;
  const controller = new AbortController();
  streamAbort = controller;
  streamSSE(`/api/admin/agent-runs/${runId.value}/events`, {
    token: authStore.token ?? undefined,
    lastEventId: String(maxEventSeq()),
    signal: controller.signal,
    onEvent: (sse) => {
      if (controller.signal.aborted || !sse.data) return;
      try {
        const parsed = JSON.parse(sse.data) as AgentRunEvent;
        mergeStreamEvent(parsed);
        if (TERMINAL_EVENT_TYPES.has(parsed.type)) {
          void load();
        }
      } catch {
        // 坏帧忽略，等下一事件
      }
    },
  })
    .catch(() => {
      if (isActive.value && !controller.signal.aborted) {
        schedulePolling();
      }
    })
    .finally(() => {
      if (streamAbort === controller) streamAbort = null;
    });
}

async function loadRelated(id: string) {
  const request = Symbol();
  latestRelatedRequest = request;
  relatedLoading.value = true;
  try {
    const result = await apiRequestApi.getAll({ runId: id, pageSize: 50 });
    if (latestRelatedRequest !== request || id !== runId.value) return;
    relatedRequests.value = result.data;
    relatedTotal.value = result.total;
  } catch {
    if (latestRelatedRequest === request) notify.error(t("agentRunDetail.relatedRequestsLoadFailed"));
  } finally {
    if (latestRelatedRequest === request) relatedLoading.value = false;
  }
}

async function load() {
  const id = runId.value;
  if (loading.value || !id) return;
  const request = Symbol();
  latestRequest = request;
  loading.value = true;
  try {
    const result = await configApi.getAgentRunDetail(id);
    if (latestRequest !== request || id !== runId.value) return;
    detail.value = result;
    startLive();
    void loadRelated(id);
  } catch (error: any) {
    if (latestRequest === request) notify.error(error?.message || t("agentRunDetail.loadFailed"));
  } finally {
    if (latestRequest === request) loading.value = false;
  }
}

function goBack() {
  router.push({ name: "WorkerMonitoring" });
}

watch(
  () => route.params.id,
  () => {
    stopLive();
    latestRequest = latestRelatedRequest = undefined;
    detail.value = null;
    relatedRequests.value = [];
    relatedTotal.value = 0;
    loading.value = relatedLoading.value = false;
    void load();
  },
);

onMounted(load);
onBeforeUnmount(() => {
  latestRequest = latestRelatedRequest = undefined;
  stopLive();
});
</script>

<style scoped>
.agent-run-detail-view {
  max-width: 1400px;
  margin: 0 auto;
  padding-bottom: 32px;
}
.agent-run-page-header {
  margin-bottom: 16px;
}
.run-id {
  font-size: 12px;
  color: var(--color-neutral-700);
  word-break: break-all;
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
  background: var(--color-info);
}

.error-alert {
  margin-bottom: 16px;
}

.stat-panel {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 0;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: 10px;
  margin-bottom: 16px;
}
.stat-cell {
  min-width: 0;
  padding: 14px 16px 16px;
}
.stat-cell + .stat-cell {
  border-left: 1px solid var(--color-neutral-200);
}
.stat-label {
  font-size: 12px;
  color: var(--color-neutral-700);
  overflow-wrap: anywhere;
}
.stat-value {
  margin-top: 2px;
  font-size: 20px;
  font-weight: 600;
  color: var(--color-neutral-800);
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

.body-grid {
  display: grid;
  grid-template-columns: minmax(0, 360px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.side-column {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
.digest {
  font-size: 11px;
  word-break: break-all;
}

.body-grid :deep(.panel) {
  margin-bottom: 0;
}
.lifecycle :deep(.p-timeline-event-opposite) {
  display: none;
}
.lifecycle-marker {
  --marker-color: var(--color-neutral-500);
  width: 12px;
  height: 12px;
  border: 2px solid var(--marker-color);
  border-radius: 50%;
  background: var(--marker-color);
}
.lifecycle-marker.info { --marker-color: var(--color-info); }
.lifecycle-marker.success { --marker-color: var(--color-success); }
.lifecycle-marker.warning { --marker-color: var(--color-warning); }
.lifecycle-marker.error { --marker-color: var(--color-error); }
.lifecycle-marker.pending { background: transparent; }
.lifecycle-connector {
  flex: auto;
  border-left: 1px solid var(--color-edge);
}
.lifecycle-connector.pending { border-left-style: dashed; }
.lifecycle-step {
  display: grid;
  gap: 2px;
  padding-bottom: 14px;
  font-size: 13px;
}
.lifecycle-step .num {
  color: var(--color-muted);
  font-size: 12px;
}
.events-panel :deep(.panel__head) {
  flex-wrap: wrap;
  padding-block: 8px;
}
.events-panel :deep(.p-tag-label) {
  white-space: normal;
}
.events-body {
  max-height: calc(100vh - 220px);
  overflow: auto;
}
.events-empty {
  padding: 48px 0;
}
.related-panel {
  margin-top: 16px;
}
.related-empty {
  padding: 24px 14px;
}
.related-model {
  display: block;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.num {
  font-family: var(--font-mono);
}
@media (max-width: 1100px) {
  .body-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .stat-panel {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .stat-cell:nth-child(5) {
    border-left: none;
  }
  .stat-cell:nth-child(n + 5) {
    border-top: 1px solid var(--color-neutral-200);
  }
}
@media (max-width: 600px) {
  .stat-panel {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .stat-cell:nth-child(odd) {
    border-left: none;
  }
  .stat-cell:nth-child(n + 3) {
    border-top: 1px solid var(--color-neutral-200);
  }
  .events-body {
    max-height: none;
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
