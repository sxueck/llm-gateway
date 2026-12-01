<template>
  <!--
    铃铛 + 角标走 PrimeVue OverlayBadge；面板走 Popover（点击铃铛 toggle、点外部 / Esc 关闭、
    内容变化时自动重新对齐）。Popover 内部自己管理显隐，这里只同步 aria-expanded。
  -->
  <OverlayBadge
    class="alert-bell"
    :class="{ 'alert-bell--empty': alerts.length === 0 }"
    :value="badgeValue"
    :severity="hasError ? 'danger' : 'warn'"
    size="small"
  >
    <Button
      class="alert-btn"
      variant="text"
      severity="secondary"
      rounded
      aria-haspopup="dialog"
      :aria-expanded="visible"
      :aria-label="t('alerts.title')"
      @click="toggle"
    >
      <Mail :size="16" :stroke-width="1.5" aria-hidden="true" />
    </Button>
  </OverlayBadge>

  <Popover
    ref="popover"
    :dt="popoverTokens"
    :aria-label="t('alerts.title')"
    @show="visible = true"
    @hide="visible = false"
  >
    <div class="alert-panel">
      <div class="alert-panel__head">
        <span class="alert-panel__title">{{ t('alerts.title') }}</span>
        <span class="alert-panel__actions">
          <Button
            size="small"
            variant="text"
            severity="secondary"
            :disabled="alerts.length === 0 || marking"
            @click="markAllRead"
          >
            <LoaderCircle v-if="marking" :size="12" class="spin" aria-hidden="true" />
            <span>{{ t('alerts.markAllRead') }}</span>
          </Button>
          <Button
            size="small"
            variant="text"
            severity="secondary"
            :disabled="loading"
            @click="load"
          >
            <LoaderCircle v-if="loading" :size="12" class="spin" aria-hidden="true" />
            <RefreshCw v-else :size="12" aria-hidden="true" />
            <span>{{ t('alerts.refresh') }}</span>
          </Button>
        </span>
      </div>

      <div v-if="loadError" class="alert-panel__state">{{ t('alerts.loadFailed') }}</div>
      <div v-else-if="loading && alerts.length === 0" class="alert-panel__state">
        {{ t('alerts.loading') }}
      </div>
      <div v-else-if="alerts.length === 0" class="alert-panel__state">
        {{ t('alerts.empty') }}
      </div>

      <div v-else class="alert-panel__list">
        <div v-for="alert in alerts" :key="alert.code" class="alert-item" :data-level="alert.level">
          <span class="alert-item__dot" />
          <div class="alert-item__body">
            <div class="alert-item__text">{{ alertText(alert) }}</div>
            <div class="alert-item__meta">
              {{ t(`alerts.level.${alert.level}`) }} · {{ t(`alerts.category.${alert.category}`) }}
            </div>
          </div>
        </div>
      </div>

      <div class="alert-panel__foot">
        {{ t('alerts.checkedAt', { time: checkedAtText }) }}
      </div>
    </div>
  </Popover>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import OverlayBadge from 'primevue/overlaybadge';
import Popover from 'primevue/popover';
import { LoaderCircle, Mail, RefreshCw } from 'lucide-vue-next';
import { alertsApi, type SystemAlert } from '@/api/alerts';
import { useNotify } from '@/composables/useNotify';

const { t, te } = useI18n();
const notify = useNotify();

/** 与后端采集周期解耦：铃铛只是快照，60s 足够察觉环境漂移又不会盯着 Docker 打转。 */
const POLL_INTERVAL_MS = 60_000;

const popover = ref<InstanceType<typeof Popover> | null>(null);
const visible = ref(false);
const alerts = ref<SystemAlert[]>([]);
const loading = ref(false);
const marking = ref(false);
const loadError = ref(false);
const checkedAt = ref<number>(0);

const hasError = computed(() => alerts.value.some(alert => alert.level === 'error'));
// Badge 没有 max 开关：超过 99 与原来 n-badge 的 max=99 一样显示 99+
const badgeValue = computed(() => (alerts.value.length > 99 ? '99+' : String(alerts.value.length)));
const checkedAtText = computed(() =>
  checkedAt.value ? new Date(checkedAt.value).toLocaleTimeString() : '--:--:--',
);

// Popover 默认 0.75rem 内边距；面板的表头 / 列表 / 页脚自己排版并贴边，这里归零
const popoverTokens = { content: { padding: '0' } };

function toggle(event: Event) {
  popover.value?.toggle(event);
}

async function load() {
  loading.value = true;
  try {
    const result = await alertsApi.getList();
    alerts.value = result.alerts;
    checkedAt.value = result.generatedAt;
    loadError.value = false;
  } catch (error) {
    // 采集失败保持上一次结果：空面板比“没有新告警”更容易被误读成一切正常
    loadError.value = true;
    console.warn('加载系统告警失败', error);
  } finally {
    loading.value = false;
  }
}

/** 已读后告警从铃铛消失；同一告警条件若再次出现（重新采集出同 code）仍会提醒。 */
async function markAllRead() {
  marking.value = true;
  try {
    await alertsApi.markAllRead();
    await load();
  } catch (error) {
    console.warn('标记告警已读失败', error);
    notify.error(t('alerts.markReadFailed'));
  } finally {
    marking.value = false;
  }
}

/**
 * 文案优先走前端 i18n（后端只给 code + 参数）；未登记的 code 回落中文摘要，
 * 这样新增告警项不会因为漏翻译而显示空白。
 * 写成字面模板是为了让 scripts/check-i18n-keys.cjs 能推导出 alerts.codes.* 这组动态键。
 */
function alertText(alert: SystemAlert): string {
  if (alert.code.startsWith('login_ip_lockout_')) {
    const params = alert.params ?? {};
    const lockedUntil = Number(params.lockedUntil);
    // 只展示本地化的截止时间，不把后端封锁时长写死；参数异常时回落后端摘要。
    if (!Number.isFinite(lockedUntil) || lockedUntil <= 0) return alert.message;
    return t('alerts.loginIpLockout', {
      ...params,
      lockedUntilText: new Date(lockedUntil).toLocaleString(),
    });
  }
  if (!te(`alerts.codes.${alert.code}`)) return alert.message;
  return t(`alerts.codes.${alert.code}`, alert.params ?? {});
}

let timer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  load();
  timer = setInterval(load, POLL_INTERVAL_MS);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>

<style scoped>
/* 与顶栏其它按钮（MainLayout .bare / .lang-btn）同为 28px */
.alert-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--color-neutral-600);
}

/* 默认 translate(50%, -50%) 会让 20px 角标探出 46px 顶栏 1px，收进一点 */
.alert-bell :deep(.p-badge) {
  transform: translate(25%, -20%);
}

/* Badge 语义色默认取 Aura 的 red / orange，对齐到项目语义色 */
.alert-bell :deep(.p-badge-warn) {
  background: var(--color-warning);
  color: var(--color-neutral-0);
}

.alert-bell :deep(.p-badge-danger) {
  background: var(--color-error);
  color: var(--color-neutral-0);
}

/* Badge 没有 show 开关（空值也渲染外框），无告警时手动隐藏 */
.alert-bell--empty :deep(.p-badge) {
  display: none;
}

.alert-panel {
  width: 380px;
  max-width: calc(100vw - 32px);
  display: flex;
  flex-direction: column;
}

.alert-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px 6px 14px;
  border-bottom: 1px solid var(--color-line);
}

.alert-panel__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink);
}

.alert-panel__actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.alert-panel__state {
  padding: 24px 14px;
  text-align: center;
  font-size: 13px;
  color: var(--color-muted);
}

.alert-panel__list {
  max-height: min(50vh, 360px);
  overflow-y: auto;
}

.alert-item {
  display: flex;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--color-fog);
}

.alert-item:last-child {
  border-bottom: none;
}

.alert-item__dot {
  flex: none;
  width: 8px;
  height: 8px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--color-neutral-300);
}

.alert-item[data-level='error'] .alert-item__dot {
  background: var(--color-error);
}

.alert-item[data-level='warning'] .alert-item__dot {
  background: var(--color-warning);
}

.alert-item[data-level='info'] .alert-item__dot {
  background: var(--color-primary);
}

.alert-item__body {
  min-width: 0;
}

.alert-item__text {
  font-size: 13px;
  line-height: 1.6;
  color: var(--color-text);
  word-break: break-word;
}

.alert-item__meta {
  margin-top: 2px;
  font-size: 11px;
  color: var(--color-muted);
}

.alert-panel__foot {
  padding: 8px 14px;
  border-top: 1px solid var(--color-line);
  font-size: 11px;
  color: var(--color-muted);
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
