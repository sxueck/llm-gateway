<template>
  <div class="toolbar">
    <slot name="window" />
    <div v-if="showRange" class="toolbar__field">
      <label v-if="!$slots.window" :for="rangeId">{{ t('apiRequests.timeWindow') }}</label>
      <DatePicker
        v-model="range"
        :input-id="rangeId"
        :aria-label="t('apiRequests.timeWindow')"
        selection-mode="range"
        show-time
        show-clear
        :manual-input="false"
        size="small"
        date-format="yy-mm-dd"
        hour-format="24"
        class="toolbar__range"
        @update:model-value="value => emit('range-change', value)"
      />
    </div>
    <label class="toolbar__field">
      <span>{{ t('apiRequests.status') }}</span>
      <Select
        v-model="status"
        :options="statusOptions"
        option-label="label"
        option-value="value"
        show-clear
        size="small"
        class="toolbar__select"
        @update:model-value="emit('change')"
      />
    </label>
    <slot name="before-key" />
    <label class="toolbar__field">
      <span>{{ t('apiRequests.colVirtualKey') }}</span>
      <Select
        v-model="virtualKeyId"
        :options="virtualKeyOptions"
        option-label="label"
        option-value="value"
        show-clear
        filter
        size="small"
        class="toolbar__select toolbar__select--wide"
        @update:model-value="emit('change')"
      />
    </label>
    <label class="toolbar__field">
      <span>{{ t('apiRequests.model') }}</span>
      <Select
        v-model="model"
        :options="modelOptions"
        option-label="label"
        option-value="value"
        show-clear
        filter
        editable
        size="small"
        class="toolbar__select"
        @update:model-value="emit('model-change')"
      />
    </label>
    <slot />
    <Button v-if="showClear" variant="text" size="small" severity="secondary" class="toolbar__clear" @click="emit('clear')">
      <FilterX :size="14" aria-hidden="true" />
      <span>{{ t('apiRequests.clearFilters') }}</span>
    </Button>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { FilterX } from 'lucide-vue-next'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import Select from 'primevue/select'

type FilterOption = { label: string; value: string }

defineProps<{
  virtualKeyOptions: FilterOption[]
  modelOptions: FilterOption[]
  showRange: boolean
  showClear: boolean
}>()
const range = defineModel<Date[] | null>('range', { required: true })
const status = defineModel<string | null>('status', { required: true })
const virtualKeyId = defineModel<string | null>('virtualKeyId', { required: true })
const model = defineModel<string | null>('model', { required: true })
const emit = defineEmits<{
  change: []
  'range-change': [value: unknown]
  'model-change': []
  clear: []
}>()
const { t } = useI18n()
const rangeId = useId()
const statusOptions = computed(() => [
  { label: t('common.success'), value: 'success' },
  { label: t('common.failed'), value: 'error' },
])
</script>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 10px;
  padding: 0 14px 12px;
}

.toolbar__field,
:slotted(.toolbar__field) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  font-size: 12px;
  color: var(--color-neutral-600);
}

.toolbar__select {
  width: 136px;
}

.toolbar__select--wide {
  width: 190px;
}

.toolbar__range {
  width: 300px;
}

.toolbar__clear {
  margin-inline-start: auto;
}

@media (max-width: 768px) {
  .toolbar__select,
  .toolbar__select--wide,
  .toolbar__range {
    width: 100%;
  }

  .toolbar__field,
  :slotted(.toolbar__field) {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    width: 100%;
  }

  .toolbar__clear {
    margin-inline-start: 0;
  }
}
</style>
