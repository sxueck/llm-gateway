<template>
  <div>
    <PageHeader eyebrow="TOOLS" :title="t('logs.title')" :subtitle="t('logs.subtitle')" />
    <Panel class="logs-panel">
      <div class="logs-controls">
        <Select
          v-model="selectedLevel"
          :options="levelOptions"
          option-label="label"
          option-value="value"
          class="logs-level"
          :placeholder="t('logs.level')"
          :aria-label="t('logs.level')"
        />
        <Select
          v-model="logLimit"
          :options="limitOptions"
          option-label="label"
          option-value="value"
          class="logs-limit"
          :aria-label="t('logs.recent', { count: logLimit })"
          @update:model-value="loadLogs"
        />
        <Button severity="secondary" variant="outlined" @click="toggleAutoRefresh">
          <Play v-if="isAutoRefreshPaused" :size="14" aria-hidden="true" />
          <Pause v-else :size="14" aria-hidden="true" />
          {{ isAutoRefreshPaused ? t('logs.resumeRefresh') : t('logs.pauseRefresh') }}
        </Button>
        <Button severity="secondary" variant="outlined" @click="loadLogs" :disabled="loading">
          <span v-if="loading" class="ui-button-spinner" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
      </div>
      <IconField>
        <InputIcon><Search :size="14" aria-hidden="true" /></InputIcon>
        <InputText
          ref="searchInput"
          v-model="searchText"
          :placeholder="t('logs.searchPlaceholder')"
          :aria-label="t('logs.searchPlaceholder')"
          fluid
        />
        <Button
          v-if="searchText"
          class="logs-search-clear"
          type="button"
          size="small"
          severity="secondary"
          variant="text"
          :aria-label="t('common.clear')"
          @click="clearSearch"
        >
          <X :size="14" aria-hidden="true" />
        </Button>
      </IconField>

      <div class="terminal-container">
        <pre v-if="filteredLogText" class="terminal-output">{{ filteredLogText }}</pre>
        <Empty v-else :description="t('logs.empty')" :show-icon="false" />
      </div>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import { Empty } from '@/components/ui/empty';
import { Pause, Play, Search, X } from 'lucide-vue-next';
import { configApi, type LogEntry } from '@/api/config';
import { formatTimestamp } from '@/utils/common';
import PageHeader from '@/components/PageHeader.vue';
import Panel from '@/components/ui/Panel.vue';
import { useNotify } from '@/composables/useNotify';

const notify = useNotify();
const { t } = useI18n();
const loading = ref(false);
const allLogsText = ref('');
const searchText = ref('');
const searchInput = useTemplateRef<{ $el: HTMLInputElement }>('searchInput');
const selectedLevel = ref<string>('ALL');
const logLimit = ref(100);
const isAutoRefreshPaused = ref(false);
let autoRefreshTimer: number | null = null;

const levelOptions = [
  { label: 'ALL', value: 'ALL' },
  { label: 'INFO', value: 'INFO' },
  { label: 'WARN', value: 'WARN' },
  { label: 'ERROR', value: 'ERROR' },
  { label: 'DEBUG', value: 'DEBUG' },
];

const limitOptions = computed(() =>
  [50, 100, 200, 500, 1000].map(count => ({
    label: t('logs.recent', { count }),
    value: count,
  })),
);

const filteredLogText = computed(() => {
  let text = allLogsText.value;

  if (!text) return '';

  const lines = text.split('\n');
  let filteredLines = lines;

  if (selectedLevel.value && selectedLevel.value !== 'ALL') {
    const levelRegex = new RegExp(`\\[${selectedLevel.value}\\]`, 'i');
    filteredLines = filteredLines.filter(line => levelRegex.test(line));
  }

  if (searchText.value) {
    const searchRegex = new RegExp(searchText.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filteredLines = filteredLines.filter(line => searchRegex.test(line));
  }

  return filteredLines.join('\n');
});

function clearSearch() {
  searchText.value = '';
  searchInput.value?.$el.focus();
}

function formatLogEntry(log: LogEntry): string {
  const timestamp = formatTimestamp(log.timestamp);
  const level = log.level;
  const module = log.module ? `[${log.module}]` : '';
  return `[${timestamp}] [${level}] ${module} ${log.message}`;
}

async function loadLogs() {
  try {
    loading.value = true;
    const logsData = await configApi.getLogs({
      limit: logLimit.value,
    });

    if (logsData?.logs && Array.isArray(logsData.logs)) {
      allLogsText.value = logsData.logs.map(formatLogEntry).join('\n');
    }
  } catch (error: any) {
    notify.error(error.message);
  } finally {
    loading.value = false;
  }
}

function startAutoRefresh() {
  if (!isAutoRefreshPaused.value && autoRefreshTimer === null) {
    autoRefreshTimer = window.setInterval(() => {
      loadLogs();
    }, 10000);
  }
}

function stopAutoRefresh() {
  if (autoRefreshTimer !== null) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }
}

function toggleAutoRefresh() {
  isAutoRefreshPaused.value = !isAutoRefreshPaused.value;

  if (isAutoRefreshPaused.value) {
    stopAutoRefresh();
    notify.info(t('logs.paused'), t('common.info'));
  } else {
    startAutoRefresh();
    notify.success(t('logs.resumed'));
  }
}

onMounted(() => {
  loadLogs();
  startAutoRefresh();
});

onUnmounted(() => {
  stopAutoRefresh();
});
</script>

<style scoped>
.logs-panel {
  display: grid;
  gap: var(--space-md);
  padding-top: var(--space-md);
}

.logs-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
}

.logs-level {
  width: 120px;
}

.logs-limit {
  width: 150px;
}

.logs-controls > * {
  max-width: 100%;
}

.logs-search-clear {
  position: absolute;
  inset-inline-end: var(--space-xs);
  top: 50%;
  transform: translateY(-50%);
  padding: var(--space-xs);
}

.terminal-container {
  min-width: 0;
  padding: var(--space-lg);
  background-color: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.terminal-output {
  margin: 0;
  color: var(--color-ink);
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.terminal-output::selection {
  background-color: color-mix(in srgb, var(--color-info) 25%, var(--color-surface));
}
</style>
