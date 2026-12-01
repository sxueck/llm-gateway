<template>
  <div class="alert-rules-view">
    <PageHeader
      eyebrow="SYSTEM"
      :title="t('alertRules.title')"
      :subtitle="t('alertRules.subtitle')"
    >
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading || saving" @click="loadRules">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          <span>{{ t('common.refresh') }}</span>
        </Button>
      </template>
    </PageHeader>

    <Message v-if="loadError" severity="error">{{ loadError }}</Message>

    <Panel :title="t('alertRules.promptCache.title')" class="alert-rules-panel">
      <div class="rule-toggle-row">
        <div>
          <label for="rule-prompt-cache-enabled" class="rule-field-label">{{ t('alertRules.promptCache.enabled') }}</label>
          <span class="rule-field-hint">{{ t('alertRules.promptCache.enabledHint') }}</span>
        </div>
        <ToggleSwitch
          v-model="form.enabled"
          input-id="rule-prompt-cache-enabled"
          :disabled="loading || saving"
        />
      </div>

      <div class="rule-threshold-row">
        <div class="rule-field">
          <label for="rule-threshold-percent" class="rule-field-label">{{ t('alertRules.promptCache.thresholdPercent') }}</label>
          <span class="rule-field-hint">{{ t('alertRules.promptCache.thresholdPercentHint') }}</span>
          <InputNumber
            v-model="form.thresholdPercent"
            input-id="rule-threshold-percent"
            :min="1"
            :max="99"
            suffix="%"
            :disabled="loading || saving || !form.enabled"
          />
        </div>
      </div>

      <div class="rule-groups">
        <section class="rule-group">
          <h3 class="rule-group__title">{{ t('alertRules.promptCache.agentSection') }}</h3>
          <p class="rule-group__hint">{{ t('alertRules.promptCache.agentSectionHint') }}</p>
          <div class="rule-fields-grid">
            <div class="rule-field">
              <label for="rule-agent-min-req" class="rule-field-label">{{ t('alertRules.promptCache.minRequests') }}</label>
              <InputNumber
                v-model="form.agentMinRequests"
                input-id="rule-agent-min-req"
                :min="0"
                :disabled="loading || saving || !form.enabled"
              />
            </div>
            <div class="rule-field">
              <label for="rule-agent-min-tokens" class="rule-field-label">{{ t('alertRules.promptCache.minInputTokens') }}</label>
              <InputNumber
                v-model="form.agentMinInputTokens"
                input-id="rule-agent-min-tokens"
                :min="0"
                :step="50000"
                :disabled="loading || saving || !form.enabled"
              />
            </div>
            <div class="rule-field">
              <label for="rule-agent-min-avg" class="rule-field-label">{{ t('alertRules.promptCache.minAvgInputTokens') }}</label>
              <InputNumber
                v-model="form.agentMinAvgInputTokens"
                input-id="rule-agent-min-avg"
                :min="0"
                :step="500"
                :disabled="loading || saving || !form.enabled"
              />
            </div>
          </div>
        </section>

        <section class="rule-group">
          <h3 class="rule-group__title">{{ t('alertRules.promptCache.fallbackSection') }}</h3>
          <p class="rule-group__hint">{{ t('alertRules.promptCache.fallbackSectionHint') }}</p>
          <div class="rule-fields-grid">
            <div class="rule-field">
              <label for="rule-fallback-min-req" class="rule-field-label">{{ t('alertRules.promptCache.minRequests') }}</label>
              <InputNumber
                v-model="form.fallbackMinRequests"
                input-id="rule-fallback-min-req"
                :min="0"
                :disabled="loading || saving || !form.enabled"
              />
            </div>
            <div class="rule-field">
              <label for="rule-fallback-min-tokens" class="rule-field-label">{{ t('alertRules.promptCache.minInputTokens') }}</label>
              <InputNumber
                v-model="form.fallbackMinInputTokens"
                input-id="rule-fallback-min-tokens"
                :min="0"
                :step="100000"
                :disabled="loading || saving || !form.enabled"
              />
            </div>
            <div class="rule-field">
              <label for="rule-fallback-min-avg" class="rule-field-label">{{ t('alertRules.promptCache.minAvgInputTokens') }}</label>
              <InputNumber
                v-model="form.fallbackMinAvgInputTokens"
                input-id="rule-fallback-min-avg"
                :min="0"
                :step="500"
                :disabled="loading || saving || !form.enabled"
              />
            </div>
          </div>
        </section>
      </div>

      <div class="rule-actions">
        <Button size="small" :disabled="loading || saving || !isDirty" @click="onSave">
          <LoaderCircle v-if="saving" :size="14" class="spin" aria-hidden="true" />
          <span>{{ t('common.save') }}</span>
        </Button>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading || saving" @click="onResetDefault">
          {{ t('alertRules.promptCache.resetDefault') }}
        </Button>
      </div>
    </Panel>

    <Panel :title="t('alertRules.catalog.title')" flush>
      <template #actions>
        <span class="rule-count">{{ t('common.totalCount', { count: rules.length }) }}</span>
      </template>

      <div v-if="loading && !rules.length" class="rules-skeleton" role="status" :aria-label="t('common.loading')">
        <Skeleton width="100%" height="14rem" />
      </div>

      <DataTable
        v-else
        :value="rules"
        data-key="code"
        size="small"
        table-style="min-width: 48rem"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('alertRules.catalog.title') } }"
      >
        <Column field="code" :header="t('alertRules.catalog.colRule')">
          <template #body="{ data }">
            <div class="rule-name-cell">
              <strong>{{ ruleTitle(data.code) }}</strong>
              <code>{{ data.code }}</code>
            </div>
          </template>
        </Column>
        <Column field="category" :header="t('common.category')">
          <template #body="{ data }">
            <Tag severity="secondary" :value="t(`alerts.category.${data.category}`)" />
          </template>
        </Column>
        <Column field="level" :header="t('alertRules.catalog.colLevel')">
          <template #body="{ data }">
            <Tag
              :severity="data.level === 'error' ? 'danger' : data.level === 'warning' ? 'warn' : 'info'"
              :value="t(`alerts.level.${data.level}`)"
            />
          </template>
        </Column>
        <Column :header="t('alertRules.catalog.colCondition')">
          <template #body="{ data }">
            <span class="rule-condition">{{ ruleCondition(data) }}</span>
          </template>
        </Column>
        <Column field="window" :header="t('alertRules.catalog.colWindow')">
          <template #body="{ data }">
            <span>{{ ruleWindow(data.window) }}</span>
          </template>
        </Column>
        <Column field="enabled" :header="t('common.status')">
          <template #body="{ data }">
            <Tag
              :severity="data.enabled ? 'success' : 'secondary'"
              :value="data.enabled ? t('common.enabled') : t('common.disabled')"
            />
          </template>
        </Column>
      </DataTable>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import InputNumber from 'primevue/inputnumber'
import Message from 'primevue/message'
import Skeleton from 'primevue/skeleton'
import Tag from 'primevue/tag'
import ToggleSwitch from 'primevue/toggleswitch'
import { LoaderCircle, RefreshCw } from 'lucide-vue-next'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import { alertsApi, type AlertRuleDescriptor } from '@/api/alerts'
import { useNotify } from '@/composables/useNotify'
import { formatNumber, formatTokenNumber } from '@/utils/format'
import {
  DEFAULT_PROMPT_CACHE_ALERT_RULE,
  normalizePromptCacheAlertRule,
  type PromptCacheAlertRuleConfig
} from '@llm-gateway/shared'

const { t, te } = useI18n()
const notify = useNotify()

const loading = ref(true)
const saving = ref(false)
const loadError = ref<string | null>(null)
const savedConfig = ref<PromptCacheAlertRuleConfig>({ ...DEFAULT_PROMPT_CACHE_ALERT_RULE })
const form = ref<PromptCacheAlertRuleConfig>({ ...DEFAULT_PROMPT_CACHE_ALERT_RULE })
const rules = ref<AlertRuleDescriptor[]>([])

const isDirty = computed(() =>
  JSON.stringify(normalizePromptCacheAlertRule(form.value)) !== JSON.stringify(savedConfig.value)
)

function applySnapshot(promptCache: PromptCacheAlertRuleConfig, nextRules: AlertRuleDescriptor[]) {
  const normalized = normalizePromptCacheAlertRule(promptCache)
  savedConfig.value = normalized
  form.value = { ...normalized }
  rules.value = nextRules
}

async function loadRules() {
  loading.value = true
  loadError.value = null
  try {
    const res = await alertsApi.getRules()
    applySnapshot(res.promptCache, res.rules)
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : t('alertRules.loadFailed')
  } finally {
    loading.value = false
  }
}

async function onSave() {
  saving.value = true
  try {
    const payload = normalizePromptCacheAlertRule(form.value)
    const res = await alertsApi.updatePromptCacheRule(payload)
    applySnapshot(res.promptCache, res.rules)
    notify.success(t('alertRules.promptCache.saveSuccess'))
  } catch (error) {
    notify.error(error instanceof Error ? error.message : t('alertRules.promptCache.saveFailed'))
  } finally {
    saving.value = false
  }
}

function onResetDefault() {
  form.value = { ...DEFAULT_PROMPT_CACHE_ALERT_RULE }
}

function ruleTitle(code: string): string {
  return te(`alertRules.ruleNames.${code}`) ? t(`alertRules.ruleNames.${code}`) : code
}

function ruleWindow(windowKey: string): string {
  return te(`alertRules.windows.${windowKey}`) ? t(`alertRules.windows.${windowKey}`) : windowKey
}

function ruleCondition(rule: AlertRuleDescriptor): string {
  if (!te(`alertRules.ruleConditions.${rule.code}`)) return '—'
  const raw = rule.params ?? {}
  const formattedParams: Record<string, string | number> = { ...raw }
  if (raw.minRequests !== undefined) {
    formattedParams.minRequests = formatNumber(Number(raw.minRequests))
  }
  if (raw.minInputTokens !== undefined) {
    formattedParams.minInputTokens = formatTokenNumber(Number(raw.minInputTokens))
  }
  if (raw.minAvgInputTokens !== undefined) {
    formattedParams.minAvgInputTokens = formatNumber(Number(raw.minAvgInputTokens))
  }
  return t(`alertRules.ruleConditions.${rule.code}`, formattedParams)
}

onMounted(() => {
  void loadRules()
})
</script>

<style scoped>
.alert-rules-view {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}

.alert-rules-view > :deep(.panel) {
  margin-bottom: 0;
}

.rule-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 14px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.rule-threshold-row {
  margin-top: 12px;
}

.rule-groups {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 12px;
}

.rule-group {
  padding: 12px 14px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.rule-group__title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink);
}

.rule-group__hint {
  margin: 4px 0 12px;
  font-size: 12px;
  color: var(--color-muted);
}

.rule-fields-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.rule-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.rule-field :deep(.p-inputnumber),
.rule-field :deep(.p-inputnumber-input) {
  width: 100%;
}

.rule-field-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-ink);
}

.rule-field-hint {
  display: block;
  font-size: 12px;
  color: var(--color-muted);
}

.rule-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
}

.rule-count {
  color: var(--color-muted);
  font-size: 12px;
}

.rules-skeleton {
  padding: 14px;
}

.rule-name-cell {
  display: grid;
  gap: 2px;
}

.rule-name-cell code {
  font-size: 11px;
  color: var(--color-muted);
}

.rule-condition {
  font-size: 12px;
  color: var(--color-text);
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 980px) {
  .rule-groups {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .rule-fields-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
