<template>
  <span class="quota-tooltip">
      <Button
        size="small"
        severity="secondary"
        variant="text"
        rounded
        class="quota-status-button"
        :class="{ 'is-exhausted': isExhausted }"
        :style="iconColor ? { color: iconColor } : undefined"
        :disabled="isLoading"
        :aria-label="label"
        @focus="focused = true"
        @blur="focused = false"
        @keydown.esc="focused = false"
        @click="emit('select')"
      >
        <LoaderCircle v-if="isLoading" class="spin" />
        <SpeedometerOutline v-else />
      </Button>
    <div class="quota-tooltip-content" role="tooltip" :class="{ visible: focused }">
    <div v-if="status?.phase === 'loaded' && preview?.length" class="quota-preview">
      <div v-for="item in preview.slice(0, 3)" :key="item.model" class="quota-preview-model">
        <div class="quota-preview-name">{{ item.model }}</div>
        <div v-if="item.daily">{{ t('virtualKeys.quotaStatus.remainingDaily', { remaining: formatTokenNumber(item.daily.remainingTokens) }) }}</div>
        <div v-if="item.weekly">{{ t('virtualKeys.quotaStatus.remainingWeekly', { remaining: formatTokenNumber(item.weekly.remainingTokens) }) }}</div>
      </div>
      <div v-if="preview.length > 3">{{ t('virtualKeys.quotaStatus.more', { n: preview.length - 3 }) }}</div>
      <div>{{ t('virtualKeys.quotaStatus.openDialog') }}</div>
    </div>
    <template v-else>{{ label }}</template>
    </div>
  </span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import { Gauge as SpeedometerOutline, LoaderCircle } from 'lucide-vue-next'
import { quotaHealthColor, type VirtualKeyQuotaPreviewModel } from '@/utils/virtual-key-quota'
import { formatTokenNumber } from '@/utils/format'
import type { VirtualKeyQuotaStatus } from '@/composables/useVirtualKeyQuotaStatus'

const props = defineProps<{
  status: VirtualKeyQuotaStatus | null
  preview?: VirtualKeyQuotaPreviewModel[]
}>()

const emit = defineEmits<{ (e: 'select'): void }>()

const { t } = useI18n()
const focused = ref(false)

const isLoading = computed(() => props.status == null || props.status.phase === 'loading')

const isExhausted = computed(() => props.status?.phase === 'loaded' && props.status.health.state === 'exhausted')

const iconColor = computed(() => {
  if (props.status?.phase !== 'loaded') return null
  const { state, ratio } = props.status.health
  if (state === 'unconfigured') return null
  return quotaHealthColor(ratio)
})

const label = computed(() => {
  const status = props.status
  if (!status || status.phase === 'loading') return t('virtualKeys.quotaStatus.loading')
  if (status.phase === 'error') return t('virtualKeys.quotaStatus.loadError')
  const { state, ratio, detail } = status.health
  if (state === 'unconfigured' || !detail) return t('virtualKeys.quotaStatus.unconfigured')
  const params = {
    percent: String(Math.round(ratio * 100)),
    model: detail.model,
    used: formatTokenNumber(detail.usedTokens),
    limit: formatTokenNumber(detail.limitTokens),
    period: t(
      detail.period === 'daily'
        ? 'virtualKeys.quotaStatus.periodDaily'
        : 'virtualKeys.quotaStatus.periodWeekly'
    )
  }
  return t(state === 'exhausted' ? 'virtualKeys.quotaStatus.exhausted' : 'virtualKeys.quotaStatus.usage', params)
})
</script>

<style scoped>
.quota-tooltip { position: relative; display: inline-flex; }
.quota-tooltip-content { display: none; position: absolute; z-index: 5; bottom: 100%; right: 0; width: max-content; max-width: 70vw; padding: 8px; color: var(--color-text); background: var(--color-surface); border: 1px solid var(--color-edge); border-radius: 6px; }
.quota-tooltip:hover .quota-tooltip-content, .quota-tooltip-content.visible { display: block; }
.quota-preview {
  max-width: min(320px, 70vw);
}
.quota-preview-model {
  margin-bottom: 6px;
}
.quota-preview-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.quota-status-button.is-exhausted {
  font-weight: 600;
}
</style>
