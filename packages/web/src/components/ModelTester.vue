<template>
  <div class="model-tester">
    <div class="tester-toolbar">
      <span class="model-info">
        <strong>{{ model.name }}</strong>
        <span class="model-identifier">{{ model.modelIdentifier }}</span>
      </span>
      <div class="tester-actions">
        <Select
          v-if="protocolOptions.length > 1"
          v-model="selectedProtocol"
          :options="protocolOptions"
          optionLabel="label"
          optionValue="value"
          size="small"
          class="protocol-picker"
          :aria-label="t('models.protocol')"
          @update:modelValue="testResult = null"
        />
        <Button
          type="button"
          severity="secondary"
          size="small"
          :aria-label="testing ? t('common.testing') : t('common.startTest')"
          @click="handleTest" :disabled="testing">
          <span v-if="testing" class="ui-button-spinner" aria-hidden="true" />
          <template v-else><Zap :size="14" aria-hidden="true" /></template>
          {{ testing ? t('common.testing') : t('common.startTest') }}
        </Button>
      </div>
    </div>

    <div v-if="testResult" class="test-result">
      <div class="result-card">
        <section class="endpoint-result">
          <div class="endpoint-header">
            <Divider align="center" style="margin: 8px 0">
              <span class="endpoint-title">{{ getChatEndpointName() }}</span>
              <Tag
                :severity="testResult.chat.success ? 'success' : 'danger'"
                :value="testResult.chat.success ? t('common.success') : t('common.failed')"
                rounded
              />
            </Divider>
          </div>

          <dl class="result-stats">
            <div class="stat-row">
              <dt>{{ t('common.responseTime') }}</dt>
              <dd :class="`response-time response-time-${getResponseTimeType(testResult.chat.responseTime)}`">
                {{ testResult.chat.responseTime }}ms
              </dd>
            </div>
            <div class="stat-row" v-if="testResult.chat.status">
              <dt>{{ t('apiRequests.statusCode') }}</dt>
              <dd>
                <Tag :severity="testResult.chat.status < 400 ? 'success' : 'danger'" :value="String(testResult.chat.status)" />
              </dd>
            </div>
          </dl>

          <div v-if="testResult.chat.success && testResult.chat.response" class="response-section">
            <pre class="response-content">{{ testResult.chat.response.content }}</pre>

            <dl v-if="testResult.chat.response.usage" class="result-stats usage-info">
              <div class="stat-row">
                <dt>{{ t('apiRequests.inputTokens') }}</dt>
                <dd>{{ getInputTokens(testResult.chat.response.usage) }}</dd>
              </div>
              <div class="stat-row">
                <dt>{{ t('apiRequests.outputTokens') }}</dt>
                <dd>{{ getOutputTokens(testResult.chat.response.usage) }}</dd>
              </div>
              <div class="stat-row">
                <dt>{{ t('models.totalTokens') }}</dt>
                <dd>{{ getTotalTokens(testResult.chat.response.usage) }}</dd>
              </div>
            </dl>
          </div>

          <pre v-if="!testResult.chat.success && testResult.chat.error" class="error-content">{{ testResult.chat.error }}</pre>
        </section>

        <section class="endpoint-result" v-if="!isAnthropicProtocol() && !isGoogleProtocol()">
          <div class="endpoint-header">
            <Divider align="center" style="margin: 8px 0">
              <span class="endpoint-title">Responses API</span>
              <Tag
                :severity="testResult.responses.success ? 'success' : 'danger'"
                :value="testResult.responses.success ? t('common.success') : t('common.failed')"
                rounded
              />
            </Divider>
          </div>

          <dl class="result-stats">
            <div class="stat-row">
              <dt>{{ t('common.responseTime') }}</dt>
              <dd :class="`response-time response-time-${getResponseTimeType(testResult.responses.responseTime)}`">
                {{ testResult.responses.responseTime }}ms
              </dd>
            </div>
            <div class="stat-row" v-if="testResult.responses.status">
              <dt>{{ t('apiRequests.statusCode') }}</dt>
              <dd>
                <Tag :severity="testResult.responses.status < 400 ? 'success' : 'danger'" :value="String(testResult.responses.status)" />
              </dd>
            </div>
          </dl>

          <div v-if="testResult.responses.success && testResult.responses.response" class="response-section">
            <pre class="response-content">{{ testResult.responses.response.content }}</pre>

            <dl v-if="testResult.responses.response.usage" class="result-stats usage-info">
              <div class="stat-row">
                <dt>{{ t('apiRequests.inputTokens') }}</dt>
                <dd>{{ getInputTokens(testResult.responses.response.usage) }}</dd>
              </div>
              <div class="stat-row">
                <dt>{{ t('apiRequests.outputTokens') }}</dt>
                <dd>{{ getOutputTokens(testResult.responses.response.usage) }}</dd>
              </div>
              <div class="stat-row">
                <dt>{{ t('models.totalTokens') }}</dt>
                <dd>{{ getTotalTokens(testResult.responses.response.usage) }}</dd>
              </div>
            </dl>
          </div>

          <pre v-if="!testResult.responses.success && testResult.responses.error" class="error-content">{{ testResult.responses.error }}</pre>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import Select from 'primevue/select';
import Tag from 'primevue/tag';
import { Zap } from 'lucide-vue-next';
import Divider from 'primevue/divider';
import { modelApi } from '@/api/model';
import { useNotify } from '@/composables/useNotify';
import { PROTOCOL_OPTIONS } from '@/utils/protocol-utils';
import type { Model } from '@/types';

const { t } = useI18n();

interface EndpointTestResult {
  success: boolean;
  status?: number;
  message: string;
  responseTime: number;
  response?: {
    content: string;
    usage?: any;
  };
  error?: string;
}

interface TestResult {
  chat: EndpointTestResult;
  responses: EndpointTestResult;
  timestamp: number;
}

interface Props {
  model: Model;
}

const props = defineProps<Props>();
const message = useNotify();

const testing = ref(false);
const testResult = ref<TestResult | null>(null);

// 探测协议：多协议模型由用户选择，单协议模型不展示选择器
const supportedProtocols = computed(() =>
  props.model.supportedProtocols?.length
    ? props.model.supportedProtocols
    : ['openai'],
);

const protocolOptions = computed(() =>
  PROTOCOL_OPTIONS.filter((option) =>
    supportedProtocols.value.includes(option.value),
  ),
);

const selectedProtocol = ref(supportedProtocols.value[0]);

async function handleTest() {
  if (props.model.isVirtual) {
    message.warning(t('models.testWarning'));
    return;
  }

  testing.value = true;
  try {
    // 只有用户可选时才显式传协议；否则走后端默认，避免将未知协议串递成 400
    const result = await modelApi.test(
      props.model.id,
      protocolOptions.value.length > 1 ? selectedProtocol.value : undefined,
    );
    const testData: TestResult = {
      chat: result.chat,
      responses: result.responses,
      timestamp: Date.now(),
    };

    testResult.value = testData;

    const chatSuccess = result.chat.success;
    const responsesSuccess = result.responses.success;

    if (isAnthropicProtocol()) {
      if (chatSuccess) {
        message.success(t('models.endpointTestPassed'));
      } else {
        message.error(t('models.endpointTestFailed'));
      }
    } else {
      if (chatSuccess && responsesSuccess) {
        message.success(t('models.bothPassed'));
      } else if (chatSuccess || responsesSuccess) {
        message.warning(t('models.partialPassed'));
      } else {
        message.error(t('models.bothFailed'));
      }
    }
  } catch (error: any) {
    const testData: TestResult = {
      chat: {
        success: false,
        message: t('messages.requestFailed'),
        responseTime: 0,
        error: error.message,
      },
      responses: {
        success: false,
        message: t('messages.requestFailed'),
        responseTime: 0,
        error: error.message,
      },
      timestamp: Date.now(),
    };

    testResult.value = testData;
    message.error(t('models.testFailed'));
  } finally {
    testing.value = false;
  }
}

function getResponseTimeType(responseTime: number): 'default' | 'success' | 'warning' | 'error' {
  if (responseTime < 1000) return 'success';
  if (responseTime < 3000) return 'warning';
  return 'error';
}

const effectiveProtocol = computed(() => selectedProtocol.value);

function isAnthropicProtocol(): boolean {
  return effectiveProtocol.value === 'anthropic';
}

function isGoogleProtocol(): boolean {
  return effectiveProtocol.value === 'google';
}

function getChatEndpointName(): string {
  const protocol = effectiveProtocol.value;
  if (protocol === 'anthropic') {
    return 'Messages API (Anthropic)';
  } else if (protocol === 'google') {
    return t('models.geminiNative');
  }
  return 'Chat Completions API (OpenAI)';
}

function getInputTokens(usage: any): number {
  // Gemini: promptTokenCount, OpenAI: prompt_tokens, Anthropic: input_tokens
  const base = (usage?.promptTokenCount ?? usage?.input_tokens ?? usage?.prompt_tokens ?? 0);
  const cached = (usage?.input_tokens_details?.cached_tokens ?? usage?.prompt_tokens_details?.cached_tokens ?? 0);
  return base === 0 ? base + cached : base;
}

function getOutputTokens(usage: any): number {
  // Gemini: candidatesTokenCount, OpenAI: completion_tokens, Anthropic: output_tokens
  return usage?.candidatesTokenCount || usage?.output_tokens || usage?.completion_tokens || 0;
}

function getTotalTokens(usage: any): number {
  // Gemini: totalTokenCount, OpenAI/Anthropic: total_tokens
  if (usage?.totalTokenCount) {
    return usage.totalTokenCount;
  }
  if (usage?.total_tokens) {
    return usage.total_tokens;
  }
  return getInputTokens(usage) + getOutputTokens(usage);
}
</script>

<style scoped>
.model-tester {
  padding: 16px;
}

.tester-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.model-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.model-identifier {
  color: var(--color-muted);
  font-size: 13px;
}

.tester-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.protocol-picker {
  width: 168px;
}

.test-result {
  margin-top: 16px;
}

.result-card {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 16px;
}

.endpoint-result + .endpoint-result {
  margin-top: 16px;
}

.endpoint-header :deep(.p-divider-content) {
  display: flex;
  align-items: center;
  white-space: nowrap;
}

.endpoint-title {
  font-weight: bold;
  margin-right: 8px;
}

.result-stats {
  margin: 12px 0 0;
  display: grid;
  gap: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.result-stats .stat-row {
  display: grid;
  grid-template-columns: 160px 1fr;
}

.stat-row dt,
.stat-row dd {
  margin: 0;
  padding: 6px 10px;
  font-size: 13px;
  border-bottom: 1px solid var(--color-border);
}

.stat-row:last-child dt,
.stat-row:last-child dd {
  border-bottom: none;
}

.stat-row dt {
  font-weight: bold;
  background: var(--color-bg-subtle);
}

.stat-row dd {
  display: flex;
  align-items: center;
  gap: 8px;
}

.response-time-success {
  color: var(--color-success);
}

.response-time-warning {
  color: var(--color-warning);
}

.response-time-error,
.response-time-default {
  color: var(--color-error);
}

.response-section,
.error-section {
  margin-top: 12px;
}

.response-content,
.error-content {
  margin: 0;
  padding: 10px 12px;
  font-family: var(--font-mono);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
  background: var(--color-bg-subtle);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  max-height: 200px;
  overflow-y: auto;
}

.usage-info {
  margin-top: 8px;
}
</style>
