import { createRenderer, defineComponent, h, nextTick, ref, ssrContextKey } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { api, push, notify, copy } = vi.hoisted(() => ({
  api: {
    getOverview: vi.fn(),
    getTrend: vi.fn(),
    getDimensionList: vi.fn(),
  },
  push: vi.fn(),
  notify: { error: vi.fn(), info: vi.fn(), warning: vi.fn(), success: vi.fn() },
  copy: vi.fn(),
}));

vi.mock("@/api/ops-metrics", () => ({ opsMetricsApi: api }));
vi.mock("@/utils/request", () => ({ default: { get: vi.fn() } }));
vi.mock("@/composables/useSystemConfig", () => ({
  useSystemConfig: () => ({ dashboardHideRequestSourceCard: ref(false) }),
}));
vi.mock("vue-router", () => ({ useRouter: () => ({ push }) }));
vi.mock("vue-i18n", () => ({
  useI18n: () => ({ t: (key: string) => key, locale: ref("zh-CN") }),
}));
vi.mock("@/utils/common", () => ({ copyToClipboard: copy }));
vi.mock("@/utils/format", () => ({
  formatTokenNumber: (value: number) => String(value),
}));
vi.mock("vue-echarts", () => ({
  default: defineComponent({ render: () => h("chart") }),
}));
vi.mock("@/composables/useNotify", () => ({ useNotify: () => notify }));

import OperationsMonitoringView from "./OperationsMonitoringView.vue";

type TestNode = {
  type: string;
  props: Record<string, any>;
  children: TestNode[];
  parent?: TestNode;
  text?: string;
};

function node(type: string, text?: string): TestNode {
  return { type, props: {}, children: [], text };
}

const renderer = createRenderer<TestNode, TestNode>({
  createElement: (type) => node(type),
  createText: (text) => node("text", text),
  createComment: (text) => node("comment", text),
  setText: (el, text) => { el.text = text; },
  setElementText: (el, text) => { el.children = []; el.text = text; },
  patchProp: (el, key, _previous, next) => { el.props[key] = next; },
  insert: (el, parent, anchor) => {
    if (el.parent) {
      el.parent.children.splice(el.parent.children.indexOf(el), 1);
    }
    el.parent = parent;
    const index = anchor ? parent.children.indexOf(anchor) : -1;
    parent.children.splice(index < 0 ? parent.children.length : index, 0, el);
  },
  remove: (el) => {
    if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1);
    el.parent = undefined;
  },
  parentNode: (el) => el.parent ?? null,
  nextSibling: (el) => {
    if (!el.parent) return null;
    return el.parent.children[el.parent.children.indexOf(el) + 1] ?? null;
  },
});

const metrics = {
  requestCount: 0, successCount: 0, failureCount: 0, successRate: null,
  totalTokens: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0,
  avgTffbMs: null, validTffbCount: 0, avgResponseTimeMs: null,
  validResponseTimeCount: 0, avgOutputSpeed: null,
};
const overview = (count: number) => ({
  window: {
    startTime: 1_700_000_000_000,
    endTime: 1_700_086_400_000,
    timezone: "Asia/Shanghai",
  },
  updatedAt: 1_700_086_400_000,
  metrics: { ...metrics, requestCount: count },
  dataCoverage: {
    detailStart: 1_600_000_000_000,
    hourlyFrom: null, hourlyTo: null, gaps: [], exact: true,
  },
});

async function flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await nextTick();
}

function mount() {
  const root = node("root");
  OperationsMonitoringView.render = () => null;
  const app = renderer.createApp(OperationsMonitoringView);
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount(root);
  const state = (app as any)._instance.setupState;
  return { state, unmount: () => app.unmount() };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getOverview.mockResolvedValue(overview(101));
  api.getTrend.mockResolvedValue({ granularity: "hour", points: [] });
  api.getDimensionList.mockResolvedValue({ items: [], pagination: { total: 0 } });
});

describe("operations monitoring interactions", () => {
  it.each([
    ["virtualKey", "virtualKeyId", "key-rare"],
    ["model", "model", "model-rare"],
    ["provider", "providerId", "provider-rare"],
  ])("drills into the clicked %s row and its failed requests", async (dimension, filter, id) => {
    const view = mount();
    await flush();
    const buttons = view.state.renderRowActions({ id, name: id }, dimension).children;
    buttons[buttons.length - 1].props.onClick({ stopPropagation() {} });
    expect(push).toHaveBeenCalledWith(expect.objectContaining({
      query: expect.objectContaining({ [filter]: id, status: "error" }),
    }));
    view.unmount();
  });

  it("loads the new filter while the previous request is pending and ignores its late response", async () => {
    let finishFirst!: (value: ReturnType<typeof overview>) => void;
    api.getOverview
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockResolvedValueOnce(overview(202));
    const view = mount();
    await flush();
    view.state.period = "7d";
    await flush();
    expect(api.getOverview).toHaveBeenCalledTimes(2);
    finishFirst(overview(101));
    await flush();
    expect(view.state.overview.metrics.requestCount).toBe(202);
    view.unmount();
  });

  it("reloads rankings on sort change", async () => {
    const view = mount();
    await flush();
    view.state.handleRankingSortChange("failureCount");
    await flush();
    expect(api.getDimensionList).toHaveBeenCalledWith("model", expect.objectContaining({
      sortBy: "failureCount",
    }));
    expect(api.getDimensionList).toHaveBeenCalledWith("provider", expect.objectContaining({
      sortBy: "failureCount",
    }));
    view.unmount();
  });

  it("preserves the pinned window and filter when changing table pages and sort", async () => {
    const view = mount();
    try {
      await flush();
      view.state.activeTab = "model";
      view.state.filterProviderId = "provider-1";
      await flush();
      const windowQuery = api.getOverview.mock.lastCall?.[0];
      expect(windowQuery).toEqual(expect.objectContaining({
        period: "24h", providerId: "provider-1", endTime: expect.any(Number),
      }));

      view.state.handleDimensionPage("model", { page: 2, rows: 20 });
      await flush();
      expect(api.getDimensionList).toHaveBeenLastCalledWith("model", expect.objectContaining({
        ...windowQuery, page: 3, pageSize: 20,
      }));

      view.state.handleDimensionPage("model", { page: 2, rows: 10 });
      await flush();
      expect(api.getDimensionList).toHaveBeenLastCalledWith("model", expect.objectContaining({
        ...windowQuery, page: 1, pageSize: 10,
      }));

      view.state.handleDimensionSorter("model", { sortField: "failureCount", sortOrder: -1 });
      await flush();
      expect(api.getDimensionList).toHaveBeenLastCalledWith("model", expect.objectContaining({
        ...windowQuery, page: 1, pageSize: 10, sortBy: "failureCount", sortOrder: "desc",
      }));
    } finally {
      view.unmount();
    }
  });

  it("offers a free-form model filter without applying it until selected", async () => {
    const view = mount();
    try {
      await flush();
      view.state.filterDrafts.model = "custom-model";
      await flush();
      expect(api.getOverview).toHaveBeenCalledTimes(1);
      const modelControl = view.state.filterControls.find(({ dim }: { dim: string }) => dim === "model");
      expect(modelControl.suggestions).toContainEqual({ label: "custom-model", value: "custom-model" });

      view.state.selectFilter("model", modelControl.suggestions[0]);
      await flush();
      expect(api.getOverview).toHaveBeenLastCalledWith(expect.objectContaining({ model: "custom-model" }));
    } finally {
      view.unmount();
    }
  });

  it("notifies success or failure only after the clipboard promise settles", async () => {
    copy.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("clipboard unavailable"));
    const view = mount();
    try {
      await flush();
      const copyButton = view.state.renderInternalIdCell({ id: "key-internal" }).children[1];
      await copyButton.props.onClick({ stopPropagation() {} });
      expect(copy).toHaveBeenCalledWith("key-internal");
      expect(notify.success).toHaveBeenCalledWith("operationsMonitoring.table.copied");

      await copyButton.props.onClick({ stopPropagation() {} });
      expect(notify.error).toHaveBeenCalledWith("messages.copyFailed");
      expect(notify.success).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
    }
  });

  it("searches for a key beyond the first 100 options and makes it selectable", async () => {
    api.getDimensionList.mockImplementation((dimension, query) => Promise.resolve({
      items: dimension === "virtualKey" && query.search === "rare-key"
        ? [{ id: "rare-id", name: "rare-key", maskedKey: "***1234" }]
        : [],
      pagination: { total: 0 },
    }));
    const view = mount();
    await flush();
    view.state.handleFilterSearch("virtualKey", "rare-key");
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(api.getDimensionList).toHaveBeenCalledWith("virtualKey", expect.objectContaining({
      search: "rare-key", pageSize: 100,
    }));
    expect(view.state.keyOptions).toContainEqual({
      label: "rare-key (***1234)", value: "rare-id",
    });
    view.unmount();
  });
});
