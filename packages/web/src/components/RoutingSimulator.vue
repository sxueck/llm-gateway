<template>
  <div class="routing-simulator">
    <Panel class="simulator-panel">
      <template #title>
        <span class="simulator-title">
          {{ t('expertRouting.simulatorTitle') }}
          <span class="simulator-hint">{{ t('expertRouting.simulatorHint') }}</span>
        </span>
      </template>
      <div class="simulator-body">
        <Message v-if="draft" severity="info" :closable="false">
          {{ t('expertRouting.draftHint') }}
        </Message>
        <form class="simulator-form" @submit.prevent="handleSimulate">
          <div class="form-row">
            <label class="form-label" for="simulator-prompt">{{ t('expertRouting.prompt') }}</label>
            <Textarea
              id="simulator-prompt"
              v-model="prompt"
              rows="4"
              auto-resize
              :placeholder="t('expertRouting.promptPlaceholder')"
            />
          </div>
          <div class="form-row form-row--inline">
            <ToggleSwitch v-model="useMessages" input-id="simulator-use-messages" />
            <label class="form-label" for="simulator-use-messages">
              {{ t('expertRouting.pasteMessages') }}
            </label>
          </div>
          <div v-if="useMessages" class="form-row">
            <Textarea
              id="simulator-messages"
              v-model="messagesJson"
              rows="5"
              auto-resize
              :placeholder="t('expertRouting.messagesPlaceholder')"
              :aria-invalid="!!messagesError"
            />
            <p v-if="messagesError" class="form-error" role="alert">{{ messagesError }}</p>
          </div>
          <div class="form-actions">
            <Button
              type="submit"
              size="small"
              :disabled="(loading) || (!canRun)">
              <span v-if="loading" class="ui-button-spinner" aria-hidden="true" />
              <template v-else><PlayOutline aria-hidden="true" :size="14" /></template>
              {{ t('expertRouting.runSimulate') }}
            </Button>
          </div>
        </form>
      </div>
    </Panel>

    <Message v-if="errorMessage" severity="error" :closable="false">
      {{ errorMessage }}
    </Message>

    <Panel v-if="result" :title="t('expertRouting.simulationResult')">
      <div class="result-body">
        <div class="result-stats">
          <div class="result-stat">
            <span>{{ t('expertRouting.difficulty') }}</span>
            <span class="result-stat__value">
              <Tag
                :value="t(`expertRouting.band.${result.difficulty}`)"
                :severity="bandSeverity(result.difficulty)"
              />
            </span>
          </div>
          <div class="result-stat">
            <span>{{ t('expertRouting.confidence') }}</span>
            <span class="result-stat__value">{{ percent(result.confidence) }}%</span>
          </div>
          <div class="result-stat">
            <span>{{ t('expertRouting.classificationTime') }}</span>
            <span class="result-stat__value">{{ result.classifierTimeMs }}ms</span>
          </div>
        </div>

        <div>
          <span class="section-label">{{ t('expertRouting.confidence') }}</span>
          <ProgressBar :value="percent(result.confidence)" style="height: 12px" />
        </div>

        <div>
          <span class="section-label">{{ t('expertRouting.intentText') }}</span>
          <CodeBlock :code="result.intentText || '—'" language="text" wrap class="intent-code" />
          <span class="token-stats">{{ tokenStatsText }}</span>
        </div>

        <div>
          <span class="section-label">{{ t('expertRouting.rankedProbabilities') }}</span>
          <div class="ranked-list">
            <div
              v-for="item in result.ranked"
              :key="item.expertId"
              class="ranked-row"
            >
              <span class="ranked-label">{{ labelOf(item.expertId) }}</span>
              <ProgressBar
                :value="percent(item.probability)"
                :show-value="false"
                class="ranked-progress"
                style="height: 6px"
              />
              <span class="ranked-value">
                {{ (item.probability * 100).toFixed(1) }}%
              </span>
            </div>
          </div>
        </div>

        <div>
          <span class="section-label">{{ t('expertRouting.candidateOrder') }}</span>
          <div class="candidate-list">
            <Tag
              v-for="candidate in result.candidates"
              :key="candidate.id"
              :value="`${labelOf(candidate.id)}${candidate.id === result.wouldHit ? ' ✓' : ''}`"
              :severity="bandSeverity(candidate.band)"
              :class="{ 'would-hit': candidate.id === result.wouldHit }"
            />
            <span v-if="!result.wouldHit" class="no-hit">
              {{ t('expertRouting.noWouldHit') }}
            </span>
          </div>
        </div>

        <span class="classifier-line">
          {{ t('expertRouting.classifierModel') }}: {{ result.classifierModel }}
        </span>
      </div>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import Message from 'primevue/message';
import ProgressBar from 'primevue/progressbar';
import Tag from 'primevue/tag';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import { Play as PlayOutline } from 'lucide-vue-next';
import Panel from '@/components/ui/Panel.vue';
import CodeBlock from '@/components/ui/CodeBlock.vue';
import {
  expertRoutingApi,
  type ExpertTarget,
  type PreprocessingConfig,
  type RoutingSimulation,
} from '@/api/expert-routing';

interface Props {
  routingId: string;
  experts: ExpertTarget[];
  preprocessing?: PreprocessingConfig;
  /** 有未保存修改时用草稿配置模拟，否则按已保存配置模拟。 */
  draft?: boolean;
  resolveExpertLabel?: (expertId: string) => string;
}

const props = defineProps<Props>();

const { t } = useI18n();

const prompt = ref('');
const useMessages = ref(false);
const messagesJson = ref('');
const loading = ref(false);
const errorMessage = ref('');
const result = ref<RoutingSimulation | null>(null);

/** 手动表单校验（无 PrimeVue Form 包）：消息 JSON 必须是数组。 */
const messagesError = computed(() => {
  if (!useMessages.value || !messagesJson.value.trim()) return '';
  try {
    return Array.isArray(JSON.parse(messagesJson.value))
      ? ''
      : t('expertRouting.messagesJsonError', { error: 'not an array' });
  } catch (error: any) {
    return t('expertRouting.messagesJsonError', {
      error: error?.message || error,
    });
  }
});

const canRun = computed(
  () =>
    !loading.value &&
    (useMessages.value ? !!messagesJson.value.trim() : !!prompt.value.trim()) &&
    !messagesError.value,
);

/** PrimeVue Tag severity：低→success，中→warn，高→danger。 */
function bandSeverity(band?: string | null): 'success' | 'warn' | 'danger' | 'secondary' {
  const map: Record<string, 'success' | 'warn' | 'danger'> = {
    low: 'success',
    medium: 'warn',
    high: 'danger',
  };
  return band ? map[band] ?? 'secondary' : 'secondary';
}

const tokenStatsText = computed(() => {
  const stats = result.value?.stats;
  if (!stats) return '';
  const parts: string[] = [];
  if (stats.promptTokens != null)
    parts.push(`${t('expertRouting.promptTokens')}: ${stats.promptTokens}`);
  if (stats.originalTokens != null)
    parts.push(`${t('expertRouting.originalTokens')}: ${stats.originalTokens}`);
  if (stats.cleanedTokens != null)
    parts.push(`${t('expertRouting.cleanedTokens')}: ${stats.cleanedTokens}`);
  if (stats.cleanedLength != null)
    parts.push(`${t('expertRouting.cleanedLength')}: ${stats.cleanedLength}`);
  return parts.join(' · ');
});

function percent(value: number | null | undefined): number {
  return Math.round(Number(value || 0) * 100);
}

function labelOf(expertId: string): string {
  if (props.resolveExpertLabel) return props.resolveExpertLabel(expertId);
  const expert = props.experts.find((e) => e.id === expertId);
  return expert ? expert.model || expert.model_id || expert.id : expertId;
}

async function handleSimulate() {
  errorMessage.value = '';
  result.value = null;

  let input: { prompt?: string; messages?: any[] };
  if (useMessages.value) {
    if (messagesError.value) {
      errorMessage.value = messagesError.value;
      return;
    }
    input = { messages: JSON.parse(messagesJson.value) };
  } else {
    input = { prompt: prompt.value };
  }

  loading.value = true;
  try {
    result.value = props.draft
      ? await expertRoutingApi.simulate(
          { experts: props.experts, preprocessing: props.preprocessing },
          input,
        )
      : await expertRoutingApi.simulateById(props.routingId, input);
  } catch (error: any) {
    errorMessage.value = `${t('expertRouting.simulationFailed')}: ${error?.message || error}`;
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.simulator-title {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  max-width: 100%;
}

.simulator-hint {
  font-size: 12px;
  color: var(--color-neutral-600);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 40vw;
}

@media (max-width: 640px) {
  .simulator-hint {
    display: none;
  }
}

.simulator-body,
.simulator-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-row--inline {
  flex-direction: row;
  align-items: center;
  gap: 12px;
}

.form-label {
  font-size: 13px;
}

.form-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}

.form-actions {
  display: flex;
  justify-content: flex-end;
}

.result-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.result-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
}

.result-stat {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--color-neutral-700);
}

.result-stat__value {
  font-size: 18px;
  color: inherit;
}

.section-label {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--color-neutral-700);
}

.token-stats {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  color: var(--color-neutral-600);
}

.ranked-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ranked-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.ranked-label {
  flex: none;
  width: 160px;
  max-width: 40%;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ranked-row .ranked-progress {
  flex: 1 1 auto;
  min-width: 60px;
}

.ranked-value {
  flex: none;
  font-size: 12px;
  width: 56px;
  text-align: right;
}

.candidate-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.would-hit {
  font-weight: 600;
  box-shadow: 0 0 0 1px currentcolor inset;
}

.no-hit {
  font-size: 12px;
  color: var(--color-neutral-600);
}

.classifier-line {
  font-size: 12px;
  color: var(--color-neutral-600);
}
</style>
