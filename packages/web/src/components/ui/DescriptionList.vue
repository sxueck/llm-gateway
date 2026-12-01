<template>
  <dl class="desc-list" :class="{ 'desc-list--single': single }">
    <slot />
  </dl>
</template>

<script setup lang="ts">
// 键值明细列表：两列标签/值，single 时一列。
defineProps<{ single?: boolean }>()
</script>

<style scoped>
.desc-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 20px;
  margin: 0;
}

.desc-list--single {
  grid-template-columns: minmax(0, 1fr);
}

.desc-list :deep(.desc-item) {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 12px;
  align-items: baseline;
  padding: 7px 0;
  border-bottom: 1px solid var(--color-line);
  min-width: 0;
}

.desc-list :deep(.desc-item:last-child) {
  border-bottom: none;
}

.desc-list :deep(.desc-item--wide) {
  grid-column: 1 / -1;
}

.desc-list :deep(.desc-item__label) {
  color: var(--color-muted);
  font-size: 12.5px;
}

.desc-list :deep(.desc-item__value) {
  color: var(--color-neutral-800);
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

@media (max-width: 700px) {
  .desc-list {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
