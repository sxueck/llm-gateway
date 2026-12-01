<template>
  <div class="page-heading">
    <div v-if="$slots.prefix" class="page-heading__prefix">
      <slot name="prefix" />
    </div>
    <div class="page-heading__text">
      <div v-if="eyebrow" class="page-heading__eyebrow">{{ eyebrow }}</div>
      <h1 class="page-heading__title">
        {{ title }}
        <slot name="title-extra" />
      </h1>
      <p v-if="subtitle || $slots.subtitle" class="page-heading__subtitle">
        <slot name="subtitle">{{ subtitle }}</slot>
      </p>
    </div>
    <div v-if="$slots.actions" class="page-heading__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
// eyebrow 是装饰性的分类标签，两种语言下都保持大写英文（与 Worker 插件中心的 "EXPERIMENTAL" 同源）。
defineProps<{
  eyebrow?: string;
  title: string;
  subtitle?: string;
}>();
</script>

<style scoped>
/* 页面标题：26px / 600 / 紧字距，右侧动作区；组件本身不带外边距，间距由父级布局决定。 */
.page-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-md) var(--space-xl);
  margin-bottom: 16px;
}

.page-heading__prefix {
  display: flex;
  align-items: center;
  flex: none;
  padding-top: 4px;
}

.page-heading__text {
  flex: 1 1 220px;
  min-width: min(220px, 100%);
  overflow-wrap: anywhere;
}

.page-heading__eyebrow {
  margin-bottom: 4px;
  color: var(--color-neutral-600);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.page-heading__title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  color: var(--color-ink);
  font-size: 26px;
  font-weight: 600;
  letter-spacing: -0.035em;
  line-height: 1.2;
}

.page-heading__subtitle {
  margin-top: 5px;
  color: var(--color-muted);
  font-size: 12px;
  line-height: 1.5;
  font-weight: 400;
}

.page-heading__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-sm);
  flex: 0 1 auto;
  flex-wrap: wrap;
  min-width: min(100%, 360px);
  max-width: 100%;
  padding-top: 2px;
}

@media (max-width: 700px) {
  .page-heading {
    flex-direction: column;
    gap: var(--space-md);
  }

  .page-heading__text {
    flex-basis: auto;
    min-width: 0;
  }

  .page-heading__actions {
    align-self: stretch;
    justify-content: flex-start;
    padding-top: 0;
  }

  .page-heading__title {
    font-size: 22px;
  }
}
</style>
