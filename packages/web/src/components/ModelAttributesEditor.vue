<template>
  <div class="model-attributes-editor">
    <div class="attr-grid">
      <div v-for="attr in numericAttributes" :key="attr.key" class="attr-item">
        <label class="attr-label" :for="`${id}-${attr.key}`">
          {{ attr.labelKey ? t(attr.labelKey) : attr.label }}
          <span :title="attr.descriptionKey ? t(attr.descriptionKey) : attr.description">
            <Info aria-hidden="true" :size="14" />
          </span>
        </label>
        <InputGroup>
          <InputNumber
            v-model="localAttributes[attr.key] as number | null"
            :input-id="`${id}-${attr.key}`"
            :min="attr.min"
            :step="attr.step"
            :max-fraction-digits="COST_PRECISION"
            :use-grouping="false"
            :placeholder="t('modelAttributes.enterValue', { label: attr.labelKey ? t(attr.labelKey) : attr.label })"
            :pt="attr.unit ? { pcInputText: { root: { 'aria-describedby': `${id}-${attr.key}-unit` } } } : undefined"
            variant="outlined"
            size="small"
            show-clear
            fluid
          />
          <InputGroupAddon v-if="attr.unit" :id="`${id}-${attr.key}-unit`" class="attr-unit">
            {{ attr.unit }}
          </InputGroupAddon>
        </InputGroup>
      </div>
    </div>

    <Accordion>
      <AccordionPanel value="advanced">
        <AccordionHeader class="advanced-heading">{{ t('modelAttributes.advanced') }}</AccordionHeader>
        <AccordionContent>
          <div class="attr-grid advanced-options">
            <div v-for="attr in booleanAttributes" :key="attr.key" class="attr-switch">
              <label class="attr-label" :for="`${id}-${attr.key}`">
                {{ attr.labelKey ? t(attr.labelKey) : attr.label }}
                <span :title="attr.descriptionKey ? t(attr.descriptionKey) : attr.description">
                  <Info aria-hidden="true" :size="14" />
                </span>
              </label>
              <ToggleSwitch
                v-model="localAttributes[attr.key] as boolean"
                :input-id="`${id}-${attr.key}`"
              />
            </div>
          </div>
          <div class="headers-field">
            <label :for="`${id}-headers`">{{ t('modelAttributes.customHeaders') }}</label>
            <Textarea
              :id="`${id}-headers`"
              v-model="headersText"
              :aria-describedby="`${id}-headers-hint`"
              placeholder="User-Agent: MyApp/1.0&#10;X-API-Key: your-key&#10;Authorization: Bearer token"
              :rows="4"
              variant="outlined"
              size="small"
              fluid
            />
            <small :id="`${id}-headers-hint`">{{ t('modelAttributes.headersFormat') }}</small>
          </div>
        </AccordionContent>
      </AccordionPanel>
    </Accordion>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, nextTick, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { Info } from 'lucide-vue-next';
import Accordion from 'primevue/accordion';
import AccordionPanel from 'primevue/accordionpanel';
import AccordionHeader from 'primevue/accordionheader';
import AccordionContent from 'primevue/accordioncontent';
import InputGroup from 'primevue/inputgroup';
import InputGroupAddon from 'primevue/inputgroupaddon';
import InputNumber from 'primevue/inputnumber';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import { MODEL_ATTRIBUTE_CONFIGS } from '@/constants/modelAttributes';
import { MILLION, COST_PRECISION } from '@/constants/numbers';
import type { ModelAttributes } from '@/types';

const { t } = useI18n();
const id = useId();

const props = defineProps<{
  modelValue?: ModelAttributes | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: ModelAttributes];
}>();

const localAttributes = ref<ModelAttributes>({});
const headersText = ref<string>('');

const numericAttributes = MODEL_ATTRIBUTE_CONFIGS.filter(attr => attr.type === 'number');
const booleanAttributes = MODEL_ATTRIBUTE_CONFIGS.filter(attr => attr.type === 'boolean');

const isUpdatingFromProps = ref(false);

const COST_KEYS: Array<keyof ModelAttributes> = [
  'input_cost_per_token',
  'output_cost_per_token',
  'input_cost_per_token_cache_hit'
];

function isValidNumber(value: unknown): value is number {
  return typeof value === 'number' && !isNaN(value) && value >= 0;
}

function convertToMtoken(value: unknown): number | null {
  if (!isValidNumber(value)) return null;
  return Number((value * MILLION).toFixed(COST_PRECISION));
}

function convertToToken(value: unknown): number | null {
  if (!isValidNumber(value)) return null;
  return value / MILLION;
}

function headersToText(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
}

function textToHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const lines = text.split('\n').filter(line => line.trim());

  for (const line of lines) {
    const colonIndex = line.indexOf(':');
    if (colonIndex > 0) {
      const key = line.substring(0, colonIndex).trim();
      const value = line.substring(colonIndex + 1).trim();
      if (key && value) {
        headers[key] = value;
      }
    }
  }

  return headers;
}

watch(() => props.modelValue, async (newValue) => {
  isUpdatingFromProps.value = true;
  if (newValue) {
    const converted = { ...newValue };
    COST_KEYS.forEach(key => {
      const value = converted[key];
      if (value !== undefined && value !== null) {
        const mtokenValue = convertToMtoken(value);
        if (mtokenValue !== null) {
          converted[key] = mtokenValue as any;
        }
      }
    });
    localAttributes.value = converted;
    headersText.value = newValue.headers ? headersToText(newValue.headers) : '';
  } else {
    localAttributes.value = {};
    headersText.value = '';
  }
  await nextTick();
  isUpdatingFromProps.value = false;
}, { immediate: true, deep: true });

function cleanAttributeValue(key: keyof ModelAttributes, value: any): number | boolean | string | null {
  if (COST_KEYS.includes(key)) {
    return convertToToken(value);
  }
  return value as any;
}

function buildCleanedAttributes(): ModelAttributes {
  const cleanedValue: ModelAttributes = {};

  Object.entries(localAttributes.value).forEach(([key, value]) => {
    if (value !== null && value !== undefined && value !== '') {
      const typedKey = key as keyof ModelAttributes;
      const finalValue = cleanAttributeValue(typedKey, value);

      if (finalValue !== null) {
        cleanedValue[typedKey] = finalValue as any;
      }
    }
  });

  return cleanedValue;
}

function buildHeaders(parsedHeaders: Record<string, string>): Record<string, string> | undefined {
  if (headersText.value.trim() === '') {
    return undefined;
  }

  if (Object.keys(parsedHeaders).length > 0) {
    const cleanedHeaders: Record<string, string> = {};
    Object.entries(parsedHeaders).forEach(([key, value]) => {
      if (key && value) {
        cleanedHeaders[key] = value;
      }
    });

    if (Object.keys(cleanedHeaders).length > 0) {
      return cleanedHeaders;
    }
  }

  return undefined;
}

function emitValue() {
  if (isUpdatingFromProps.value) return;

  const parsedHeaders = textToHeaders(headersText.value);
  const cleanedValue = buildCleanedAttributes();
  cleanedValue.headers = buildHeaders(parsedHeaders);

  emit('update:modelValue', cleanedValue);
}

watch(localAttributes, () => {
  emitValue();
}, { deep: true });

watch(headersText, () => {
  emitValue();
});

defineExpose({
  syncHeaders: () => {
    emitValue();
  }
});
</script>

<style scoped>
.model-attributes-editor {
  display: grid;
  gap: var(--space-sm);
}

.attr-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-sm) var(--space-md);
}

.attr-item {
  display: grid;
  gap: var(--space-xs);
  min-width: 0;
}

.attr-label {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}

.attr-label span {
  display: flex;
  color: var(--color-neutral-500);
  cursor: help;
}

.attr-item :deep(.p-inputnumber-input) {
  height: var(--model-input-height, 38px);
  min-width: 0;
}

.attr-unit {
  min-width: 4.5rem;
  padding-inline: var(--space-sm);
  background: var(--color-neutral-50);
  color: var(--color-neutral-500);
  font-size: 0.75rem;
  white-space: nowrap;
}

.advanced-heading {
  padding: var(--space-sm) 0;
  color: var(--color-neutral-700);
  font-size: 0.8125rem;
}

.advanced-options {
  margin-bottom: var(--space-md);
}

.attr-switch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
}

.headers-field {
  display: grid;
  gap: var(--space-xs);
}

@media (max-width: 520px) {
  .attr-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
