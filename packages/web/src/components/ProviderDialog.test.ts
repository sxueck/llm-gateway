import { createRenderer, defineComponent, h, nextTick, ref, ssrContextKey } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import type { ConfirmationOptions } from 'primevue/confirmationoptions'
import type { Provider } from '@/types'
import ProviderDialog from './ProviderDialog.vue'

const { providerApi, batchCreate, requireConfirmation, warning } = vi.hoisted(() => ({
  providerApi: { getWithApiKey: vi.fn(), create: vi.fn(), update: vi.fn(), fetchModels: vi.fn() },
  batchCreate: vi.fn(),
  requireConfirmation: vi.fn<(options: ConfirmationOptions) => void>(),
  warning: vi.fn(),
}))

vi.mock('@/utils/request', () => ({ default: {} }))
vi.mock('@/api/provider', async importOriginal => ({
  ...await importOriginal<typeof import('@/api/provider')>(), providerApi,
}))
vi.mock('@/api/model', () => ({ modelApi: { batchCreate } }))
vi.mock('@/stores/model', () => ({
  useModelStore: () => ({
    models: [{ providerId: 'test-provider', modelIdentifier: 'existing' }],
    fetchModels: vi.fn(),
  }),
}))
vi.mock('primevue/useconfirm', () => ({ useConfirm: () => ({ require: requireConfirmation }) }))
vi.mock('@/composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), warning }),
}))
vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

type Node = { children: Node[] }
const renderer = createRenderer<Node, Node>({
  createElement: () => ({ children: [] }),
  createText: () => ({ children: [] }),
  createComment: () => ({ children: [] }),
  setText: () => {},
  setElementText: () => {},
  patchProp: () => {},
  insert: (node, parent) => { parent.children.push(node) },
  remove: () => {},
  parentNode: () => null,
  nextSibling: () => null,
})

type DialogState = {
  form: {
    apiKey: string; baseUrl: string; name: string; id: string
    protocolMode: 'single' | 'multi'
    protocolUrls: Record<'openai' | 'anthropic' | 'google', string>
  }
  loadingKey: boolean
  showApiKey: boolean
  discovered: { id: string }[]
  selectedModels: string[]
  fetchModels: () => Promise<void>
  toggleVisibleModels: () => void
  submit: () => Promise<void>
  markDirty: (field: 'name' | 'id' | 'baseUrl' | 'apiKey') => void
  handleBlur: (field: 'name' | 'id' | 'baseUrl' | 'apiKey') => void
  visibleError: (field: 'name' | 'id' | 'baseUrl' | 'apiKey') => string | undefined
}

const provider: Provider = {
  id: 'test-provider', name: 'Test provider', baseUrl: 'https://test.invalid/v1',
  enabled: true, createdAt: 0, updatedAt: 0,
}
const storedKey = 'fixture-key-original'
const replacementKey = 'fixture-key-replacement'

function mountDialog(editing: Provider | null = provider) {
  const show = ref(true)
  const saved = vi.fn()
  const component = { ...ProviderDialog, render: () => null } as unknown as typeof ProviderDialog
  const app = renderer.createApp(defineComponent({
    setup: () => () => h(component, {
      show: show.value, provider: editing, 'onUpdate:show': (value: boolean) => { show.value = value }, onSaved: saved,
    }),
  }))
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({ children: [] })
  const { setupState: state } = app._instance!.subTree.component as unknown as { setupState: DialogState }
  return { app, show, saved, state }
}

beforeEach(() => {
  vi.resetAllMocks()
  providerApi.getWithApiKey.mockResolvedValue({ ...provider, apiKey: storedKey })
})

it.each([storedKey, ''])('omits the credential when it is unchanged or cleared', async apiKey => {
  const { app, state, saved } = mountDialog()
  try {
    await nextTick()
    expect(state.showApiKey).toBe(false)
    expect(state.form.apiKey).toBe(storedKey)
    state.form.apiKey = apiKey
    await state.submit()

    expect(requireConfirmation).not.toHaveBeenCalled()
    expect(providerApi.update).toHaveBeenCalledOnce()
    expect(providerApi.update.mock.calls[0][1]).not.toHaveProperty('apiKey')
    expect(saved).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
  }
})

it('does not save a replacement on dismissal, and submits it after explicit confirmation', async () => {
  const { app, state, show } = mountDialog()
  try {
    await nextTick()
    state.form.apiKey = replacementKey
    const dismissed = state.submit()
    requireConfirmation.mock.lastCall![0].onHide?.()
    await dismissed
    expect(providerApi.update).not.toHaveBeenCalled()
    expect(show.value).toBe(true)

    const accepted = state.submit()
    requireConfirmation.mock.lastCall![0].accept?.()
    await accepted
    expect(providerApi.update).toHaveBeenCalledWith(provider.id, expect.objectContaining({ apiKey: replacementKey }))
  } finally {
    app.unmount()
  }
})

it('clears the credential and ignores a late load after closing the dialog', async () => {
  let finish!: (value: { apiKey: string }) => void
  providerApi.getWithApiKey.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const { app, show, state } = mountDialog()
  try {
    expect(state.loadingKey).toBe(true)
    show.value = false
    await nextTick()
    finish({ apiKey: storedKey })
    await nextTick()
    expect(state.form.apiKey).toBe('')
    expect(state.showApiKey).toBe(false)
  } finally {
    app.unmount()
  }
})

it('validates create and saves the configured protocol URLs with the primary URL', async () => {
  const { app, state } = mountDialog(null)
  try {
    await state.submit()
    expect(warning).toHaveBeenCalledWith('providers.form.validationFailed')
    expect(providerApi.create).not.toHaveBeenCalled()

    Object.assign(state.form, { id: provider.id, name: provider.name, apiKey: replacementKey, protocolMode: 'multi' })
    state.form.protocolUrls.anthropic = provider.baseUrl
    await state.submit()
    expect(providerApi.create).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: provider.baseUrl, protocolMappings: { anthropic: provider.baseUrl }, apiKey: replacementKey,
    }))
  } finally {
    app.unmount()
  }
})

it('adds only new upstream models after a valid save', async () => {
  const editing = mountDialog()
  try {
    await nextTick()
    providerApi.fetchModels.mockResolvedValueOnce({ success: true, models: [
      { id: 'existing', name: 'Already added' }, { id: 'new-model', name: 'New model', context_length: 4096 },
    ] })
    await editing.state.fetchModels()
    editing.state.toggleVisibleModels()
    expect(editing.state.selectedModels).toEqual(['new-model'])
    await editing.state.submit()
    expect(batchCreate).toHaveBeenCalledWith([expect.objectContaining({
      providerId: provider.id, modelIdentifier: 'new-model', modelAttributes: { context_length: 4096 },
    })])
  } finally {
    editing.app.unmount()
  }
})

it('ignores model lookup results after the endpoint changes', async () => {
  const { app, state } = mountDialog()
  try {
    await nextTick()
    let finish!: (value: { success: boolean; models: { id: string }[] }) => void
    providerApi.fetchModels.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const lookup = state.fetchModels()
    state.form.baseUrl = 'https://another.test.invalid/v1'
    await nextTick()
    finish({ success: true, models: [{ id: 'stale-result' }] })
    await lookup
    expect(state.discovered).toEqual([])
  } finally {
    app.unmount()
  }
})

it('does not show errors on blur before a field is edited, and clears once valid', async () => {
  const { app, state } = mountDialog(null)
  try {
    state.handleBlur('name')
    state.handleBlur('id')
    state.handleBlur('baseUrl')
    state.handleBlur('apiKey')
    expect(state.visibleError('name')).toBeUndefined()
    expect(state.visibleError('id')).toBeUndefined()
    expect(state.visibleError('baseUrl')).toBeUndefined()
    expect(state.visibleError('apiKey')).toBeUndefined()

    state.markDirty('name')
    state.handleBlur('name')
    expect(state.visibleError('name')).toBe('providers.form.nameRequired')

    state.form.name = 'Valid Provider'
    expect(state.visibleError('name')).toBeUndefined()

    await state.submit()
    expect(state.visibleError('id')).toBe('providers.form.idRule')
    expect(state.visibleError('apiKey')).toBe('providers.form.apiKeyRequired')
  } finally {
    app.unmount()
  }
})
