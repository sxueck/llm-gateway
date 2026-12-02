<template>
  <div class="dashboard-view">
    <PageHeader eyebrow="OVERVIEW" :title="t('userDashboard.title')" :subtitle="t('userDashboard.subtitle')">
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading" @click="load">
          <LoaderCircle v-if="loading" :size="14" class="dashboard-spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          <span>{{ t('common.refresh') }}</span>
        </Button>
      </template>
    </PageHeader>

    <Message v-if="loadError" severity="error">
      <strong>{{ t('userDashboard.loadFailed') }}</strong>
      <div class="user-load-error-detail">{{ loadError }}</div>
    </Message>

    <StatsStrip :aria-label="t('userDashboard.personalSummary')" :aria-busy="loading">
      <div class="dashboard-kpi user-kpi">
        <dt>
          <RouterLink :to="KEYS_ROUTE" class="user-kpi__link">{{ t('userDashboard.keyCount') }}</RouterLink>
        </dt>
        <dd class="dashboard-kpi__value">
          <Skeleton v-if="loading" width="4.5rem" height="1.5rem" />
          <span v-else>{{ formatNumber(keyTotal) }}</span>
        </dd>
        <dd class="user-kpi__detail">
          <template v-if="loading"><Skeleton width="60%" /></template>
          <template v-else>
            <span>{{ t('common.enabledKeys') }}: {{ formatNumber(enabledKeyTotal) }}</span>
            <template v-if="sharedKeys.length">
              <span class="user-kpi__sep" aria-hidden="true">·</span>
              <span>{{ t('userDashboard.sharedKeyCount', { count: formatNumber(sharedKeys.length) }) }}</span>
            </template>
          </template>
        </dd>
      </div>

      <div v-for="card in windowCards" :key="card.key" class="dashboard-kpi user-kpi">
        <dt>
          <RouterLink :to="card.to" class="user-kpi__link">{{ card.label }}</RouterLink>
        </dt>
        <dd class="dashboard-kpi__value">
          <Skeleton v-if="loading" width="4.5rem" height="1.5rem" />
          <span v-else>{{ card.total }}</span>
        </dd>
        <dd class="user-kpi__detail">
          <template v-if="loading"><Skeleton width="70%" /></template>
          <template v-else>
            <RouterLink
              :to="card.failedTo"
              class="user-kpi__drill"
              :class="{ 'user-kpi__drill--failed': card.hasFailures }"
            >
              {{ card.failedLabel }}
            </RouterLink>
            <span class="user-kpi__sep" aria-hidden="true">·</span>
            <span>{{ card.tokensLabel }}</span>
          </template>
        </dd>
      </div>

      <div class="dashboard-kpi user-kpi">
        <dt>
          <RouterLink :to="REQUESTS_ROUTE" class="user-kpi__link">{{ t('userDashboard.lastRequest') }}</RouterLink>
        </dt>
        <dd class="dashboard-kpi__value user-kpi__value--time">
          <Skeleton v-if="loading" width="60%" height="1.25rem" />
          <span v-else>{{ lastRequestLabel }}</span>
        </dd>
        <dd v-if="loading || latestRequestMeta" class="user-kpi__detail">
          <Skeleton v-if="loading" width="55%" />
          <span v-else>{{ latestRequestMeta }}</span>
        </dd>
      </div>
    </StatsStrip>

    <UserQuotaBalancesPanel
      :balances="quotaBalances"
      :loading="quotaLoading"
      :error="quotaError"
      :shared-key-ids="sharedKeyIds"
      @retry="loadQuotaBalances"
    />

    <DashboardModelDistribution
      v-if="loading || stats?.usage"
      :title="t('userDashboard.modelUsage7d')"
      :model-stats="userModelStats"
      :cost-stats="null"
      :metric="modelMetric"
      :available-views="['usage', 'detail']"
      :show-provider="false"
      usage-chart="donut"
      storage-key="llm-gateway.userDashboard.modelDistributionView"
      :loading="loading"
    >
      <template #actions-prefix>
        <SelectButton
          v-model="modelMetric"
          :options="modelMetricOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          :disabled="loading"
          :aria-label="t('dashboard.trendMetric')"
          size="small"
        />
      </template>
    </DashboardModelDistribution>

    <DashboardFailedRequests
      v-if="stats && stats.last7d.failedRequests > 0"
      :start-time="stats.startTime7d"
      :end-time="stats.endTime"
      :fetcher="fetchMyFailedRequests"
      :view-all-route="requestsRoute(stats.startTime7d, stats.endTime, 'error')"
      :show-provider="false"
      :show-error-message="false"
    />

    <Panel v-if="showShared" :title="t('userDashboard.sharedSummary')">
      <template #badge>
        <Tag severity="warn" :value="t('myKeys.scopeShared')" />
      </template>
      <template #actions>
        <RouterLink :to="KEYS_ROUTE" class="dashboard-link">
          <span>{{ t('myRequests.goToKeys') }}</span>
          <ArrowUpRight :size="13" aria-hidden="true" />
        </RouterLink>
      </template>
      <div class="dashboard-metrics dashboard-metrics--3">
        <dl class="dashboard-metric">
          <dt>{{ t('dashboard.totalRequests') }}</dt>
          <dd class="dashboard-metric__value">{{ formatNumber(sharedUsage.totalRequests) }}</dd>
        </dl>
        <dl class="dashboard-metric">
          <dt>{{ t('common.failed') }}</dt>
          <dd
            class="dashboard-metric__value"
            :class="{ 'dashboard-kpi__value--error': sharedUsage.failedRequests > 0 }"
          >
            {{ formatNumber(sharedUsage.failedRequests) }}
          </dd>
        </dl>
        <dl class="dashboard-metric">
          <dt>{{ t('dashboard.tokenConsumption') }}</dt>
          <dd class="dashboard-metric__value">{{ formatTokenNumber(sharedUsage.totalTokens) }}</dd>
        </dl>
      </div>
      <p class="user-shared-note">{{ t('userDashboard.sharedSummaryHint') }}</p>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import Button from 'primevue/button'
import Message from 'primevue/message'
import SelectButton from 'primevue/selectbutton'
import Skeleton from 'primevue/skeleton'
import Tag from 'primevue/tag'
import { ArrowUpRight, LoaderCircle, RefreshCw } from 'lucide-vue-next'
import type { ModelStat } from '@/api/config'
import { meApi } from '@/api/me'
import type { MyApiRequest, MyQuotaBalance, MyStats, MyVirtualKey } from '@/api/me'
import { formatNumber, formatTokenNumber } from '@/utils/format'
import { formatTimestamp } from '@/utils/common'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import StatsStrip from '@/components/ui/StatsStrip.vue'
import DashboardFailedRequests from '@/components/dashboard/DashboardFailedRequests.vue'
import DashboardModelDistribution from '@/components/dashboard/DashboardModelDistribution.vue'
import type { ModelDistributionMetric } from '@/components/dashboard/model-distribution'
import UserQuotaBalancesPanel from '@/components/dashboard/UserQuotaBalancesPanel.vue'

/**
 * 普通用户概览：数据只来自 /api/me/*。全站统计（/api/dashboard/stats）与
 * 管理端请求明细对普通用户是 403，这里不再请求，也不做本地抽样估算。
 */
const KEYS_ROUTE = '/me/virtual-keys'
const REQUESTS_ROUTE = '/me/api-requests'

const { t } = useI18n()

const loading = ref(true)
const loadError = ref<string | null>(null)
const stats = ref<MyStats | null>(null)
const virtualKeys = ref<MyVirtualKey[]>([])
const latestRequest = ref<MyApiRequest | null>(null)
const modelMetric = ref<ModelDistributionMetric>('tokens')
// 快速连点刷新时，旧一轮的响应不能覆盖新一轮的数据或提前收起加载态
let loadRequestId = 0
const quotaBalances = ref<MyQuotaBalance[]>([])
const quotaLoading = ref(true)
const quotaError = ref(false)
let quotaRequestId = 0

const modelMetricOptions = computed<Array<{ label: string; value: ModelDistributionMetric }>>(() => [
  { label: t('dashboard.requestCount'), value: 'requests' },
  { label: t('dashboard.tokenMetric'), value: 'tokens' },
])

async function loadQuotaBalances() {
  const id = ++quotaRequestId
  quotaLoading.value = true
  quotaError.value = false
  quotaBalances.value = []
  try {
    const { balances } = await meApi.getQuotaBalances()
    if (id !== quotaRequestId) return
    quotaBalances.value = balances
  } catch {
    if (id === quotaRequestId) quotaError.value = true
  } finally {
    if (id === quotaRequestId) quotaLoading.value = false
  }
}

function clearData() {
  stats.value = null
  virtualKeys.value = []
  latestRequest.value = null
}

async function load() {
  void loadQuotaBalances()
  const id = ++loadRequestId
  loading.value = true
  loadError.value = null
  try {
    const [statsRes, keysRes, latestRes] = await Promise.all([
      meApi.getStats(),
      meApi.getVirtualKeys(),
      meApi.getApiRequests({ page: 1, pageSize: 1 }),
    ])
    if (id !== loadRequestId) return
    stats.value = statsRes
    virtualKeys.value = keysRes.virtualKeys
    latestRequest.value = latestRes.data[0] ?? null
  } catch (error: unknown) {
    if (id !== loadRequestId) return
    // 加载失败就清掉上一轮数据：不把过期的密钥与请求当成当前账号的现状展示
    clearData()
    loadError.value = error instanceof Error ? error.message || t('common.error') : String(error ?? t('common.error'))
  } finally {
    if (id === loadRequestId) loading.value = false
  }
}

function fetchMyFailedRequests(params: { page: number; pageSize: number; status: 'error'; startTime: number; endTime: number }) {
  return meApi.getApiRequests(params)
}

const sharedKeys = computed(() => virtualKeys.value.filter(key => key.historyScope === 'shared'))
const sharedKeyIds = computed(() => new Set(sharedKeys.value.map(key => key.id)))
const keyTotal = computed(() => virtualKeys.value.length)
const enabledKeyTotal = computed(() => virtualKeys.value.filter(key => key.enabled).length)

// 共享密钥的 7 天用量单独成块：有共享密钥或共享用量时才展示，零数据的空块没有信息量
const showShared = computed(
  () => sharedKeys.value.length > 0 || (stats.value?.sharedLast7d.totalRequests ?? 0) > 0,
)
const sharedUsage = computed(() => stats.value?.sharedLast7d ?? { totalRequests: 0, failedRequests: 0, totalTokens: 0 })

const userModelStats = computed<ModelStat[]>(() =>
  (stats.value?.usage?.models7d ?? []).map(row => ({
    model: row.model || '—',
    provider_name: '',
    request_count: row.totalRequests,
    total_tokens: row.totalTokens,
    avg_response_time: 0,
  })),
)

// 下钻用服务端给的时间窗，而不是前端重新算 now-24h：保证日志页看到的记录与这里的数字同口径
function requestsRoute(start?: number, end?: number, status?: 'error') {
  const query: Record<string, string> = {}
  if (start && end) {
    query.startTime = String(start)
    query.endTime = String(end)
  }
  if (status) query.status = status
  return { path: REQUESTS_ROUTE, query }
}

const windowCards = computed(() => {
  const current = stats.value
  const windows = [
    { key: '24h', label: t('userDashboard.requests24h'), window: current?.last24h, start: current?.startTime24h },
    { key: '7d', label: t('userDashboard.requests7d'), window: current?.last7d, start: current?.startTime7d },
  ]
  return windows.map(({ key, label, window, start }) => {
    const failed = window?.failedRequests ?? 0
    return {
      key,
      label,
      total: formatNumber(window?.totalRequests ?? 0),
      to: requestsRoute(start, current?.endTime),
      failedTo: requestsRoute(start, current?.endTime, 'error'),
      failedLabel: t('userDashboard.failedWithCount', { count: formatNumber(failed) }),
      tokensLabel: t('userDashboard.tokensWithCount', { count: formatTokenNumber(window?.totalTokens ?? 0) }),
      hasFailures: failed > 0,
    }
  })
})

const lastRequestLabel = computed(() => latestRequest.value?.created_at == null
  ? t('userDashboard.never')
  : formatTimestamp(latestRequest.value.created_at))

const latestRequestMeta = computed(() => {
  if (!latestRequest.value) return ''
  return [latestRequest.value.model, latestRequest.value.virtual_key_name].filter(Boolean).join(' · ')
})

onMounted(load)
onBeforeUnmount(() => {
  loadRequestId++
  quotaRequestId++
})
</script>

<style scoped src="@/styles/dashboard.css"></style>
<style scoped>
.user-load-error-detail {
  margin-top: 4px;
  font-size: 12px;
  overflow-wrap: anywhere;
}

.user-kpi {
  position: relative;
  transition: background-color 0.15s ease;
}

.user-kpi:hover,
.user-kpi:focus-within {
  background: var(--color-bg-subtle);
}

.user-kpi__link {
  color: inherit;
  text-decoration: none;
}

/* 铺满整格可点，下方的失败下钻链接叠在上面单独可点 */
.user-kpi__link::after {
  content: '';
  position: absolute;
  inset: 0;
}

.user-kpi__link:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.user-kpi__value--time {
  font-size: 14px;
  letter-spacing: -0.01em;
}

.user-kpi__detail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  color: var(--color-muted);
  font-size: 12px;
}

.user-kpi__sep {
  color: var(--color-neutral-600);
}

.user-kpi__drill {
  position: relative;
  z-index: 1;
  color: var(--color-ink);
  font-weight: 500;
  text-decoration: none;
  border-bottom: 1px dashed transparent;
}

.user-kpi__drill:hover {
  border-bottom-color: currentColor;
}

.user-kpi__drill:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  border-radius: 2px;
}

.user-kpi__drill--failed {
  color: var(--color-error);
}

.dashboard-metrics--3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.user-shared-note {
  margin: 10px 0 0;
  color: var(--color-muted);
  font-size: 12px;
}

@media (max-width: 520px) {
  .dashboard-metrics--3 {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
