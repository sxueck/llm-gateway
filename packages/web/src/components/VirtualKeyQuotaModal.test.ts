import { createRenderer, ssrContextKey } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import type { VirtualKeyQuotaBulkRequest, VirtualKeyQuotaPeriod } from '@/api/virtual-key'
import type { VirtualKeyQuotaRow, VirtualKeyQuotaRowUsage } from '@/utils/virtual-key-quota'
import VirtualKeyQuotaModal from './VirtualKeyQuotaModal.vue'

const api = vi.hoisted(() => ({ getQuotas: vi.fn(), updateQuotasBulk: vi.fn(), resetQuotaUsage: vi.fn() }))
vi.mock('@/api/virtual-key', () => ({ virtualKeyApi: api }))
vi.mock('@/stores/model', () => ({ useModelStore: () => ({ models: [], fetchModels: async () => {} }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('naive-ui', () => ({
  useMessage: () => ({ success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() }),
  NAlert: {}, NButton: {}, NInputNumber: {}, NModal: {}, NPopconfirm: {}, NRadioButton: {},
  NRadioGroup: {}, NRadio: {}, NSpace: {}, NSelect: {}, NSpin: {}, NTag: {},
}))
vi.mock('./VirtualKeyQuotaInfo.vue', () => ({ default: {} }))

type Node = { children: Node[] }
const renderer = createRenderer<Node, Node>({
  createElement: () => ({ children: [] }),
  createText: () => ({ children: [] }),
  createComment: () => ({ children: [] }),
  setText: () => {},
  setElementText: () => {},
  patchProp: () => {},
  insert: (el, parent) => { parent.children.push(el) },
  remove: () => {},
  parentNode: () => null,
  nextSibling: () => null,
})

type Draft = { rows: VirtualKeyQuotaRow[]; loaded: boolean }
type ModalState = {
  period: VirtualKeyQuotaPeriod
  drafts: Record<VirtualKeyQuotaPeriod, Draft>
  rows: VirtualKeyQuotaRow[]
  usageError: string
  addRow: () => void
  handleSubmit: () => Promise<void>
  refreshUsage: () => Promise<void>
  resetUsage: (model: string) => Promise<void>
  usageOf: (row: VirtualKeyQuotaRow) => VirtualKeyQuotaRowUsage | null
  isOverLimit: (row: VirtualKeyQuotaRow) => boolean
}

function mountModal(onQuotaChanged?: () => void) {
  const onShow = vi.fn()
  const app = renderer.createApp({ ...VirtualKeyQuotaModal, render: () => null }, {
    show: true,
    virtualKeys: [{ id: 'key-1', name: 'Key 1' }],
    selectedIds: [],
    singleKeyId: 'key-1',
    'onUpdate:show': onShow,
    onQuotaChanged,
  })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({ children: [] })
  const { setupState: state } = app._instance as unknown as { setupState: ModalState }
  return { app, onShow, state }
}

beforeEach(() => {
  vi.resetAllMocks()
  const limits = { daily: new Map<string, number>(), weekly: new Map<string, number>() }
  // The server has recorded traffic for this model even though it had no configured limit.
  api.getQuotas.mockImplementation(async (_id: string, period: VirtualKeyQuotaPeriod) => ({
    quotas: [...limits[period]].map(([model, limitMillions]) => ({
      model, limitMillions, usedTokens: 1_200_000, requestCount: 7,
    })),
  }))
  api.updateQuotasBulk.mockImplementation(async ({ period = 'daily', quotas }: VirtualKeyQuotaBulkRequest) => {
    for (const { model, limitMillions } of quotas) {
      if (limitMillions === null) limits[period].delete(model)
      else limits[period].set(model, limitMillions)
    }
    return { success: true }
  })
})

async function enterTwoDrafts(state: ModalState) {
  await vi.waitFor(() => expect(state.drafts.daily.loaded).toBe(true))
  state.period = 'weekly'
  await vi.waitFor(() => expect(state.drafts.weekly.loaded).toBe(true))
  state.addRow()
  Object.assign(state.rows[0], { model: 'weekly-draft', limitMillions: 3 })
  state.period = 'daily'
  await vi.waitFor(() => expect(api.getQuotas).toHaveBeenCalledTimes(3))
  state.addRow()
  Object.assign(state.rows[0], { model: 'daily-model', limitMillions: 1 })
}

it('reloads already-used tokens after saving the current period and keeps the other draft', async () => {
  const { app, onShow, state } = mountModal()
  try {
    await enterTwoDrafts(state)
    await state.handleSubmit()

    expect(api.updateQuotasBulk).toHaveBeenCalledWith({
      virtualKeyIds: ['key-1'], quotas: [{ model: 'daily-model', limitMillions: 1 }],
    })
    expect(api.getQuotas).toHaveBeenCalledTimes(4)
    expect(api.getQuotas).toHaveBeenLastCalledWith('key-1', 'daily')
    expect(state.usageOf(state.rows[0])).toEqual({ usedTokens: 1_200_000, requestCount: 7 })
    expect(state.isOverLimit(state.rows[0])).toBe(true)
    expect(state.drafts.weekly.rows).toEqual([{ model: 'weekly-draft', limitMillions: 3, op: 'set' }])
    expect(onShow).not.toHaveBeenCalled()
    await state.handleSubmit()
    expect(api.updateQuotasBulk).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
  }
})

it('refreshes the reset period without overwriting a draft limit', async () => {
  const onQuotaChanged = vi.fn()
  const { app, state } = mountModal(onQuotaChanged)
  const saved = { model: 'saved-model', limitMillions: 1, usedTokens: 990_000, requestCount: 7 }
  try {
    await vi.waitFor(() => expect(state.drafts.daily.loaded).toBe(true))
    api.getQuotas.mockResolvedValueOnce({ quotas: [saved] })
    state.period = 'weekly'
    await vi.waitFor(() => expect(state.drafts.weekly.loaded).toBe(true))
    state.rows[0].limitMillions = 2
    api.resetQuotaUsage.mockResolvedValueOnce({ success: true })
    api.getQuotas.mockResolvedValueOnce({ quotas: [{ ...saved, usedTokens: 0, requestCount: 0 }] })

    await state.resetUsage(saved.model)

    expect(api.resetQuotaUsage).toHaveBeenCalledWith({ virtualKeyId: 'key-1', model: saved.model, period: 'weekly' })
    expect(onQuotaChanged).toHaveBeenCalledOnce()
    expect(api.getQuotas).toHaveBeenLastCalledWith('key-1', 'weekly')
    expect(state.rows[0].limitMillions).toBe(2)
    expect(state.usageOf(state.rows[0])).toEqual({ usedTokens: 0, requestCount: 0 })
    expect(api.updateQuotasBulk).not.toHaveBeenCalled()
  } finally {
    app.unmount()
  }
})

it('notifies the key list when saving a period without closing the editor', async () => {
  const onQuotaChanged = vi.fn()
  const { app, onShow, state } = mountModal(onQuotaChanged)
  try {
    await enterTwoDrafts(state)
    await state.handleSubmit()

    expect(onQuotaChanged).toHaveBeenCalledOnce()
    expect(onShow).not.toHaveBeenCalled()
  } finally {
    app.unmount()
  }
})

it('retries a failed usage reload without resubmitting the saved limits', async () => {
  const { app, onShow, state } = mountModal()
  try {
    await enterTwoDrafts(state)
    api.getQuotas.mockRejectedValueOnce(new Error('test quota read failure'))
    await state.handleSubmit()

    expect(state.usageError).toBe('test quota read failure')
    expect(state.drafts.daily.loaded).toBe(false)
    expect(state.drafts.weekly.rows[0]?.model).toBe('weekly-draft')
    expect(onShow).not.toHaveBeenCalled()
    await state.refreshUsage()
    expect(state.usageError).toBe('')
    expect(state.isOverLimit(state.rows[0])).toBe(true)
    expect(api.updateQuotasBulk).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
  }
})
