<template>
  <div class="quota-info">
    <div class="quota-info-row">
      <span class="quota-info-title">{{ title }}</span>
      <Button
        icon-only
        size="small"
        severity="secondary"
        variant="text"
        rounded
        class="quota-info-trigger"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-controls="PANEL_ID"
        :aria-label="t('virtualKeys.quotas.infoAria')"
        @click="emit('update:open', !open)"
      >
        <InfoOutlined :size="15" aria-hidden="true" />
      </Button>
    </div>
    <!-- v-show (not v-if) so aria-controls always resolves to a real node. -->
    <div v-show="open" :id="PANEL_ID" class="quota-info-panel" role="note">
      <span class="quota-info-panel-title">{{ t('virtualKeys.quotas.hintTitle') }}</span>
      <p class="quota-info-panel-text">
        {{ t(period === 'daily' ? 'virtualKeys.quotas.hintDaily' : 'virtualKeys.quotas.hintWeekly') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import { Info as InfoOutlined } from 'lucide-vue-next'
import type { VirtualKeyQuotaPeriod } from '@/api/virtual-key'

defineProps<{
  title: string
  period: VirtualKeyQuotaPeriod
  open: boolean
}>()

const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const { t } = useI18n()

// Only one quota modal exists at a time; a constant id keeps the
// aria-controls wiring simple and stable.
const PANEL_ID = 'virtual-key-quota-info-panel'
</script>

<style scoped>
.quota-info {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.quota-info-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.quota-info-title {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quota-info-trigger {
  flex-shrink: 0;
  color: var(--color-neutral-700);
}

.quota-info-trigger:hover {
  color: var(--color-primary);
}

.quota-info-panel {
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-neutral-700);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-200);
  border-radius: 6px;
  padding: 10px 12px;
  max-height: 200px;
  overflow-y: auto;
}

.quota-info-panel-title {
  display: block;
  font-weight: 600;
  color: var(--color-text);
  margin-bottom: 4px;
}

.quota-info-panel-text {
  margin: 0;
  white-space: pre-line;
}
</style>
