<template>
  <div class="my-requests-view">
    <PageHeader eyebrow="WORKSPACE" :title="t('myRequests.title')">
      <template #actions>
        <Button variant="outlined" size="small" severity="secondary" :disabled="loading" @click="refreshRequests">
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
      <RequestFilters
        v-model:range="customRange"
        v-model:status="filterStatus"
        v-model:virtual-key-id="filterVirtualKeyId"
        v-model:model="filterModel"
        :virtual-key-options="virtualKeyOptions"
        :model-options="modelOptions"
        show-range
        :show-clear="hasActiveFilters"
        @range-change="handleRangeChange"
        @change="resetPageAndLoad"
        @model-change="scheduleModelFilter"
        @clear="clearFilters"
      />

      <Message v-if="loadError" severity="error" class="load-error">
        <strong>{{ t('apiRequests.loadFailed') }}</strong>
        <div class="load-error-detail">{{ loadError }}</div>
        <Button size="small" variant="text" severity="secondary" :disabled="loading" @click="loadRequests">
          <RefreshCw :size="14" aria-hidden="true" />
          <span>{{ t('common.refresh') }}</span>
        </Button>
      </Message>

      <RequestTable
        personal
        density="compact"
        :requests="requests"
        :loading="loading"
        :page="page"
        :page-size="pageSize"
        :total="total"
        @page-change="onPage"
        @open="openRequestById"
      >
        <template #empty>
          <span v-if="loading || loadError" />
          <Empty v-else :description="emptyDescription" class="table-empty">
            <template #extra>
              <Button :as="RouterLink" :to="{ path: '/me/virtual-keys' }" size="small" severity="secondary" variant="outlined">
                {{ t('myRequests.goToKeys') }}
              </Button>
            </template>
          </Empty>
        </template>
      </RequestTable>
    </Panel>

    <MyRequestDetailDrawer v-model:visible="showDetail" :request="selectedRequest" :busy="detailLoading" @navigate="openRequestById" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { LoaderCircle, RefreshCw } from 'lucide-vue-next'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { meApi, type MyApiRequestQueryParams } from '@/api/me'
import type { MyApiRequest, MyApiRequestDetail, MyVirtualKey } from '@/api/me'
import { useNotify } from '@/composables/useNotify'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import { Empty } from '@/components/ui/empty'
import RequestFilters from '@/components/api-requests/RequestFilters.vue'
import RequestTable from '@/components/api-requests/RequestTable.vue'
import MyRequestDetailDrawer from '@/components/api-requests/MyRequestDetailDrawer.vue'

/**
 * 个人请求日志：只列个人专属密钥的留存明细。共享密钥不进这个列表（只有概览上的
 * 7 天汇总），关闭日志的密钥不留记录——两种情况都在页面上说明，而不是留一张空表。
 */
const DAY_MS = 24 * 60 * 60 * 1000
const { t } = useI18n()
const notify = useNotify()
const route = useRoute()
const router = useRouter()

const loading = ref(false)
const loadError = ref<string | null>(null)
const requests = ref<MyApiRequest[]>([])
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
let listRequestId = 0
const showDetail = ref(false)
const detailLoading = ref(false)
const selectedRequest = ref<MyApiRequestDetail | null>(null)
let detailRequestId = 0
const timeRange = ref<[number, number] | null>(null)
const customRange = ref<Date[] | null>(null)
// 相对窗口（默认近 24 小时）在刷新时跟着 now 滑动；从概览下钻带进来的绝对窗口保持不动，
// 这样日志页看到的记录与概览里的数字始终是同一个时间窗
let slideOnRefresh = false
const filterStatus = ref<string | null>(null)
const filterVirtualKeyId = ref<string | null>(null)
const filterModel = ref<string | null>(null)
const virtualKeys = ref<MyVirtualKey[]>([])
const keysLoaded = ref(false)
// 个人接口没有模型目录，保留已加载行中的建议，同时允许输入任意模型名。
const modelOptions = ref<Array<{ label: string; value: string }>>([])
let modelFilterTimer: ReturnType<typeof setTimeout> | undefined

// 无明细的密钥不作为筛选建议；深链接保留原筛选，避免扩大查询范围。
const virtualKeyOptions = computed(() => {
  const options = virtualKeys.value
    .filter(key => key.historyScope === 'personal' && !key.disableLogging)
    .map(key => ({ label: key.name, value: key.id }))
  const id = filterVirtualKeyId.value
  if (!id || options.some(option => option.value === id)) return options
  const key = virtualKeys.value.find(option => option.id === id)
  return [{ label: key?.name ?? id, value: id }, ...options]
})

// 密钥都没加载到时不下「没有密钥」的结论，避免把加载失败说成空账号
const emptyDescription = computed(() => {
  if (!keysLoaded.value) return t('common.noData')
  return virtualKeys.value.length ? t('myRequests.emptyNoRequests') : t('myRequests.emptyNoKeys')
})

const hasActiveFilters = computed(() => !!(timeRange.value || filterStatus.value || filterVirtualKeyId.value || filterModel.value))

function rangeForLastDay(): [number, number] {
  const now = Date.now()
  return [now - DAY_MS, now]
}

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
  loadError.value = null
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
    if (id !== listRequestId) return
    // 失败时清掉上一轮行：换筛选条件后不能继续展示旧窗口的记录
    requests.value = []
    total.value = 0
    loadError.value = error instanceof Error ? error.message || t('apiRequests.loadFailed') : String(error ?? t('apiRequests.loadFailed'))
  } finally {
    if (id === listRequestId) loading.value = false
  }
}

async function loadVirtualKeys() {
  try {
    const response = await meApi.getVirtualKeys()
    virtualKeys.value = response.virtualKeys
    keysLoaded.value = true
  } catch {
    // 密钥选项不可用时仍可显示请求记录；只是不再保留上一轮的密钥与范围提示。
    virtualKeys.value = []
    keysLoaded.value = false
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
  // 用户自己选的窗口是绝对的，刷新时不再滑动
  slideOnRefresh = false
  resetPageAndLoad()
}

function resetPageAndLoad() {
  page.value = 1
  void loadRequests()
}

function refreshRequests() {
  if (slideOnRefresh) {
    timeRange.value = rangeForLastDay()
    customRange.value = timeRange.value.map(value => new Date(value))
  }
  resetPageAndLoad()
}

function scheduleModelFilter() {
  cancelScheduledModelFilter()
  modelFilterTimer = setTimeout(resetPageAndLoad, 250)
}

function clearFilters() {
  timeRange.value = null
  slideOnRefresh = false
  customRange.value = null
  filterStatus.value = null
  filterVirtualKeyId.value = null
  filterModel.value = null
  if (Object.keys(route.query).length > 0) void router.replace({ path: route.path })
  resetPageAndLoad()
}

// 概览的统计卡带 startTime/endTime 下钻（失败数再加 status=error），密钥页带 virtualKeyId；
// providerId / ip / sessionId 等管理端参数一律忽略，个人接口也不接受它们。
function applyRouteQuery() {
  const q = route.query
  const start = Number(q.startTime)
  const end = Number(q.endTime)
  if (Number.isFinite(start) && start > 0 && Number.isFinite(end) && end > start) {
    timeRange.value = [start, end]
    customRange.value = [new Date(start), new Date(end)]
  } else {
    timeRange.value = rangeForLastDay()
    customRange.value = timeRange.value.map(value => new Date(value))
    slideOnRefresh = true
  }
  if (q.status === 'success' || q.status === 'error') filterStatus.value = q.status
  if (typeof q.virtualKeyId === 'string' && q.virtualKeyId) filterVirtualKeyId.value = q.virtualKeyId
}

// 这里只拉 /me/api-requests/:id 的元数据；请求/响应体、IP、会话回溯由 MyRequestDetailDrawer
// 在抽屉打开当前行时自行补拉（/me/:id/context、/me/:id/session），视图 setup 不发额外请求。
// 会话内切换也走这里：换一条就重新取元数据，抽屉据此丢弃上一行的补充数据。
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
  applyRouteQuery()
  void loadVirtualKeys()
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

.load-error {
  margin: 0 14px 12px;
}

.load-error-detail {
  margin-top: 4px;
  font-size: 12px;
  overflow-wrap: anywhere;
}

.table-empty {
  padding: 28px 14px;
}

@media (prefers-reduced-motion: no-preference) {
  .spin { animation: my-requests-spin 0.9s linear infinite; }
}

@keyframes my-requests-spin {
  to { transform: rotate(360deg); }
}
</style>
