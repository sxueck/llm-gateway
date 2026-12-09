<template>
  <Panel :title="t('virtualKeys.requestLimits')">
    <DescriptionList single>
      <DescriptionItem
        :label="t('virtualKeys.fieldRateLimit')"
        :value="(virtualKey.rateLimit ?? 0) > 0 ? t('virtualKeys.rateLimitPerMin', { n: virtualKey.rateLimit }) : t('virtualKeys.unlimited')"
      />
      <DescriptionItem
        :label="t('virtualKeys.fieldConcurrency')"
        :value="virtualKey.maxConcurrency ? t('virtualKeys.concurrencyCount', { n: virtualKey.maxConcurrency }) : t('virtualKeys.unlimited')"
      />
      <DescriptionItem
        v-if="virtualKey.maxConcurrency"
        :label="t('virtualKeys.queueEnabled')"
        :value="virtualKey.queueEnabled ? t('virtualKeys.queueDetails', {
          seconds: (virtualKey.queueTimeoutMs ?? 60_000) / 1000,
          size: virtualKey.maxQueueSize ?? 100
        }) : t('virtualKeys.valueOff')"
      />
    </DescriptionList>
  </Panel>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { VirtualKey } from '@/types'
import Panel from '@/components/ui/Panel.vue'
import DescriptionList from '@/components/ui/DescriptionList.vue'
import DescriptionItem from '@/components/ui/DescriptionItem.vue'

defineProps<{
  virtualKey: Pick<VirtualKey, 'rateLimit' | 'maxConcurrency' | 'queueEnabled' | 'queueTimeoutMs' | 'maxQueueSize'>
}>()

const { t } = useI18n()
</script>
