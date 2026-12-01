<template>
  <div class="session-policy">
    <fieldset class="session-policy__field">
      <legend>{{ t('expertRouting.ui.sessionMode') }}</legend>
      <RadioButtonGroup :name="id + '-mode'" :model-value="policy.mode" class="session-policy__modes" @update:model-value="handleModeChange">
        <label v-for="option in modes" :key="option.value" :for="id + '-' + option.value">
          <RadioButton :input-id="id + '-' + option.value" :value="option.value" size="small" />
          <span>{{ option.label }}</span>
        </label>
      </RadioButtonGroup>
      <small>{{ modeDescription }}</small>
    </fieldset>
    <label class="session-policy__field" :for="id + '-idle'">
      <span>{{ t('expertRouting.idleTtlHours') }}</span>
      <InputNumber
        :input-id="id + '-idle'"
        :model-value="idleHours"
        :min="0"
        :max-fraction-digits="9"
        :use-grouping="false"
        size="small"
        fluid
        @update:model-value="handleIdleChange"
      />
    </label>
    <label class="session-policy__field" :for="id + '-absolute'">
      <span>{{ t('expertRouting.absoluteTtlDays') }}</span>
      <InputNumber
        :input-id="id + '-absolute'"
        :model-value="absoluteDays"
        :min="0"
        :max-fraction-digits="9"
        :use-grouping="false"
        size="small"
        fluid
        @update:model-value="handleAbsoluteChange"
      />
    </label>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import InputNumber from 'primevue/inputnumber';
import RadioButton from 'primevue/radiobutton';
import RadioButtonGroup from 'primevue/radiobuttongroup';
import type { SessionPolicy, SessionPolicyMode } from '@/api/expert-routing';

interface Props {
  policy: SessionPolicy;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:policy': [value: SessionPolicy];
}>();

const { t } = useI18n();
const id = useId();
const modes = computed(() => [
  { value: 'per_turn', label: t('expertRouting.modePerTurn') },
  { value: 'sticky', label: t('expertRouting.modeSticky') },
  { value: 'escalate_only', label: t('expertRouting.modeEscalateOnly') },
]);

// 输入用小时/天，存储仍是秒（与后端 v2 契约一致）。
const idleHours = computed(() => (props.policy.idle_ttl_seconds ?? 0) / 3600);
const absoluteDays = computed(
  () => (props.policy.absolute_ttl_seconds ?? 0) / 86400,
);

const modeDescription = computed(() => {
  const map: Record<SessionPolicyMode, string> = {
    per_turn: t('expertRouting.modePerTurnDesc'),
    sticky: t('expertRouting.modeStickyDesc'),
    escalate_only: t('expertRouting.modeEscalateOnlyDesc'),
  };
  return map[props.policy.mode] ?? '';
});

function handleModeChange(mode: SessionPolicyMode) {
  emit('update:policy', { ...props.policy, mode });
}

function handleIdleChange(value: number | null) {
  emit('update:policy', {
    ...props.policy,
    idle_ttl_seconds: Math.max(0, Math.round((value ?? 0) * 3600)),
  });
}

function handleAbsoluteChange(value: number | null) {
  emit('update:policy', {
    ...props.policy,
    absolute_ttl_seconds: Math.max(0, Math.round((value ?? 0) * 86400)),
  });
}
</script>

<style scoped>
.session-policy,
.session-policy__field {
  display: grid;
  gap: 6px;
  min-width: 0;
}

.session-policy { gap: 12px; }
.session-policy__field { padding: 0; border: 0; font-size: 13px; }
.session-policy__field legend { padding: 0; }
.session-policy__field small { color: var(--color-muted); }
.session-policy__modes { display: flex; flex-wrap: wrap; gap: 8px 14px; }
.session-policy__modes label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
</style>
