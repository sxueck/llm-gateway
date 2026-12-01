<template>
  <Card class="routing-card" :class="`type-${config.type}`" :pt="{ root: { class: 'routing-card-root' }, body: { class: 'routing-card-body' } }">
    <template #title>
      <div class="card-header">
        <div class="header-main">
          <span class="config-name">{{ config.name }}</span>
          <Tag :severity="typeConfig.tagSeverity" class="type-tag" rounded>{{ typeConfig.label }}</Tag>
        </div>
        <span v-if="config.description" class="config-desc">{{ config.description }}</span>
      </div>
    </template>

    <template #content>
    <div class="card-actions">
      <Button
        v-tooltip.top="t('virtualModels.viewConfig')"
        text
        rounded
        size="small"
        :aria-label="t('virtualModels.viewConfig')"
        @click="$emit('preview', config)">
        <Code :size="14" aria-hidden="true" />
      </Button>
      <Button
        v-tooltip.top="t('common.edit')"
        text
        rounded
        size="small"
        :aria-label="t('common.edit')"
        @click="$emit('edit', config)">
        <Pencil :size="14" aria-hidden="true" />
      </Button>
      <Button
        v-tooltip.top="t('virtualModels.deleteThis')"
        text
        rounded
        severity="danger"
        size="small"
        :aria-label="t('virtualModels.deleteThis')"
        @click="confirmDelete($event)">
        <Trash2 :size="14" aria-hidden="true" />
      </Button>
    </div>

    <div class="card-body">
      <div v-if="config.type === 'fallback'" class="strategy-view fallback-view">
        <div class="timeline-connector"></div>
        <div class="target-list">
          <div
            v-for="(target, index) in enrichedTargets"
            :key="target.provider + '-' + (target.modelName || index)"
            class="target-item fallback-item"
          >
            <div class="target-icon">
              <CheckmarkCircle v-if="index === 0" class="target-icon-svg is-primary" aria-hidden="true" />
              <AlertCircleOutline v-else class="target-icon-svg is-warning" aria-hidden="true" />
            </div>
            <div class="target-content">
              <div class="target-main target-main-split">
                <div class="target-identity">
                  <Tag class="provider-tag" rounded>
                    {{ target.providerName }}
                  </Tag>
                  <span class="model-name">{{ target.modelName }}</span>
                </div>
                <div class="target-main-side" v-if="getTargetStatus(target)">
                  <Tag :severity="getCircuitStateSeverity(getTargetStatus(target)!.circuitState)" class="status-badge" rounded>
                    {{ getCircuitStateLabel(getTargetStatus(target)!.circuitState) }}
                  </Tag>
                  <Tag
                    v-if="getTargetStatus(target)!.isAnonymousAffinitySelected"
                    severity="info"
                    class="status-badge is-secondary"
                    rounded
                  >
                    {{ t('virtualModels.selectedThisWindow') }}
                  </Tag>
                </div>
              </div>
              <div class="target-meta" v-if="index > 0 && target.onStatusCodes?.length">
                <span class="meta-label">{{ t('virtualModels.trigger') }}</span>
                <span class="status-codes">{{ target.onStatusCodes.join(', ') }}</span>
              </div>
              <div class="target-subline" v-if="getBoundSessionCount(target) > 0">
                {{ t('virtualModels.boundSessions', { count: getBoundSessionCount(target) }) }}
              </div>
            </div>
            <div class="priority-badge">P{{ index + 1 }}</div>
          </div>
        </div>
      </div>

      <div v-else-if="config.type === 'loadbalance'" class="strategy-view lb-view">
        <div
          v-for="(target, index) in enrichedTargets"
          :key="target.provider + '-' + (target.modelName || index)"
          class="target-item lb-item"
        >
          <div class="lb-info">
            <div class="target-main target-main-split">
              <div class="target-identity">
                <Tag class="provider-tag" rounded>
                  {{ target.providerName }}
                </Tag>
                <span class="model-name">{{ target.modelName }}</span>
              </div>
              <div class="target-main-side">
                <div class="target-status-inline" v-if="getTargetStatus(target)">
                  <Tag :severity="getCircuitStateSeverity(getTargetStatus(target)!.circuitState)" class="status-badge" rounded>
                    {{ getCircuitStateLabel(getTargetStatus(target)!.circuitState) }}
                  </Tag>
                  <Tag
                    v-if="getTargetStatus(target)!.isAnonymousAffinitySelected"
                    severity="info"
                    class="status-badge is-secondary"
                    rounded
                  >
                    {{ t('virtualModels.selectedThisWindow') }}
                  </Tag>
                </div>
                <span class="weight-label">{{ (target.weight * 100).toFixed(0) }}%</span>
              </div>
            </div>
          </div>
          <ProgressBar
            :value="Math.round(target.weight * 100)"
            :show-value="false"
            class="weight-bar"
            :pt="{ value: { style: { background: getWeightColor(target.weight) } } }"
          />
          <div class="target-subline" v-if="getBoundSessionCount(target) > 0">
            {{ t('virtualModels.boundSessions', { count: getBoundSessionCount(target) }) }}
          </div>
        </div>
      </div>

      <div v-else class="strategy-view default-view">
        <div
          v-for="(target, index) in enrichedTargets"
          :key="target.provider + '-' + (target.modelName || index)"
          class="target-item default-item"
        >
          <div class="target-content">
            <div class="target-main target-main-split">
              <div class="target-identity">
                <Tag class="provider-tag" rounded>
                  {{ target.providerName }}
                </Tag>
                <span class="model-name">{{ target.modelName }}</span>
              </div>
              <div class="target-main-side" v-if="getTargetStatus(target)">
                <Tag :severity="getCircuitStateSeverity(getTargetStatus(target)!.circuitState)" class="status-badge" rounded>
                  {{ getCircuitStateLabel(getTargetStatus(target)!.circuitState) }}
                </Tag>
                <Tag
                    v-if="getTargetStatus(target)!.isAnonymousAffinitySelected"
                    severity="info"
                    class="status-badge is-secondary"
                    rounded
                  >
                  {{ t('virtualModels.selectedThisWindow') }}
                </Tag>
              </div>
            </div>
            <div class="target-subline" v-if="getBoundSessionCount(target) > 0">
              {{ t('virtualModels.boundSessions', { count: getBoundSessionCount(target) }) }}
            </div>
          </div>
          <div class="priority-badge" v-if="config.type === 'time_priority'">P{{ index + 1 }}</div>
        </div>
        <div class="strategy-meta" v-if="config.type === 'affinity'">
          <TimeOutline aria-hidden="true" />
          <span>{{ t('virtualModels.affinityTtl', { seconds: (config.config.strategy.affinityTTL > 0 ? config.config.strategy.affinityTTL : DEFAULT_AFFINITY_TTL_MS) / 1000 }) }}</span>
        </div>
        <div class="strategy-meta" v-if="config.type === 'hash'">
          <KeyOutline aria-hidden="true" />
          <span>{{ t('virtualModels.hashSource', { source: config.config.strategy.hashSource }) }}</span>
        </div>
        <div class="strategy-meta" v-if="config.type === 'time_priority'">
          <TimeOutline aria-hidden="true" />
          <span>
            {{ t('virtualModels.timePriorityTimezone', { tz: config.config.strategy?.timezone || 'UTC' }) }}
            · {{ t('virtualModels.timePriorityRulesCount', { count: timeRules.length }) }}
          </span>
        </div>
        <div
          v-for="(rule, ruleIndex) in timeRules"
          :key="`time-rule-${ruleIndex}`"
          class="time-rule-summary"
        >
          <div class="rule-line">
            <span class="rule-days">{{ formatRuleDays(rule.days) }}</span>
            <span class="rule-range">
              {{ rule.start }}–{{ rule.end }}
              <template v-if="ruleCrossesMidnight(rule)">({{ t('wizard.crossMidnightTag') }})</template>
            </span>
          </div>
          <div class="rule-order">
            <Tag
              v-for="(pos, position) in rule.target_order"
              :key="`${ruleIndex}-${pos}`"
              class="order-chip"
              rounded
            >
              {{ position + 1 }}. {{ ruleTargetLabel(pos) }}
            </Tag>
          </div>
        </div>
      </div>
    </div>
    </template>
  </Card>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import Card from 'primevue/card';
import Tag from 'primevue/tag';
import Button from 'primevue/button';
import ProgressBar from 'primevue/progressbar';
import vTooltip from 'primevue/tooltip';
import { useConfirm } from 'primevue/useconfirm';
import { Code, Pencil, Trash2,
  CircleCheck as CheckmarkCircle, CircleAlert as AlertCircleOutline,
  Clock as TimeOutline, Key as KeyOutline
} from 'lucide-vue-next';

import type { RoutingTargetStatus } from '@/api/config';
import { primaryColor, infoColor, warningColor } from '@/styles/color-tokens';
import { ruleCrossesMidnight, type TimePriorityTimeRule } from '@/utils/time-priority';

const props = defineProps<{
  config: any;
  providers: any[];
  models: any[];
  routingStatus?: RoutingTargetStatus[];
}>();

const emit = defineEmits(['edit', 'preview', 'delete']);

const { t } = useI18n();
const confirm = useConfirm();

// 用户确认后才通知父组件删除。
function confirmDelete(event: Event) {
  confirm.require({
    target: event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined,
    header: t('common.delete'),
    message: t('virtualModels.deleteThis'),
    acceptLabel: t('common.delete'),
    rejectLabel: t('common.cancel'),
    acceptProps: { severity: 'danger' },
    defaultFocus: 'reject',
    accept: () => { emit('delete', props.config.id) }
  });
}

// 后端未配置 affinityTTL 时的回退值：与 EXPLICIT_AFFINITY_IDLE_TTL_MS 默认值（60 分钟）保持一致。
const DEFAULT_AFFINITY_TTL_MS = 3_600_000;

const typeConfig = computed(() => {
  const map: Record<string, any> = {
    'loadbalance': { label: t('virtualModels.typeLoadBalance'), tagSeverity: 'info' },
    'fallback': { label: t('virtualModels.typeFallback'), tagSeverity: 'warn' },
    'hash': { label: t('virtualModels.typeHash'), tagSeverity: 'success' },
    'affinity': { label: t('virtualModels.typeAffinity'), tagSeverity: 'danger' },
    'time_priority': { label: t('virtualModels.typeTimePriority'), tagSeverity: 'info' }
  };
  return map[props.config.type] || { label: props.config.type, tagSeverity: 'secondary' };
});

function getTargetKey(target: any): string {
  const overrideModel = target.override_params?.model?.trim();
  if (!overrideModel) {
    return target.provider;
  }
  return `${target.provider}::${overrideModel}`;
}

function getTargetStatus(target: any): RoutingTargetStatus | undefined {
  if (!props.routingStatus) return undefined;
  const key = getTargetKey(target);
  return props.routingStatus.find(s => s.targetKey === key);
}

function getBoundSessionCount(target: any): number {
  return getTargetStatus(target)?.boundSessionCount ?? 0;
}

function getCircuitStateSeverity(state: string): 'success' | 'danger' | 'warn' {
  switch (state) {
    case 'OPEN':
      return 'danger';
    case 'HALF_OPEN':
      return 'warn';
    case 'CLOSED':
    default:
      return 'success';
  }
}

function getCircuitStateLabel(state: string): string {
  switch (state) {
    case 'OPEN':
      return t('virtualModels.circuitOpen');
    case 'HALF_OPEN':
      return t('virtualModels.circuitHalfOpen');
    case 'CLOSED':
    default:
      return t('virtualModels.circuitClosed');
  }
}

const enrichedTargets = computed(() => {
  if (!props.config.config?.targets) return [];

  return props.config.config.targets.map((t: any) => {
    const provider = props.providers.find(p => p.id === t.provider);
    const modelId = t.override_params?.model;
    const model = props.models.find(m => m.modelIdentifier === modelId && m.providerId === t.provider);

    return {
      ...t,
      providerName: provider?.name || t.provider,
      modelName: model?.name || modelId || 'Default Model'
    };
  });
});

const timeRules = computed<TimePriorityTimeRule[]>(() => {
  if (props.config.type !== 'time_priority') return [];
  const raw = props.config.config?.strategy?.time_rules;
  return Array.isArray(raw) ? (raw as TimePriorityTimeRule[]) : [];
});

const weekdayShortLabels = computed(() => [
  t('wizard.weekdayShort0'),
  t('wizard.weekdayShort1'),
  t('wizard.weekdayShort2'),
  t('wizard.weekdayShort3'),
  t('wizard.weekdayShort4'),
  t('wizard.weekdayShort5'),
  t('wizard.weekdayShort6'),
]);

function formatRuleDays(days: number[]) {
  return [...days]
    .sort((a, b) => a - b)
    .map(day => weekdayShortLabels.value[day] ?? String(day))
    .join(' ');
}

function ruleTargetLabel(pos: number) {
  const target = enrichedTargets.value[pos];
  if (!target) return `#${pos + 1}`;
  return `${target.providerName}/${target.modelName}`;
}

function getWeightColor(weight: number) {
  if (weight >= 0.8) return primaryColor.base;
  if (weight >= 0.4) return infoColor.base;
  return warningColor.base;
}
</script>

<style scoped>
.routing-card-root {
  height: 100%;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid rgba(239, 239, 245, 1);
  box-shadow: none;
  transition: all 0.3s ease;
}

.routing-card-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.routing-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}

.type-fallback:hover { border-color: color-mix(in srgb, var(--color-warning) 30%, transparent); }
.type-loadbalance:hover { border-color: color-mix(in srgb, var(--color-info) 30%, transparent); }

.card-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.header-main {
  display: flex;
  align-items: center;
  gap: 8px;
}

.config-name {
  font-size: 15px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.config-desc {
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.card-actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
}

.card-body {
  padding-top: 4px;
}

.target-icon-svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.target-icon-svg.is-primary { color: var(--color-primary); }
.target-icon-svg.is-warning { color: var(--color-warning); }

.weight-bar {
  height: 4px;
}

:deep(.type-tag) { font-size: 12px; }
:deep(.status-badge),
:deep(.order-chip) { font-size: 10px; }
:deep(.provider-tag) {
  background: var(--color-neutral-50);
  color: var(--color-neutral-700);
  font-size: 11px;
}

.fallback-view {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.timeline-connector {
  position: absolute;
  left: 9px;
  top: 10px;
  bottom: 10px;
  width: 2px;
  background: var(--color-neutral-200);
  z-index: 0;
}

.fallback-item {
  display: flex;
  align-items: center;
  gap: 8px;
  position: relative;
  z-index: 1;
  background: var(--color-neutral-0);
  padding: 4px 0;
}

.target-icon {
  font-size: 18px;
  background: var(--color-neutral-0);
  display: flex;
  align-items: center;
  justify-content: center;
}

.target-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.target-main {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.target-main-split {
  justify-content: space-between;
  gap: 12px;
}

.target-identity {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.target-main-side {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

.target-status-inline {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.target-meta {
  font-size: 11px;
  color: var(--color-neutral-700);
  margin-top: 6px;
}

.status-badge {
  font-size: 10px;
  height: 18px;
  padding: 0 6px;
}

.status-badge.is-secondary {
  opacity: 0.92;
}

.target-subline {
  font-size: 11px;
  color: var(--color-neutral-700);
  margin-top: 6px;
}

.priority-badge {
  font-size: 10px;
  color: var(--color-neutral-700);
  font-family: monospace;
}

.provider-tag {
  background: var(--color-neutral-50);
  color: var(--color-neutral-700);
  font-size: 11px;
  height: 18px;
  padding: 0 4px;
}

.model-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 500;
  color: var(--color-text);
}

.lb-view {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.lb-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lb-info {
  display: flex;
}

.weight-label {
  font-size: 12px;
  color: var(--color-neutral-700);
  font-weight: 600;
  font-family: monospace;
}

.default-view {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.default-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  background: var(--color-neutral-50);
  padding: 6px 10px;
  border-radius: 6px;
}

@media (max-width: 768px) {
  .target-main-split {
    align-items: flex-start;
    flex-direction: column;
  }

  .target-main-side,
  .target-status-inline {
    justify-content: flex-start;
  }
}

.strategy-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--color-neutral-700);
  margin-top: 4px;
  padding-left: 2px;
}

.time-rule-summary {
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: var(--color-neutral-50);
  border-radius: 6px;
  padding: 6px 10px;
  margin-top: 6px;
}

.rule-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.rule-days {
  color: var(--color-text);
  font-weight: 500;
}

.rule-range {
  color: var(--color-neutral-700);
  font-family: monospace;
  white-space: nowrap;
}

.rule-order {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.rule-order .order-chip {
  font-size: 10px;
  height: 18px;
  padding: 0 6px;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
