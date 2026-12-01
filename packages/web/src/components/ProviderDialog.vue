<template>
  <Dialog
    :visible="show"
    modal
    :draggable="false"
    :dismissable-mask="!submitting"
    :close-on-escape="!submitting && !showModelPicker"
    :close-button-props="{ severity: 'secondary', text: true, rounded: true, 'aria-label': t('common.close'), disabled: submitting }"
    class="provider-dialog"
    :style="{ width: 'min(760px, 94vw)' }"
    @update:visible="handleShowChange"
  >
    <template #header="{ headerId }">
      <div class="dialog-header">
        <h2 :id="headerId" class="dialog-title">{{ isEdit ? t('providers.editProvider') : t('providers.addProvider') }}</h2>
        <p class="dialog-subtitle">{{ isEdit ? form.id : t('providers.form.dialogSubtitle') }}</p>
      </div>
    </template>

    <form :id="formId" novalidate class="dialog-form" @submit.prevent>
      <section class="dialog-section">
        <header class="section-head">
          <h3>{{ t('providers.form.basic') }}</h3>
          <p>{{ t('providers.form.basicHint') }}</p>
        </header>

        <div class="field-row">
          <div class="field">
            <label :for="`${formId}-name`">{{ t('providers.form.displayName') }}</label>
            <InputText
              :id="`${formId}-name`" v-model="form.name" required fluid autofocus
              :placeholder="t('providers.form.displayNamePlaceholder')"
              :invalid="!!visibleError('name')" :aria-describedby="errorId('name')"
              @input="markDirty('name')" @blur="handleBlur('name')"
            />
            <small v-if="visibleError('name')" :id="errorId('name')" class="field-error">{{ visibleError('name') }}</small>
          </div>

          <div class="field">
            <label :for="`${formId}-id`">{{ t('providers.form.providerId') }}</label>
            <div class="validated-input">
              <InputText
                :id="`${formId}-id`" v-model="form.id" required fluid
                :disabled="isEdit"
                :placeholder="t('providers.form.providerIdPlaceholder')"
                :invalid="!!visibleError('id')" :aria-describedby="errorId('id')"
                @input="markDirty('id')" @blur="handleBlur('id')"
              />
              <CircleCheck v-if="idOk" class="field-ok" :size="16" aria-hidden="true" />
            </div>
            <small v-if="visibleError('id')" :id="errorId('id')" class="field-error">{{ visibleError('id') }}</small>
          </div>
        </div>

        <div class="field">
          <label :for="`${formId}-description`">{{ t('common.description') }}</label>
          <Textarea
            :id="`${formId}-description`" v-model="form.description" rows="2" fluid
            :placeholder="t('providers.form.descriptionPlaceholder')"
          />
        </div>
        <p v-if="isEdit" class="field-note">{{ t('providers.form.idLockedHint') }}</p>
      </section>

      <section class="dialog-section">
        <header class="section-head section-head--aside">
          <div>
            <h3 :id="`${formId}-connection`">{{ t('providers.form.sectionConnection') }}</h3>
            <p>{{ t('providers.form.connectionHint') }}</p>
          </div>
          <SelectButton
            v-model="form.protocolMode"
            :options="protocolModes"
            option-label="label" option-value="value"
            :allow-empty="false"
            :aria-labelledby="`${formId}-connection`"
            size="small"
          />
        </header>

        <div v-if="form.protocolMode === 'single'" class="field">
          <label :for="`${formId}-base-url`">{{ t('providers.apiBase') }}</label>
          <div class="validated-input">
            <InputText
              :id="`${formId}-base-url`" v-model="form.baseUrl" required fluid inputmode="url"
              placeholder="https://api.example.com/v1" :invalid="!!visibleError('baseUrl')"
              :aria-describedby="errorId('baseUrl')" @input="markDirty('baseUrl')" @blur="handleBlur('baseUrl')"
            />
            <CircleCheck v-if="baseUrlOk" class="field-ok" :size="16" aria-hidden="true" />
          </div>
          <small v-if="visibleError('baseUrl')" :id="errorId('baseUrl')" class="field-error">{{ visibleError('baseUrl') }}</small>
        </div>

        <fieldset v-else class="field protocol-fields" :aria-describedby="errorId('protocolUrls')">
          <legend>{{ t('providers.form.protocolUrls') }}</legend>
          <div v-for="protocol in PROTOCOLS" :key="protocol.key" class="protocol-field">
            <label :for="`${formId}-${protocol.key}`">{{ protocol.label }}</label>
            <InputText
              :id="`${formId}-${protocol.key}`" v-model="form.protocolUrls[protocol.key]"
              :placeholder="protocol.placeholder" size="small" fluid inputmode="url"
              :invalid="!!visibleError(protocol.key)" :aria-describedby="errorId(protocol.key)"
              @input="markDirty(protocol.key)" @blur="handleBlur(protocol.key)"
            />
            <small v-if="visibleError(protocol.key)" :id="errorId(protocol.key)" class="field-error">{{ visibleError(protocol.key) }}</small>
          </div>
          <small v-if="visibleError('protocolUrls')" :id="errorId('protocolUrls')" class="field-error">{{ visibleError('protocolUrls') }}</small>
          <p class="field-note">{{ t('providers.form.protocolMultiHint') }}</p>
        </fieldset>

        <div class="field">
          <label :for="`${formId}-api-key`">{{ t('providers.apiKey') }}</label>
          <div class="key-controls">
            <div class="validated-input key-input">
              <InputText
                :id="`${formId}-api-key`" v-model="form.apiKey" fluid
                :disabled="loadingKey" :required="!isEdit"
                :type="showApiKey ? 'text' : 'password'" autocomplete="off" :spellcheck="false" autocapitalize="off"
                :placeholder="isEdit ? t('providers.form.apiKeyKeep') : t('providers.form.apiKeyRequired')"
                :invalid="!!visibleError('apiKey')" :aria-describedby="errorId('apiKey')"
                @input="markDirty('apiKey')" @blur="handleBlur('apiKey')"
              />
              <CircleCheck v-if="apiKeyOk" class="field-ok" :size="16" aria-hidden="true" />
            </div>
            <Button type="button" variant="outlined" severity="secondary" :disabled="loadingKey" :aria-pressed="showApiKey"
              :aria-label="t('providers.form.showApiKey', 'Show API key')" @click="showApiKey = !showApiKey">
              <EyeOff v-if="showApiKey" :size="16" aria-hidden="true" />
              <Eye v-else :size="16" aria-hidden="true" />
            </Button>
            <Button type="button" variant="outlined" severity="secondary" :aria-label="t('providers.form.paste')" :disabled="loadingKey" @click="pasteApiKey">
              <Clipboard :size="16" aria-hidden="true" />
            </Button>
          </div>
          <small v-if="visibleError('apiKey')" :id="errorId('apiKey')" class="field-error">{{ visibleError('apiKey') }}</small>
        </div>
        <p v-if="keyNote" class="field-note">{{ keyNote }}</p>
      </section>

      <section class="dialog-section dialog-section--models">
        <header class="section-head section-head--aside">
          <div>
            <h3>{{ t('providers.form.selectModels') }}</h3>
            <p :id="`${formId}-models-hint`">{{ !canFetchModels && !loadingKey ? fetchBlockedNote : t('providers.form.modelsDescription') }}</p>
          </div>
          <Button v-if="fetchedOnce && discovered.length" type="button" size="small" variant="outlined" severity="secondary" aria-haspopup="dialog" @click="showModelPicker = true">
            {{ t('providers.form.chooseModels') }}
          </Button>
          <Button v-else type="button" size="small" variant="outlined" severity="secondary"
            :disabled="!canFetchModels || fetching" :aria-describedby="`${formId}-models-hint`" @click="fetchModels">
            <LoaderCircle v-if="fetching" class="spin" :size="16" aria-hidden="true" />
            <CloudDownload v-else :size="16" aria-hidden="true" />
            {{ fetchedOnce ? t('providers.form.refreshModels') : t('providers.form.fetchModels') }}
          </Button>
        </header>

        <div class="model-state" :aria-busy="fetching">
          <Skeleton v-if="fetching" height="34px" />
          <div v-else-if="fetchError" class="model-error" role="alert">
            <CircleAlert :size="17" aria-hidden="true" />
            <div>
              <p class="model-error__title">{{ fetchError }}</p>
              <p class="model-error__desc">{{ t('providers.form.fetchModelsFailedHint') }}</p>
            </div>
          </div>
          <div v-else-if="!fetchedOnce || !discovered.length" class="model-idle">
            <Box :size="16" aria-hidden="true" />
            <span>{{ fetchedOnce ? t('providers.form.noAvailableModels') : t('providers.form.modelsIdleHint') }}</span>
          </div>
          <p v-else class="model-summary" aria-live="polite">
            {{ t('providers.form.modelSummary', { found: discovered.length, added: existingCount, selected: toAddCount }) }}
          </p>
        </div>
      </section>

      <section class="dialog-section dialog-section--switch">
        <div>
          <h3><label :for="`${formId}-enabled`">{{ t('providers.form.enableNow') }}</label></h3>
          <p>{{ t('providers.form.enableHint') }}</p>
        </div>
        <ToggleSwitch :input-id="`${formId}-enabled`" v-model="form.enabled" />
      </section>
    </form>

    <template #footer>
      <div class="dialog-footer">
        <p class="footer-summary" aria-live="polite">{{ footerSummary }}</p>
        <div class="footer-actions">
          <Button variant="outlined" severity="secondary" :disabled="submitting" @click="handleShowChange(false)">{{ t('common.cancel') }}</Button>
          <Button type="button" :disabled="loadingKey || submitting" @click="submit">
            <LoaderCircle v-if="submitting" class="spin" :size="16" aria-hidden="true" />
            {{ isEdit ? t('common.update') : t('common.create') }}
          </Button>
        </div>
      </div>
    </template>
  </Dialog>

  <Dialog
    v-model:visible="showModelPicker"
    :header="t('providers.form.chooseModels')"
    class="provider-model-picker" :style="{ width: 'min(560px, 94vw)' }" modal dismissable-mask :closable="false" :draggable="false"
  >
    <div class="model-toolbar">
      <Button variant="text" size="small" :disabled="!canFetchModels || fetching" @click="fetchModels">
        <LoaderCircle v-if="fetching" class="spin" :size="14" aria-hidden="true" />
        {{ t('providers.form.refreshModels') }}
      </Button>
      <div class="model-search">
        <Search :size="14" aria-hidden="true" />
        <InputText v-model="modelSearch" size="small" autofocus :placeholder="t('providers.form.searchModels')" :aria-label="t('providers.form.searchModels')" />
        <Button v-if="modelSearch" variant="text" size="small" :aria-label="t('common.clear')" @click="clearModelSearch">
          <X :size="14" aria-hidden="true" />
        </Button>
      </div>
      <Button variant="text" size="small" @click="toggleVisibleModels">
        {{ allVisibleSelected ? t('providers.form.clearVisible') : t('providers.form.selectVisible') }}
      </Button>
    </div>

    <p v-if="fetchError" class="model-error" role="alert">{{ fetchError }}</p>
    <div class="model-list" role="group" :aria-label="t('providers.form.selectModels')" :aria-busy="fetching">
      <label
        v-for="(model, index) in filteredModels" :key="model.id"
        :for="`${formId}-model-${index}`"
        class="model-row"
        :class="{ 'model-row--existing': isExistingModel(model.id), 'model-row--on': isSelectedModel(model.id) }"
      >
        <Checkbox
          :input-id="`${formId}-model-${index}`" binary
          :model-value="isSelectedModel(model.id)" :disabled="isExistingModel(model.id)"
          :aria-label="model.name || model.id" @update:model-value="toggleModel(model.id)"
        />
        <span class="model-text">
          <span class="model-name">{{ model.name || model.id }}</span>
          <code v-if="model.name && model.name !== model.id" class="model-id">{{ model.id }}</code>
        </span>
        <Tag v-if="isExistingModel(model.id)" class="model-badge" severity="secondary">{{ t('providers.form.modelAlreadyAdded') }}</Tag>
      </label>
      <p v-if="!filteredModels.length" class="model-empty">
        {{ discovered.length ? t('providers.form.noMatchingModels') : t('providers.form.noAvailableModels') }}
      </p>
    </div>
    <template #footer>
      <Button variant="outlined" severity="secondary" @click="showModelPicker = false">{{ t('common.close') }}</Button>
    </template>
  </Dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import SelectButton from 'primevue/selectbutton'
import Skeleton from 'primevue/skeleton'
import Tag from 'primevue/tag'
import Textarea from 'primevue/textarea'
import ToggleSwitch from 'primevue/toggleswitch'
import { useConfirm } from 'primevue/useconfirm'
import { Box, CircleAlert, CircleCheck, Clipboard, CloudDownload, Eye, EyeOff, LoaderCircle, Search, X } from 'lucide-vue-next'
import { useNotify } from '@/composables/useNotify'
import { modelApi } from '@/api/model'
import { extractModelAttributes, providerApi, type ModelInfo } from '@/api/provider'
import { useModelStore } from '@/stores/model'
import type { Provider, UpdateProviderRequest } from '@/types'
import {
  validateApiKey,
  validateBaseUrl,
  validateProviderId,
} from '@/utils/provider-validation'
import {
  PROTOCOL_KEYS,
  modelsToCreate,
  resolveApiKeyPayload,
  resolveConnection,
  splitProtocolMappings,
  type EmptyProtocolUrls,
  type ProtocolKey,
  type ProtocolMode,
} from '@/utils/provider-dialog'

const props = defineProps<{
  show: boolean
  provider: Provider | null
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  saved: []
}>()

const { t } = useI18n()
const message = useNotify()
const confirm = useConfirm()
const modelStore = useModelStore()

const PROTOCOLS: Array<{ key: ProtocolKey; label: string; placeholder: string }> = [
  { key: 'openai', label: 'OpenAI', placeholder: 'https://api.openai.com/v1' },
  { key: 'anthropic', label: 'Anthropic', placeholder: 'https://api.anthropic.com' },
  { key: 'google', label: 'Google', placeholder: 'https://generativelanguage.googleapis.com/v1' },
]

const formId = useId()
const protocolModes = computed(() => [
  { label: t('providers.form.protocolSingle'), value: 'single' },
  { label: t('providers.form.protocolMulti'), value: 'multi' },
])
const showApiKey = ref(false)
const showModelPicker = ref(false)
const submitting = ref(false)
const loadingKey = ref(false)
const originalApiKey = ref('')
let keyLoadVersion = 0
const fetching = ref(false)
const fetchError = ref('')
const fetchedOnce = ref(false)
const discovered = ref<ModelInfo[]>([])
const selectedModels = ref<string[]>([])
const modelSearch = ref('')
type Field = 'name' | 'id' | 'baseUrl' | 'apiKey' | 'protocolUrls' | ProtocolKey
const dirty = reactive(new Set<Field>())
const touched = reactive(new Set<Field>())
const validationAttempted = ref(false)
let fetchVersion = 0

const isEdit = computed(() => !!props.provider)

function createForm(protocolMode: ProtocolMode = 'single', urls?: EmptyProtocolUrls) {
  return reactive({
    id: '',
    name: '',
    description: '',
    baseUrl: '',
    apiKey: '',
    enabled: true,
    protocolMode,
    protocolUrls: urls || { openai: '', anthropic: '', google: '' },
  })
}

const form = ref(createForm())

watch(
  () => form.value.protocolMode,
  mode => {
    if (mode === 'multi') {
      if (PROTOCOL_KEYS.every(key => !form.value.protocolUrls[key].trim())) {
        form.value.protocolUrls.openai = form.value.baseUrl
      }
    } else {
      const url = PROTOCOL_KEYS.map(key => form.value.protocolUrls[key]).find(url => url.trim())
      if (url) form.value.baseUrl = url
    }
  },
  { flush: 'sync' }
)

watch(
  () => props.show,
  async visible => {
    const version = ++keyLoadVersion
    loadingKey.value = false
    originalApiKey.value = ''
    showApiKey.value = false
    showModelPicker.value = false
    fetchVersion++
    if (!visible) {
      form.value.apiKey = ''
      return
    }
    const provider = props.provider
    const protocols = splitProtocolMappings(provider?.protocolMappings)
    form.value = createForm(protocols.enabled ? 'multi' : 'single', protocols.urls)
    if (provider) {
      form.value.id = provider.id
      form.value.name = provider.name
      form.value.description = provider.description || ''
      form.value.baseUrl = provider.baseUrl
      form.value.enabled = provider.enabled
    }
    dirty.clear()
    touched.clear()
    validationAttempted.value = false
    discovered.value = []
    selectedModels.value = []
    modelSearch.value = ''
    fetchError.value = ''
    fetchedOnce.value = false
    fetching.value = false
    if (provider) {
      loadingKey.value = true
      try {
        const detail = await providerApi.getWithApiKey(provider.id)
        if (version !== keyLoadVersion) return
        originalApiKey.value = detail.apiKey
        form.value.apiKey = detail.apiKey
      } catch (error: any) {
        if (version === keyLoadVersion) message.error(error.message)
      } finally {
        if (version === keyLoadVersion) loadingKey.value = false
      }
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  keyLoadVersion++
  fetchVersion++
  originalApiKey.value = ''
  form.value.apiKey = ''
})

const idOk = computed(() => !!form.value.id && validateProviderId(form.value.id).isValid)
const baseUrlOk = computed(() => !!form.value.baseUrl && validateBaseUrl(form.value.baseUrl).isValid)
const apiKeyOk = computed(() => !!form.value.apiKey && validateApiKey(form.value.apiKey).isValid)

const errors = computed<Partial<Record<Field, string>>>(() => {
  const { name, id, protocolMode, baseUrl, protocolUrls, apiKey } = form.value
  const result: Partial<Record<Field, string>> = {
    name: name.trim() ? undefined : t('providers.form.nameRequired'),
    id: id.trim() ? validateProviderId(id).message : t('providers.form.idRule'),
    apiKey: apiKey.trim() ? validateApiKey(apiKey).message : isEdit.value ? undefined : t('providers.form.apiKeyRequired'),
  }
  if (protocolMode === 'single') {
    result.baseUrl = validateBaseUrl(baseUrl).message
  } else {
    const filled = PROTOCOL_KEYS.filter(key => protocolUrls[key].trim())
    if (!filled.length) result.protocolUrls = t('providers.form.protocolAtLeastOne')
    for (const key of filled) result[key] = validateBaseUrl(protocolUrls[key].trim()).message
  }
  return result
})

function markDirty(field: Field) {
  dirty.add(field)
}

function handleBlur(field: Field) {
  if (dirty.has(field)) touched.add(field)
}

function visibleError(field: Field) {
  const eager = (field === 'id' && form.value.id) ||
    (field === 'baseUrl' && form.value.baseUrl) ||
    (field === 'apiKey' && form.value.apiKey)
  return validationAttempted.value || eager || touched.has(field) ? errors.value[field] : undefined
}

function errorId(field: Field) {
  return visibleError(field) ? `${formId}-${field}-error` : undefined
}

const existingIdentifiers = computed(() =>
  isEdit.value
    ? modelStore.models.filter(model => model.providerId === props.provider?.id).map(model => model.modelIdentifier)
    : []
)
const existingSet = computed(() => new Set(existingIdentifiers.value))
const existingCount = computed(() => discovered.value.filter(model => existingSet.value.has(model.id)).length)
const selectedSet = computed(() => new Set(selectedModels.value))
const toAddCount = computed(() => modelsToCreate(discovered.value, selectedSet.value, existingSet.value).length)

const filteredModels = computed(() => {
  const keyword = modelSearch.value.trim().toLowerCase()
  if (!keyword) return discovered.value
  return discovered.value.filter(model =>
    `${model.name || ''} ${model.id}`.toLowerCase().includes(keyword)
  )
})

const allVisibleSelected = computed(
  () =>
    filteredModels.value.length > 0 &&
    filteredModels.value.every(model => isSelectedModel(model.id) || isExistingModel(model.id))
)

const activeUrl = computed(() => {
  const connection = resolveConnection(form.value, url => validateBaseUrl(url).isValid)
  return connection.ok ? connection.baseUrl : ''
})

const canFetchModels = computed(() => !!activeUrl.value && !!form.value.apiKey.trim())

// A changed endpoint invalidates whatever list is on screen: importing models from a stale
// URL would silently attach the wrong models to this provider. The version bump also
// orphans the in-flight request, so its loading flag is cleared here too — the stale
// finally skips it and the fetch button ignores clicks while loading, so nothing but
// closing the dialog (and losing the typed form) could unstick the section.
watch(activeUrl, (url, previous) => {
  if (!previous || url === previous) return
  showModelPicker.value = false
  discovered.value = []
  selectedModels.value = []
  fetchedOnce.value = false
  fetchError.value = ''
  fetching.value = false
  fetchVersion++
})

const fetchBlockedNote = computed(() => {
  if (activeUrl.value) return t('providers.form.fetchNeedsKey')
  return t(form.value.protocolMode === 'multi' ? 'providers.form.fetchNeedsProtocolUrl' : 'providers.form.fetchNeedsBaseUrl')
})

const keyNote = computed(() =>
  // Edit mode has nothing to add: the key placeholder already says the stored key is kept.
  isEdit.value ? '' : t('providers.form.keyCreateHint')
)

const footerSummary = computed(() => {
  // Nothing selected is the default state, not a warning — say nothing instead of a label.
  const parts: string[] = []
  if (toAddCount.value) parts.push(t('providers.form.toAddCount', { count: toAddCount.value }))
  if (isEdit.value && form.value.apiKey.trim() && form.value.apiKey.trim() !== originalApiKey.value) parts.push(t('providers.form.keyWillReplace'))
  return parts.join(' · ')
})

function isSelectedModel(id: string) {
  return existingSet.value.has(id) || selectedSet.value.has(id)
}

function isExistingModel(id: string) {
  return existingSet.value.has(id)
}

function toggleModel(id: string) {
  if (isExistingModel(id)) return
  selectedModels.value = selectedSet.value.has(id)
    ? selectedModels.value.filter(model => model !== id)
    : [...selectedModels.value, id]
}

function toggleVisibleModels() {
  const toggleable = filteredModels.value.filter(model => !isExistingModel(model.id)).map(model => model.id)
  if (allVisibleSelected.value) {
    selectedModels.value = selectedModels.value.filter(id => !toggleable.includes(id))
  } else {
    selectedModels.value = Array.from(new Set([...selectedModels.value, ...toggleable]))
  }
}

function handleShowChange(value: boolean) {
  if (!value && submitting.value) return
  emit('update:show', value)
}

function clearModelSearch(event: MouseEvent) {
  const button = event.currentTarget as HTMLElement
  button.parentElement?.querySelector('input')?.focus()
  modelSearch.value = ''
}

async function pasteApiKey() {
  const version = keyLoadVersion
  try {
    const text = await navigator.clipboard.readText()
    if (!text || version !== keyLoadVersion) return
    form.value.apiKey = text.trim()
    markDirty('apiKey')
    message.success(t('providers.form.pasted'))
  } catch {
    if (version === keyLoadVersion) message.error(t('providers.form.clipboardDenied'))
  }
}

async function fetchModels() {
  if (fetching.value) return
  if (!canFetchModels.value) {
    message.warning(fetchBlockedNote.value)
    return
  }
  const version = ++fetchVersion
  fetching.value = true
  fetchError.value = ''
  try {
    const result = await providerApi.fetchModels(activeUrl.value, form.value.apiKey.trim())
    if (version !== fetchVersion) return
    if (result.success) {
      discovered.value = result.models
      const previouslySelected = new Set(selectedModels.value)
      selectedModels.value = result.models
        .filter(model => previouslySelected.has(model.id) && !existingSet.value.has(model.id))
        .map(model => model.id)
      fetchedOnce.value = true
      modelSearch.value = ''
    } else {
      fetchError.value = result.message
    }
  } catch (error: any) {
    if (version === fetchVersion) fetchError.value = error.message || t('providers.form.fetchModelsFailed')
  } finally {
    if (version === fetchVersion) fetching.value = false
  }
}

function confirmKeyReplacement() {
  return new Promise<boolean>(resolve => {
    confirm.require({
      header: t('providers.apiKeyChangedTitle'),
      message: t('providers.apiKeyChangedContent'),
      acceptLabel: t('providers.confirmSave'),
      rejectLabel: t('common.cancel'),
      rejectProps: { severity: 'secondary', variant: 'outlined' },
      defaultFocus: 'reject',
      accept: () => resolve(true),
      reject: () => resolve(false),
      onHide: () => resolve(false),
    })
  })
}

async function submit() {
  if (loadingKey.value || submitting.value) return
  validationAttempted.value = true
  const connection = resolveConnection(form.value, url => validateBaseUrl(url).isValid)
  if (!connection.ok || Object.values(errors.value).some(Boolean)) {
    message.warning(t('providers.form.validationFailed'))
    return
  }

  const apiKey = isEdit.value && form.value.apiKey.trim() === originalApiKey.value
    ? undefined
    : resolveApiKeyPayload(isEdit.value, form.value.apiKey)
  const version = keyLoadVersion
  submitting.value = true
  try {
    if (isEdit.value && apiKey !== undefined && !(await confirmKeyReplacement())) return
    if (!props.show || version !== keyLoadVersion) return
    const providerId = isEdit.value ? props.provider!.id : form.value.id.trim()
    const toCreate = modelsToCreate(discovered.value, selectedSet.value, existingSet.value)

    if (isEdit.value) {
      const payload: UpdateProviderRequest = {
        name: form.value.name.trim(),
        description: form.value.description?.trim() || null,
        baseUrl: connection.baseUrl,
        protocolMappings: connection.protocolMappings,
        enabled: form.value.enabled,
      }
      if (apiKey !== undefined) payload.apiKey = apiKey
      await providerApi.update(providerId, payload)
    } else {
      await providerApi.create({
        id: providerId,
        name: form.value.name.trim(),
        description: form.value.description?.trim() || null,
        baseUrl: connection.baseUrl,
        protocolMappings: connection.protocolMappings || undefined,
        apiKey: apiKey || '',
        enabled: form.value.enabled,
      })
    }

    if (toCreate.length) {
      try {
        await modelApi.batchCreate(
          toCreate.map(model => ({
            name: model.name || model.id,
            providerId,
            modelIdentifier: model.id,
            enabled: true,
            modelAttributes: extractModelAttributes(model),
          }))
        )
        await modelStore.fetchModels()
        message.success(
          t(isEdit.value ? 'providers.updatedWithModels' : 'providers.createdWithModels', {
            count: toCreate.length,
          })
        )
      } catch (error: any) {
        message.warning(
          t(isEdit.value ? 'providers.updatedModelsPartial' : 'providers.createdModelsPartial', {
            message: error.message,
          })
        )
      }
    } else {
      message.success(t(isEdit.value ? 'providers.updateSuccess' : 'providers.createdManualHint'))
    }

    emit('saved')
    emit('update:show', false)
  } catch (error: any) {
    if (error?.message) message.error(error.message)
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.dialog-header {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dialog-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: var(--color-title);
  letter-spacing: -0.015em;
}

.dialog-subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--color-neutral-700);
  font-variant-numeric: tabular-nums;
}

.dialog-form textarea {
  resize: vertical;
}

.dialog-section + .dialog-section {
  margin-top: 6px;
  padding-top: 18px;
}

.dialog-section--models {
  border-top: 1px solid var(--color-neutral-200);
}

.section-head {
  margin-bottom: 12px;
}

.section-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-title);
}

.section-head p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--color-neutral-700);
}

.section-head--aside {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.field-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 14px;
}

.field {
  display: grid;
  gap: 5px;
  min-width: 0;
  margin-bottom: 10px;
}

.field label,
.field legend {
  font-size: 12px;
  color: var(--color-muted);
}

.field-error {
  color: var(--color-error);
}

.validated-input {
  position: relative;
  min-width: 0;
}

.validated-input:has(.field-ok) :deep(input) {
  padding-inline-end: 36px;
}

.key-controls {
  display: flex;
  gap: 6px;
}

.key-controls :deep(.p-button) {
  flex-shrink: 0;
}

.key-input {
  flex: 1;
}

.field-note {
  margin: 2px 0 10px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-neutral-700);
}

.field-ok {
  position: absolute;
  inset-inline-end: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-primary);
  pointer-events: none;
}

.protocol-fields {
  padding: 0;
  border: 0;
}

.protocol-fields legend {
  margin-bottom: 6px;
  padding: 0;
}

.protocol-field {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}

.protocol-field .field-error {
  grid-column: 2;
}

.model-idle,
.model-empty {
  color: var(--color-muted);
  font-size: 12px;
}

.model-state {
  min-height: 48px;
}

.model-idle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px;
  border: 1px dashed var(--color-neutral-300);
  border-radius: var(--radius-sm);
  background: var(--color-neutral-0);
}

.model-error {
  display: flex;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid color-mix(in srgb, var(--color-warning) 35%, transparent);
  background: color-mix(in srgb, var(--color-warning) 7%, var(--color-neutral-0));
  color: var(--color-warning);
}

.model-error svg,
.model-idle svg {
  margin-top: 1px;
  flex-shrink: 0;
}

.model-error__title {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
}

.model-error__desc {
  margin: 2px 0 0;
  font-size: 11px;
  opacity: 0.9;
}

.model-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
}

.model-search {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 160px;
  min-width: 0;
  color: var(--color-muted);
}

.model-search input {
  min-width: 0;
  width: 100%;
}

.model-search svg {
  flex-shrink: 0;
}

.model-summary {
  margin: 0;
  padding-block: 12px;
  font-size: 12px;
  color: var(--color-neutral-700);
  font-variant-numeric: tabular-nums;
}

.model-list {
  max-height: min(320px, 45vh);
  overflow-y: auto;
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
  background: var(--color-neutral-0);
}

.model-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  cursor: pointer;
}

.model-row + .model-row {
  border-top: 1px solid var(--color-neutral-50);
}

.model-row:hover:not(.model-row--existing) {
  background: var(--color-neutral-50);
}

.model-row:focus-within {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.model-row--on {
  background: var(--color-brand-100);
}

.model-row--existing {
  cursor: not-allowed;
  background: var(--color-neutral-0);
}

.model-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.model-name {
  font-size: 13px;
  color: var(--color-text);
  overflow-wrap: anywhere;
}

.model-id {
  font-size: 11px;
  color: var(--color-neutral-700);
  overflow-wrap: anywhere;
}

.model-badge {
  margin-inline-start: auto;
  flex-shrink: 0;
}

.model-empty {
  padding: 14px;
  text-align: center;
}

.dialog-section--switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.dialog-section--switch h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-title);
}

.dialog-section--switch p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--color-neutral-700);
}

.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding-top: 12px;
  border-top: 1px solid var(--color-neutral-200);
  gap: 14px;
  flex-wrap: wrap;
}

.footer-summary {
  margin: 0;
  font-size: 12px;
  color: var(--color-neutral-700);
}

.footer-actions {
  margin-inline-start: auto;
  display: flex;
  gap: 8px;
}

@media (max-width: 720px) {
  .field-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .section-head--aside {
    flex-direction: column;
    align-items: flex-start;
  }

  .protocol-field {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }

  .protocol-field .field-error {
    grid-column: 1;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .spin { animation: spin 0.9s linear infinite; }
  .model-row { transition: background-color 140ms ease; }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
