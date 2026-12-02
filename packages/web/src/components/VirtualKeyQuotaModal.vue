<template>
  <Dialog
    :visible="show"
    modal
    :draggable="false"
    class="quota-modal"
    :style="{ width: '760px', maxWidth: '92vw' }"
    :closable="!mutating"
    :dismissable-mask="!mutating"
    :close-on-escape="!mutating"
    :close-button-props="{ severity: 'secondary', text: true, iconOnly: true, 'aria-label': t('common.close') }"
    @update:visible="(value: boolean) => { if (!mutating) emit('update:show', value) }"
  >
    <template #header>
      <VirtualKeyQuotaInfo
        v-model:open="infoOpen"
        :title="t('virtualKeys.quotas.title')"
        :period="period"
      />
    </template>
    <div class="quota-body">
      <div class="quota-config">
        <div class="quota-config-line">
          <span class="quota-config-label">{{ t('virtualKeys.quotas.periodLabel') }}</span>
          <SelectButton v-model="period" :options="periodOptions" option-label="label" option-value="value" :allow-empty="false" :disabled="busy" size="small" />
          <template v-if="singleKeyId">
            <span class="quota-config-label">{{ t('virtualKeys.quotas.singleKeyLabel') }}</span>
            <Tag class="quota-config-target" :value="singleKeyName" />
          </template>
        </div>
        <div v-if="!singleKeyId" class="quota-config-line">
          <div class="quota-scope">
            <label><RadioButton v-model="scope" value="selected" size="small" :disabled="busy || liveSelectedIds.length === 0" /> {{ t('virtualKeys.quotas.scopeSelected', { n: liveSelectedIds.length }) }}</label>
            <label><RadioButton v-model="scope" value="all" size="small" :disabled="busy" /> {{ t('virtualKeys.quotas.scopeAll', { n: virtualKeys.length }) }}</label>
          </div>
          <span class="quota-apply-to" :class="{ 'quota-apply-to-danger': effectiveIds.length === 0 }">
            {{ t('virtualKeys.quotas.applyTo', { n: effectiveIds.length }) }}
          </span>
        </div>
      </div>

      <Message v-if="usageError" severity="warn" :closable="false" style="margin-bottom: 8px">
        <div class="quota-usage-error">
          <span>{{ t('virtualKeys.quotas.loadError', { message: usageError }) }}</span>
          <Button size="small" severity="warn" variant="text" :disabled="busy" @click="refreshUsage">
            {{ t('virtualKeys.quotas.retry') }}
          </Button>
        </div>
      </Message>

      <div v-if="rows.length > 0" class="quota-row quota-row-head" :class="{ 'is-batch': !singleKeyId }">
        <span>{{ t('virtualKeys.quotas.colModel') }}</span>
        <span v-if="!singleKeyId">{{ t('virtualKeys.quotas.colOp') }}</span>
        <span>{{ t('virtualKeys.quotas.colLimit') }}</span>
        <span v-if="singleKeyId">{{
          t(period === 'daily' ? 'virtualKeys.quotas.colUsageDaily' : 'virtualKeys.quotas.colUsageWeekly')
        }}</span>
        <span></span>
      </div>

      <div :aria-busy="usageLoading">
        <ProgressSpinner v-if="usageLoading" class="quota-spinner" />
        <div class="quota-rows">
          <div
            v-for="(row, index) in rows"
            :key="index"
            class="quota-row"
            :class="{ 'is-batch': !singleKeyId }"
          >
            <Select
              v-model="row.model"
              :disabled="busy || (singleKeyId !== null && isSaved(row))"
              :options="modelOptions"
              option-label="label"
              option-value="value"
              :placeholder="t('virtualKeys.quotas.modelPlaceholder')"
              filter
              editable
              size="small"
              fluid
              class="quota-cell-model"
            />
            <SelectButton v-if="!singleKeyId" v-model="row.op" :options="operationOptions" option-label="label" option-value="value" :allow-empty="false" :disabled="busy" size="small" />
            <InputNumber
              v-model="row.limitMillions"
              :min="VK_QUOTA_MIN_MILLIONS"
              :step="0.001"
              :max-fraction-digits="3"
              suffix=" M"
              :disabled="busy || row.op === 'remove'"
              :placeholder="t('virtualKeys.quotas.limitPlaceholder')"
              size="small"
              fluid
              class="quota-cell-limit"
            />
            <span v-if="singleKeyId && row.op === 'remove'" class="quota-usage">
              {{ t('virtualKeys.quotas.pendingRemoval') }}
            </span>
            <span v-else-if="singleKeyId" class="quota-usage" :class="{ 'is-over': isOverLimit(row) }">
              {{
                usageOf(row)
                  ? t(period === 'daily' ? 'virtualKeys.quotas.usageDaily' : 'virtualKeys.quotas.usageWeekly', {
                      used: formatTokenNumber(usageOf(row)!.usedTokens),
                      limit: formatTokenNumber((row.limitMillions ?? 0) * 1_000_000),
                      n: usageOf(row)!.requestCount
                    })
                  : ''
              }}
            </span>
            <div class="quota-actions">
              <Button v-if="usageKeyId && isSaved(row) && row.op === 'set'" size="small" variant="text" severity="secondary" :disabled="busy" @click="confirmReset(row.model)">{{ t('virtualKeys.quotas.resetUsage') }}</Button>
              <Button
                size="small"
                variant="text"
                :severity="isSaved(row) && row.op === 'remove' ? 'secondary' : 'danger'"
                :disabled="busy"
                @click="toggleRemove(index)"
              >
                {{ t(removeLabel(row)) }}
              </Button>
            </div>
          </div>
          <div v-if="rows.length === 0 && !usageLoading && !usageError" class="quota-empty">
            {{
              usageKeyId
                ? t('virtualKeys.quotas.noQuotas')
                : t('virtualKeys.quotas.noRows')
            }}
          </div>
        </div>
      </div>

      <div v-if="singleKeyId && rows.some(isSaved)" class="quota-hint">{{ t('virtualKeys.quotas.deleteHint') }}</div>
      <Button size="small" variant="outlined" severity="secondary" style="margin-top: 8px" :disabled="busy || (!!singleKeyId && !currentDraft.loaded)" @click="addRow">
        {{ t('virtualKeys.quotas.addRow') }}
      </Button>
    </div>
    <template #footer>
      <div class="quota-footer">
        <Button size="small" variant="outlined" severity="secondary" :disabled="mutating" @click="emit('update:show', false)">
          {{ t('virtualKeys.cancel') }}
        </Button>
        <Button size="small" :disabled="busy || (!!singleKeyId && !currentDraft.loaded)" @click="handleSubmit">
          {{ t('virtualKeys.quotas.submit') }}
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputNumber from 'primevue/inputnumber'
import Message from 'primevue/message'
import ProgressSpinner from 'primevue/progressspinner'
import RadioButton from 'primevue/radiobutton'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import Tag from 'primevue/tag'
import { useConfirm } from 'primevue/useconfirm'
import { useNotify } from '@/composables/useNotify'
import { useModelStore } from '@/stores/model'
import { virtualKeyApi, type VirtualKeyQuotaBulkRequest, type VirtualKeyQuotaPeriod } from '@/api/virtual-key'
import {
  VK_QUOTA_MIN_MILLIONS,
  buildQuotaUpserts,
  createQuotaRow,
  quotaRowsFromServer,
  type VirtualKeyQuotaRow,
  type VirtualKeyQuotaRowUsage
} from '@/utils/virtual-key-quota'
import { changedQuotaUpserts, removeEditorRow } from '@/utils/virtual-key-quota-editor'
import { formatTokenNumber } from '@/utils/format'
import type { VirtualKey } from '@/types'
import VirtualKeyQuotaInfo from '@/components/VirtualKeyQuotaInfo.vue'

/**
 * `singleKeyId` set = one key's view, prefilled with its quotas and usage;
 * null = batch mode, targeting the checked keys or all keys per the scope radio.
 */
const props = defineProps<{
  show: boolean
  virtualKeys: VirtualKey[]
  /** IDs of the virtual keys selected for batch editing. */
  selectedIds: string[]
  singleKeyId: string | null
}>()

const emit = defineEmits<{ (e: 'update:show', value: boolean): void; (e: 'quota-changed'): void }>()

const { t } = useI18n()
const message = useNotify()
const confirm = useConfirm()
const periodOptions = computed(() => [
  { label: t('virtualKeys.quotas.periodDaily'), value: 'daily' },
  { label: t('virtualKeys.quotas.periodWeekly'), value: 'weekly' }
])
const operationOptions = computed(() => [
  { label: t('virtualKeys.quotas.opSet'), value: 'set' },
  { label: t('virtualKeys.quotas.opRemove'), value: 'remove' }
])
const modelStore = useModelStore()

const scope = ref<'selected' | 'all'>('selected')
// Counting window of the edited quotas; daily and weekly limits are stored and
// enforced independently server-side, so the whole editor (rows + usage +
// submit payload) is scoped to exactly one period at a time.
const period = ref<VirtualKeyQuotaPeriod>('daily')
const infoOpen = ref(false)
type EditorRow = VirtualKeyQuotaRow & { persistedModel?: string }
type Draft = { rows: EditorRow[]; baseline: Record<string, number>; loaded: boolean; usageReset: boolean }
const newDraft = (): Draft => ({ rows: [], baseline: {}, loaded: false, usageReset: false })
const drafts = ref<Record<VirtualKeyQuotaPeriod, Draft>>({ daily: newDraft(), weekly: newDraft() })
const currentDraft = computed(() => drafts.value[period.value])
const rows = computed(() => currentDraft.value.rows)
const submitting = ref(false)
const resetting = ref(false)
const mutating = computed(() => submitting.value || resetting.value)
const busy = computed(() => mutating.value || usageLoading.value)

const keysById = computed(() => new Map(props.virtualKeys.map((key) => [key.id, key])))

// Deleted keys must not stay in the batch scope.
const liveSelectedIds = computed(() =>
  props.selectedIds.filter((id) => keysById.value.has(id))
)

const effectiveIds = computed(() => {
  if (props.singleKeyId) {
    return keysById.value.has(props.singleKeyId) ? [props.singleKeyId] : []
  }
  const ids =
    scope.value === 'selected' ? liveSelectedIds.value : props.virtualKeys.map((key) => key.id)
  return ids.filter((id) => keysById.value.has(id))
})

const singleKeyName = computed(
  () => keysById.value.get(props.singleKeyId ?? '')?.name ?? props.singleKeyId ?? '-'
)

// Usage display is only meaningful for exactly one target key; in batch mode
// per-model usage would be a misleading mix of every key's counters.
const usageKeyId = computed(() => props.singleKeyId && effectiveIds.value.length === 1 ? props.singleKeyId : null)

const usageLoading = ref(false)
const usageError = ref('')
const usageByModel = ref(new Map<string, VirtualKeyQuotaRowUsage>())
// Latest-fetch guard: a slow response for a previous key/scope must not
// overwrite the rows shown for the current one.
let usageToken = 0

async function refreshUsage() {
  const id = usageKeyId.value
  if (!id || !props.show) return
  const mine = ++usageToken
  usageLoading.value = true
  usageError.value = ''
  usageByModel.value = new Map()
  try {
    const response = await virtualKeyApi.getQuotas(id, period.value)
    if (mine !== usageToken) return
    usageByModel.value = new Map(response.quotas.map((quota) => [quota.model, {
      usedTokens: quota.usedTokens,
      requestCount: quota.requestCount
    }]))
    // Prefill only while untouched: user-added rows are never clobbered by a
    // late fetch (reopen, retry or single-target scope switch).
    if (!currentDraft.value.loaded) {
      const loaded = quotaRowsFromServer(response.quotas ?? [])
      currentDraft.value.rows = loaded.map((row) => ({ ...row, persistedModel: row.model }))
      currentDraft.value.baseline = Object.fromEntries(loaded.map((row) => [row.model, row.limitMillions as number]))
      currentDraft.value.loaded = true
    }
  } catch (error: any) {
    if (mine !== usageToken) return
    usageError.value = error?.message || String(error ?? 'unknown')
  } finally {
    if (mine === usageToken) usageLoading.value = false
  }
}

function reset() {
  scope.value = liveSelectedIds.value.length > 0 ? 'selected' : 'all'
  period.value = 'daily'
  infoOpen.value = false
  drafts.value = { daily: newDraft(), weekly: newDraft() }
  usageError.value = ''
}

watch(
  () => props.show,
  (open) => {
    if (!open) return
    reset()
    // The model picker needs the model list; a failed fetch just keeps the
    // previous options (the select stays typeable).
    modelStore.fetchModels().catch(() => undefined)
  },
  { immediate: true }
)

watch(
  [() => props.show, usageKeyId, period],
  ([open]) => {
    if (!open || !usageKeyId.value) {
      usageToken++
      usageLoading.value = false
      usageByModel.value = new Map()
      return
    }
    void refreshUsage()
  },
  { immediate: true }
)

// A different key must never inherit another key's persisted baseline.
watch(() => props.singleKeyId, (id, previous) => {
  if (id !== previous) drafts.value = { daily: newDraft(), weekly: newDraft() }
}, { flush: 'sync' })

const modelOptions = computed(() => {
  const seen = new Set<string>()
  const options: Array<{ label: string; value: string }> = []
  for (const model of modelStore.models) {
    if (!model.name || seen.has(model.name)) continue
    seen.add(model.name)
    options.push({
      label: model.isVirtual ? `${model.name} (${t('models.virtualModel')})` : model.name,
      value: model.name
    })
  }
  return options
})

function isSaved(row: EditorRow) {
  return !!props.singleKeyId && !!row.persistedModel
}

function removeLabel(row: EditorRow) {
  if (!isSaved(row)) return 'virtualKeys.quotas.removeRow'
  return row.op === 'remove' ? 'virtualKeys.quotas.undoRemove' : 'virtualKeys.quotas.deleteQuota'
}

function toggleRemove(index: number) {
  const row = rows.value[index]
  if (isSaved(row) && row.op === 'remove') row.op = 'set'
  else removeEditorRow(rows.value, index, isSaved(row) ? currentDraft.value.baseline : {})
}

function confirmReset(model: string) {
  const keyId = usageKeyId.value
  const selectedPeriod = period.value
  confirm.require({
    header: t('virtualKeys.quotas.resetUsage'),
    message: t('virtualKeys.quotas.resetConfirm', { model, period: t(selectedPeriod === 'daily' ? 'virtualKeys.quotas.periodDaily' : 'virtualKeys.quotas.periodWeekly') }),
    acceptLabel: t('virtualKeys.quotas.resetUsage'),
    rejectLabel: t('virtualKeys.cancel'),
    rejectProps: { severity: 'secondary', variant: 'outlined' },
    defaultFocus: 'reject',
    accept: () => { if (props.show && usageKeyId.value === keyId && period.value === selectedPeriod) void resetUsage(model) }
  })
}

async function resetUsage(model: string) {
  const virtualKeyId = usageKeyId.value
  if (!virtualKeyId || busy.value) return
  const draft = currentDraft.value
  resetting.value = true
  try {
    const response = await virtualKeyApi.resetQuotaUsage({ virtualKeyId, model, period: period.value })
    if (!response.success) throw new Error(t('virtualKeys.quotas.resetFailed'))
    draft.usageReset = true
    emit('quota-changed')
    message.success(t('virtualKeys.quotas.resetSuccess'))
  } catch (error: any) {
    message.error(error?.message || String(error ?? 'unknown'))
    return
  } finally {
    resetting.value = false
  }
  await refreshUsage()
}

function addRow() {
  rows.value.push(createQuotaRow('set'))
}

function usageOf(row: VirtualKeyQuotaRow): VirtualKeyQuotaRowUsage | null {
  if (!usageKeyId.value) return null
  return usageByModel.value.get(row.model) ?? null
}

function isOverLimit(row: VirtualKeyQuotaRow): boolean {
  const usage = usageOf(row)
  if (!usage || row.op !== 'set' || typeof row.limitMillions !== 'number') return false
  return usage.usedTokens >= row.limitMillions * 1_000_000
}

function hasIncompleteRow(draft: Draft) {
  return draft.rows.some((row) => !row.model?.trim())
}

function hasOtherDraft() {
  const other = drafts.value[period.value === 'daily' ? 'weekly' : 'daily']
  const changes = props.singleKeyId ? changedQuotaUpserts(other.rows, other.baseline) : buildQuotaUpserts(other.rows)
  return hasIncompleteRow(other) || !changes.ok || changes.upserts.length > 0
}

async function handleSubmit() {
  if (busy.value) return
  const result = props.singleKeyId
    ? changedQuotaUpserts(rows.value, currentDraft.value.baseline)
    : buildQuotaUpserts(rows.value)
  if (!result.ok) {
    message.error(
      result.reason === 'duplicate-model'
        ? t('virtualKeys.quotas.duplicateModel', { model: result.model })
        : t('virtualKeys.quotas.invalidLimit', { model: result.model })
    )
    return
  }
  if (result.upserts.length === 0) {
    // Confirming a reset has already saved it independently of quota edits.
    if (!currentDraft.value.usageReset || hasIncompleteRow(currentDraft.value)) {
      message.warning(t('virtualKeys.quotas.emptySubmit'))
    } else if (hasOtherDraft()) {
      message.info(t('virtualKeys.quotas.otherDraftKept'))
    } else {
      emit('update:show', false)
    }
    return
  }
  if (effectiveIds.value.length === 0) {
    message.warning(t('virtualKeys.quotas.noTargets'))
    return
  }

  const body: VirtualKeyQuotaBulkRequest = {
    virtualKeyIds: effectiveIds.value,
    quotas: result.upserts
  }
  // 'daily' is the server default; only weekly needs the explicit field.
  if (period.value === 'weekly') body.period = 'weekly'
  submitting.value = true
  try {
    await virtualKeyApi.updateQuotasBulk(body)
  } catch (error: any) {
    message.error(error?.message || String(error ?? 'unknown'))
    return
  } finally {
    submitting.value = false
  }

  message.success(t('virtualKeys.quotas.saveSuccess', { n: body.virtualKeyIds.length }))
  if (!hasOtherDraft()) {
    emit('update:show', false)
    return
  }

  // Reload the saved period without touching the other draft. If the read
  // fails, leave this period unloaded so retry only repeats the GET.
  drafts.value[period.value] = newDraft()
  emit('quota-changed')
  message.info(t('virtualKeys.quotas.otherDraftKept'))
  if (props.singleKeyId) await refreshUsage()
}
</script>

<style scoped>
.quota-footer { display: flex; justify-content: flex-end; gap: 8px; }
.quota-scope { display: flex; flex-wrap: wrap; gap: 16px; }
.quota-scope label { display: inline-flex; align-items: center; gap: 6px; }
.quota-spinner { width: 24px; height: 24px; }
.quota-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 0 0;
  max-height: calc(85vh - 160px);
  overflow-y: auto;
}

.quota-config {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.quota-config-line {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.quota-config-label {
  color: var(--color-neutral-700);
  font-size: 13px;
}

.quota-config-target {
  max-width: 220px;
}

.quota-apply-to {
  font-size: 12px;
  color: var(--color-neutral-700);
}

.quota-apply-to-danger {
  color: var(--color-error);
}

.quota-usage-error {
  display: flex;
  align-items: center;
  gap: 12px;
}

.quota-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 40px;
}

.quota-row {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) 116px minmax(0, 1fr) 156px;
  gap: 10px;
  align-items: center;
}

.quota-row.is-batch {
  grid-template-columns: minmax(0, 1.3fr) 116px 116px 88px;
}

.quota-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  white-space: nowrap;
}

.quota-row-head {
  font-size: 12px;
  color: var(--color-neutral-700);
  padding-bottom: 0;
}

.quota-cell-model,
.quota-cell-limit {
  min-width: 0;
  width: 100%;
}

.quota-cell-limit :deep(.p-inputnumber-input) {
  min-width: 0;
  width: 100%;
}

.quota-usage {
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--color-neutral-700);
  overflow-wrap: anywhere;
}

.quota-usage.is-over {
  color: var(--color-error);
  font-weight: 600;
}

.quota-reset-confirm {
  max-width: min(330px, 64vw);
  overflow-wrap: anywhere;
}

.quota-hint {
  font-size: 12px;
  color: var(--color-neutral-700);
}

.quota-empty {
  font-size: 12px;
  color: var(--color-neutral-700);
  padding: 12px 0;
}

@media (max-width: 620px) {
  .quota-row, .quota-row.is-batch {
    grid-template-columns: minmax(104px, 1fr) minmax(0, 1fr);
    padding-block: 6px;
  }

  .quota-row-head {
    display: none;
  }

  .quota-cell-model, .quota-actions {
    grid-column: 1 / -1;
  }
}
</style>
