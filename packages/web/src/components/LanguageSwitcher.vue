<template>
  <Menu ref="menu" :model="options" :popup="true" @show="open = true" @hide="open = false" />
  <button
    type="button"
    class="lang-btn"
    :aria-label="t('layout.switchLanguage')"
    aria-haspopup="menu"
    :aria-expanded="open"
    @click="toggle"
  >
    <Languages :size="15" :stroke-width="1.5" aria-hidden="true" />
    <span class="lang-label">{{ currentLabel }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import Menu from 'primevue/menu';
import type { MenuItem } from 'primevue/menuitem';
import { Languages, Check } from 'lucide-vue-next';
import { useLocaleStore, type Locale } from '@/stores/locale';

const { t } = useI18n();
const localeStore = useLocaleStore();

const LABELS: Record<Locale, string> = { 'zh-CN': '简体中文', 'en-US': 'English' };

const currentLabel = computed(() => LABELS[localeStore.currentLocale]);

// MenuItem.icon 接受组件：当前语言打勾
const options = computed<MenuItem[]>(() =>
  (Object.keys(LABELS) as Locale[]).map((locale) => ({
    label: LABELS[locale],
    icon: locale === localeStore.currentLocale ? Check : undefined,
    command: () => localeStore.setLocale(locale),
  }))
);

const menu = ref<{ toggle: (event: Event) => void } | null>(null);
const open = ref(false);

function toggle(event: Event) {
  menu.value?.toggle(event);
}
</script>

<style scoped>
.lang-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--color-neutral-700);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.11s ease;
}

.lang-btn:hover {
  background: var(--color-neutral-100);
  color: var(--color-ink);
}

.lang-label {
  white-space: nowrap;
}
</style>
