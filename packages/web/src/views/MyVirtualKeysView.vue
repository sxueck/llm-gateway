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
        paginator
        removable-sort
        :rows-per-page-options="[10, 20, 50]"
        :page-link-size="3"
        paginator-template="PrevPageLink PageLinks NextPageLink RowsPerPageDropdown CurrentPageReport"
        :current-page-report-template="t('common.totalCount', { count: '{totalRecords}' })"
        data-key="id"
        size="small"
        table-style="min-width: 48rem"
        :pt="{
          tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('myKeys.title') },
          pcPaginator: {
            pcRowPerPageDropdown: { label: { 'aria-label': t('models.itemsPerPage') } }
          }
        }"
      >
        <template #loadingicon><LoaderCircle class="spin" :size="24" aria-hidden="true" /></template>
        <template #empty>{{ t('common.noData') }}</template>
        <Column :header="t('virtualKeys.colName')" field="name" sortable>
          <template #body="{ data }">
            <Button variant="link" size="small" class="key-name" :title="data.name" @click="openDrawer(data)">{{ data.name }}</Button>
          </template>
        </Column>
        <Column :header="t('virtualKeys.colKeyValue')" field="keyValue">
          <template #body="{ data }"><code class="key-mono">{{ maskedKey(data.keyValue) }}</code></template>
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
      class="key-drawer"
      :aria-label="t('virtualKeys.drawerTitle')"
      :close-button-props="{ 'aria-label': t('common.close') }"
    >
      <div v-if="drawerKey">
        <Panel :title="t('virtualKeys.sectionBasic')">
          <DescriptionList single>
            <DescriptionItem :label="t('virtualKeys.keyName')" :value="drawerKey.name" />
            <DescriptionItem :label="t('virtualKeys.fieldKeyValue')"><code class="key-mono">{{ drawerKey.keyValue }}</code></DescriptionItem>
            <DescriptionItem :label="t('virtualKeys.colStatus')" :value="drawerKey.enabled ? t('virtualKeys.filterEnabled') : t('virtualKeys.filterDisabled')" />
            <DescriptionItem :label="t('virtualKeys.fieldRateLimit')" :value="drawerKey.rateLimit ? t('virtualKeys.rateLimitPerMin', { n: drawerKey.rateLimit }) : '-'" />
          </DescriptionList>
        </Panel>
        <Panel :title="t('virtualKeys.sectionModels')">
          <div class="model-chips">
            <Tag v-for="id in drawerModelIds" :key="id" :value="id" severity="secondary" />
            <span v-if="!drawerModelIds.length">-</span>
          </div>
        </Panel>
        <Panel :title="t('virtualKeys.sectionMeta')">
          <DescriptionList single>
            <DescriptionItem :label="t('virtualKeys.fieldCreatedAt')" :value="formatDateTime(drawerKey.createdAt)" />
            <DescriptionItem :label="t('virtualKeys.fieldUpdatedAt')" :value="formatDateTime(drawerKey.updatedAt)" />
          </DescriptionList>
        </Panel>
        <Button size="small" variant="outlined" @click="goToRequests(drawerKey.id)">
          <ExternalLink :size="14" aria-hidden="true" />
          {{ t('virtualKeys.viewRequests') }}
        </Button>
      </div>
    </Drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Drawer from 'primevue/drawer'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Tag from 'primevue/tag'
import { ExternalLink, LoaderCircle, RefreshCw, X } from 'lucide-vue-next'
import { meApi } from '@/api/me'
import type { VirtualKey } from '@/types'
import { formatDateTime } from '@/utils/date'
import { collectBoundModelIds, filterVirtualKeys } from '@/utils/virtual-key-helpers'
import type { VirtualKeyEnabledFilter } from '@/utils/virtual-key-helpers'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import DescriptionItem from '@/components/ui/DescriptionItem.vue'
import DescriptionList from '@/components/ui/DescriptionList.vue'
import { useNotify } from '@/composables/useNotify'

const notify = useNotify()
const router = useRouter()
const { t } = useI18n()

const loading = ref(false)
const virtualKeys = ref<VirtualKey[]>([])
const searchText = ref('')
const enabledFilter = ref<VirtualKeyEnabledFilter>('all')
const first = ref(0)
const rows = ref(10)

// 只读视图：/api/me 只规划了 GET，签发/轮换/启停都属于管理员操作
async function load() {
  loading.value = true
  try {
    const response = await meApi.getVirtualKeys()
    virtualKeys.value = response.virtualKeys
  } catch (error: any) {
    notify.error(error?.message || t('myKeys.loadFailed'))
  } finally {
    loading.value = false
  }
}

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

const showDrawer = ref(false)
// 抽屉实时解析 store 数据：并发刷新/外部删除会同步反映，而不是展示过期快照
const drawerKeyId = ref<string | null>(null)
const drawerKey = computed(
  () => virtualKeys.value.find((key) => key.id === drawerKeyId.value) ?? null,
)

function openDrawer(row: VirtualKey) {
  drawerKeyId.value = row.id
  showDrawer.value = true
}

watch(drawerKey, (key) => {
  if (!key && showDrawer.value) showDrawer.value = false
})

function goToRequests(virtualKeyId: string) {
  router.push({ path: '/me/api-requests', query: { virtualKeyId } })
}

// Keep raw model IDs; looking up model names requires the admin API.
const modelIdsByKey = computed(() =>
  new Map(virtualKeys.value.map((key) => [key.id, collectBoundModelIds(key)])),
)

const drawerModelIds = computed(() => drawerKey.value ? modelIdsByKey.value.get(drawerKey.value.id) ?? [] : [])

function modelIdsOf(key: VirtualKey) {
  return modelIdsByKey.value.get(key.id) ?? []
}

// Keep already-masked API values intact; never render a full key in the list.
function maskedKey(value: string) {
  if (/^\*{3}(?:[\w-]{4})?$/.test(value)) return value
  return value.length <= 8 ? '***' : `***${value.slice(-4)}`
}

onMounted(load)
</script>

<style scoped>
.my-virtual-keys-view {
  max-width: 1400px;
  min-width: 0;
  margin: 0 auto;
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

.model-chips {
  flex-wrap: wrap;
  gap: 4px;
}

.model-chips :deep(.p-tag) {
  max-width: 14rem;
  overflow-wrap: anywhere;
}

.key-name {
  display: inline-block;
  max-width: 12rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.key-mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.key-drawer.p-drawer {
  width: min(30rem, 100vw);
}

@media (max-width: 480px) {
  .key-table-panel :deep(.p-paginator-content) {
    flex-wrap: wrap;
    justify-content: center;
  }

  .search-field {
    flex-basis: 100%;
  }
}
</style>
