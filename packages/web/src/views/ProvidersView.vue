<template>
  <div class="providers-view">
    <PageHeader
      eyebrow="MODEL MANAGEMENT"
      :title="t('providers.title')"
      :subtitle="t('providers.subtitle')"
    >
      <template #actions>
        <Button variant="outlined" severity="secondary" :disabled="isTestingAll" @click="testAllProviders">
          <LoaderCircle v-if="isTestingAll" class="spin" :size="15" aria-hidden="true" />
          <Zap v-else :size="15" aria-hidden="true" />
          {{ t('providers.speedTest') }}
        </Button>
        <Button variant="outlined" severity="secondary" aria-haspopup="menu" :aria-controls="exportMenuId" @click="exportMenu?.toggle($event)">
          <Download :size="15" aria-hidden="true" />
          {{ t('providers.export') }}
        </Button>
        <Menu :id="exportMenuId" ref="exportMenu" :model="exportOptions" popup />
        <FileUpload
          ref="importUpload"
          accept=".json"
          custom-upload
          unstyled
          :pt="{ input: { hidden: true }, content: { hidden: true } }"
          @select="handleImportFile"
        >
          <template #header="{ chooseCallback }">
            <Button variant="outlined" severity="secondary" :disabled="importBusy" @click="chooseCallback()">
              <Upload :size="15" aria-hidden="true" />
              {{ t('providers.import') }}
            </Button>
          </template>
        </FileUpload>
        <Button @click="openCreateDialog">{{ t('providers.addProvider') }}</Button>
      </template>
    </PageHeader>

    <Panel :title="`${t('providers.list')} (${enabledProviderCount}/${providerStore.providers.length})`" flush class="providers-panel">
      <template #actions>
        <div class="provider-search">
          <Search :size="15" aria-hidden="true" />
          <InputText
            v-model="searchQuery"
            size="small"
            :placeholder="t('providers.searchPlaceholder')"
            :aria-label="t('providers.searchPlaceholder')"
          />
          <Button v-if="searchQuery" variant="text" size="small" :aria-label="t('common.clear')" @click="clearSearch">
            <X :size="14" aria-hidden="true" />
          </Button>
        </div>
      </template>

      <DataTable
        v-model:first="first"
        :rows="pageSize"
        :value="filteredProviders"
        :loading="providerStore.loading"
        :rows-per-page-options="[10, 20, 50]"
        :pt="tablePt"
        paginator
        paginator-template="PrevPageLink PageLinks NextPageLink RowsPerPageDropdown CurrentPageReport"
        :current-page-report-template="t('common.totalCount', { count: '{totalRecords}' })"
        data-key="id"
        size="small"
        row-hover
        scrollable
        scroll-height="max(320px, calc(100dvh - 245px))"
        table-style="min-width: 940px; table-layout: fixed"
        @update:rows="setPageSize"
      >
        <template #empty>{{ t('common.noData') }}</template>
        <Column field="id" :header="t('providers.form.providerId')" style="width: 115px">
          <template #body="{ data }"><code class="cell-text" :title="data.id">{{ data.id }}</code></template>
        </Column>
        <Column field="name" :header="t('common.name')" style="width: 150px">
          <template #body="{ data }"><span class="cell-text" :title="data.name">{{ data.name }}</span></template>
        </Column>
        <Column field="description" :header="t('common.description')">
          <template #body="{ data }"><span class="cell-text" :title="data.description">{{ data.description }}</span></template>
        </Column>
        <Column field="baseUrl" :header="t('providers.apiBase')" style="width: 225px">
          <template #body="{ data }"><code class="cell-text" :title="data.baseUrl">{{ data.baseUrl }}</code></template>
        </Column>
        <Column :header="t('providers.latency')" style="width: 105px">
          <template #body="{ data }">
            <span v-if="testingStates[data.id]" class="muted">{{ t('providers.speedTesting') }}</span>
            <Tag v-else-if="latencies[data.id] != null" :severity="latencySeverity(latencies[data.id]!)">
              <span class="latency-number">{{ latencies[data.id] }}ms</span>
            </Tag>
            <span v-else class="muted">–</span>
          </template>
        </Column>
        <Column field="enabled" :header="t('common.status')" style="width: 95px">
          <template #body="{ data }">
            <Tag :severity="data.enabled ? 'success' : 'secondary'">
              {{ data.enabled ? t('common.enabled') : t('common.disabled') }}
            </Tag>
          </template>
        </Column>
        <Column :header="t('common.actions')" style="width: 165px">
          <template #body="{ data }">
            <div class="row-actions">
              <Button variant="text" size="small" :aria-label="modelActionLabel(data.id)" :title="modelActionLabel(data.id)" @click="handleManageModels(data)">
                <List :size="16" aria-hidden="true" />
                <span class="model-count" aria-hidden="true">{{ modelCounts.get(data.id) ?? 0 }}</span>
              </Button>
              <Button variant="text" size="small" :disabled="!!testingStates[data.id]" :aria-label="t('providers.speedTest')" :title="t('providers.speedTest')" @click="handleTest(data.id)">
                <LoaderCircle v-if="testingStates[data.id]" class="spin" :size="16" aria-hidden="true" />
                <Zap v-else :size="16" aria-hidden="true" />
              </Button>
              <Button variant="text" size="small" :aria-label="t('common.edit')" :title="t('common.edit')" @click="openEditDialog(data)">
                <Pencil :size="16" aria-hidden="true" />
              </Button>
              <Button variant="text" severity="danger" size="small" :aria-label="t('common.delete')" :title="t('common.delete')" @click="confirmDelete(data.id, $event)">
                <Trash2 :size="16" aria-hidden="true" />
              </Button>
            </div>
          </template>
        </Column>
      </DataTable>
    </Panel>

    <ProviderDialog v-model:show="showModal" :provider="editingProvider" @saved="handleDialogSaved" />
    <Dialog
      :visible="!!importError"
      :header="importError?.title"
      modal
      :draggable="false"
      :closable="false"
      :style="{ width: 'min(520px, 94vw)' }"
      class="import-result-dialog"
      @update:visible="importError = null"
    >
      <p class="import-errors">{{ importError?.detail }}</p>
      <template #footer>
        <Button variant="outlined" severity="secondary" autofocus @click="importError = null">{{ t('common.close') }}</Button>
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import type { DataTablePassThroughOptions } from 'primevue/datatable'
import Dialog from 'primevue/dialog'
import FileUpload from 'primevue/fileupload'
import type { FileUploadSelectEvent } from 'primevue/fileupload'
import InputText from 'primevue/inputtext'
import Menu from 'primevue/menu'
import Tag from 'primevue/tag'
import { useConfirm } from 'primevue/useconfirm'
import { Download, List, LoaderCircle, Pencil, Search, Trash2, Upload, X, Zap } from 'lucide-vue-next'
import { useProviderStore } from '@/stores/provider'
import { useModelStore } from '@/stores/model'
import { providerApi } from '@/api/provider'
import type { Provider } from '@/types'
import ProviderDialog from '@/components/ProviderDialog.vue'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import { useNotify } from '@/composables/useNotify'
import { downloadProvidersConfig, parseImportFile } from '@/utils/provider-export'

const message = useNotify()
const { t } = useI18n()
const confirm = useConfirm()
const router = useRouter()
const route = useRoute()
const providerStore = useProviderStore()
const modelStore = useModelStore()

const showModal = ref(false)
const editingProvider = ref<Provider | null>(null)
const searchQuery = ref('')
const exportMenuId = useId()
const exportMenu = ref<InstanceType<typeof Menu> | null>(null)
const importUpload = ref<InstanceType<typeof FileUpload> | null>(null)
const importBusy = ref(false)
const importError = ref<{ title: string; detail: string } | null>(null)
const first = ref(0)
const pageSize = ref(20)

const tablePt = computed<DataTablePassThroughOptions>(() => ({
  tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('providers.list') },
  pcPaginator: {
    prev: { 'aria-label': t('common.previous') },
    next: { 'aria-label': t('common.next') },
    pcRowPerPageDropdown: { label: { 'aria-label': t('models.itemsPerPage') } }
  }
}))

const enabledProviderCount = computed(() => providerStore.providers.filter(provider => provider.enabled).length)
const filteredProviders = computed(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  if (!keyword) return providerStore.providers
  return providerStore.providers.filter(provider =>
    [provider.id, provider.name, provider.baseUrl, provider.description].some(
      field => field && field.toLowerCase().includes(keyword)
    )
  )
})

// Keep the current page in range after filtering, deletes or imports.
watch(() => filteredProviders.value.length, count => {
  const lastFirst = Math.max(0, Math.ceil(count / pageSize.value) - 1) * pageSize.value
  first.value = Math.min(first.value, lastFirst)
})

function setPageSize(rows: number) {
  if (rows === pageSize.value) return
  pageSize.value = rows
  first.value = 0
}

function clearSearch(event: MouseEvent) {
  const button = event.currentTarget as HTMLElement
  button.parentElement?.querySelector('input')?.focus()
  searchQuery.value = ''
}

const exportOptions = computed(() => [
  { label: t('providers.exportAll'), command: () => handleExportSelect('all') },
  { label: t('providers.exportEnabled'), command: () => handleExportSelect('enabled') }
])

const latencies = ref<Record<string, number | null>>({})
const testingStates = ref<Record<string, boolean>>({})
const isTestingAll = ref(false)
const inFlightTests = new Map<string, Promise<void>>()

function latencySeverity(ms: number) {
  return ms > 1500 ? 'danger' : ms > 500 ? 'warn' : 'success'
}

const modelCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const model of modelStore.models) {
    counts.set(model.providerId, (counts.get(model.providerId) ?? 0) + 1)
  }
  return counts
})

function modelActionLabel(id: string) {
  return `${t('menu.models')} (${modelCounts.value.get(id) ?? 0})`
}

function handleManageModels(provider: Provider) {
  router.push({ path: '/models', query: { provider: provider.id } })
}

function openCreateDialog() {
  editingProvider.value = null
  showModal.value = true
}

watch(() => route.query.addProvider, (addProvider) => {
  if (addProvider !== '1') return
  openCreateDialog()
  void router.replace({ query: { ...route.query, addProvider: undefined }, hash: route.hash })
}, { immediate: true })

function openEditDialog(provider: Provider) {
  editingProvider.value = provider
  showModal.value = true
}

async function handleDialogSaved() {
  await providerStore.fetchProviders()
}

async function handleTest(id: string, showToast = true) {
  const inFlight = inFlightTests.get(id)
  if (inFlight) {
    return inFlight
  }

  testingStates.value[id] = true
  const task = (async () => {
    try {
      const result = await providerApi.test(id)
      const latency = typeof result.latencyMs === 'number' ? Math.round(result.latencyMs) : null

      if (result.success) {
        latencies.value[id] = latency
        if (showToast) {
          const latencyText = latency !== null ? ` (${t('providers.latencyValue', { ms: latency })})` : ''
          message.success(`${result.message}${latencyText}`)
        }
      } else {
        latencies.value[id] = null
        if (showToast) {
          message.error(result.message)
        }
      }
    } catch (error: any) {
      latencies.value[id] = null
      if (showToast) {
        message.error(error.message)
      }
    } finally {
      testingStates.value[id] = false
      inFlightTests.delete(id)
    }
  })()

  inFlightTests.set(id, task)
  return task
}

async function testAllProviders() {
  const providers = providerStore.providers.filter(p => p.enabled)
  if (providers.length === 0) {
    message.warning(t('providers.noEnabled'))
    return
  }

  isTestingAll.value = true
  message.info(t('providers.testingAll'), t('common.info'))

  try {
    await Promise.all(providers.map(p => handleTest(p.id, false)))
    message.success(t('providers.testDone'))
  } finally {
    isTestingAll.value = false
  }
}

function confirmDelete(id: string, event: MouseEvent) {
  confirm.require({
    target: event.currentTarget as HTMLElement,
    header: t('common.delete'),
    message: t('providers.deleteConfirm'),
    acceptLabel: t('common.delete'),
    rejectLabel: t('common.cancel'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', variant: 'outlined' },
    defaultFocus: 'reject',
    accept: () => { void handleDelete(id) }
  })
}

async function handleDelete(id: string) {
  try {
    await providerApi.delete(id)
    message.success(t('providers.deleted'))
    await providerStore.fetchProviders()
  } catch (error: any) {
    message.error(error.message)
  }
}


function handleExportSelect(key: string) {
  const providers =
    key === 'enabled' ? providerStore.providers.filter(p => p.enabled) : providerStore.providers

  if (providers.length === 0) {
    message.warning(t('providers.nothingToExport'))
    return
  }

  downloadProvidersConfig(providers)
  message.success(t('providers.exported', { count: providers.length }))
}

async function handleImportFile({ files }: FileUploadSelectEvent) {
  const file = Array.isArray(files) ? files[0] : files
  importUpload.value?.clear()
  if (importBusy.value) return
  if (!file || file.size === 0) {
    message.error(t(file ? 'providers.emptyFile' : 'providers.importInvalidFormat'))
    return
  }

  importBusy.value = true
  let awaitingConfirmation = false
  try {
    const { data: importData, validation } = await parseImportFile(file)

    if (!validation.isValid) {
      message.error(t('providers.importFailed', { message: validation.errors.join(', ') }))
      return
    }

    if (validation.warnings.length > 0) {
      message.warning(t('providers.importWarning', { message: validation.warnings.join(', ') }))
    }

    if (!importData) {
      message.error(t('providers.importEmpty'))
      return
    }

    const cancelImport = () => { importBusy.value = false }
    confirm.require({
      header: t('providers.importConfirmTitle'),
      message: t('providers.importConfirmContent', { count: importData.providers.length }),
      acceptLabel: t('providers.importConfirm'),
      rejectLabel: t('common.cancel'),
      rejectProps: { severity: 'secondary', variant: 'outlined' },
      defaultFocus: 'reject',
      accept: () => { void executeImport(importData.providers).finally(cancelImport) },
      reject: cancelImport,
      onHide: cancelImport
    })
    awaitingConfirmation = true
  } catch (error: any) {
    message.error(t('providers.importFailed', { message: error.message }))
  } finally {
    if (!awaitingConfirmation) importBusy.value = false
  }
}

async function executeImport(
  providers: Array<{
    id: string
    name: string
    description?: string
    baseUrl: string
    enabled?: boolean
  }>
) {
  try {
    const providersWithDummyKey = providers.map(p => ({
      ...p,
      apiKey: 'PLEASE_SET_YOUR_API_KEY',
      enabled: false
    }))

    const result = await providerApi.batchImport(providersWithDummyKey, true)

    if (result.success) message.success(result.message)
    else message.error(result.message)

    if (result.results.errors.length > 0) {
      importError.value = {
        title: result.success ? t('providers.importPartialTitle') : t('providers.importErrorTitle'),
        detail: result.results.errors.map(e => `${e.id}: ${e.error}`).join('\n')
      }
    }

    await providerStore.fetchProviders()
  } catch (error: any) {
    message.error(t('providers.importFailed', { message: error.message }))
  }
}

onMounted(() => {
  providerStore.fetchProviders()
  modelStore.fetchModels()
})
</script>

<style scoped>
.providers-view {
  max-width: 1400px;
  margin-inline: auto;
}

.providers-panel :deep(.panel__head) {
  flex-wrap: wrap;
  padding-block: 8px;
}

.provider-search,
.row-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.provider-search {
  width: min(270px, 100%);
  color: var(--color-muted);
}

.provider-search input {
  width: 100%;
  min-width: 0;
}

.provider-search svg {
  flex-shrink: 0;
}

.cell-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.latency-number,
.model-count {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.row-actions :deep(.p-button) {
  position: relative;
  padding-inline: 6px;
}

.model-count {
  position: absolute;
  top: -4px;
  right: -4px;
  padding-inline: 3px;
  border-radius: 999px;
  background: var(--color-brand-200);
  color: var(--color-ink);
  font-size: 10px;
  line-height: 14px;
}

.muted {
  color: var(--color-muted);
}

.import-errors {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@media (prefers-reduced-motion: no-preference) {
  .spin { animation: spin 0.9s linear infinite; }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
