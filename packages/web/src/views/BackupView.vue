<template>
  <div class="backup-page ui-body">
    <PageHeader eyebrow="SETTINGS" :title="t('backup.title')" />

    <Panel :title="t('backup.s3Title')">
      <Message severity="info" class="section-message">{{ t('backup.s3Hint') }}</Message>
      <div class="field-grid">
        <div class="field">
          <label for="backup-endpoint">{{ t('backup.endpoint') }} <span class="required-mark" aria-hidden="true">*</span></label>
          <InputText id="backup-endpoint" v-model="s3Config.endpoint" placeholder="http://localhost:9000" aria-describedby="backup-endpoint-hint" fluid />
          <small id="backup-endpoint-hint" class="field-hint">{{ t('backup.endpointHint') }}</small>
        </div>
        <div class="field">
          <label for="backup-bucket">{{ t('backup.bucket') }} <span class="required-mark" aria-hidden="true">*</span></label>
          <InputText id="backup-bucket" v-model="s3Config.bucketName" placeholder="llm-gateway-backups" fluid />
        </div>
        <div class="field">
          <label for="backup-region">{{ t('backup.region') }} <span class="required-mark" aria-hidden="true">*</span></label>
          <InputText id="backup-region" v-model="s3Config.region" placeholder="us-east-1" fluid />
        </div>
        <div class="field">
          <label for="backup-path-style">{{ t('backup.pathStyle') }}</label>
          <div class="toggle-field">
            <ToggleSwitch
              v-model="s3Config.forcePathStyle"
              input-id="backup-path-style"
              :pt="{ input: { 'aria-describedby': 'backup-path-style-hint' } }"
            />
            <span>{{ s3Config.forcePathStyle ? t('common.enabled') : t('common.disabled') }}</span>
          </div>
          <small id="backup-path-style-hint" class="field-hint">{{ t('backup.pathStyleHint') }}</small>
        </div>
        <div class="field">
          <label for="backup-access-key">{{ t('backup.accessKey', 'Access Key') }} <span class="required-mark" aria-hidden="true">*</span></label>
          <InputText id="backup-access-key" v-model="s3Config.accessKeyId" placeholder="your_access_key" fluid />
        </div>
        <div class="field">
          <label for="backup-secret-key">{{ t('backup.secretKey', 'Secret Key') }} <span class="required-mark" aria-hidden="true">*</span></label>
          <div class="secret-field">
            <InputText
              id="backup-secret-key"
              v-model="s3Config.secretAccessKey"
              :type="secretVisible ? 'text' : 'password'"
              :placeholder="t('backup.secretKeep')"
              fluid
            />
            <Button
              severity="secondary"
              variant="text"
              :aria-label="t('auth.showPassword', 'Show password')"
              :aria-pressed="secretVisible"
              aria-controls="backup-secret-key"
              @click="secretVisible = !secretVisible"
            >
              <EyeOff v-if="secretVisible" :size="16" aria-hidden="true" />
              <Eye v-else :size="16" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>

      <div class="actions section-actions">
        <Button :disabled="savingS3Config" @click="saveS3Config">
          <LoaderCircle v-if="savingS3Config" :size="14" class="spin" aria-hidden="true" />
          {{ t('backup.saveConfig') }}
        </Button>
        <Button severity="secondary" variant="outlined" :disabled="testingConnection" @click="testS3Connection">
          <LoaderCircle v-if="testingConnection" :size="14" class="spin" aria-hidden="true" />
          {{ t('providers.testConnection') }}
        </Button>
        <Button severity="secondary" variant="outlined" @click="loadS3Config">{{ t('backup.refreshConfig') }}</Button>
      </div>
    </Panel>

    <Panel :title="t('backup.scheduleTitle')">
      <div class="field-grid schedule-grid">
        <div class="field">
          <span>{{ t('backup.schedulerStatus') }}</span>
          <Tag :severity="backupConfig.schedulerRunning ? 'success' : 'secondary'">
            {{ backupConfig.schedulerRunning ? t('backup.running') : t('backup.stopped') }}
          </Tag>
        </div>
        <div class="field">
          <label for="backup-schedule">{{ t('backup.schedule') }}</label>
          <InputText id="backup-schedule" v-model="backupConfig.schedule" size="small" placeholder="0 2 * * *" fluid />
        </div>
        <div class="field">
          <label for="backup-retention">{{ t('backup.retentionDays') }}</label>
          <InputNumber
            v-model="backupConfig.retentionDays"
            input-id="backup-retention"
            :min="1"
            :max="365"
            :max-fraction-digits="20"
            :use-grouping="false"
            :locale="locale"
            show-buttons
            size="small"
            fluid
          />
        </div>
        <div class="field">
          <label for="backup-max-count">{{ t('backup.maxCount') }}</label>
          <InputNumber
            v-model="backupConfig.maxBackupCount"
            input-id="backup-max-count"
            :min="1"
            :max="100"
            :max-fraction-digits="20"
            :use-grouping="false"
            :locale="locale"
            show-buttons
            size="small"
            fluid
          />
        </div>
        <div class="field">
          <label for="backup-config-logs">{{ t('backup.includeLogs') }}</label>
          <ToggleSwitch v-model="backupConfig.includeLogs" input-id="backup-config-logs" />
        </div>
      </div>
      <div class="actions section-actions">
        <Button size="small" :disabled="updatingConfig" @click="updateBackupConfig">
          <LoaderCircle v-if="updatingConfig" :size="14" class="spin" aria-hidden="true" />
          {{ t('backup.updateConfig') }}
        </Button>
      </div>
    </Panel>

    <Panel :title="t('backup.listTitle')" flush class="history-panel">
      <template #actions>
        <Button size="small" @click="showCreateBackupModal = true">{{ t('backup.create') }}</Button>
        <Button size="small" severity="info" variant="outlined" :disabled="syncingBackups" @click="syncBackupsFromS3">
          <LoaderCircle v-if="syncingBackups" :size="14" class="spin" aria-hidden="true" />
          <CloudDownload v-else :size="14" aria-hidden="true" />
          {{ t('backup.syncS3') }}
        </Button>
        <Button size="small" severity="secondary" variant="outlined" @click="loadBackupList">
          <RefreshCw :size="14" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
      </template>

      <DataTable
        :value="backupList"
        :loading="loadingBackups"
        data-key="id"
        size="small"
        scrollable
        table-style="min-width: 50rem"
        lazy
        paginator
        :first="(backupPagination.page - 1) * backupPagination.pageSize"
        :rows="backupPagination.pageSize"
        :rows-per-page-options="pageSizes"
        :total-records="backupPagination.itemCount"
        :pt="historyTablePt(t('backup.listTitle'), backupPagination.pageSize)"
        paginator-template="PrevPageLink PageLinks NextPageLink RowsPerPageDropdown"
        @page="updatePage($event, backupPagination, loadBackupList)"
      >
        <template #empty>{{ t('common.noData') }}</template>
        <Column field="id" :header="t('backup.backupId')">
          <template #body="{ data }"><span class="record-id" :title="data.id">{{ data.id }}</span></template>
        </Column>
        <Column field="status" :header="t('common.status')">
          <template #body="{ data }">
            <Tag :severity="recordStatus(data.status).severity">{{ recordStatus(data.status).text }}</Tag>
          </template>
        </Column>
        <Column field="file_size" :header="t('backup.size')">
          <template #body="{ data }"><span class="tabular">{{ formatFileSize(data.file_size) }}</span></template>
        </Column>
        <Column field="record_count" :header="t('backup.records')" body-class="tabular" />
        <Column field="created_at" :header="t('common.time')">
          <template #body="{ data }"><span class="tabular">{{ formatTimestamp(data.created_at) }}</span></template>
        </Column>
        <Column :header="t('common.actions')">
          <template #body="{ data }">
            <div class="actions row-actions">
              <Button size="small" :disabled="data.status !== 'completed'" @click="openRestoreModal(data)">{{ t('backup.restore') }}</Button>
              <Button size="small" severity="danger" variant="outlined" @click="confirmDeleteBackup($event, data.id)">{{ t('common.delete') }}</Button>
            </div>
          </template>
        </Column>
      </DataTable>
    </Panel>

    <Panel :title="t('backup.restoresTitle')" flush class="history-panel">
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" @click="loadRestoreList">
          <RefreshCw :size="14" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
      </template>

      <DataTable
        :value="restoreList"
        :loading="loadingRestores"
        data-key="id"
        size="small"
        scrollable
        table-style="min-width: 42rem"
        lazy
        paginator
        :first="(restorePagination.page - 1) * restorePagination.pageSize"
        :rows="restorePagination.pageSize"
        :rows-per-page-options="pageSizes"
        :total-records="restorePagination.itemCount"
        :pt="historyTablePt(t('backup.restoresTitle'), restorePagination.pageSize)"
        paginator-template="PrevPageLink PageLinks NextPageLink RowsPerPageDropdown"
        @page="updatePage($event, restorePagination, loadRestoreList)"
      >
        <template #empty>{{ t('common.noData') }}</template>
        <Column field="id" :header="t('backup.restoreId')">
          <template #body="{ data }"><span class="record-id" :title="data.id">{{ data.id }}</span></template>
        </Column>
        <Column field="status" :header="t('common.status')">
          <template #body="{ data }">
            <Tag :severity="recordStatus(data.status, true).severity">{{ recordStatus(data.status, true).text }}</Tag>
          </template>
        </Column>
        <Column field="backup_record_id" :header="t('backup.backupSource')">
          <template #body="{ data }"><span class="record-id" :title="data.backup_record_id">{{ data.backup_record_id }}</span></template>
        </Column>
        <Column field="created_at" :header="t('common.time')">
          <template #body="{ data }"><span class="tabular">{{ formatTimestamp(data.created_at) }}</span></template>
        </Column>
        <Column :header="t('backup.duration')">
          <template #body="{ data }"><span class="tabular">{{ formatDuration(data) }}</span></template>
        </Column>
      </DataTable>
    </Panel>

    <Dialog
      v-model:visible="showCreateBackupModal"
      :header="t('backup.create')"
      :close-button-props="{ 'aria-label': t('common.close') }"
      :draggable="false"
      modal
      dismissable-mask
      :style="{ width: 'min(26rem, 92vw)' }"
      class="create-dialog"
    >
      <div class="toggle-field">
        <ToggleSwitch v-model="createBackupForm.includeLogs" input-id="backup-create-logs" />
        <label for="backup-create-logs">{{ t('backup.includeLogs') }}</label>
      </div>
      <Message severity="info" class="dialog-message">{{ t('backup.fullHint') }}</Message>
      <template #footer>
        <Button severity="secondary" variant="outlined" autofocus @click="showCreateBackupModal = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="creatingBackup" @click="confirmCreateBackup">
          <LoaderCircle v-if="creatingBackup" :size="14" class="spin" aria-hidden="true" />
          {{ t('backup.confirmCreate') }}
        </Button>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="showRestoreModal"
      :header="t('backup.restoreTitle')"
      :close-button-props="{ 'aria-label': t('common.close') }"
      :draggable="false"
      modal
      dismissable-mask
      :style="{ width: 'min(37.5rem, 92vw)' }"
      class="restore-dialog"
    >
      <DescriptionList single>
        <DescriptionItem :label="t('backup.backupFile')" :value="selectedBackup?.backup_key" />
        <DescriptionItem :label="t('backup.backupType')">
          <Tag severity="success">{{ t('backup.fullBackup') }}</Tag>
        </DescriptionItem>
        <DescriptionItem :label="t('common.time')" :value="formatTimestamp(selectedBackup?.created_at)" />
        <DescriptionItem :label="t('backup.fileSize')" :value="formatFileSize(selectedBackup?.file_size)" />
        <DescriptionItem :label="t('backup.recordCount')" :value="t('backup.recordCountValue', { count: selectedBackup?.record_count })" />
      </DescriptionList>

      <Divider />

      <fieldset class="option-set">
        <legend>{{ t('backup.restoreType') }}</legend>
        <div v-for="option in restoreOptions" :key="option.value" class="toggle-field">
          <RadioButton v-model="restoreForm.restoreType" :input-id="`restore-type-${option.value}`" name="restore-type" :value="option.value" />
          <label :for="`restore-type-${option.value}`">{{ option.label }}</label>
        </div>
      </fieldset>
      <fieldset v-if="restoreForm.restoreType === 'partial'" class="option-set">
        <legend>{{ t('backup.tables') }}</legend>
        <div v-for="table in restoreTables" :key="table.value" class="toggle-field">
          <Checkbox v-model="restoreForm.tablesToRestore" :input-id="`restore-table-${table.value}`" :value="table.value" />
          <label :for="`restore-table-${table.value}`">{{ table.label }}</label>
        </div>
      </fieldset>
      <div class="toggle-field backup-before-restore">
        <ToggleSwitch
          v-model="restoreForm.createBackupBeforeRestore"
          input-id="restore-backup-first"
          :pt="{ input: { 'aria-describedby': 'restore-backup-hint' } }"
        />
        <label for="restore-backup-first">{{ t('backup.backupBeforeRestore') }}</label>
        <small id="restore-backup-hint" class="field-hint">{{ t('backup.backupBeforeRestoreHint') }}</small>
      </div>

      <Message severity="warn" class="dialog-message">
        <strong>{{ t('backup.warning') }}</strong>
        {{ restoreForm.restoreType === 'full' ? t('backup.fullOverwrite') : t('backup.partialOverwrite') }}
      </Message>

      <template #footer>
        <Button severity="secondary" variant="outlined" autofocus @click="showRestoreModal = false">{{ t('common.cancel') }}</Button>
        <Button severity="danger" :disabled="restoringBackup" @click="confirmRestoreBackup">
          <LoaderCircle v-if="restoringBackup" :size="14" class="spin" aria-hidden="true" />
          {{ t('backup.confirmRestore') }}
        </Button>
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { CloudDownload, Eye, EyeOff, LoaderCircle, RefreshCw } from 'lucide-vue-next'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import Column from 'primevue/column'
import DataTable, { type DataTablePageEvent, type DataTablePassThroughOptions } from 'primevue/datatable'
import Dialog from 'primevue/dialog'
import Divider from 'primevue/divider'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import RadioButton from 'primevue/radiobutton'
import Tag from 'primevue/tag'
import ToggleSwitch from 'primevue/toggleswitch'
import { useConfirm } from 'primevue/useconfirm'
import PageHeader from '@/components/PageHeader.vue'
import DescriptionItem from '@/components/ui/DescriptionItem.vue'
import DescriptionList from '@/components/ui/DescriptionList.vue'
import Panel from '@/components/ui/Panel.vue'
import { useNotify } from '@/composables/useNotify'
import request from '@/utils/request'

const { t, locale } = useI18n()
const notify = useNotify()
const confirm = useConfirm()

const s3Config = ref({
  endpoint: 'http://localhost:9000',
  bucketName: 'llm-gateway-backups',
  region: 'us-east-1',
  accessKeyId: '',
  secretAccessKey: '',
  forcePathStyle: true
})

const backupConfig = ref({
  schedule: '0 2 * * *',
  retentionDays: 30 as number | null,
  maxBackupCount: 50 as number | null,
  includeLogs: false,
  schedulerRunning: false
})

const secretVisible = ref(false)
const testingConnection = ref(false)
const savingS3Config = ref(false)
const updatingConfig = ref(false)
const loadingBackups = ref(false)
const loadingRestores = ref(false)
const creatingBackup = ref(false)
const restoringBackup = ref(false)
const syncingBackups = ref(false)

const showCreateBackupModal = ref(false)
const showRestoreModal = ref(false)

const createBackupForm = ref({
  includeLogs: false
})

const restoreForm = ref({
  restoreType: 'full',
  createBackupBeforeRestore: true,
  tablesToRestore: [] as string[]
})

interface BackupRecord {
  id: string
  status: string
  backup_key: string
  file_size?: number
  record_count?: number
  created_at?: number
}

interface RestoreRecord {
  id: string
  status: string
  backup_record_id: string
  created_at?: number
  started_at?: number
  completed_at?: number
}

const backupList = ref<BackupRecord[]>([])
const restoreList = ref<RestoreRecord[]>([])
const selectedBackup = ref<BackupRecord | null>(null)

const pageSizes = [10, 20, 50]
const backupPagination = ref({ page: 1, pageSize: 10, itemCount: 0 })
const restorePagination = ref({ page: 1, pageSize: 10, itemCount: 0 })

function historyTablePt(title: string, pageSize: number): DataTablePassThroughOptions {
  return {
    tableContainer: { tabindex: 0, role: 'region', 'aria-label': title },
    pcPaginator: {
      pcRowPerPageDropdown: { label: { 'aria-label': t('apiRequests.rowsPerPage', { rows: pageSize }) } }
    }
  }
}

function updatePage(event: DataTablePageEvent, pagination: typeof backupPagination.value, load: () => Promise<void>) {
  pagination.page = event.rows === pagination.pageSize ? event.page + 1 : 1
  pagination.pageSize = event.rows
  void load()
}

const statusLabels = computed<Record<string, { severity: string; text: string }>>(() => ({
  pending: { severity: 'secondary', text: t('backup.pending') },
  running: { severity: 'info', text: t('backup.running') },
  completed: { severity: 'success', text: t('backup.completed') },
  failed: { severity: 'danger', text: t('common.failed') }
}))

function recordStatus(status: string, isRestore = false) {
  if (isRestore && status === 'rollback') return { severity: 'warn', text: t('backup.rolledBack') }
  return Object.hasOwn(statusLabels.value, status)
    ? statusLabels.value[status]
    : { severity: 'secondary', text: status }
}

const restoreOptions = computed(() => [
  { value: 'full', label: t('backup.fullRestore') },
  { value: 'partial', label: t('backup.partialRestore') }
])

const restoreTables = computed(() => [
  { value: 'providers', label: t('backup.tableProviders') },
  { value: 'models', label: t('backup.tableModels') },
  { value: 'virtual_keys', label: t('backup.tableVirtualKeys') },
  { value: 'routing_configs', label: t('backup.tableRouting') },
  { value: 'expert_routing_configs', label: t('backup.tableExpertRouting') },
  { value: 'system_config', label: t('backup.tableSystem') }
])

function formatDuration(row: RestoreRecord): string {
  if (!row.started_at || !row.completed_at) return '-'
  return t('backup.durationSeconds', { count: Math.round((row.completed_at - row.started_at) / 1000) })
}

function confirmDeleteBackup(event: MouseEvent, id: string) {
  confirm.require({
    target: event.currentTarget as HTMLElement,
    header: t('common.delete'),
    message: t('backup.deleteConfirm'),
    acceptLabel: t('common.delete'),
    rejectLabel: t('common.cancel'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', variant: 'outlined' },
    defaultFocus: 'reject',
    accept: () => void deleteBackup(id)
  })
}

async function loadS3Config() {
  try {
    const data = await request.get('/admin/backup/s3-config')

    s3Config.value = {
      endpoint: data.endpoint,
      bucketName: data.bucketName,
      region: data.region,
      accessKeyId: data.accessKeyId,
      secretAccessKey: data.secretAccessKey, // Already '******' from backend
      forcePathStyle: data.forcePathStyle
    }
  } catch (error: any) {
    notify.error(t('backup.s3LoadFailed', { message: error.message }))
  }
}

async function saveS3Config() {
  savingS3Config.value = true
  try {
    await request.put('/admin/backup/s3-config', s3Config.value)

    notify.success(t('backup.s3Saved'))
  } catch (error: any) {
    notify.error(t('backup.s3SaveFailed', { message: error.message }))
  } finally {
    savingS3Config.value = false
  }
}

async function testS3Connection() {
  testingConnection.value = true
  try {
    const data = await request.post('/admin/backup/test-s3', s3Config.value)

    if (data.connected) {
      notify.success(t('backup.s3TestOk'))
    } else {
      const errorMsg = data.error || t('messages.unknownError')
      notify.error(t('backup.s3TestFailed', { message: errorMsg }))
    }
  } catch (error: any) {
    notify.error(t('backup.s3TestFailed', { message: error.message }))
  } finally {
    testingConnection.value = false
  }
}

async function loadBackupConfig() {
  try {
    const data = await request.get('/admin/backup/config')

    backupConfig.value = {
      schedule: data.schedule,
      retentionDays: data.retention_days,
      maxBackupCount: data.max_backup_count,
      includeLogs: data.include_logs,
      schedulerRunning: data.scheduler_running
    }
  } catch (error: any) {
    notify.error(t('backup.configLoadFailed', { message: error.message }))
  }
}

async function updateBackupConfig() {
  updatingConfig.value = true
  try {
    await request.put('/admin/backup/config', {
      schedule: backupConfig.value.schedule,
      retention_days: backupConfig.value.retentionDays,
      max_backup_count: backupConfig.value.maxBackupCount,
      include_logs: backupConfig.value.includeLogs
    })

    notify.success(t('backup.configUpdated'))
    await loadBackupConfig()
  } catch (error: any) {
    notify.error(t('backup.configUpdateFailed', { message: error.message }))
  } finally {
    updatingConfig.value = false
  }
}

async function loadBackupList() {
  loadingBackups.value = true
  try {
    const data = await request.get('/admin/backup/list', {
      params: {
        page: backupPagination.value.page,
        limit: backupPagination.value.pageSize,
        status: 'all'
      }
    })

    backupList.value = data.backups
    backupPagination.value.itemCount = data.total
  } catch (error: any) {
    notify.error(t('backup.listLoadFailed', { message: error.message }))
  } finally {
    loadingBackups.value = false
  }
}

async function loadRestoreList() {
  loadingRestores.value = true
  try {
    const data = await request.get('/admin/restore/list', {
      params: {
        page: restorePagination.value.page,
        limit: restorePagination.value.pageSize,
        status: 'all'
      }
    })

    restoreList.value = data.restores
    restorePagination.value.itemCount = data.total
  } catch (error: any) {
    notify.error(t('backup.restoreListLoadFailed', { message: error.message }))
  } finally {
    loadingRestores.value = false
  }
}

async function confirmCreateBackup() {
  await createBackup()
}

async function createBackup() {
  creatingBackup.value = true
  try {
    await request.post('/admin/backup/create', {
      includes_logs: createBackupForm.value.includeLogs
    })

    notify.success(t('backup.createStarted'))
    showCreateBackupModal.value = false

    setTimeout(() => {
      loadBackupList()
    }, 2000)
  } catch (error: any) {
    notify.error(t('backup.createFailed', { message: error.message }))
  } finally {
    creatingBackup.value = false
  }
}

async function syncBackupsFromS3() {
  syncingBackups.value = true
  try {
    const data = await request.post('/admin/backup/sync', {})

    notify.success(data.message)
    await loadBackupList()
  } catch (error: any) {
    notify.error(t('backup.syncFailed', { message: error.message }))
  } finally {
    syncingBackups.value = false
  }
}

function openRestoreModal(backup: BackupRecord) {
  selectedBackup.value = backup
  restoreForm.value = {
    restoreType: 'full',
    createBackupBeforeRestore: true,
    tablesToRestore: []
  }
  showRestoreModal.value = true
}

async function confirmRestoreBackup() {
  if (!selectedBackup.value) return

  if (
    restoreForm.value.restoreType === 'partial' &&
    restoreForm.value.tablesToRestore.length === 0
  ) {
    notify.error(t('backup.selectTable'))
    return
  }

  await restoreBackup()
}

async function restoreBackup() {
  if (!selectedBackup.value) return

  restoringBackup.value = true
  try {
    const payload = {
      backup_id: selectedBackup.value.id,
      restore_type: restoreForm.value.restoreType,
      create_backup_before_restore: restoreForm.value.createBackupBeforeRestore,
      ...(restoreForm.value.restoreType === 'partial' ? { tables_to_restore: restoreForm.value.tablesToRestore } : {})
    }

    await request.post('/admin/restore', payload)

    notify.success(t('backup.restoreStarted'))
    showRestoreModal.value = false

    setTimeout(() => {
      loadRestoreList()
    }, 2000)
  } catch (error: any) {
    notify.error(t('backup.restoreFailed', { message: error.message }))
  } finally {
    restoringBackup.value = false
  }
}

async function deleteBackup(id: string) {
  try {
    await request.delete(`/admin/backup/${id}`)

    notify.success(t('backup.deleted'))
    await loadBackupList()
  } catch (error: any) {
    notify.error(t('backup.deleteFailed', { message: error.message }))
  }
}

function formatTimestamp(timestamp?: number): string {
  if (!timestamp) return '-'
  return new Date(timestamp).toLocaleString(locale.value)
}

function formatFileSize(bytes?: number): string {
  if (!bytes) return '-'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

onMounted(() => {
  loadS3Config()
  loadBackupConfig()
  loadBackupList()
  loadRestoreList()
})
</script>

<style scoped>
.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 24px;
}

.schedule-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.field {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.field label,
.option-set legend {
  font-weight: 600;
}

.required-mark { color: var(--color-error); }
.field-hint { color: var(--color-muted); font-size: var(--font-size-caption); }

.secret-field {
  display: flex;
  gap: 4px;
  width: 100%;
}

.secret-field :deep(input) { min-width: 0; }

.actions,
.toggle-field {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.toggle-field,
.option-set legend { font-size: var(--font-size-ui); }

.row-actions { flex-wrap: nowrap; }
.section-message { margin-bottom: 16px; }
.section-actions,
.dialog-message { margin-top: 16px; }

.history-panel :deep(.p-datatable-table-container) {
  border-top: 1px solid var(--color-line);
}

.history-panel :deep(.tabular) {
  font-family: var(--font-mono);
  white-space: nowrap;
}

.record-id {
  display: block;
  max-width: 14rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
}

.option-set {
  display: grid;
  gap: 8px;
  min-width: 0;
  margin: 0 0 16px;
  padding: 0;
  border: 0;
}

.option-set legend { margin-bottom: 8px; }

.spin { animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

@media (max-width: 700px) {
  .field-grid { grid-template-columns: minmax(0, 1fr); }
  .history-panel :deep(.panel__head) {
    align-items: flex-start;
    flex-direction: column;
    padding-block: 10px;
  }
  .history-panel :deep(.panel__actions) { justify-content: flex-start; }
}
</style>
