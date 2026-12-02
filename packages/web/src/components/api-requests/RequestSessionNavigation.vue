<template>
  <Panel :title="t('apiRequests.sessionNav')" class="session-trace">
    <template #title>
      <span>{{ t('apiRequests.sessionNav') }}</span>
      <Tag
        v-if="session"
        :value="t(session.strategy === 'explicit' ? 'apiRequests.sessionExplicit' : 'apiRequests.sessionInferred')"
        :severity="session.strategy === 'explicit' ? 'success' : 'warn'"
      />
    </template>
    <div class="session">
      <div class="session__nav">
        <Button size="small" severity="secondary" variant="outlined" :disabled="busy || !hasRequests || sessionIndex === 0" @click="emit('navigate', 0)">
          <ChevronsLeft :size="14" aria-hidden="true" />
          <span>{{ t('apiRequests.sessionFirst') }}</span>
        </Button>
        <Button size="small" severity="secondary" variant="outlined" :disabled="busy || !hasRequests || sessionIndex <= 0" @click="emit('navigate', sessionIndex - 1)">
          <ChevronLeft :size="14" aria-hidden="true" />
          <span>{{ t('apiRequests.sessionPrev') }}</span>
        </Button>
        <Button size="small" severity="secondary" variant="outlined" :disabled="busy || !hasLaterSessionRequest" @click="emit('navigate', sessionIndex + 1)">
          <span>{{ t('apiRequests.sessionNext') }}</span>
          <ChevronRight :size="14" aria-hidden="true" />
        </Button>
        <Button size="small" severity="secondary" variant="outlined" :disabled="busy || !hasLaterSessionRequest" @click="emit('navigate', lastSessionIndex)">
          <span>{{ t('apiRequests.sessionLatest') }}</span>
          <ChevronsRight :size="14" aria-hidden="true" />
        </Button>
        <span class="session__position num">
          {{ session && sessionIndex >= 0 ? t('apiRequests.sessionPosition', { index: sessionIndex + 1, total: session.requests.length }) : '' }}
        </span>
      </div>
      <div v-if="showFilter" class="session__row">
        <span v-if="session?.sessionId" class="code">{{ session.sessionId }}</span>
        <Button size="small" variant="text" severity="secondary" :disabled="busy || !session" @click="emit('filter')">
          <FilterX :size="14" aria-hidden="true" />
          <span>{{ t('apiRequests.sessionOnly') }}</span>
        </Button>
      </div>
      <p v-if="session?.truncated" class="session__hint">
        {{ t('apiRequests.sessionTruncatedHint', { count: session.requests.length }) }}
      </p>
      <p v-else-if="showFilter && session && session.strategy === 'heuristic'" class="session__hint">
        {{ t('apiRequests.sessionHeuristicHint') }}
      </p>
    </div>
  </Panel>
</template>

<script setup lang="ts">
/**
 * 会话回溯导航，管理端与个人视角共用。按钮只发出目标下标，由调用方决定怎样加载
 * 那一条（两边走的是不同接口）。「只看此会话」依赖列表的 session / ip 筛选，
 * 个人接口没有这些维度，所以只在 showFilter 时渲染，默认省略。
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Tag from 'primevue/tag'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, FilterX } from 'lucide-vue-next'
import type { ApiRequestSession } from '@/api/api-request'
import Panel from '@/components/ui/Panel.vue'

const props = defineProps<{
  session: ApiRequestSession | null
  /** 正在切换到另一条：禁用全部按钮，避免重复点击 */
  busy?: boolean
  /** 渲染「只看此会话」并发出 @filter；需要调用方接住 */
  showFilter?: boolean
}>()
const emit = defineEmits<{ navigate: [index: number]; filter: [] }>()
const { t } = useI18n()

/** anchorIndex = -1 表示会话被截断、锚点不在返回窗口内，只能跳到首条 */
const sessionIndex = computed(() => props.session?.anchorIndex ?? -1)
const lastSessionIndex = computed(() => Math.max(0, (props.session?.requests.length ?? 1) - 1))
const hasRequests = computed(() => !!props.session && props.session.requests.length > 0)
const hasLaterSessionRequest = computed(
  () => hasRequests.value && sessionIndex.value >= 0 && sessionIndex.value < lastSessionIndex.value
)
</script>

<style scoped>
.session {
  display: grid;
  gap: 10px;
}

.session__nav,
.session__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.session .num,
.session .code {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
}

.session__position {
  color: var(--color-neutral-600);
  font-size: 12px;
}

.session__row .code {
  overflow-wrap: anywhere;
}

.session__hint {
  margin: 0;
  color: var(--color-muted);
  font-size: 12px;
  line-height: 1.5;
}
</style>
