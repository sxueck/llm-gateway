<template>
  <Panel :title="t('userDashboard.quotas.title')" flush>
    <template #badge>
      <Tag severity="secondary" :value="t('userDashboard.quotas.unitTokens')" />
    </template>
    <Message v-if="error" severity="error" :closable="false" class="balance-message">
      <div class="balance-error">
        <span>{{ t('userDashboard.quotas.loadFailed') }}</span>
        <Button size="small" variant="text" severity="secondary" @click="emit('retry')">
          {{ t('virtualKeys.quotas.retry') }}
        </Button>
      </div>
    </Message>
    <div v-else-if="loading" class="balance-state" role="status" :aria-label="t('common.loading')">
      <Skeleton height="5rem" />
    </div>
    <Empty v-else-if="!groups.length" :description="t('myKeys.empty')" class="balance-state" />
    <Tabs v-else v-model:value="activeKey" scrollable>
      <TabList :aria-label="t('virtualKeys.quotas.singleKeyLabel')">
        <Tab v-for="group in groups" :key="group.id" :value="group.id" class="balance-tab">
          <span class="balance-tab-name" :title="group.name">{{ group.name }}</span>
          <Tag v-if="sharedKeyIds?.has(group.id)" severity="warn" :value="t('myKeys.scopeShared')" />
          <Tag v-if="!group.enabled" severity="secondary" :value="t('virtualKeys.filterDisabled')" />
        </Tab>
      </TabList>
      <TabPanels class="balance-panels">
        <TabPanel v-for="group in groups" :key="group.id" :value="group.id">
          <table class="balance-table" :aria-label="t('userDashboard.quotas.title')">
            <thead>
              <tr>
                <th scope="col" class="balance-model-column">{{ t('apiRequests.model') }}</th>
                <th v-for="{ key, label } in periods" :key="key" scope="col">{{ label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="model in group.models" :key="model.model ?? group.id">
                <th scope="row" class="balance-model">{{ model.model ?? t('userDashboard.quotas.allAvailableModels') }}</th>
                <td v-for="{ key, label, balance, percent } in windowsOf(model)" :key="key">
                  <template v-if="balance">
                    <div class="balance-usage">
                      <strong
                        v-if="balance.remainingTokens !== null"
                        class="balance-amount"
                        :class="{ 'balance-amount--exhausted': balance.remainingTokens === 0 }"
                      >{{ n(balance.remainingTokens) }}</strong>
                      <span v-else>{{ t('userDashboard.quotas.balanceHidden') }}</span>
                      <small>{{ t('userDashboard.quotas.limit', { count: n(balance.limitTokens) }) }}</small>
                    </div>
                    <div v-if="balance.remainingTokens !== null && percent !== null" class="balance-meter">
                      <ProgressBar
                        :value="percent"
                        :show-value="false"
                        :aria-label="label"
                        :aria-valuetext="`${n(balance.remainingTokens)} / ${n(balance.limitTokens)} Token`"
                        class="balance-progress"
                        :class="{ 'balance-progress--low': percent <= 20 }"
                      />
                      <span
                        class="balance-percent"
                        :class="{ 'balance-percent--exhausted': balance.remainingTokens === 0 }"
                      >{{ formatPercentage(percent) }}%</span>
                    </div>
                  </template>
                  <Tag v-else severity="secondary" :value="t('userDashboard.quotas.unlimited')" />
                </td>
              </tr>
            </tbody>
          </table>
        </TabPanel>
      </TabPanels>
    </Tabs>
  </Panel>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Message from 'primevue/message'
import ProgressBar from 'primevue/progressbar'
import Skeleton from 'primevue/skeleton'
import Tabs from 'primevue/tabs'
import Tab from 'primevue/tab'
import TabList from 'primevue/tablist'
import TabPanel from 'primevue/tabpanel'
import TabPanels from 'primevue/tabpanels'
import Tag from 'primevue/tag'
import type { MyQuotaBalance } from '@/api/me'
import { formatPercentage } from '@/utils/format'
import Panel from '@/components/ui/Panel.vue'
import { Empty } from '@/components/ui/empty'

const props = defineProps<{
  balances: MyQuotaBalance[]
  loading: boolean
  error: boolean
  sharedKeyIds?: ReadonlySet<string>
}>()
const emit = defineEmits<{ retry: [] }>()
const { t, n } = useI18n()
const activeKey = ref<string | number>('')
const hasLimit = (model: MyQuotaBalance) => model.daily !== null || model.weekly !== null
const groups = computed(() => {
  const byKey = new Map<string, { id: string; name: string; enabled: boolean; models: MyQuotaBalance[] }>()
  for (const item of props.balances) {
    let group = byKey.get(item.virtualKeyId)
    if (!group) {
      group = { id: item.virtualKeyId, name: item.virtualKeyName, enabled: item.enabled, models: [] }
      byKey.set(group.id, group)
    }
    group.models.push(item)
  }
  const views = [...byKey.values()]
  for (const view of views) view.models.sort((a, b) => Number(hasLimit(b)) - Number(hasLimit(a)))
  return views.sort((a, b) => Number(hasLimit(b.models[0])) - Number(hasLimit(a.models[0])))
})
watch(groups, (views) => {
  if (views.length && !views.some(view => view.id === activeKey.value)) activeKey.value = views[0].id
}, { immediate: true })

const periods = computed(() => [
  { key: 'daily', label: t('userDashboard.quotas.daily') },
  { key: 'weekly', label: t('userDashboard.quotas.weekly') },
] as const)

function windowsOf(model: MyQuotaBalance) {
  return periods.value.map(period => {
    const balance = model[period.key]
    const percent = balance && balance.remainingTokens !== null && balance.limitTokens > 0
      ? Math.min(100, Math.max(0, balance.remainingTokens / balance.limitTokens * 100))
      : null
    return { ...period, balance, percent }
  })
}
</script>

<style scoped>
.balance-message { margin: 0 14px 14px; }
.balance-state { padding: 0 14px 14px; }

.balance-error,
.balance-tab {
  display: flex;
  align-items: center;
  gap: 6px;
}

.balance-error { flex-wrap: wrap; }

.balance-tab-name {
  max-width: 14rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.balance-panels { padding: 0; }

.balance-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.balance-table th,
.balance-table td {
  padding: 8px 14px;
  text-align: start;
}

.balance-table thead th {
  background: var(--color-bg-subtle);
  color: var(--color-muted);
  font-size: 12px;
  font-weight: 500;
}

.balance-model-column { width: 30%; }

.balance-table tbody tr {
  height: 60px;
  border-top: 1px solid var(--color-line);
}

.balance-model { color: var(--color-ink); font-weight: 500; }
.balance-usage {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 8px;
}

.balance-usage small { color: var(--color-muted); font-size: 12px; }
.balance-amount { font-variant-numeric: tabular-nums; }
.balance-amount--exhausted { color: var(--color-error); }
.balance-meter {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  max-width: 220px;
  margin-top: 2px;
}

.balance-percent {
  min-width: 5ch;
  color: var(--color-muted);
  font-size: 12px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  text-align: end;
  white-space: nowrap;
}

.balance-percent--exhausted {
  color: var(--color-error);
  font-weight: 600;
}

.balance-progress { height: 5px; }
.balance-progress--low { --p-progressbar-value-background: var(--color-warning); }

@media (max-width: 520px) {
  .balance-table th,
  .balance-table td { padding: 5px 8px; }
  .balance-table tbody tr { height: 64px; }
  .balance-usage { flex-direction: column; }
}
</style>
