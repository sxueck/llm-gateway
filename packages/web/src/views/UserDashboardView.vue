<template>
  <div class="user-dashboard-view">
    <PageHeader eyebrow="OVERVIEW" :title="t('userDashboard.title')" :subtitle="t('userDashboard.subtitle')">
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading" @click="load">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
      </template>
    </PageHeader>

    <Message v-if="loadError" severity="error" class="load-error">
      <strong>{{ t('userDashboard.loadFailed') }}</strong>
      <div class="load-error-detail">{{ loadError }}</div>
    </Message>

    <Panel :title="t('userDashboard.globalSummary')">
      <dl class="summary-grid">
        <div>
          <dt>{{ t('dashboard.totalRequests') }}</dt>
          <dd>{{ formatNumber(globalStats?.totalRequests ?? 0) }}</dd>
        </div>
        <div>
          <dt>{{ t('dashboard.tokenConsumption') }}</dt>
          <dd>{{ formatNumber(globalStats?.totalTokens ?? 0) }}</dd>
        </div>
        <div>
          <dt>{{ t('common.failed') }}</dt>
          <dd>{{ formatNumber(globalStats?.failedRequests ?? 0) }}</dd>
        </div>
      </dl>
    </Panel>

    <div class="personal-stats" :aria-busy="loading">
      <Panel v-for="stat in personalStats" :key="stat.label" class="stat-card" flush>
        <RouterLink :to="stat.to" class="stat-link">
          <span class="stat-label">{{ stat.label }}</span>
          <Skeleton v-if="loading" width="50%" :height="stat.timestamp ? '24px' : '32px'" />
          <strong v-else class="stat-value" :class="{ 'stat-value--time': stat.timestamp }">{{ stat.value }}</strong>
          <span v-if="stat.keys" class="stat-detail">
            {{ t('common.enabledKeys') }}:
            <Skeleton v-if="loading" width="30px" />
            <span v-else class="stat-detail-value">{{ formatNumber(enabledKeyTotal) }}</span>
          </span>
        </RouterLink>
      </Panel>
    </div>

    <Panel :title="t('userDashboard.recentRequests')" flush>
      <template #actions>
        <Button :as="RouterLink" to="/me/api-requests" size="small" severity="secondary" variant="outlined">
          {{ t('userDashboard.viewAll') }}
        </Button>
      </template>
      <DataTable :value="recentRequests" :loading="loading" :aria-busy="loading" data-key="id" size="small" scrollable>
        <template #empty><span v-if="!loading">{{ t('common.noData') }}</span></template>
        <Column field="created_at" :header="t('apiRequests.requestTime')">
          <template #body="{ data }"><span class="table-time">{{ formatTimestamp(data.created_at) }}</span></template>
        </Column>
        <Column field="model" :header="t('apiRequests.model')">
          <template #body="{ data }"><span class="table-ellipsis" :title="data.model">{{ data.model || '-' }}</span></template>
        </Column>
        <Column field="virtual_key_name" :header="t('apiRequests.colVirtualKey')">
          <template #body="{ data }">
            <span class="table-ellipsis" :title="data.virtual_key_name || data.virtual_key_id">
              {{ data.virtual_key_name || data.virtual_key_id || '-' }}
            </span>
          </template>
        </Column>
        <Column field="status" :header="t('apiRequests.status')">
          <template #body="{ data }">
            <Tag :severity="data.status === 'success' ? 'success' : 'danger'">
              {{ data.status === 'success' ? t('common.success') : t('common.failed') }}
            </Tag>
          </template>
        </Column>
        <Column field="response_time" :header="t('apiRequests.responseTime')">
          <template #body="{ data }">
            <span class="table-latency">{{ data.response_time ? `${data.response_time}ms` : '-' }}</span>
          </template>
        </Column>
        <Column :header="t('apiRequests.tokens')">
          <template #body="{ data }">
            <div class="token-lines">
              <div>{{ t('apiRequests.input') }}: {{ getRequestTokens(data, 'input') }}</div>
              <div>{{ t('apiRequests.output') }}: {{ getRequestTokens(data, 'output') }}</div>
            </div>
          </template>
        </Column>
      </DataTable>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Message from 'primevue/message'
import Skeleton from 'primevue/skeleton'
import Tag from 'primevue/tag'
import { LoaderCircle, RefreshCw } from 'lucide-vue-next'
import { meApi } from '@/api/me'
import request from '@/utils/request'
import type { ApiStats } from '@/api/config'
import type { ApiRequest } from '@/api/api-request'
import { formatNumber } from '@/utils/format'
import { formatTimestamp } from '@/utils/common'
import { getRequestTokens } from '@/utils/api-request-display'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'

const DAY_MS = 24 * 60 * 60 * 1000
// 近况列表固定取第一页，翻页/过滤请去「API 请求日志」页
const RECENT_PAGE_SIZE = 10

const { t } = useI18n()

const loading = ref(true)
const loadError = ref<string | null>(null)
const keyTotal = ref(0)
const enabledKeyTotal = ref(0)
const requests24h = ref<number | null>(null)
const requests7d = ref<number | null>(null)
const recentRequests = ref<ApiRequest[]>([])
const globalStats = ref<ApiStats | null>(null)

// 请求总数来自列表接口在时间窗过滤后的 total 字段，是服务端口径而不是本页抽样。
async function loadRequestTotals() {
  const now = Date.now()
  const [last24h, last7d] = await Promise.all([
    meApi.getApiRequests({ page: 1, pageSize: 1, startTime: now - DAY_MS, endTime: now }),
    meApi.getApiRequests({ page: 1, pageSize: 1, startTime: now - 7 * DAY_MS, endTime: now }),
  ])
  requests24h.value = last24h.total
  requests7d.value = last7d.total
}

async function load() {
  loading.value = true
  loadError.value = null
  try {
    const [keysRes, recentRes, globalRes] = await Promise.all([
      meApi.getVirtualKeys(),
      meApi.getApiRequests({ page: 1, pageSize: RECENT_PAGE_SIZE }),
      request.get<{ stats: ApiStats }>('/dashboard/stats', { params: { period: '24h' } }),
    ])
    globalStats.value = globalRes.stats
    keyTotal.value = keysRes.virtualKeys.length
    enabledKeyTotal.value = keysRes.virtualKeys.filter((key) => key.enabled).length
    recentRequests.value = recentRes.data
    await loadRequestTotals()
  } catch (error: unknown) {
    loadError.value = error instanceof Error ? error.message || t('common.error') : String(error ?? t('common.error'))
  } finally {
    loading.value = false
  }
}

const lastRequestLabel = computed(() => {
  const latest = recentRequests.value[0]
  return latest ? formatTimestamp(latest.created_at) : t('userDashboard.never')
})

const personalStats = computed(() => [
  { label: t('userDashboard.keyCount'), value: formatNumber(keyTotal.value), to: '/me/virtual-keys', keys: true },
  { label: t('userDashboard.requests24h'), value: formatNumber(requests24h.value ?? 0), to: '/me/api-requests' },
  { label: t('userDashboard.requests7d'), value: formatNumber(requests7d.value ?? 0), to: '/me/api-requests' },
  { label: t('userDashboard.lastRequest'), value: lastRequestLabel.value, to: '/me/api-requests', timestamp: true },
])

onMounted(load)
</script>

<style scoped>
.user-dashboard-view {
  min-width: 0;
  max-width: 1400px;
  margin: 0 auto;
}

.load-error {
  margin-bottom: 14px;
}

.load-error-detail {
  margin-top: 4px;
  font-size: 12px;
  overflow-wrap: anywhere;
}

.summary-grid,
.personal-stats {
  display: grid;
  gap: 12px;
  margin: 0 0 14px;
}

.summary-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0;
}

.summary-grid dt,
.stat-label,
.stat-detail {
  color: var(--color-muted);
}

.summary-grid dd {
  margin: 2px 0 0;
  color: var(--color-ink);
  font-family: var(--font-mono);
  font-size: 20px;
  overflow-wrap: anywhere;
}

.personal-stats {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.stat-card {
  margin: 0;
}

.stat-card:hover,
.stat-card:focus-within {
  border-color: var(--color-primary);
}

.stat-link {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 112px;
  padding: 12px 14px;
  border-radius: inherit;
  color: var(--color-ink);
  text-decoration: none;
}

.stat-link:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.stat-value {
  font-family: var(--font-mono);
  font-size: 26px;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.stat-value--time {
  font-size: 14px;
}

.stat-detail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.stat-detail-value,
.table-time,
.table-latency,
.token-lines {
  font-family: var(--font-mono);
  font-size: 12px;
}

.table-time,
.table-latency,
.token-lines {
  white-space: nowrap;
}

.table-ellipsis {
  display: block;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 1000px) {
  .personal-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 520px) {
  .summary-grid,
  .personal-stats { grid-template-columns: minmax(0, 1fr); }
}

@media (prefers-reduced-motion: no-preference) {
  .spin { animation: spin 0.9s linear infinite; }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
