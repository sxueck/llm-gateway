<template>
  <div class="playground-page">
    <PageHeader
      eyebrow="PLAYGROUND"
      :title="t('playground.title')"
      :subtitle="t('playground.subtitle')"
    >
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" :disabled="streaming" @click="clearConversation">
          <Trash2 :size="14" aria-hidden="true" />
          {{ t('playground.actions.clearConversation') }}
        </Button>
        <Button
          size="small"
          severity="secondary"
          variant="outlined"
          :disabled="!virtualKeyId || modelsLoading"
          @click="refreshModels"
        >
          <LoaderCircle v-if="modelsLoading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          {{ t('playground.actions.refreshModels') }}
        </Button>
      </template>
    </PageHeader>

    <div class="playground-grid">
      <Panel :title="t('playground.config.title')">
        <div class="config-fields">
          <div class="config-field">
            <span id="playground-key-label" class="config-label">{{ t('playground.config.virtualKey') }}</span>
            <Select
              v-model="virtualKeyId"
              :options="virtualKeyOptions"
              option-label="label"
              option-value="value"
              option-disabled="disabled"
              :filter-fields="['label', 'maskedKey']"
              :selection-message="selectedVirtualKey?.label"
              :empty-selection-message="t('playground.config.virtualKeyPlaceholder')"
              :placeholder="t('playground.config.virtualKeyPlaceholder')"
              aria-labelledby="playground-key-label"
              v-bind="selectFilterLabels"
              filter
              reset-filter-on-hide
              fluid
              @change="onVirtualKeyChange"
            >
              <template #option="{ option }">
                <span class="vk-option">
                  <span class="vk-option-name">{{ option.label }}</span>
                  <span v-if="option.maskedKey && option.maskedKey !== option.label" class="vk-option-key">
                    {{ option.maskedKey }}
                  </span>
                </span>
              </template>
              <template #value="{ placeholder }">
                <span v-if="selectedVirtualKey" class="vk-option">
                  <span class="vk-option-name">{{ selectedVirtualKey.label }}</span>
                  <span v-if="selectedVirtualKey.maskedKey !== selectedVirtualKey.label" class="vk-option-key">
                    {{ selectedVirtualKey.maskedKey }}
                  </span>
                </span>
                <span v-else>{{ placeholder }}</span>
              </template>
            </Select>
          </div>

          <div class="config-field">
            <span id="playground-model-label" class="config-label">{{ t('playground.config.model') }}</span>
            <Select
              v-model="model"
              :options="modelOptions"
              option-label="label"
              option-value="value"
              :placeholder="t('playground.config.modelPlaceholder')"
              :selection-message="model ?? undefined"
              :empty-selection-message="t('playground.config.modelPlaceholder')"
              :loading="modelsLoading"
              :disabled="!virtualKeyId || modelsLoading"
              aria-labelledby="playground-model-label"
              v-bind="selectFilterLabels"
              filter
              reset-filter-on-hide
              fluid
            />
            <Message v-if="modelsError" severity="warn" size="small">
              {{ t('playground.models.loadFailed') }}: {{ modelsError }}
            </Message>
          </div>

          <div class="config-field">
            <span id="playground-protocol-label" class="config-label">{{ t('playground.config.protocol') }}</span>
            <SelectButton
              v-model="protocol"
              :options="protocolOptions"
              option-label="label"
              option-value="value"
              aria-labelledby="playground-protocol-label"
              :allow-empty="false"
              :pt="{ pcToggleButton: { root: { class: 'protocol-option' } } }"
              class="protocol-group"
            />
          </div>

          <div class="config-field slider-field">
            <div class="config-label">
              <span id="playground-temperature-label">{{ t('playground.config.temperature') }}</span>
              <span class="config-value">{{ temperature.toFixed(2) }}</span>
            </div>
            <Slider v-model="temperature" :min="0" :max="2" :step="0.05" aria-labelledby="playground-temperature-label" />
          </div>

          <div class="config-field slider-field">
            <div class="config-label">
              <span id="playground-top-p-label">{{ t('playground.config.topP') }}</span>
              <span class="config-value">{{ topP.toFixed(2) }}</span>
            </div>
            <Slider v-model="topP" :min="0" :max="1" :step="0.05" aria-labelledby="playground-top-p-label" />
          </div>

          <div class="config-field">
            <label for="playground-max-tokens" class="config-label">{{ t('playground.config.maxTokens') }}</label>
            <div class="max-tokens-field">
              <InputNumber
                v-model="maxTokens"
                input-id="playground-max-tokens"
                :min="1"
                :step="128"
                :max-fraction-digits="0"
                :use-grouping="false"
                :placeholder="t('playground.config.maxTokensPlaceholder')"
                show-buttons
                fluid
              />
              <Button
                size="small"
                severity="secondary"
                variant="outlined"
                :disabled="maxTokens === null"
                @click="maxTokens = null"
              >
                {{ t('common.clear') }}
              </Button>
            </div>
          </div>

          <div class="config-field">
            <label for="playground-system-prompt" class="config-label">{{ t('playground.config.systemPrompt') }}</label>
            <Textarea
              id="playground-system-prompt"
              v-model="systemPrompt"
              :rows="3"
              :placeholder="t('playground.config.systemPromptPlaceholder')"
              fluid
            />
          </div>

          <div class="config-field config-field-inline">
            <label for="playground-stream" class="config-label">{{ t('playground.config.stream') }}</label>
            <ToggleSwitch v-model="streamEnabled" input-id="playground-stream" />
          </div>
        </div>
      </Panel>

      <Panel :title="t('playground.chat.title')" class="chat-panel">
        <div class="chat-body">
          <div ref="messageListEl" class="message-list">
            <Empty v-if="messages.length === 0" :description="t('playground.chat.empty')" class="chat-empty" />
            <div v-for="m in messages" :key="m.id" class="message" :class="`message-${m.role}`">
              <div class="message-header">
                <Tag :severity="roleTagSeverity(m.role)" :value="t(`playground.chat.role.${m.role}`)" />
                <Tag v-if="m.streaming" severity="info" :value="t('playground.chat.generating')" />
                <div class="message-actions">
                  <Button
                    size="small"
                    variant="text"
                    :disabled="streaming || !m.content"
                    @click="resendAsInput(m)"
                  >
                    <Send :size="14" aria-hidden="true" />
                    {{ t('playground.chat.resend') }}
                  </Button>
                  <Button size="small" variant="text" severity="danger" :disabled="streaming" @click="removeMessage(m.id)">
                    <Trash2 :size="14" aria-hidden="true" />
                    {{ t('common.delete') }}
                  </Button>
                </div>
              </div>
              <!-- 流式中的消息只读展示 + 光标，结束后才转为可编辑 textarea -->
              <pre v-if="m.streaming" class="message-stream-text">{{ m.content }}<span class="stream-cursor" /></pre>
              <Textarea
                v-else
                v-model="m.content"
                :aria-label="t(`playground.chat.role.${m.role}`)"
                :rows="1"
                class="message-editor"
                auto-resize
                fluid
              />
            </div>
          </div>

          <div class="chat-input-area">
            <Textarea
              v-model="inputText"
              :rows="2"
              :aria-label="t('playground.chat.inputPlaceholder')"
              :placeholder="t('playground.chat.inputPlaceholder')"
              @keydown="handleInputKeydown"
            />
            <div class="chat-input-actions">
              <Button size="small" :disabled="streaming || modelsLoading || !virtualKeyId || !model" @click="sendMessage">
                <Send :size="14" aria-hidden="true" />
                {{ t('playground.chat.send') }}
              </Button>
              <Button v-if="streaming" size="small" severity="warn" :disabled="!canStop" @click="stopStreaming">
                <Square :size="14" aria-hidden="true" />
                {{ t('playground.chat.stop') }}
              </Button>
            </div>
          </div>
        </div>
      </Panel>

      <Panel :title="t('playground.metrics.title')">
        <div v-if="!lastMetrics.hasData" class="metrics-empty">
          {{ t('playground.metrics.empty') }}
        </div>
        <div v-else class="metrics-list">
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.status') }}</span>
            <Tag
              :severity="lastMetrics.ok === null ? 'secondary' : lastMetrics.ok ? 'success' : 'danger'"
              :value="statusTagText"
            />
          </div>
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.ttft') }}</span>
            <span class="metrics-value">{{ ttftText }}</span>
          </div>
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.duration') }}</span>
            <span class="metrics-value">{{ formatMs(lastMetrics.durationMs) }}</span>
          </div>
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.promptTokens') }}</span>
            <span class="metrics-value">{{ formatToken(lastMetrics.usage?.promptTokens) }}</span>
          </div>
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.completionTokens') }}</span>
            <span class="metrics-value">{{ formatToken(lastMetrics.usage?.completionTokens) }}</span>
          </div>
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.cachedTokens') }}</span>
            <span class="metrics-value">{{ formatToken(lastMetrics.usage?.cachedTokens) }}</span>
          </div>
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.totalTokens') }}</span>
            <span class="metrics-value">{{ formatToken(lastMetrics.usage?.totalTokens) }}</span>
          </div>
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.cost') }}</span>
            <span class="metrics-value">{{ formatCost(lastMetrics.cost) }}</span>
          </div>
          <div class="metrics-row">
            <span class="metrics-label">{{ t('playground.metrics.model') }}</span>
            <span class="metrics-value metrics-mono">{{ lastMetrics.model || '—' }}</span>
          </div>
          <div class="metrics-row metrics-row-request">
            <span class="metrics-label">{{ t('playground.metrics.requestId') }}</span>
            <div class="metrics-request">
              <span class="metrics-value metrics-mono">{{ lastMetrics.requestId || '—' }}</span>
              <Button v-if="lastMetrics.requestId" size="small" variant="text" @click="gotoRequest">
                {{ t('playground.metrics.viewRequest') }}
              </Button>
            </div>
          </div>
          <div v-if="lastMetrics.error" class="metrics-error">
            {{ t('playground.metrics.error') }}: {{ lastMetrics.error }}
          </div>
        </div>
      </Panel>
    </div>

    <Panel :title="t('playground.details.title')">
      <Tabs value="raw" lazy scrollable class="details-tabs">
        <TabList :pt="{ prevButton: { 'aria-label': t('common.previous') }, nextButton: { 'aria-label': t('common.next') } }">
          <Tab value="raw">{{ t('playground.details.raw') }}</Tab>
          <Tab value="payload">{{ t('playground.details.payload') }}</Tab>
          <Tab value="curl">{{ t('playground.details.curl') }}</Tab>
        </TabList>
        <TabPanels>
          <TabPanel value="raw">
            <CodeBlock v-if="rawResponseText" :code="rawResponseText" :language="rawIsJson ? 'json' : 'text'" />
            <Empty v-else :description="t('playground.details.empty')" class="chat-empty" />
          </TabPanel>
          <TabPanel value="payload">
            <CodeBlock :code="payloadPreview" language="json" />
          </TabPanel>
          <TabPanel value="curl">
            <div class="curl-toolbar">
              <Button size="small" severity="secondary" variant="outlined" @click="copyCurl">
                <Copy :size="14" aria-hidden="true" />
                {{ t('playground.details.copyCurl') }}
              </Button>
            </div>
            <CodeBlock :code="curlSnippet" language="text" />
          </TabPanel>
        </TabPanels>
      </Tabs>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import InputNumber from 'primevue/inputnumber';
import Message from 'primevue/message';
import Select from 'primevue/select';
import SelectButton from 'primevue/selectbutton';
import Slider from 'primevue/slider';
import Tab from 'primevue/tab';
import TabList from 'primevue/tablist';
import TabPanel from 'primevue/tabpanel';
import TabPanels from 'primevue/tabpanels';
import Tabs from 'primevue/tabs';
import Tag from 'primevue/tag';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import { Copy, LoaderCircle, RefreshCw, Send, Square, Trash2 } from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import CodeBlock from '@/components/ui/CodeBlock.vue';
import { Empty } from '@/components/ui/empty';
import Panel from '@/components/ui/Panel.vue';
import { useNotify } from '@/composables/useNotify';
import { configApi } from '@/api/config';
import { shellSingleQuote } from '@/utils/curl-snippet';
import {
  playgroundApi,
  streamPlayground,
  type PlaygroundAnthropicRequest,
  type PlaygroundChatRequest,
  type PlaygroundProtocol,
  type PlaygroundResult,
  type PlaygroundStreamFrame,
  type PlaygroundUsage,
} from '@/api/playground';
import { useVirtualKeyStore } from '@/stores/virtual-key';

const { t } = useI18n();
const notify = useNotify();
const router = useRouter();
const virtualKeyStore = useVirtualKeyStore();

/** localStorage 持久化前缀，恢复/保存所有调试配置。 */
const STORAGE_PREFIX = 'playground.';
/** 流式原始帧日志的字符上限，超出后截断，避免超长流拖垮渲染。 */
const RAW_LOG_CHAR_LIMIT = 200_000;

interface ChatMessage {
  id: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  streaming?: boolean;
}

interface MetricsState {
  hasData: boolean;
  ok: boolean | null;
  status: number | null;
  ttftMs: number | null;
  localTtftMs: number | null;
  durationMs: number | null;
  usage: PlaygroundUsage | null;
  cost: number | null;
  model: string | null;
  requestId: string | null;
  virtualKeyId: string | null;
  error: string | null;
}

const EMPTY_METRICS: MetricsState = {
  hasData: false,
  ok: null,
  status: null,
  ttftMs: null,
  localTtftMs: null,
  durationMs: null,
  usage: null,
  cost: null,
  model: null,
  requestId: null,
  virtualKeyId: null,
  error: null,
};

const protocol = ref<PlaygroundProtocol>('openai');
const protocolOptions = computed(() => [
  { label: t('playground.config.protocolOpenai'), value: 'openai' },
  { label: t('playground.config.protocolAnthropic'), value: 'anthropic' },
]);
const selectFilterLabels = computed(() => ({
  filterPlaceholder: t('common.searchPlaceholder'),
  filterMessage: t('common.totalCount', { count: '{0}' }),
  emptyFilterMessage: t('commandPalette.empty'),
  emptyMessage: t('common.noData'),
}));
const virtualKeyId = ref<string | null>(null);
const model = ref<string | null>(null);
const temperature = ref(0.7);
const topP = ref(1);
const maxTokens = ref<number | null>(null);
const systemPrompt = ref('');
const streamEnabled = ref(true);

const modelsLoading = ref(false);
let modelsLoadId = 0;
const modelsError = ref<string | null>(null);
const modelOptions = ref<Array<{ label: string; value: string }>>([]);

let messageIdSeq = 0;
const messages = ref<ChatMessage[]>([]);
const inputText = ref('');
const messageListEl = ref<HTMLElement | null>(null);

const streaming = ref(false);
const canStop = ref(false);
let abortController: AbortController | null = null;
let requestStartedAt = 0;
let firstChunkAt: number | null = null;

const lastMetrics = ref<MetricsState>({ ...EMPTY_METRICS });
const rawResponseText = ref('');
const rawIsJson = ref(false);
const publicUrl = ref('');

// 列表只包含掩码，不读取或显示明文密钥。
const virtualKeyOptions = computed(() =>
  virtualKeyStore.virtualKeys.map(vk => ({
    label: vk.name || vk.keyValue,
    value: vk.id,
    disabled: !vk.enabled,
    maskedKey: vk.keyValue,
  })),
);
const selectedVirtualKey = computed(() => virtualKeyOptions.value.find(o => o.value === virtualKeyId.value));

function persist(key: string, value: unknown) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    /* 隐私模式等场景写失败时静默降级为不持久化 */
  }
}

function restore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

watch(protocol, v => persist('protocol', v));
watch(temperature, v => persist('temperature', v));
watch(topP, v => persist('topP', v));
watch(maxTokens, v => persist('maxTokens', v));
watch(systemPrompt, v => persist('systemPrompt', v));
watch(streamEnabled, v => persist('stream', v));
watch(model, v => persist('model', v));
watch(virtualKeyId, v => persist('virtualKeyId', v));

function restorePersistedConfig() {
  const savedProtocol = restore<string>('protocol', 'openai');
  if (savedProtocol === 'openai' || savedProtocol === 'anthropic') protocol.value = savedProtocol;

  const savedTemperature = restore<number>('temperature', 0.7);
  if (Number.isFinite(savedTemperature)) temperature.value = Math.min(2, Math.max(0, savedTemperature));

  const savedTopP = restore<number>('topP', 1);
  if (Number.isFinite(savedTopP)) topP.value = Math.min(1, Math.max(0, savedTopP));

  const savedMaxTokens = restore<number | null>('maxTokens', null);
  if (savedMaxTokens !== null && Number.isFinite(savedMaxTokens) && savedMaxTokens > 0) {
    maxTokens.value = Math.floor(savedMaxTokens);
  }

  // 下面三项不像数值那样能被 clamp 消掉脏值：陈旧的/被篡改的 localStorage 会把
  // 非字符串灌进 payload.system（后端 zod 会 400，但报错原因对不上），逐类校验。
  const savedSystemPrompt = restore<unknown>('systemPrompt', '');
  if (typeof savedSystemPrompt === 'string') systemPrompt.value = savedSystemPrompt;

  const savedStream = restore<unknown>('stream', true);
  if (typeof savedStream === 'boolean') streamEnabled.value = savedStream;

  const savedKey = restore<unknown>('virtualKeyId', null);
  if (typeof savedKey === 'string') virtualKeyId.value = savedKey;

  const savedModel = restore<unknown>('model', null);
  return typeof savedModel === 'string' ? savedModel : null;
}

async function loadModels(preferred: string | null = null) {
  const loadId = ++modelsLoadId;
  const keyId = virtualKeyId.value;
  modelsError.value = null;
  if (!keyId) {
    modelOptions.value = [];
    modelsLoading.value = false;
    return;
  }
  modelsLoading.value = true;
  try {
    const res = await playgroundApi.getModels(keyId);
    if (loadId !== modelsLoadId) return;
    if (res.error) {
      modelsError.value = res.error;
      modelOptions.value = [];
      model.value = null;
      return;
    }
    modelsError.value = null;
    modelOptions.value = res.models
      .map(m => String(m?.id ?? ''))
      .filter(id => id !== '')
      .map(id => ({ label: id, value: id }));
    // 优先保留当前/持久化的模型，不在新密钥可用范围内才回退到第一个
    const candidate = [preferred, model.value].find(
      id => id && modelOptions.value.some(o => o.value === id),
    );
    model.value = candidate ?? modelOptions.value[0]?.value ?? null;
  } catch (e) {
    if (loadId !== modelsLoadId) return;
    modelsError.value = e instanceof Error ? e.message : String(e);
    modelOptions.value = [];
    model.value = null;
  } finally {
    if (loadId === modelsLoadId) modelsLoading.value = false;
  }
}

function onVirtualKeyChange() {
  model.value = null;
  modelOptions.value = [];
  loadModels();
}

function refreshModels() {
  loadModels();
}

type UpstreamMessage = { role: string; content: string };

/** 发送时排除流式占位与空消息。 */
function conversationForPayload(): UpstreamMessage[] {
  return messages.value
    .filter(m => !m.streaming && m.content.trim() !== '')
    .map(m => ({ role: m.role, content: m.content }));
}

/**
 * 组出网关将转发给上游的 body（与后端 playground 路由的折叠规则一致：
 * OpenAI 协议 system 折算为首条 system message；Anthropic 协议走顶层 system）。
 */
function buildUpstreamBody(msgs: UpstreamMessage[], stream: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = { model: model.value ?? '', stream };
  if (protocol.value === 'anthropic') {
    body.messages = msgs
      .filter(m => m.role !== 'system')
      .map(m => ({ role: m.role, content: m.content }));
    const systemParts = [
      systemPrompt.value.trim(),
      ...msgs.filter(m => m.role === 'system').map(m => m.content.trim()),
    ].filter(Boolean);
    if (systemParts.length > 0) body.system = systemParts.join('\n\n');
    // Anthropic 后端默认 1024，显式写出让 curl/payload 预览与实际一致
    body.max_tokens = maxTokens.value ?? 1024;
  } else {
    const list = systemPrompt.value.trim()
      ? [{ role: 'system', content: systemPrompt.value.trim() }, ...msgs]
      : msgs;
    body.messages = list.map(m => ({ role: m.role, content: m.content }));
    if (maxTokens.value !== null) body.max_tokens = maxTokens.value;
  }
  body.temperature = temperature.value;
  body.top_p = topP.value;
  return body;
}

function buildGatewayPayload(
  msgs: UpstreamMessage[],
  stream: boolean,
): PlaygroundChatRequest | PlaygroundAnthropicRequest {
  const upstream = buildUpstreamBody(msgs, stream);
  const payloadMessages = upstream.messages as UpstreamMessage[];
  if (protocol.value === 'anthropic') {
    const payload: PlaygroundAnthropicRequest = {
      virtualKeyId: virtualKeyId.value ?? '',
      model: model.value ?? '',
      messages: payloadMessages,
      temperature: temperature.value,
      top_p: topP.value,
      max_tokens: maxTokens.value ?? 1024,
      stream,
    };
    if (typeof upstream.system === 'string') payload.system = upstream.system;
    return payload;
  }
  const payload: PlaygroundChatRequest = {
    virtualKeyId: virtualKeyId.value ?? '',
    model: model.value ?? '',
    messages: payloadMessages,
    temperature: temperature.value,
    top_p: topP.value,
    stream,
  };
  if (maxTokens.value !== null) payload.max_tokens = maxTokens.value;
  return payload;
}

// 解析不到的帧类型直接忽略
function extractDelta(data: string, proto: PlaygroundProtocol): string {
  if (!data || data === '[DONE]') return '';
  let json: any;
  try {
    json = JSON.parse(data);
  } catch {
    return '';
  }
  if (proto === 'openai') {
    const content = json?.choices?.[0]?.delta?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map(b => (typeof b?.text === 'string' ? b.text : '')).join('');
    }
    return '';
  }
  if (
    json?.type === 'content_block_delta' &&
    json?.delta?.type === 'text_delta' &&
    typeof json?.delta?.text === 'string'
  ) {
    return json.delta.text;
  }
  return '';
}

function extractContent(body: any, proto: PlaygroundProtocol): string {
  if (!body || typeof body !== 'object') return '';
  if (proto === 'openai') {
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map(b => (typeof b?.text === 'string' ? b.text : '')).join('');
    }
    return '';
  }
  if (Array.isArray(body.content)) {
    return body.content.map((b: any) => (typeof b?.text === 'string' ? b.text : '')).join('');
  }
  return typeof body.content === 'string' ? body.content : '';
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return String(value);
  }
}

// 节流同步到响应式状态，避免高频字符串拷贝卡 UI
let rawStreamBuffer = '';
let rawSyncAt = 0;
let rawTruncated = false;

function appendRawChunk(data: string) {
  if (rawTruncated) return;
  if (rawStreamBuffer.length + data.length > RAW_LOG_CHAR_LIMIT) {
    rawStreamBuffer += '\n\n…(truncated)';
    rawTruncated = true;
  } else {
    rawStreamBuffer = rawStreamBuffer ? `${rawStreamBuffer}\n\n${data}` : data;
  }
  const now = performance.now();
  if (now - rawSyncAt > 250) {
    rawSyncAt = now;
    rawResponseText.value = rawStreamBuffer;
  }
}

function beginMetrics() {
  lastMetrics.value = { ...EMPTY_METRICS, hasData: true, model: model.value, virtualKeyId: virtualKeyId.value };
}

function applyStreamMetrics(frame: PlaygroundStreamFrame) {
  lastMetrics.value = {
    ...lastMetrics.value,
    ok: true,
    status: null,
    ttftMs: frame.ttftMs,
    localTtftMs: lastMetrics.value.localTtftMs,
    durationMs: frame.durationMs,
    usage: frame.metrics.usage,
    cost: frame.cost,
    model: frame.metrics.model ?? lastMetrics.value.model,
    requestId: frame.metrics.requestId,
    error: null,
  };
}

function applyResultMetrics(result: PlaygroundResult) {
  lastMetrics.value = {
    ...lastMetrics.value,
    ok: result.ok,
    status: result.status,
    ttftMs: result.ttftMs,
    localTtftMs: null,
    durationMs: result.durationMs,
    usage: result.metrics.usage,
    cost: result.cost,
    model: result.metrics.model ?? lastMetrics.value.model,
    requestId: result.metrics.requestId,
    error: null,
  };
}

const statusTagText = computed(() => {
  const m = lastMetrics.value;
  const label =
    m.ok === null
      ? t('playground.metrics.pending')
      : m.ok
        ? t('playground.metrics.success')
        : t('playground.metrics.failed');
  return m.status !== null ? `${m.status} · ${label}` : label;
});

const ttftText = computed(() => {
  const m = lastMetrics.value;
  // 后端没回 ttftMs（非流式 / 指标帧缺失）时用客户端本地首帧计时兜底
  if (m.ttftMs === null && m.localTtftMs !== null) {
    return `${m.localTtftMs} ms（${t('playground.metrics.localTiming')}）`;
  }
  return formatMs(m.ttftMs);
});

function formatMs(ms: number | null | undefined): string {
  return ms === null || ms === undefined ? '—' : `${Math.round(ms).toLocaleString()} ms`;
}

function formatToken(value: number | undefined): string {
  return value === undefined || value === null ? '—' : value.toLocaleString();
}

function formatCost(cost: number | null): string {
  // 成本口径：后端 costMappingService.estimateUsageCost 按 usage × 模型单价估算，
  // 价格映射缺失时返回 null（展示「价格未知」）
  return cost === null ? t('playground.metrics.unknownCost') : `$${cost.toFixed(6)}`;
}

function gotoRequest() {
  const query: Record<string, string> = {};
  if (lastMetrics.value.model) query.model = lastMetrics.value.model;
  if (lastMetrics.value.virtualKeyId) query.virtualKeyId = lastMetrics.value.virtualKeyId;
  router.push({ name: 'ApiRequests', query });
}

function isAbortError(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === 'AbortError';
}

async function sendMessage() {
  if (streaming.value || modelsLoading.value) return;
  if (!virtualKeyId.value) {
    notify.warning(t('playground.chat.needKey'));
    return;
  }
  if (!model.value) {
    notify.warning(t('playground.chat.needModel'));
    return;
  }
  const text = inputText.value.trim();
  if (!text) {
    notify.warning(t('playground.chat.needInput'));
    return;
  }
  inputText.value = '';
  messages.value.push({ id: ++messageIdSeq, role: 'user', content: text });
  const history = conversationForPayload();
  const assistant = reactive<ChatMessage>({ id: ++messageIdSeq, role: 'assistant', content: '', streaming: true });
  messages.value.push(assistant);
  await executeRequest(history, assistant);
}

async function executeRequest(history: UpstreamMessage[], assistant: ChatMessage) {
  beginMetrics();
  rawStreamBuffer = '';
  rawTruncated = false;
  rawSyncAt = 0;
  rawResponseText.value = '';
  rawIsJson.value = false;
  firstChunkAt = null;
  requestStartedAt = performance.now();
  streaming.value = true;
  const requestProtocol = protocol.value;
  const requestStream = streamEnabled.value;
  const controller = requestStream ? new AbortController() : null;
  abortController = controller;
  canStop.value = !!controller;
  const payload = buildGatewayPayload(history, requestStream);

  try {
    if (controller) {
      await streamPlayground(requestProtocol === 'anthropic' ? 'messages' : 'chat', payload, {
        signal: controller.signal,
        onChunk: data => {
          if (firstChunkAt === null) {
            firstChunkAt = performance.now();
            lastMetrics.value.localTtftMs = Math.round(firstChunkAt - requestStartedAt);
          }
          appendRawChunk(data);
          const delta = extractDelta(data, requestProtocol);
          if (delta) assistant.content += delta;
        },
        onMetrics: frame => applyStreamMetrics(frame),
      });
    } else {
      const result =
        requestProtocol === 'anthropic'
          ? await playgroundApi.messages(payload as PlaygroundAnthropicRequest)
          : await playgroundApi.chat(payload as PlaygroundChatRequest);
      const content = extractContent(result.body, requestProtocol);
      if (content) assistant.content = content;
      rawIsJson.value = true;
      rawResponseText.value = safeJsonStringify(result.body);
      applyResultMetrics(result);
    }
  } catch (err) {
    if (isAbortError(err)) {
      // 用户主动停止不算错误
      notify.info(t('playground.chat.stopped'), t('common.info'));
    } else {
      const errMsg = err instanceof Error ? err.message : String(err);
      notify.error(errMsg || t('playground.requestFailed'));
      lastMetrics.value.ok = false;
      lastMetrics.value.error = errMsg || t('playground.requestFailed');
    }
  } finally {
    assistant.streaming = false;
    streaming.value = false;
    canStop.value = false;
    abortController = null;
    rawResponseText.value = rawStreamBuffer || rawResponseText.value;
    // 本地计时兜底：指标帧未到达（中止/异常）时至少补齐耗时
    if (lastMetrics.value.durationMs === null) {
      lastMetrics.value.durationMs = Math.round(performance.now() - requestStartedAt);
    }
    if (!assistant.content) removeMessage(assistant.id);
  }
}

function stopStreaming() {
  canStop.value = false;
  abortController?.abort();
}

function handleInputKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    sendMessage();
  }
}

function removeMessage(id: number) {
  messages.value = messages.value.filter(m => m.id !== id);
}

function resendAsInput(m: ChatMessage) {
  if (streaming.value) return;
  inputText.value = m.content;
  sendMessage();
}

function clearConversation() {
  if (streaming.value) return;
  messages.value = [];
  inputText.value = '';
}

function roleTagSeverity(role: ChatMessage['role']): 'success' | 'info' | 'warn' {
  if (role === 'user') return 'success';
  if (role === 'system') return 'warn';
  return 'info';
}

// 新内容到达时保持滚动到底部
watch(
  messages,
  async () => {
    await nextTick();
    const el = messageListEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  },
  { deep: true },
);

const payloadPreview = computed(() =>
  safeJsonStringify(buildUpstreamBody(conversationForPayload(), streamEnabled.value)),
);

const curlSnippet = computed(() => {
  const base = (publicUrl.value || window.location.origin).replace(/\/+$/, '');
  const path = protocol.value === 'openai' ? '/v1/chat/completions' : '/v1/messages';
  // 列表接口只回掩码，不能把掩码值嵌进可执行的 curl；真实密钥仅在创建/轮换弹窗里可见。
  const key = 'YOUR_VIRTUAL_KEY';
  const headerLines = [
    '-H "Content-Type: application/json"',
    `-H "Authorization: Bearer ${key}"`,
    ...(protocol.value === 'anthropic' ? ['-H "anthropic-version: 2023-06-01"'] : []),
  ];
  const body = safeJsonStringify(buildUpstreamBody(conversationForPayload(), streamEnabled.value));
  const endpoint = shellSingleQuote(`${base}${path}`);
  return [`curl -X POST ${endpoint} \\`, ...headerLines.map(l => `  ${l} \\`), `  -d ${shellSingleQuote(body)}`].join(
    '\n',
  );
});

async function copyCurl() {
  try {
    await navigator.clipboard.writeText(curlSnippet.value);
    notify.success(t('playground.copySuccess'));
  } catch {
    // clipboard API 仅安全上下文可用，退回 execCommand
    try {
      const textarea = document.createElement('textarea');
      textarea.value = curlSnippet.value;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (!copied) throw new Error('execCommand copy failed');
      notify.success(t('playground.copySuccess'));
    } catch {
      notify.error(t('playground.copyFailed'));
    }
  }
}

onMounted(async () => {
  const persistedModel = restorePersistedConfig();
  await virtualKeyStore.fetchVirtualKeys();

  const keys = virtualKeyStore.virtualKeys;
  if (virtualKeyId.value && !keys.some(k => k.id === virtualKeyId.value && k.enabled)) {
    virtualKeyId.value = null;
  }
  if (!virtualKeyId.value) {
    virtualKeyId.value = keys.find(k => k.enabled)?.id ?? null;
  }
  if (virtualKeyId.value) {
    await loadModels(persistedModel);
  }

  try {
    const settings = await configApi.getSystemSettings();
    if (settings?.publicUrl) publicUrl.value = settings.publicUrl;
  } catch {
    /* 拿不到配置时 curl 用当前站点地址兜底 */
  }
});
</script>

<style scoped>
.playground-page {
  min-width: 0;
  container-type: inline-size;
}

.playground-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  margin-bottom: 14px;
}

.playground-grid > * {
  min-width: 0;
  margin-bottom: 0;
}

@container (min-width: 980px) {
  .playground-grid {
    grid-template-columns: minmax(260px, 1fr) minmax(0, 2fr) minmax(215px, 0.85fr);
  }
}

.config-fields,
.config-field {
  display: flex;
  flex-direction: column;
}

.config-fields {
  gap: 16px;
}

.config-field {
  min-width: 0;
  gap: 6px;
  overflow-wrap: anywhere;
}

.config-field-inline {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.config-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--color-muted);
  font-size: 13px;
}

.config-value,
.metrics-value {
  font-variant-numeric: tabular-nums;
}

.slider-field {
  gap: 12px;
  padding-bottom: 6px;
}

.protocol-group {
  display: flex;
  flex-direction: column;
  width: 100%;
}

.protocol-group :deep(.protocol-option) {
  width: 100%;
  justify-content: flex-start;
  font-size: 12px;
  white-space: nowrap;
}

.max-tokens-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
}

.max-tokens-field :deep(input) {
  min-width: 0;
}

.vk-option {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  white-space: nowrap;
}

.vk-option-name,
.vk-option-key {
  overflow: hidden;
  text-overflow: ellipsis;
}

.vk-option-key,
.metrics-mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.vk-option-key {
  color: var(--color-muted);
}

.chat-panel {
  display: flex;
  flex-direction: column;
}

.chat-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  height: clamp(420px, 60vh, 680px);
  min-height: 420px;
}

.message-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-right: 4px;
}

.chat-empty {
  margin: auto;
}

.message {
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  padding: 10px 12px;
  background: var(--color-fog);
}

.message-assistant {
  background: var(--color-brand-50);
}

.message-header,
.message-actions,
.chat-input-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.message-header {
  margin-bottom: 8px;
}

.message-actions {
  margin-left: auto;
}

.message-stream-text {
  margin: 0;
  font: inherit;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.message-editor {
  max-height: 15em;
  overflow-y: auto;
}

.stream-cursor {
  display: inline-block;
  width: 7px;
  height: 14px;
  margin-left: 2px;
  vertical-align: text-bottom;
  background: currentColor;
  animation: stream-blink 1s steps(2) infinite;
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes stream-blink {
  50% {
    opacity: 0;
  }
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .stream-cursor,
  .spin {
    animation: none;
  }
}

.chat-input-area,
.metrics-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.chat-input-actions {
  justify-content: flex-end;
  gap: 8px;
}

.metrics-empty {
  color: var(--color-muted);
  font-size: 13px;
  padding: 8px 0;
}

.metrics-list {
  gap: 10px;
}

.metrics-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  font-size: 13px;
}

.metrics-label {
  color: var(--color-muted);
}

.metrics-value {
  min-width: 0;
  max-width: 15ch;
  justify-self: end;
  text-align: right;
  overflow-wrap: anywhere;
}

.metrics-row-request {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
}

.metrics-request {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.metrics-request .metrics-value {
  max-width: 100%;
}

.metrics-error {
  font-size: 12px;
  color: var(--color-error);
  overflow-wrap: anywhere;
  border-top: 1px dashed var(--color-edge);
  padding-top: 10px;
}

.details-tabs :deep(.code-block) {
  max-height: 360px;
}

.curl-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 8px;
}
</style>
