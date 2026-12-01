<template>
  <div class="tier-model-card">
    <div class="card-main">
      <div class="card-title-row">
        <span class="card-name" :title="label">{{ label }}</span>
        <div class="card-meta">
          <Tag severity="info">
            {{
              expert.type === 'virtual'
                ? t('expertRouting.virtualModel')
                : t('expertRouting.realModel')
            }}
          </Tag>
        </div>
      </div>
      <div class="card-sub" :title="subtitle">{{ subtitle }}</div>
    </div>
    <div class="card-footer">
      <span class="card-priority">{{ t('expertRouting.ui.priority', { order: priority }) }}</span>
      <div class="card-actions">
        <Button
          size="small"
          icon-only
          variant="text"
          severity="secondary"
          :disabled="first"
          :aria-label="t('expertRouting.moveUp')"
          :title="t('expertRouting.moveUp')"
          @click="emit('moveUp')"
        >
          <ArrowUp :size="14" aria-hidden="true" />
        </Button>
        <Button
          size="small"
          icon-only
          variant="text"
          severity="secondary"
          :disabled="last"
          :aria-label="t('expertRouting.moveDown')"
          :title="t('expertRouting.moveDown')"
          @click="emit('moveDown')"
        >
          <ArrowDown :size="14" aria-hidden="true" />
        </Button>
        <Button
          size="small"
          icon-only
          variant="text"
          severity="danger"
          :aria-label="t('expertRouting.remove')"
          :title="t('expertRouting.remove')"
          @click="emit('remove')"
        >
          <X :size="14" aria-hidden="true" />
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import Tag from 'primevue/tag';
import { ArrowDown, ArrowUp, X } from 'lucide-vue-next';
import type { ExpertTarget } from '@/api/expert-routing';

interface Props {
  expert: ExpertTarget;
  label: string;
  priority: number;
  first?: boolean;
  last?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  first: false,
  last: false,
});

const emit = defineEmits<{
  moveUp: [];
  moveDown: [];
  remove: [];
}>();

const { t } = useI18n();

// 简单兜底：虚拟模型显示 model_id，实际模型显示 provider / model。
const subtitle = computed(() => {
  const e = props.expert;
  if (e.type === 'virtual') return e.model_id ?? '';
  return [e.provider_id, e.model].filter(Boolean).join(' / ');
});
</script>

<style scoped>
.tier-model-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  transition: box-shadow 0.2s ease;
}

.tier-model-card:hover {
  box-shadow: inset 0 0 0 1px var(--color-primary);
}

.card-main {
  min-width: 0;
  width: 100%;
}

.card-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.card-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-ink);
  overflow-wrap: anywhere;
}

.card-meta {
  flex: none;
}

.card-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--color-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.card-priority {
  font-size: 12px;
  color: var(--color-muted);
}

.card-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  justify-content: flex-end;
  align-self: flex-end;
}
</style>
