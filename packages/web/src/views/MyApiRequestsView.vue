<template>
  <div class="my-requests-view">
    <PageHeader eyebrow="WORKSPACE" :title="t('myRequests.title')" :subtitle="t('myRequests.subtitle')">
      <template #actions>
        <Button variant="outlined" size="small" severity="secondary" :disabled="loading" @click="loadRequests">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          <span>{{ t('common.refresh') }}</span>
        </Button>
      </template>
    </PageHeader>

    <Panel :title="t('apiRequests.records')" flush>
      <template #badge>
        <span class="tally">{{ t('apiRequests.totalCount', { count: total }) }}</span>
      </template>
      <div class="filters">
        <label for="my-requests-range">
          <span>{{ t('apiRequests.timeWindow') }}</span>
          <DatePicker
            v-model="customRange"
            input-id="my-requests-range"
            selection-mode="range"
            show-time
            show-clear
            :manual-input="false"
            size="small"
            date-format="yy-mm-dd"
            hour-format="24"
            @update:model-value="handleRangeChange"
          />
        </label>
        <label for="my-requests-key">
          <span>{{ t('apiRequests.colVirtualKey') }}</span>
          <Select
            v-model="filterVirtualKeyId"
            input-id="my-requests-key"
            :options="virtualKeyOptions"
            option-label="label"
            option-value="value"
            size="small"
            filter
            show-clear
            @update:model-value="resetPageAndLoad"
          />
        </label>
        <label for="my-requests-model">
          <span>{{ t('apiRequests.model') }}</span>
          <Select
            v-model="filterModel"
            input-id="my-requests-model"
            :options="modelOptions"
            option-label="label"
            option-value="value"
            size="small"
            filter
            editable
            show-clear
            @update:model-value="scheduleModelFilter"
          />
        </label>
        <label for="my-requests-status">
          <span>{{ t('apiRequests.status') }}</span>
          <Select
            v-model="filterStatus"
            input-id="my-requests-status"
            :options="statusOptions"
            option-label="label"
            option-value="value"
            size="small"
            show-clear
            @update:model-value="resetPageAndLoad"
          />
        </label>
        <Button variant="text" size="small" severity="secondary" class="filters__clear" :disabled="!hasActiveFilters" @click="clearFilters">
          <FilterX :size="14" aria-hidden="true" />
          <span>{{ t('apiRequests.clearFilters') }}</span>
        </Button>
      </div>
      <RequestTable
        :requests="requests"
        :loading="loading"
        :page="page"
        :page-size="pageSize"
        :total="total"
        @page-change="onPage"
        @open="openRequestById"
      />
    </Panel>

    <RequestDetailDrawer v-model:visible="showDetail" :request="selectedRequest" :busy="detailLoading" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { FilterX, LoaderCircle, RefreshCw } from 'lucide-vue-next'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import Select from 'primevue/select'
import { meApi, type MyApiRequestQueryParams } from '@/api/me'
import type { ApiRequest } from '@/api/api-request'
import { useNotify } from '@/composables/useNotify'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import RequestTable from '@/components/api-requests/RequestTable.vue'
import RequestDetailDrawer from '@/components/api-requests/RequestDetailDrawer.vue'

const DAY_MS = 24 * 60 * 60 * 1000
const { t } = useI18n()
const notify = useNotify()
const route = useRoute()
const router = useRouter()

const loading = ref(false)
const requests = ref<ApiRequest[]>([])
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
let listRequestId = 0
const showDetail = ref(false)
const detailLoading = ref(false)
const selectedRequest = ref<ApiRequest | null>(null)
let detailRequestId = 0
const timeRange = ref<[number, number] | null>(null)
const customRange = ref<Date[] | null>(null)
const filterStatus = ref<string | null>(null)
const filterVirtualKeyId = ref<string | null>(null)
const filterModel = ref<string | null>(null)
const boundKeyOptions = ref<Array<{ label: string; value: string }>>([])
// 个人接口没有模型目录，保留已加载行中的建议，同时允许输入任意模型名。
const modelOptions = ref<Array<{ label: string; value: string }>>([])
let modelFilterTimer: ReturnType<typeof setTimeout> | undefined

const virtualKeyOptions = computed(() => {
  const id = filterVirtualKeyId.value
  if (!id || boundKeyOptions.value.some(option => option.value === id)) return boundKeyOptions.value
  return [{ label: id, value: id }, ...boundKeyOptions.value]
})
const hasActiveFilters = computed(() => !!(timeRange.value || filterStatus.value || filterVirtualKeyId.value || filterModel.value))
const statusOptions = computed(() => [
  { label: t('common.success'), value: 'success' },
  { label: t('common.failed'), value: 'error' }
])

function buildQueryParams(): MyApiRequestQueryParams {
  const params: MyApiRequestQueryParams = { page: page.value, pageSize: pageSize.value }
  if (timeRange.value) {
    params.startTime = timeRange.value[0]
    params.endTime = timeRange.value[1]
  }
  if (filterStatus.value) params.status = filterStatus.value
  if (filterVirtualKeyId.value) params.virtualKeyId = filterVirtualKeyId.value
  if (filterModel.value?.trim()) params.model = filterModel.value.trim()
  return params
}

function cancelScheduledModelFilter() {
  clearTimeout(modelFilterTimer)
  modelFilterTimer = undefined
}

async function loadRequests() {
  cancelScheduledModelFilter()
  const id = ++listRequestId
  loading.value = true
  try {
    const response = await meApi.getApiRequests(buildQueryParams())
    if (id !== listRequestId) return
    requests.value = response.data
    total.value = response.total
    const known = new Set(modelOptions.value.map(option => option.value))
    for (const { model } of response.data) {
      if (model && !known.has(model)) {
        known.add(model)
        modelOptions.value.push({ label: model, value: model })
      }
    }
  } catch (error) {
    if (id === listRequestId) notify.error(error instanceof Error ? error.message : t('apiRequests.loadFailed'))
  } finally {
    if (id === listRequestId) loading.value = false
  }
}

async function loadVirtualKeyOptions() {
  try {
    const response = await meApi.getVirtualKeys()
    boundKeyOptions.value = response.virtualKeys.map(key => ({ label: key.name, value: key.id }))
  } catch {
    // 密钥选项不可用时仍可显示请求记录。
  }
}

function onPage(event: { page: number; rows: number }) {
  page.value = event.rows === pageSize.value ? event.page + 1 : 1
  pageSize.value = event.rows
  void loadRequests()
}

function handleRangeChange(value: unknown) {
  if (value == null) {
    timeRange.value = null
  } else if (Array.isArray(value) && value[0] instanceof Date && value[1] instanceof Date) {
    timeRange.value = [value[0].getTime(), value[1].getTime()]
  } else {
    return
  }
  resetPageAndLoad()
}

function resetPageAndLoad() {
  page.value = 1
  void loadRequests()
}

function scheduleModelFilter() {
  cancelScheduledModelFilter()
  modelFilterTimer = setTimeout(resetPageAndLoad, 250)
}

function clearFilters() {
  timeRange.value = null
  customRange.value = null
  filterStatus.value = null
  filterVirtualKeyId.value = null
  filterModel.value = null
  if (Object.keys(route.query).length > 0) void router.replace({ path: route.path })
  resetPageAndLoad()
}

async function openRequestById(id: string) {
  const requestId = ++detailRequestId
  detailLoading.value = true
  try {
    const request = await meApi.getApiRequestById(id)
    if (requestId !== detailRequestId) return
    selectedRequest.value = request
    showDetail.value = true
  } catch (error) {
    if (requestId === detailRequestId) notify.error(error instanceof Error ? error.message : t('apiRequests.loadDetailFailed'))
  } finally {
    if (requestId === detailRequestId) detailLoading.value = false
  }
}

watch(showDetail, open => {
  if (!open) {
    detailRequestId++
    detailLoading.value = false
    selectedRequest.value = null
  }
})

onMounted(() => {
  const virtualKeyId = route.query.virtualKeyId
  if (typeof virtualKeyId === 'string' && virtualKeyId) filterVirtualKeyId.value = virtualKeyId
  const now = Date.now()
  timeRange.value = [now - DAY_MS, now]
  customRange.value = timeRange.value.map(value => new Date(value))
  void loadVirtualKeyOptions()
  void loadRequests()
})

onBeforeUnmount(() => {
  cancelScheduledModelFilter()
  listRequestId++
  detailRequestId++
})
</script>

<style scoped>
.tally {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--color-fog);
  color: var(--color-muted);
  font: 500 11px var(--font-mono);
}

.filters {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  padding: 0 14px 12px;
}

.filters label {
  display: grid;
  gap: 4px;
  min-width: 145px;
  color: var(--color-muted);
  font-size: 12px;
}

.filters__clear { margin-inline-start: auto; }

@media (max-width: 640px) {
  .filters label { width: 100%; }
  .filters__clear { margin-inline-start: 0; }
}

@media (prefers-reduced-motion: no-preference) {
  .spin { animation: my-requests-spin 0.9s linear infinite; }
}

@keyframes my-requests-spin {
  to { transform: rotate(360deg); }
}
</style>
