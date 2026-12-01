<template>
  <div class="model-selector">
    <div class="model-field">
      <div :id="`${id}-type`">{{ t('expertRouting.modelType') }} *</div>
      <RadioButtonGroup v-model="localType" class="model-type-radio" role="radiogroup" aria-required="true" :aria-labelledby="`${id}-type`">
        <label class="radio-option">
          <RadioButton value="virtual" />
          {{ t('expertRouting.virtualModel') }}
        </label>
        <label class="radio-option">
          <RadioButton value="real" />
          {{ t('expertRouting.realModel') }}
        </label>
      </RadioButtonGroup>
    </div>

    <div v-if="localType === 'virtual'" class="model-field">
      <label :for="`${id}-virtual`">{{ t('expertRouting.virtualModel') }} *</label>
      <Select
        v-model="localModelId"
        :input-id="`${id}-virtual`"
        :options="virtualModelOptions"
        option-label="label"
        option-value="value"
        variant="outlined"
        :placeholder="t('expertRouting.selectVirtualModel')"
        aria-required="true"
        fluid
      />
    </div>

    <template v-else>
      <div class="model-field">
        <label :for="`${id}-provider`">{{ t('expertRouting.selectProvider') }} *</label>
        <Select
          v-model="localProviderId"
          :input-id="`${id}-provider`"
          :options="providerOptions"
          option-label="label"
          option-value="value"
          variant="outlined"
          :placeholder="t('expertRouting.selectProvider')"
          aria-required="true"
          fluid
          @update:model-value="handleProviderChange"
        />
      </div>
      <div class="model-field">
        <label :for="`${id}-model`">{{ t('expertRouting.modelName') }} *</label>
        <Select
          v-model="localModel"
          :input-id="`${id}-model`"
          :options="providerModelOptions"
          option-label="label"
          option-value="value"
          variant="outlined"
          :placeholder="t('expertRouting.selectModel')"
          :disabled="!localProviderId"
          :loading="loadingModels"
          aria-required="true"
          filter
          fluid
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import RadioButton from 'primevue/radiobutton';
import RadioButtonGroup from 'primevue/radiobuttongroup';
import Select from 'primevue/select';
import { useProviderModels } from '@/composables/useProviderModels';

const { t } = useI18n();
const id = useId();

interface Props {
  type: 'virtual' | 'real';
  modelId?: string;
  providerId?: string;
  model?: string;
  providerOptions: Array<{ label: string; value: string }>;
  virtualModelOptions: Array<{ label: string; value: string }>;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:type': [value: 'virtual' | 'real'];
  'update:modelId': [value: string];
  'update:providerId': [value: string];
  'update:model': [value: string];
}>();

const localType = computed({
  get: () => props.type,
  set: (val) => emit('update:type', val)
});

const localModelId = computed({
  get: () => props.modelId || '',
  set: (val) => emit('update:modelId', val)
});

const localProviderId = computed({
  get: () => props.providerId || '',
  set: (val) => emit('update:providerId', val)
});

const localModel = computed({
  get: () => props.model || '',
  set: (val) => emit('update:model', val)
});

const { options: providerModelOptions, loading: loadingModels } = useProviderModels(
  () => props.providerId,
);

function handleProviderChange() {
  localModel.value = '';
}
</script>


<style scoped>
.model-selector, .model-field {
  display: grid;
  gap: 0.5rem;
}
.model-selector {
  gap: 1rem;
}
.radio-option {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  margin-inline-end: 1rem;
}
</style>
