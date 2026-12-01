import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createPinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createI18n } from 'vue-i18n';
import PrimeVue from 'primevue/config';
import ConfirmationService from 'primevue/confirmationservice';
import ToastService from 'primevue/toastservice';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useModelStore } from '@/stores/model';
import { useProviderStore } from '@/stores/provider';
import enUS from '@/i18n/locales/en-US';
import ModelsView from './ModelsView.vue';

vi.mock('@/utils/request', () => ({ default: {} }));
vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }));

afterEach(() => vi.unstubAllGlobals());

async function renderModels(mode: 'name' | 'provider', count: number, protocols?: string[]) {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => key === 'modelsGroupMode' ? mode : null,
    removeItem: () => {},
  });
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/models', component: ModelsView }] });
  await router.push('/models');
  const pinia = createPinia();
  useProviderStore(pinia).providers = [
    { id: 'p1', name: 'Configured provider', baseUrl: 'https://configured.invalid/v1', enabled: true, createdAt: 0, updatedAt: 0 },
    { id: 'p2', name: 'Empty provider', baseUrl: 'https://empty.invalid/v1', enabled: true, createdAt: 0, updatedAt: 0 },
  ];
  useModelStore(pinia).models = Array.from({ length: count }, (_, index) => ({
    id: `row-${index}`,
    name: `Fixture ${count - index}`,
    modelIdentifier: `fixture-${index}`,
    providerId: 'p1',
    providerName: 'Configured provider',
    enabled: true,
    createdAt: 0,
    updatedAt: 0,
    supportedProtocols: protocols,
  }));
  const app = createSSRApp({ render: () => h(ModelsView) });
  app.use(pinia);
  app.use(router);
  app.use(createI18n({ legacy: false, locale: 'en-US', messages: { 'en-US': enUS } }));
  app.use(PrimeVue, { unstyled: true });
  app.use(ConfirmationService);
  app.use(ToastService);
  return renderToString(app);
}

describe('model list layout', () => {
  it('keeps create last and renders neither a table nor a footer while the empty catalog is loading', async () => {
    const html = await renderModels('provider', 0);
    const header = html.slice(0, html.indexOf('class="table-toolbar"'));
    expect(header).toMatch(/Search name, ID, or provider.*Manage providers.*Batch Add.*Add Model/s);
    expect(html).toContain('role="status"');
    expect(html).not.toContain('No models configured yet');
    expect(html).not.toContain('<table');
    expect(html).not.toContain('class="models-pagination"');
  });

  it('shows all models first, including counts for providers with no models, and places paging below the table', async () => {
    const html = await renderModels('provider', 21);
    const sidebar = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
    expect(sidebar).toMatch(/aria-pressed="true"[^>]*>.*?All models.*?>21</s);
    expect(sidebar).toMatch(/Empty provider.*?>0</s);
    expect(html).toMatch(/<\/table>.*?class="models-pagination".*?21 total/s);
    expect(html).toContain('>Fixture 21<');
    expect(html).not.toContain('>Fixture 1<');
  });

  it('shows protocol support as one three-color mark per row', async () => {
    const html = await renderModels('name', 1, ['openai', 'google']);
    expect(html).toContain('class="protocol-marks"');
    expect(html).toContain('title="OpenAI · Google"');
    expect(html).toContain('protocol-mark--openai is-on');
    expect(html).toContain('protocol-mark--anthropic');
    expect(html).not.toContain('protocol-mark--anthropic is-on');
    expect(html).toContain('protocol-mark--google is-on');
    expect(html).not.toContain('>OpenAI<');
  });

  it('renders a single naturally sorted table in the saved name view', async () => {
    const html = await renderModels('name', 21);
    expect(html).not.toContain('<aside');
    expect(html).not.toContain('class="group-overview"');
    expect(html.match(/<table\b/gi)).toHaveLength(1);
    expect(html).toMatch(/>Fixture 1<.*?>Fixture 2<.*?>Fixture 10</s);
    expect(html).not.toContain('>Fixture 21<');
  });
});
