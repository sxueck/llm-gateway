<template>
  <div class="models-view">
    <div class="models-stack">
      <PageHeader
        eyebrow="MODEL MANAGEMENT"
        :title="t('models.title')"
        :subtitle="t('models.subtitle')"
      >
        <template #actions>
          <IconField class="models-search">
            <InputIcon><SearchIcon :size="16" aria-hidden="true" /></InputIcon>
            <InputText
              :id="searchInputId"
              v-model="searchQuery"
              :placeholder="t('models.searchPlaceholder')"
              :aria-label="t('models.searchPlaceholder')"
              fluid
            />
            <Button v-if="searchQuery" type="button" class="search-clear" icon-only text severity="secondary" size="small" :aria-label="t('models.clearSearch')" @click="clearSearch">
              <template #icon><X :size="16" aria-hidden="true" /></template>
            </Button>
          </IconField>
          <Button severity="secondary" @click="manageProviders">{{ t('models.manageProviders') }}</Button>
          <Button severity="secondary" @click="openBatchAdd">{{ t('models.batchAdd') }}</Button>
          <Button :label="t('models.addModel')" @click="openAddModel">
            <template #icon><Plus :size="16" aria-hidden="true" /></template>
          </Button>
        </template>
      </PageHeader>

      <Panel flush class="table-card">
        <div class="table-toolbar">
          <SelectButton
            v-model="groupMode"
            :options="groupModeOptions"
            option-label="label"
            option-value="value"
            :aria-label="t('models.viewMode')"
            :allow-empty="false"
            size="small"
          />
        </div>

        <div class="models-split-layout">
          <aside v-if="groupMode === 'provider'" class="group-sidebar" :aria-label="t('models.provider')">
            <button
              type="button"
              class="group-list-item"
              :aria-pressed="selectedGroupKey === null"
              @click="selectedGroupKey = null"
            >
              <span class="group-item-name">{{ t('models.allModels') }}</span>
              <span class="group-item-count">{{ visibleModels.length }}</span>
            </button>
            <div class="provider-list">
              <button
                v-for="group in providerGroups"
                :key="group.key"
                type="button"
                class="group-list-item"
                :aria-pressed="group.key === selectedGroupKey"
                @click="selectedGroupKey = group.key"
              >
                <span class="group-item-name" :title="group.label">{{ group.label }}</span>
                <span class="group-item-count">{{ group.models.length }}</span>
              </button>
              <div v-if="!providerStore.providers.length && !initialLoading && !providerStore.loading" class="group-empty">
                <p>{{ t('models.noProviders') }}</p>
                <Button
                  :label="t('providers.addProvider')"
                  text
                  size="small"
                  @click="router.push({ name: 'Providers', query: { addProvider: '1' } })"
                >
                  <template #icon><Plus :size="14" aria-hidden="true" /></template>
                </Button>
              </div>
            </div>
          </aside>

          <div class="group-table-area" :aria-busy="isLoading">
            <div v-if="groupMode === 'provider'" class="group-overview">
              <h2>{{ selectedGroup?.label ?? t('models.allModels') }}</h2>
              <Tag rounded severity="info" :value="t('models.groupCount', { count: displayedModels.length })" />
            </div>
            <p v-if="selectedProviderDisabled" class="provider-disabled-note">{{ t('models.providerDisabled') }}</p>
            <div v-if="isLoading && !displayedModels.length" class="models-loading" role="status">
              <ProgressSpinner class="models-spinner" aria-hidden="true" />
              {{ t('common.loading') }}
            </div>
            <div v-else-if="!displayedModels.length" class="models-empty">
              <div v-if="noSearchResults" class="models-empty-icon" aria-hidden="true">
                <SearchIcon :size="24" :stroke-width="1.5" />
              </div>
              <div class="models-empty-copy" role="status">
                <p class="models-empty-title">{{ emptyContent.title }}</p>
                <p>{{ emptyContent.description }}</p>
              </div>
              <div class="models-empty-actions">
                <template v-if="noSearchResults">
                  <Button severity="secondary" @click="clearSearch">{{ t('models.clearSearch') }}</Button>
                  <Button v-if="selectedGroup && visibleModels.length" @click="showAllMatches">
                    {{ t('models.showAllMatches') }}
                  </Button>
                </template>
                <template v-else>
                  <Button severity="secondary" @click="manageProviders">{{ t('models.manageProviders') }}</Button>
                  <Button :label="t('models.addModel')" @click="openAddModel">
                    <template #icon><Plus :size="16" aria-hidden="true" /></template>
                  </Button>
                </template>
              </div>
            </div>
            <DataTable
              v-else
              class="models-table"
              :value="pageModels"
              data-key="id"
              :loading="modelStore.loading"
              scrollable
              size="small"
            >
              <Column field="name" :header="t('models.modelName')">
                <template #body="{ data: row }">
                  <div class="cell-row model-name-cell">
                    <span class="table-ellipsis" :title="row.name">{{ row.name }}</span>
                    <Button
                      v-if="row.isVirtual && row.expertRoutingId"
                      severity="warn"
                      rounded
                      size="small"
                      @click="router.push({ name: 'ExpertRoutingDetail', params: { id: row.expertRoutingId } })">
                      {{ t('models.tieredRouting') }}
                    </Button>
                    <Tag v-else-if="row.isVirtual" severity="info" rounded :value="t('menu.virtualModels')" />
                  </div>
                </template>
              </Column>
              <Column field="providerName" :header="t('models.provider')" style="width: 12%">
                <template #body="{ data: row }">
                  <span class="table-ellipsis" :title="row.providerName">{{ row.providerName }}</span>
                </template>
              </Column>
              <Column field="modelIdentifier" :header="t('models.modelId')" style="width: 16%">
                <template #body="{ data: row }">
                  <button type="button" class="cell-row copy-model-id" :title="t('common.copy')" @click="copyModelIdentifier(row.modelIdentifier)">
                    <span class="table-ellipsis">{{ row.modelIdentifier }}</span>
                    <Copy :size="12" aria-hidden="true" />
                  </button>
                </template>
              </Column>
              <Column :header="t('models.protocol')" style="width: 6.75rem">
                <template #body="{ data: row }">
                  <div
                    v-if="row.supportedProtocols?.length"
                    class="protocol-marks"
                    role="img"
                    :aria-label="protocolLabel(row)"
                    :title="protocolLabel(row)"
                  >
                    <span
                      v-for="mark in protocolMarks(row)"
                      :key="mark.key"
                      class="protocol-mark"
                      :class="[`protocol-mark--${mark.key}`, { 'is-on': mark.on }]"
                    >
                      <span class="protocol-mark-letter" aria-hidden="true">{{ mark.letter }}</span>
                    </span>
                  </div>
                  <span v-else>—</span>
                </template>
              </Column>
              <Column :header="t('models.availability')" style="width: 20%">
                <template #body="{ data: row }">
                  <ModelAvailabilityCell :availability="row.availability ?? null" />
                </template>
              </Column>
              <Column :header="t('common.status')" style="width: 3.75rem">
                <template #body="{ data: row }">
                  <ToggleSwitch
                    :key="`${row.id}:${!!statusLoadingMap[row.id]}`"
                    :model-value="row.enabled"
                    :disabled="statusLoadingMap[row.id]"
                    :aria-label="t('common.status')"
                    @update:model-value="handleStatusChange(row, $event)"
                  />
                </template>
              </Column>
              <Column :header="t('models.virtualKeyCount')" style="width: 4.25rem">
                <template #body="{ data: row }">{{ row.virtualKeyCount || 0 }}</template>
              </Column>
              <Column :header="t('common.actions')" style="width: 7rem">
                <template #body="{ data: row }">
                  <div class="cell-row">
                    <Button text rounded size="small" :aria-label="t('models.testModel')" :title="t('models.testModel')" :disabled="row.isVirtual" @click="handleTest(row)">
                      <template #icon><Command :size="16" /></template>
                    </Button>
                    <Button text rounded size="small" :aria-label="t('common.edit')" :title="t('common.edit')" :disabled="row.isVirtual" @click="handleEdit(row)">
                      <template #icon><Pencil :size="16" /></template>
                    </Button>
                    <Button text rounded size="small" :aria-label="t('common.delete')" :title="t('common.delete')" @click="confirmDelete(row)">
                      <template #icon><Trash2 :size="16" /></template>
                    </Button>
                  </div>
                </template>
              </Column>
            </DataTable>
            <div v-if="displayedModels.length" class="models-pagination">
              <div class="control-row">
                <label for="models-page-size" class="toolbar-label">{{ t('models.itemsPerPage') }}</label>
                <Select
                  v-model="pageSize"
                  input-id="models-page-size"
                  :options="pageSizeOptions"
                  option-label="label"
                  option-value="value"
                  size="small"
                />
              </div>
              <div class="control-row pagination-controls">
                <span class="toolbar-label">{{ t('common.totalCount', { count: displayedModels.length }) }}</span>
                <Paginator
                  v-model:first="first"
                  :rows="pageSize"
                  :total-records="displayedModels.length"
                  template="FirstPageLink PrevPageLink NextPageLink LastPageLink"
                />
              </div>
            </div>
          </div>
        </div>
      </Panel>
    </div>

    <Dialog
      v-model:visible="showModal"
      :header="editingId ? t('models.editModel') : t('models.addModel')"
      class="model-modal"
      :close-on-escape="!showModelPresetSelector"
      :style="{ width: '750px', maxWidth: '92vw', maxHeight: 'calc(100dvh - 2rem)' }"
      modal
    >
      <div class="model-dialog-body">
        <form id="model-form" class="model-form" novalidate @submit.prevent="handleSubmit">
          <div class="model-field">
            <label for="model-name">{{ t('models.modelName') }}</label>
            <InputText
              id="model-name"
              v-model="formValue.name"
              class="model-input"
              :invalid="!!formErrors.name"
              :placeholder="t('models.modelNamePlaceholder')"
              size="small"
              fluid
              @blur="validateField('name')"
            />
            <small v-if="formErrors.name" class="field-error" role="alert">{{ t(formErrors.name) }}</small>
          </div>
          <div class="model-field">
            <label for="model-provider">{{ t('models.provider') }}</label>
            <Select
              v-model="formValue.providerId"
              input-id="model-provider"
              class="model-input"
              :invalid="!!formErrors.providerId"
              :options="providerOptions"
              :placeholder="t('models.selectProvider')"
              option-label="label"
              option-value="value"
              size="small"
              fluid
              @change="validateField('providerId')"
            />
            <small v-if="formErrors.providerId" class="field-error" role="alert">{{ t(formErrors.providerId) }}</small>
          </div>
          <div class="model-field model-field-wide">
            <div class="model-field-heading">
              <label for="model-identifier">{{ t('models.modelId') }}</label>
              <Button
                type="button"
                class="model-preset-trigger"
                variant="outlined"
                size="small"
                :label="t('models.searchFromModelPresets')"
                @click="showModelPresetSelector = true"
              >
                <template #icon><SearchIcon :size="14" aria-hidden="true" /></template>
              </Button>
            </div>
            <InputText
              id="model-identifier"
              v-model="formValue.modelIdentifier"
              class="model-input"
              :invalid="!!formErrors.modelIdentifier"
              :placeholder="t('models.modelIdPlaceholder')"
              size="small"
              fluid
              @blur="validateField('modelIdentifier')"
            />
            <small v-if="formErrors.modelIdentifier" class="field-error" role="alert">{{ t(formErrors.modelIdentifier) }}</small>
          </div>
          <div class="model-field-switch model-field-wide">
            <label for="model-enabled">{{ t('common.enabled') }}</label>
            <ToggleSwitch v-model="formValue.enabled" input-id="model-enabled" />
          </div>
        </form>

        <section class="model-attributes" aria-labelledby="model-attributes-heading">
          <h3 id="model-attributes-heading">{{ t('models.modelAttributes') }}</h3>
          <ModelAttributesEditor ref="modelAttributesEditorRef" v-model="formValue.modelAttributes" />
        </section>
      </div>
      <template #footer>
        <div class="control-row model-dialog-actions">
          <Button type="button" class="model-cancel" severity="secondary" variant="outlined" size="small" @click="showModal = false">
            {{ t('common.cancel') }}
          </Button>
          <Button type="submit" form="model-form" size="small" :disabled="submitting">
            <span v-if="submitting" class="ui-button-spinner" aria-hidden="true" />
            {{ editingId ? t('common.update') : t('common.create') }}
          </Button>
        </div>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="showModelPresetSelector"
      :header="t('models.searchFromModelPresetsTitle')"
      :style="{ width: '800px', maxWidth: '92vw' }"
      modal
    >
      <ModelPresetSelector @select="handleModelPresetSelect" />
    </Dialog>

    <Dialog
      v-model:visible="showBatchModal"
      :header="t('models.batchAddTitle')"
      :style="{ width: '900px', maxWidth: '92vw' }"
      modal
    >
      <div class="batch-content">
        <div class="model-field">
          <label for="batch-provider">{{ t('models.selectProvider') }}</label>
          <Select option-label="label" option-value="value"
            input-id="batch-provider"
            v-model="batchProviderId"
            :options="providerOptions"
            :placeholder="t('models.selectProvider')"
            size="small"
          />
        </div>

        <BatchModelAdder
          v-if="batchProviderId"
          ref="batchAdderRef"
          :provider-id="batchProviderId"
          @create="handleBatchCreate"
        />
      </div>

      <template #footer>
        <div class="control-row dialog-actions">
          <Button variant="outlined" severity="secondary" size="small" @click="closeBatchModal">{{ t('common.cancel') }}</Button>
        </div>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="showTestModal"
      :header="t('models.testModel')"
      :style="{ width: '700px', maxWidth: '92vw' }"
      modal
    >
      <ModelTester v-if="testingModel" :model="testingModel" />
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, useId, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Command, Copy, Pencil, Plus, Search as SearchIcon, Trash2, X } from 'lucide-vue-next';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import Dialog from 'primevue/dialog';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Paginator from 'primevue/paginator';
import ProgressSpinner from 'primevue/progressspinner';
import Select from 'primevue/select';
import SelectButton from 'primevue/selectbutton';
import Tag from 'primevue/tag';
import ToggleSwitch from 'primevue/toggleswitch';
import { useConfirm } from 'primevue/useconfirm';
import { useNotify } from '@/composables/useNotify';
import { useI18n } from 'vue-i18n';
import { useModelStore } from '@/stores/model';
import { useProviderStore } from '@/stores/provider';
import { modelApi } from '@/api/model';
import { modelPresetsApi } from '@/api/model-presets';
import ModelAttributesEditor from '@/components/ModelAttributesEditor.vue';
import ModelPresetSelector from '@/components/ModelPresetSelector.vue';
import BatchModelAdder from '@/components/BatchModelAdder.vue';
import ModelTester from '@/components/ModelTester.vue';
import type { Model, ModelAttributes } from '@/types';
import type { ModelPresetSearchResult } from '@/api/model-presets';
import { getProtocolInfo } from '@/utils/protocol-utils';
import ModelAvailabilityCell from '@/components/ModelAvailabilityCell.vue';
import { copyToClipboard } from '@/utils/common';
import PageHeader from '@/components/PageHeader.vue';
import Panel from '@/components/ui/Panel.vue';

const { t, locale } = useI18n();
const message = useNotify();
const confirm = useConfirm();
const router = useRouter();
const route = useRoute();
const modelStore = useModelStore();
const providerStore = useProviderStore();

const showModal = ref(false);
const showModelPresetSelector = ref(false);
const showBatchModal = ref(false);
const showTestModal = ref(false);
const modelAttributesEditorRef = ref();
const batchAdderRef = ref();
const submitting = ref(false);
const editingId = ref<string | null>(null);
const batchProviderId = ref<string>('');
const testingModel = ref<Model | null>(null);
const initialLoading = ref(true);
const isLoading = computed(() => initialLoading.value || modelStore.loading);
const pageSize = ref(20);
const first = ref(0);
type GroupMode = 'provider' | 'name';
const searchInputId = useId();
const searchQuery = ref('');
const groupMode = ref<GroupMode>(localStorage.getItem('modelsGroupMode') === 'name' ? 'name' : 'provider');
const selectedGroupKey = ref<string | null>(null);
const statusLoadingMap = ref<Record<string, boolean>>({});
['groupByModelName', 'groupByProvider'].forEach(k => localStorage.removeItem(k));

watch(groupMode, (mode) => {
  localStorage.setItem('modelsGroupMode', mode);
  selectedGroupKey.value = null;
}, { flush: 'sync' });

const pageSizeOptions = computed(() => [
  { label: t('models.pageSizeOptions.10'), value: 10 },
  { label: t('models.pageSizeOptions.20'), value: 20 },
  { label: t('models.pageSizeOptions.50'), value: 50 },
  { label: t('models.pageSizeOptions.100'), value: 100 },
]);

const groupModeOptions = computed(() => [
  { label: t('models.groupByProvider'), value: 'provider' },
  { label: t('models.groupByModelName'), value: 'name' },
]);

const normalizedQuery = computed(() => searchQuery.value.trim().toLowerCase());
const visibleModels = computed(() => {
  const query = normalizedQuery.value;
  return modelStore.models.filter(m =>
    !query || [m.name, m.modelIdentifier, m.providerName].some(value => value?.toLowerCase().includes(query))
  );
});

const virtualGroupKey = 'virtual';
const providerGroups = computed(() => {
  if (groupMode.value !== 'provider') return [];

  const groups = new Map<string, { key: string; providerId?: string; label: string; models: Model[] }>();
  for (const provider of providerStore.providers) {
    const key = `provider:${provider.id}`;
    groups.set(key, { key, providerId: provider.id, label: provider.name, models: [] });
  }
  for (const model of modelStore.models) {
    const key = model.providerId ? `provider:${model.providerId}` : virtualGroupKey;
    if (!groups.has(key)) {
      groups.set(key, { key, providerId: model.providerId || undefined, label: model.providerName || t('models.virtualModel'), models: [] });
    }
  }
  for (const model of visibleModels.value) {
    groups.get(model.providerId ? `provider:${model.providerId}` : virtualGroupKey)?.models.push(model);
  }
  return Array.from(groups.values()).sort((a, b) =>
    Number(a.key === virtualGroupKey) - Number(b.key === virtualGroupKey) || a.label.localeCompare(b.label, locale.value)
  );
});

const selectedGroup = computed(() => providerGroups.value.find(group => group.key === selectedGroupKey.value));
const displayedModels = computed(() => {
  if (groupMode.value === 'provider') return selectedGroup.value?.models ?? visibleModels.value;
  const collator = new Intl.Collator(locale.value, { numeric: true, sensitivity: 'base' });
  return [...visibleModels.value].sort((a, b) => collator.compare(a.name, b.name));
});
const pageModels = computed(() => displayedModels.value.slice(first.value, first.value + pageSize.value));
const selectedProvider = computed(() => providerStore.providers.find(provider => provider.id === selectedGroup.value?.providerId));
const selectedProviderId = computed(() => selectedProvider.value?.enabled ? selectedProvider.value.id : '');
const selectedProviderDisabled = computed(() => selectedProvider.value && !selectedProvider.value.enabled);
const noSearchResults = computed(() => !!normalizedQuery.value && modelStore.models.length > 0);
const emptyContent = computed(() => {
  if (noSearchResults.value) {
    return { title: t('models.noSearchResults'), description: t('models.noSearchResultsDescription') };
  }
  if (modelStore.models.length && selectedGroup.value) {
    return { title: t('models.emptyProviderTitle'), description: t('models.emptyProviderDescription') };
  }
  return { title: t('models.emptyTitle'), description: t('models.emptyDescription') };
});

watch(providerGroups, (groups) => {
  if (selectedGroupKey.value !== null && !groups.some(group => group.key === selectedGroupKey.value)) {
    selectedGroupKey.value = null;
  }
});

watch([normalizedQuery, groupMode, selectedGroupKey, pageSize], () => { first.value = 0; });
watch(() => displayedModels.value.length, (total) => {
  const lastPageStart = Math.max(0, Math.ceil(total / pageSize.value) - 1) * pageSize.value;
  first.value = Math.min(first.value, lastPageStart);
});

function selectRouteProvider() {
  const provider = route.query.provider;
  if (typeof provider !== 'string' || !providerStore.providers.some(item => item.id === provider)) return;
  searchQuery.value = '';
  groupMode.value = 'provider';
  selectedGroupKey.value = `provider:${provider}`;
}

watch(() => route.query.provider, selectRouteProvider);

function focusSearch() {
  document.getElementById(searchInputId)?.focus();
}

function clearSearch() {
  searchQuery.value = '';
  focusSearch();
}

function showAllMatches() {
  selectedGroupKey.value = null;
  focusSearch();
}

function manageProviders() {
  return router.push({ name: 'Providers' });
}

function openAddModel() {
  resetForm();
  formValue.value.providerId = selectedProviderId.value;
  showModal.value = true;
}

function openBatchAdd() {
  batchProviderId.value = selectedProviderId.value;
  showBatchModal.value = true;
}

const formValue = ref<{
  name: string;
  providerId: string;
  modelIdentifier: string;
  enabled: boolean;
  modelAttributes?: ModelAttributes;
}>({
  name: '',
  providerId: '',
  modelIdentifier: '',
  enabled: true,
  modelAttributes: undefined,
});

const requiredFields = {
  name: 'validation.modelNameRequired',
  providerId: 'validation.providerRequired',
  modelIdentifier: 'validation.modelIdRequired',
} as const;
type RequiredField = keyof typeof requiredFields;
const formErrors = ref<Partial<Record<RequiredField, string>>>({});

function validateField(field: RequiredField) {
  if (formValue.value[field]) {
    delete formErrors.value[field];
    return true;
  }
  formErrors.value[field] = requiredFields[field];
  return false;
}

watch(() => formValue.value.name, () => {
  if (formErrors.value.name) validateField('name');
});
watch(() => formValue.value.modelIdentifier, () => {
  if (formErrors.value.modelIdentifier) validateField('modelIdentifier');
});

const providerOptions = computed(() => {
  return providerStore.providers
    .filter(p => p.enabled || (editingId.value && p.id === formValue.value.providerId))
    .map(p => ({
      label: p.name,
      value: p.id,
    }));
});

const protocolMarkOrder = ['openai', 'anthropic', 'google'] as const;

function protocolMarks(row: Model) {
  const supported = new Set(row.supportedProtocols ?? []);
  return protocolMarkOrder.map((key) => {
    const { label } = getProtocolInfo(key);
    return { key, label, letter: label.slice(0, 1), on: supported.has(key) };
  });
}

function protocolLabel(row: Model) {
  const known = new Set<string>(protocolMarkOrder);
  const enabled = protocolMarks(row).filter((mark) => mark.on).map((mark) => mark.label);
  const extras = (row.supportedProtocols ?? [])
    .filter((key) => !known.has(key))
    .map((key) => getProtocolInfo(key).label);
  return [...enabled, ...extras].join(' · ');
}

async function copyModelIdentifier(identifier: string) {
  try {
    await copyToClipboard(identifier);
    message.success(t('operationsMonitoring.table.copied'));
  } catch {
    message.error(t('messages.copyFailed'));
  }
}

function confirmDelete(row: Model) {
  confirm.require({
    header: t('common.delete'),
    message: row.isVirtual ? t('models.deleteVirtualModelConfirm') : t('models.deleteConfirm'),
    rejectLabel: t('common.cancel'),
    acceptLabel: t('common.delete'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', variant: 'outlined' },
    defaultFocus: 'reject',
    accept: () => handleDelete(row.id),
  });
}

async function handleStatusChange(row: Model, value: boolean) {
  try {
    statusLoadingMap.value[row.id] = true;
    await modelApi.update(row.id, { enabled: value });
    message.success(t('models.updateSuccess'));
    const model = modelStore.models.find(m => m.id === row.id);
    if (model) {
      model.enabled = value;
    }
  } catch (error: any) {
    message.error(error.message);
  } finally {
    statusLoadingMap.value[row.id] = false;
  }
}

function handleEdit(model: Model) {
  editingId.value = model.id;
  formValue.value = {
    name: model.name,
    providerId: model.providerId,
    modelIdentifier: model.modelIdentifier,
    enabled: model.enabled,
    modelAttributes: model.modelAttributes || undefined,
  };
  showModal.value = true;
}

async function handleDelete(id: string) {
  try {
    await modelApi.delete(id);
    message.success(t('models.deleteSuccess'));
    await modelStore.fetchModels();
  } catch (error: any) {
    message.error(error.message);
  }
}

async function handleSubmit() {
  if (submitting.value) return;
  const fields = Object.keys(requiredFields) as RequiredField[];
  if (!fields.map(validateField).every(Boolean)) return;

  try {

    modelAttributesEditorRef.value?.syncHeaders();

    submitting.value = true;

    const payload = {
      name: formValue.value.name,
      modelIdentifier: formValue.value.modelIdentifier,
      enabled: formValue.value.enabled,
      modelAttributes: formValue.value.modelAttributes,
    };

    if (editingId.value) {
      await modelApi.update(editingId.value, payload);
      message.success(t('models.updateSuccess'));
    } else {
      await modelApi.create({
        ...payload,
        providerId: formValue.value.providerId,
      });
      message.success(t('models.createSuccess'));
    }

    showModal.value = false;
    resetForm();
    await modelStore.fetchModels();
  } catch (error: any) {
    if (error.message) {
      message.error(error.message);
    }
  } finally {
    submitting.value = false;
  }
}

function resetForm() {
  formErrors.value = {};
  editingId.value = null;
  formValue.value = {
    name: '',
    providerId: '',
    modelIdentifier: '',
    enabled: true,
    modelAttributes: undefined,
  };
}

// 当模型编辑弹窗关闭时，重置编辑状态和表单，避免下次“新增模型”残留上一次的编辑数据
watch(showModal, (visible) => {
  if (!visible) {
    resetForm();
  }
});

async function handleModelPresetSelect(result: ModelPresetSearchResult) {
  try {
    const detail = await modelPresetsApi.getModelDetail(result.modelName);

    if (!formValue.value.modelIdentifier) {
      formValue.value.modelIdentifier = result.modelName;
    }

    if (!formValue.value.name) {
      formValue.value.name = result.modelName;
    }

    formValue.value.modelAttributes = {
      ...formValue.value.modelAttributes,
      ...detail.attributes,
    };

    showModelPresetSelector.value = false;
    message.success(t('models.presetApplied', { modelName: result.modelName }));
  } catch (error: any) {
    message.error(error.message || t('models.presetApplyFailed'));
  }
}

async function handleBatchCreate(models: any[]) {
  try {
    const modelsToCreate = models.map(model => ({
      name: model.name,
      providerId: batchProviderId.value,
      modelIdentifier: model.modelIdentifier,
      enabled: model.enabled,
      modelAttributes: undefined,
    }));

    await modelApi.batchCreate(modelsToCreate);
    message.success(t('models.batchCreateSuccess', { count: modelsToCreate.length }));

    closeBatchModal();
    await modelStore.fetchModels();
  } catch (error: any) {
    message.error(error.message || t('models.batchCreateFailed'));
  }
}

function closeBatchModal() {
  showBatchModal.value = false;
  batchProviderId.value = '';
  batchAdderRef.value?.clearModels();
}

function handleTest(model: Model) {
  if (model.isVirtual) {
    message.warning(t('models.testWarning'));
    return;
  }
  testingModel.value = model;
  showTestModal.value = true;
}

onMounted(async () => {
  try {
    await Promise.all([
      modelStore.fetchModels(),
      providerStore.fetchProviders(),
    ]);
    selectRouteProvider();
  } finally {
    initialLoading.value = false;
  }
});
</script>

<style scoped>
.models-view {
  --models-inset: 24px;
  max-width: 1760px;
  margin: 0 auto;
}

.models-search {
  width: 240px;
  max-width: 100%;
}

.models-search :deep(input) {
  padding-inline-end: 2rem;
}

.search-clear {
  position: absolute;
  inset-inline-end: 2px;
  top: 50%;
  transform: translateY(-50%);
}

.table-card {
  overflow: hidden;
}

.table-toolbar,
.control-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
}

.table-toolbar {
  justify-content: flex-end;
  padding: 12px var(--models-inset);
  border-bottom: 1px solid var(--color-line);
}

.model-dialog-body {
  --model-input-height: 38px;

  display: grid;
  gap: var(--space-md);
}

.model-form,
.batch-content,
.model-field {
  display: grid;
  min-width: 0;
  gap: var(--space-md);
}

.model-form {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
}

.model-field {
  gap: var(--space-xs);
}

.model-field-wide {
  grid-column: 1 / -1;
}

.model-field-heading,
.model-field-switch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
}

.model-field-heading {
  justify-content: space-between;
}

.model-input {
  height: var(--model-input-height);
  min-width: 0;
}

.model-input.p-select {
  align-items: center;
}

.model-attributes {
  display: grid;
  gap: var(--space-sm);
  padding-top: var(--space-md);
  border-top: 1px solid var(--color-line);
}

.model-attributes h3 {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
}

.model-preset-trigger {
  min-height: 28px;
  padding: 0.25rem 0.5rem;
  background: var(--color-brand-50);
  border-color: var(--color-brand-200);
  color: var(--color-success);
  white-space: nowrap;
}

.model-preset-trigger:hover {
  background: var(--color-brand-100);
}

.model-dialog-actions > .p-button {
  min-width: 4rem;
  min-height: 2rem;
}

.model-cancel {
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  color: var(--color-neutral-600);
}

.model-cancel:hover {
  background: var(--color-neutral-50);
}

.field-error {
  color: var(--color-error);
}

@media (max-width: 520px) {
  .model-form {
    grid-template-columns: minmax(0, 1fr);
  }
}

.toolbar-label {
  font-size: 13px;
  color: var(--color-neutral-700);
}

.models-split-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  align-items: stretch;
  block-size: max(20rem, calc(100dvh - 16rem));
  min-block-size: 0;
  overflow: hidden;
}

.models-split-layout:has(> .group-sidebar) {
  grid-template-columns: 232px minmax(0, 1fr);
}

.group-sidebar {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 0;
  gap: 6px;
  padding: 16px 12px;
  overflow: hidden;
  border-inline-end: 1px solid var(--color-line);
  background: var(--color-fog);
}

.provider-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 2px;
  flex: 1 1 auto;
  min-block-size: 0;
  overflow: hidden auto;
}

.group-list-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 38px;
  padding: 8px 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.2s ease;
}

.group-list-item:hover {
  background: var(--color-neutral-100);
}

.group-list-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.group-empty {
  display: grid;
  justify-items: start;
  gap: 6px;
  padding: 10px 12px;
  color: var(--color-muted);
  font-size: 13px;
  line-height: 1.5;
}

.group-empty .p-button {
  margin-inline-start: -8px;
}

.group-list-item[aria-pressed='true'] {
  background: var(--color-info-bg);
}

.group-item-name {
  font-size: 13px;
  color: var(--color-neutral-700);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.group-list-item[aria-pressed='true'] .group-item-name {
  color: var(--color-primary);
  font-weight: 600;
}

.group-item-count {
  flex-shrink: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--color-neutral-700);
  background: var(--color-neutral-100);
  border-radius: 999px;
  padding: 2px 8px;
}

.group-list-item[aria-pressed='true'] .group-item-count {
  background: var(--color-info-border);
  color: var(--color-primary);
}

.group-table-area {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-block-size: 0;
  overflow: hidden;
  padding: var(--models-inset);
}

.group-overview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-bottom: 16px;
}

.group-overview h2 {
  color: var(--color-ink);
  font-size: 18px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.provider-disabled-note {
  margin-bottom: 12px;
  color: var(--color-warning-pressed);
  font-size: 12px;
}

.models-loading,
.models-empty {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  min-block-size: 0;
  padding: 24px 0;
  text-align: center;
  color: var(--color-muted);
  font-size: 13px;
}

.models-spinner {
  width: 28px;
  height: 28px;
}

.models-empty-icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-lg);
  background: var(--color-info-bg);
  color: var(--color-primary);
}

.models-empty-copy {
  max-width: 32rem;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.models-empty-title {
  margin-bottom: 4px;
  color: var(--color-ink);
  font-size: 17px;
  font-weight: 600;
}

.models-empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-sm);
}

.models-table {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
}

.models-table :deep(.p-datatable-table-container) {
  flex: 1 1 auto;
  min-block-size: 0;
  overflow: auto;
  border-radius: var(--radius-md) var(--radius-md) 0 0;
}

.models-table :deep(.p-datatable-table) {
  min-inline-size: 52rem;
  table-layout: fixed;
}

.models-table :deep(.p-datatable-tbody > tr:last-child > td) {
  border-bottom: 0;
}

.models-pagination {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding-top: 12px;
  border-top: 1px solid var(--color-line);
}

.pagination-controls :deep(.p-paginator) {
  padding: 0;
}

.cell-row {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}

.cell-row > :not(.table-ellipsis) {
  flex-shrink: 0;
}

.model-name-cell {
  flex-wrap: wrap;
}

.table-ellipsis {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.copy-model-id {
  max-width: 100%;
  color: var(--color-link);
  cursor: pointer;
  text-align: start;
}

.copy-model-id:hover .table-ellipsis {
  text-decoration: underline;
}

.protocol-marks {
  display: inline-flex;
  align-items: stretch;
  height: 18px;
  overflow: hidden;
  border: 1px solid var(--color-line);
  border-radius: 5px;
  background: var(--color-neutral-100);
}

.protocol-mark {
  display: grid;
  place-items: center;
  width: 18px;
  color: var(--color-neutral-400);
  background: transparent;
}

.protocol-mark + .protocol-mark {
  box-shadow: inset 1px 0 0 var(--color-line);
}

.protocol-mark-letter {
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
}

.protocol-mark.is-on {
  color: var(--color-neutral-0);
}

.protocol-mark--openai.is-on {
  background: var(--color-primary);
}

.protocol-mark--anthropic.is-on {
  background: var(--color-protocol-anthropic);
}

.protocol-mark--google.is-on {
  background: var(--color-warning);
}

@media (max-width: 700px) {
  .models-view {
    --models-inset: 16px;
  }

  .models-search {
    width: 100%;
  }

  .models-split-layout,
  .models-split-layout:has(> .group-sidebar) {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;
    block-size: auto;
    overflow: visible;
  }

  .group-sidebar {
    overflow: visible;
    border-inline-end: 0;
    border-bottom: 1px solid var(--color-line);
  }

  .provider-list {
    flex: none;
    max-block-size: 9rem;
  }

  .group-table-area {
    overflow: visible;
  }

  .models-table {
    display: block;
    flex: none;
  }

  .models-table :deep(.p-datatable-table-container) {
    max-block-size: 55dvh;
  }

  .models-pagination {
    gap: 10px;
  }
}

</style>
