import { createRenderer, nextTick, ssrContextKey } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import type { ConfirmationOptions } from 'primevue/confirmationoptions'
import type { VirtualKeyQuotaPeriod } from '@/api/virtual-key'
import type { VirtualKeyQuotaRow } from '@/utils/virtual-key-quota'
import VirtualKeyQuotaModal from './VirtualKeyQuotaModal.vue'

const { api, confirm, notify } = vi.hoisted(() => ({
  api: { getQuotas: vi.fn(), updateQuotasBulk: vi.fn(), resetQuotaUsage: vi.fn() },
  confirm: vi.fn<(options: ConfirmationOptions) => void>(),
  notify: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))
vi.mock('@/api/virtual-key', () => ({ virtualKeyApi: api }))
vi.mock('@/stores/model', () => ({ useModelStore: () => ({ models: [], fetchModels: vi.fn().mockResolvedValue([]) }) }))
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('primevue/useconfirm', () => ({ useConfirm: () => ({ require: confirm }) }))
vi.mock('./VirtualKeyQuotaInfo.vue', () => ({ default: {} }))

const renderer = createRenderer<object, object>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => {},
  setElementText: () => {},
  patchProp: () => {},
  insert: () => {},
  remove: () => {},
  parentNode: () => null,
  nextSibling: () => null,
})

type ModalActions = {
  period: VirtualKeyQuotaPeriod
  busy: boolean
  rows: VirtualKeyQuotaRow[]
  confirmReset: (model: string) => void
  handleSubmit: () => Promise<void>
  addRow: () => void
}

const model = 'saved-model'
const keyId = 'key-1'

function mountEditor() {
  const onShow = vi.fn()
  const app = renderer.createApp({ ...VirtualKeyQuotaModal, render: () => null }, {
    show: true, singleKeyId: keyId, selectedIds: [], virtualKeys: [{ id: keyId, name: 'Key 1' }],
    'onUpdate:show': onShow,
  })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({})
  const { setupState: state } = app._instance as unknown as { setupState: ModalActions }
  const ready = async () => {
    await nextTick()
    await vi.waitFor(() => expect(state.busy).toBe(false))
  }
  const clearUsage = async () => {
    state.confirmReset(model)
    expect(confirm).toHaveBeenCalledOnce()
    confirm.mock.lastCall![0].accept?.()
    await ready()
  }
  return { app, onShow, state, ready, clearUsage }
}

beforeEach(() => {
  vi.resetAllMocks()
  api.getQuotas.mockResolvedValue({ quotas: [{ model, limitMillions: 1, usedTokens: 900_000, requestCount: 7 }] })
  api.resetQuotaUsage.mockResolvedValue({ success: true })
  api.updateQuotasBulk.mockResolvedValue({ success: true })
})

it.each(['daily', 'weekly'] as const)('closes on save after clearing %s usage without editing quotas', async period => {
  const { app, onShow, state, ready, clearUsage } = mountEditor()
  try {
    state.period = period
    await ready()
    await clearUsage()
    await state.handleSubmit()

    expect(onShow).toHaveBeenCalledWith(false)
    expect(notify.warning).not.toHaveBeenCalled()
    expect(api.resetQuotaUsage).toHaveBeenCalledExactlyOnceWith({ virtualKeyId: keyId, model, period })
    expect(api.updateQuotasBulk).not.toHaveBeenCalled()
  } finally {
    app.unmount()
  }
})

it('keeps another period’s edits available to save after reset', async () => {
  const { app, onShow, state, ready, clearUsage } = mountEditor()
  try {
    state.period = 'weekly'
    await ready()
    state.rows[0].limitMillions = 2
    state.period = 'daily'
    await ready()
    await clearUsage()
    await state.handleSubmit()

    expect(onShow).not.toHaveBeenCalled()
    expect(notify.info).toHaveBeenCalledWith('virtualKeys.quotas.otherDraftKept')
    expect(notify.warning).not.toHaveBeenCalled()
    expect(api.updateQuotasBulk).not.toHaveBeenCalled()

    state.period = 'weekly'
    await ready()
    await state.handleSubmit()
    expect(api.updateQuotasBulk).toHaveBeenCalledExactlyOnceWith({
      virtualKeyIds: [keyId], period: 'weekly', quotas: [{ model, limitMillions: 2 }],
    })
    expect(onShow).toHaveBeenCalledWith(false)
  } finally {
    app.unmount()
  }
})

it('does not treat a failed reset as a completed save', async () => {
  api.resetQuotaUsage.mockResolvedValueOnce({ success: false })
  const { app, onShow, state, ready, clearUsage } = mountEditor()
  try {
    await ready()
    await clearUsage()
    await state.handleSubmit()

    expect(notify.error).toHaveBeenCalledWith('virtualKeys.quotas.resetFailed')
    expect(notify.warning).toHaveBeenCalledWith('virtualKeys.quotas.emptySubmit')
    expect(onShow).not.toHaveBeenCalled()
    expect(api.updateQuotasBulk).not.toHaveBeenCalled()
  } finally {
    app.unmount()
  }
})

it('leaves an incomplete quota row open after a successful reset', async () => {
  const { app, onShow, state, ready, clearUsage } = mountEditor()
  try {
    await ready()
    await clearUsage()
    state.addRow()
    await state.handleSubmit()

    expect(notify.warning).toHaveBeenCalledWith('virtualKeys.quotas.emptySubmit')
    expect(onShow).not.toHaveBeenCalled()
    expect(api.updateQuotasBulk).not.toHaveBeenCalled()
  } finally {
    app.unmount()
  }
})
