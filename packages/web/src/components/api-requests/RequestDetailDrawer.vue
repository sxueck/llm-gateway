<template>
  <Drawer
    v-model:visible="visible"
    position="right"
    :header="t('apiRequests.requestDetail')"
    :style="{ width: personal ? 'clamp(320px, 60vw, 560px)' : 'clamp(320px, 65vw, 800px)', maxWidth: '100vw' }"
    class="request-drawer"
    :aria-label="t('apiRequests.requestDetail')"
    :close-button-props="{ 'aria-label': t('common.close') }"
  >
    <div v-if="request" class="detail" :aria-busy="busy">
      <Message
        :severity="request.status === 'success' ? 'success' : 'error'"
        :closable="false"
      >
        {{ request.status === 'success' ? t('common.success') : t('common.failed') }}
        <span v-if="fullRequest?.error_message" class="detail__error-inline">· {{ truncatedError }}</span>
      </Message>

      <Panel :title="t('apiRequests.requestDetail')" class="detail__meta">
        <DescriptionList>
          <DescriptionItem :label="t('apiRequests.requestId')" wide>
            <span class="code">{{ request.id }}</span>
          </DescriptionItem>
          <DescriptionItem :label="t('apiRequests.requestTime')">
            <time class="num">{{ formatTimestamp(request.created_at) }}</time>
          </DescriptionItem>
          <DescriptionItem :label="t('apiRequests.model')">
            <span class="code">{{ request.model || '-' }}</span>
          </DescriptionItem>
          <DescriptionItem :label="t('apiRequests.responseTime')">
            <span class="num">{{ request.response_time ? `${formatMs(request.response_time)} ms` : '-' }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="showAdmin || personalMetrics" :label="t('apiRequests.tffb')">
            <span class="num">{{ tffbMs != null ? `${formatMs(tffbMs)} ms` : '-' }}</span>
          </DescriptionItem>
          <DescriptionItem :label="t('apiRequests.inputTokens')">
            <span class="num">{{ formatTokens(fullRequest ? getRequestTokens(fullRequest, 'input') : request.prompt_tokens) }}</span>
          </DescriptionItem>
          <DescriptionItem :label="t('apiRequests.outputTokens')">
            <span class="num">{{ formatTokens(fullRequest ? getRequestTokens(fullRequest, 'output') : request.completion_tokens) }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="personal" :label="t('myRequests.totalTokens')">
            <span class="num">{{ formatTokens(request.total_tokens) }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="failureLabel" :label="t('myRequests.failureCategory')">
            <Tag severity="danger" :value="failureLabel" />
          </DescriptionItem>
          <DescriptionItem v-if="personalMetrics && cacheRate != null && cachedTokens === 0" :label="t('apiRequests.colCacheRate')">
            <span class="num">{{ formatCacheRate(cacheRate) }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="cachedTokens > 0" :label="t('apiRequests.cachedTokens')">
            <span class="num">{{ cacheRate != null ? `${formatTokens(cachedTokens)} (${formatCacheRate(cacheRate)})` : formatTokens(cachedTokens) }}</span>
          </DescriptionItem>
          <DescriptionItem
            v-if="requestParams?.stream_resumed"
            :label="t('apiRequests.streamResume')"
          >
            <Tag severity="warn" :value="t('apiRequests.streamResumedChars', { chars: requestParams?.stream_resume_chars ?? 0 })" />
          </DescriptionItem>
          <DescriptionItem
            v-if="showAdmin && fullRequest?.compression_original_tokens"
            :label="t('apiRequests.compressionOriginalTokens')"
          >
            <span class="num">{{ formatTokens(fullRequest.compression_original_tokens) }}</span>
          </DescriptionItem>
          <DescriptionItem
            v-if="compressionSavedTokens > 0"
            :label="t('apiRequests.compressionSavedTokens')"
          >
            <span class="num">{{ formatTokens(compressionSavedTokens) }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="request.virtual_key_id" :label="t('apiRequests.colVirtualKey')" wide>
            <span class="cell-text">{{ request.virtual_key_name || t('apiRequests.unnamedKey') }}</span>
            <span class="code detail__sub">{{ request.virtual_key_id }}</span>
            <RouterLink v-if="personal" class="detail__key-link" :to="keyRoute">
              {{ t('myRequests.viewKey') }}
            </RouterLink>
          </DescriptionItem>
          <DescriptionItem v-if="showAdmin && fullRequest?.provider_id" :label="t('apiRequests.colProvider')" wide>
            <span class="cell-text">{{ fullRequest.provider_name || t('apiRequests.unknownProvider') }}</span>
            <span class="code detail__sub">{{ fullRequest.provider_id }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="clientIp" :label="t('apiRequests.filterIp')">
            <span class="code">{{ clientIp }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="sessionId" :label="t('apiRequests.filterSessionId')" wide>
            <span class="code">{{ sessionId }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="showAdmin && fullRequest?.user_agent" :label="t('apiRequests.detailClient')" wide>
            <span class="detail__ua">{{ fullRequest.user_agent }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="fullRequest" :label="t('apiRequests.requestPreview')" wide>
            <span class="cell-text detail__preview">{{ getRequestPreview(fullRequest) }}</span>
          </DescriptionItem>
        </DescriptionList>
      </Panel>

      <slot v-if="showAdmin" name="session" />
      <slot v-if="personal" name="personal-session" />

      <Panel v-if="requestBody" :title="t('apiRequests.requestBody')">
        <CodeBlock :code="formatJson(requestBody)" language="json" />
      </Panel>

      <Panel v-if="responseBody" :title="t('apiRequests.responseBody')">
        <CodeBlock :code="formatJson(responseBody)" language="json" />
      </Panel>

      <Message v-if="fullRequest?.error_message" severity="error" :closable="false" class="detail__error">
        <pre class="detail__error-text">{{ fullRequest.error_message }}</pre>
      </Message>
    </div>
  </Drawer>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import Drawer from 'primevue/drawer'
import Message from 'primevue/message'
import Tag from 'primevue/tag'
import type { ApiRequest } from '@/api/api-request'
import type { FailureCategory, MyApiRequestContext, MyApiRequestDetail } from '@/api/me'
import CodeBlock from '@/components/ui/CodeBlock.vue'
import DescriptionItem from '@/components/ui/DescriptionItem.vue'
import DescriptionList from '@/components/ui/DescriptionList.vue'
import Panel from '@/components/ui/Panel.vue'
import { formatJson, formatTimestamp } from '@/utils/common'
import { formatCacheRate, formatMs, formatTokens, getCacheRateFromTokens, getRequestCacheRate, getRequestCachedTokens, getRequestParams, getRequestPreview, getRequestTokens } from '@/utils/api-request-display'

const visible = defineModel<boolean>('visible', { required: true })
/**
 * request：管理端传完整 ApiRequest 行，个人视角传 /me/api-requests/:id 的元数据。
 * context：个人视角的私有上下文（请求/响应体、来源 IP、会话 id），只经 /me/:id/context 下发。
 * 个人模式下绝不读取行上的顶层诊断字段，即使传入的行里带有它们。
 */
const props = defineProps<{
  request: ApiRequest | MyApiRequestDetail | null
  context?: MyApiRequestContext | null
  admin?: boolean
  personal?: boolean
  busy?: boolean
}>()
const { t } = useI18n()
const showAdmin = computed(() => props.admin && !props.personal)
// Personal mode never reads diagnostic fields, even if an input row contains them.
const fullRequest = computed(() => {
  const row = props.request
  return !props.personal && row && 'request_body' in row ? row : null
})
// Private fields come only from the admin full row or the explicit personal context prop.
const personalContext = computed(() => (props.personal ? props.context ?? null : null))
const clientIp = computed(() => (showAdmin.value ? fullRequest.value?.ip ?? null : personalContext.value?.ip ?? null))
const sessionId = computed(() => (showAdmin.value ? fullRequest.value?.session_id ?? null : personalContext.value?.sessionId ?? null))
const requestBody = computed(() => (props.personal ? personalContext.value?.requestBody ?? null : fullRequest.value?.request_body ?? null))
const responseBody = computed(() => (props.personal ? personalContext.value?.responseBody ?? null : fullRequest.value?.response_body ?? null))
const requestParams = computed(() => showAdmin.value && fullRequest.value ? getRequestParams(fullRequest.value) : null)
const personalMetrics = computed(() => {
  const row = props.request
  return props.personal && row && 'metrics' in row ? row.metrics : undefined
})
const tffbMs = computed(() => personalMetrics.value?.tffbMs ?? fullRequest.value?.tffb_ms)
const compressionSavedTokens = computed(() => personalMetrics.value?.compressionSavedTokens ?? (showAdmin.value ? fullRequest.value?.compression_saved_tokens ?? 0 : 0))
const cachedTokens = computed(() => fullRequest.value ? getRequestCachedTokens(fullRequest.value) : personalMetrics.value?.cachedTokens ?? 0)
const cacheRate = computed(() => {
  if (fullRequest.value) return getRequestCacheRate(fullRequest.value)
  const metrics = personalMetrics.value
  return metrics ? getCacheRateFromTokens(props.request?.prompt_tokens ?? 0, cachedTokens.value, metrics.cacheHit) : null
})
const truncatedError = computed(() => {
  const error = fullRequest.value?.error_message ?? ''
  return error.length > 80 ? error.slice(0, 80) + '…' : error
})

const failureCategoryKeys: Record<FailureCategory, string> = {
  rate_limit: 'myRequests.failureCategories.rate_limit',
  timeout: 'myRequests.failureCategories.timeout',
  upstream: 'myRequests.failureCategories.upstream',
  request_failed: 'myRequests.failureCategories.request_failed',
}
const failureLabel = computed(() => {
  const row = props.request
  if (!props.personal || !row || !('failureCategory' in row) || !row.failureCategory) return ''
  const key = failureCategoryKeys[row.failureCategory]
  return typeof key === 'string' ? t(key) : t('common.failed')
})
const keyRoute = computed(() => {
  const name = props.request?.virtual_key_name
  return { path: '/me/virtual-keys', query: name ? { q: name } : {} }
})
</script>

<style scoped>
.num,
.code {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
  letter-spacing: -0.01em;
}

.cell-text {
  color: var(--color-neutral-800);
  font-size: 12.5px;
  font-weight: 500;
}

.detail {
  display: grid;
  gap: 14px;
}

.detail > :deep(.panel) {
  margin-bottom: 0;
}

.detail__meta {
  padding-top: 4px;
}

.detail__sub {
  display: block;
  margin-top: 2px;
  color: var(--color-neutral-600);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}

.detail__key-link {
  display: inline-block;
  margin-top: 6px;
  color: var(--color-link);
  font-size: 12.5px;
  font-weight: 500;
  text-decoration: none;
}

.detail__key-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.detail__ua {
  font-size: 12px;
  overflow-wrap: anywhere;
}

.detail__preview {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.detail__error-inline {
  font-family: var(--font-mono);
  font-size: 12px;
}

.detail__error-text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
}
</style>
