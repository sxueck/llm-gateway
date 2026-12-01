<template>
  <div class="desc-item" :class="{ 'desc-item--wide': wide }">
    <dt class="desc-item__label">{{ label }}</dt>
    <dd class="desc-item__value">
      <slot>{{ value ?? '-' }}</slot>
    </dd>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  label: string
  value?: string | number | null
  /** 独占一整行（如请求 ID、User-Agent） */
  wide?: boolean
}>()
</script>
