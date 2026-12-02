<template>
  <div class="my-virtual-keys-view">
    <PageHeader eyebrow="ACCESS" :title="t('myKeys.title')" :subtitle="t('myKeys.subtitle')">
      <template #actions>
        <Button severity="secondary" variant="outlined" size="small" :disabled="loading" @click="load">
          <LoaderCircle v-if="loading" class="spin" :size="14" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
      </template>
    </PageHeader>

    <Message v-if="loadError" severity="error" class="load-error">
      <strong>{{ t('myKeys.loadFailed') }}</strong>
      <div class="load-error-detail">{{ loadError }}</div>
    </Message>

    <Panel flush class="key-table-panel">
      <div class="table-toolbar">
        <div class="search-field">
          <InputText v-model="searchText" size="small" :placeholder="t('common.searchPlaceholder')" :aria-label="t('common.search')" />
          <Button v-if="searchText" icon-only variant="text" severity="secondary" size="small" :aria-label="t('common.clear')" @click="searchText = ''">
            <X :size="14" aria-hidden="true" />
          </Button>
        </div>
        <Select v-model="enabledFilter" :options="enabledOptions" option-label="label" option-value="value" size="small" :aria-label="t('virtualKeys.colStatus')" />
      </div>

      <DataTable
        v-model:first="first"
        v-model:rows="rows"
        :value="filteredKeys"
        :loading="loading"
        :paginator="filteredKeys.length > 10"
        removable-sort
        :rows-per-page-options="[10, 20, 50]"
        :page-link-size="3"
        paginator-template="PrevPageLink PageLinks NextPageLink RowsPerPageDropdown CurrentPageReport"
        :current-page-report-template="t('common.totalCount', { count: '{totalRecords}' })"
        data-key="id"
        size="small"
        table-style="min-width: 52rem"
        :pt="{
          tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('myKeys.title') },
          pcPaginator: {
            pcRowPerPageDropdown: { label: { 'aria-label': t('models.itemsPerPage') } }
          }
        }"
      >
        <template #loadingicon><LoaderCircle class="spin" :size="24" aria-hidden="true" /></template>
        <template #empty>
          <Empty
            v-if="!loading && !loadError && !virtualKeys.length"
            :description="t('myKeys.empty')"
            class="table-empty"
          >
            <template #extra>
              <p class="empty-contact">{{ t('myKeys.contactAdmin') }}</p>
            </template>
          </Empty>
          <span v-else-if="!loading">{{ t('common.noData') }}</span>
        </template>
        <Column :header="t('virtualKeys.colName')" field="name" sortable>
          <template #body="{ data }">
            <div class="key-name-cell">
              <Button
                variant="text"
                size="small"
                class="key-name"
                :title="data.name"
                :aria-label="t('myKeys.openDetails', { name: data.name })"
                aria-haspopup="dialog"
                @click="openDrawer(data)"
              >
                <span class="key-name-text">{{ data.name }}</span>
                <ChevronRight :size="14" class="key-chevron" aria-hidden="true" />
              </Button>
              <Tag v-if="data.disableLogging" severity="secondary" :value="t('myKeys.loggingOff')" :title="t('myKeys.loggingOffHint')" />
            </div>
          </template>
        </Column>
        <Column :header="t('virtualKeys.colKeyValue')" field="keyValue">
          <template #body="{ data }">
            <span class="masked-key">
              <LockKeyhole :size="12" aria-hidden="true" />
              <code class="key-mono">{{ maskedKey(data.keyValue) }}</code>
            </span>
          </template>
        </Column>
        <Column :header="t('virtualKeys.colModels')">
          <template #body="{ data }">
            <div v-if="modelIdsOf(data).length" class="model-chips">
              <Tag v-for="id in modelIdsOf(data).slice(0, 2)" :key="id" :value="id" severity="secondary" />
              <Tag v-if="modelIdsOf(data).length > 2" severity="secondary" :value="t('virtualKeys.modelsMore', { n: modelIdsOf(data).length - 2 })" />
            </div>
            <template v-else>-</template>
          </template>
        </Column>
        <Column :header="t('myKeys.colScope')" field="historyScope">
          <template #body="{ data }">
            <Tag
              :severity="isShared(data) ? 'warn' : 'secondary'"
              :value="scopeLabel(data)"
              :title="scopeHint(data)"
            />
          </template>
        </Column>
        <Column :header="t('virtualKeys.colStatus')" field="enabled">
          <template #body="{ data }">
            <Tag :severity="data.enabled ? 'success' : 'secondary'" :value="data.enabled ? t('virtualKeys.filterEnabled') : t('virtualKeys.filterDisabled')" />
          </template>
        </Column>
        <Column :header="t('virtualKeys.fieldCreatedAt')" field="createdAt" sortable>
          <template #body="{ data }">{{ formatDateTime(data.createdAt) }}</template>
        </Column>
      </DataTable>
    </Panel>

    <Drawer
      v-model:visible="showDrawer"
      :header="t('virtualKeys.drawerTitle')"
      position="right"
      :style="{ width: 'min(34rem, 100vw)' }"
      :aria-label="t('virtualKeys.drawerTitle')"
      :close-button-props="{ 'aria-label': t('common.close') }"
    >
      <div v-if="drawerKey">
        <Panel :title="t('virtualKeys.sectionBasic')">
          <DescriptionList single>
            <DescriptionItem :label="t('virtualKeys.keyName')" :value="drawerKey.name" />
            <DescriptionItem :label="t('virtualKeys.fieldKeyValue')">
              <div class="key-value">
                <code class="key-mono">{{ drawerKey.keyValue }}</code>
                <Button size="small" variant="text" severity="secondary" @click="copyKey">
                  <Copy :size="14" aria-hidden="true" />
                  {{ t('myKeys.copyKey') }}
                </Button>
              </div>
            </DescriptionItem>
            <DescriptionItem :label="t('myKeys.colScope')">
              <Tag :severity="isShared(drawerKey) ? 'warn' : 'secondary'" :value="scopeLabel(drawerKey)" />
              <span v-if="isShared(drawerKey) || !drawerKey.disableLogging" class="field-hint">{{ scopeHint(drawerKey) }}</span>
            </DescriptionItem>
            <DescriptionItem :label="t('virtualKeys.colStatus')" :value="drawerKey.enabled ? t('virtualKeys.filterEnabled') : t('virtualKeys.filterDisabled')" />
            <DescriptionItem
              :label="t('myKeys.loggingOffField')"
              :value="drawerKey.disableLogging ? t('myKeys.loggingOffValue') : t('myKeys.loggingOn')"
            />
            <DescriptionItem :label="t('virtualKeys.fieldRateLimit')" :value="drawerKey.rateLimit ? t('virtualKeys.rateLimitPerMin', { n: drawerKey.rateLimit }) : '-'" />
          </DescriptionList>
        </Panel>
        <Panel :title="t('virtualKeys.sectionModels')">
          <div class="model-chips">
            <Tag v-for="id in drawerModelIds" :key="id" :value="id" severity="secondary" />
            <span v-if="!drawerModelIds.length">-</span>
          </div>
        </Panel>
        <Panel :title="t('virtualKeys.quotas.title')">
          <DataTable v-if="drawerKey.modelQuotas?.length" :value="drawerKey.modelQuotas" data-key="model" size="small">
            <Column :header="t('virtualKeys.quotas.colModel')" field="model">
              <template #body="{ data }"><span class="quota-model">{{ data.model }}</span></template>
            </Column>
            <Column :header="t('virtualKeys.quotas.periodDaily')">
              <template #body="{ data }"><span class="quota-limit">{{ formatQuotaLimit(data.limitMillions) }}</span></template>
            </Column>
            <Column :header="t('virtualKeys.quotas.periodWeekly')">
              <template #body="{ data }"><span class="quota-limit">{{ formatQuotaLimit(data.weeklyLimitMillions) }}</span></template>
            </Column>
          </DataTable>
          <p v-else class="field-hint quota-empty">{{ t('myKeys.noModelQuotas') }}</p>
        </Panel>
        <Panel :title="t('virtualKeys.sectionMeta')">
          <DescriptionList single>
            <DescriptionItem :label="t('virtualKeys.fieldCreatedAt')" :value="formatDateTime(drawerKey.createdAt)" />
            <DescriptionItem :label="t('virtualKeys.fieldUpdatedAt')" :value="formatDateTime(drawerKey.updatedAt)" />
          </DescriptionList>
        </Panel>
        <div class="drawer-actions">
          <Button v-if="isShared(drawerKey)" size="small" variant="outlined" @click="goToDashboard">
            <ExternalLink :size="14" aria-hidden="true" />
            {{ t('myKeys.goToDashboard') }}
          </Button>
          <Button v-else-if="!drawerKey.disableLogging" size="small" variant="outlined" @click="goToRequests(drawerKey.id)">
            <ExternalLink :size="14" aria-hidden="true" />
            {{ t('myKeys.viewRequests') }}
          </Button>
        </div>
      </div>
    </Drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Drawer from 'primevue/drawer'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Select from 'primevue/select'
import Tag from 'primevue/tag'
import { ChevronRight, Copy, ExternalLink, LoaderCircle, LockKeyhole, RefreshCw, X } from 'lucide-vue-next'
import { meApi } from '@/api/me'
import type { MyVirtualKey } from '@/api/me'
import { formatDateTime } from '@/utils/date'
import { copyToClipboard } from '@/utils/common'
import { collectBoundModelIds, filterVirtualKeys } from '@/utils/virtual-key-helpers'
import type { VirtualKeyEnabledFilter } from '@/utils/virtual-key-helpers'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import { Empty } from '@/components/ui/empty'
import DescriptionItem from '@/components/ui/DescriptionItem.vue'
import DescriptionList from '@/components/ui/DescriptionList.vue'
import { useNotify } from '@/composables/useNotify'

const notify = useNotify()
const router = useRouter()
const route = useRoute()
const { t, n } = useI18n()

const loading = ref(false)
const loadError = ref<string | null>(null)
const virtualKeys = ref<MyVirtualKey[]>([])
const searchText = ref('')
const enabledFilter = ref<VirtualKeyEnabledFilter>('all')
const first = ref(0)
const rows = ref(10)

let loadRequestId = 0

// 只读视图：/api/me 只规划了 GET，签发/轮换/启停都属于管理员操作
async function load() {
  const requestId = ++loadRequestId
  loading.value = true
  loadError.value = null
  try {
    const response = await meApi.getVirtualKeys()
    if (requestId !== loadRequestId) return
    virtualKeys.value = response.virtualKeys
  } catch (error: any) {
    if (requestId !== loadRequestId) return
    // 加载失败就清掉旧列表：不能把上一个账号或过期绑定当成当前状态展示
    virtualKeys.value = []
    loadError.value = error?.message || t('myKeys.loadFailed')
  } finally {
    if (requestId === loadRequestId) loading.value = false
  }
}

onBeforeUnmount(() => {
  loadRequestId++
})

const enabledOptions = computed(() => [
  { label: t('virtualKeys.filterAll'), value: 'all' },
  { label: t('virtualKeys.filterEnabled'), value: 'enabled' },
  { label: t('virtualKeys.filterDisabled'), value: 'disabled' },
])

watch([searchText, enabledFilter], () => {
  // 过滤后保留旧页码可能落在空页上
  first.value = 0
})

const filteredKeys = computed(() =>
  filterVirtualKeys(virtualKeys.value, {
    search: searchText.value,
    enabled: enabledFilter.value,
  }),
)

watch(rows, () => { first.value = 0 })
watch(filteredKeys, (keys) => {
  const lastFirst = Math.max(0, Math.ceil(keys.length / rows.value) - 1) * rows.value
  first.value = Math.min(first.value, lastFirst)
})

function isShared(key: MyVirtualKey) {
  return key.historyScope !== 'personal'
}

function scopeLabel(key: MyVirtualKey) {
  return isShared(key) ? t('myKeys.scopeShared') : t('myKeys.scopePersonal')
}

function scopeHint(key: MyVirtualKey) {
  return isShared(key) ? t('myKeys.scopeSharedHint') : t('myKeys.scopePersonalHint')
}

const showDrawer = ref(false)
// 抽屉实时解析 store 数据：并发刷新/外部删除会同步反映，而不是展示过期快照
const drawerKeyId = ref<string | null>(null)
const drawerKey = computed(
  () => virtualKeys.value.find((key) => key.id === drawerKeyId.value) ?? null,
)

function openDrawer(row: MyVirtualKey) {
  drawerKeyId.value = row.id
  showDrawer.value = true
}

watch(drawerKey, (key) => {
  if (!key && showDrawer.value) showDrawer.value = false
})

async function copyKey() {
  if (!drawerKey.value) return
  try {
    await copyToClipboard(drawerKey.value.keyValue)
    notify.success(t('messages.copied'))
  } catch {
    notify.error(t('messages.copyFailed'))
  }
}

function goToRequests(virtualKeyId: string) {
  router.push({ path: '/me/api-requests', query: { virtualKeyId } })
}

function goToDashboard() {
  router.push('/dashboard')
}

// Keep raw model IDs; looking up model names requires the admin API.
const modelIdsByKey = computed(() =>
  new Map(virtualKeys.value.map((key) => [key.id, collectBoundModelIds(key)])),
)

const drawerModelIds = computed(() => drawerKey.value ? modelIdsByKey.value.get(drawerKey.value.id) ?? [] : [])

function modelIdsOf(key: MyVirtualKey) {
  return modelIdsByKey.value.get(key.id) ?? []
}

function formatQuotaLimit(millions: number | null) {
  return millions && millions > 0
    ? n(Math.round(millions * 1_000_000))
    : t('myKeys.quotaNotSet')
}

// Keep already-masked API values intact; never render a full key in the list.
function maskedKey(value: string) {
  if (/^\*{3}(?:[\w-]{4})?$/.test(value)) return value
  return value.length <= 8 ? '***' : `***${value.slice(-4)}`
}

onMounted(() => {
  // 「密钥直达」：请求详情带着密钥名过来时直接落到这一把
  const q = route.query.q
  if (typeof q === 'string' && q) searchText.value = q
  void load()
})
</script>

<style scoped>
.my-virtual-keys-view {
  max-width: 1400px;
  min-width: 0;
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

.key-table-panel {
  overflow: hidden;
}

.table-toolbar,
.search-field,
.model-chips {
  display: flex;
  align-items: center;
  gap: 8px;
}

.table-toolbar {
  padding: 12px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--color-line);
}

.search-field {
  flex: 0 1 17rem;
  min-width: 0;
}

.search-field :deep(input) {
  flex: 1;
  min-width: 0;
}

.key-table-panel :deep(.p-datatable-table-container:focus-visible) {
  outline-offset: -2px;
}

.key-table-panel :deep(.p-paginator-content) {
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px 8px;
}

.table-empty {
  padding: 32px 14px;
}

.empty-contact {
  margin: 0;
  max-width: 36rem;
  color: var(--color-muted);
  font-size: 12px;
  line-height: 1.6;
}

.model-chips {
  flex-wrap: wrap;
  gap: 4px;
}

.model-chips :deep(.p-tag) {
  max-width: 14rem;
  overflow-wrap: anywhere;
}

.key-name-cell {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.key-name {
  max-width: 15rem;
  text-align: start;
}

.key-name-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.key-chevron {
  flex: none;
}

.masked-key {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  color: var(--color-muted);
  white-space: nowrap;
}

.key-mono {
  font-family: var(--font-mono);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.key-value {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.field-hint {
  display: block;
  margin-top: 4px;
  color: var(--color-muted);
  font-size: 12px;
  line-height: 1.6;
}

.drawer-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.quota-model,
.quota-limit {
  overflow-wrap: anywhere;
}

.quota-limit {
  font-variant-numeric: tabular-nums;
}

.quota-empty {
  margin: 0;
}

@media (max-width: 480px) {
  .search-field {
    flex-basis: 100%;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .spin { animation: my-keys-spin 0.9s linear infinite; }
}

@keyframes my-keys-spin {
  to { transform: rotate(360deg); }
}
</style>
