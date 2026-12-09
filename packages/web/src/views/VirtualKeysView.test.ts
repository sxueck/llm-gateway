import { createRenderer, nextTick, ssrContextKey } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { User, VirtualKey } from '@/types'
import type { VirtualKeyFormValue } from '@/types/virtual-key'
import VirtualKeysView from './VirtualKeysView.vue'

const { api, userAccess, store, notify } = vi.hoisted(() => ({
  api: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), rotate: vi.fn(), getConcurrencyStats: vi.fn() },
  userAccess: { getAllUsers: vi.fn(), getVirtualKeyBindings: vi.fn() },
  store: { virtualKeys: [] as unknown[], loading: false, fetchVirtualKeys: vi.fn() },
  notify: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/api/virtual-key', () => ({ virtualKeyApi: api }))
vi.mock('@/api/user-access', () => ({ userAccessApi: userAccess }))
vi.mock('@/stores/virtual-key', () => ({ useVirtualKeyStore: () => store }))
vi.mock('@/stores/model', () => ({ useModelStore: () => ({ models: [], fetchModels: async () => {} }) }))
vi.mock('@/api/config', () => ({ configApi: { getSystemSettings: async () => ({}) } }))
vi.mock('@/api/ops-metrics', () => ({ opsMetricsApi: { getDimensionList: async () => { throw new Error('metrics unavailable') } } }))
vi.mock('@/composables/useVirtualKeyQuotaStatus', () => ({
  useVirtualKeyQuotaStatus: () => ({ statusById: {}, previewById: {}, ensure: () => {}, reset: () => {} }),
}))
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }))
vi.mock('primevue/useconfirm', () => ({ useConfirm: () => ({ require: vi.fn() }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
// Interpolation is folded into the key so the owner name can be asserted.
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key) }),
}))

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

type OwnerOption = { label: string; value: string }
type ViewActions = {
  showModal: boolean
  editingId: string | null
  formValue: VirtualKeyFormValue
  showOwnerField: boolean
  ownerOptions: OwnerOption[]
  ownersLoading: boolean
  ownersError: boolean
  resultMessage: string
  openCreate: () => void
  handleEdit: (key: VirtualKey) => void
  handleSubmit: () => Promise<void>
  loadOwners: () => Promise<void>
  concurrencyStats: Record<string, { active: number; queued: number }> | null
  refreshAll: () => void
}

const users: User[] = [{ id: 'u1', username: 'alice' }, { id: 'u2', username: 'bob' }]
const alice = { label: 'alice', value: 'u1' }

const storedKey: VirtualKey = {
  id: 'key-1',
  keyValue: '***abcd',
  name: 'Existing shared key',
  modelIds: ['m1'],
  enabled: true,
  cacheEnabled: false,
  disableLogging: false,
  contextBudgetTokens: null,
  imageCompressionEnabled: false,
  interceptZeroTemperature: false,
  zeroTemperatureReplacement: 0.7,
  piiProtectionEnabled: false,
  createdAt: 0,
  updatedAt: 0,
}

function mount() {
  const app = renderer.createApp({ ...VirtualKeysView, render: () => null })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({ children: [] })
  const { setupState: state } = app._instance as unknown as { setupState: ViewActions }
  return { state, unmount: () => app.unmount() }
}

/** Opens the create dialog and waits for its user list, which the dialog loads on open. */
async function openCreate(state: ViewActions) {
  state.openCreate()
  await nextTick()
  await vi.waitFor(() => expect(state.ownersLoading).toBe(false))
}

beforeEach(() => {
  vi.resetAllMocks()
  store.fetchVirtualKeys.mockResolvedValue(undefined)
  userAccess.getAllUsers.mockResolvedValue(users)
  api.create.mockResolvedValue({ virtualKey: storedKey, keyValue: 'sk-fresh' })
  api.update.mockResolvedValue(storedKey)
  api.getConcurrencyStats.mockResolvedValue({ stats: {} })
})

afterEach(() => vi.useRealTimers())

it('distinguishes an unavailable concurrency reading from a successful empty snapshot', async () => {
  const busy = { 'key-1': { active: 1, queued: 2 } }
  api.getConcurrencyStats.mockResolvedValueOnce({ stats: busy }).mockRejectedValueOnce(new Error('offline'))
  const { state, unmount } = mount()
  try {
    expect(state.concurrencyStats).toBeNull()
    await vi.waitFor(() => expect(state.concurrencyStats).toEqual(busy))

    state.refreshAll()
    await vi.waitFor(() => expect(state.concurrencyStats).toBeNull())

    state.refreshAll()
    await vi.waitFor(() => expect(state.concurrencyStats).toEqual({}))
  } finally {
    unmount()
  }
})

it('offers the personal owner only while creating an auto-generated key', async () => {
  const { state, unmount } = mount()
  try {
    await openCreate(state)
    expect(state.showOwnerField).toBe(true)
    expect(state.ownerOptions).toEqual([{ label: 'alice', value: 'u1' }, { label: 'bob', value: 'u2' }])

    state.formValue.keyType = 'custom'
    expect(state.showOwnerField).toBe(false)

    state.formValue.keyType = 'auto'
    state.handleEdit(storedKey)
    expect(state.editingId).toBe('key-1')
    expect(state.showOwnerField).toBe(false)
    expect(state.formValue.personalOwnerId).toBeNull()
  } finally {
    unmount()
  }
})

it('loads the real user list for the create dialog only', async () => {
  const { state, unmount } = mount()
  try {
    expect(userAccess.getAllUsers).not.toHaveBeenCalled()
    await openCreate(state)
    expect(userAccess.getAllUsers).toHaveBeenCalledTimes(1)

    state.showModal = false
    await nextTick()
    state.handleEdit(storedKey)
    await nextTick()
    expect(userAccess.getAllUsers).toHaveBeenCalledTimes(1)
  } finally {
    unmount()
  }
})

it('sends personalOwnerId only when an auto-generated key gets an owner', async () => {
  const { state, unmount } = mount()
  try {
    await openCreate(state)
    Object.assign(state.formValue, { name: 'Alice personal', modelIds: ['m1'], personalOwnerId: 'u1' })
    await state.handleSubmit()

    expect(api.create).toHaveBeenCalledOnce()
    expect(api.create.mock.calls[0][0]).toMatchObject({ keyType: 'auto', personalOwnerId: 'u1', name: 'Alice personal' })
    expect(state.resultMessage).toBe('virtualKeys.resultMessageCreatePersonal {"name":"alice"}')
    expect(notify.error).not.toHaveBeenCalled()
  } finally {
    unmount()
  }
})

it('keeps a shared key request free of personalOwnerId', async () => {
  const { state, unmount } = mount()
  try {
    await openCreate(state)
    Object.assign(state.formValue, { name: 'Shared', modelIds: ['m1'] })
    await state.handleSubmit()

    expect(api.create).toHaveBeenCalledOnce()
    expect(api.create.mock.calls[0][0]).not.toHaveProperty('personalOwnerId')
    expect(state.resultMessage).toBe('virtualKeys.resultMessageCreate')
  } finally {
    unmount()
  }
})

it('drops a chosen owner when the key is switched to custom', async () => {
  const { state, unmount } = mount()
  try {
    await openCreate(state)
    Object.assign(state.formValue, { name: 'Custom', modelIds: ['m1'], keyType: 'custom', customKey: 'custom_key_123', personalOwnerId: 'u1' })
    await state.handleSubmit()

    expect(api.create).toHaveBeenCalledOnce()
    expect(api.create.mock.calls[0][0]).toMatchObject({ keyType: 'custom', customKey: 'custom_key_123' })
    expect(api.create.mock.calls[0][0]).not.toHaveProperty('personalOwnerId')
    expect(state.resultMessage).toBe('virtualKeys.resultMessageCreate')
  } finally {
    unmount()
  }
})

it('never sends an owner when updating an existing key', async () => {
  const { state, unmount } = mount()
  try {
    state.handleEdit(storedKey)
    await nextTick()
    expect(state.showOwnerField).toBe(false)
    // Even a stray value on the edit form must not reach the wire: ownership is create-only.
    state.formValue.personalOwnerId = 'u1'
    state.formValue.name = 'Renamed'
    await state.handleSubmit()

    expect(api.update).toHaveBeenCalledOnce()
    expect(api.update.mock.calls[0][0]).toBe('key-1')
    expect(api.update.mock.calls[0][1]).toMatchObject({ name: 'Renamed' })
    expect(api.update.mock.calls[0][1]).not.toHaveProperty('personalOwnerId')
    expect(api.create).not.toHaveBeenCalled()
  } finally {
    unmount()
  }
})

it('clears a chosen owner on close and discards a user list that lands late', async () => {
  let finish!: (list: User[]) => void
  userAccess.getAllUsers.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const { state, unmount } = mount()
  try {
    state.openCreate()
    await nextTick()
    expect(state.ownersLoading).toBe(true)
    state.formValue.personalOwnerId = 'u1'
    state.formValue.name = 'Abandoned'

    state.showModal = false
    await nextTick()
    expect(state.formValue.personalOwnerId).toBeNull()
    expect(state.formValue.name).toBe('')

    finish(users)
    await nextTick()
    expect(state.ownerOptions).toEqual([])
    expect(state.ownersLoading).toBe(false)

    await openCreate(state)
    expect(state.formValue.personalOwnerId).toBeNull()
    expect(state.showOwnerField).toBe(true)
    expect(state.ownerOptions).toContainEqual(alice)
    expect(userAccess.getAllUsers).toHaveBeenCalledTimes(2)
  } finally {
    unmount()
  }
})

it('reports a failed user list and recovers on retry without blocking a shared key', async () => {
  userAccess.getAllUsers.mockRejectedValueOnce(new Error('offline'))
  const { state, unmount } = mount()
  try {
    await openCreate(state)
    expect(state.ownersError).toBe(true)
    expect(state.ownerOptions).toEqual([])

    await state.loadOwners()
    expect(state.ownersError).toBe(false)
    expect(state.ownerOptions).toContainEqual(alice)

    Object.assign(state.formValue, { name: 'Shared', modelIds: ['m1'] })
    await state.handleSubmit()
    expect(api.create).toHaveBeenCalledOnce()
    expect(api.create.mock.calls[0][0]).not.toHaveProperty('personalOwnerId')
  } finally {
    unmount()
  }
})

it('names an owner it can resolve and falls back when the user is gone from the list', async () => {
  const { state, unmount } = mount()
  try {
    await openCreate(state)
    state.formValue.personalOwnerId = 'deleted-user'
    Object.assign(state.formValue, { name: 'Orphan owner', modelIds: ['m1'] })
    await state.handleSubmit()

    expect(api.create.mock.calls[0][0]).toMatchObject({ personalOwnerId: 'deleted-user' })
    expect(state.resultMessage).toBe('virtualKeys.resultMessageCreate')
  } finally {
    unmount()
  }
})
