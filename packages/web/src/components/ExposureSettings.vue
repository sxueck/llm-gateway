<template>
  <div class="switch-form">
    <div class="exposure-field">
      <label :for="`${id}-headers`">{{ t('expertRouting.exposureHeaders') }}</label>
      <ToggleSwitch
        :input-id="`${id}-headers`"
        :model-value="headers"
        :pt="{ input: { 'aria-describedby': `${id}-headers-hint` } }"
        @update:model-value="(v) => update({ headers: v })"
      />
      <small :id="`${id}-headers-hint`">{{ t('expertRouting.exposureHeadersHint') }}</small>
    </div>
    <div class="exposure-field">
      <label :for="`${id}-providerHeader`">{{ t('expertRouting.exposureProviderHeader') }}</label>
      <ToggleSwitch
        :input-id="`${id}-providerHeader`"
        :model-value="providerHeader"
        :pt="{ input: { 'aria-describedby': `${id}-providerHeader-hint` } }"
        @update:model-value="(v) => update({ provider_header: v })"
      />
      <small :id="`${id}-providerHeader-hint`">{{ t('expertRouting.exposureProviderHeaderHint') }}</small>
    </div>
    <div class="exposure-field">
      <div :id="`${id}-model-field`">{{ t('expertRouting.exposureModelField') }}</div>
      <RadioButtonGroup
        :model-value="modelField"
        role="radiogroup"
        :aria-labelledby="`${id}-model-field`"
        :aria-describedby="`${id}-modelField-hint`"
        @update:model-value="(v) => update({ model_field: v })"
      >
        <label class="radio-option">
          <RadioButton value="upstream" />
          {{ t('expertRouting.exposureModelFieldUpstream') }}
        </label>
        <label class="radio-option">
          <RadioButton value="gateway_name" />
          {{ t('expertRouting.exposureModelFieldGatewayName') }}
        </label>
      </RadioButtonGroup>
      <small :id="`${id}-modelField-hint`">{{ t('expertRouting.exposureModelFieldHint') }}</small>
    </div>
    <div class="exposure-field">
      <label :for="`${id}-sseComment`">{{ t('expertRouting.exposureSseComment') }}</label>
      <ToggleSwitch
        :input-id="`${id}-sseComment`"
        :model-value="sseComment"
        :pt="{ input: { 'aria-describedby': `${id}-sseComment-hint` } }"
        @update:model-value="(v) => update({ sse_comment: v })"
      />
      <small :id="`${id}-sseComment-hint`">{{ t('expertRouting.exposureSseCommentHint') }}</small>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import RadioButton from 'primevue/radiobutton';
import RadioButtonGroup from 'primevue/radiobuttongroup';
import ToggleSwitch from 'primevue/toggleswitch';
import type { ExposureConfig } from '@/api/expert-routing';

interface Props {
  exposure: ExposureConfig;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:exposure': [value: ExposureConfig];
}>();

const { t } = useI18n();
const id = useId();

// 归一化默认值与后端 DEFAULT_EXPOSURE 一致。
const headers = computed(() => props.exposure.headers ?? true);
const providerHeader = computed(() => props.exposure.provider_header ?? false);
const modelField = computed(
  () => props.exposure.model_field ?? 'upstream',
);
const sseComment = computed(() => props.exposure.sse_comment ?? false);

function update(patch: Partial<ExposureConfig>) {
  emit('update:exposure', {
    headers: headers.value,
    provider_header: providerHeader.value,
    model_field: modelField.value,
    sse_comment: sseComment.value,
    ...patch,
  });
}
</script>

<style scoped>
.switch-form, .exposure-field {
  display: grid;
  gap: 0.5rem;
  justify-items: start;
}
.switch-form {
  gap: 1rem;
}
.radio-option {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  margin-inline-end: 1rem;
}
</style>
