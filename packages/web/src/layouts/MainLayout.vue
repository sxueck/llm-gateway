<template>
  <div class="app" :class="{ 'app--menu-open': menuOpen }">
    <aside id="app-rail" class="rail">
      <router-link to="/dashboard" class="brand" @click="menuOpen = false">
        <img src="/assets/logo.png" alt="" class="brand-logo" />
        <span class="brand-name">{{ t('layout.appName') }}</span>
      </router-link>

      <nav ref="railNav" class="railnav" :aria-label="t('layout.openNav')">
        <details
          v-for="(group, index) in groups"
          :key="group.key"
          class="navgroup"
          :open="isGroupOpen(group.key, index)"
        >
          <summary class="navgroup-summary" @click.prevent="toggled[group.key] = !isGroupOpen(group.key, index)">
            <span class="navgroup-label">
              {{ group.label }}
            </span>
          </summary>
          <router-link
            v-for="entry in group.entries"
            :key="entry.key"
            :to="entry.path"
            class="navlink"
            active-class="navlink--active"
            @click="menuOpen = false"
          >
            <NavIcon :name="entry.iconName" :size="15" :stroke-width="1.5" class="navlink-icon" />
            <span class="navlink-label">{{ entry.label }}</span>
          </router-link>
        </details>
      </nav>

      <div class="account">
        <Menu ref="accountMenu" :model="accountItems" :popup="true" @show="accountOpen = true" @hide="accountOpen = false" />
        <button
          type="button"
          class="account-btn"
          :aria-label="authStore.user?.username ?? t('auth.role.user')"
          aria-haspopup="menu"
          :aria-expanded="accountOpen"
          @click="toggleAccountMenu"
        >
          <span class="avatar" aria-hidden="true">{{ initial }}</span>
          <span class="account-text">
            <span class="account-name">{{ authStore.user?.username }}</span>
            <span class="account-role">{{ t(authStore.isAdmin ? 'auth.role.admin' : 'auth.role.user') }}</span>
          </span>
        </button>
      </div>
    </aside>

    <div v-if="menuOpen" class="menuveil" @click="menuOpen = false" />

    <div class="right">
      <header class="bar">
        <div class="crumb">
          <button
            type="button"
            class="bare showmenu"
            :aria-label="t('layout.openNav')"
            aria-controls="app-rail"
            @click="menuOpen = true"
          >
            <NavIcon name="menu" :size="16" />
          </button>
          <span v-if="crumbGroup">{{ crumbGroup }}</span>
          <i v-if="crumbGroup">/</i>
          <span>{{ crumbPage }}</span>
        </div>
        <div class="bar-right">
          <button type="button" class="find" @click="openPalette">
            <NavIcon name="search" :size="14" />
            <span class="find-label">{{ t('commandPalette.open') }}</span>
            <kbd>{{ shortcutLabel }}</kbd>
          </button>
          <LanguageSwitcher />
          <!-- 告警中心轮询 /admin/alerts，普通用户不可见也不发起请求 -->
          <AlertCenter v-if="authStore.isAdmin" />
        </div>
      </header>

      <main class="main" :class="{ 'main--wide': route.meta.wideLayout === true }">
        <router-view v-if="authStore.token" :key="authStore.user?.id" />
      </main>
    </div>

    <command-palette ref="paletteRef" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, reactive, watch, watchEffect, onMounted, onUnmounted } from 'vue';
import { useResizeObserver } from '@vueuse/core';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import Menu from 'primevue/menu';
import type { MenuItem } from 'primevue/menuitem';
import { LogOut } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import LanguageSwitcher from '@/components/LanguageSwitcher.vue';
import AlertCenter from '@/components/AlertCenter.vue';
import CommandPalette from '@/components/CommandPalette.vue';
import NavIcon from '@/components/NavIcon.vue';
import { useNavigation } from '@/composables/useNavigation';

/**
 * 控制台外壳：左侧扁平导航（分组可折叠）+ 46px 顶栏（面包屑 / 搜索 / 告警）。
 * 页面走文档级滚动，侧栏与顶栏 sticky。≤760px 时侧栏变成抽屉。
 */
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const authStore = useAuthStore();
const { groups, pageByPath } = useNavigation();

// ---- 折叠分组：能放下就全部展开，否则展开第一组和当前页所在组；手动选择优先 ----
const railNav = ref<HTMLElement | null>(null);
const allGroupsFit = ref(false);
const toggled = reactive<Record<string, boolean>>({});
const currentPage = computed(() => pageByPath(route.path));

function isGroupOpen(key: string, index: number): boolean {
  return toggled[key] ?? (allGroupsFit.value || index === 0 || currentPage.value?.groupKey === key);
}

function updateGroupFit() {
  const nav = railNav.value;
  if (!nav?.clientHeight) return;

  // 同步测量全部展开的实际高度，再还原；只在点击分组标题时记录手动选择。
  const closedGroups = nav.querySelectorAll<HTMLDetailsElement>('details:not([open])');
  closedGroups.forEach(group => { group.open = true; });
  const fits = nav.scrollHeight <= nav.clientHeight;
  closedGroups.forEach(group => { group.open = false; });
  allGroupsFit.value = fits;
}

useResizeObserver(railNav, updateGroupFit);
watch(groups, updateGroupFit, { flush: 'post' });

// ---- 面包屑与标题 ----
const crumbGroup = computed(() => currentPage.value?.groupLabel ?? '');
const crumbPage = computed(() => {
  const titleKey = route.meta.title;
  if (typeof titleKey === 'string' && titleKey) return t(titleKey);
  return currentPage.value?.label ?? '';
});

watchEffect(() => {
  document.title = crumbPage.value ? `${crumbPage.value} · ${t('layout.appName')}` : t('layout.appName');
});

// ---- 移动端抽屉 ----
const menuOpen = ref(false);
watch(() => route.path, () => { menuOpen.value = false; });

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') menuOpen.value = false;
}
onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));

// ---- 账号菜单 ----
const accountMenu = ref<{ toggle: (event: Event) => void } | null>(null);
const accountOpen = ref(false);
const initial = computed(() => (authStore.user?.username ?? '?').charAt(0).toUpperCase());
const accountItems = computed<MenuItem[]>(() => [
  {
    label: t('common.logout'),
    icon: LogOut,
    command: () => {
      authStore.logout();
      router.push('/login');
    },
  },
]);

function toggleAccountMenu(event: Event) {
  accountMenu.value?.toggle(event);
}

// ---- 命令面板 ----
const paletteRef = ref<{ open: () => void } | null>(null);
// 快捷键提示跟随平台：非 macOS 显示 Ctrl K，否则用 ⌘K 会误导。
const shortcutLabel = navigator.userAgent.includes('Mac') ? '⌘K' : 'Ctrl K';

function openPalette() {
  paletteRef.value?.open();
}
</script>

<style scoped>
.app {
  display: grid;
  grid-template-columns: 202px minmax(0, 1fr);
  min-height: 100dvh;
}

/* ---------- 左侧导航 ---------- */
.rail {
  position: sticky;
  top: 0;
  height: 100dvh;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--color-surface);
  border-right: 1px solid var(--color-line);
}

.brand {
  flex: none;
  height: 62px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 18px;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.03em;
  color: var(--color-primary);
  text-decoration: none;
  user-select: none;
}

.brand::after {
  content: '';
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 1px;
  background: var(--color-accent-lava);
}

.brand:hover {
  text-decoration: none;
}

.brand-logo {
  width: 24px;
  height: 24px;
  object-fit: contain;
}

.railnav {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 0 10px 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--color-neutral-300) transparent;
}

.navgroup {
  margin: 4px 0;
}

.navgroup-summary {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 10px 5px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--color-neutral-600);
  cursor: pointer;
  user-select: none;
  border-radius: 4px;
}

.navgroup-label {
  display: inline-flex;
  align-items: center;
  gap: 9px;
}

.navgroup-summary::-webkit-details-marker {
  display: none;
}

.navgroup-summary::after {
  content: '';
  width: 6px;
  height: 6px;
  margin-right: 4px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(-45deg);
  opacity: 0.7;
  transition: transform 0.11s ease;
}

.navgroup[open] > .navgroup-summary::after {
  transform: rotate(45deg);
}

.navlink {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 32px;
  padding: 5px 10px;
  border-radius: 4px;
  color: var(--color-neutral-700);
  font-size: 13px;
  font-weight: 400;
  text-decoration: none;
  white-space: nowrap;
  transition: background-color 0.11s ease, color 0.11s ease;
}

.navlink:hover {
  background: var(--color-neutral-100);
  color: var(--color-ink);
  text-decoration: none;
}

.navlink:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: -2px;
}

.navlink--active,
.navlink--active:hover {
  background: var(--color-primary-subtle);
  color: var(--color-primary);
  font-weight: 700;
}

.navlink--active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 3px;
  border-radius: 0 2px 2px 0;
  background: var(--color-brand-500);
}

.navlink-icon {
  flex: 0 0 auto;
  color: var(--color-neutral-500);
  transition: color 0.11s ease;
}

.navlink--active .navlink-icon,
.navlink:hover .navlink-icon {
  color: var(--color-primary);
}

.navlink-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.account {
  flex: none;
  border-top: 1px solid var(--color-line);
  padding: 10px 12px;
}

.account-btn {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  color: inherit;
}

.account-btn:hover {
  background: var(--color-neutral-100);
}

.avatar {
  flex: none;
  width: 25px;
  height: 25px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  background: var(--color-brand-900);
  color: var(--color-surface);
  font-size: 11px;
  font-weight: 600;
}

.account-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.25;
}

.account-name {
  font-size: 12px;
  font-weight: 500;
  color: var(--color-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.account-role {
  font-size: 10.5px;
  color: var(--color-muted);
}

/* ---------- 右侧：顶栏 + 内容 ---------- */
.right {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.bar {
  position: sticky;
  top: 0;
  z-index: 20;
  height: 46px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 clamp(16px, 2.4vw, 42px);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.crumb {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
  color: var(--color-neutral-600);
}

.crumb i {
  font-style: normal;
  opacity: 0.55;
}

.bar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.bare {
  display: inline-flex;
  align-items: center;
  padding: 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--color-neutral-600);
  cursor: pointer;
}

.bare:hover {
  background: var(--color-neutral-100);
  color: var(--color-ink);
}

.find {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 8px 0 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--color-neutral-700);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.11s ease;
}

.find:hover {
  background: var(--color-neutral-100);
  color: var(--color-ink);
}

.find kbd {
  font: 500 10px var(--font-mono);
  background: var(--color-neutral-100);
  padding: 2px 5px;
  border-radius: 3px;
  color: var(--color-neutral-700);
}

.showmenu {
  display: none;
}

.menuveil {
  display: none;
}

.main {
  flex: 1;
  width: 100%;
  max-width: 1640px;
  margin: 0 auto;
  padding: 20px clamp(16px, 2.4vw, 42px) 34px;
}

.main--wide {
  max-width: none;
}

/* ---------- 响应式 ---------- */
@media (max-width: 1100px) {
  .app {
    grid-template-columns: 170px minmax(0, 1fr);
  }
}

@media (max-width: 760px) {
  .app {
    grid-template-columns: minmax(0, 1fr);
  }

  .rail {
    display: none;
  }

  .app--menu-open .rail {
    display: flex;
    position: fixed;
    left: 0;
    top: 0;
    bottom: 0;
    width: 202px;
    z-index: 40;
  }

  .app--menu-open .menuveil {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(23, 32, 43, 0.25);
    z-index: 30;
  }

  .showmenu {
    display: inline-flex;
  }

  .bar {
    padding: 0 10px;
  }

  .find-label,
  .find kbd {
    display: none;
  }

  .main {
    padding: 15px 12px;
  }
}
</style>
