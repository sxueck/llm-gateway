<template>
  <main class="auth-page" :class="{ 'is-login-success': loginSucceeded }">
    <div class="auth-container">
      <div class="auth-brand">
        <p class="brand-name">{{ t('layout.appName') }}</p>
        <p class="brand-tagline">{{ t('auth.tagline') }}</p>
      </div>

      <Panel class="auth-card">
        <PageHeader :title="t('auth.welcome')" :subtitle="t('auth.loginSubtitle')" />

        <form class="auth-form" novalidate :aria-busy="loading" @submit.prevent="handleLogin">
          <div class="auth-field">
            <label for="login-username">{{ t('auth.username') }}</label>
            <InputText
              id="login-username"
              v-model="formValue.username"
              name="username"
              autocomplete="username"
              :placeholder="t('auth.usernamePlaceholder')"
              :disabled="loading || loginSucceeded"
              :invalid="usernameInvalid"
              :aria-describedby="usernameInvalid ? 'login-username-error' : undefined"
              required
              fluid
              @update:model-value="edited.username = true"
            />
            <small v-if="usernameInvalid" id="login-username-error" class="auth-error">
              {{ t('auth.usernamePlaceholder') }}
            </small>
          </div>

          <div class="auth-field">
            <label for="login-password">{{ t('auth.password') }}</label>
            <div class="auth-password">
              <InputText
                id="login-password"
                v-model="formValue.password"
                name="password"
                autocomplete="current-password"
                :type="passwordVisible ? 'text' : 'password'"
                :placeholder="t('auth.passwordPlaceholder')"
                :disabled="loading || loginSucceeded"
                :invalid="passwordInvalid"
                :aria-describedby="passwordInvalid ? 'login-password-error' : undefined"
                required
                fluid
                @update:model-value="edited.password = true"
              />
              <Button
                type="button"
                severity="secondary"
                variant="text"
                :aria-label="t('auth.showPassword', 'Show password')"
                :aria-pressed="passwordVisible"
                aria-controls="login-password"
                :disabled="loading || loginSucceeded"
                @click="passwordVisible = !passwordVisible"
              >
                <EyeOff v-if="passwordVisible" :size="16" aria-hidden="true" />
                <Eye v-else :size="16" aria-hidden="true" />
              </Button>
            </div>
            <small v-if="passwordInvalid" id="login-password-error" class="auth-error">
              {{ t('auth.passwordPlaceholder') }}
            </small>
          </div>

          <div class="auth-actions">
            <Button type="submit" class="auth-submit" :disabled="loading || loginSucceeded">
              <LoaderCircle v-if="loading" class="spin" :size="16" aria-hidden="true" />
              <Check v-else-if="loginSucceeded" :size="16" aria-hidden="true" />
              <LogIn v-else :size="16" aria-hidden="true" />
              {{ loginSucceeded ? t('auth.loginSuccess') : t('auth.login') }}
            </Button>

            <p v-if="allowRegistration" class="auth-alternate">
              {{ t('auth.noAccount') }} <RouterLink to="/register">{{ t('auth.registerNow') }}</RouterLink>
            </p>
          </div>
        </form>
      </Panel>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRouter } from 'vue-router'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { Check, Eye, EyeOff, LoaderCircle, LogIn } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { useSystemConfig } from '@/composables/useSystemConfig'
import { useNotify } from '@/composables/useNotify'
import PageHeader from '@/components/PageHeader.vue'
import Panel from '@/components/ui/Panel.vue'

const router = useRouter()
const notify = useNotify()
const authStore = useAuthStore()
const { t } = useI18n()
const { allowRegistration } = useSystemConfig()

const loading = ref(false)
const loginSucceeded = ref(false)
const passwordVisible = ref(false)
const formValue = ref({ username: '', password: '' })
const edited = reactive({ username: false, password: false })
const usernameInvalid = computed(() => edited.username && !formValue.value.username)
const passwordInvalid = computed(() => edited.password && !formValue.value.password)

async function handleLogin() {
  if (loading.value || loginSucceeded.value) return
  edited.username = edited.password = true
  if (usernameInvalid.value || passwordInvalid.value) return

  loading.value = true
  try {
    await authStore.login(formValue.value)
    loading.value = false
    loginSucceeded.value = true
    notify.success(t('auth.loginSuccess'))
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!reducedMotion) await new Promise(resolve => window.setTimeout(resolve, 360))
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
@import '@/styles/login.css';
</style>
