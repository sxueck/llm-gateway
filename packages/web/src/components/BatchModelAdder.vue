<template>
  <section class="batch-model-adder">
    <header class="batch-toolbar">
      <h4 class="section-title">{{ t('models.batchAddTitle') }}</h4>
      <div class="batch-actions">
        <Button size="small" variant="outlined" @click="addModel">
          <Plus :size="15" aria-hidden="true" />
          {{ t('models.addModel') }}
        </Button>
        <Button size="small" variant="outlined" aria-haspopup="dialog" @click="showBatchInput = true">
          <FileText :size="15" aria-hidden="true" />
          {{ t('models.batchInput') }}
        </Button>
      </div>
    </header>

    <div v-if="models.length === 0" class="empty-state">
      <Empty :description="t('models.batchEmpty')" size="small" />
    </div>
    <div v-else class="models-list">
      <Panel
        v-for="(model, index) in models"
        :key="rowKey(model)"
        :title="t('models.modelIndex', { index: index + 1 })"
        class="model-panel"
      >
        <template #actions>
          <Button size="small" severity="danger" variant="text" :aria-label="`${t('common.delete')} — ${t('models.modelIndex', { index: index + 1 })}`" @click="removeModel(index)">
            <X :size="16" aria-hidden="true" />
          </Button>
        </template>
        <div class="model-fields">
          <label :for="`${rowKey(model)}-name`">{{ t('models.modelName') }}</label>
          <InputText :id="`${rowKey(model)}-name`" v-model="model.name" :placeholder="t('models.batchNamePlaceholder')" size="small" required fluid />
          <label :for="`${rowKey(model)}-identifier`">{{ t('models.modelId') }}</label>
          <InputText :id="`${rowKey(model)}-identifier`" v-model="model.modelIdentifier" :placeholder="t('models.batchIdPlaceholder')" size="small" required fluid />
          <label :for="`${rowKey(model)}-description`">{{ t('common.description') }}</label>
          <InputText :id="`${rowKey(model)}-description`" v-model="model.description" :placeholder="t('common.optional')" size="small" fluid />
          <label :for="`${rowKey(model)}-enabled`">{{ t('common.enabled') }}</label>
          <ToggleSwitch :input-id="`${rowKey(model)}-enabled`" v-model="model.enabled" />
        </div>
      </Panel>
    </div>

    <div v-if="models.length > 0" class="batch-actions batch-footer">
      <Button variant="outlined" severity="secondary" size="small" @click="clearAll">{{ t('models.clearAll') }}</Button>
      <Button size="small" :disabled="creating" @click="handleBatchCreate">
        <LoaderCircle v-if="creating" class="spin" :size="15" aria-hidden="true" />
        {{ t('models.createCount', { count: models.length }) }}
      </Button>
    </div>

    <Dialog
      v-model:visible="showBatchInput"
      :header="t('models.batchInputTitle')"
      modal dismissable-mask :closable="false" :draggable="false"
      :style="{ width: 'min(600px, 92vw)' }"
      class="batch-input-dialog"
    >
      <div class="batch-input-fields">
        <Message severity="info" size="small">
          {{ t('models.batchFormat') }}<br />{{ t('models.batchExample') }}
        </Message>
        <Textarea
          v-model="batchInputText"
          :placeholder="t('models.batchPlaceholder')"
          :aria-label="t('models.batchInputTitle')"
          :rows="8" size="small" fluid autofocus
        />
      </div>
      <template #footer>
        <Button variant="outlined" severity="secondary" size="small" @click="showBatchInput = false">{{ t('common.cancel') }}</Button>
        <Button size="small" @click="handleBatchInputParse">{{ t('models.parseAndAdd') }}</Button>
      </template>
    </Dialog>
  </section>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Textarea from 'primevue/textarea'
import ToggleSwitch from 'primevue/toggleswitch'
import { FileText, LoaderCircle, Plus, X } from 'lucide-vue-next'
import { Empty } from '@/components/ui/empty'
import Panel from '@/components/ui/Panel.vue'
import { useNotify } from '@/composables/useNotify'

interface ModelInput {
  name: string
  modelIdentifier: string
  description?: string
  enabled: boolean
}

interface Props {
  providerId: string
}

defineProps<Props>()
const emit = defineEmits<{
  create: [models: ModelInput[]]
}>()

const { t } = useI18n()
const message = useNotify()
const models = ref<ModelInput[]>([])
const creating = ref(false)
const showBatchInput = ref(false)
const batchInputText = ref('')
const formId = useId()
const rowKeys = new WeakMap<ModelInput, string>()
let nextRow = 0

// A draft's identity must not change when its model identifier is edited.
function rowKey(model: ModelInput) {
  let key = rowKeys.get(model)
  if (!key) {
    key = `${formId}-model-${++nextRow}`
    rowKeys.set(model, key)
  }
  return key
}

function addModel() {
  models.value.push({
    name: '',
    modelIdentifier: '',
    description: '',
    enabled: true
  })
}

function removeModel(index: number) {
  models.value.splice(index, 1)
}

function clearAll() {
  models.value = []
}

async function handleBatchCreate() {
  const validModels = models.value.filter(
    model => model.name.trim() && model.modelIdentifier.trim()
  )

  if (validModels.length === 0) {
    message.warning(t('models.needValidModel'))
    return
  }

  if (validModels.length !== models.value.length) {
    message.warning(t('models.incompleteModels'))
  }

  creating.value = true
  try {
    emit('create', validModels)
  } finally {
    creating.value = false
  }
}

function handleBatchInputParse() {
  if (!batchInputText.value.trim()) {
    message.warning(t('models.enterModelInfo'))
    return
  }

  const lines = batchInputText.value.trim().split('\n')
  const newModels: ModelInput[] = []

  for (const line of lines) {
    const parts = line.trim().split('|')
    if (parts.length >= 2) {
      newModels.push({
        name: parts[0].trim(),
        modelIdentifier: parts[1].trim(),
        description: parts[2]?.trim() || '',
        enabled: true
      })
    }
  }

  if (newModels.length === 0) {
    message.warning(t('models.parseNone'))
    return
  }

  models.value.push(...newModels)
  showBatchInput.value = false
  batchInputText.value = ''
  message.success(t('models.addedCount', { count: newModels.length }))
}

defineExpose({
  getModels: () => models.value,
  clearModels: () => {
    models.value = []
  }
})
</script>

<style scoped>
.batch-model-adder {
  display: grid;
  gap: 12px;
  min-width: 0;
}

.batch-toolbar,
.batch-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.batch-toolbar {
  justify-content: space-between;
}

.section-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-ink);
}

.empty-state {
  padding-block: 20px;
}

.models-list,
.batch-input-fields {
  display: grid;
  gap: 12px;
}

.model-panel {
  margin-bottom: 0;
}

.model-fields {
  display: grid;
  grid-template-columns: minmax(0, 130px) minmax(0, 1fr);
  align-items: center;
  gap: 8px 12px;
}

.model-fields label {
  color: var(--color-muted);
  font-size: 12px;
}

.batch-footer {
  justify-content: flex-end;
}

.batch-input-fields textarea {
  resize: vertical;
}

@media (max-width: 540px) {
  .model-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .spin { animation: spin 0.9s linear infinite; }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
