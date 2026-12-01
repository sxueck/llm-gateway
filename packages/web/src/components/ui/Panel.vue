<template>
  <section class="panel" :class="{ 'panel--flush': flush }">
    <header v-if="title || $slots.title || $slots.badge || $slots.actions" class="panel__head">
      <h2 class="panel__title">
        <slot name="title">{{ title }}</slot>
        <slot name="badge" />
      </h2>
      <div v-if="$slots.actions" class="panel__actions">
        <slot name="actions" />
      </div>
    </header>
    <slot />
  </section>
</template>

<script setup lang="ts">
/**
 * 数据面板（设计稿里的 .panel / .recordbox）：白底、1px 边框、8px 圆角，
 * 头部 45px 高放标题与动作。flush 时去掉内边距，让表格/工具条贴边。
 */
defineProps<{
  title?: string
  flush?: boolean
}>()
</script>

<style scoped>
.panel {
  min-width: 0;
  margin-bottom: 14px;
  padding: 0 14px 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  box-shadow: 0 1px 2px rgba(23, 32, 43, 0.03);
}

.panel--flush {
  padding: 0;
}

.panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 46px;
}

.panel__title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--color-ink);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.panel__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
}

.panel--flush .panel__head {
  padding: 0 14px;
}
</style>
