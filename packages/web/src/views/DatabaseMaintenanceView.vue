<template>
  <div class="maintenance-page ui-body">
    <PageHeader eyebrow="SETTINGS" :title="t('settings.dbMaintenanceTitle')" />

    <Message severity="warn" class="backup-hint">
      {{ t('settings.dbMaintenanceBackupHint') }}
      <router-link :to="{ name: 'Backup' }">{{ t('settings.dbMaintenanceGoBackup') }}</router-link>
    </Message>

    <Panel :title="t('settings.dbMaintenanceTablesTitle')" flush>
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading" @click="refresh">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
      </template>
      <DataTable
        :value="overview?.tables ?? []"
        :loading="loading"
        size="small"
        data-key="table"
        scrollable
        table-style="min-width: 48rem"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('settings.dbMaintenanceTablesTitle') } }"
      >
        <template #empty>{{ t('common.noData') }}</template>
        <Column field="table" :header="t('settings.dbMaintenanceColTable')" />
        <Column field="engine" :header="t('settings.dbMaintenanceColEngine')" />
        <Column field="rows" :header="t('settings.dbMaintenanceColRows')">
          <template #body="{ data }"><span class="tabular">{{ formatCount(data.rows) }}</span></template>
        </Column>
        <Column field="dataMb" :header="t('settings.dbMaintenanceColData')">
          <template #body="{ data }"><span class="tabular">{{ formatMb(data.dataMb) }}</span></template>
        </Column>
        <Column field="indexMb" :header="t('settings.dbMaintenanceColIndex')">
          <template #body="{ data }"><span class="tabular">{{ formatMb(data.indexMb) }}</span></template>
        </Column>
        <Column field="freeMb" :header="t('settings.dbMaintenanceColFragmented')">
          <template #body="{ data }"><span class="tabular">{{ formatMb(data.freeMb) }}</span></template>
        </Column>
        <Column field="totalMb" :header="t('settings.dbMaintenanceColTotal')">
          <template #body="{ data }"><span class="tabular">{{ formatMb(data.totalMb) }}</span></template>
        </Column>
      </DataTable>
    </Panel>

    <Panel :title="t('settings.dbMaintenancePurgeTitle')">
      <p class="hint panel-hint">{{ t('settings.dbMaintenancePurgeHint') }}</p>
      <DataTable
        :value="purgeTargets"
        size="small"
        data-key="table"
        scrollable
        table-style="min-width: 38rem"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('settings.dbMaintenancePurgeTitle') } }"
      >
        <template #empty>{{ t('common.noData') }}</template>
        <Column>
          <template #body="{ data }">
            <Checkbox v-model="purgeSelection" :value="data.table" :aria-label="data.table" />
          </template>
        </Column>
        <Column field="table" :header="t('settings.dbMaintenanceColTable')" />
        <Column field="mode" :header="t('settings.dbMaintenanceColMode')">
          <template #body="{ data }">
            <Tag :severity="data.mode === 'age' ? 'info' : 'secondary'">
              {{ data.mode === 'age' ? t('settings.dbMaintenanceModeAge') : t('settings.dbMaintenanceModeExpired') }}
            </Tag>
          </template>
        </Column>
        <Column field="retention" :header="t('settings.dbMaintenanceColRetention')">
          <template #body="{ data }">
            <InputNumber
              v-if="data.mode === 'age'"
              :model-value="retentionValue(data.table)"
              :aria-label="`${t('settings.dbMaintenanceColRetention')} — ${data.table}`"
              :min="1"
              :max="3650"
              :max-fraction-digits="20"
              :use-grouping="false"
              :locale="locale"
              show-buttons
              size="small"
              class="retention-input"
              @update:model-value="updateRetention(data.table, $event)"
            />
          </template>
        </Column>
        <Column field="estimatedRows" :header="t('settings.dbMaintenanceColEstimated')">
          <template #body="{ data }"><span class="tabular">{{ formatCount(data.estimatedRows) }}</span></template>
        </Column>
      </DataTable>
      <div class="actions">
        <Button severity="secondary" variant="outlined" :disabled="purgeSelection.length === 0" @click="savePolicy">
          {{ t('settings.dbMaintenanceSavePolicy') }}
        </Button>
        <Button severity="secondary" variant="outlined" :disabled="purging || purgeSelection.length === 0" @click="previewPurge">
          <LoaderCircle v-if="purging" :size="14" class="spin" aria-hidden="true" />
          {{ t('settings.dbMaintenancePurgePreview') }}
        </Button>
        <Button severity="danger" :disabled="purging || !purgePreviewed" @click="executePurge">
          <LoaderCircle v-if="purging" :size="14" class="spin" aria-hidden="true" />
          {{ t('settings.dbMaintenancePurgeExecute') }}
        </Button>
      </div>

      <Message
        v-if="purgePlans.length > 0"
        severity="info"
        class="result-message"
        closable
        :close-button-props="{ 'aria-label': t('common.close') }"
        @close="purgePlans = []"
      >
        <div>
          <div v-for="plan in purgePlans" :key="plan.table">
            {{ plan.table }}: {{ formatCount(plan.estimatedRows) }}
          </div>
        </div>
      </Message>
      <Message
        v-if="purgeResults.length > 0"
        severity="success"
        class="result-message"
        closable
        :close-button-props="{ 'aria-label': t('common.close') }"
        @close="purgeResults = []"
      >
        <div>
          <div v-for="result in purgeResults" :key="result.table">
            {{ result.table }}: {{ formatCount(result.deleted) }} ({{ result.batches }}
            {{ t('settings.dbMaintenanceBatches') }})
          </div>
          <small class="hint">{{ t('settings.dbMaintenancePurgeRepeatHint') }}</small>
        </div>
      </Message>
    </Panel>

    <Panel :title="t('settings.dbMaintenanceOptimizeTitle')">
      <p class="hint panel-hint">{{ t('settings.dbMaintenanceOptimizeHint') }}</p>
      <div class="optimize-targets">
        <div v-for="table in optimizeCandidates" :key="table.table" class="optimize-target">
          <Checkbox v-model="optimizeSelection" :input-id="`optimize-${table.table}`" :value="table.table" />
          <label :for="`optimize-${table.table}`">
            {{ table.table }} ({{ formatMb(table.freeMb) }} {{ t('settings.dbMaintenanceFragmented') }})
          </label>
        </div>
      </div>
      <div class="actions">
        <Button :disabled="optimizing || optimizeSelection.length === 0" @click="executeOptimize">
          <LoaderCircle v-if="optimizing" :size="14" class="spin" aria-hidden="true" />
          {{ t('settings.dbMaintenanceOptimizeExecute') }}
        </Button>
      </div>
      <Message
        v-if="optimizeResults.length > 0"
        :severity="optimizeResults.every((r) => r.ok) ? 'success' : 'warn'"
        class="result-message"
        closable
        :close-button-props="{ 'aria-label': t('common.close') }"
        @close="optimizeResults = []"
      >
        <div>
          <div v-for="result in optimizeResults" :key="result.table">
            {{ result.table }}: {{ result.ok ? t('settings.dbMaintenanceOptimizeOk') : t('settings.dbMaintenanceOptimizeFailed') }}
            <small v-if="!result.ok" class="hint">{{ result.messages.join('; ') }}</small>
          </div>
        </div>
      </Message>
    </Panel>

    <Panel :title="t('settings.dbMaintenanceLastRunTitle')">
      <span v-if="overview?.lastRun">
        {{ lastRunTypeLabel }} · {{ formatTimestamp(overview.lastRun.at) }} ·
        {{ overview.lastRun.summary }}
      </span>
      <span v-else class="hint">{{ t('settings.dbMaintenanceLastRunEmpty') }}</span>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { LoaderCircle } from 'lucide-vue-next';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import InputNumber from 'primevue/inputnumber';
import Message from 'primevue/message';
import Tag from 'primevue/tag';
import PageHeader from '@/components/PageHeader.vue';
import Panel from '@/components/ui/Panel.vue';
import { useNotify } from '@/composables/useNotify';
import {
  dbMaintenanceApi,
  type MaintenanceOverview,
  type OptimizeResult,
  type PurgePlan,
  type PurgeResult,
} from '@/api/db-maintenance';

const { t, locale } = useI18n();
const notify = useNotify();

const loading = ref(false);
const purging = ref(false);
const optimizing = ref(false);
const overview = ref<MaintenanceOverview | null>(null);
const purgeSelection = ref<string[]>([]);
const purgePlans = ref<PurgePlan[]>([]);
const purgeResults = ref<PurgeResult[]>([]);
const retentionDays = ref<Record<string, number | null>>({});
const optimizeSelection = ref<string[]>([]);
const optimizeResults = ref<OptimizeResult[]>([]);

const purgeTargets = computed(() => overview.value?.purgeTargets ?? []);
const purgePreviewed = computed(() => purgePlans.value.length > 0);

// 仅列出有碎片（data_free > 0）的表；OPTIMIZE 是重操作，默认范围越小越好。
const optimizeCandidates = computed(
  () => (overview.value?.tables ?? []).filter((table) => table.freeMb > 0)
);

const lastRunTypeLabel = computed(() => {
  const lastRun = overview.value?.lastRun;
  if (!lastRun) return '';
  return lastRun.type === 'purge'
    ? t('settings.dbMaintenancePurgeTitle')
    : t('settings.dbMaintenanceOptimizeTitle');
});

function formatMb(value: number): string {
  return `${value.toFixed(2)} MB`;
}

function formatCount(value: number): string {
  return value.toLocaleString();
}

function formatTimestamp(at: number): string {
  return new Date(at).toLocaleString();
}

const defaultRetentionDays = 90;

function retentionValue(table: string) {
  return retentionDays.value[table] === undefined ? defaultRetentionDays : retentionDays.value[table];
}

async function updateRetention(table: string, value: number | null) {
  const current = retentionDays.value;
  current[table] = value;
  if (value === null) {
    // Let the input commit the cleared value before restoring its existing 90-day fallback.
    await nextTick();
    if (current[table] === null) current[table] = defaultRetentionDays;
  }
}

async function refresh() {
  loading.value = true;
  try {
    overview.value = await dbMaintenanceApi.getOverview();
    retentionDays.value = { ...(overview.value.settings.retentionDays ?? {}) };
    purgeSelection.value = [];
    purgePlans.value = [];
    purgeResults.value = [];
    optimizeResults.value = [];
  } catch (error) {
    notify.error(t('settings.dbMaintenanceLoadFailed'));
    console.error('Failed to load db-maintenance overview:', error);
  } finally {
    loading.value = false;
  }
}

async function savePolicy() {
  try {
    const policy: Record<string, number> = {};
    for (const table of purgeSelection.value) {
      const days = retentionDays.value[table];
      if (days !== undefined) policy[table] = days ?? defaultRetentionDays;
    }
    await dbMaintenanceApi.saveSettings({ retentionDays: policy });
    notify.success(t('settings.dbMaintenancePolicySaved'));
  } catch (error) {
    notify.error(t('settings.dbMaintenanceLoadFailed'));
    console.error('Failed to save db-maintenance settings:', error);
  }
}

async function previewPurge() {
  purging.value = true;
  try {
    await savePolicy();
    purgePlans.value = await dbMaintenanceApi.dryRunPurge(purgeSelection.value);
    purgeResults.value = [];
  } catch (error) {
    notify.error(t('settings.dbMaintenanceLoadFailed'));
    console.error('Purge dry-run failed:', error);
  } finally {
    purging.value = false;
  }
}

async function executePurge() {
  purging.value = true;
  try {
    purgeResults.value = await dbMaintenanceApi.purge(purgeSelection.value);
    purgePlans.value = [];
    optimizeSelection.value = [];
    const tables = await dbMaintenanceApi.getOverview();
    overview.value = tables;
  } catch (error) {
    notify.error(t('settings.dbMaintenancePurgeFailed'));
    console.error('Purge failed:', error);
  } finally {
    purging.value = false;
  }
}

async function executeOptimize() {
  optimizing.value = true;
  try {
    optimizeResults.value = await dbMaintenanceApi.optimize(optimizeSelection.value);
    const tables = await dbMaintenanceApi.getOverview();
    overview.value = tables;
  } catch (error) {
    notify.error(t('settings.dbMaintenanceOptimizeFailed'));
    console.error('Optimize failed:', error);
  } finally {
    optimizing.value = false;
  }
}

onMounted(refresh);
</script>

<style scoped>
.backup-hint { margin-bottom: 14px; }
.backup-hint a { color: var(--color-link); text-decoration: underline; }
.hint { color: var(--color-muted); font-size: var(--font-size-caption); }
.panel-hint { margin: 0 0 12px; }

.tabular {
  font-family: var(--font-mono);
  white-space: nowrap;
}

.retention-input { width: 9rem; }
.retention-input :deep(input) { width: 100%; min-width: 0; }

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

.optimize-targets { display: grid; gap: 8px; }
.optimize-target { display: flex; align-items: center; gap: 8px; }
.result-message { margin-top: 12px; overflow-wrap: anywhere; }

.spin { animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

@media (max-width: 600px) {
  .actions { justify-content: flex-start; }
}
</style>
