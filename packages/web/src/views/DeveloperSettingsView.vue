<template>
  <div class="ui-body">
    <PageHeader eyebrow="SETTINGS" :title="t('settings.developerDebugTitle')" />

    <Panel class="debug-settings">
      <div class="setting-row">
        <div>
          <label for="developer-debug-enabled" class="setting-label">{{ t('settings.developerDebug') }}</label>
          <div id="developer-debug-description" class="setting-description">
            <p>{{ t('settings.developerDebugDesc') }}</p>
            <p>{{ t('settings.developerDebugHint') }}</p>
          </div>
        </div>
        <ToggleSwitch
          input-id="developer-debug-enabled"
          :pt="{ input: { 'aria-describedby': 'developer-debug-description' } }"
          :defaultValue="developerDebugEnabled"
          @change="requestDeveloperDebugToggle"
        />
      </div>
      <Message :severity="developerDebugEnabled ? 'success' : 'secondary'">
        <strong class="notice-title">
          {{ developerDebugEnabled ? t('settings.developerDebugStatusActive') : t('settings.developerDebugStatusInactive') }}
        </strong>
        <span v-if="developerDebugEnabled && countdownText" class="countdown">{{ countdownText }}</span>
        <span v-else>{{ t('settings.developerDebugInactiveTip') }}</span>
      </Message>
    </Panel>

    <Panel :title="t('settings.developerDebugViewerTitle')" class="debug-viewer">
      <template #actions>
        <Tag :severity="connectionBadgeSeverity" role="status">{{ connectionStatusText }}</Tag>
        <Button size="small" severity="secondary" variant="outlined" :disabled="!canConnect" @click="reconnect">
          {{ t('settings.developerDebugReconnect') }}
        </Button>
        <Button size="small" severity="secondary" variant="outlined" :disabled="!isConnected" @click="disconnect">
          {{ t('settings.developerDebugDisconnect') }}
        </Button>
        <Button size="small" severity="secondary" variant="outlined" :disabled="events.length === 0" @click="clearEvents">
          {{ t('common.clear') }}
        </Button>
      </template>

      <Message v-if="!developerDebugEnabled" severity="info" class="viewer-hint">
        {{ t('settings.developerDebugViewerHint') }}
      </Message>

      <div class="events-container" role="region" :aria-label="t('settings.developerDebugViewerTitle')" tabindex="0">
        <p v-if="events.length === 0" class="empty-state">{{ t('settings.developerDebugEmpty') }}</p>
        <div v-else>
          <article
            v-for="event in events"
            :key="event.id + '-' + event.timestamp"
            class="event-card"
          >
            <button
              class="event-header"
              type="button"
              :aria-expanded="isEventExpanded(event)"
              @click="toggleEventDetails(event)"
            >
              <span class="event-main-line">
                <span class="event-timestamp">{{ formatTimestamp(event.timestamp) }}</span>
                <Tag severity="info" class="event-method">
                  {{ event.method }}
                </Tag>
                <span class="event-path">{{ event.path }}</span>
                <Tag
                  :severity="event.success ? 'success' : 'danger'"
                  class="event-status"
                >
                  {{ event.statusCode || '-' }}
                </Tag>
                <span class="event-duration">{{ event.durationMs }} ms</span>
                <span v-if="event.stream" class="event-flag">{{ t('playground.config.stream') }}</span>
                <span v-if="event.fromCache" class="event-flag">{{ t('agentRunDetail.relatedTable.cache') }}</span>
              </span>
              <span class="event-meta-line">
                <span v-if="event.virtualKeyName" class="event-meta">
                  {{ t('operationsMonitoring.filters.virtualKey') }}: {{ event.virtualKeyName }}
                </span>
                <span v-else-if="event.virtualKeyId" class="event-meta">
                  {{ t('operationsMonitoring.filters.virtualKey') }}: {{ event.virtualKeyId }}
                </span>
                <span v-if="event.model" class="event-meta">
                  {{ t('apiRequests.model') }}: {{ event.model }}
                </span>
                <span v-if="event.providerId" class="event-meta">
                  {{ t('operationsMonitoring.filters.provider') }}: {{ event.providerId }}
                </span>
              </span>
              <span class="event-toggle">
                <span class="event-toggle-icon" aria-hidden="true">
                  {{ isEventExpanded(event) ? '▼' : '▶' }}
                </span>
                <span class="event-toggle-text">
                  {{ isEventExpanded(event) ? t('common.collapse') : t('common.expand') }}
                </span>
              </span>
            </button>

            <transition name="event-expand">
              <div v-if="isEventExpanded(event)" class="event-body">
                <div class="event-actions">
                  <Button size="small" severity="secondary" variant="outlined" @click.stop="downloadEvent(event)">
                    {{ t('settings.developerDebugDownload') }}
                  </Button>
                </div>
                <div
                  v-if="event.requestHeaders"
                  class="event-column event-column-full"
                >
                  <div class="event-column-title">
                    {{ t('settings.developerDebugRequestHeaders') }}
                  </div>
                  <CodeBlock
                    :code="formatJson(event.requestHeaders)"
                    language="json"
                    class="event-code-block"
                  />
                </div>
                <div class="event-column">
                  <div class="event-column-title">{{ t('apiRequests.requestBody') }}</div>
                  <CodeBlock
                    :code="formatJson(event.requestBody)"
                    language="json"
                    class="event-code-block"
                  />
                </div>
                <div class="event-column">
                  <div class="event-column-title">{{ t('common.responseBody') }}</div>
                  <CodeBlock
                    :code="event.responseBody !== undefined ? formatJson(event.responseBody) : ''"
                    language="json"
                    class="event-code-block"
                  />
                </div>
              </div>
            </transition>

            <transition name="event-expand">
              <Message
                v-if="isEventExpanded(event) && event.error"
                severity="error"
                size="small"
                class="event-error"
              >
                {{ event.error }}
              </Message>
            </transition>
          </article>
        </div>
      </div>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import Button from 'primevue/button';
import Message from 'primevue/message';
import Tag from 'primevue/tag';
import ToggleSwitch from 'primevue/toggleswitch';
import { useI18n } from 'vue-i18n';
import PageHeader from '@/components/PageHeader.vue';
import CodeBlock from '@/components/ui/CodeBlock.vue';
import Panel from '@/components/ui/Panel.vue';
import { useNotify } from '@/composables/useNotify';
import { configApi } from '@/api/config';
import { useAuthStore } from '@/stores/auth';
import { formatJson, formatTimestamp } from '@/utils/common';
import { streamSSE } from '@/utils/sse';

const { t } = useI18n();
const notify = useNotify();
const authStore = useAuthStore();

interface DebugApiEvent {
  type: 'api_request';
  id: string;
  timestamp: number;
  protocol: string;
  method: string;
  path: string;
  stream: boolean;
  success: boolean;
  statusCode?: number;
  fromCache?: boolean;
  virtualKeyId?: string;
  virtualKeyName?: string;
  providerId?: string;
  model?: string;
  durationMs: number;
  requestBody: any;
  responseBody?: any;
  error?: string;
  requestHeaders?: Record<string, any>;
}

interface DebugStateMessage {
  type: 'debug_state';
  active: boolean;
  expiresAt: number | null;
}

type DebugMessage = DebugApiEvent | DebugStateMessage;

const developerDebugEnabled = ref(false);
const developerDebugExpiresAt = ref<number | null>(null);
const remainingSeconds = ref<number | null>(null);

const events = ref<DebugApiEvent[]>([]);
const expandedEvents = ref<Record<string, boolean>>({});
let streamAbort: AbortController | null = null;
const connectionStatus = ref<'disconnected' | 'connecting' | 'connected' | 'error'>(
  'disconnected'
);
let countdownTimer: number | null = null;

const isConnected = computed(() => connectionStatus.value === 'connected');
const canConnect = computed(() => developerDebugEnabled.value);

const connectionBadgeSeverity = computed(() => {
  switch (connectionStatus.value) {
    case 'connected':
      return 'success';
    case 'connecting':
      return 'warn';
    case 'error':
      return 'danger';
    default:
      return 'secondary';
  }
});

const connectionStatusText = computed(() => {
  switch (connectionStatus.value) {
    case 'connected':
      return t('settings.developerDebugWsConnected');
    case 'connecting':
      return t('settings.developerDebugWsConnecting');
    case 'error':
      return t('settings.developerDebugWsError');
    default:
      return t('settings.developerDebugWsDisconnected');
  }
});

const countdownText = computed(() => {
  if (!developerDebugEnabled.value || remainingSeconds.value == null) return '';
  const total = remainingSeconds.value;
  if (total <= 0) return '';
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return t('settings.developerDebugRemaining', {
    minutes,
    seconds: String(seconds).padStart(2, '0'),
  });
});

function updateRemainingSeconds() {
  if (!developerDebugEnabled.value || !developerDebugExpiresAt.value) {
    remainingSeconds.value = null;
    return;
  }
  const diff = Math.floor((developerDebugExpiresAt.value - Date.now()) / 1000);
  remainingSeconds.value = diff > 0 ? diff : 0;
  if (diff <= 0) {
    developerDebugEnabled.value = false;
    developerDebugExpiresAt.value = null;
  }
}

async function loadSystemSettings() {
  try {
    const settings = await configApi.getSystemSettings();
    developerDebugEnabled.value = settings.developerDebugEnabled;
    developerDebugExpiresAt.value = settings.developerDebugExpiresAt;
    updateRemainingSeconds();
  } catch (error: any) {
    notify.error(error.message || t('messages.loadFailed'));
  }
}

// PrimeVue 5 detects uncontrolled mode from the camelCase defaultValue prop.
// Restore the native checkbox until the settings response has been reloaded.
function requestDeveloperDebugToggle(event: Event) {
  (event.target as HTMLInputElement).checked = developerDebugEnabled.value;
  void onToggleDeveloperDebug(!developerDebugEnabled.value);
}

async function onToggleDeveloperDebug(val: boolean) {
  try {
    await configApi.updateSystemSettings({ developerDebugEnabled: val });
    await loadSystemSettings();
    if (val) {
      notify.success(t('messages.operationSuccess'));
      connect();
    } else {
      notify.success(t('messages.operationSuccess'));
      clearEvents();
    }
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'));
  }
}

function handleDebugState(state: DebugStateMessage) {
  developerDebugEnabled.value = !!state.active;
  developerDebugExpiresAt.value = state.expiresAt;
  updateRemainingSeconds();
}

function handleDebugEvent(event: DebugApiEvent) {
  events.value.unshift(event);
  if (events.value.length > 200) {
    const removed = events.value.splice(200);
    if (removed.length) {
      const map = { ...expandedEvents.value };
      for (const removedEvent of removed) {
        delete map[getEventKey(removedEvent)];
      }
      expandedEvents.value = map;
    }
  }
}

function clearEvents() {
  events.value = [];
  expandedEvents.value = {};
}

function setupCountdownTimer() {
  if (countdownTimer !== null) return;
  countdownTimer = window.setInterval(() => {
    updateRemainingSeconds();
  }, 1000);
}

function clearCountdownTimer() {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function connect() {
  disconnect();
  connectionStatus.value = 'connecting';
  const controller = new AbortController();
  streamAbort = controller;

  void streamSSE('/api/admin/config/debug-stream', {
    token: authStore.token ?? undefined,
    signal: controller.signal,
    onEvent: (sse) => {
      if (streamAbort !== controller || !sse.data) return;
      connectionStatus.value = 'connected';
      try {
        const data = JSON.parse(sse.data) as DebugMessage;
        if (data.type === 'debug_state') {
          handleDebugState(data);
        } else if (data.type === 'api_request') {
          handleDebugEvent(data);
        }
      } catch (err) {
        console.error('Failed to parse debug message', err);
      }
    },
  }).then(() => {
    if (streamAbort !== controller) return;
    streamAbort = null;
    connectionStatus.value = 'disconnected';
  }).catch(() => {
    if (controller.signal.aborted || streamAbort !== controller) return;
    streamAbort = null;
    connectionStatus.value = 'error';
  });
}

function disconnect() {
  const controller = streamAbort;
  streamAbort = null;
  connectionStatus.value = 'disconnected';
  controller?.abort();
}

function reconnect() {
  connect();
}

function getEventKey(event: DebugApiEvent) {
  return `${event.id}-${event.timestamp}`;
}

function isEventExpanded(event: DebugApiEvent) {
  return !!expandedEvents.value[getEventKey(event)];
}

function toggleEventDetails(event: DebugApiEvent) {
  const key = getEventKey(event);
  expandedEvents.value = {
    ...expandedEvents.value,
    [key]: !expandedEvents.value[key],
  };
}

function downloadEvent(event: DebugApiEvent) {
  try {
    const payload = {
      id: event.id,
      timestamp: event.timestamp,
      protocol: event.protocol,
      method: event.method,
      path: event.path,
      stream: event.stream,
      success: event.success,
      statusCode: event.statusCode,
      fromCache: event.fromCache,
      virtualKeyId: event.virtualKeyId,
      virtualKeyName: event.virtualKeyName,
      providerId: event.providerId,
      model: event.model,
      durationMs: event.durationMs,
      requestHeaders: event.requestHeaders,
      requestBody: event.requestBody,
      responseBody: event.responseBody,
      error: event.error,
    };
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const timestamp = new Date(event.timestamp).toISOString().replace(/[:.]/g, '-');
    const method = event.method.toLowerCase();
    const cleanPath = event.path
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+/, '')
      .replace(/-+$/, '') || 'request';
    const link = document.createElement('a');
    link.href = url;
    link.download = `debug-${method}-${cleanPath}-${timestamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    notify.success(t('settings.developerDebugDownloadSuccess'));
  } catch (error) {
    console.error('Failed to export developer debug request', error);
    notify.error(t('settings.developerDebugDownloadFailed'));
  }
}

onMounted(async () => {
  await loadSystemSettings();
  setupCountdownTimer();
  if (developerDebugEnabled.value) {
    connect();
  }
});

onUnmounted(() => {
  disconnect();
  clearCountdownTimer();
});
</script>

<style scoped>
.debug-settings {
  padding-top: 14px;
}

.setting-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.setting-label {
  font-weight: 500;
}

.setting-description {
  color: var(--color-muted);
  font-size: var(--font-size-caption);
}

.setting-description p {
  margin: 4px 0 0;
}

.notice-title {
  display: block;
  font-weight: 600;
}

.countdown {
  font-variant-numeric: tabular-nums;
}

.debug-viewer > :deep(.panel__head) {
  flex-wrap: wrap;
  padding-block: 8px;
}

.debug-viewer :deep(.panel__actions) {
  justify-content: flex-start;
}

.viewer-hint {
  margin-bottom: 12px;
}

.events-container {
  max-height: 540px;
  overflow: auto;
  border-radius: var(--radius-lg);
  border: 1px solid var(--color-line);
  background: var(--color-surface);
}

.empty-state {
  margin: 0;
  padding: 32px 16px;
  color: var(--color-muted);
  text-align: center;
}

.event-card {
  padding: 12px 16px;
  border-bottom: 1px solid var(--color-neutral-100);
}

.event-card:last-child {
  border-bottom: none;
}

.event-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 0;
  background: none;
  border: none;
  color: inherit;
  font: inherit;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.event-header:focus-visible,
.events-container:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 2px;
}

.event-main-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.event-meta-line {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  color: var(--color-muted);
}

.event-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--color-muted);
}

.event-toggle-icon {
  font-weight: bold;
}

.event-timestamp {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--color-muted);
}

.event-method {
  font-size: 12px;
}

.event-path {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-ink);
}

.event-status {
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}

.event-duration {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--color-muted);
}

.event-flag {
  font-size: 11px;
  color: var(--color-muted);
  padding: 0 4px;
  border-radius: 4px;
  border: 1px solid var(--color-line);
}

.event-expand-enter-active,
.event-expand-leave-active {
  transition: all 0.2s ease;
}

.event-expand-enter-from,
.event-expand-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.event-body {
  margin-top: 8px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.event-actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
}

@media (max-width: 768px) {
  .event-body {
    grid-template-columns: minmax(0, 1fr);
  }
}

.event-column {
  min-width: 0;
}

.event-column-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--color-muted);
  margin-bottom: 4px;
}

.event-column-full {
  grid-column: 1 / -1;
}

.event-code-block {
  font-size: 12px;
  max-height: 220px;
}

.event-error {
  margin-top: 8px;
  overflow-wrap: anywhere;
}
</style>
