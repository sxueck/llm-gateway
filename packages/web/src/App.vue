<template>
  <div class="route-frame" :aria-busy="loadingStore.routeLoading">
    <NConfigProvider>
      <NMessageProvider>
        <NDialogProvider><RouterView /></NDialogProvider>
      </NMessageProvider>
    </NConfigProvider>
  </div>
  <div v-if="loadingStore.routeLoading" class="route-loading" role="status" :aria-label="t('common.loading')">
    <ProgressSpinner class="route-spinner" aria-hidden="true" />
  </div>
  <Toast position="bottom-right" />
  <ConfirmDialog :draggable="false" />
</template>

<script setup lang="ts">
import { NConfigProvider, NDialogProvider, NMessageProvider } from 'naive-ui'
import { watch } from 'vue'
import { RouterView } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { usePrimeVue } from 'primevue/config'
import ConfirmDialog from 'primevue/confirmdialog'
import ProgressSpinner from 'primevue/progressspinner'
import Toast from 'primevue/toast'
import { primeVueZhCN } from '@/i18n/primevue-zh-CN'
import { useLoadingStore } from '@/stores/loading'

const loadingStore = useLoadingStore()
const { locale, t } = useI18n()
const { config } = usePrimeVue()
const defaultLocale = config.locale

watch(locale, (language) => {
  document.documentElement.lang = language
  if (!defaultLocale) return
  config.locale = language === 'zh-CN'
    ? { ...defaultLocale, ...primeVueZhCN, aria: { ...defaultLocale.aria, ...primeVueZhCN.aria } }
    : defaultLocale
}, { immediate: true })
</script>

<style scoped>
.route-frame { min-height: 100vh; }

.route-loading {
  position: fixed;
  inset: 0;
  z-index: 1050;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--color-surface) 64%, transparent);
}

.route-spinner { width: 44px; height: 44px; }
</style>
