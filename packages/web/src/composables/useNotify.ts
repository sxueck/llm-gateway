import { useToast } from 'primevue/usetoast'
import { useI18n } from 'vue-i18n'

type Severity = 'success' | 'info' | 'warn' | 'error'

/**
 * 页面级轻提示：统一走 PrimeVue Toast（<Toast /> 挂在 App.vue），
 * summary 用通用文案，detail 放具体信息。
 */
export function useNotify() {
  const toast = useToast()
  const { t } = useI18n()

  function push(severity: Severity, detail: string, summary?: string) {
    toast.add({
      severity,
      summary: summary ?? t(severity === 'warn' ? 'common.warning' : ('common.' + severity)),
      detail,
      life: severity === 'error' ? 6000 : 3500
    })
  }

  return {
    success: (detail: string, summary?: string) => push('success', detail, summary),
    info: (detail: string, summary?: string) => push('info', detail, summary),
    warning: (detail: string, summary?: string) => push('warn', detail, summary),
    error: (detail: string, summary?: string) => push('error', detail, summary)
  }
}
