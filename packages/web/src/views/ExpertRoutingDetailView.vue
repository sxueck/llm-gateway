<template>
  <div class="expert-routing-detail">
    <PageHeader
      eyebrow="ROUTING"
      :title="routing?.name ?? t('expertRouting.detail')"
      :subtitle="t('expertRouting.subtitle')"
    >
      <template #title-extra>
        <Tag
          v-if="routing"
          :severity="routing.enabled ? 'success' : 'secondary'"
          :value="routing.enabled ? t('common.enabled') : t('common.disabled')"
        />
      </template>
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" @click="goBack">
          <ArrowLeft :size="14" aria-hidden="true" />
          <span>{{ t('common.back') }}</span>
        </Button>
        <Tag v-if="isDirty" severity="warn" :value="t('expertRouting.unsavedChanges')" />
        <Button size="small" :disabled="!isDirty || saving" @click="handleSave">
          <LoaderCircle v-if="saving" :size="14" class="spin" aria-hidden="true" />
          <Save v-else :size="14" aria-hidden="true" />
          <span>{{ t('common.save') }}</span>
        </Button>
      </template>
    </PageHeader>

    <div v-if="loading" class="state" role="status" :aria-label="t('common.loading')">
      <ProgressSpinner class="spinner" />
    </div>

    <Tabs v-else v-model:value="activeTab" lazy class="detail-tabs">
      <TabList>
        <Tab value="config">{{ t('expertRouting.tabs.config') }}</Tab>
        <Tab value="simulate">{{ t('expertRouting.tabs.simulate') }}</Tab>
        <Tab value="monitor">{{ t('expertRouting.tabs.monitor') }}</Tab>
        <Tab value="logs">{{ t('expertRouting.tabs.logs') }}</Tab>
      </TabList>
      <TabPanels>
        <TabPanel value="config">
          <div class="config-grid">
            <Panel :title="t('expertRouting.basicInfo')" class="config-card">
              <div class="fields">
                <label class="field">
                  <span class="field__label">{{ t('expertRouting.configName') }}</span>
                  <InputText v-model="form.name" fluid :placeholder="t('expertRouting.configNamePlaceholder')" />
                </label>
                <label class="field">
                  <span class="field__label">{{ t('expertRouting.configDescription') }}</span>
                  <Textarea
                    v-model="form.description"
                    rows="2"
                    fluid
                    :placeholder="t('expertRouting.configDescriptionPlaceholder')"
                  />
                </label>
                <label class="field">
                  <span class="field__label">{{ t('expertRouting.exposedModelName') }}</span>
                  <InputText
                    v-model="form.virtualModelName"
                    fluid
                    :placeholder="t('expertRouting.exposedModelNamePlaceholder')"
                  />
                </label>
              </div>
            </Panel>

            <Panel :title="t('expertRouting.classifier')" class="config-card">
              <div class="stack">
                <div class="classifier-status">
                  <div v-if="jevLoading" class="state state--inline" role="status" :aria-label="t('common.loading')">
                    <ProgressSpinner class="spinner spinner--small" />
                  </div>
                  <div v-else-if="jevStatus" class="status-facts">
                    <span class="fact">
                      {{ t('expertRouting.classifier') }}:
                      <Tag
                        :severity="jevStatus.configured ? 'success' : 'warn'"
                        :value="jevStatus.configured ? t('expertRouting.configured') : t('expertRouting.notConfigured')"
                      />
                    </span>
                    <span v-if="jevStatus.model" class="fact">
                      {{ t('expertRouting.classifierModel') }}:
                      <span class="code">{{ jevStatus.model }}</span>
                    </span>
                    <span class="fact">
                      {{ t('expertRouting.breakerState') }}:
                      <Tag
                        :severity="jevStatus.breaker.open ? 'danger' : 'success'"
                        :value="jevStatus.breaker.open ? t('expertRouting.breakerOpen') : t('expertRouting.breakerClosed')"
                      />
                    </span>
                    <span v-if="jevStatus.breaker.consecutiveFailures > 0" class="fact num">
                      {{ t('expertRouting.consecutiveFailures') }}: {{ jevStatus.breaker.consecutiveFailures }}
                    </span>
                    <Button size="small" variant="text" severity="secondary" @click="loadJevStatus">
                      <RefreshCw :size="14" aria-hidden="true" />
                      <span>{{ t('common.refresh') }}</span>
                    </Button>
                  </div>
                  <span v-else class="cell-muted">{{ t('expertRouting.statusLoadFailed') }}</span>
                </div>

                <Message v-if="jevStatus?.breaker.open" severity="error">
                  <div v-if="jevStatus.breaker.openUntil">
                    {{ t('expertRouting.openUntil') }}: {{ formatTimestamp(jevStatus.breaker.openUntil) }}
                  </div>
                  <div v-if="jevStatus.breaker.lastError">
                    {{ t('expertRouting.lastError') }}: {{ jevStatus.breaker.lastError }}
                  </div>
                </Message>
                <Message v-if="jevStatus && !jevStatus.configured" severity="warn">
                  {{ t('expertRouting.ui.classifierUnavailable') }}
                </Message>

                <hr class="rule" />

                <div class="fields">
                  <label class="field">
                    <span class="field__label">{{ t('expertRouting.timeoutMs') }}</span>
                    <InputNumber v-model="form.classifier.timeout_ms" :min="100" :step="500" fluid />
                    <small class="field__hint">{{ t('expertRouting.timeoutMsHint') }}</small>
                  </label>
                  <div class="field">
                    <span :id="`${uid}-low-confidence`" class="field__label">{{ t('expertRouting.onLowConfidence') }}</span>
                    <RadioButtonGroup
                      v-model="form.classifier.on_low_confidence"
                      class="choices"
                      :aria-labelledby="`${uid}-low-confidence`"
                    >
                      <label v-for="option in LOW_CONFIDENCE_OPTIONS" :key="option.value" class="choice">
                        <RadioButton :value="option.value" />
                        <span>{{ t(option.label) }}</span>
                      </label>
                    </RadioButtonGroup>
                    <small class="field__hint">{{ t('expertRouting.onLowConfidenceHint') }}</small>
                  </div>
                  <label class="field">
                    <span class="field__label">{{ t('expertRouting.minConfidence') }}</span>
                    <InputNumber v-model="form.classifier.min_confidence" :min="0" :max="1" :step="0.05" fluid />
                    <small class="field__hint">{{ t('expertRouting.minConfidenceHint') }}</small>
                  </label>
                </div>
              </div>
            </Panel>

            <Panel :title="t('expertRouting.tierBoard')" class="config-card config-card--wide">
              <TierBoard
                v-model:experts="form.experts"
                :routing-id="routingId"
                :resolve-model-label="resolveModelLabel"
              />
            </Panel>

            <div class="config-section config-card--wide">
              <h3>{{ t('expertRouting.ui.advancedSettings') }}</h3>
              <span class="cell-muted">{{ t('expertRouting.ui.advancedSettingsHint') }}</span>
            </div>

            <Panel :title="t('expertRouting.sessionPolicy')" class="config-card">
              <SessionPolicyForm v-model:policy="form.sessionPolicy" />
            </Panel>

            <Panel :title="t('expertRouting.preprocessingTitle')" class="config-card">
              <div class="switch-list">
                <div v-for="item in PREPROCESSING_SWITCHES" :key="item.key" class="switch-row">
                  <div class="switch-row__text">
                    <label class="switch-row__label" :for="`${uid}-${item.key}`">{{ t(item.label) }}</label>
                    <span :id="`${uid}-${item.key}-hint`" class="field__hint">{{ t(item.hint) }}</span>
                  </div>
                  <ToggleSwitch
                    :input-id="`${uid}-${item.key}`"
                    v-model="form.preprocessing[item.key]"
                    :pt="{ input: { 'aria-describedby': `${uid}-${item.key}-hint` } }"
                  />
                </div>
              </div>
            </Panel>

            <Panel :title="t('expertRouting.failOpenStrategy')" class="config-card">
              <div class="fields">
                <div class="field">
                  <span :id="`${uid}-fail-open`" class="field__label">{{ t('expertRouting.ui.failureAction') }}</span>
                  <RadioButtonGroup
                    v-model="form.failOpen"
                    class="choices"
                    :aria-labelledby="`${uid}-fail-open`"
                  >
                    <label v-for="option in FAIL_OPEN_OPTIONS" :key="option.value" class="choice">
                      <RadioButton :value="option.value" />
                      <span>{{ t(option.label) }}</span>
                    </label>
                  </RadioButtonGroup>
                  <small class="field__hint">{{ t('expertRouting.failOpenStrategyHint') }}</small>
                </div>
                <div v-if="form.failOpen === 'fallback'" class="field fallback-selector">
                  <span class="field__label">{{ t('expertRouting.fallbackModel') }}</span>
                  <ModelSelector
                    v-model:type="fallbackType"
                    v-model:model-id="fallbackModelId"
                    v-model:provider-id="fallbackProviderId"
                    v-model:model="fallbackModelName"
                    :provider-options="providerOptions"
                    :virtual-model-options="virtualModelOptions"
                  />
                </div>
              </div>
            </Panel>

            <Panel :title="t('expertRouting.exposure')" class="config-card">
              <ExposureSettings v-model:exposure="form.exposure" />
            </Panel>

            <div class="config-actions config-card--wide">
              <span class="config-actions__state" :class="{ 'config-actions__state--dirty': isDirty }" aria-live="polite">
                {{ isDirty ? t('expertRouting.unsavedChanges') : t('expertRouting.ui.savedState') }}
              </span>
              <Button size="small" :disabled="!isDirty || saving" @click="handleSave">
                <LoaderCircle v-if="saving" :size="14" class="spin" aria-hidden="true" />
                <Save v-else :size="14" aria-hidden="true" />
                <span>{{ t('common.save') }}</span>
              </Button>
            </div>
          </div>
        </TabPanel>

        <TabPanel value="simulate">
          <RoutingSimulator
            :routing-id="routingId"
            :experts="form.experts"
            :preprocessing="form.preprocessing"
            :draft="isDirty"
            :resolve-expert-label="resolveExpertLabel"
          />
        </TabPanel>

        <TabPanel value="monitor">
          <ExpertRoutingStatistics :config-id="routingId" />
        </TabPanel>

        <TabPanel value="logs">
          <RoutingLogTable :config-id="routingId" />
        </TabPanel>
      </TabPanels>
    </Tabs>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import ProgressSpinner from 'primevue/progressspinner';
import RadioButton from 'primevue/radiobutton';
import RadioButtonGroup from 'primevue/radiobuttongroup';
import Tab from 'primevue/tab';
import TabList from 'primevue/tablist';
import TabPanel from 'primevue/tabpanel';
import TabPanels from 'primevue/tabpanels';
import Tabs from 'primevue/tabs';
import Tag from 'primevue/tag';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import { ArrowLeft, LoaderCircle, RefreshCw, Save } from 'lucide-vue-next';
import {
  expertRoutingApi,
  type ClassifierConfig,
  type ExpertRouting,
  type ExpertTarget,
  type ExposureConfig,
  type FailOpenPolicy,
  type FallbackConfig,
  type JevStatus,
  type PreprocessingConfig,
  type SessionPolicy,
  type UpdateExpertRoutingRequest,
} from '@/api/expert-routing';
import PageHeader from '@/components/PageHeader.vue';
import Panel from '@/components/ui/Panel.vue';
import TierBoard from '@/components/TierBoard.vue';
import SessionPolicyForm from '@/components/SessionPolicyForm.vue';
import ExposureSettings from '@/components/ExposureSettings.vue';
import RoutingSimulator from '@/components/RoutingSimulator.vue';
import ExpertRoutingStatistics from '@/components/ExpertRoutingStatistics.vue';
import RoutingLogTable from '@/components/RoutingLogTable.vue';
import ModelSelector from '@/components/ModelSelector.vue';
import { useNotify } from '@/composables/useNotify';
import { useProviderStore } from '@/stores/provider';
import { useModelStore } from '@/stores/model';
import { formatTimestamp } from '@/utils/common';
import { createDefaultSessionPolicy } from '@/utils/expert-routing';

interface DetailForm {
  name: string;
  description: string;
  virtualModelName: string;
  failOpen: FailOpenPolicy;
  preprocessing: PreprocessingConfig;
  experts: ExpertTarget[];
  fallback: FallbackConfig | null;
  sessionPolicy: SessionPolicy;
  classifier: {
    timeout_ms: number | null;
    on_low_confidence: 'escalate' | 'keep';
    min_confidence: number | null;
  };
  exposure: ExposureConfig;
}

const { t } = useI18n();
const notify = useNotify();
const route = useRoute();
const router = useRouter();
const providerStore = useProviderStore();
const modelStore = useModelStore();
const uid = useId();

const LOW_CONFIDENCE_OPTIONS: ReadonlyArray<{ value: 'escalate' | 'keep'; label: string }> = [
  { value: 'escalate', label: 'expertRouting.escalateToHigh' },
  { value: 'keep', label: 'expertRouting.keepVerdict' },
];

const FAIL_OPEN_OPTIONS: ReadonlyArray<{ value: FailOpenPolicy; label: string }> = [
  { value: 'fallback', label: 'expertRouting.failOpenFallback' },
  { value: 'parent', label: 'expertRouting.failOpenParent' },
  { value: 'error', label: 'expertRouting.failOpenError' },
];

const PREPROCESSING_SWITCHES: ReadonlyArray<{ key: keyof PreprocessingConfig; label: string; hint: string }> = [
  { key: 'strip_tools', label: 'expertRouting.stripTools', hint: 'expertRouting.stripToolsHint' },
  { key: 'strip_files', label: 'expertRouting.stripFiles', hint: 'expertRouting.stripFilesHint' },
  { key: 'strip_code_blocks', label: 'expertRouting.stripCodeBlocks', hint: 'expertRouting.stripCodeBlocksHint' },
  { key: 'strip_system_prompt', label: 'expertRouting.stripSystemPrompt', hint: 'expertRouting.stripSystemPromptHint' },
];

const routingId = computed(() => String(route.params.id ?? ''));

const routing = ref<ExpertRouting | null>(null);
const loading = ref(false);
const saving = ref(false);
const activeTab = ref('config');
const jevStatus = ref<JevStatus | null>(null);
const jevLoading = ref(false);

const form = ref<DetailForm>(createEmptyForm());
const savedSnapshot = ref('');

function createEmptyForm(): DetailForm {
  return {
    name: '',
    description: '',
    virtualModelName: '',
    failOpen: 'fallback',
    preprocessing: {
      strip_tools: false,
      strip_files: false,
      strip_code_blocks: false,
      strip_system_prompt: false,
    },
    experts: [],
    fallback: null,
    sessionPolicy: createDefaultSessionPolicy(),
    classifier: {
      timeout_ms: null,
      on_low_confidence: 'escalate',
      min_confidence: null,
    },
    exposure: {},
  };
}

const providerOptions = computed(() =>
  providerStore.providers
    .filter((p) => p.enabled)
    .map((p) => ({ label: p.name, value: p.id })),
);

const virtualModelOptions = computed(() =>
  modelStore.models
    .filter((m) => m.isVirtual && m.expertRoutingId !== routingId.value)
    .map((m) => ({ label: m.name, value: m.id })),
);

const fallbackType = computed<'virtual' | 'real'>({
  get: () => form.value.fallback?.type ?? 'virtual',
  set: (value) => patchFallback({ type: value }),
});
const fallbackModelId = computed<string>({
  get: () => form.value.fallback?.model_id ?? '',
  set: (value) => patchFallback({ model_id: value }),
});
const fallbackProviderId = computed<string>({
  get: () => form.value.fallback?.provider_id ?? '',
  set: (value) => patchFallback({ provider_id: value }),
});
const fallbackModelName = computed<string>({
  get: () => form.value.fallback?.model ?? '',
  set: (value) => patchFallback({ model: value }),
});

function patchFallback(patch: Partial<FallbackConfig>) {
  const base: FallbackConfig =
    form.value.fallback ?? { type: 'virtual', model_id: '' };
  form.value.fallback = { ...base, ...patch };
}

function applyRouting(record: ExpertRouting) {
  routing.value = record;
  const config = record.config;
  form.value = {
    name: record.name,
    description: record.description ?? '',
    virtualModelName: record.virtualModel?.name ?? '',
    failOpen: config.fail_open ?? 'fallback',
    preprocessing: {
      strip_tools: config.preprocessing?.strip_tools ?? false,
      strip_files: config.preprocessing?.strip_files ?? false,
      strip_code_blocks: config.preprocessing?.strip_code_blocks ?? false,
      strip_system_prompt: config.preprocessing?.strip_system_prompt ?? false,
    },
    experts: config.experts ?? [],
    fallback: config.fallback ? { ...config.fallback } : null,
    sessionPolicy: config.session_policy ?? createDefaultSessionPolicy(),
    classifier: {
      timeout_ms: config.classifier?.timeout_ms ?? null,
      on_low_confidence: config.classifier?.on_low_confidence ?? 'escalate',
      min_confidence: config.classifier?.min_confidence ?? null,
    },
    exposure: config.exposure ? { ...config.exposure } : {},
  };
  savedSnapshot.value = JSON.stringify(buildPayload());
}

function buildPayload(): UpdateExpertRoutingRequest {
  const classifier: ClassifierConfig = {
    timeout_ms: form.value.classifier.timeout_ms ?? undefined,
    on_low_confidence: form.value.classifier.on_low_confidence,
    min_confidence: form.value.classifier.min_confidence ?? undefined,
  };
  return {
    name: form.value.name,
    description: form.value.description,
    virtualModelName: form.value.virtualModelName.trim() || undefined,
    fail_open: form.value.failOpen,
    preprocessing: { ...form.value.preprocessing },
    experts: form.value.experts,
    fallback:
      form.value.failOpen === 'fallback' ? form.value.fallback ?? null : null,
    session_policy: { ...form.value.sessionPolicy },
    classifier,
    exposure: { ...form.value.exposure },
  };
}

const isDirty = computed(
  () =>
    !loading.value &&
    routing.value !== null &&
    JSON.stringify(buildPayload()) !== savedSnapshot.value,
);

function resolveModelLabel(expert: ExpertTarget): string {
  if (expert.type === 'virtual') {
    if (expert.model_id) {
      const model = modelStore.models.find(
        (m) => m.isVirtual && m.id === expert.model_id,
      );
      if (model) return model.name;
    }
  } else {
    const model = modelStore.models.find(
      (m) =>
        !m.isVirtual &&
        m.providerId === expert.provider_id &&
        m.modelIdentifier === expert.model,
    );
    if (model) return model.name;
  }
  return expert.model || expert.model_id || expert.id;
}

function resolveExpertLabel(expertId: string): string {
  const expert = form.value.experts.find((e) => e.id === expertId);
  return expert ? resolveModelLabel(expert) : expertId;
}

async function loadRouting() {
  loading.value = true;
  try {
    applyRouting(await expertRoutingApi.getById(routingId.value));
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'));
  } finally {
    loading.value = false;
  }
}

async function loadJevStatus() {
  jevLoading.value = true;
  try {
    jevStatus.value = await expertRoutingApi.getJevStatus();
  } catch {
    jevStatus.value = null;
  } finally {
    jevLoading.value = false;
  }
}

async function handleSave() {
  if (!form.value.name.trim()) {
    notify.warning(t('validation.required'));
    return;
  }
  saving.value = true;
  try {
    const updated = await expertRoutingApi.update(
      routingId.value,
      buildPayload(),
    );
    applyRouting(updated);
    notify.success(t('expertRouting.updateSuccess'));
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'));
  } finally {
    saving.value = false;
  }
}

function goBack() {
  router.push({ name: 'ExpertRouting' });
}

onMounted(async () => {
  await Promise.all([
    providerStore.fetchProviders(),
    modelStore.fetchModels(),
  ]);
  await Promise.all([loadRouting(), loadJevStatus()]);
});
</script>

<style scoped>
.expert-routing-detail {
  max-width: 1360px;
  margin: 0 auto;
}

.stack,
.fields {
  display: grid;
  gap: 12px;
}

/* ---- 表单字段：标签在上、提示在下 ---- */
.field {
  display: grid;
  gap: 6px;
  min-width: 0;
}

.field__label {
  font-size: 12px;
  font-weight: 500;
  color: var(--color-neutral-600);
}

.field__hint {
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-muted);
}

.choices {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
}

.choice {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--color-neutral-800);
  cursor: pointer;
}

.fallback-selector > :deep(div) {
  width: 100%;
}

/* ---- 开关行：左文案右开关 ---- */
.switch-list {
  display: grid;
}

.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--color-line);
}

.switch-row:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}

.switch-row:first-child {
  padding-top: 0;
}

.switch-row__text {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.switch-row__label {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-neutral-800);
  cursor: pointer;
}

/* ---- 分类器状态 ---- */
.status-facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 20px;
  font-size: 13px;
  color: var(--color-neutral-800);
}

.fact {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.code,
.num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.cell-muted {
  font-size: 13px;
  color: var(--color-neutral-600);
}

.rule {
  margin: 4px 0;
  border: 0;
  border-top: 1px solid var(--color-line);
}

/* ---- 加载态 ---- */
.state {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 48px 0;
}

.state--inline {
  padding: 4px 0;
}

.spinner {
  width: 28px;
  height: 28px;
}

.spinner--small {
  width: 18px;
  height: 18px;
}

/* ---- 配置区布局 ---- */
.config-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-items: stretch;
  padding-top: 4px;
}

.config-grid > .panel {
  margin-bottom: 0;
}

.config-card {
  min-width: 0;
}

.config-card--wide {
  grid-column: 1 / -1;
}

.config-section {
  padding: 12px 0 0;
}

.config-section h3 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--color-ink);
}

.config-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.config-actions__state {
  font-size: 13px;
  color: var(--color-neutral-600);
}

.config-actions__state--dirty {
  color: var(--color-warning);
  font-weight: 500;
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .config-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 600px) {
  .status-facts {
    align-items: flex-start;
    flex-direction: column;
  }

  .config-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .config-actions .p-button {
    justify-content: center;
  }
}
</style>
