<template>
  <div class="model-preset-selector">
    <div class="preset-toolbar">
      <IconField class="preset-search">
        <InputIcon><Search :size="14" aria-hidden="true" /></InputIcon>
        <InputText
          v-model="searchQuery"
          fluid
          :aria-label="t('common.search')"
          :placeholder="t('modelPresets.searchPlaceholder')"
          @keydown.enter="handleSearchEnter"
        />
        <Button v-if="searchQuery" type="button" class="search-clear" icon-only variant="text" severity="secondary" :aria-label="t('common.clear')" @click="searchQuery = ''">
          <template #icon><X :size="14" aria-hidden="true" /></template>
        </Button>
      </IconField>
      <Button type="button" @click="handleSearch" :disabled="searching">
        <span v-if="searching" class="ui-button-spinner" aria-hidden="true" />
        {{ t('common.search') }}
      </Button>
      <Button type="button" severity="secondary" variant="outlined" @click="handleUpdate" :disabled="updating">
        <span v-if="updating" class="ui-button-spinner" aria-hidden="true" />
        {{ t('modelPresets.updatePresets') }}
      </Button>
    </div>

    <Message v-if="stats" class="preset-status" severity="info" size="small">
      {{ t('modelPresets.presetsInfo', [stats.totalModels, formatTime(stats.lastUpdate)]) }}
    </Message>

    <ul v-if="searchResults.length" class="search-results">
      <li v-for="result in searchResults" :key="result.modelName" class="result-item" @click="handleSelect(result)">
        <Box :size="18" class="model-icon" aria-hidden="true" />
        <div class="result-content">
          <div class="result-line">
            <span class="model-name">{{ result.modelName }}</span>
            <Tag v-if="result.provider" severity="info" :value="result.provider" />
          </div>
          <div class="result-line result-meta">
            <span v-if="result.maxInputTokens">{{ t('modelPresets.inputTokens', { count: formatNumber(result.maxInputTokens) }) }}</span>
            <span v-if="result.maxOutputTokens">{{ t('modelPresets.outputTokens', { count: formatNumber(result.maxOutputTokens) }) }}</span>
            <span v-if="result.inputCost">{{ t('modelPresets.inputCost', { cost: result.inputCost.toExponential(2) }) }}</span>
            <span v-if="result.outputCost">{{ t('modelPresets.outputCost', { cost: result.outputCost.toExponential(2) }) }}</span>
          </div>
          <div class="result-line">
            <Tag v-if="result.supportsFunctionCalling" severity="success" :value="t('modelPresets.functionCalling')" />
            <Tag v-if="result.supportsVision" severity="success" :value="t('modelPresets.vision')" />
          </div>
        </div>
        <Button
          type="button"
          size="small"
          :aria-label="`${t('modelPresets.select')}: ${result.modelName}`"
          @click.stop="handleSelect(result)">
          {{ t('modelPresets.select') }}
        </Button>
      </li>
    </ul>
    <Empty v-else-if="searched && !searching" :description="t('modelPresets.noResults')" size="small" />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { Box, Search, X } from 'lucide-vue-next';
import Button from 'primevue/button';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Tag from 'primevue/tag';
import { Empty } from '@/components/ui/empty';
import { useNotify } from '@/composables/useNotify';
import { modelPresetsApi, type ModelPresetSearchResult, type ModelPresetStats } from '@/api/model-presets';

const emit = defineEmits<{
  select: [result: ModelPresetSearchResult];
}>();

const { t, locale } = useI18n();
const notify = useNotify();
const searchQuery = ref('');
const searchResults = ref<ModelPresetSearchResult[]>([]);
const searching = ref(false);
const updating = ref(false);
const searched = ref(false);
const stats = ref<ModelPresetStats | null>(null);

async function loadStats() {
  try {
    stats.value = await modelPresetsApi.getStats();
  } catch (error) {
    console.error('加载统计信息失败:', error);
  }
}

function handleSearchEnter(event: KeyboardEvent) {
  if (event.isComposing) return;
  event.preventDefault();
  void handleSearch();
}

async function handleSearch() {
  if (searching.value) return;
  if (!searchQuery.value.trim()) {
    notify.warning(t('modelPresets.searchPrompt'));
    return;
  }

  searching.value = true;
  searched.value = true;
  try {
    const response = await modelPresetsApi.searchModels(searchQuery.value, 20);
    searchResults.value = response.results;

    if (response.results.length === 0) {
      notify.info(t('modelPresets.noResults'));
    }
  } catch (error: any) {
    notify.error(error.message || t('modelPresets.searchFailed'));
    searchResults.value = [];
  } finally {
    searching.value = false;
  }
}

async function handleUpdate() {
  updating.value = true;
  try {
    const result = await modelPresetsApi.updatePresets();
    if (result.success) {
      notify.success(result.message);
      await loadStats();
    } else {
      notify.error(result.message);
    }
  } catch (error: any) {
    notify.error(error.message || t('modelPresets.updateFailed'));
  } finally {
    updating.value = false;
  }
}

function handleSelect(result: ModelPresetSearchResult) {
  emit('select', result);
}

function formatTime(timestamp: number): string {
  if (!timestamp) return t('modelPresets.unknownTime');
  const date = new Date(timestamp);
  return date.toLocaleString(locale.value);
}

function formatNumber(num: number): string {
  return num.toLocaleString();
}

onMounted(() => {
  loadStats();
});
</script>

<style scoped>
.model-preset-selector {
  display: grid;
  gap: 12px;
  min-width: 0;
  font-size: var(--font-size-ui);
}

.preset-status :deep(.p-message-text) { font-size: var(--font-size-caption); }

.preset-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.preset-search { flex: 1 1 12rem; }
.preset-search:has(.search-clear) :deep(input) { padding-inline-end: 32px; }

.search-clear {
  position: absolute;
  inset-block: 0;
  inset-inline-end: 0;
  margin-block: auto;
}

.search-results {
  max-height: 400px;
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
}

.result-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  cursor: pointer;
}

.result-item + .result-item { border-top: 1px solid var(--color-line); }
.result-item:hover, .result-item:focus-within { background: var(--p-content-hover-background); }
.model-icon { flex-shrink: 0; color: var(--color-muted); }
.result-content { flex: 1; min-width: 0; }

.result-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.result-line:not(:empty) + .result-line:not(:empty) { margin-top: 4px; }
.model-name { font-weight: 500; overflow-wrap: anywhere; }
.result-meta { font-size: 12px; color: var(--color-muted); }
</style>
