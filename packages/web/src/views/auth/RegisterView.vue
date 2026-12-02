<template>
  <main class="auth-page">
    <div class="auth-ambient" aria-hidden="true">
      <div class="auth-ambient__orb auth-ambient__orb--tl" />
      <div class="auth-ambient__orb auth-ambient__orb--br" />
      <svg class="auth-ambient__ripples" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" fill="none">
        <circle cx="960" cy="180" r="140" stroke="currentColor" stroke-width="0.75" opacity="0.55" />
        <circle cx="960" cy="180" r="240" stroke="currentColor" stroke-width="0.75" opacity="0.4" />
        <circle cx="960" cy="180" r="350" stroke="currentColor" stroke-width="0.75" opacity="0.26" />
        <circle cx="960" cy="180" r="470" stroke="currentColor" stroke-width="0.75" opacity="0.14" />
      </svg>
    </div>

    <div class="auth-topbar">
      <LanguageSwitcher />
    </div>

    <div class="auth-container">
      <div class="auth-brand">
        <p class="brand-name">{{ t('layout.appName') }}</p>
        <p class="brand-tagline">{{ t('auth.tagline') }}</p>
      </div>

      <Panel class="auth-card">
        <PageHeader :title="t('auth.createAccount')" :subtitle="t('auth.registerSubtitle')" />
        <Message v-if="!allowRegistration" severity="warn" class="registration-warning">
          {{ t('auth.registrationClosed') }}
        </Message>

        <form class="auth-form" novalidate :aria-busy="loading" @submit.prevent="handleRegister">
          <div v-for="field in fields" :key="field.id" class="auth-field">
            <label :for="`register-${field.id}`">{{ field.label }}</label>
            <div :class="{ 'auth-password': field.secret }">
              <InputText
                :id="`register-${field.id}`"
                v-model="formValue[field.id]"
                :name="field.id"
                :autocomplete="field.secret ? 'new-password' : 'username'"
                :type="field.secret && !passwordVisible[field.id] ? 'password' : 'text'"
                :placeholder="field.placeholder"
                :disabled="!allowRegistration || loading"
                :invalid="Boolean(touched[field.id] && errors[field.id])"
                :aria-describedby="touched[field.id] && errors[field.id] ? `register-${field.id}-error` : undefined"
                required
                fluid
                @input="dirty[field.id] = true"
                @blur="dirty[field.id] && (touched[field.id] = true)"
              />
              <Button
                v-if="field.secret"
                type="button"
                class="auth-password__toggle"
                severity="secondary"
                variant="text"
                :aria-label="t('auth.showPassword', 'Show password')"
                :aria-pressed="passwordVisible[field.id]"
                :aria-controls="`register-${field.id}`"
                :disabled="!allowRegistration || loading"
                @click="passwordVisible[field.id] = !passwordVisible[field.id]"
              >
                <EyeOff v-if="passwordVisible[field.id]" :size="16" aria-hidden="true" />
                <Eye v-else :size="16" aria-hidden="true" />
              </Button>
            </div>
            <small v-if="touched[field.id] && errors[field.id]" :id="`register-${field.id}-error`" class="auth-error">
              {{ errors[field.id] }}
            </small>
          </div>

          <div class="auth-actions">
            <Button type="submit" class="auth-submit" :disabled="!allowRegistration || loading">
              <LoaderCircle v-if="loading" class="spin" :size="16" aria-hidden="true" />
              <UserPlus v-else :size="16" aria-hidden="true" />
              {{ t('auth.register') }}
            </Button>

            <p class="auth-alternate">
              {{ t('auth.hasAccount') }} <RouterLink to="/login">{{ t('auth.loginNow') }}</RouterLink>
            </p>
          </div>
        </form>
      </Panel>

      <p class="auth-footer">{{ t('auth.footer') }}</p>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRouter } from 'vue-router'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import { Eye, EyeOff, LoaderCircle, UserPlus } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { useSystemConfig } from '@/composables/useSystemConfig'
import { useNotify } from '@/composables/useNotify'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'
import LanguageSwitcher from '@/components/LanguageSwitcher.vue'

const router = useRouter()
const notify = useNotify()
const authStore = useAuthStore()
const { t } = useI18n()
const { allowRegistration } = useSystemConfig()

const loading = ref(false)
const formValue = reactive({ username: '', password: '', confirmPassword: '' })
const dirty = reactive({ username: false, password: false, confirmPassword: false })
const touched = reactive({ username: false, password: false, confirmPassword: false })
const passwordVisible = reactive({ password: false, confirmPassword: false })

const fields = computed(() => [
  { id: 'username', label: t('auth.username'), placeholder: t('auth.usernamePlaceholder'), secret: false },
  { id: 'password', label: t('auth.password'), placeholder: t('auth.passwordPlaceholder'), secret: true },
  { id: 'confirmPassword', label: t('auth.confirmPassword'), placeholder: t('auth.confirmPasswordPlaceholder'), secret: true },
] as const)

const errors = computed(() => {
  const { username, password, confirmPassword } = formValue
  const usernameLength = Array.from(username).length
  return {
    username: !username ? t('auth.usernamePlaceholder') : usernameLength < 3 || usernameLength > 32 ? t('auth.usernameLength') : '',
    password: !password ? t('auth.passwordPlaceholder') : Array.from(password).length < 6 ? t('auth.passwordLength') : '',
    confirmPassword: !confirmPassword ? t('auth.confirmPasswordPlaceholder') : confirmPassword !== password ? t('auth.passwordMismatch') : '',
  }
})

async function handleRegister() {
  if (!allowRegistration.value || loading.value) return
  touched.username = touched.password = touched.confirmPassword = true
  if (Object.values(errors.value).some(Boolean)) return

  loading.value = true
  try {
    await authStore.register({ username: formValue.username, password: formValue.password })
    notify.success(t('auth.registerSuccess'))
    await router.push('/dashboard')
  } catch (error) {
    if (error instanceof Error && error.message) notify.error(error.message)
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
@import '@/styles/auth.css';
</style>
