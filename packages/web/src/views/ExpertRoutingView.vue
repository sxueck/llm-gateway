<template>
  <div class="expert-routing-view">
    <PageHeader eyebrow="ROUTING" :title="t('expertRouting.title')" :subtitle="t('expertRouting.subtitle')">
      <template #actions>
        <Button size="small" :disabled="creating" @click="handleCreate">
          <LoaderCircle v-if="creating" :size="14" class="spin" aria-hidden="true" />
          <Plus v-else :size="14" aria-hidden="true" />
          <span>{{ t('expertRouting.create') }}</span>
        </Button>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading" @click="loadConfigs">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          <span>{{ t('common.refresh') }}</span>
        </Button>
      </template>
    </PageHeader>

    <Panel flush>
      <DataTable
        :value="configs"
        :loading="loading"
        data-key="id"
        size="small"
        table-style="min-width: 900px"
        class="routing-table"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('expertRouting.title') } }"
      >
        <Column :header="t('common.name')" style="min-width: 160px">
          <template #body="{ data }">
            <Button size="small" variant="text" class="name-link" @click="goDetail(data.id)">
              <span>{{ data.name }}</span>
            </Button>
          </template>
        </Column>
        <Column :header="t('expertRouting.exposedModel')" style="min-width: 160px">
          <template #body="{ data }">
            <Tag v-if="data.virtualModel" :value="data.virtualModel.name" />
            <span v-else class="cell-muted">{{ t('expertRouting.notExposed') }}</span>
          </template>
        </Column>
        <Column :header="t('expertRouting.tiers')" style="min-width: 170px">
          <template #body="{ data }">
            <div class="tier-ratio">
              <span class="tier-ratio__text">{{ tierSummary(data) }}</span>
              <div v-if="tierTotal(data) > 0" class="tier-ratio__bar" role="img" :aria-label="tierSummary(data)">
                <span
                  v-for="band in BANDS"
                  :key="band"
                  class="tier-ratio__segment"
                  :class="`tier-ratio__segment--${band}`"
                  :style="{ width: segmentWidth(data, band) }"
                  :title="`${t(`expertRouting.band.${band}`)}: ${tierCounts(data)[band]}`"
                />
              </div>
            </div>
          </template>
        </Column>
        <Column :header="t('expertRouting.failOpenStrategy')" style="min-width: 140px">
          <template #body="{ data }">{{ failOpenLabel(data) }}</template>
        </Column>
        <Column :header="t('common.status')" style="min-width: 140px">
          <template #body="{ data }">
            <div class="status">
              <ToggleSwitch
                :model-value="data.enabled"
                :aria-label="`${data.name} · ${t('common.status')}`"
                @update:model-value="(value: boolean) => handleToggleEnabled(data.id, value)"
              />
              <span :class="data.enabled ? 'cell' : 'cell-muted'">
                {{ t(data.enabled ? 'common.enabled' : 'common.disabled') }}
              </span>
            </div>
          </template>
        </Column>
        <Column :header="t('common.actions')" style="min-width: 130px">
          <template #body="{ data }">
            <div class="actions">
              <Button size="small" variant="text" @click="goDetail(data.id)">
                <span>{{ t('common.details') }}</span>
              </Button>
              <Button size="small" variant="text" severity="danger" @click="confirmDelete(data.id)">
                <span>{{ t('common.delete') }}</span>
              </Button>
            </div>
          </template>
        </Column>
        <template #empty>
          <div v-if="!loading" class="empty">
            <span>{{ t('expertRouting.noConfigs') }}</span>
            <Button size="small" @click="handleCreate">
              <Plus :size="14" aria-hidden="true" />
              <span>{{ t('expertRouting.createFirstConfig') }}</span>
            </Button>
          </div>
        </template>
      </DataTable>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Tag from 'primevue/tag'
import ToggleSwitch from 'primevue/toggleswitch'
import { useConfirm } from 'primevue/useconfirm'
import { LoaderCircle, Plus, RefreshCw } from 'lucide-vue-next'
import { expertRoutingApi, type Band, type ExpertRouting, type FailOpenPolicy } from '@/api/expert-routing'
import { useNotify } from '@/composables/useNotify'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import { createDefaultExpertRoutingConfig } from '@/utils/expert-routing'

const { t } = useI18n()
const notify = useNotify()
const confirm = useConfirm()
const router = useRouter()

const configs = ref<ExpertRouting[]>([])
const loading = ref(false)
const creating = ref(false)

const BANDS: Band[] = ['low', 'medium', 'high']
const FAIL_OPEN_LABELS: Record<FailOpenPolicy, string> = {
  fallback: 'expertRouting.failOpenFallback',
  parent: 'expertRouting.failOpenParent',
  error: 'expertRouting.failOpenError',
}

function tierCounts(config: ExpertRouting): Record<Band, number> {
  const counts: Record<Band, number> = { low: 0, medium: 0, high: 0 }
  for (const expert of config.config.experts || []) {
    if (expert.band && counts[expert.band] !== undefined) counts[expert.band] += 1
  }
  return counts
}

function tierTotal(config: ExpertRouting): number {
  const counts = tierCounts(config)
  return counts.low + counts.medium + counts.high
}

function tierSummary(config: ExpertRouting): string {
  const counts = tierCounts(config)
  const summary = BANDS.map((band) => `${t(`expertRouting.band.${band}`)} ${counts[band]}`).join(' · ')
  return tierTotal(config) === 0 ? `${summary} · ${t('expertRouting.noExperts')}` : summary
}

function segmentWidth(config: ExpertRouting, band: Band): string {
  const total = tierTotal(config)
  return total > 0 ? `${(tierCounts(config)[band] / total) * 100}%` : '0%'
}

function failOpenLabel(config: ExpertRouting): string {
  return t(FAIL_OPEN_LABELS[config.config.fail_open ?? 'fallback'])
}

function goDetail(id: string) {
  router.push({ name: 'ExpertRoutingDetail', params: { id } })
}

async function loadConfigs() {
  loading.value = true
  try {
    const response = await expertRoutingApi.getAll()
    configs.value = response.configs
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'))
  } finally {
    loading.value = false
  }
}

async function handleCreate() {
  creating.value = true
  try {
    const name = `${t('expertRouting.untitledName')}-${Date.now().toString(36).slice(-5)}`
    const created = await expertRoutingApi.create({
      ...createDefaultExpertRoutingConfig(),
      name,
    })
    notify.success(t('expertRouting.createSuccess'))
    goDetail(created.id)
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'))
  } finally {
    creating.value = false
  }
}

async function handleToggleEnabled(id: string, enabled: boolean) {
  try {
    await expertRoutingApi.update(id, { enabled })
    notify.success(t('messages.operationSuccess'))
    await loadConfigs()
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'))
  }
}

function confirmDelete(id: string) {
  confirm.require({
    header: t('common.delete'),
    message: t('expertRouting.deleteConfigConfirm'),
    acceptLabel: t('common.delete'),
    rejectLabel: t('common.cancel'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', variant: 'outlined' },
    defaultFocus: 'reject',
    accept: () => {
      void handleDelete(id)
    },
  })
}

async function handleDelete(id: string) {
  try {
    await expertRoutingApi.delete(id)
    notify.success(t('expertRouting.deleteSuccess'))
    await loadConfigs()
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'))
  }
}

onMounted(loadConfigs)
</script>

<style scoped>
.expert-routing-view {
  max-width: 1400px;
  margin: 0 auto;
}

/* ---- 梯队占比 ---- */
.tier-ratio {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tier-ratio__text {
  font-size: 12px;
  color: var(--color-muted);
}

.tier-ratio__bar {
  display: flex;
  width: 120px;
  height: 6px;
  border-radius: 3px;
  overflow: hidden;
  background: var(--color-line);
}

.tier-ratio__segment {
  display: block;
  height: 100%;
}

.tier-ratio__segment--low {
  background: var(--color-success);
}

.tier-ratio__segment--medium {
  background: var(--color-warning);
}

.tier-ratio__segment--high {
  background: var(--color-error);
}

/* ---- 单元格 ---- */
.status,
.actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.actions {
  gap: 4px;
}

.name-link {
  font-weight: 500;
}

.cell {
  font-size: 12.5px;
  color: var(--color-neutral-800);
}

.cell-muted {
  font-size: 12.5px;
  color: var(--color-neutral-600);
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 48px 16px;
  color: var(--color-muted);
  font-size: 13px;
  text-align: center;
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 600px) {
  .name-link {
    max-width: 100%;
  }

  .name-link span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
