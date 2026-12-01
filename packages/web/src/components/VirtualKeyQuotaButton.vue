<template>
  <span
    ref="triggerRef"
    class="quota-tooltip"
    @mouseenter="onMouseEnter"
    @mouseleave="hovered = false"
  >
    <Button
      icon-only
      size="small"
      severity="secondary"
      variant="text"
      class="quota-status-button"
      :class="{ 'is-exhausted': isExhausted }"
      :style="iconColor ? { color: iconColor } : undefined"
      :disabled="isLoading"
      :aria-label="label"
      @focus="onFocus"
      @blur="focused = false"
      @keydown.esc="closeTooltip"
      @click="emit('select')"
    >
      <LoaderCircle v-if="isLoading" class="spin" :size="15" aria-hidden="true" />
      <SpeedometerOutline v-else :size="15" aria-hidden="true" />
    </Button>
    <Teleport to="body" :disabled="!isMounted">
      <div
        ref="tooltipRef"
        class="quota-tooltip-content"
        role="tooltip"
        :class="{ visible }"
        :style="visible ? tooltipStyle : undefined"
      >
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
    </Teleport>
  </span>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import { Gauge as SpeedometerOutline, LoaderCircle } from 'lucide-vue-next'
import { quotaHealthColor, type VirtualKeyQuotaPreviewModel } from '@/utils/virtual-key-quota'
import { formatTokenNumber } from '@/utils/format'
import type { VirtualKeyQuotaStatus } from '@/composables/useVirtualKeyQuotaStatus'
import { computeQuotaTooltipPosition } from './quota-tooltip-position'

const props = defineProps<{
  status: VirtualKeyQuotaStatus | null
  preview?: VirtualKeyQuotaPreviewModel[]
}>()

const emit = defineEmits<{ (e: 'select'): void }>()

const { t } = useI18n()
const triggerRef = ref<HTMLElement | null>(null)
const tooltipRef = ref<HTMLElement | null>(null)
const isMounted = ref(false)
const hovered = ref(false)
const focused = ref(false)
const visible = computed(() => hovered.value || focused.value)
const tooltipStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' })

function updatePosition() {
  if (typeof window === 'undefined' || !triggerRef.value || !tooltipRef.value) return
  const triggerRect = triggerRef.value.getBoundingClientRect()
  const tooltipRect = tooltipRef.value.getBoundingClientRect()
  const pos = computeQuotaTooltipPosition(
    { top: triggerRect.top, bottom: triggerRect.bottom, right: triggerRect.right },
    { width: tooltipRect.width, height: tooltipRect.height },
    { width: window.innerWidth, height: window.innerHeight }
  )
  tooltipStyle.value = { top: `${pos.top}px`, left: `${pos.left}px` }
}

function onMouseEnter() {
  hovered.value = true
  void nextTick(updatePosition)
}

function onFocus() {
  focused.value = true
  void nextTick(updatePosition)
}

function closeTooltip() {
  hovered.value = false
  focused.value = false
}

function attachPositionListeners() {
  if (typeof window === 'undefined') return
  window.addEventListener('scroll', updatePosition, true)
  window.addEventListener('resize', updatePosition)
}

function detachPositionListeners() {
  if (typeof window === 'undefined') return
  window.removeEventListener('scroll', updatePosition, true)
  window.removeEventListener('resize', updatePosition)
}

watch(visible, (next) => {
  if (next) {
    void nextTick(updatePosition)
    attachPositionListeners()
  } else {
    detachPositionListeners()
  }
})

onMounted(() => {
  isMounted.value = true
})

onBeforeUnmount(() => {
  detachPositionListeners()
})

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
.quota-tooltip-content {
  display: none;
  position: fixed;
  z-index: 1100;
  width: max-content;
  max-width: 70vw;
  padding: 8px;
  color: var(--color-text);
  background: var(--color-surface);
  border: 1px solid var(--color-edge);
  border-radius: 6px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
  pointer-events: none;
}
.quota-tooltip-content.visible { display: block; }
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
