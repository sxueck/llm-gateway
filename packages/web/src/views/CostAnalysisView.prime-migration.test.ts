import { createRenderer, nextTick, ssrContextKey, type Component } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import type { CostMapping } from '@/api/cost-mapping'
import type { ModelPresetSearchResult } from '@/api/model-presets'
import ModelPresetSelector from '@/components/ModelPresetSelector.vue'
import CostAnalysisView from './CostAnalysisView.vue'

const { costApi, presetsApi, confirm, notify } = vi.hoisted(() => ({
  costApi: { getAll: vi.fn(), getPrices: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), resolve: vi.fn() },
  presetsApi: { getStats: vi.fn(), searchModels: vi.fn(), updatePresets: vi.fn() },
  confirm: vi.fn<(options: { message: string; accept: () => void }) => void>(),
  notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('@/api/cost-mapping', () => ({ costMappingApi: costApi }))
vi.mock('@/api/model-presets', () => ({ modelPresetsApi: presetsApi }))
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }))
vi.mock('primevue/useconfirm', () => ({ useConfirm: () => ({ require: confirm }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: { value: 'en-US' } }) }))

const renderer = createRenderer<Record<string, never>, Record<string, never>>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => {},
  setElementText: () => {},
  patchProp: () => {},
  insert: () => {},
  remove: () => {},
  parentNode: () => null,
  nextSibling: () => null
})

function mountSetup<T>(component: Component, props = {}) {
  const app = renderer.createApp({ ...component, render: () => null }, props)
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({})
  const { setupState: state } = app._instance as unknown as { setupState: T }
  return { app, state }
}

type MappingState = {
  activeTab: 'mappings' | 'prices'
  mappings: CostMapping[]
  prices: Array<{ model: string }>
  formModel: { pattern: string; target_model: string; priority: number | null; enabled: boolean }
  patternInvalid: boolean
  targetInvalid: boolean
  showModal: boolean
  openMappingDialog: (row?: CostMapping) => void
  handleModelSelect: (model: ModelPresetSearchResult) => void
  handleSave: () => Promise<void>
  confirmDelete: (event: MouseEvent, row: CostMapping) => void
  testModelName: string
  testMapping: () => Promise<void>
  testResultError: boolean
}

const mapping = { id: 'rule-1', pattern: 'custom-*', target_model: 'preset-a', priority: 6, enabled: 0, created_at: 0, updated_at: 0 }
const preset = { modelName: 'preset-b', provider: 'provider', score: 1, supportsVision: true }

beforeEach(() => {
  vi.resetAllMocks()
  costApi.getAll.mockResolvedValue([mapping])
  costApi.getPrices.mockResolvedValue([{ model: 'preset-a', source: 'unknown' }])
  presetsApi.getStats.mockResolvedValue({ totalModels: 1, lastUpdate: 0, cacheAge: 0, providers: [] })
})

it('validates a new mapping and preserves the create and edit payloads', async () => {
  const { app, state } = mountSetup<MappingState>(CostAnalysisView)
  try {
    state.openMappingDialog()
    await state.handleSave()
    expect(state.patternInvalid).toBe(true)
    expect(state.targetInvalid).toBe(true)
    expect(costApi.create).not.toHaveBeenCalled()

    state.formModel.pattern = 'fresh-*'
    state.handleModelSelect(preset)
    await state.handleSave()
    expect(costApi.create).toHaveBeenCalledWith({ pattern: 'fresh-*', target_model: 'preset-b', priority: 0, enabled: true })
    expect(state.showModal).toBe(false)

    state.openMappingDialog(mapping)
    expect(state.targetInvalid).toBe(false)
    await state.handleSave()
    expect(costApi.update).toHaveBeenCalledWith('rule-1', { pattern: 'custom-*', target_model: 'preset-a', priority: 6, enabled: false })
    expect(costApi.getAll).toHaveBeenCalledTimes(3)
  } finally {
    app.unmount()
  }
})

it('deletes only after confirmation and fetches prices only when needed', async () => {
  const { app, state } = mountSetup<MappingState>(CostAnalysisView)
  try {
    expect(costApi.getPrices).not.toHaveBeenCalled()
    state.activeTab = 'prices'
    await nextTick()
    expect(costApi.getPrices).toHaveBeenCalledTimes(1)
    state.activeTab = 'mappings'
    await nextTick()
    state.activeTab = 'prices'
    await nextTick()
    expect(costApi.getPrices).toHaveBeenCalledTimes(1)

    state.confirmDelete({ currentTarget: {} } as MouseEvent, mapping)
    expect(costApi.delete).not.toHaveBeenCalled()
    const [options] = confirm.mock.calls[0]
    expect(options.message).toBe('costAnalysis.deleteConfirm')
    options.accept()
    await nextTick()
    expect(costApi.delete).toHaveBeenCalledWith('rule-1')
    expect(costApi.getAll).toHaveBeenCalledTimes(2)
  } finally {
    app.unmount()
  }
})

it('resolves a test model and reports a failed match', async () => {
  costApi.resolve.mockRejectedValueOnce(new Error('not found'))
  const { app, state } = mountSetup<MappingState>(CostAnalysisView)
  try {
    await state.testMapping()
    expect(costApi.resolve).not.toHaveBeenCalled()
    state.testModelName = 'custom-new'
    await state.testMapping()
    expect(costApi.resolve).toHaveBeenCalledWith('custom-new')
    expect(state.testResultError).toBe(true)
  } finally {
    app.unmount()
  }
})

it('searches on Enter without submitting the parent form and emits the complete preset', async () => {
  const onSelect = vi.fn()
  presetsApi.searchModels.mockResolvedValue({ results: [preset] })
  type SelectorState = {
    searchQuery: string
    searchResults: ModelPresetSearchResult[]
    handleSearchEnter: (event: KeyboardEvent) => void
    handleSelect: (model: ModelPresetSearchResult) => void
  }
  const { app, state } = mountSetup<SelectorState>(ModelPresetSelector, { onSelect })
  try {
    const preventDefault = vi.fn()
    state.searchQuery = 'preset'
    state.handleSearchEnter({ preventDefault } as unknown as KeyboardEvent)
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(presetsApi.searchModels).toHaveBeenCalledWith('preset', 20)
    await nextTick()
    state.handleSelect(state.searchResults[0])
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(preset)
    expect(presetsApi.getStats).toHaveBeenCalledOnce()
    expect(presetsApi.updatePresets).not.toHaveBeenCalled()
  } finally {
    app.unmount()
  }
})

it('normalizes non-array mappings and prices payloads to empty arrays when switching tabs', async () => {
  costApi.getAll.mockResolvedValueOnce({} as unknown as CostMapping[])
  costApi.getPrices.mockResolvedValueOnce({} as unknown as Array<{ model: string }>)
  const { app, state } = mountSetup<MappingState>(CostAnalysisView)
  try {
    await nextTick()
    expect(state.mappings).toEqual([])
    state.activeTab = 'prices'
    await nextTick()
    await nextTick()
    expect(costApi.getPrices).toHaveBeenCalledTimes(1)
    expect(state.prices).toEqual([])
  } finally {
    app.unmount()
  }
})
