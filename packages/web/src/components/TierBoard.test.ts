import { createRenderer, createSSRApp, h, ref, ssrContextKey, type ComponentPublicInstance } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createI18n } from 'vue-i18n';
import { createPinia } from 'pinia';
import PrimeVue from 'primevue/config';
import ToastService from 'primevue/toastservice';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TierBoard from './TierBoard.vue';
import type { Band, BandPreviewEntry, BandPreviewResponse, ExpertTarget } from '@/api/expert-routing';
import zhCN from '../i18n/locales/zh-CN';
import enUS from '../i18n/locales/en-US';

const { previewBands, addToast } = vi.hoisted(() => ({ previewBands: vi.fn(), addToast: vi.fn() }));
vi.mock('primevue/usetoast', () => ({ useToast: () => ({ add: addToast }) }));
vi.mock('@/api/expert-routing', () => ({ expertRoutingApi: { previewBands } }));
// provider/model store 的 API 模块会经 @/utils/request 拉起 vue-router（需要 window）。
vi.mock('@/utils/request', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const experts: ExpertTarget[] = [
  { id: 'cheap', band: 'low', type: 'virtual', model_id: 'vm-cheap' },
  { id: 'cheap-2', band: 'low', type: 'real', provider_id: 'p1', model: 'm-cheap' },
  { id: 'strong', band: 'high', type: 'real', provider_id: 'p2', model: 'm-strong' },
];

function entry(id: string, blendedPrice: number | null): BandPreviewEntry {
  return { id, type: 'virtual', explicitBand: null, blendedPrice, inputCostPerToken: null, outputCostPerToken: null };
}

function preview(assignment: Record<string, Band>, prices: Partial<Record<Band, number[]>> = {}): BandPreviewResponse {
  return {
    bands: {
      low: (prices.low ?? []).map(price => entry('low', price)),
      medium: (prices.medium ?? []).map(price => entry('medium', price)),
      high: (prices.high ?? []).map(price => entry('high', price)),
    },
    assignment,
  };
}

// PrimeVue Button 在 SSR 里按 as="BUTTON" 输出大写标签；取包含某段文案的按钮开始标签。
function openTagOf(html: string, text: string): string {
  const start = html.lastIndexOf('<BUTTON', html.indexOf(text));
  return html.slice(start, html.indexOf('>', start) + 1);
}

async function renderBoard(list: ExpertTarget[], locale = 'zh-CN', resolveModelLabel?: (expert: ExpertTarget) => string) {
  const app = createSSRApp({
    render: () => h(TierBoard, {
      experts: list,
      routingId: 'cfg-1',
      resolveModelLabel,
      'onUpdate:experts': () => {},
    }),
  });
  app.use(createI18n({ legacy: false, locale, messages: { 'zh-CN': zhCN, 'en-US': enUS } }));
  app.use(createPinia());
  app.use(PrimeVue, { unstyled: true });
  app.use(ToastService);
  app.mixin({ async serverPrefetch() {} });
  return renderToString(app);
}

type State = {
  columns: Record<Band, ExpertTarget[]>;
  warnings: string[];
  canAdd: boolean;
  showAddModal: boolean;
  autoAssigning: boolean;
  addBand: Band;
  addType: 'virtual' | 'real';
  addModelId: string;
  addProviderId: string;
  addModel: string;
  openAddModal: () => void;
  handleAdd: () => void;
  handleAutoAssign: () => Promise<void>;
  moveExpert: (band: Band, index: number, direction: -1 | 1) => void;
  removeExpert: (id: string) => void;
};

// 不渲染 DOM，只拿 setup 状态验证重排/增删/自动分档的输出（Dialog 需要 document，这里不挂）。
function mountState(list: ExpertTarget[]) {
  const renderer = createRenderer<object, object>({
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText() {}, setElementText() {}, patchProp() {}, insert() {}, remove() {},
    parentNode: () => null, nextSibling: () => null,
  });
  const emitted: ExpertTarget[][] = [];
  const board = ref<ComponentPublicInstance>();
  const previousRender = TierBoard.render;
  TierBoard.render = () => null;
  const app = renderer.createApp({ render: () => h(TierBoard, {
    experts: list,
    routingId: 'cfg-1',
    ref: board,
    'onUpdate:experts': (value: ExpertTarget[]) => emitted.push(value),
  }) });
  app.provide(ssrContextKey, { modules: new Set() });
  app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } }));
  app.use(createPinia());
  app.use(PrimeVue, { unstyled: true });
  app.use(ToastService);
  app.mount({});
  const state = (board.value!.$ as unknown as { setupState: State }).setupState;
  return { state, emitted, unmount: () => { app.unmount(); TierBoard.render = previousRender } };
}

beforeEach(() => {
  previewBands.mockReset();
  addToast.mockClear();
  previewBands.mockResolvedValue(preview({}));
});

afterEach(() => vi.restoreAllMocks());

describe('TierBoard (PrimeVue)', () => {
  it('renders localized band columns with priority order, counts and model cards', async () => {
    const html = await renderBoard(experts);
    expect(html).toContain('低档');
    expect(html).toContain('中档');
    expect(html).toContain('高档');
    expect(html).toContain('简单/短请求命中的低成本梯队');
    expect(html).toContain('虚拟模型');
    expect(html).toContain('实际模型');
    expect(html).toContain('p1 / m-cheap');
    expect(html).toContain('vm-cheap');
    // 档内顺序即优先级：低档两张卡依次 1、2，高档重新从 1 开始
    expect(html).toContain('优先级 1');
    expect(html).toContain('优先级 2');
    expect(html).toContain('暂无候选模型'); // 中档为空
    expect(html).toContain('存在空档位');
    // PrimeVue 组件已接管（unstyled 模式下类名省略，但 data-pc-name 仍会输出），且没有 naive 残留
    expect(html).toContain('data-pc-name="tag"');
    expect(html).toContain('data-pc-name="button"');
    expect(html).toContain('data-pc-name="message"');
    expect(html).not.toContain('n-tag');
    expect(html).not.toContain('n-button');
    expect(html).not.toContain('n-modal');
  });

  it('uses the resolver for card titles and localizes the English board', async () => {
    const html = await renderBoard(experts, 'en-US', expert => expert.id.toUpperCase());
    expect(html).toContain('CHEAP');
    expect(html).toContain('Low');
    expect(html).toContain('Medium');
    expect(html).toContain('High');
    expect(html).toContain('Priority 1');
    expect(html).toContain('Empty tier(s)');
    expect(html).toContain('aria-label="Move up"');
    expect(html).toContain('title="Remove"');
  });

  it('shows the empty state and disables auto-assign without experts', async () => {
    const html = await renderBoard([]);
    expect(html).toContain('暂无候选模型');
    expect(html).not.toContain('tier-column-header');
    expect(html).not.toContain('存在空档位');
    expect(openTagOf(html, '按价格自动分档')).toContain(' disabled');
    expect(openTagOf(html, '从模型库添加')).not.toContain(' disabled');
  });

  it('enables auto-assign once there is a candidate', async () => {
    const html = await renderBoard(experts);
    expect(openTagOf(html, '按价格自动分档')).not.toContain(' disabled');
  });

  it('keeps reorder inside a band and ignores moves past the edges', () => {
    const { state, emitted, unmount } = mountState(experts);
    try {
      state.moveExpert('low', 0, -1);
      state.moveExpert('low', 1, 1);
      expect(emitted).toHaveLength(0);
      state.moveExpert('low', 0, 1);
      expect(emitted).toHaveLength(1);
      expect(emitted[0].map(expert => expert.id)).toEqual(['cheap-2', 'cheap', 'strong']);
      state.moveExpert('high', 0, -1);
      expect(emitted).toHaveLength(1);
    } finally {
      unmount();
    }
  });

  it('removes candidates and appends a new one to the chosen band', () => {
    const { state, emitted, unmount } = mountState(experts);
    try {
      state.removeExpert('cheap-2');
      expect(emitted[0].map(expert => expert.id)).toEqual(['cheap', 'strong']);

      state.openAddModal();
      expect(state.showAddModal).toBe(true);
      expect(state.addBand).toBe('low');
      expect(state.canAdd).toBe(false);
      state.addBand = 'high';
      state.addModelId = 'vm-new';
      expect(state.canAdd).toBe(true);
      state.handleAdd();
      expect(state.showAddModal).toBe(false);
      const added = emitted[1][3];
      expect(added).toMatchObject({ band: 'high', type: 'virtual', model_id: 'vm-new' });
      expect(added.id).toMatch(/^expert-/);
      expect(emitted[1]).toHaveLength(4);
    } finally {
      unmount();
    }
  });

  it('requires provider and model for real candidates', () => {
    const { state, emitted, unmount } = mountState(experts);
    try {
      state.openAddModal();
      state.addType = 'real';
      state.addProviderId = 'p1';
      expect(state.canAdd).toBe(false);
      state.addModel = 'm-real';
      state.handleAdd();
      expect(emitted[0][3]).toMatchObject({ band: 'low', type: 'real', provider_id: 'p1', model: 'm-real' });
    } finally {
      unmount();
    }
  });

  it('applies the auto-assigned bands from the preview and notifies', async () => {
    // 挂载时的 loadPreview 与自动分档共用同一个预览接口，这里统一返回新档位。
    previewBands.mockResolvedValue(preview({ cheap: 'medium', 'cheap-2': 'medium', strong: 'high' }));
    const { state, emitted, unmount } = mountState(experts);
    try {
      await state.handleAutoAssign();
      expect(previewBands).toHaveBeenLastCalledWith('cfg-1', [
        { id: 'cheap', type: 'virtual', model_id: 'vm-cheap' },
        { id: 'cheap-2', type: 'real', provider_id: 'p1', model: 'm-cheap' },
        { id: 'strong', type: 'real', provider_id: 'p2', model: 'm-strong' },
      ]);
      expect(emitted[0].map(expert => expert.band)).toEqual(['medium', 'medium', 'high']);
      expect(addToast).toHaveBeenCalledTimes(1);
      expect(addToast).toHaveBeenCalledWith({ severity: 'success', summary: '成功', detail: '已按价格完成分档', life: 3500 });
      expect(state.autoAssigning).toBe(false);
    } finally {
      unmount();
    }
  });

  it('reports a failed auto-assign through the toast instead of a message dialog', async () => {
    previewBands.mockRejectedValue(new Error('preview down'));
    const { state, emitted, unmount } = mountState(experts);
    try {
      await state.handleAutoAssign();
      expect(emitted).toHaveLength(0);
      expect(addToast).toHaveBeenCalledTimes(1);
      expect(addToast).toHaveBeenCalledWith({ severity: 'error', summary: '错误', detail: 'preview down', life: 6000 });
      expect(state.autoAssigning).toBe(false);
    } finally {
      unmount();
    }
  });
});
