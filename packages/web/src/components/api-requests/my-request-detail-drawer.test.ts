/**
 * 个人请求详情：
 *   - MyRequestDetailDrawer（数据壳）只在抽屉打开某一行时补拉 /me/:id/context 与 /me/:id/session，
 *     迟到的响应丢弃、任一失败不影响其余部分；
 *   - 共享抽屉在 personal 模式下只读显式 context，不读行上的顶层诊断字段；
 *   - 会话导航在个人视角没有「只看此会话」。
 */
import { renderToString } from '@vue/server-renderer'
import { createRenderer, createSSRApp, defineComponent, h, nextTick, ref, ssrContextKey, type Component, type ComponentPublicInstance, type Ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import PrimeVue from 'primevue/config'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiRequestSession } from '@/api/api-request'
import type { MyApiRequestContext, MyApiRequestDetail } from '@/api/me'
import MyRequestDetailDrawer from './MyRequestDetailDrawer.vue'

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  session: vi.fn()
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/utils/common', () => ({ formatJson: String, formatTimestamp: String }))
vi.mock('@/api/me', () => ({ meApi: { getApiRequestContext: mocks.context, getApiRequestSession: mocks.session } }))
vi.mock('primevue/drawer', () => ({
  default: defineComponent({
    props: { visible: Boolean },
    setup(props, { slots }) {
      return () => props.visible ? h('aside', slots.default?.()) : null
    }
  })
}))
const row = (id: string): MyApiRequestDetail => ({
  id, virtual_key_id: 'key-1', virtual_key_name: 'My key', model: 'model-a', created_at: 1700000000000,
  status: 'success', response_time: 12, prompt_tokens: 1, completion_tokens: 2, total_tokens: 3, failureCategory: null
})
const contextFor = (id: string): MyApiRequestContext => ({
  requestBody: '{"prompt":"ctx-body"}', responseBody: '{"ok":true}', ip: '203.0.113.9', sessionId: `session-${id}`
})
const sessionFor = (id: string, ids: string[] = [id]): ApiRequestSession => ({
  sessionId: `session-${id}`, strategy: 'explicit', anchorIndex: Math.max(0, ids.indexOf(id)), truncated: false,
  requests: ids.map(requestId => ({ id: requestId, created_at: 1, model: 'model-a', status: 'success' }))
})

// ---- 数据壳：无 DOM 渲染器 ----
const renderer = createRenderer<object, object>({
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null
})

function mountHost() {
  const visible = ref(false)
  const request = ref<MyApiRequestDetail | null>(null)
  const navigated: string[] = []
  const drawer = ref<ComponentPublicInstance | null>(null)
  const Wrapper = { ...MyRequestDetailDrawer, render: () => null } as Component
  const Host = defineComponent({
    setup() {
      return () => h(Wrapper, {
        ref: drawer,
        visible: visible.value,
        'onUpdate:visible': (value: boolean) => { visible.value = value },
        request: request.value,
        onNavigate: (id: string) => navigated.push(id)
      })
    }
  })
  const app = renderer.createApp(Host)
  // defineModel 在无 DOM 渲染器下仍会读取 ssrContext（与视图测试一致）
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount({})
  const state = () => (drawer.value?.$ as unknown as { setupState: {
    context: MyApiRequestContext | null
    session: ApiRequestSession | null
    enriching: boolean
    enrichmentFailed: boolean
    gotoSessionRequest: (i: number) => void
  } }).setupState
  return { visible, request, navigated, state, unmount: () => app.unmount() }
}

async function flush() {
  for (let turn = 0; turn < 4; turn++) {
    await Promise.resolve()
    await nextTick()
  }
}

async function open(host: { visible: Ref<boolean>; request: Ref<MyApiRequestDetail | null> }, id: string) {
  host.request.value = row(id)
  host.visible.value = true
  await flush()
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('personal request detail enrichment (MyRequestDetailDrawer)', () => {
  it('fetches nothing while closed, then loads context and session for the shown row and passes them down', async () => {
    mocks.context.mockResolvedValue(contextFor('r1'))
    mocks.session.mockResolvedValue(sessionFor('r1'))
    const host = mountHost()
    try {
      host.request.value = row('r1')
      await flush()
      expect(mocks.context).not.toHaveBeenCalled()
      expect(mocks.session).not.toHaveBeenCalled()

      await open(host, 'r1')
      expect(mocks.context).toHaveBeenCalledTimes(1)
      expect(mocks.context).toHaveBeenCalledWith('r1')
      expect(mocks.session).toHaveBeenCalledWith('r1')
      expect(host.state()).toMatchObject({ enriching: false, context: contextFor('r1'), session: sessionFor('r1') })
    } finally {
      host.unmount()
    }
  })

  it('ignores enrichment that lands after the drawer closed or the row changed', async () => {
    let resolveStaleContext!: (value: MyApiRequestContext) => void
    let resolveStaleSession!: (value: ApiRequestSession) => void
    mocks.context.mockImplementationOnce(() => new Promise(resolve => { resolveStaleContext = resolve }))
    mocks.session.mockImplementationOnce(() => new Promise(resolve => { resolveStaleSession = resolve }))
    mocks.context.mockResolvedValue(contextFor('r2'))
    mocks.session.mockResolvedValue(sessionFor('r2'))

    const host = mountHost()
    try {
      await open(host, 'r1')
      expect(host.state().enriching).toBe(true)

      // 关闭抽屉后 r1 的响应才到：不能回填
      host.visible.value = false
      await flush()
      resolveStaleContext(contextFor('r1'))
      resolveStaleSession(sessionFor('r1'))
      await flush()
      expect(host.state()).toMatchObject({ context: null, session: null, enriching: false })

      // 换到 r2：只展示 r2 的补充数据
      await open(host, 'r2')
      expect(host.state()).toMatchObject({ context: contextFor('r2'), session: sessionFor('r2') })
    } finally {
      host.unmount()
    }
  })

  it('keeps the base detail when enrichment fails and reports navigate with the target id', async () => {
    mocks.context.mockRejectedValue(new Error('context unavailable'))
    mocks.session.mockResolvedValue(sessionFor('r1', ['r0', 'r1', 'r2']))
    const host = mountHost()
    try {
      await open(host, 'r1')
      expect(host.state()).toMatchObject({
        context: null, enriching: false, enrichmentFailed: true, session: sessionFor('r1', ['r0', 'r1', 'r2'])
      })

      host.state().gotoSessionRequest(2)
      host.state().gotoSessionRequest(9)
      expect(host.navigated).toEqual(['r2'])
    } finally {
      host.unmount()
    }
  })
})

// ---- 共享抽屉 / 会话导航：真实组件 SSR 渲染 ----
async function renderReal(component: () => ReturnType<typeof h>) {
  const app = createSSRApp({ render: component })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/me/virtual-keys', component: { render: () => null } }]
  })
  app.use(router).use(PrimeVue, { unstyled: true })
  return renderToString(app)
}

describe('shared drawer with an explicit personal context', () => {
  it('shows only the context bodies / IP / session and never row-level diagnostics or the session filter', async () => {
    const { default: Drawer } = await vi.importActual<typeof import('./RequestDetailDrawer.vue')>('./RequestDetailDrawer.vue')
    const { default: SessionNavigation } = await vi.importActual<typeof import('./RequestSessionNavigation.vue')>('./RequestSessionNavigation.vue')
    const leakyRow = {
      ...row('r1'), ip: 'private-ip', session_id: 'private-session', user_agent: 'private-ua',
      provider_id: 'private-provider-id', provider_name: 'private-provider', error_message: 'private-error',
      request_body: '{"prompt":"private-prompt"}', response_body: '{"private":"response"}'
    } as MyApiRequestDetail

    const html = await renderReal(() => h(Drawer, {
      request: leakyRow, visible: true, personal: true, context: contextFor('r1')
    }, {
      'personal-session': () => h(SessionNavigation, { session: { ...sessionFor('r1'), strategy: 'heuristic' } })
    }))

    for (const shown of ['apiRequests.requestBody', 'ctx-body', 'apiRequests.responseBody', 'apiRequests.filterIp', '203.0.113.9',
      'apiRequests.filterSessionId', 'session-r1', 'apiRequests.sessionNav', 'apiRequests.sessionInferred', 'apiRequests.sessionPosition']) {
      expect(html).toContain(shown)
    }
    for (const hidden of ['private-', 'apiRequests.requestPreview', 'apiRequests.detailClient', 'apiRequests.colProvider', 'apiRequests.sessionOnly']) {
      expect(html).not.toContain(hidden)
    }
  })

  it('keeps the only-this-session action available for the admin navigation', async () => {
    const { default: SessionNavigation } = await vi.importActual<typeof import('./RequestSessionNavigation.vue')>('./RequestSessionNavigation.vue')
    const html = await renderReal(() => h(SessionNavigation, { session: { ...sessionFor('r1'), truncated: true }, showFilter: true }))
    for (const shown of ['apiRequests.sessionExplicit', 'apiRequests.sessionOnly', 'apiRequests.sessionTruncatedHint',
      'apiRequests.sessionFirst', 'apiRequests.sessionPrev', 'apiRequests.sessionNext', 'apiRequests.sessionLatest']) {
      expect(html).toContain(shown)
    }
  })
})
