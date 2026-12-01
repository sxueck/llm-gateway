<template>
  <div class="cost-analysis-container">
    <PageHeader
      eyebrow="ANALYTICS"
      :title="t('costAnalysis.title')"
      :subtitle="t('costAnalysis.subtitle')"
    >
      <template v-if="activeTab === 'mappings'" #actions>
        <Button @click="openMappingDialog()">
          <Plus :size="14" aria-hidden="true" />
          {{ t('costAnalysis.addMapping') }}
        </Button>
      </template>
    </PageHeader>

    <Tabs v-model:value="activeTab" lazy>
      <TabList>
        <Tab value="mappings">{{ t('costAnalysis.tabs.mappings') }}</Tab>
        <Tab value="prices">{{ t('costAnalysis.tabs.prices') }}</Tab>
      </TabList>
      <TabPanels class="cost-tab-panels">
        <TabPanel value="mappings">
          <Panel :title="t('costAnalysis.tabs.mappings')" class="cost-table-panel" flush>
            <template #actions>{{ t('costAnalysis.resultCount', { count: filteredMappings.length }) }}</template>
            <div class="table-intro">
              <p class="section-description">{{ t('costAnalysis.mappingDescription') }}</p>
              <IconField class="search-field">
                <InputIcon><Search :size="14" aria-hidden="true" /></InputIcon>
                <InputText v-model="searchQuery" fluid :aria-label="t('common.search')" :placeholder="t('costAnalysis.searchPlaceholder')" />
                <Button v-if="searchQuery" class="search-clear" icon-only variant="text" severity="secondary" :aria-label="t('common.clear')" @click="searchQuery = ''">
                  <template #icon><X :size="14" aria-hidden="true" /></template>
                </Button>
              </IconField>
            </div>

            <DataTable
              v-model:first="mappingsFirst"
              :value="filteredMappings"
              :loading="loading"
              paginator
              :always-show-paginator="false"
              :rows="10"
              removable-sort
              data-key="id"
              size="small"
              table-style="min-width: 44rem"
              :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('costAnalysis.tabs.mappings') } }"
            >
              <template #empty>{{ searchQuery ? t('costAnalysis.noSearchResults') : t('costAnalysis.noMappings') }}</template>
              <Column field="pattern" :header="t('costAnalysis.pattern')">
                <template #body="{ data }"><code>{{ data.pattern }}</code></template>
              </Column>
              <Column field="target_model" :header="t('costAnalysis.targetModel')" />
              <Column field="priority" :header="t('costAnalysis.priority')" sortable />
              <Column field="enabled" :header="t('costAnalysis.enabled')">
                <template #body="{ data }">
                  <Tag :severity="data.enabled ? 'success' : 'danger'" :value="data.enabled ? t('common.enabled') : t('common.disabled')" />
                </template>
              </Column>
              <Column :header="t('common.actions')">
                <template #body="{ data }">
                  <div class="row-actions">
                    <Button icon-only size="small" variant="outlined" severity="secondary" :aria-label="t('common.edit')" :title="t('common.edit')" @click="openMappingDialog(data)">
                      <template #icon><Pencil :size="14" aria-hidden="true" /></template>
                    </Button>
                    <Button icon-only size="small" variant="text" severity="danger" :aria-label="t('common.delete')" :title="t('common.delete')" @click="confirmDelete($event, data)">
                      <template #icon><Trash2 :size="14" aria-hidden="true" /></template>
                    </Button>
                  </div>
                </template>
              </Column>
            </DataTable>
          </Panel>

          <Panel :title="t('costAnalysis.testMapping')">
            <p class="section-description">{{ t('costAnalysis.testDescription') }}</p>
            <form class="test-form" @submit.prevent="testMapping">
              <InputGroup>
                <InputText v-model="testModelName" :aria-label="t('costAnalysis.testModelName')" :placeholder="t('costAnalysis.testModelPlaceholder')" />
                <Button type="submit" :disabled="testing">
                  <span v-if="testing" class="ui-button-spinner" aria-hidden="true" />
                  {{ t('common.test') }}
                </Button>
              </InputGroup>
            </form>

            <Message v-if="testResult" class="test-result" :severity="testResult.source === 'approx' ? 'warn' : 'success'">
              <strong>{{ t('costAnalysis.matchSuccess') }}</strong>
              <div v-if="testResult.source === 'direct'">{{ t('costAnalysis.directMatch') }}</div>
              <div v-else-if="testResult.source === 'mapping'">
                {{ t('costAnalysis.mappingMatch', { pattern: testResult.mapping_pattern }) }}
              </div>
              <div v-else-if="testResult.source === 'official'">
                {{ t('costAnalysis.officialMatch', { model: testResult.pricing_model, provider: testResult.pricing_provider }) }}
              </div>
              <div v-else-if="testResult.source === 'approx'">
                {{ t('costAnalysis.approxMatch', { model: testResult.pricing_model, provider: testResult.pricing_provider }) }}
              </div>
              <div class="cost-info">
                <strong>{{ t('costAnalysis.targetInfo', { model: testResult.model || testResult.target_model }) }}</strong>
                <div>
                  {{ t('costAnalysis.costInfo', {
                    input: testResult.info.input_cost_per_token * 1000000,
                    output: testResult.info.output_cost_per_token * 1000000
                  }) }}
                </div>
              </div>
            </Message>
            <Message v-else-if="testResultError" class="test-result" severity="error">
              {{ t('costAnalysis.matchFail') }}
            </Message>
          </Panel>
        </TabPanel>

        <TabPanel value="prices">
          <Panel :title="t('costAnalysis.tabs.prices')" class="cost-table-panel" flush>
            <template #actions>{{ t('costAnalysis.resultCount', { count: filteredPrices.length }) }}</template>
            <div class="table-intro">
              <p class="section-description">{{ t('costAnalysis.pricesDescription') }}</p>
              <IconField class="search-field">
                <InputIcon><Search :size="14" aria-hidden="true" /></InputIcon>
                <InputText v-model="pricesSearchQuery" fluid :aria-label="t('common.search')" :placeholder="t('modelPresets.searchPlaceholder')" />
                <Button v-if="pricesSearchQuery" class="search-clear" icon-only variant="text" severity="secondary" :aria-label="t('common.clear')" @click="pricesSearchQuery = ''">
                  <template #icon><X :size="14" aria-hidden="true" /></template>
                </Button>
              </IconField>
            </div>

            <DataTable
              v-model:first="pricesFirst"
              :value="filteredPrices"
              :loading="pricesLoading"
              paginator
              :always-show-paginator="false"
              :rows="10"
              removable-sort
              size="small"
              table-style="min-width: 60rem"
              :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('costAnalysis.tabs.prices') } }"
            >
              <template #empty>{{ pricesSearchQuery ? t('costAnalysis.noSearchResults') : t('common.noData') }}</template>
              <Column field="model" :header="t('costAnalysis.prices.model')" sortable />
              <Column field="provider" :header="t('costAnalysis.prices.provider')" sortable />
              <Column field="source" :header="t('costAnalysis.prices.pricingSource')" style="width: 180px">
                <template #body="{ data }">
                  <Tag :severity="getPricingSeverity(data.source)" :value="t(`costAnalysis.prices.sources.${data.source || 'unknown'}`)" />
                  <div v-if="data.pricing_model && data.pricing_model !== data.model" class="pricing-source-detail">
                    {{ data.pricing_provider ? `${data.pricing_provider} / ` : '' }}{{ data.pricing_model }}
                  </div>
                </template>
              </Column>
              <Column field="input_cost_per_token" :header="t('costAnalysis.prices.inputCost')" sortable>
                <template #body="{ data }">{{ formatCost(data.input_cost_per_token) }}</template>
              </Column>
              <Column field="output_cost_per_token" :header="t('costAnalysis.prices.outputCost')" sortable>
                <template #body="{ data }">{{ formatCost(data.output_cost_per_token) }}</template>
              </Column>
              <Column field="max_tokens" sort-field="contextSortValue" :header="t('costAnalysis.prices.contextWindow')" sortable>
                <template #body="{ data }">{{ data.max_tokens?.toLocaleString() || '-' }}</template>
              </Column>
            </DataTable>
          </Panel>
        </TabPanel>
      </TabPanels>
    </Tabs>

    <Dialog
      v-model:visible="showModal"
      modal
      :draggable="false"
      :header="editingId ? t('costAnalysis.editMapping') : t('costAnalysis.addMapping')"
      :close-button-props="{ 'aria-label': t('common.close') }"
      class="mapping-dialog"
      style="width: min(600px, 92vw)"
    >
      <form :id="formId" class="mapping-form" @submit.prevent="handleSave">
        <div class="form-field">
          <label :for="`${formId}-pattern`">{{ t('costAnalysis.pattern') }}</label>
          <InputText
            :id="`${formId}-pattern`"
            v-model="formModel.pattern"
            fluid
            autofocus
            :placeholder="t('costAnalysis.patternPlaceholder')"
            aria-required="true"
            :aria-describedby="`${formId}-pattern-description`"
            :invalid="patternInvalid"
            @blur="patternTouched = true"
          />
          <small :id="`${formId}-pattern-description`" :class="{ 'field-error': patternInvalid }" aria-live="polite">
            {{ patternInvalid ? t('validation.required') : t('costAnalysis.patternHint') }}
          </small>
        </div>

        <div class="form-field" role="group" :aria-labelledby="`${formId}-target`" :aria-describedby="`${formId}-target-description`">
          <span :id="`${formId}-target`" class="field-label">{{ t('costAnalysis.targetModel') }}</span>
          <ModelPresetSelector @select="handleModelSelect" />
          <small :id="`${formId}-target-description`" :class="{ 'field-error': targetInvalid }" aria-live="polite">
            <template v-if="targetInvalid">{{ t('validation.required') }}</template>
            <template v-else-if="formModel.target_model">{{ t('costAnalysis.selected', { model: formModel.target_model }) }}</template>
          </small>
        </div>

        <div class="form-field">
          <label :for="`${formId}-priority`">{{ t('costAnalysis.priority') }}</label>
          <InputNumber
            v-model="formModel.priority"
            :input-id="`${formId}-priority`"
            show-buttons
            :use-grouping="false"
            :max-fraction-digits="20"
            :invalid="priorityInvalid"
            :pt="{ pcInputText: { root: { 'aria-required': 'true', 'aria-describedby': `${formId}-priority-description` } } }"
          />
          <small :id="`${formId}-priority-description`" :class="{ 'field-error': priorityInvalid }" aria-live="polite">
            {{ priorityInvalid ? t('validation.required') : t('costAnalysis.priorityHint') }}
          </small>
        </div>

        <div class="form-field form-switch">
          <label :for="`${formId}-enabled`">{{ t('costAnalysis.enabled') }}</label>
          <ToggleSwitch v-model="formModel.enabled" :input-id="`${formId}-enabled`" />
        </div>
      </form>
      <template #footer>
        <Button severity="secondary" variant="outlined" @click="showModal = false">{{ t('common.cancel') }}</Button>
        <Button type="submit" :form="formId" :disabled="saving">
          <span v-if="saving" class="ui-button-spinner" aria-hidden="true" />
          {{ t('common.save') }}
        </Button>
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Pencil, Plus, Search, Trash2, X } from 'lucide-vue-next'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Dialog from 'primevue/dialog'
import IconField from 'primevue/iconfield'
import InputGroup from 'primevue/inputgroup'
import InputIcon from 'primevue/inputicon'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Tab from 'primevue/tab'
import TabList from 'primevue/tablist'
import TabPanel from 'primevue/tabpanel'
import TabPanels from 'primevue/tabpanels'
import Tabs from 'primevue/tabs'
import Tag from 'primevue/tag'
import ToggleSwitch from 'primevue/toggleswitch'
import { useConfirm } from 'primevue/useconfirm'
import { costMappingApi, type CostMapping, type CostResolution, type ModelPrice, type PricingSource } from '@/api/cost-mapping'
import type { ModelPresetSearchResult } from '@/api/model-presets'
import ModelPresetSelector from '@/components/ModelPresetSelector.vue'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import { useNotify } from '@/composables/useNotify'

const { t } = useI18n()
const notify = useNotify()
const confirm = useConfirm()

const activeTab = ref('mappings')
const mappings = ref<CostMapping[]>([])
const loading = ref(false)
const searchQuery = ref('')
const mappingsFirst = ref(0)
const showModal = ref(false)
const saving = ref(false)
const editingId = ref<string | null>(null)
const formId = useId()
const patternTouched = ref(false)
const submitted = ref(false)

const prices = ref<(ModelPrice & { contextSortValue: number })[]>([])
const pricesLoading = ref(false)
const pricesSearchQuery = ref('')
const pricesFirst = ref(0)

const formModel = ref({
  pattern: '',
  target_model: '',
  priority: 0 as number | null,
  enabled: true
})

const patternInvalid = computed(() => (patternTouched.value || submitted.value) && !formModel.value.pattern)
const targetInvalid = computed(() => submitted.value && !formModel.value.target_model)
const priorityInvalid = computed(() => submitted.value && formModel.value.priority === null)

const testModelName = ref('')
const testing = ref(false)
const testResult = ref<CostResolution | null>(null)
const testResultError = ref(false)

const filteredMappings = computed(() => {
  if (!searchQuery.value) return mappings.value
  const query = searchQuery.value.toLowerCase()
  return mappings.value.filter(
    m => m.pattern.toLowerCase().includes(query) || m.target_model.toLowerCase().includes(query)
  )
})

const filteredPrices = computed(() => {
  if (!pricesSearchQuery.value) return prices.value
  const query = pricesSearchQuery.value.toLowerCase()
  return prices.value.filter(
    p => p.model.toLowerCase().includes(query) || p.provider?.toLowerCase().includes(query)
  )
})

const pricingSeverity = {
  direct: 'secondary',
  mapping: 'success',
  official: 'success',
  approx: 'warn',
  unknown: 'danger'
} as const satisfies Record<PricingSource, string>

function getPricingSeverity(source: PricingSource = 'unknown') {
  return pricingSeverity[source || 'unknown']
}

function formatCost(value?: number) {
  return value ? `$${(value * 1000000).toFixed(4)}` : '-'
}

async function fetchPrices() {
  if (prices.value.length || pricesLoading.value) return
  pricesLoading.value = true
  try {
    // Preserve the previous sort keys for unpriced rows.
    const data = await costMappingApi.getPrices()
    prices.value = (Array.isArray(data) ? data : []).map(price => ({
      ...price,
      provider: price.provider || '',
      input_cost_per_token: price.input_cost_per_token || 0,
      output_cost_per_token: price.output_cost_per_token || 0,
      contextSortValue: price.max_tokens || 0
    }))
  } catch {
    notify.error(t('messages.loadFailed'))
  } finally {
    pricesLoading.value = false
  }
}

watch(activeTab, tab => {
  if (tab === 'prices') fetchPrices()
})
watch(searchQuery, () => { mappingsFirst.value = 0 })
watch(pricesSearchQuery, () => { pricesFirst.value = 0 })

async function fetchMappings() {
  loading.value = true
  try {
    const data = await costMappingApi.getAll()
    mappings.value = Array.isArray(data) ? data : []
  } catch {
    notify.error(t('messages.loadFailed'))
  } finally {
    loading.value = false
  }
}

function openMappingDialog(row?: CostMapping) {
  editingId.value = row?.id ?? null
  formModel.value = {
    pattern: row?.pattern ?? '',
    target_model: row?.target_model ?? '',
    priority: row?.priority ?? 0,
    enabled: row ? !!row.enabled : true
  }
  patternTouched.value = false
  submitted.value = false
  showModal.value = true
}

function handleModelSelect(result: ModelPresetSearchResult) {
  formModel.value.target_model = result.modelName
}

async function handleSave() {
  if (saving.value) return
  submitted.value = true
  const { pattern, target_model, priority, enabled } = formModel.value
  if (!pattern || !target_model || priority === null) return
  const payload = { pattern, target_model, priority, enabled }

  saving.value = true
  try {
    if (editingId.value) {
      await costMappingApi.update(editingId.value, payload)
      notify.success(t('costAnalysis.updateSuccess'))
    } else {
      await costMappingApi.create(payload)
      notify.success(t('costAnalysis.createSuccess'))
    }
    showModal.value = false
    fetchMappings()
  } catch {
    notify.error(t('messages.operationFailed'))
  } finally {
    saving.value = false
  }
}

function confirmDelete(event: MouseEvent, row: CostMapping) {
  confirm.require({
    target: event.currentTarget as HTMLElement,
    header: t('common.delete'),
    message: t('costAnalysis.deleteConfirm'),
    acceptLabel: t('common.delete'),
    rejectLabel: t('common.cancel'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', variant: 'outlined' },
    defaultFocus: 'reject',
    accept: () => void handleDelete(row)
  })
}

async function handleDelete(row: CostMapping) {
  try {
    await costMappingApi.delete(row.id)
    notify.success(t('costAnalysis.deleteSuccess'))
    fetchMappings()
  } catch {
    notify.error(t('messages.operationFailed'))
  }
}

async function testMapping() {
  if (!testModelName.value || testing.value) return
  testing.value = true
  testResult.value = null
  testResultError.value = false
  try {
    testResult.value = await costMappingApi.resolve(testModelName.value)
  } catch {
    testResultError.value = true
  } finally {
    testing.value = false
  }
}

onMounted(fetchMappings)
</script>

<style scoped>
.cost-analysis-container {
  width: 100%;
  max-width: 1400px;
  margin: 0 auto;
  min-width: 0;
}

.cost-tab-panels {
  padding: 14px 0 0;
  background: transparent;
}

.cost-table-panel { overflow: clip; }

.cost-table-panel :deep(.p-datatable-table-container:focus-visible) { outline-offset: -2px; }

/* Without a paginator, the panel border already closes off the last row. */
.cost-table-panel :deep(.p-datatable:not(:has(> .p-datatable-paginator-bottom)) .p-datatable-tbody > tr:last-child > td) {
  border-bottom: 0;
}

.table-intro {
  display: grid;
  gap: 10px;
  padding: 0 14px 12px;
}

.section-description {
  margin: 0;
  color: var(--color-muted);
}

.search-field {
  width: 100%;
  max-width: 400px;
}

.search-field:has(.search-clear) :deep(input) { padding-inline-end: 36px; }

.search-clear {
  position: absolute;
  inset-block: 0;
  inset-inline-end: 0;
  margin-block: auto;
}

.row-actions {
  display: flex;
  gap: 4px;
}

.test-form, .test-result { margin-top: 12px; }
.cost-info { margin-top: 8px; }

.pricing-source-detail {
  margin-top: 2px;
  color: var(--color-muted);
  font-size: 11px;
  font-family: var(--font-mono);
}

:global(.mapping-dialog .p-dialog-close-button.p-button) {
  width: 1.5rem;
  height: 1.5rem;
}

.mapping-form {
  display: grid;
  gap: 14px;
  font-size: var(--font-size-ui);
}

.form-field {
  display: grid;
  gap: 5px;
  min-width: 0;
}

.form-field label, .field-label { font-weight: 500; }
.form-field small {
  color: var(--color-muted);
  font-size: var(--font-size-caption);
}
.form-field .field-error { color: var(--color-error); }
.form-field :deep(.p-inputnumber) { width: min(100%, 12rem); }
.form-field :deep(.p-inputnumber-input) { width: 100%; min-width: 0; }

.form-switch {
  display: flex;
  align-items: center;
  gap: 10px;
}
</style>
