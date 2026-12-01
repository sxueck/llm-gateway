<template>
  <pre class="code-block" :class="{ 'code-block--wrap': wrap }"><code v-html="highlighted" /></pre>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import hljs from 'highlight.js/lib/core'
import json from 'highlight.js/lib/languages/json'

// 只注册用到的语法，避免整包 highlight.js 进 bundle
hljs.registerLanguage('json', json)

const props = withDefaults(
  defineProps<{
    code: string
    language?: 'json' | 'text'
    /** 长行折行（请求体/响应体），否则横向滚动 */
    wrap?: boolean
  }>(),
  { language: 'json', wrap: true }
)

const escapeHtml = (value: string) =>
  value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] as string)

const highlighted = computed(() => {
  const source = props.code ?? ''
  if (props.language === 'json') {
    try {
      return hljs.highlight(source, { language: 'json' }).value
    } catch {
      // 非法 JSON 退回纯文本
    }
  }
  return escapeHtml(source)
})
</script>

<style scoped>
.code-block {
  margin: 0;
  padding: 12px 14px;
  max-height: 420px;
  overflow: auto;
  border-radius: 6px;
  background: var(--color-fog);
  color: var(--color-neutral-800);
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre;
}

.code-block--wrap {
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.code-block :deep(.hljs-attr),
.code-block :deep(.hljs-attribute) {
  color: var(--color-brand-700);
}

.code-block :deep(.hljs-string) {
  color: var(--color-success);
}

.code-block :deep(.hljs-number),
.code-block :deep(.hljs-literal) {
  color: var(--color-warning);
}

.code-block :deep(.hljs-keyword) {
  color: var(--color-info);
}
</style>
