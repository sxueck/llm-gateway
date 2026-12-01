<template>
  <div class="routing-log-table">
    <div class="toolbar" role="search" :aria-label="t('expertRouting.logs')">
      <Select
        v-model="bandFilter"
        :options="bandOptions"
        option-label="label"
        option-value="value"
        size="small"
        show-clear
        :placeholder="t('expertRouting.allBands')"
        class="filter-select"
        :aria-label="t('expertRouting.allBands')"
      />
      <Select
        v-model="sourceFilter"
        :options="sourceOptions"
        option-label="label"
        option-value="value"
        size="small"
        show-clear
        :placeholder="t('expertRouting.allSources')"
        class="filter-select"
        :aria-label="t('expertRouting.allSources')"
      />
      <InputText
        v-model="virtualKeyFilter"
        size="small"
        :placeholder="t('expertRouting.virtualKeyFilter')"
        class="filter-input"
        :aria-label="t('expertRouting.virtualKeyFilter')"
      />
      <Button
        size="small"
        @click="exportTrainingRecords" :disabled="exporting">
        <span v-if="exporting" class="ui-button-spinner" aria-hidden="true" />
        {{ t('expertRouting.exportReplaySet') }}
      </Button>
    </div>

    <DataTable
      :value="filteredLogs"
      :loading="loading"
      data-key="id"
      size="small"
      :row-hover="true"
      :row-class="() => 'log-row'"
      :table-style="filteredLogs.length ? 'min-width: 1000px' : undefined"
      scrollable
      :paginator="filteredLogs.length > 0"
      :rows="PAGE_SIZE"
      paginator-template="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink"
      :page-link-size="5"
      class="log-table"
      :pt="{
        tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('expertRouting.logs') },
      }"
      @row-click="event => handleRowClick(event.data as ExpertRoutingLog)"
    >
      <template #empty>
        <div class="empty">{{ t('expertRouting.ui.noLogs') }}</div>
      </template>
      <Column :header="t('common.time')" field="created_at" style="min-width: 170px">
        <template #body="{ data }">{{ formatTime(data.created_at) }}</template>
      </Column>
      <Column :header="t('expertRouting.ui.bandLabel')" field="band" style="min-width: 90px">
        <template #body="{ data }">
          <Tag
            v-if="data.band"
            :value="data.band"
            :severity="bandSeverity(data.band)"
            rounded
          />
          <template v-else>—</template>
        </template>
      </Column>
      <Column :header="t('expertRouting.source')" field="route_source" style="min-width: 130px">
        <template #body="{ data }">
          {{ data.route_source ? routeSourceLabel(data.route_source) : '—' }}
        </template>
      </Column>
      <Column :header="t('expertRouting.difficulty')" field="difficulty" style="min-width: 90px">
        <template #body="{ data }">{{ data.difficulty || '—' }}</template>
      </Column>
      <Column
        :header="t('expertRouting.selectedExpert')"
        field="selected_expert_name"
        style="min-width: 160px"
        body-class="ellipsis-cell"
      >
        <template #body="{ data }">
          <span class="ellipsis-text" :title="data.selected_expert_name">
            {{ data.selected_expert_name }}
          </span>
        </template>
      </Column>
      <Column
        :header="t('expertRouting.classificationTime')"
        field="classifier_time_ms"
        style="min-width: 110px"
      >
        <template #body="{ data }">
          {{ data.classifier_time_ms != null ? `${data.classifier_time_ms}ms` : '—' }}
        </template>
      </Column>
      <Column
        :header="t('expertRouting.verdictReused')"
        field="verdict_reused"
        style="min-width: 90px"
      >
        <template #body="{ data }">
          {{
            data.verdict_reused != null
              ? data.verdict_reused
                ? t('expertRouting.ui.yes')
                : t('expertRouting.ui.no')
              : '—'
          }}
        </template>
      </Column>
      <Column :header="t('common.actions')">
        <template #body="{ data }">
          <Button
            size="small"
            variant="text"
            :aria-label="`${t('expertRouting.logDetails')} — ${data.id}`"
            @click.stop="handleRowClick(data)"
          >
            {{ t('expertRouting.logDetails') }}
          </Button>
        </template>
      </Column>
    </DataTable>

    <Drawer
      v-model:visible="showDetail"
      position="right"
      :header="t('expertRouting.logDetails')"
      :dismissible="true"
      :close-on-escape="true"
      style="width: min(520px, 92vw)"
      class="log-detail-drawer"
    >
      <div class="log-detail" :aria-busy="detailLoading">
        <template v-if="detail">
          <Panel>
            <DescriptionList>
              <DescriptionItem :label="t('common.time')">
                {{ formatTime(detail.created_at) }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.difficulty')">
                {{ detail.difficulty || '—' }} / {{ detail.band || '—' }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.source')">
                <Tag
                  v-if="detail.route_source"
                  :value="routeSourceLabel(detail.route_source)"
                  :severity="sourceSeverity(detail.route_source)"
                />
                <template v-else>—</template>
              </DescriptionItem>
              <DescriptionItem
                :label="t('expertRouting.selectedExpert')"
                :value="detail.selected_expert_name || '—'"
              />
              <DescriptionItem
                :label="t('expertRouting.classifierModel')"
                :value="detail.classifier_model || '—'"
              />
              <DescriptionItem :label="t('expertRouting.classificationTime')">
                {{
                  detail.classifier_time_ms != null
                    ? `${detail.classifier_time_ms}ms`
                    : `${detail.classification_time}ms`
                }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.promptTokens')" :value="detail.prompt_tokens ?? '—'" />
              <DescriptionItem
                :label="t('expertRouting.cleanedLength')"
                :value="detail.cleaned_content_length ?? '—'"
              />
              <DescriptionItem :label="t('expertRouting.virtualKey')" :value="detail.virtual_key_id || '—'" />
            </DescriptionList>
          </Panel>

          <Panel :title="t('expertRouting.rankedProbabilities')">
            <div v-if="ranked.length > 0" class="ranked-list">
              <div v-for="item in ranked" :key="item.expertId" class="ranked-row">
                <span class="ranked-label">{{ item.expertId }}</span>
                <ProgressBar
                  :value="percent(item.probability)"
                  :show-value="false"
                  class="ranked-progress"
                  style="height: 6px"
                />
                <span class="ranked-value">{{ (Number(item.probability || 0) * 100).toFixed(1) }}%</span>
              </div>
            </div>
            <div v-else class="empty">{{ t('common.noData') }}</div>
          </Panel>

          <Panel :title="t('expertRouting.metaInfo')">
            <DescriptionList>
              <DescriptionItem :label="t('expertRouting.verdictReused')">
                {{ detail.verdict_reused ? t('expertRouting.ui.yes') : t('expertRouting.ui.no') }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.continuation')">
                {{ classifierMeta.continuation ? t('expertRouting.ui.yes') : t('expertRouting.ui.no') }}
              </DescriptionItem>
              <DescriptionItem :label="t('expertRouting.confidence')">
                {{
                  classifierMeta.verdictConfidence != null
                    ? `${percent(classifierMeta.verdictConfidence)}%`
                    : '—'
                }}
              </DescriptionItem>
            </DescriptionList>
          </Panel>

          <Panel :title="t('expertRouting.feedbackTitle')">
            <div class="feedback-row">
              <Button
                size="small"
                severity="warn"
                :disabled="(feedbackLoading) || (!detailLogId)"
                @click="submitFeedback('too_low')">
                <span v-if="feedbackLoading" class="ui-button-spinner" aria-hidden="true" />
                {{ t('expertRouting.judgedTooLow') }}
              </Button>
              <Button
                size="small"
                severity="warn"
                :disabled="(feedbackLoading) || (!detailLogId)"
                @click="submitFeedback('too_high')">
                <span v-if="feedbackLoading" class="ui-button-spinner" aria-hidden="true" />
                {{ t('expertRouting.judgedTooHigh') }}
              </Button>
              <span class="feedback-hint">{{ t('expertRouting.feedbackHint') }}</span>
            </div>
          </Panel>
        </template>
        <div v-else-if="!detailLoading" class="empty">{{ t('common.noData') }}</div>
      </div>
    </Drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import Drawer from 'primevue/drawer';
import InputText from 'primevue/inputtext';
import ProgressBar from 'primevue/progressbar';
import Select from 'primevue/select';
import Tag from 'primevue/tag';
import DescriptionItem from '@/components/ui/DescriptionItem.vue';
import DescriptionList from '@/components/ui/DescriptionList.vue';
import Panel from '@/components/ui/Panel.vue';
import { useNotify } from '@/composables/useNotify';
import {
  expertRoutingApi,
  type ExpertRoutingLog,
  type ExpertRoutingLogDetail,
} from '@/api/expert-routing';

interface Props {
  configId: string;
}

const props = defineProps<Props>();

const { t } = useI18n();

const ROUTE_SOURCES = [
  'session',
  'jev',
  'fail_open',
  'intent_api',
  'llm_second_pass',
  'fallback',
] as const;

/** 每页条数；无日志时不渲染分页。 */
const PAGE_SIZE = 20;

const logs = ref<ExpertRoutingLog[]>([]);
const loading = ref(false);
const bandFilter = ref<string | null>(null);
const sourceFilter = ref<string | null>(null);
const virtualKeyFilter = ref('');
const showDetail = ref(false);
const detail = ref<ExpertRoutingLogDetail | null>(null);
const detailLoading = ref(false);
const detailLogId = ref<string | null>(null);
const feedbackLoading = ref(false);
const exporting = ref(false);
const notify = useNotify();

const bandOptions = computed(() => ['low', 'medium', 'high'].map((band) => ({
  label: t(`expertRouting.band.${band}`),
  value: band,
})));

const sourceOptions = computed(() => ROUTE_SOURCES.map((source) => ({
  label: routeSourceLabel(source),
  value: source,
})));

function routeSourceLabel(source: string): string {
  const key = `expertRouting.ui.source.${source}`;
  const translated = t(key);
  return translated === key ? source.replace(/_/g, ' ') : translated;
}

const filteredLogs = computed(() => {
  return logs.value.filter((log) => {
    if (bandFilter.value && log.band !== bandFilter.value) return false;
    if (sourceFilter.value && log.route_source !== sourceFilter.value) return false;
    const vk = virtualKeyFilter.value.trim();
    if (vk && !(log.virtual_key_id || '').includes(vk)) return false;
    return true;
  });
});

const ranked = computed(() => {
  const response = detail.value?.classifier_response;
  const list = response && typeof response === 'object' ? response.ranked : null;
  return Array.isArray(list) ? list : [];
});

const classifierMeta = computed<Record<string, any>>(() => {
  const response = detail.value?.classifier_response;
  if (!response || typeof response !== 'object') return {};
  const meta = response.meta;
  return meta && typeof meta === 'object' ? meta : response;
});

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

function percent(value: number | string | null | undefined): number {
  return Math.round(Number(value || 0) * 100);
}

/** PrimeVue Tag severity：低→success，中→warn，高→danger。 */
function bandSeverity(band?: string | null): 'success' | 'warn' | 'danger' | 'secondary' {
  const map: Record<string, 'success' | 'warn' | 'danger'> = {
    low: 'success',
    medium: 'warn',
    high: 'danger',
  };
  return band ? map[band] ?? 'secondary' : 'secondary';
}

function sourceSeverity(source?: string): 'success' | 'warn' | 'danger' | 'info' | 'secondary' {
  const map: Record<string, 'success' | 'warn' | 'danger' | 'info'> = {
    session: 'info',
    jev: 'success',
    fail_open: 'warn',
    intent_api: 'info',
    llm_second_pass: 'success',
    fallback: 'danger',
  };
  return source ? map[source] ?? 'secondary' : 'secondary';
}

async function loadLogs() {
  loading.value = true;
  try {
    const response = await expertRoutingApi.getLogs(props.configId, 100);
    logs.value = response.logs;
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'));
  } finally {
    loading.value = false;
  }
}

async function handleRowClick(log: ExpertRoutingLog) {
  if (!log) return;
  showDetail.value = true;
  detailLoading.value = true;
  detail.value = null;
  detailLogId.value = log.id;
  try {
    detail.value = await expertRoutingApi.getLogDetails(props.configId, log.id);
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'));
  } finally {
    detailLoading.value = false;
  }
}

/** Mark a verdict as too low / too high; the corrected tier is persisted. */
async function submitFeedback(rating: 'too_low' | 'too_high') {
  if (!detailLogId.value) return;
  feedbackLoading.value = true;
  try {
    const result = await expertRoutingApi.submitLogFeedback(
      props.configId,
      detailLogId.value,
      rating,
    );
    notify.success(
      t('expertRouting.feedbackRecorded', { tier: result.corrected }),
    );
  } catch (error: any) {
    notify.error(error?.message || t('expertRouting.feedbackFailed'));
  } finally {
    feedbackLoading.value = false;
  }
}

/** Download the replay set as JSON for classifier tuning. */
async function exportTrainingRecords() {
  exporting.value = true;
  try {
    const { records } = await expertRoutingApi.getTrainingRecords(props.configId, {
      limit: 1000,
    });
    const blob = new Blob([JSON.stringify(records, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tier-routing-replay-${props.configId}.json`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error: any) {
    notify.error(error?.message || t('expertRouting.feedbackFailed'));
  } finally {
    exporting.value = false;
  }
}

onMounted(loadLogs);
</script>

<style scoped>
.routing-log-table {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.filter-select {
  width: 150px;
  max-width: 100%;
}

.filter-input {
  width: 220px;
  max-width: 100%;
}

.log-table :deep(.log-row) {
  cursor: pointer;
}

.ellipsis-cell {
  max-width: 0;
}

.ellipsis-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty {
  padding: 24px 0;
  text-align: center;
  color: var(--color-neutral-600);
  font-size: 13px;
}

.log-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.log-detail :deep(.panel:last-child) {
  margin-bottom: 0;
}

.feedback-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.feedback-hint {
  font-size: 12px;
  color: var(--color-neutral-600);
}

.ranked-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ranked-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.ranked-row .ranked-progress {
  flex: 1 1 auto;
  min-width: 60px;
}

.ranked-label {
  width: 140px;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ranked-value {
  font-size: 12px;
  width: 56px;
  text-align: right;
}
</style>
