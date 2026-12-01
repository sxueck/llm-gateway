/// <reference types="vite/client" />

interface RuntimeConfig {
  primeVueLicense?: string;
}

interface Window {
  __LLM_GATEWAY_RUNTIME_CONFIG__?: RuntimeConfig;
}

// highlight.js 只给根入口配了类型；按需引入的 core / 单语言模块在此补声明
declare module 'highlight.js/lib/core' {
  import hljs from 'highlight.js'
  export default hljs
}

declare module 'highlight.js/lib/languages/*' {
  const language: import('highlight.js').LanguageFn
  export default language
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, never>, Record<string, never>, any>;
  export default component;
}
