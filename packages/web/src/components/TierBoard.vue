<template>
  <div class="tier-board">
    <div class="board-toolbar">
      <span class="board-hint">
        {{ t('expertRouting.tierBoardHint') }}
      </span>
      <div class="board-actions">
        <Button size="small" @click="openAddModal">
          <Plus :size="14" aria-hidden="true" />
          <span>{{ t('expertRouting.addFromLibrary') }}</span>
        </Button>
        <Button
          size="small"
          severity="secondary"
          variant="outlined"
          :disabled="experts.length === 0 || autoAssigning"
          @click="handleAutoAssign"
        >
          <LoaderCircle v-if="autoAssigning" :size="14" class="spin" aria-hidden="true" />
          <ArrowLeftRight v-else :size="14" aria-hidden="true" />
          <span>{{ t('expertRouting.autoAssignBands') }}</span>
        </Button>
      </div>
    </div>

    <Message
      v-for="warning in warnings"
      :key="warning"
      severity="warn"
      :closable="false"
      class="board-warning"
    >
      {{ warning }}
    </Message>

    <Empty
      v-if="experts.length === 0"
      :description="t('expertRouting.noExperts')"
      :show-icon="false"
      class="board-empty"
    />

    <div v-else class="tier-columns">
      <div
        v-for="band in BANDS"
        :key="band"
        class="tier-column"
        :class="`band-${band}`"
      >
        <div class="tier-column-header">
          <span>{{ t(`expertRouting.band.${band}`) }}</span>
          <Tag :severity="BAND_SEVERITY[band]" class="tier-column-count">
            {{ columns[band].length }}
          </Tag>
        </div>
        <div class="tier-column-desc">{{ t(`expertRouting.band.${band}Desc`) }}</div>
        <div class="tier-column-body">
          <TierModelCard
            v-for="(expert, index) in columns[band]"
            :key="expert.id"
            :expert="expert"
            :label="labelOf(expert)"
            :priority="index + 1"
            :first="index === 0"
            :last="index === columns[band].length - 1"
            @move-up="moveExpert(band, index, -1)"
            @move-down="moveExpert(band, index, 1)"
            @remove="removeExpert(expert.id)"
          />
          <span
            v-if="columns[band].length === 0"
            class="tier-column-empty"
          >
            {{ t('expertRouting.noExperts') }}
          </span>
        </div>
      </div>
    </div>

    <Dialog
      v-model:visible="showAddModal"
      modal
      :header="t('expertRouting.addCandidateTitle')"
      :style="{ width: '560px', maxWidth: '92vw' }"
      :draggable="false"
    >
      <div class="add-form">
        <div class="add-field">
          <span class="add-field__label">{{ t('expertRouting.targetBand') }}</span>
          <RadioButtonGroup
            v-model="addBand"
            class="band-options"
            role="radiogroup"
            :aria-label="t('expertRouting.targetBand')"
          >
            <label v-for="band in BANDS" :key="band" class="band-option">
              <RadioButton :value="band" />
              <span>{{ t(`expertRouting.band.${band}`) }}</span>
            </label>
          </RadioButtonGroup>
        </div>
        <ModelSelector
          v-model:type="addType"
          v-model:model-id="addModelId"
          v-model:provider-id="addProviderId"
          v-model:model="addModel"
          :provider-options="providerOptions"
          :virtual-model-options="virtualModelOptions"
        />
      </div>
      <template #footer>
        <Button severity="secondary" variant="outlined" @click="showAddModal = false">
          {{ t('common.cancel') }}
        </Button>
        <Button :disabled="!canAdd" @click="handleAdd">
          {{ t('expertRouting.add') }}
        </Button>
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import Message from 'primevue/message';
import RadioButton from 'primevue/radiobutton';
import RadioButtonGroup from 'primevue/radiobuttongroup';
import Tag from 'primevue/tag';
import { ArrowLeftRight, LoaderCircle, Plus } from 'lucide-vue-next';
import { Empty } from '@/components/ui/empty'
import {
  expertRoutingApi,
  type Band,
  type BandPreviewResponse,
  type ExpertTarget,
} from '@/api/expert-routing';
import ModelSelector from '@/components/ModelSelector.vue';
import TierModelCard from '@/components/TierModelCard.vue';
import { useNotify } from '@/composables/useNotify';
import { useProviderStore } from '@/stores/provider';
import { useModelStore } from '@/stores/model';

const BANDS: Band[] = ['low', 'medium', 'high'];

// 档位计数标签：低档绿、中档琥珀、高档红，沿用迁移前的语义色。
const BAND_SEVERITY: Record<Band, 'success' | 'warn' | 'danger'> = {
  low: 'success',
  medium: 'warn',
  high: 'danger',
};

interface Props {
  experts: ExpertTarget[];
  routingId?: string;
  resolveModelLabel?: (expert: ExpertTarget) => string;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:experts': [value: ExpertTarget[]];
}>();

const { t } = useI18n();
const notify = useNotify();
const providerStore = useProviderStore();
const modelStore = useModelStore();

const showAddModal = ref(false);
const autoAssigning = ref(false);
const addBand = ref<Band>('low');
const addType = ref<'virtual' | 'real'>('virtual');
const addModelId = ref('');
const addProviderId = ref('');
const addModel = ref('');

// 价格信息（用于倒挂提醒），experts 变化后防抖拉取。
const bandPreview = ref<BandPreviewResponse | null>(null);
let previewTimer: number | undefined;

const providerOptions = computed(() =>
  providerStore.providers
    .filter((p) => p.enabled)
    .map((p) => ({ label: p.name, value: p.id })),
);

// 排除引用了当前配置的虚拟模型，避免后端拒绝的循环依赖。
const virtualModelOptions = computed(() =>
  modelStore.models
    .filter(
      (m) => m.isVirtual && (!props.routingId || m.expertRoutingId !== props.routingId),
    )
    .map((m) => ({ label: m.name, value: m.id })),
);

const columns = computed(() => {
  const byBand: Record<Band, ExpertTarget[]> = { low: [], medium: [], high: [] };
  for (const expert of props.experts) {
    if (expert.band && byBand[expert.band]) byBand[expert.band].push(expert);
  }
  return byBand;
});

const tierPrices = computed(() => {
  const preview = bandPreview.value;
  if (!preview) return null;
  const result: Record<Band, number | null> = { low: null, medium: null, high: null };
  for (const band of BANDS) {
    const prices = (preview.bands[band] || [])
      .map((entry) => entry.blendedPrice)
      .filter((price): price is number => price != null && Number.isFinite(price));
    result[band] =
      prices.length > 0
        ? prices.reduce((sum, price) => sum + price, 0) / prices.length
        : null;
  }
  return result;
});

const warnings = computed(() => {
  const list: string[] = [];
  if (props.experts.length === 0) return list;
  const hasEmpty = BANDS.some((band) => columns.value[band].length === 0);
  if (hasEmpty) list.push(t('expertRouting.emptyTierWarning'));
  const prices = tierPrices.value;
  if (
    prices &&
    prices.low != null &&
    prices.high != null &&
    prices.low > prices.high
  ) {
    list.push(t('expertRouting.priceInversionWarning'));
  }
  return list;
});

const canAdd = computed(() => {
  if (addType.value === 'virtual') return !!addModelId.value;
  return !!addProviderId.value && !!addModel.value;
});

function labelOf(expert: ExpertTarget): string {
  if (props.resolveModelLabel) return props.resolveModelLabel(expert);
  return expert.model || expert.model_id || expert.id;
}

function generateExpertId(): string {
  return `expert-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function openAddModal() {
  addBand.value = 'low';
  addType.value = 'virtual';
  addModelId.value = '';
  addProviderId.value = '';
  addModel.value = '';
  showAddModal.value = true;
}

function handleAdd() {
  const expert: ExpertTarget =
    addType.value === 'virtual'
      ? {
          id: generateExpertId(),
          band: addBand.value,
          type: 'virtual',
          model_id: addModelId.value,
        }
      : {
          id: generateExpertId(),
          band: addBand.value,
          type: 'real',
          provider_id: addProviderId.value,
          model: addModel.value,
        };
  emit('update:experts', [...props.experts, expert]);
  showAddModal.value = false;
}

async function handleAutoAssign() {
  autoAssigning.value = true;
  try {
    const payload = props.experts.map((expert) => {
      const { band: _band, ...rest } = expert;
      return rest;
    });
    const response = await expertRoutingApi.previewBands(
      props.routingId ?? null,
      payload,
    );
    emit(
      'update:experts',
      props.experts.map((expert) => ({
        ...expert,
        band: response.assignment[expert.id] ?? expert.band,
      })),
    );
    notify.success(t('expertRouting.autoAssignSuccess'));
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'));
  } finally {
    autoAssigning.value = false;
  }
}

// 档内顺序即优先级：重排后按 低/中/高 归并输出（跨档顺序无业务含义）。
function moveExpert(band: Band, index: number, direction: -1 | 1) {
  const column = [...columns.value[band]];
  const target = index + direction;
  if (target < 0 || target >= column.length) return;
  [column[index], column[target]] = [column[target], column[index]];
  const merged: ExpertTarget[] = [
    ...columns.value.low,
    ...columns.value.medium,
    ...columns.value.high,
  ];
  const start = merged.findIndex((expert) => expert.band === band);
  merged.splice(start, column.length, ...column);
  emit('update:experts', merged);
}

function removeExpert(expertId: string) {
  emit(
    'update:experts',
    props.experts.filter((expert) => expert.id !== expertId),
  );
}

async function loadPreview() {
  if (props.experts.length === 0) {
    bandPreview.value = null;
    return;
  }
  try {
    bandPreview.value = await expertRoutingApi.previewBands(
      props.routingId ?? null,
      props.experts,
    );
  } catch {
    bandPreview.value = null;
  }
}

watch(
  () => props.experts,
  () => {
    if (previewTimer !== undefined) window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(loadPreview, 600);
  },
  { deep: true },
);

onMounted(loadPreview);

onBeforeUnmount(() => {
  if (previewTimer !== undefined) window.clearTimeout(previewTimer);
});
</script>

<style scoped>
.board-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.board-hint {
  font-size: 12px;
  color: var(--color-muted);
}

.board-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.board-warning {
  margin-bottom: 12px;
}

.board-empty {
  padding: 40px 0;
}

.tier-columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: 12px;
}

.tier-column {
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-lg);
  background: var(--color-fog);
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
}

.tier-column-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-surface);
}

.tier-column-desc {
  padding: 0 12px 12px;
  min-height: 48px;
  line-height: 1.6;
  font-size: 12px;
  color: var(--color-muted);
  border-bottom: 1px solid var(--color-edge);
  background: var(--color-surface);
}

.tier-column-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  min-height: 120px;
  flex: 1;
}

.tier-column-empty {
  font-size: 12px;
  text-align: center;
  padding: 32px 0;
  color: var(--color-muted);
}

/* ---- 添加候选模型弹窗 ---- */
.add-form {
  display: grid;
  gap: 16px;
}

.add-field {
  display: grid;
  gap: 6px;
  font-size: 12px;
  color: var(--color-neutral-600);
}

.band-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.band-option {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--color-text);
  cursor: pointer;
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 700px) {
  .tier-columns {
    grid-template-columns: 1fr;
  }

  .board-toolbar {
    align-items: flex-start;
  }

  .board-actions {
    width: 100%;
  }
}
</style>
