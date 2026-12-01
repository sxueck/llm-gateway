<template>
  <div class="expert-statistics">
    <dl class="kpi-grid">
      <div v-for="kpi in kpis" :key="kpi.key" class="kpi">
        <dt>{{ kpi.label }}</dt>
        <dd class="kpi__value">
          <span>{{ kpi.value }}</span>
          <small v-if="kpi.unit">{{ kpi.unit }}</small>
        </dd>
      </div>
    </dl>

    <Panel :title="t('expertRouting.routingDistribution')">
      <div class="dist-list">
        <div v-for="bar in distributionBars" :key="bar.source" class="dist-row">
          <span class="dist-row__label" :title="bar.label">{{ bar.label }}</span>
          <ProgressBar
            :value="getSourcePercentage(bar.source)"
            :show-value="false"
            class="dist-row__bar"
            :aria-label="bar.label"
            :pt="{ value: { style: { background: bar.color } } }"
          />
          <span class="num dist-row__count">{{ statistics.routeSourceDistribution?.[bar.source] || 0 }}</span>
        </div>
      </div>
    </Panel>

    <div class="dist-grid">
      <Panel :title="t('expertRouting.ui.difficultyDistribution')">
        <div class="dist-list">
          <div
            v-for="(count, level) in statistics.difficultyDistribution"
            :key="`difficulty-${level}`"
            class="dist-row"
          >
            <span class="dist-row__label" :title="levelLabel(String(level))">{{ levelLabel(String(level)) }}</span>
            <ProgressBar
              :value="getDistributionPercentage(statistics.difficultyDistribution, count)"
              :show-value="false"
              class="dist-row__bar"
              :aria-label="levelLabel(String(level))"
              :pt="{ value: { style: { background: bandColor(String(level)) } } }"
            />
            <span class="num dist-row__count">{{ count }}</span>
          </div>
          <div v-if="!hasDistributionData(statistics.difficultyDistribution)" class="empty">
            {{ t('expertRouting.ui.noDifficultyObservations') }}
          </div>
        </div>
      </Panel>

      <Panel :title="t('expertRouting.ui.bandDistribution')">
        <div class="dist-list">
          <div
            v-for="(count, band) in statistics.bandDistribution"
            :key="`band-${band}`"
            class="dist-row"
          >
            <span class="dist-row__label" :title="levelLabel(String(band))">{{ levelLabel(String(band)) }}</span>
            <ProgressBar
              :value="getDistributionPercentage(statistics.bandDistribution, count)"
              :show-value="false"
              class="dist-row__bar"
              :aria-label="levelLabel(String(band))"
              :pt="{ value: { style: { background: bandColor(String(band)) } } }"
            />
            <span class="num dist-row__count">{{ count }}</span>
          </div>
          <div v-if="!hasDistributionData(statistics.bandDistribution)" class="empty">
            {{ t('expertRouting.ui.noBandObservations') }}
          </div>
        </div>
      </Panel>
    </div>

    <Panel :title="t('expertRouting.logs')" flush>
      <DataTable
        :value="logs"
        :loading="loading"
        data-key="id"
        size="small"
        table-style="min-width: 900px"
        class="log-table"
        :paginator="logs.length > 0"
        :rows="10"
        :page-link-size="5"
        paginator-template="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('expertRouting.logs') } }"
      >
        <Column :header="t('expertRouting.classificationResult')" style="min-width: 180px">
          <template #body="{ data }">
            <span class="cell" :title="data.classification_result">{{ data.classification_result }}</span>
          </template>
        </Column>
        <Column :header="t('expertRouting.source')" style="min-width: 110px">
          <template #body="{ data }">
            <Tag :severity="sourceSeverity(data.route_source)" :value="formatRouteSource(data.route_source)" />
          </template>
        </Column>
        <Column :header="t('expertRouting.selectedExpert')" style="min-width: 160px">
          <template #body="{ data }">
            <span class="cell" :title="data.selected_expert_name">{{ data.selected_expert_name }}</span>
          </template>
        </Column>
        <Column :header="t('expertRouting.classificationTime')" style="min-width: 100px">
          <template #body="{ data }">
            <span class="num">{{ data.classification_time }} ms</span>
          </template>
        </Column>
        <Column :header="t('common.actions')" style="min-width: 90px">
          <template #body="{ data }">
            <Button size="small" variant="text" class="detail-link" @click="handleLogClick(data)">
              <span>{{ t('common.details') }}</span>
            </Button>
          </template>
        </Column>
        <template #empty>
          <div class="empty">{{ t('expertRouting.ui.noLogs') }}</div>
        </template>
      </DataTable>
    </Panel>

    <Dialog
      v-model:visible="showLogDetailModal"
      modal
      :header="t('expertRouting.logDetails')"
      :style="{ width: '1000px', maxWidth: '92vw' }"
      :draggable="false"
      class="log-dialog"
    >
      <div class="log-detail-scroll">
        <div v-if="logDetailLoading" class="state" role="status" :aria-label="t('common.loading')">
          <ProgressSpinner class="spinner" />
        </div>

        <div v-else-if="selectedLogDetail" class="log-detail">
          <Panel :title="t('expertRouting.basicInfo')">
            <DescriptionList>
              <DescriptionItem :label="t('expertRouting.classificationResult')">
                {{ selectedLogDetail.classification_result }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.ui.routeSource')">
                <Tag
                  :severity="sourceSeverity(selectedLogDetail.route_source)"
                  :value="
                    selectedLogDetail.route_source
                      ? formatRouteSource(selectedLogDetail.route_source)
                      : t('expertRouting.ui.notAvailable')
                  "
                />
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.selectedExpert')">
                {{ selectedLogDetail.selected_expert_name }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.ui.promptTokensEst')">
                <span class="num">{{ selectedLogDetail.prompt_tokens ?? '-' }}</span>
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.classifierModel')">
                <span class="code">{{ selectedLogDetail.classifier_model }}</span>
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.ui.cleanedLength')">
                <span class="num">{{ selectedLogDetail.cleaned_content_length ?? '-' }}</span>
                {{ t('expertRouting.ui.chars') }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.classificationTime')">
                <span class="num">{{ selectedLogDetail.classification_time }} ms</span>
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.ui.difficultyBand')">
                {{ selectedLogDetail.difficulty || '-' }} / {{ selectedLogDetail.band || '-' }}
              </DescriptionItem>
              <DescriptionItem :label="t('common.time')">
                <time class="num">{{ formatTimestamp(selectedLogDetail.created_at) }}</time>
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.verdictReused')">
                {{
                  selectedLogDetail.verdict_reused != null
                    ? selectedLogDetail.verdict_reused
                      ? t('expertRouting.ui.yes')
                      : t('expertRouting.ui.no')
                    : '-'
                }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.ui.classifierLatency')" wide>
                <span class="num">
                  {{
                    selectedLogDetail.classifier_time_ms !== null &&
                    selectedLogDetail.classifier_time_ms !== undefined
                      ? `${selectedLogDetail.classifier_time_ms} ms`
                      : '-'
                  }}
                </span>
              </DescriptionItem>
            </DescriptionList>
          </Panel>

          <Accordion multiple :value="openSections" class="log-sections" @update:value="setOpenSections">
            <AccordionPanel value="original">
              <AccordionHeader>{{ t('expertRouting.originalRequest') }}</AccordionHeader>
              <AccordionContent>
                <CodeBlock
                  v-if="selectedLogDetail.original_request"
                  :code="JSON.stringify(selectedLogDetail.original_request, null, 2)"
                  language="json"
                />
                <div v-else class="empty">{{ t('common.noData') }}</div>
              </AccordionContent>
            </AccordionPanel>
            <AccordionPanel value="classifierRequest">
              <AccordionHeader>{{ t('expertRouting.classifierRequest') }}</AccordionHeader>
              <AccordionContent>
                <CodeBlock
                  v-if="selectedLogDetail.classifier_request"
                  :code="JSON.stringify(selectedLogDetail.classifier_request, null, 2)"
                  language="json"
                />
                <div v-else class="empty">{{ t('common.noData') }}</div>
              </AccordionContent>
            </AccordionPanel>
            <AccordionPanel value="classifierResponse">
              <AccordionHeader>{{ t('expertRouting.classifierResponse') }}</AccordionHeader>
              <AccordionContent>
                <CodeBlock
                  v-if="selectedLogDetail.classifier_response"
                  :code="JSON.stringify(selectedLogDetail.classifier_response, null, 2)"
                  language="json"
                />
                <div v-else class="empty">{{ t('common.noData') }}</div>
              </AccordionContent>
            </AccordionPanel>
          </Accordion>
        </div>
      </div>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import Accordion from "primevue/accordion";
import AccordionContent from "primevue/accordioncontent";
import AccordionHeader from "primevue/accordionheader";
import AccordionPanel from "primevue/accordionpanel";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Dialog from "primevue/dialog";
import ProgressBar from "primevue/progressbar";
import ProgressSpinner from "primevue/progressspinner";
import Tag from "primevue/tag";
import { statefulColors } from "@/styles/color-tokens";
import {
  expertRoutingApi,
  type ExpertRoutingLog,
  type ExpertRoutingLogDetail,
  type ExpertRoutingStatistics as Statistics,
} from "@/api/expert-routing";
import CodeBlock from "@/components/ui/CodeBlock.vue";
import DescriptionItem from "@/components/ui/DescriptionItem.vue";
import DescriptionList from "@/components/ui/DescriptionList.vue";
import Panel from "@/components/ui/Panel.vue";
import { useNotify } from "@/composables/useNotify";
import { formatTimestamp } from "@/utils/common";

interface Props {
  configId: string;
}

const props = defineProps<Props>();

const { t } = useI18n();
const notify = useNotify();

const statistics = ref<Statistics>({
  totalRequests: 0,
  avgClassificationTime: 0,
  routeSourceDistribution: {},
  cleaningStats: { avgPromptTokens: 0, avgCleanedLength: 0, totalRequests: 0 },
  difficultyDistribution: {},
  bandDistribution: {},
  failOpenRate: null,
  estimatedSavingVsHighBand: null,
  limitations: [],
});
const logs = ref<ExpertRoutingLog[]>([]);
const loading = ref(false);
const showLogDetailModal = ref(false);
const selectedLogDetail = ref<ExpertRoutingLogDetail | null>(null);
const logDetailLoading = ref(false);
const openSections = ref<string[]>([]);

const intFormat = new Intl.NumberFormat("en-US");
const msFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

const cleaningEfficiency = computed(() => {
  const stats = statistics.value.cleaningStats;
  if (!stats || stats.avgPromptTokens === 0) return 0;
  // 1 token approx 4 chars.
  const estimatedOriginalChars = stats.avgPromptTokens * 4;
  if (estimatedOriginalChars <= 0) return 0;
  const reduction = estimatedOriginalChars - stats.avgCleanedLength;
  return Math.max(0, Math.round((reduction / estimatedOriginalChars) * 100));
});

const failOpenRateText = computed(() => {
  const rate = statistics.value.failOpenRate;
  if (rate == null) return "-";
  return `${(rate * 100).toFixed(2)}%`;
});

const kpis = computed(() => {
  const latency = statistics.value.classifierLatency;
  const latencyValue = (value: number | null | undefined) => (value == null ? "-" : msFormat.format(value));
  return [
    { key: "total", label: t("expertRouting.totalRequests"), value: intFormat.format(statistics.value.totalRequests), unit: "" },
    { key: "avg", label: t("expertRouting.avgClassificationTime"), value: msFormat.format(statistics.value.avgClassificationTime), unit: "ms" },
    { key: "cleaning", label: t("expertRouting.cleaningEfficiency"), value: String(cleaningEfficiency.value), unit: "%" },
    { key: "failOpen", label: t("expertRouting.failOpenRate"), value: failOpenRateText.value, unit: "" },
    { key: "p50", label: t("expertRouting.classifierLatencyP50"), value: latencyValue(latency?.p50), unit: latency?.p50 == null ? "" : "ms" },
    { key: "p95", label: t("expertRouting.classifierLatencyP95"), value: latencyValue(latency?.p95), unit: latency?.p95 == null ? "" : "ms" },
  ];
});

type RouteSource = "session" | "jev" | "fail_open" | "intent_api" | "llm_second_pass" | "fallback";
type TagSeverity = "info" | "success" | "warn" | "danger" | "secondary";
type Band = "low" | "medium" | "high";

const ROUTE_SOURCE_META: Record<
  RouteSource,
  { labelKey: string; color: string; severity: TagSeverity }
> = {
  session: { labelKey: "expertRouting.ui.source.session", color: statefulColors.info.pressed, severity: "info" },
  jev: { labelKey: "expertRouting.ui.source.jev", color: statefulColors.success.base, severity: "success" },
  fail_open: { labelKey: "expertRouting.ui.source.fail_open", color: statefulColors.warning.base, severity: "warn" },
  intent_api: { labelKey: "expertRouting.ui.source.intent_api", color: statefulColors.info.base, severity: "info" },
  llm_second_pass: {
    labelKey: "expertRouting.ui.source.llm_second_pass",
    color: statefulColors.success.base,
    severity: "success",
  },
  fallback: { labelKey: "expertRouting.ui.source.fallback", color: statefulColors.error.base, severity: "danger" },
};

// 难度/档位条与列表页梯队占比同色：低档绿、中档琥珀、高档红。
const BAND_COLORS: Record<Band, string> = {
  low: "var(--color-success)",
  medium: "var(--color-warning)",
  high: "var(--color-error)",
};

const distributionBars = computed(() => {
  const dist = statistics.value.routeSourceDistribution || {};
  const count = (source: RouteSource) => dist[source] || 0;

  // Keep historical route sources visible alongside Jev.
  const order: RouteSource[] = [
    "session",
    "jev",
    "fail_open",
    "intent_api",
    "llm_second_pass",
    "fallback",
  ];
  const bars: Array<{ source: RouteSource; label: string; color: string }> = [];
  for (const source of order) {
    if (count(source) > 0 || dist[source] !== undefined) {
      bars.push({
        source,
        label: t(ROUTE_SOURCE_META[source].labelKey),
        color: ROUTE_SOURCE_META[source].color,
      });
    }
  }

  // Show the current route source when statistics are empty.
  if (bars.length === 0) {
    bars.push({
      source: "jev",
      label: t(ROUTE_SOURCE_META.jev.labelKey),
      color: ROUTE_SOURCE_META.jev.color,
    });
  }

  return bars;
});

function getSourcePercentage(source: string): number {
  if (statistics.value.totalRequests === 0) return 0;
  const count = statistics.value.routeSourceDistribution?.[source] || 0;
  return Math.round((count / statistics.value.totalRequests) * 100);
}

function sourceSeverity(source?: string): TagSeverity {
  if (source && source in ROUTE_SOURCE_META)
    return ROUTE_SOURCE_META[source as RouteSource].severity;
  return "secondary";
}

function formatRouteSource(source?: string) {
  if (!source) return "-";
  if (source in ROUTE_SOURCE_META)
    return t(ROUTE_SOURCE_META[source as RouteSource].labelKey);
  return source.replace(/_/g, " ");
}

function isBand(value: string): value is Band {
  return value === "low" || value === "medium" || value === "high";
}

function levelLabel(level: string): string {
  return isBand(level) ? t(`expertRouting.band.${level}`) : level;
}

function bandColor(level: string): string {
  return isBand(level) ? BAND_COLORS[level] : "var(--color-primary)";
}

function setOpenSections(value: string | string[] | null | undefined) {
  openSections.value = Array.isArray(value) ? value : value ? [value] : [];
}

function hasDistributionData(dist?: Record<string, number>): boolean {
  return Object.keys(dist || {}).length > 0;
}

function getDistributionPercentage(
  dist: Record<string, number> | undefined,
  count: number,
): number {
  const total = Object.values(dist || {}).reduce((sum, n) => sum + Number(n), 0);
  if (total === 0) return 0;
  return Math.round((Number(count) / total) * 100);
}

async function loadStatistics() {
  try {
    statistics.value = await expertRoutingApi.getStatistics(props.configId);
  } catch (error) {
    notify.error(error instanceof Error ? error.message : t("messages.operationFailed"));
  }
}

async function loadLogs() {
  loading.value = true;
  try {
    const response = await expertRoutingApi.getLogs(props.configId, 50);
    logs.value = response.logs;
  } catch (error) {
    notify.error(error instanceof Error ? error.message : t("messages.operationFailed"));
  } finally {
    loading.value = false;
  }
}

async function handleLogClick(log: ExpertRoutingLog) {
  showLogDetailModal.value = true;
  logDetailLoading.value = true;
  selectedLogDetail.value = null;
  openSections.value = [];
  try {
    const detail = await expertRoutingApi.getLogDetails(props.configId, log.id);
    selectedLogDetail.value = detail;
  } catch (error) {
    notify.error(error instanceof Error ? error.message : t("messages.operationFailed"));
  } finally {
    logDetailLoading.value = false;
  }
}

onMounted(() => {
  loadStatistics();
  loadLogs();
});
</script>

<style scoped>
.expert-statistics {
  min-width: 0;
  color: var(--color-ink);
}

.num,
.code {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

/* ---- KPI 条 ---- */
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1px;
  margin: 0 0 14px;
  overflow: hidden;
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  background: var(--color-line);
}

.kpi {
  display: grid;
  align-content: start;
  gap: 5px;
  min-width: 0;
  padding: 12px 14px;
  background: var(--color-surface);
}

.kpi dt {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-muted);
}

.kpi dd {
  min-width: 0;
  margin: 0;
}

.kpi__value {
  display: flex;
  align-items: baseline;
  min-height: 1.5rem;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.035em;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.kpi__value small {
  margin-left: 3px;
  font-family: var(--font-ui);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--color-muted);
}

/* ---- 分布 ---- */
.dist-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.dist-grid > .panel {
  margin-bottom: 0;
}

.dist-list {
  display: grid;
  gap: 4px;
}

.dist-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 6px 12px;
  border-radius: var(--radius-md);
}

.dist-row__label {
  flex: none;
  width: 120px;
  max-width: 40%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--color-neutral-800);
}

.dist-row__bar {
  flex: 1 1 auto;
  min-width: 80px;
  height: 8px;
  border-radius: 4px;
}

.dist-row__count {
  flex: none;
  min-width: 3ch;
  font-size: 12.5px;
  text-align: right;
  color: var(--color-neutral-800);
}

/* ---- 日志表 ---- */
.log-table :deep(.p-datatable-table-container) {
  border-top: 1px solid var(--color-line);
}

.log-table :deep(.p-datatable-tbody > tr > td) {
  white-space: nowrap;
}

.cell {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
  font-size: 12.5px;
  color: var(--color-neutral-800);
}

.detail-link {
  font-weight: 500;
}

.empty {
  padding: 20px 12px;
  color: var(--color-muted);
  font-size: 13px;
  text-align: center;
}

.state {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 0;
}

.spinner {
  width: 28px;
  height: 28px;
}

/* ---- 日志详情弹窗 ---- */
.log-detail-scroll {
  max-height: calc(90vh - 120px);
  overflow-y: auto;
  padding-right: 8px;
}

.log-detail {
  display: grid;
  gap: 14px;
}

.log-detail > .panel {
  margin-bottom: 0;
}

.log-sections {
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  overflow: hidden;
}

@media (max-width: 900px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dist-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 560px) {
  .kpi-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
