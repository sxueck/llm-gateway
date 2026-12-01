<template>
  <Panel :title="t('providers.overview')">
    <dl class="overview-stats">
      <div class="stat-item">
        <dt>{{ t('common.total') }}</dt>
        <dd>{{ providers.length }}</dd>
      </div>
      <div class="stat-item">
        <dt>{{ t('common.enabled') }}</dt>
        <dd class="stat-enabled">{{ enabled }}</dd>
      </div>
    </dl>
  </Panel>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Panel from '@/components/ui/Panel.vue'
import type { Provider } from '@/types'

const props = defineProps<{ providers: Provider[] }>()
const { t } = useI18n()
const enabled = computed(() => props.providers.filter(provider => provider.enabled).length)
</script>

<style scoped>
.overview-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(130px, 100%), 1fr));
  gap: 8px;
  margin: 0;
}

.stat-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-sm);
  background: var(--color-neutral-50);
}

.stat-item dt {
  color: var(--color-muted);
  font-size: 12px;
}

.stat-item dd {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--font-mono);
  font-size: 24px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.stat-item .stat-enabled {
  color: var(--color-primary);
}
</style>
