<template>
  <div class="routing-editor">
    <div class="editor-layout">
      <div class="editor-sidebar">
        <div class="sidebar-section">
          <div class="section-title">{{ t('wizard.basicConfig') }}</div>
          <div class="editor-field mb-4">
            <label :for="`${editorId}-name`">{{ t('wizard.routeName') }}</label>
            <InputText
              :id="`${editorId}-name`"
              v-model="localFormValue.virtualModelName"
              :placeholder="t('wizard.routeNamePlaceholder')"
            />
          </div>
          <div class="editor-field">
            <label :for="`${editorId}-description`">{{ t('wizard.descriptionOptional') }}</label>
            <Textarea
              :id="`${editorId}-description`"
              v-model="localFormValue.description"
              :placeholder="t('wizard.strategyPlaceholder')"
              :rows="2"
            />
          </div>
        </div>

        <Divider style="margin: 0" />

        <div class="sidebar-section">
          <div :id="`${editorId}-strategy`" class="section-title">{{ t('wizard.routingStrategy') }}</div>
          <RadioButtonGroup v-model="localConfigType" :name="`${editorId}-strategy`" :aria-labelledby="`${editorId}-strategy`" class="strategy-selector">
            <label
              v-for="type in strategyTypes"
              :key="type.value"
              :for="`${editorId}-${type.value}`"
              class="strategy-option"
              :class="{ active: localConfigType === type.value }"
            >
              <RadioButton :input-id="`${editorId}-${type.value}`" :value="type.value" class="visually-hidden" />
              <component :is="type.icon" class="strategy-icon" aria-hidden="true" />
              <span class="strategy-info">
                <span class="strategy-label">{{ type.label }}</span>
                <span class="strategy-desc">{{ type.desc }}</span>
              </span>
              <CheckmarkCircle v-if="localConfigType === type.value" class="check-icon" aria-hidden="true" />
            </label>
          </RadioButtonGroup>
        </div>

        <div
          v-if="localConfigType === 'hash' || localConfigType === 'affinity' || localConfigType === 'time_priority'"
          class="sidebar-section advanced-params"
        >
          <div class="section-title">{{ t('wizard.advancedParams') }}</div>
          <div v-if="localConfigType === 'hash'" class="editor-field">
            <label :id="`${editorId}-hash-label`" :for="`${editorId}-hash`">{{ t('wizard.hashSource') }}</label>
            <Select
              :input-id="`${editorId}-hash`"
              :aria-labelledby="`${editorId}-hash-label`"
              v-model="localFormValue.hashSource"
              :options="hashSourceOptions"
              option-label="label"
              option-value="value"
            />
          </div>
          <div v-if="localConfigType === 'affinity'" class="editor-field">
            <label :for="`${editorId}-affinity`">{{ t('wizard.affinityHoldSeconds') }}</label>
            <InputNumber
              :input-id="`${editorId}-affinity`"
              v-model="localFormValue.affinityTTLSeconds"
              :min="1"
              :use-grouping="false"
              show-buttons
            />
          </div>
          <div v-if="localConfigType === 'time_priority'" class="editor-field">
            <label :for="`${editorId}-timezone`">{{ t('wizard.timezoneLabel') }}</label>
            <Select
              :input-id="`${editorId}-timezone`"
              v-model="localFormValue.timezone"
              editable
              filter
              :options="timezoneOptions"
              option-label="label"
              option-value="value"
              :placeholder="t('wizard.timezonePlaceholder')"
            />
          </div>
        </div>
      </div>

      <div class="editor-main">
        <div class="main-header">
          <div class="header-left">
            <Tag :severity="currentStrategyInfo.severity" rounded>
              {{ t('wizard.strategyMode', { label: currentStrategyInfo.label }) }}
            </Tag>

            <div class="header-tip-group" v-if="localConfigType === 'loadbalance'">
              <span class="header-tip">{{ t('wizard.totalWeight') }}:</span>
              <div class="weight-progress-bar">
                <div
                  class="weight-progress-fill"
                  :class="{ 'is-valid': totalWeight === 1 }"
                  :style="{ width: `${Math.min(totalWeight * 100, 100)}%` }"
                ></div>
              </div>
              <span class="weight-text" :class="{ 'text-error': totalWeight !== 1, 'text-success': totalWeight === 1 }">
                {{ (totalWeight * 100).toFixed(0) }}%
              </span>
            </div>

            <span class="header-tip flex-center" v-if="localConfigType === 'fallback'">
              <InformationCircleOutline class="mr-1 icon-small" aria-hidden="true" />
              {{ t('wizard.fallbackTryOrder') }}
            </span>

            <span class="header-tip flex-center" v-if="localConfigType === 'hash'">
              <InformationCircleOutline class="mr-1 icon-small" aria-hidden="true" />
              {{ t('wizard.hashMappedTo', { source: localFormValue.hashSource === 'request' ? t('wizard.requestOption') : t('wizard.virtualKeyOption') }) }}
            </span>

            <span class="header-tip flex-center" v-if="localConfigType === 'affinity'">
              <InformationCircleOutline class="mr-1 icon-small" aria-hidden="true" />
              {{ t('wizard.affinitySessionHold', { seconds: localFormValue.affinityTTLSeconds || 300 }) }}
            </span>

            <span class="header-tip flex-center" v-if="localConfigType === 'time_priority'">
              <InformationCircleOutline class="mr-1 icon-small" aria-hidden="true" />
              {{ t('wizard.timePriorityHeaderTip') }}
            </span>
          </div>
          <Button type="button" size="small" variant="outlined" class="add-target" :label="t('wizard.addTarget')" @click="addTarget">
            <template #icon><Add :size="14" aria-hidden="true" /></template>
          </Button>
        </div>

        <div class="targets-container">
          <div v-if="localConfigType === 'time_priority'" class="default-order-hint flex-center">
            <InformationCircleOutline class="mr-1 icon-small" aria-hidden="true" />
            {{ t('wizard.defaultTargetOrderHint') }}
          </div>

          <Empty v-if="localFormValue.targets.length === 0" :description="t('wizard.noRouteTargets')" class="mt-8">
            <template #extra>
              <Button type="button" size="small" @click="addTarget">{{ t('wizard.addFirstTarget') }}</Button>
            </template>
          </Empty>

          <TransitionGroup
            v-else
            name="list"
            tag="div"
            class="targets-list"
          >
            <div
              v-for="(target, index) in localFormValue.targets"
              :key="target.providerId + '-' + index"
              class="target-item"
              :class="localConfigType"
            >
              <div class="item-handle">
                <div
                  class="index-badge"
                  :class="{ 'bg-primary': index === 0 && (localConfigType === 'fallback' || localConfigType === 'time_priority') }"
                >
                  {{ index + 1 }}
                </div>
                <div class="connector-line" v-if="index < localFormValue.targets.length - 1 && localConfigType === 'fallback'"></div>
              </div>

              <div class="item-content">
                <div class="content-row">
                  <div class="row-inputs">
                    <Select
                      v-model="target.providerId"
                      :options="providerOptions"
                      option-label="label"
                      option-value="value"
                      :placeholder="t('models.selectProvider')"
                      size="small"
                      class="provider-select"
                      @update:model-value="() => target.modelName = ''"
                    />
                    <Select
                      v-model="target.modelName"
                      :options="getModelOptionsByProvider(target.providerId)"
                      option-label="label"
                      option-value="value"
                      :placeholder="t('modelPresets.selectModel')"
                      size="small"
                      class="model-select"
                      :disabled="!target.providerId"
                    />
                  </div>

                  <div v-if="['loadbalance', 'hash', 'affinity'].includes(localConfigType)" class="weight-control">
                    <span class="label">{{ t('wizard.weight') }}</span>
                    <InputNumber
                      v-model="target.weight"
                      :min="0" :max="1" :step="0.1"
                      size="small"
                      class="weight-input"
                      :max-fraction-digits="20"
                      :use-grouping="false"
                    />
                  </div>

                  <div class="target-actions">
                    <template v-if="localConfigType === 'fallback' || localConfigType === 'time_priority'">
                      <Button type="button" icon-only text severity="secondary" size="small" :aria-label="t('wizard.moveUp')" :disabled="index === 0" @click="moveTargetUp(index)">
                        <template #icon><ArrowUp :size="14" aria-hidden="true" /></template>
                      </Button>
                      <Button type="button" icon-only text severity="secondary" size="small" :aria-label="t('wizard.moveDown')" :disabled="index === localFormValue.targets.length - 1" @click="moveTargetDown(index)">
                        <template #icon><ArrowDown :size="14" aria-hidden="true" /></template>
                      </Button>
                    </template>
                    <Button type="button" icon-only text severity="danger" size="small" :aria-label="t('wizard.remove')" @click="removeTarget(index)">
                      <template #icon><TrashOutline :size="14" aria-hidden="true" /></template>
                    </Button>
                  </div>
                </div>

                <div v-if="localConfigType === 'fallback'" class="extra-row">
                  <span class="label">{{ t('virtualModels.trigger') }}</span>
                  <MultiSelect
                    v-model="target.onStatusCodes"
                    :options="statusCodeOptions"
                    option-label="label"
                    option-value="value"
                    :placeholder="t('wizard.triggerPlaceholder')"
                    size="small"
                    class="status-select"
                  />
                </div>
              </div>
            </div>
          </TransitionGroup>

          <div v-if="localConfigType === 'time_priority'" class="time-priority-section">
            <Message v-if="timePriorityIssues.length" severity="warn" class="time-issues">
              <div v-for="(issue, index) in timePriorityIssues" :key="index">{{ issue }}</div>
            </Message>
            <TimePriorityRulesEditor
              v-model:rules="timeRules"
              :target-count="localFormValue.targets.length"
              :target-labels="targetLabels"
              :timezone="localFormValue.timezone || 'UTC'"
            />
          </div>
        </div>
      </div>
    </div>

    <div class="editor-footer">
      <Button type="button" severity="secondary" @click="$emit('cancel')">{{ t('common.cancel') }}</Button>
      <Button type="button" @click="handleSave" :disabled="(saving) || (!isValid)">
        <span v-if="saving" class="ui-button-spinner" aria-hidden="true" />
        {{ isEditing ? t('wizard.saveChanges') : t('wizard.createRoute') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Network as GitNetworkOutline,
  GitMerge as GitMergeOutline,
  Clock as TimeOutline,
  Timer as TimerOutline,
  Key as KeyOutline,
  CircleCheck as CheckmarkCircle,
  Plus as Add,
  Trash2 as TrashOutline,
  ArrowUp,
  ArrowDown,
  Info as InformationCircleOutline
} from 'lucide-vue-next';
import Button from 'primevue/button';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import MultiSelect from 'primevue/multiselect';
import RadioButton from 'primevue/radiobutton';
import RadioButtonGroup from 'primevue/radiobuttongroup';
import Select from 'primevue/select';
import Tag from 'primevue/tag';
import Textarea from 'primevue/textarea';
import { Empty } from '@/components/ui/empty';
import type { VirtualModelFormValue, RoutingConfigType } from '@/types/virtual-model';
import type { TimePriorityTimeRule } from '@/utils/time-priority';
import {
  isIanaTimezone,
  removeTargetFromRules,
  swapTargetsInRules,
  validateTimeRules,
} from '@/utils/time-priority';
import { COMMON_IANA_TIMEZONE_OPTIONS } from '@/constants/timezones';
import { useRoutingTargets } from '@/composables/useRoutingTargets';
import { Divider } from '@/components/ui/divider';
import TimePriorityRulesEditor from '@/components/TimePriorityRulesEditor.vue';

interface StrategyType {
  label: string;
  value: RoutingConfigType;
  desc: string;
  icon: any;
  severity: 'info' | 'success' | 'warn' | 'danger';
}

const { t } = useI18n();
const editorId = useId();

const props = defineProps<{
  configType: RoutingConfigType;
  formValue: VirtualModelFormValue;
  providerOptions: Array<{ label: string; value: string }>;
  getModelOptionsByProvider: (providerId: string) => Array<{ label: string; value: string }>;
  statusCodeOptions: Array<{ label: string; value: number }>;
  saving: boolean;
  isEditing?: boolean;
}>();

const emit = defineEmits(['update:configType', 'update:formValue', 'save', 'cancel']);

const strategyTypes = computed<StrategyType[]>(() => [
  {
    label: t('wizard.loadBalanceOption'),
    value: 'loadbalance',
    desc: t('wizard.loadBalanceByWeight'),
    icon: GitNetworkOutline,
    severity: 'info'
  },
  {
    label: t('wizard.fallbackOption'),
    value: 'fallback',
    desc: t('wizard.fallbackSwitch'),
    icon: GitMergeOutline,
    severity: 'warn'
  },
  {
    label: t('virtualModels.typeHash'),
    value: 'hash',
    desc: t('wizard.hashFixed'),
    icon: KeyOutline,
    severity: 'success'
  },
  {
    label: t('wizard.affinityLabel'),
    value: 'affinity',
    desc: t('wizard.affinityWindow'),
    icon: TimeOutline,
    severity: 'danger'
  },
  {
    label: t('wizard.timePriorityOption'),
    value: 'time_priority',
    desc: t('wizard.timePriorityByWindow'),
    icon: TimerOutline,
    severity: 'info'
  }
]);

const hashSourceOptions = computed(() => [
  { label: t('wizard.hashSourceVirtualKey'), value: 'virtualKey' },
  { label: t('wizard.hashSourceRequest'), value: 'request' },
]);

const timezoneOptions = COMMON_IANA_TIMEZONE_OPTIONS;

const localConfigType = computed({
  get: () => props.configType,
  set: (v) => emit('update:configType', v)
});

const localFormValue = computed({
  get: () => props.formValue,
  set: (v) => emit('update:formValue', v)
});

const targetsProxy = computed<typeof localFormValue.value.targets>({
  get: () => localFormValue.value.targets,
  set: (val) => {
    localFormValue.value = { ...localFormValue.value, targets: val };
  },
});

const {
  addTarget,
  removeTarget: removeTargetAt,
  moveTarget: moveTargetAt,
  getTotalWeight,
} = useRoutingTargets(localConfigType, targetsProxy);

// time_priority：默认目标列表与规则 target_order 共享零基索引。
// 删除默认目标时去掉规则内对应索引并把更大索引减一；上下移动默认目标时交换两个索引——
// 保持规则引用的目标身份及其在规则内的顺序不变，并与 targets 变更合并为一次上报。
// 切换策略会保留 timeRules，因此在非 time_priority 模式编辑目标时也须重映射。
function removeTarget(index: number) {
  const rules = localFormValue.value.timeRules;
  if (rules && rules.length > 0) {
    localFormValue.value = { ...localFormValue.value, timeRules: removeTargetFromRules(rules, index) };
  }
  removeTargetAt(index);
}

function moveTarget(index: number, direction: -1 | 1) {
  const target = index + direction;
  if (target < 0 || target >= localFormValue.value.targets.length) return;
  const rules = localFormValue.value.timeRules;
  if (rules && rules.length > 0) {
    const targets = [...localFormValue.value.targets];
    [targets[index], targets[target]] = [targets[target], targets[index]];
    localFormValue.value = {
      ...localFormValue.value,
      targets,
      timeRules: swapTargetsInRules(rules, index, target),
    };
    return;
  }
  moveTargetAt(index, direction);
}

function moveTargetUp(index: number) {
  moveTarget(index, -1);
}

function moveTargetDown(index: number) {
  moveTarget(index, 1);
}

const currentStrategyInfo = computed(() =>
  strategyTypes.value.find(s => s.value === localConfigType.value) || strategyTypes.value[0]
);

const totalWeight = computed(() => getTotalWeight());

const timeRules = computed<TimePriorityTimeRule[]>({
  get: () => localFormValue.value.timeRules ?? [],
  set: (rules) => {
    localFormValue.value = { ...localFormValue.value, timeRules: rules };
  },
});

const targetLabels = computed(() =>
  localFormValue.value.targets.map(target => {
    const providerLabel = props.providerOptions.find(p => p.value === target.providerId)?.label || target.providerId || '-';
    return `${providerLabel} · ${target.modelName || '-'}`;
  })
);

const timePriorityIssues = computed<string[]>(() => {
  if (localConfigType.value !== 'time_priority') return [];
  const issues: string[] = [];
  if (!isIanaTimezone(localFormValue.value.timezone)) {
    issues.push(t('wizard.tpInvalidTimezone'));
  }
  const ruleIssues = validateTimeRules(
    localFormValue.value.timeRules ?? [],
    localFormValue.value.targets.length,
  );
  for (const issue of ruleIssues) {
    const index = (issue.ruleIndex ?? 0) + 1;
    switch (issue.type) {
      case 'no-rules':
        issues.push(t('wizard.tpRuleRequired'));
        break;
      case 'days-empty':
        issues.push(t('wizard.tpRuleDaysRequired', { index }));
        break;
      case 'time-invalid':
        issues.push(t('wizard.tpRuleTimeInvalid', { index }));
        break;
      case 'empty-range':
        issues.push(t('wizard.tpRuleEmptyRange', { index }));
        break;
      case 'order-invalid':
        issues.push(t('wizard.tpRuleOrderInvalid', { index }));
        break;
      case 'overlap':
        issues.push(t('wizard.tpRuleOverlap', { a: index, b: (issue.otherRuleIndex ?? 0) + 1 }));
        break;
    }
  }
  return issues;
});

const isTimePriorityValid = computed(() => timePriorityIssues.value.length === 0);

const isValid = computed(() => {
  if (!localFormValue.value.virtualModelName) return false;
  if (localFormValue.value.targets.length === 0) return false;
  if (!localFormValue.value.targets.every(target => target.providerId && target.modelName)) return false;
  if (localConfigType.value === 'time_priority') return isTimePriorityValid.value;
  return true;
});

function handleSave() {
  // Set createVirtualModel to true implicitly as we are designing for "Smart Routing" which implies a virtual model entry
  localFormValue.value.createVirtualModel = true;
  localFormValue.value.name = localFormValue.value.virtualModelName;
  emit('save');
}


</script>

<style scoped>
.routing-editor {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  height: min(660px, 74dvh);
  border-top: 1px solid var(--color-line);
}

.editor-layout {
  display: flex;
  flex: 1;
  overflow: hidden;
  border-bottom: 1px solid var(--color-neutral-200);
  min-height: 0;
}

.editor-sidebar {
  width: 280px;
  background: var(--color-neutral-50);
  border-right: 1px solid var(--color-neutral-200);
  padding: 20px;
  overflow-y: auto;
  overflow-x: hidden;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 修复左侧滚动条样式 */
.editor-sidebar::-webkit-scrollbar {
  width: 4px;
}
.editor-sidebar::-webkit-scrollbar-track {
  background: transparent;
}
.editor-sidebar::-webkit-scrollbar-thumb {
  background-color: rgba(0, 0, 0, 0.1);
  border-radius: 4px;
}
.editor-sidebar:hover::-webkit-scrollbar-thumb {
  background-color: rgba(0, 0, 0, 0.2);
}

.section-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-neutral-700);
  text-transform: uppercase;
  margin-bottom: 12px;
  letter-spacing: 0.5px;
}

.mb-4 { margin-bottom: 16px; }
.mt-4 { margin-top: 16px; }
.advanced-params { margin-top: 16px; flex-shrink: 0; }
.mr-1 { margin-right: 4px; }
.icon-small { width: 14px; height: 14px; flex-shrink: 0; }
.flex-center { display: flex; align-items: center; }

.default-order-hint {
  font-size: 12px;
  color: var(--color-neutral-700);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-200);
  border-radius: 6px;
  padding: 6px 10px;
  margin-bottom: 14px;
}

.time-priority-section {
  margin-top: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.time-issues {
  font-size: 12px;
}

.strategy-option {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--color-neutral-300);
  border-radius: 8px;
  background: var(--color-neutral-0);
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
  position: relative;
  width: 100%;
  box-sizing: border-box;
}

.editor-field,
.strategy-selector {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.editor-field label {
  font-size: 13px;
}

.editor-field > :deep(.p-component),
.weight-input :deep(input) {
  width: 100%;
  min-width: 0;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.strategy-option:focus-within {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.strategy-option:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-success) 2%, transparent);
  transform: translateY(-1px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.strategy-option.active {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-success) 5%, transparent);
  box-shadow: 0 2px 6px color-mix(in srgb, var(--color-success) 10%, transparent);
}

.strategy-icon {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  color: var(--color-neutral-600);
  transition: color 0.2s;
}

.strategy-option.active .strategy-icon {
  color: var(--color-primary);
}

.strategy-info {
  flex: 1;
  min-width: 0;
}

.strategy-label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text);
}

.strategy-desc {
  display: block;
  font-size: 11px;
  color: var(--color-neutral-700);
}

.check-icon {
  color: var(--color-primary);
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.editor-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--color-surface);
}

.main-header {
  flex-shrink: 0;
  padding: var(--space-md) var(--space-xl);
  border-bottom: 1px solid var(--color-line);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-sm);
  min-height: 64px;
}

.header-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
}

.add-target {
  flex-shrink: 0;
  white-space: nowrap;
}

.header-tip-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.header-tip {
  font-size: 13px;
  color: var(--color-neutral-700);
}

.weight-progress-bar {
  width: 80px;
  height: 6px;
  background: var(--color-neutral-200);
  border-radius: 3px;
  overflow: hidden;
}

.weight-progress-fill {
  height: 100%;
  background: var(--color-error); /* Error color by default */
  transition: width 0.3s ease, background-color 0.3s ease;
}

.weight-progress-fill.is-valid {
  background: var(--color-primary);
}

.weight-text {
  font-weight: 600;
  font-size: 13px;
  min-width: 36px;
}

.text-error { color: var(--color-error); }
.text-success { color: var(--color-primary); }

.targets-container {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px;
  background: var(--color-neutral-0);
}

.targets-list {
  position: relative;
}

.list-move,
.list-enter-active,
.list-leave-active {
  transition: all 0.3s cubic-bezier(0.55, 0, 0.1, 1);
}

.list-enter-from,
.list-leave-to {
  opacity: 0;
  transform: translateX(-10px);
}

.list-leave-active {
  position: absolute;
  width: 100%;
}

.target-item {
  display: flex;
  gap: 16px;
  margin-bottom: 16px;
  padding: 16px;
  border: 1px solid var(--color-neutral-200);
  border-radius: 8px;
  background: var(--color-neutral-0);
  transition: all 0.2s;
  position: relative;
}

.target-item:hover {
  border-color: var(--color-neutral-300);
  box-shadow: 0 4px 12px rgba(0,0,0,0.05);
  transform: translateY(-1px);
}

.item-handle {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 4px;
  flex: 0 0 24px;
}

.index-badge {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--color-neutral-200);
  color: var(--color-neutral-700);
  font-size: 11px;
  font-weight: 600;
  display: flex;
  justify-content: center;
  align-items: center;
}

.index-badge.bg-primary {
  background: var(--color-primary);
  color: var(--color-neutral-0);
}

.connector-line {
  width: 2px;
  flex: 1;
  background: var(--color-neutral-200);
  margin-top: 8px;
  min-height: 20px;
}

.item-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.content-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-sm);
}

.row-inputs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  flex: 1 1 15rem;
  min-width: 0;
  gap: var(--space-sm);
}

.provider-select,
.model-select {
  min-width: 0;
}

.target-actions {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}

.weight-control {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--color-neutral-50);
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid transparent;
  transition: border-color 0.2s;
}

.target-item:hover .weight-control {
  border-color: var(--color-neutral-200);
}

.weight-control .label {
  font-size: 11px;
  color: var(--color-neutral-700);
}

.weight-input {
  width: 70px;
}

.extra-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
  font-size: 11px;
  color: var(--color-neutral-700);
  background: color-mix(in srgb, var(--color-warning) 6%, var(--color-neutral-0));
  padding: 4px 8px;
  border-radius: 4px;
  width: fit-content;
  max-width: 100%;
}

.status-select {
  width: min(220px, 100%);
  min-width: 0;
}

.editor-footer {
  flex-shrink: 0;
  padding: var(--space-md) var(--space-xl);
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-sm);
  background: var(--color-surface);
}

@media (max-width: 760px) {
  .editor-layout {
    flex-direction: column;
    overflow-y: auto;
  }

  .editor-sidebar,
  .editor-main {
    flex: none;
    width: 100%;
  }

  .editor-sidebar {
    padding: var(--space-lg);
    border-right: 0;
    border-bottom: 1px solid var(--color-line);
    overflow: visible;
  }

  .targets-container {
    overflow: visible;
  }

  .main-header,
  .targets-container,
  .editor-footer {
    padding-inline: var(--space-lg);
  }
}

@media (max-width: 480px) {
  .target-item {
    gap: var(--space-sm);
    padding: var(--space-md);
  }

  .row-inputs {
    flex-basis: 100%;
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
