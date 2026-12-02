<template>
  <Drawer
    v-model:visible="visible"
    position="right"
    :header="t('apiRequests.requestDetail')"
    style="width: clamp(320px, 65vw, 800px); max-width: 100vw"
    class="request-drawer"
  >
    <div v-if="request" class="detail" :aria-busy="busy">
      <Message
        :severity="request.status === 'success' ? 'success' : 'error'"
        :closable="false"
      >
        {{ request.status === 'success' ? t('common.success') : t('common.failed') }}
        <span v-if="request.error_message" class="detail__error-inline">· {{ truncatedError }}</span>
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
          <DescriptionItem v-if="admin" :label="t('apiRequests.tffb')">
            <span class="num">{{ request.tffb_ms != null ? `${formatMs(request.tffb_ms)} ms` : '-' }}</span>
          </DescriptionItem>
          <DescriptionItem :label="t('apiRequests.inputTokens')">
            <span class="num">{{ formatTokens(getRequestTokens(request, 'input')) }}</span>
          </DescriptionItem>
          <DescriptionItem :label="t('apiRequests.outputTokens')">
            <span class="num">{{ formatTokens(getRequestTokens(request, 'output')) }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="cachedTokens > 0" :label="t('apiRequests.cachedTokens')">
            <span class="num">{{ cacheRate != null ? `${formatTokens(cachedTokens)} (${formatCacheRate(cacheRate)})` : formatTokens(cachedTokens) }}</span>
          </DescriptionItem>
          <DescriptionItem
            v-if="admin && requestParams?.stream_resumed"
            :label="t('apiRequests.streamResume')"
          >
            <Tag severity="warn" :value="t('apiRequests.streamResumedChars', { chars: requestParams?.stream_resume_chars ?? 0 })" />
          </DescriptionItem>
          <DescriptionItem
            v-if="admin && request.compression_original_tokens"
            :label="t('apiRequests.compressionOriginalTokens')"
          >
            <span class="num">{{ formatTokens(request.compression_original_tokens) }}</span>
          </DescriptionItem>
          <DescriptionItem
            v-if="admin && request.compression_saved_tokens"
            :label="t('apiRequests.compressionSavedTokens')"
          >
            <span class="num">{{ formatTokens(request.compression_saved_tokens) }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="request.virtual_key_id" :label="t('apiRequests.colVirtualKey')" wide>
            <span class="cell-text">{{ request.virtual_key_name || t('apiRequests.unnamedKey') }}</span>
            <span class="code detail__sub">{{ request.virtual_key_id }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="admin && request.provider_id" :label="t('apiRequests.colProvider')" wide>
            <span class="cell-text">{{ request.provider_name || t('apiRequests.unknownProvider') }}</span>
            <span class="code detail__sub">{{ request.provider_id }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="admin && request.ip" :label="t('apiRequests.filterIp')">
            <span class="code">{{ request.ip }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="admin && request.session_id" :label="t('apiRequests.filterSessionId')" wide>
            <span class="code">{{ request.session_id }}</span>
          </DescriptionItem>
          <DescriptionItem v-if="admin && request.user_agent" :label="t('apiRequests.detailClient')" wide>
            <span class="detail__ua">{{ request.user_agent }}</span>
          </DescriptionItem>
          <DescriptionItem :label="t('apiRequests.requestPreview')" wide>
            <span class="cell-text detail__preview">{{ getRequestPreview(request) }}</span>
          </DescriptionItem>
        </DescriptionList>
      </Panel>

      <slot v-if="admin" name="session" />

      <Panel v-if="request.request_body" :title="t('apiRequests.requestBody')">
        <CodeBlock :code="formatJson(request.request_body)" language="json" />
      </Panel>

      <Panel v-if="request.response_body" :title="t('apiRequests.responseBody')">
        <CodeBlock :code="formatJson(request.response_body)" language="json" />
      </Panel>

      <Message v-if="request.error_message" severity="error" :closable="false" class="detail__error">
        <pre class="detail__error-text">{{ request.error_message }}</pre>
      </Message>
    </div>
  </Drawer>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Drawer from 'primevue/drawer'
import Message from 'primevue/message'
import Tag from 'primevue/tag'
import type { ApiRequest } from '@/api/api-request'
import CodeBlock from '@/components/ui/CodeBlock.vue'
import DescriptionItem from '@/components/ui/DescriptionItem.vue'
import DescriptionList from '@/components/ui/DescriptionList.vue'
import Panel from '@/components/ui/Panel.vue'
import { formatJson, formatTimestamp } from '@/utils/common'
import { formatCacheRate, formatMs, formatTokens, getRequestCacheRate, getRequestCachedTokens, getRequestParams, getRequestPreview, getRequestTokens } from '@/utils/api-request-display'

const visible = defineModel<boolean>('visible', { required: true })
const props = defineProps<{ request: ApiRequest | null; admin?: boolean; busy?: boolean }>()
const { t } = useI18n()
const requestParams = computed(() => (props.admin && props.request ? getRequestParams(props.request) : null))
const cachedTokens = computed(() => (props.request ? getRequestCachedTokens(props.request) : 0))
const cacheRate = computed(() => (props.request ? getRequestCacheRate(props.request) : null))
const truncatedError = computed(() => {
  const error = props.request?.error_message ?? ''
  return error.length > 80 ? error.slice(0, 80) + '…' : error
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
