import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'path';

export default defineConfig({
  base: '/',
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@assets': resolve(__dirname, 'assets'),
      '@shared': resolve(__dirname, '../src'),
    },
  },
  build: {
    modulePreload: true,
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const dependency = id.split('/node_modules/').at(-1) ?? '';
          if (/^(vue|@vue|vue-router|pinia|vue-i18n|@intlify)\//.test(dependency)) return 'framework';
          if (/^(echarts|zrender|vue-echarts)\//.test(dependency)) return 'charts';
          if (/^(axios|dayjs)\//.test(dependency)) return 'utils';
          // Group only the shared runtime and theme; let route-specific controls stay lazy.
          if (dependency.startsWith('@primeuix/themes/')) return 'primevue-theme';
          if (/^(@primevue\/|@primeuix\/(styled|utils)\/)/.test(dependency)) return 'primevue-core';
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      // regex on purpose: must not swallow the /api-requests SPA route
      '^/api/': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
