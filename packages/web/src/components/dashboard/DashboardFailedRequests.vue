<template>
  <Panel flush class="failed-requests" :aria-busy="loading">
    <template #title>
      <span>{{ t('dashboard.recentFailedRequests') }}</span>
      <span v-if="!loading && !error" class="tally">{{ t('apiRequests.totalCount', { count: total }) }}</span>
    </template>
    <template #actions>
      <RouterLink :to="failedRequestsRoute" class="failed-requests__link">
        <span>{{ t('dashboard.viewFailedRequests') }}</span>
        <ArrowRight :size="14" aria-hidden="true" />
      </RouterLink>
    </template>

    <div v-if="loading" class="state" role="status" :aria-label="t('common.loading')">
      <div v-for="row in 3" :key="row" class="skeleton-row" aria-hidden="true">
        <Skeleton width="16%" height="12px" />
        <Skeleton width="26%" height="12px" />
        <Skeleton width="18%" height="12px" />
        <Skeleton width="30%" height="12px" />
      </div>
    </div>
    <div v-else-if="error" class="state state--error" role="alert">
      <TriangleAlert :size="16" aria-hidden="true" />
      <span>{{ t('dashboard.failedRequestsLoadError') }}</span>
      <Button size="small" variant="text" severity="secondary" @click="load">
        <RefreshCw :size="14" aria-hidden="true" />
        <span>{{ t('common.refresh') }}</span>
      </Button>
    </div>
    <div v-else-if="!requests.length" class="empty">{{ t('dashboard.noFailedRequests') }}</div>
    <div v-else class="failed-requests__scroll">
      <DataTable
        :value="requests"
        data-key="id"
        size="small"
        :table-style="showProvider || showErrorMessage ? 'min-width: 900px' : 'min-width: 560px'"
        class="failed-requests__table"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('dashboard.recentFailedRequests') } }"
      >
        <Column field="created_at" :header="t('apiRequests.requestTime')" style="min-width: 150px">
          <template #body="{ data }">
            <time class="num">{{ formatTimestamp(data.created_at) }}</time>
          </template>
        </Column>
        <Column field="model" :header="t('apiRequests.model')" style="min-width: 170px">
          <template #body="{ data }">
            <span class="code cell" :title="data.model || undefined">{{ data.model || '-' }}</span>
          </template>
        </Column>
        <Column :header="t('apiRequests.colVirtualKey')" style="min-width: 130px">
          <template #body="{ data }">
            <span class="cell" :class="{ 'cell--muted': !data.virtual_key_name && !data.virtual_key_id }" :title="data.virtual_key_id || undefined">
              {{ data.virtual_key_name || data.virtual_key_id || '-' }}
            </span>
          </template>
        </Column>
        <Column v-if="showProvider" :header="t('apiRequests.colProvider')" style="min-width: 120px">
          <template #body="{ data }">
            <span class="cell" :class="{ 'cell--muted': !data.provider_name && !data.provider_id }">
              {{ data.provider_name || data.provider_id || '-' }}
            </span>
          </template>
        </Column>
        <Column field="response_time" :header="t('apiRequests.responseTime')" style="min-width: 96px" header-class="col-num" body-class="col-num">
          <template #body="{ data }">
            <span class="num" :class="{ 'cell--muted': data.response_time == null }">{{ formatMs(data.response_time) }}</span>
          </template>
        </Column>
        <Column v-if="showErrorMessage" :header="t('apiRequests.errorMessage')" style="min-width: 240px">
          <template #body="{ data }">
            <span class="cell cell--error" :title="data.error_message || undefined">{{ data.error_message || '-' }}</span>
          </template>
        </Column>
      </DataTable>
    </div>
  </Panel>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Skeleton from 'primevue/skeleton'
import { ArrowRight, RefreshCw, TriangleAlert } from 'lucide-vue-next'
import { apiRequestApi } from '@/api/api-request'
import { formatTimestamp } from '@/utils/common'
import Panel from '@/components/ui/Panel.vue'

export interface FailedRequestRow {
  id: string
  created_at: number
  model?: string | null
  virtual_key_id?: string | null
  virtual_key_name?: string | null
  provider_id?: string | null
  provider_name?: string | null
  response_time?: number | null
  error_message?: string | null
}

const props = withDefaults(defineProps<{
  /** 共享时间段（毫秒时间戳）；父组件在切换周期与刷新时更新，本组件立即重载 */
  startTime: number
  endTime: number
  fetcher?: (params: { page: number; pageSize: number; status: 'error'; startTime: number; endTime: number }) => Promise<{ data: FailedRequestRow[]; total: number }>
  viewAllRoute?: RouteLocationRaw
  showProvider?: boolean
  showErrorMessage?: boolean
}>(), {
  showProvider: true,
  showErrorMessage: true
})

const { t } = useI18n()
const PAGE_SIZE = 5
const loading = ref(false)
const error = ref(false)
const requests = ref<FailedRequestRow[]>([])
const total = ref(0)

// 切换周期后，旧请求不能覆盖新窗口的结果或加载态。
let requestSeq = 0

async function load() {
  const seq = ++requestSeq
  loading.value = true
  error.value = false
  try {
    const fetchPage = props.fetcher ?? ((params) => apiRequestApi.getAll(params))
    const response = await fetchPage({
      page: 1,
      pageSize: PAGE_SIZE,
      status: 'error',
      startTime: props.startTime,
      endTime: props.endTime,
    })
    if (seq !== requestSeq) return
    requests.value = response.data
    total.value = response.total
  } catch {
    if (seq !== requestSeq) return
    error.value = true
  } finally {
    // 过期请求结束时不碰 loading，否则会把新一轮请求的加载态提前关掉
    if (seq === requestSeq) loading.value = false
  }
}

watch([() => props.startTime, () => props.endTime], load, { immediate: true })

onBeforeUnmount(() => {
  requestSeq++
})

const intFormat = new Intl.NumberFormat('en-US')
const formatMs = (value: number | null | undefined) => value == null ? '-' : `${intFormat.format(Math.round(value))} ms`
const failedRequestsRoute = computed<RouteLocationRaw>(() => props.viewAllRoute ?? {
  name: 'ApiRequests',
  query: { status: 'error', startTime: String(props.startTime), endTime: String(props.endTime) }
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

.failed-requests__link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-link);
  font-weight: 600;
  text-decoration: none;
}

.failed-requests__link:hover { text-decoration: underline; }

/* 表格在面板内部横向滚动，面板作为 grid 子项时不撑破页面布局 */
.failed-requests__scroll {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
}

.failed-requests__table :deep(.p-datatable-table-container) {
  border-top: 1px solid var(--color-line);
}

.failed-requests__table :deep(.col-num) {
  text-align: right;
}

.num,
.code {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
  letter-spacing: -0.01em;
}

.cell {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
  font-size: 12.5px;
  color: var(--color-neutral-800);
}

.cell--muted {
  color: var(--color-neutral-600);
}

/* 失败原因只给一行截断，完整信息挂在 title 上；不展示请求/响应体 */
.cell--error {
  max-width: 280px;
  color: var(--color-error);
}

.state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 20px 14px;
  color: var(--color-muted);
  font-size: 13px;
}

.state--error {
  color: var(--color-error);
}

.state--error svg {
  flex: none;
}

.skeleton-row {
  display: flex;
  gap: 12px;
  padding: 8px 0;
}

.empty {
  padding: 28px;
  text-align: center;
  color: var(--color-muted);
  font-size: 13px;
}
</style>
