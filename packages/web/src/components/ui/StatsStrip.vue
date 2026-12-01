<template>
  <dl class="stats-strip">
    <slot />
  </dl>
</template>

<style scoped>
.stats-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.stats-strip > :slotted(*) {
  min-width: 0;
  background: var(--color-surface);
  box-shadow: 1px 0 0 var(--color-line), 0 1px 0 var(--color-line);
}

@media (max-width: 900px) {
  .stats-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
