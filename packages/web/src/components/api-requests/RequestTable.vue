<template>
  <div class="table-scroll">
    <DataTable
      :value="requests"
      :loading="loading"
      lazy
      paginator
      :rows="pageSize"
      :first="(page - 1) * pageSize"
      :total-records="total"
      :rows-per-page-options="[10, 20, 50, 100]"
      :page-link-size="5"
      :size="density === 'compact' ? 'small' : undefined"
      :row-hover="true"
      :row-class="rowClass"
      data-key="id"
      :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('apiRequests.records') } }"
      :current-page-report-template="pageReportTemplate"
      paginator-template="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink RowsPerPageDropdown CurrentPageReport"
      :table-style="admin ? 'min-width: 1320px' : 'min-width: 1040px'"
      class="requests-table"
      @page="event => emit('page-change', event)"
      @row-click="onRowClick"
    >
      <Column v-if="admin" :header="t('apiRequests.requestId')" style="min-width: 124px">
        <template #body="{ data }">
          <button
            type="button"
            class="idlink"
            :title="data.id"
            :aria-label="t('apiRequests.requestDetail') + ' ' + data.id"
            @click.stop="emit('open', data.id)"
          >
            {{ shortId(data.id) }}
          </button>
        </template>
      </Column>
      <Column field="created_at" :header="t('apiRequests.requestTime')" style="min-width: 150px">
        <template #body="{ data }">
          <time v-if="admin" class="num">{{ formatTimestamp(data.created_at) }}</time>
          <button
            v-else
            type="button"
            class="idlink"
            :aria-label="t('apiRequests.requestDetail') + ' ' + data.id"
            @click.stop="emit('open', data.id)"
          >
            {{ formatTimestamp(data.created_at) }}
          </button>
        </template>
      </Column>
      <Column field="model" :header="t('apiRequests.model')" style="min-width: 200px">
        <template #body="{ data }">
          <span class="code" :title="admin ? getModelDisplay(data) : (data.model || '-')">{{ admin ? getModelDisplay(data) : (data.model || '-') }}</span>
        </template>
      </Column>
      <Column :header="t('apiRequests.colVirtualKey')" style="min-width: 160px">
        <template #body="{ data }">
          <span :class="data.virtual_key_name ? 'cell-text' : 'cell-muted'" :title="data.virtual_key_id ?? undefined">
            {{ data.virtual_key_name || data.virtual_key_id || '-' }}
          </span>
        </template>
      </Column>
      <Column v-if="admin" :header="t('apiRequests.colProvider')" style="min-width: 140px">
        <template #body="{ data }">
          <span v-if="data.provider_name || data.provider_id" class="vendor">
            <i aria-hidden="true">{{ (data.provider_name || data.provider_id || '?').charAt(0).toUpperCase() }}</i>
            <span class="cell-text">{{ data.provider_name || data.provider_id }}</span>
          </span>
          <span v-else class="cell-muted">-</span>
        </template>
      </Column>
      <Column field="status" :header="t('apiRequests.status')" style="min-width: 84px">
        <template #body="{ data }">
          <Tag
            :value="t(data.status === 'success' ? 'common.success' : 'common.failed')"
            :severity="data.status === 'success' ? 'success' : 'danger'"
          />
        </template>
      </Column>
      <Column field="response_time" :header="t('apiRequests.responseTime')" style="min-width: 100px" header-class="col-num" body-class="col-num">
        <template #body="{ data }">
          <span class="num" :class="{ 'cell-muted': !data.response_time }">
            {{ data.response_time ? `${formatMs(data.response_time)} ms` : '-' }}
          </span>
        </template>
      </Column>
      <Column v-if="admin" field="tffb_ms" :header="t('apiRequests.tffb')" style="min-width: 96px" header-class="col-num" body-class="col-num">
        <template #body="{ data }">
          <span class="num" :class="{ 'cell-muted': data.tffb_ms == null }">
            {{ data.tffb_ms != null ? `${formatMs(data.tffb_ms)} ms` : '-' }}
          </span>
        </template>
      </Column>
      <Column :header="t('apiRequests.colCacheRate')" style="min-width: 88px" header-class="col-num" body-class="col-num">
        <template #body="{ data }">
          <span
            class="num"
            :class="{ 'cell-muted': isMutedCacheRate(data) }"
            :title="getCacheRateTitle(data)"
          >
            {{ formatCacheRate(getRequestCacheRate(data)) }}
          </span>
        </template>
      </Column>
      <Column :header="t('apiRequests.tokens')" style="min-width: 170px">
        <template #body="{ data }">
          <div class="tokens">
            <div>{{ t('apiRequests.input') }}: {{ formatTokens(getRequestTokens(data, 'input')) }}</div>
            <div>{{ t('apiRequests.output') }}: {{ formatTokens(getRequestTokens(data, 'output')) }}</div>
            <div v-if="admin && data.compression_saved_tokens > 0" class="tokens__saving">
              {{ t('apiRequests.saved') }}: {{ formatTokens(data.compression_saved_tokens) }}
            </div>
          </div>
        </template>
      </Column>
      <Column :header="t('apiRequests.requestPreview')" style="min-width: 180px">
        <template #body="{ data }">
          <span class="cell-muted preview" :title="getRequestPreview(data)">{{ getRequestPreview(data) }}</span>
        </template>
      </Column>
      <template #empty>
        <div class="empty">{{ t('common.noData') }}</div>
      </template>
    </DataTable>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import type { DataTableRowClickEvent } from 'primevue/datatable'
import Tag from 'primevue/tag'
import type { ApiRequest } from '@/api/api-request'
import { formatTimestamp } from '@/utils/common'
import {
  formatCacheRate,
  formatMs,
  formatTokens,
  getRequestCacheRate,
  getRequestCachedTokens,
  getRequestParams,
  getRequestPreview,
  getRequestTokens,
  getRequestTotalInputTokens
} from '@/utils/api-request-display'
import { isSessionStartBody } from '@/utils/session-start'

const props = defineProps<{
  requests: ApiRequest[]
  loading: boolean
  page: number
  pageSize: number
  total: number
  density?: 'standard' | 'compact'
  admin?: boolean
}>()
const emit = defineEmits<{
  'page-change': [event: { page: number; rows: number }]
  open: [id: string]
}>()
const { t } = useI18n()

// PrimeVue 的分页报告用自己的 {first}/{last}/{totalRecords} 占位符；
// 先把字面量作为 vue-i18n 的插值传入，避免被 t() 当成缺失参数清空。
const pageReportTemplate = computed(() =>
  t('apiRequests.pageReport', { first: '{first}', last: '{last}', total: '{totalRecords}' })
)

const shortId = (id: string) => (id.length > 16 ? `${id.slice(0, 14)}…` : id)

// ---- 模型展示：附带推理深度 ----
const toDisplayDepth = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  // 保留模型自定义深度值；仅在全小写时做首字母大写，便于展示
  if (trimmed === trimmed.toLowerCase()) {
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
  }
  return trimmed
}

const extractThinkingDepth = (requestBody: string | null): string | null => {
  if (!requestBody) return null
  try {
    const parsed = JSON.parse(requestBody)
    return toDisplayDepth(parsed.reasoning?.effort)
  } catch {
    return null
  }
}

const extractThinkingDepthFromRow = (row: ApiRequest): string | null => {
  const depthFromSummary = toDisplayDepth(getRequestParams(row)?.reasoning_effort)
  if (depthFromSummary) return depthFromSummary
  return extractThinkingDepth(row.request_body)
}

const getModelDisplay = (row: ApiRequest): string => {
  if (!row.model) return '-'
  const depth = extractThinkingDepthFromRow(row)
  return depth ? `${row.model} (${depth})` : row.model
}

const isMutedCacheRate = (row: ApiRequest): boolean => {
  const rate = getRequestCacheRate(row)
  return rate == null || rate <= 0
}

const getCacheRateTitle = (row: ApiRequest): string | undefined => {
  if (row.cache_hit === 1) return t('apiRequests.filterCacheHit')
  if (getRequestCacheRate(row) == null) return undefined
  return `${formatTokens(getRequestCachedTokens(row))} / ${formatTokens(getRequestTotalInputTokens(row))}`
}

const rowClass = (row: ApiRequest) => (props.admin && isSessionStartBody(row.request_body) ? 'row--session-start' : '')

function onRowClick(event: DataTableRowClickEvent) {
  emit('open', (event.data as ApiRequest).id)
}
</script>

<style scoped>
.table-scroll {
  width: 100%;
  overflow-x: auto;
}

.requests-table :deep(.p-datatable-table-container) {
  border-top: 1px solid var(--color-line);
}

.requests-table :deep(.p-datatable-thead > tr > th) {
  background: var(--color-fog);
  color: var(--color-neutral-600);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.requests-table :deep(.p-datatable-tbody > tr) {
  cursor: pointer;
}

.requests-table :deep(.p-datatable-tbody > tr > td) {
  white-space: nowrap;
}

.requests-table :deep(.row--session-start) .num,
.requests-table :deep(.row--session-start) .code,
.requests-table :deep(.row--session-start) .cell-text,
.requests-table :deep(.row--session-start) .cell-muted,
.requests-table :deep(.row--session-start) .tokens {
  color: var(--color-warning);
}

.requests-table :deep(.col-num) {
  text-align: right;
}

.requests-table :deep(.col-num .p-datatable-column-header-content) {
  justify-content: flex-end;
}

.num,
.code {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
  letter-spacing: -0.01em;
}

.cell-text {
  color: var(--color-neutral-800);
  font-size: 12.5px;
  font-weight: 500;
}

.cell-muted {
  color: var(--color-neutral-600);
}

.idlink {
  border: 0;
  padding: 2px 0;
  background: none;
  color: var(--color-brand-700);
  font: 500 12px var(--font-mono);
  border-radius: 3px;
  cursor: pointer;
}

.idlink:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.idlink:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 1px;
}

.vendor {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.vendor i {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  background: var(--color-neutral-100);
  color: var(--color-neutral-700);
  font: 600 10px var(--font-ui);
  font-style: normal;
}

.tokens {
  display: grid;
  gap: 1px;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--color-neutral-700);
  line-height: 1.4;
}

.tokens__saving {
  color: var(--color-primary);
  font-weight: 600;
}

.preview {
  display: inline-block;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
  font-size: 12.5px;
}

.empty {
  padding: 28px;
  text-align: center;
  color: var(--color-muted);
  font-size: 13px;
}
</style>
