import { createApp } from 'vue'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import ToastService from 'primevue/toastservice'
import ConfirmationService from 'primevue/confirmationservice'
import router from './router'
import i18n from './i18n'
import App from './App.vue'
import { useAuthStore } from '@/stores/auth'
import { primeVueConfig } from '@/styles/primevue-theme'
import './style.css'
import './styles/modal.css'
import './styles/shadcn.css'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)
app.use(i18n)
app.use(PrimeVue, primeVueConfig)
app.use(ToastService)
app.use(ConfirmationService)

// Another tab can replace the browser's account without navigating this one.
// Re-run startup and the route guards; never carry open drawers or stores across sessions.
const auth = useAuthStore(pinia)
function reloadIfSessionChanged() {
  if (localStorage.getItem('token') !== auth.token) window.location.reload()
}
window.addEventListener('storage', (event) => {
  if (event.storageArea === localStorage && (event.key === 'token' || event.key === null)) reloadIfSessionChanged()
})
window.addEventListener('pageshow', reloadIfSessionChanged)

app.mount('#app')
