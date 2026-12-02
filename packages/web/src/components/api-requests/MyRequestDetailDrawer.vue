<template>
  <RequestDetailDrawer
    v-model:visible="visible"
    :request="request"
    :context="context"
    :busy="busy || enriching"
    personal
  >
    <template #personal-session>
      <Message v-if="enrichmentFailed" severity="warn" :closable="false">
        {{ t('myRequests.contextLoadFailed') }}
        <Button variant="text" severity="secondary" size="small" :disabled="busy || enriching" @click="loadEnrichment">
          {{ t('virtualKeys.quotas.retry') }}
        </Button>
      </Message>
      <RequestSessionNavigation
        v-if="session || enriching"
        :session="session"
        :busy="busy || enriching"
        @navigate="gotoSessionRequest"
      />
    </template>
  </RequestDetailDrawer>
</template>

<script setup lang="ts">
/**
 * 个人请求详情的数据壳。元数据（指标、失败归类）仍由视图经 /me/api-requests/:id 取得并传入；
 * 这里只在抽屉真正打开某一行时补拉该行的私有上下文与会话回溯，然后把两者交给共享抽屉。
 *
 *   - 视图 setup 不发任何额外请求：抽屉关着就不拉，旧测试挂载视图时零开销。
 *   - 两路补充互不影响：任一失败可重试，不打断已展示的基础详情。
 *   - 关闭或换行后迟到的响应按 token 丢弃，不会把上一条的 IP / 会话 / 请求体贴到新行上。
 *   - 管理端接口一律不碰；这里只认 /me/*。
 */
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Message from 'primevue/message'
import type { ApiRequestSession } from '@/api/api-request'
import { meApi, type MyApiRequestContext, type MyApiRequestDetail } from '@/api/me'
import RequestDetailDrawer from './RequestDetailDrawer.vue'
import RequestSessionNavigation from './RequestSessionNavigation.vue'

const props = defineProps<{ request: MyApiRequestDetail | null; busy?: boolean }>()
const emit = defineEmits<{ navigate: [id: string] }>()
const visible = defineModel<boolean>('visible', { required: true })
const { t } = useI18n()

const context = ref<MyApiRequestContext | null>(null)
const session = ref<ApiRequestSession | null>(null)
const enriching = ref(false)
const enrichmentFailed = ref(false)
let enrichToken = 0

async function loadEnrichment() {
  const token = ++enrichToken
  const id = props.request?.id
  context.value = null
  session.value = null
  enriching.value = false
  enrichmentFailed.value = false
  if (!visible.value || !id) return

  const isCurrent = () => token === enrichToken
  const onFailure = () => { if (isCurrent()) enrichmentFailed.value = true }
  enriching.value = true
  await Promise.all([
    meApi.getApiRequestContext(id).then(value => { if (isCurrent()) context.value = value }, onFailure),
    meApi.getApiRequestSession(id).then(value => { if (isCurrent()) session.value = value }, onFailure),
  ])
  if (isCurrent()) enriching.value = false
}

watch([visible, () => props.request?.id], loadEnrichment, { immediate: true })

/** 导航只报目标请求 id；加载哪一条（以及它的元数据）由视图决定。 */
function gotoSessionRequest(index: number) {
  const target = session.value?.requests[index]
  if (target) emit('navigate', target.id)
}

onBeforeUnmount(() => {
  enrichToken++
})
</script>
