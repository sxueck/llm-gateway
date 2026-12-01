import { createApp } from 'vue'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import ToastService from 'primevue/toastservice'
import ConfirmationService from 'primevue/confirmationservice'
import router from './router'
import i18n from './i18n'
import App from './App.vue'
import { primeVueConfig } from '@/styles/primevue-theme'
import '@/components/ui/chart-component'
import './styles/common.css'
import './styles/table.css'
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

app.mount('#app')
