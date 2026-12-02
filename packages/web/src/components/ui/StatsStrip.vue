<template>
  <dl class="stats-strip">
    <slot />
  </dl>
</template>

<style scoped>
.stats-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.stats-strip > :slotted(*) {
  min-width: 0;
  background: var(--color-surface);
  /* Paint in the gap without tinting any unfilled grid cells. */
  box-shadow: 0 0 0 1px var(--color-line);
}

@media (max-width: 900px) {
  .stats-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
