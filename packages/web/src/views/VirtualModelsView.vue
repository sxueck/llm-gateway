<template>
  <div class="virtual-models-view">
    <div class="view-stack">
      <PageHeader
        eyebrow="MODEL MANAGEMENT"
        :title="t('virtualModels.title')"
        :subtitle="t('virtualModels.pageSubtitle')"
      >
        <template #actions>
          <Button size="small" @click="handleCreateModalOpen">
            <Plus :size="14" aria-hidden="true" />
            {{ t('virtualModels.addVirtualModel') }}
          </Button>
          <Button size="small" severity="secondary" @click="handleRefresh">
            <RefreshCw :size="14" aria-hidden="true" />
            {{ t('common.refresh') }}
          </Button>
        </template>
      </PageHeader>

      <div v-if="loading" class="loading-state">
        <ProgressSpinner aria-hidden="true" />
      </div>

      <div v-else-if="configs.length === 0" class="empty-state">
        <Empty :description="t('virtualModels.empty')">
          <template #extra>
            <Button size="small" @click="handleCreateModalOpen">{{ t('virtualModels.createFirst') }}</Button>
          </template>
        </Empty>
      </div>

      <template v-else>
        <div class="config-grid">
          <RoutingConfigCard
            v-for="config in paginatedConfigs"
            :key="config.id"
            :config="config"
            :providers="providerStore.providers"
            :models="modelStore.models"
            :routing-status="getConfigStatus(config.id)"
            @edit="handleEdit"
            @preview="handlePreview"
            @delete="handleDelete"
          />
        </div>

        <div class="pagination-bar">
          <span class="pagination-total">{{ t('common.totalCount', { count: configs.length }) }}</span>
          <div class="pagination-controls">
            <Select
              v-model="pageSize"
              :options="pageSizeOptions"
              option-label="label"
              option-value="value"
              size="small"
              class="page-size-select"
              :aria-label="t('virtualModels.perPage', { count: pageSize })"
            />
            <Paginator
              :first="(currentPage - 1) * pageSize"
              :rows="pageSize"
              :total-records="configs.length"
              :template="'PrevPageLink PageLinks NextPageLink'"
              @page="(e: any) => { currentPage = e.page + 1 }"
            />
          </div>
        </div>
      </template>
    </div>

    <Dialog
      :visible="showCreateModal"
      modal
      class="virtual-model-modal routing-dialog"
      :style="{ width: '1000px', maxWidth: 'calc(100% - 2rem)', maxHeight: 'calc(100dvh - 2rem)', overflow: 'hidden' }"
      :content-style="{ display: 'flex', minHeight: 0, padding: 0, overflow: 'hidden' }"
      :closable="!saving"
      :dismissable-mask="!saving"
      :close-on-escape="!saving"
      @update:visible="(v: boolean) => { if (!v && !saving) handleCancel() }"
    >
      <template #header="{ headerId }">
        <h2 :id="headerId" class="dialog-title" tabindex="-1" autofocus>
          {{ editingId ? t('virtualModels.editVirtualModel') : t('virtualModels.addVirtualModel') }}
        </h2>
      </template>
      <RoutingConfigEditor
        v-model:config-type="configType"
        v-model:form-value="formValue"
        :provider-options="providerOptions"
        :get-model-options-by-provider="getModelOptionsByProvider"
        :status-code-options="statusCodeOptions"
        @save="handleSave"
        @cancel="handleCancel"
        :saving="saving"
        :is-editing="!!editingId"
      />
    </Dialog>

    <Dialog
      :visible="showPreviewModal"
      modal
      class="preview-modal routing-dialog"
      :style="{ width: '700px', maxWidth: '92vw' }"
      @update:visible="(v: boolean) => { showPreviewModal = v }"
    >
      <template #header="{ headerId }">
        <h2 :id="headerId" class="dialog-title" tabindex="-1" autofocus>{{ t('virtualModels.preview') }}</h2>
      </template>
      <div class="modal-content-wrapper">
        <pre class="code-preview">{{ previewConfig }}</pre>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <Button severity="secondary" @click="showPreviewModal = false">{{ t('common.close') }}</Button>
          <Button @click="handleCopyConfig">
            <Copy :size="14" aria-hidden="true" />
            {{ t('virtualModels.copyConfig') }}
          </Button>
        </div>
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import { Plus, RefreshCw, Copy } from 'lucide-vue-next';
import Dialog from 'primevue/dialog';
import Select from 'primevue/select';
import Paginator from 'primevue/paginator';
import ProgressSpinner from 'primevue/progressspinner';
import { Empty } from '@/components/ui/empty';
import { useProviderStore } from '@/stores/provider';
import { useModelStore } from '@/stores/model';
import { configApi, type RoutingStatusResponse } from '@/api/config';
import RoutingConfigEditor from '@/components/RoutingConfigEditor.vue';
import RoutingConfigCard from '@/components/RoutingConfigCard.vue';
import PageHeader from '@/components/PageHeader.vue';
import { useNotify } from '@/composables/useNotify';
import { copyToClipboard } from '@/utils/common';
import {
  normalizeTimeRules,
  resolveTimezone,
  serializeTimeRules,
} from '@/utils/time-priority';
import { createDefaultVirtualModelForm, type VirtualModelFormValue, type RoutingConfigType } from '@/types/virtual-model';

const notify = useNotify();
const { t } = useI18n();
const providerStore = useProviderStore();
const modelStore = useModelStore();

const loading = ref(false);
const saving = ref(false);
const showCreateModal = ref(false);
const showPreviewModal = ref(false);
const configType = ref<RoutingConfigType>('loadbalance');
const configs = ref<any[]>([]);
const previewConfig = ref('');
const editingId = ref<string | null>(null);
const currentPage = ref(1);
const pageSize = ref(12);
const routingStatus = ref<RoutingStatusResponse | null>(null);
let routingStatusInterval: ReturnType<typeof setInterval> | null = null;

const formValue = ref<VirtualModelFormValue>(createDefaultVirtualModelForm());

const pageSizeOptions = computed(() =>
  [12, 24, 48].map(count => ({ label: t('virtualModels.perPage', { count }), value: count })),
);

const statusCodeOptions = computed(() => [
  { label: t('virtualModels.status401'), value: 401 },
  { label: t('virtualModels.status403'), value: 403 },
  { label: t('virtualModels.status429'), value: 429 },
  { label: t('virtualModels.status500'), value: 500 },
  { label: t('virtualModels.status502'), value: 502 },
  { label: t('virtualModels.status503'), value: 503 },
  { label: t('virtualModels.status504'), value: 504 },
]);

const providerOptions = computed(() => {
  return providerStore.providers
    .filter(p => p.enabled)
    .map(p => ({
      label: p.name,
      value: p.id,
    }));
});

const paginatedConfigs = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value;
  const end = start + pageSize.value;
  return configs.value.slice(start, end);
});

watch(pageSize, () => {
  currentPage.value = 1;
});

watch(configs, newConfigs => {
  const maxPage = Math.max(1, Math.ceil(newConfigs.length / pageSize.value));
  if (currentPage.value > maxPage) {
    currentPage.value = maxPage;
  }
});

function getModelOptionsByProvider(providerId: string) {
  if (!providerId) return [];
  return modelStore.models
    .filter(m => m.providerId === providerId && m.enabled && !m.isVirtual)
    .map(m => ({
      label: m.name,
      value: m.modelIdentifier,
    }));
}

function generateRoutingConfig() {
  const strategy: any = {
    mode: configType.value,
  };

  // Hash 模式的特殊配置
  if (configType.value === 'hash') {
    strategy.hashSource = formValue.value.hashSource || 'virtualKey';
  }

  // Affinity 模式的特殊配置
  if (configType.value === 'affinity') {
    strategy.affinityTTL = (formValue.value.affinityTTLSeconds || 300) * 1000;
  }

  // time_priority（时段优先）模式的特殊配置：targets 为默认有序目标，
  // 时段命中时按 target_order（targets 零基索引全排列）软优先
  if (configType.value === 'time_priority') {
    strategy.timezone = resolveTimezone(formValue.value.timezone);
    strategy.time_rules = serializeTimeRules(formValue.value.timeRules ?? []);
  }

  const config: any = {
    strategy,
    targets: formValue.value.targets.map(target => {
      const targetConfig: any = {
        provider: target.providerId,
      };

      // loadbalance, hash, affinity 模式都支持权重
      if (['loadbalance', 'hash', 'affinity'].includes(configType.value) && target.weight !== undefined) {
        targetConfig.weight = target.weight;
      }

      if (target.modelName) {
        targetConfig.override_params = {
          model: target.modelName,
        };
      }

      if (configType.value === 'fallback' && target.onStatusCodes && target.onStatusCodes.length > 0) {
        targetConfig.on_status_codes = target.onStatusCodes;
      }

      return targetConfig;
    }),
  };

  return config;
}

async function handleSave() {
  try {
    saving.value = true;
    const config = generateRoutingConfig();

    if (editingId.value) {
      await configApi.updateRoutingConfig(editingId.value, {
        name: formValue.value.virtualModelName || formValue.value.name,
        description: formValue.value.description,
        type: configType.value,
        config: config,
        virtualModelName: formValue.value.virtualModelName,
      });
      notify.success(t('virtualModels.updated'));
    } else {
      const result = await configApi.createRoutingConfig({
        name: formValue.value.virtualModelName,
        description: formValue.value.description,
        type: configType.value,
        config: config,
        createVirtualModel: formValue.value.createVirtualModel,
        virtualModelName: formValue.value.virtualModelName,
      });

      if (result.virtualModel) {
        notify.success(t('virtualModels.createdNamed', { name: result.virtualModel.name }));
      } else {
        notify.success(t('virtualModels.created'));
      }
    }

    showCreateModal.value = false;
    resetForm();
    await loadConfigs();
    await modelStore.fetchModels();
  } catch (error: any) {
    notify.error(error.message);
  } finally {
    saving.value = false;
  }
}

function handleEdit(row: any) {
  editingId.value = row.id;
  configType.value = row.type;

  const virtualModel = modelStore.models.find(m => m.routingConfigId === row.id && m.isVirtual);
  const targets = row.config.targets.map((target: any) => ({
    providerId: target.provider,
    modelName: target.override_params?.model || '',
    weight: target.weight,
    onStatusCodes: target.on_status_codes || [],
  }));

  formValue.value = {
    name: row.name,
    description: row.description || '',
    targets,
    createVirtualModel: true,
    virtualModelName: virtualModel?.name || '',
    hashSource: row.config.strategy?.hashSource || 'virtualKey',
    affinityTTLSeconds: row.config.strategy?.affinityTTL ? row.config.strategy.affinityTTL / 1000 : 300,
    timezone: resolveTimezone(row.config.strategy?.timezone),
    timeRules: normalizeTimeRules(row.config.strategy?.time_rules, targets.length),
  };

  showCreateModal.value = true;
}

function handleCancel() {
  showCreateModal.value = false;
  resetForm();
}

function handlePreview(row: any) {
  previewConfig.value = JSON.stringify(row.config, null, 2);
  showPreviewModal.value = true;
}

async function handleDelete(id: string) {
  try {
    await configApi.deleteRoutingConfig(id);
    notify.success(t('virtualModels.deleted'));
    await loadConfigs();
  } catch (error: any) {
    notify.error(error.message);
  }
}

async function handleCopyConfig() {
  try {
    await copyToClipboard(previewConfig.value);
    notify.success(t('messages.copied'));
  } catch {
    notify.error(t('messages.copyFailed'));
  }
}

function resetForm() {
  editingId.value = null;
  formValue.value = createDefaultVirtualModelForm();
  configType.value = 'loadbalance';
}

async function loadConfigs() {
  try {
    loading.value = true;
    const result = await configApi.getRoutingConfigs();
    configs.value = result.configs
      .filter(c => ['loadbalance', 'fallback', 'hash', 'affinity', 'time_priority'].includes(c.type))
      .map(c => ({
        ...c,
        targetCount: c.config.targets?.length || 0,
      }));
  } catch (error: any) {
    notify.error(error.message);
  } finally {
    loading.value = false;
  }
}

async function loadRoutingStatus() {
  try {
    const result = await configApi.getRoutingStatus();
    routingStatus.value = result;
  } catch (error: any) {
    // Silently fail - status is optional enhancement
  }
}

function getConfigStatus(configId: string) {
  if (!routingStatus.value) return undefined;
  const config = routingStatus.value.configs.find(c => c.configId === configId);
  return config?.targets;
}

function startRoutingStatusPolling() {
  loadRoutingStatus();
  if (routingStatusInterval) {
    clearInterval(routingStatusInterval);
  }
  routingStatusInterval = setInterval(loadRoutingStatus, 15000);
}

function stopRoutingStatusPolling() {
  if (routingStatusInterval) {
    clearInterval(routingStatusInterval);
    routingStatusInterval = null;
  }
}

async function refreshData() {
  await Promise.all([
    providerStore.fetchProviders(),
    modelStore.fetchModels(),
  ]);
}

function handleCreateModalOpen() {
  showCreateModal.value = true;
  refreshData();
}

async function handleRefresh() {
  await refreshData();
  await loadConfigs();
  await loadRoutingStatus();
}

onMounted(async () => {
  await refreshData();
  await loadConfigs();
  startRoutingStatusPolling();
});

onUnmounted(() => {
  stopRoutingStatusPolling();
});

</script>

<style scoped>
.virtual-models-view {
  max-width: 1400px;
  margin: 0 auto;
}

.loading-state,
.empty-state {
  padding: 40px;
  display: flex;
  justify-content: center;
  align-items: center;
}

.pagination-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding-top: 8px;
  flex-wrap: wrap;
}

.pagination-total {
  font-size: 13px;
  color: var(--color-neutral-700);
}

.page-size-select {
  width: 100px;
}

.code-preview {
  max-height: 420px;
  overflow: auto;
}
.config-grid {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(1, minmax(0, 1fr));
}
@media (min-width: 640px) { .config-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (min-width: 960px) { .config-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (min-width: 1280px) { .config-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }

.view-stack {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.pagination-controls {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.dialog-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.dialog-title:focus {
  outline: none;
}

:global(.routing-dialog .p-dialog-close-button.p-button) {
  width: 1.625rem;
  height: 1.625rem;
  padding: 0;
  border-radius: 6px;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.code-preview {
  margin: 0;
  font-family: monospace;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre;
}

.preview-modal :deep(.p-dialog-content) {
  padding: 0 20px;
  flex-grow: 1;
  overflow: hidden;
}

.modal-content-wrapper {
  max-height: calc(85vh - 180px);
  padding: 16px 0;
}

.preview-modal :deep(.p-dialog-footer) {
  padding: 12px 20px;
  border-top: 1px solid var(--color-neutral-200);
  background: var(--color-neutral-0);
}
</style>
