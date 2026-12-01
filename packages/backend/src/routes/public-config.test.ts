import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.JWT_SECRET ??= 'test-jwt-secret-must-be-at-least-32-characters';
  process.env.MYSQL_PASSWORD ??= 'test-mysql-password';
});

vi.mock('../db/index.js', () => ({
  systemConfigDb: {
    get: vi.fn(),
  },
}));

import { appConfig } from '../config/index.js';
import { publicConfigRoutes } from './public-config.js';

describe('publicConfigRoutes /runtime-config.js', () => {
  const originalLicense = appConfig.primeVueLicense;

  afterEach(() => {
    appConfig.primeVueLicense = originalLicense;
  });

  async function fetchRuntimeConfig(license: string | undefined) {
    appConfig.primeVueLicense = license;
    const app = Fastify();
    await app.register(publicConfigRoutes, { prefix: '/api/public' });
    try {
      return await app.inject({
        method: 'GET',
        url: '/api/public/runtime-config.js',
      });
    } finally {
      await app.close();
    }
  }

  it('returns runtime PrimeVue license script when PRIMEVUE_LICENSE is configured', async () => {
    const response = await fetchRuntimeConfig('test-license-key');

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/javascript');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.body).toBe(
      'window.__LLM_GATEWAY_RUNTIME_CONFIG__={"primeVueLicense":"test-license-key"};'
    );
  });

  it('returns empty runtime config object when PRIMEVUE_LICENSE is missing or blank', async () => {
    for (const value of [undefined, '   ']) {
      const response = await fetchRuntimeConfig(value);

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe('window.__LLM_GATEWAY_RUNTIME_CONFIG__={};');
    }
  });

  it('escapes "<" characters when serializing runtime config', async () => {
    const response = await fetchRuntimeConfig('</script><script>alert(1)');

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe(
      'window.__LLM_GATEWAY_RUNTIME_CONFIG__={"primeVueLicense":"\\u003c/script>\\u003cscript>alert(1)"};'
    );
  });
});
