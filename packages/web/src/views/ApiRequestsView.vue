<template>
  <div class="api-requests-view">
    <PageHeader eyebrow="TOOLS" :title="t('apiRequests.title')" :subtitle="t('apiRequests.subtitle')">
      <template #actions>
        <Button size="small" severity="secondary" outlined :disabled="loading" @click="refreshRequests">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          <span>{{ t('common.refresh') }}</span>
        </Button>
        <Button size="small" severity="warn" outlined @click="showCleanDialog = true">
          <Eraser :size="14" aria-hidden="true" />
          <span>{{ t('apiRequests.cleanOldLogs') }}</span>
        </Button>
      </template>
    </PageHeader>

    <Panel flush>
      <template #title>
        <span>{{ t('apiRequests.records') }}</span>
        <span class="tally">{{ t('apiRequests.totalCount', { count: total }) }}</span>
      </template>
      <template #actions>
        <SelectButton
          v-model="density"
          :options="densityOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          size="small"
          :aria-label="t('apiRequests.records')"
        />
      </template>

      <div class="toolbar">
        <label class="toolbar__field">
          <span>{{ t('apiRequests.timeWindow') }}</span>
          <Select
            v-model="windowKey"
            :options="windowOptions"
            option-label="label"
            option-value="value"
            size="small"
            class="toolbar__select"
            @update:model-value="applyWindow"
          />
        </label>
        <DatePicker
          v-if="windowKey === 'custom'"
          v-model="customRange"
          selection-mode="range"
          show-time
          show-clear
          :manual-input="false"
          size="small"
          date-format="yy-mm-dd"
          hour-format="24"
          class="toolbar__range"
          @update:model-value="handleTimeRangeChange"
        />
        <label class="toolbar__field">
          <span>{{ t('apiRequests.status') }}</span>
          <Select
            v-model="filterStatus"
            :options="statusOptions"
            option-label="label"
            option-value="value"
            show-clear
            size="small"
            class="toolbar__select"
            @update:model-value="resetPageAndLoad"
          />
        </label>
        <label class="toolbar__field">
          <span>{{ t('apiRequests.colProvider') }}</span>
          <Select
            v-model="filterProviderId"
            :options="providerOptions"
            option-label="label"
            option-value="value"
            show-clear
            filter
            size="small"
            class="toolbar__select"
            @update:model-value="resetPageAndLoad"
          />
        </label>
        <label class="toolbar__field">
          <span>{{ t('apiRequests.colVirtualKey') }}</span>
          <Select
            v-model="filterVirtualKeyId"
            :options="virtualKeyOptions"
            option-label="label"
            option-value="value"
            show-clear
            filter
            size="small"
            class="toolbar__select toolbar__select--wide"
            @update:model-value="resetPageAndLoad"
          />
        </label>
        <label class="toolbar__field">
          <span>{{ t('apiRequests.model') }}</span>
          <Select
            v-model="filterModel"
            :options="modelOptions"
            option-label="label"
            option-value="value"
            show-clear
            filter
            editable
            size="small"
            class="toolbar__select"
            @update:model-value="resetPageAndLoad"
          />
        </label>
        <label class="toolbar__field">
          <span>{{ t('apiRequests.filterIp') }}</span>
          <InputText
            v-model="filterIp"
            size="small"
            class="toolbar__input"
            @keyup.enter="resetPageAndLoad"
          />
        </label>
        <label class="toolbar__field">
          <span>{{ t('apiRequests.filterSessionId') }}</span>
          <InputText
            v-model="filterSessionId"
            size="small"
            class="toolbar__input"
            @keyup.enter="resetPageAndLoad"
          />
        </label>
        <Button
          v-if="hasActiveFilters"
          text
          size="small"
          severity="secondary"
          class="toolbar__clear"
          @click="clearFilters"
        >
          <FilterX :size="14" aria-hidden="true" />
          <span>{{ t('apiRequests.clearFilters') }}</span>
        </Button>
      </div>

      <RequestTable
        admin
        :requests="requests"
        :loading="loading"
        :page="page"
        :page-size="pageSize"
        :total="total"
        :density="density"
        @page-change="onPage"
        @open="openRequestById"
      />
    </Panel>

    <RequestDetailDrawer v-model:visible="showDetail" :request="selectedRequest" :busy="detailLoading" admin>
      <template #session>
        <Panel :title="t('apiRequests.sessionNav')" class="detail__session">
          <template #title>
            <span>{{ t('apiRequests.sessionNav') }}</span>
            <Tag
              v-if="session"
              :value="t(session.strategy === 'explicit' ? 'apiRequests.sessionExplicit' : 'apiRequests.sessionInferred')"
              :severity="session.strategy === 'explicit' ? 'success' : 'warn'"
            />
          </template>
          <div class="session">
            <div class="session__nav">
              <Button size="small" severity="secondary" variant="outlined" :disabled="detailLoading || !session || !session.requests.length" @click="gotoSessionRequest(0)">
                <ChevronsLeft :size="14" aria-hidden="true" />
                <span>{{ t('apiRequests.sessionFirst') }}</span>
              </Button>
              <Button size="small" severity="secondary" variant="outlined" :disabled="detailLoading || !session || sessionIndex <= 0" @click="gotoSessionRequest(sessionIndex - 1)">
                <ChevronLeft :size="14" aria-hidden="true" />
                <span>{{ t('apiRequests.sessionPrev') }}</span>
              </Button>
              <Button size="small" severity="secondary" variant="outlined" :disabled="detailLoading || !hasLaterSessionRequest" @click="gotoSessionRequest(sessionIndex + 1)">
                <span>{{ t('apiRequests.sessionNext') }}</span>
                <ChevronRight :size="14" aria-hidden="true" />
              </Button>
              <Button size="small" severity="secondary" variant="outlined" :disabled="detailLoading || !hasLaterSessionRequest" @click="gotoSessionRequest(lastSessionIndex)">
                <span>{{ t('apiRequests.sessionLatest') }}</span>
                <ChevronsRight :size="14" aria-hidden="true" />
              </Button>
              <span class="session__position num">
                {{ session && sessionIndex >= 0 ? t('apiRequests.sessionPosition', { index: sessionIndex + 1, total: session.requests.length }) : '' }}
              </span>
            </div>
            <div class="session__row">
              <span v-if="session?.sessionId" class="code">{{ session.sessionId }}</span>
              <Button size="small" variant="text" severity="secondary" :disabled="detailLoading || !session" @click="filterOnlySession">
                <FilterX :size="14" aria-hidden="true" />
                <span>{{ t('apiRequests.sessionOnly') }}</span>
              </Button>
            </div>
            <p v-if="session?.truncated" class="session__hint">
              {{ t('apiRequests.sessionTruncatedHint', { count: session.requests.length }) }}
            </p>
            <p v-else-if="session && session.strategy === 'heuristic'" class="session__hint">
              {{ t('apiRequests.sessionHeuristicHint') }}
            </p>
          </div>
        </Panel>
      </template>
    </RequestDetailDrawer>

    <Dialog
      v-model:visible="showCleanDialog"
      modal
      :header="t('apiRequests.cleanOldLogs')"
      :style="{ width: '440px', maxWidth: '92vw' }"
      :draggable="false"
    >
      <p class="detail__desc">{{ t('apiRequests.cleanDialogDesc') }}</p>
      <label class="field">
        <span>{{ t('apiRequests.daysToKeep') }}</span>
        <InputNumber
          v-model="cleanDays"
          :min="1"
          :max="365"
          :suffix="t('apiRequests.days')"
          show-buttons
          button-layout="horizontal"
          fluid
        />
      </label>
      <template #footer>
        <Button severity="secondary" outlined @click="showCleanDialog = false">
          {{ t('common.cancel') }}
        </Button>
        <Button severity="warn" :disabled="cleanLoading" @click="handleCleanLogs">
          <LoaderCircle v-if="cleanLoading" :size="14" class="spin" aria-hidden="true" />
          <span>{{ t('apiRequests.confirmClean') }}</span>
        </Button>
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import Dialog from 'primevue/dialog'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import Tag from 'primevue/tag'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Eraser, FilterX, LoaderCircle, RefreshCw } from 'lucide-vue-next'
import { apiRequestApi, type ApiRequest, type ApiRequestSession } from '@/api/api-request'
import { virtualKeyApi } from '@/api/virtual-key'
import { providerApi } from '@/api/provider'
import { modelApi } from '@/api/model'
import { useNotify } from '@/composables/useNotify'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import RequestTable from '@/components/api-requests/RequestTable.vue'
import RequestDetailDrawer from '@/components/api-requests/RequestDetailDrawer.vue'

const { t } = useI18n()
const notify = useNotify()
const route = useRoute()
const router = useRouter()

// ---- 列表状态 ----
const loading = ref(false)
const requests = ref<ApiRequest[]>([])
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
let listRequestId = 0

type WindowKey = '15m' | '1h' | '4h' | '24h' | 'custom'
const WINDOW_MINUTES: Record<Exclude<WindowKey, 'custom'>, number> = { '15m': 15, '1h': 60, '4h': 240, '24h': 1440 }

const windowKey = ref<WindowKey>('24h')
const timeRange = ref<[number, number] | null>(null)
const customRange = ref<Date[] | null>(null)
const filterStatus = ref<string | undefined>(undefined)
const filterVirtualKeyId = ref<string | undefined>(undefined)
const filterProviderId = ref<string | undefined>(undefined)
const filterModel = ref<string | undefined>(undefined)
const filterIp = ref('')
const filterSessionId = ref('')
const virtualKeyOptions = ref<Array<{ label: string; value: string }>>([])
const providerOptions = ref<Array<{ label: string; value: string }>>([])
const modelOptions = ref<Array<{ label: string; value: string }>>([])

const density = ref<'standard' | 'compact'>('standard')
const densityOptions = computed(() => [
  { label: t('apiRequests.densityStandard'), value: 'standard' },
  { label: t('apiRequests.densityCompact'), value: 'compact' }
])
const windowOptions = computed(() => [
  { label: t('apiRequests.window15m'), value: '15m' },
  { label: t('apiRequests.window1h'), value: '1h' },
  { label: t('apiRequests.window4h'), value: '4h' },
  { label: t('apiRequests.window24h'), value: '24h' },
  { label: t('apiRequests.windowCustom'), value: 'custom' }
])
const statusOptions = computed(() => [
  { label: t('common.success'), value: 'success' },
  { label: t('common.failed'), value: 'error' }
])

const hasActiveFilters = computed(
  () =>
    !!filterStatus.value ||
    !!filterVirtualKeyId.value ||
    !!filterProviderId.value ||
    !!filterModel.value ||
    !!filterIp.value.trim() ||
    !!filterSessionId.value.trim()
)

// ---- 时间窗口 ----
function rangeForMinutes(minutes: number): [number, number] {
  const now = Date.now()
  return [now - minutes * 60_000, now]
}

function applyWindow(key: WindowKey | null) {
  if (!key) return
  if (key === 'custom') {
    // 自定义控件回显当前真正提交给接口的窗口。
    customRange.value = timeRange.value?.map(value => new Date(value)) ?? null
    return
  }
  timeRange.value = rangeForMinutes(WINDOW_MINUTES[key])
  resetPageAndLoad()
}

function handleTimeRangeChange(value: unknown) {
  if (value == null) {
    timeRange.value = null
  } else if (Array.isArray(value) && value[0] instanceof Date && value[1] instanceof Date) {
    timeRange.value = [value[0].getTime(), value[1].getTime()]
  } else {
    return
  }
  resetPageAndLoad()
}

// 下钻入口：运营监控用 query 带 startTime/endTime/virtualKeyId/providerId/model/status/ip 过来，
// 控件必须回显这些值，而不只是透传给接口。
const applyRouteQuery = () => {
  const q = route.query
  const start = Number(q.startTime)
  const end = Number(q.endTime)
  if (Number.isFinite(start) && start > 0 && Number.isFinite(end) && end > start) {
    timeRange.value = [start, end]
    customRange.value = [new Date(start), new Date(end)]
    windowKey.value = 'custom'
  }
  if (typeof q.virtualKeyId === 'string' && q.virtualKeyId) filterVirtualKeyId.value = q.virtualKeyId
  if (typeof q.providerId === 'string' && q.providerId) filterProviderId.value = q.providerId
  if (typeof q.model === 'string' && q.model) filterModel.value = q.model
  if (q.status === 'success' || q.status === 'error') filterStatus.value = q.status
  if (typeof q.ip === 'string' && q.ip) filterIp.value = q.ip
}

function clearFilters() {
  timeRange.value = rangeForMinutes(WINDOW_MINUTES['24h'])
  windowKey.value = '24h'
  customRange.value = null
  filterStatus.value = undefined
  filterVirtualKeyId.value = undefined
  filterProviderId.value = undefined
  filterModel.value = undefined
  filterIp.value = ''
  filterSessionId.value = ''
  page.value = 1
  if (Object.keys(route.query).length > 0) {
    router.replace({ path: route.path })
  }
  loadRequests()
}

function resetPageAndLoad() {
  page.value = 1
  loadRequests()
}

function refreshRequests() {
  if (windowKey.value !== 'custom') {
    timeRange.value = rangeForMinutes(WINDOW_MINUTES[windowKey.value])
    page.value = 1
  }
  loadRequests()
}

function onPage(event: { page: number; rows: number }) {
  page.value = event.rows === pageSize.value ? event.page + 1 : 1
  pageSize.value = event.rows
  loadRequests()
}

// ---- 请求 ----
const loadRequests = async () => {
  const requestId = ++listRequestId
  loading.value = true
  try {
    const params: Record<string, unknown> = { page: page.value, pageSize: pageSize.value }
    if (timeRange.value) {
      params.startTime = timeRange.value[0]
      params.endTime = timeRange.value[1]
    }
    if (filterStatus.value) params.status = filterStatus.value
    if (filterVirtualKeyId.value) params.virtualKeyId = filterVirtualKeyId.value
    if (filterProviderId.value) params.providerId = filterProviderId.value
    if (filterModel.value) params.model = filterModel.value
    const ip = filterIp.value.trim()
    if (ip) params.ip = ip
    const sessionId = filterSessionId.value.trim()
    if (sessionId) params.sessionId = sessionId

    const response = await apiRequestApi.getAll(params)
    if (requestId !== listRequestId) return
    requests.value = response.data
    total.value = response.total
  } catch (error) {
    if (requestId === listRequestId) notify.error(error instanceof Error ? error.message : t('apiRequests.loadFailed'))
  } finally {
    if (requestId === listRequestId) loading.value = false
  }
}

// ---- 详情抽屉 + 会话回溯 ----
const showDetail = ref(false)
const selectedRequest = ref<ApiRequest | null>(null)
const detailLoading = ref(false)
let detailRequestId = 0
const session = ref<ApiRequestSession | null>(null)
const sessionIndex = computed(() => session.value?.anchorIndex ?? -1)
const lastSessionIndex = computed(() => Math.max(0, (session.value?.requests.length ?? 1) - 1))
const hasLaterSessionRequest = computed(
  () => !!session.value && sessionIndex.value >= 0 && sessionIndex.value < lastSessionIndex.value
)

const openRequestById = async (id: string) => {
  const requestId = ++detailRequestId
  detailLoading.value = true
  try {
    const request = await apiRequestApi.getById(id)
    if (requestId !== detailRequestId) return
    selectedRequest.value = request
    session.value = null
    showDetail.value = true
    try {
      const nextSession = await apiRequestApi.getSession(id)
      if (requestId === detailRequestId) session.value = nextSession
    } catch {
      // 不能回放时仍保留已加载的单条详情。
    }
  } catch (error) {
    if (requestId === detailRequestId) notify.error(error instanceof Error ? error.message : t('apiRequests.loadDetailFailed'))
  } finally {
    if (requestId === detailRequestId) detailLoading.value = false
  }
}

const gotoSessionRequest = async (index: number) => {
  const target = session.value?.requests[index]
  if (!target) return
  await openRequestById(target.id)
}

// 只看此会话：显式会话直接按 session_id 筛；推断会话没有唯一键，
// 退到同密钥 + 同 IP + 该段起止时间窗，与抽屉里看到的结果一致。
const filterOnlySession = () => {
  const rows = session.value?.requests ?? []
  if (rows.length === 0) return
  const first = rows[0].created_at
  const last = rows[rows.length - 1].created_at
  timeRange.value = [first, last + 1]
  customRange.value = [new Date(first), new Date(last + 1)]
  windowKey.value = 'custom'

  if (session.value?.sessionId) {
    filterSessionId.value = session.value.sessionId
  } else {
    filterVirtualKeyId.value = selectedRequest.value?.virtual_key_id || undefined
    filterIp.value = selectedRequest.value?.ip || ''
  }
  showDetail.value = false
  resetPageAndLoad()
}

watch(showDetail, open => {
  if (!open) {
    detailRequestId++
    detailLoading.value = false
    selectedRequest.value = null
    session.value = null
  }
})

// ---- 清理旧日志 ----
const showCleanDialog = ref(false)
const cleanDays = ref<number | null>(30)
const cleanLoading = ref(false)

const handleCleanLogs = async () => {
  cleanLoading.value = true
  try {
    const result = await apiRequestApi.clean(cleanDays.value ?? 30)
    notify.success(result.message)
    showCleanDialog.value = false
    loadRequests()
  } catch (error: any) {
    notify.error(error.message || t('apiRequests.cleanFailed'))
  } finally {
    cleanLoading.value = false
  }
}

// ---- 筛选项 ----
const loadVirtualKeys = async () => {
  try {
    const response = await virtualKeyApi.getAll()
    virtualKeyOptions.value = response.virtualKeys.map(vk => ({
      label: `${vk.name} (${vk.keyValue.substring(0, 20)}...)`,
      value: vk.id
    }))
  } catch (error: any) {
    notify.error(error.message || t('apiRequests.loadVirtualKeysFailed'))
  }
}

// 携带的模型/供应商可能不在已配置列表（实际模型、已删除供应商），
// 保留为选项以保证控件能回显参数值
const ensureDrilledOptionPresent = () => {
  if (filterProviderId.value && !providerOptions.value.some(o => o.value === filterProviderId.value)) {
    providerOptions.value = [{ label: filterProviderId.value, value: filterProviderId.value }, ...providerOptions.value]
  }
  if (filterModel.value && !modelOptions.value.some(o => o.value === filterModel.value)) {
    modelOptions.value = [{ label: filterModel.value, value: filterModel.value }, ...modelOptions.value]
  }
}

const loadProviderAndModelOptions = async () => {
  try {
    const [providerRes, modelRes] = await Promise.all([providerApi.getAll(), modelApi.getAll()])
    providerOptions.value = providerRes.providers.map(p => ({ label: p.name, value: p.id }))
    modelOptions.value = modelRes.models.map(m => ({ label: m.name, value: m.name }))
    ensureDrilledOptionPresent()
  } catch (error: any) {
    notify.error(error.message || t('apiRequests.loadFilterOptionsFailed'))
  }
}

onMounted(() => {
  applyRouteQuery()
  if (!timeRange.value) {
    timeRange.value = rangeForMinutes(WINDOW_MINUTES['24h'])
  }
  loadVirtualKeys()
  loadProviderAndModelOptions()
  loadRequests()
})

onBeforeUnmount(() => {
  listRequestId++
  detailRequestId++
})
</script>

<style scoped>
.tally {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--color-neutral-100);
  color: var(--color-neutral-700);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
}

/* ---- 工具条 ---- */
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 10px;
  padding: 0 14px 12px;
}

.toolbar__field {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  font-size: 12px;
  color: var(--color-neutral-600);
}

.toolbar__select {
  width: 136px;
}

.toolbar__select--wide {
  width: 190px;
}

.toolbar__range {
  width: 300px;
}

.toolbar__input {
  width: 140px;
}

.toolbar__clear {
  margin-left: auto;
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.detail__desc {
  margin: 0 0 14px;
  color: var(--color-neutral-800);
  line-height: 1.6;
}

.field {
  display: grid;
  gap: 6px;
  font-size: 12px;
  color: var(--color-neutral-600);
}

.session {
  display: grid;
  gap: 10px;
}

.session__nav,
.session__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.session .num,
.session .code {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.session__position {
  color: var(--color-neutral-600);
  font-size: 12px;
}

.session__row .code {
  overflow-wrap: anywhere;
}

.session__hint {
  margin: 0;
  color: var(--color-muted);
  font-size: 12px;
  line-height: 1.5;
}

@media (max-width: 768px) {
  .toolbar__field,
  .toolbar__select,
  .toolbar__select--wide,
  .toolbar__input,
  .toolbar__range {
    width: 100%;
  }

  .toolbar__field {
    display: flex;
    flex-direction: column;
    align-items: stretch;
  }

  .toolbar__clear {
    margin-left: 0;
  }
}
</style>
