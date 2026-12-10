<template>
  <div class="ui-body">
    <PageHeader
      eyebrow="SETTINGS"
      :title="$t('settings.title')"
      :subtitle="$t('settings.subtitle')"
    />
    <Panel class="settings-panel">
      <section class="settings-section" aria-labelledby="settings-registrationSecurity">
        <h2 id="settings-registrationSecurity" class="settings-section-title">{{ $t('settings.registrationSecurity') }}</h2>
        <div class="settings-section-content">
          <div class="setting-row">
            <div>
              <label for="setting-allowRegistration" class="setting-label">{{ $t('settings.allowRegistration') }}</label>
              <span id="setting-allowRegistration-description" class="setting-description">{{ $t('settings.allowRegistrationDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="setting-allowRegistration"
              :pt="{ input: { 'aria-describedby': 'setting-allowRegistration-description' } }"
              :defaultValue="allowRegistration"
              @change="requestToggle($event, allowRegistration, onToggleAllowRegistration)"
            />
          </div>
          <div class="setting-row">
            <div>
              <label for="setting-corsEnabled" class="setting-label">{{ $t('settings.enableCors') }}</label>
              <span id="setting-corsEnabled-description" class="setting-description">{{ $t('settings.enableCorsDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="setting-corsEnabled"
              :pt="{ input: { 'aria-describedby': 'setting-corsEnabled-description' } }"
              :defaultValue="corsEnabled"
              @change="requestToggle($event, corsEnabled, onToggleCorsEnabled)"
            />
          </div>

          <Message v-if="corsEnabled" severity="warn">
            <strong class="notice-title">{{ $t('settings.corsWarning.title') }}</strong>
            <span>{{ $t('settings.corsWarning.content') }}</span>
          </Message>

          <Message v-else severity="info">
            <strong class="notice-title">{{ $t('settings.corsDisabled.title') }}</strong>
            <span>{{ $t('settings.corsDisabled.content') }}</span>
          </Message>
        </div>
      </section>
      <section class="settings-section" aria-labelledby="settings-apiCompatibility">
        <h2 id="settings-apiCompatibility" class="settings-section-title">{{ $t('settings.apiCompatibility') }}</h2>
        <div class="settings-section-content">
          <div class="setting-row">
            <div>
              <label for="setting-litellmCompatEnabled" class="setting-label">{{ compatLabel }}</label>
              <span id="setting-litellmCompatEnabled-description" class="setting-description">{{ compatDescription }}</span>
            </div>
            <ToggleSwitch
              input-id="setting-litellmCompatEnabled"
              :pt="{ input: { 'aria-describedby': 'setting-litellmCompatEnabled-description' } }"
              :defaultValue="litellmCompatEnabled"
              @change="requestToggle($event, litellmCompatEnabled, onToggleLitellmCompat)"
            />
          </div>
          <div class="setting-row">
            <div>
              <label for="setting-streamResumeEnabled" class="setting-label">{{ $t('settings.streamResume') }}</label>
              <span id="setting-streamResumeEnabled-description" class="setting-description">{{ $t('settings.streamResumeDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="setting-streamResumeEnabled"
              :pt="{ input: { 'aria-describedby': 'setting-streamResumeEnabled-description' } }"
              :defaultValue="streamResumeEnabled"
              @change="requestToggle($event, streamResumeEnabled, onToggleStreamResume)"
            />
          </div>
          <div class="setting-row">
            <div>
              <label for="setting-upstreamWebsocketReuseEnabled" class="setting-label">{{ $t('settings.upstreamWebsocketReuse') }}</label>
              <span id="setting-upstreamWebsocketReuseEnabled-description" class="setting-description">{{ $t('settings.upstreamWebsocketReuseDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="setting-upstreamWebsocketReuseEnabled"
              :pt="{ input: { 'aria-describedby': 'setting-upstreamWebsocketReuseEnabled-description' } }"
              :defaultValue="upstreamWebsocketReuseEnabled"
              @change="requestToggle($event, upstreamWebsocketReuseEnabled, onToggleUpstreamWebsocketReuse)"
            />
          </div>
          <div class="setting-field">
            <div>
              <label for="setting-reasoningEffortSuffixes" class="setting-label">{{ $t('settings.reasoningEffortSuffixes') }}</label>
              <span id="setting-reasoningEffortSuffixes-description" class="setting-description">{{ $t('settings.reasoningEffortSuffixesDesc') }}</span>
            </div>
            <Textarea
              id="setting-reasoningEffortSuffixes"
              v-model="reasoningEffortSuffixesInput"
              aria-describedby="setting-reasoningEffortSuffixes-description"
              :placeholder="$t('settings.reasoningEffortSuffixesPlaceholder')"
              :rows="4"
            />
            <div class="setting-actions">
              <Button
                size="small"
                :disabled="savingReasoningEffortSuffixes || !isReasoningEffortSuffixesChanged"
                @click="onSaveReasoningEffortSuffixes"
              >
                <LoaderCircle v-if="savingReasoningEffortSuffixes" :size="14" class="spin" aria-hidden="true" />
                {{ $t('common.save') }}
              </Button>
              <Button
                size="small"
                severity="secondary"
                variant="outlined"
                :disabled="!isReasoningEffortSuffixesChanged"
                @click="onResetReasoningEffortSuffixes"
              >
                {{ $t('common.reset') }}
              </Button>
            </div>
            <span class="setting-description">
              {{ $t('settings.reasoningEffortSuffixesDefault') }}
            </span>
          </div>
        </div>
      </section>
      <section class="settings-section" aria-labelledby="settings-accessConfiguration">
        <h2 id="settings-accessConfiguration" class="settings-section-title">{{ $t('settings.accessConfiguration') }}</h2>
        <div class="settings-section-content">
          <div class="setting-field">
            <div>
              <label for="setting-publicUrl" class="setting-label">{{ $t('settings.publicUrl') }}</label>
              <span id="setting-publicUrl-description" class="setting-description">{{ $t('settings.publicUrlDesc') }}</span>
            </div>
            <div class="setting-actions setting-actions--inline">
              <InputText
                id="setting-publicUrl"
                v-model="publicUrlInput"
                aria-describedby="setting-publicUrl-description"
                placeholder="http://example.com:3000"
                class="setting-inline-input"
                size="small"
                :disabled="savingPublicUrl"
              />
              <Button
                size="small"
                :disabled="savingPublicUrl || !isPublicUrlChanged"
                @click="onSavePublicUrl"
              >
                <LoaderCircle v-if="savingPublicUrl" :size="14" class="spin" aria-hidden="true" />
                {{ $t('common.save') }}
              </Button>
              <Button
                size="small"
                severity="secondary"
                variant="outlined"
                :disabled="!isPublicUrlChanged"
                @click="onResetPublicUrl"
              >
                {{ $t('common.reset') }}
              </Button>
            </div>
            <span class="setting-description">
              {{ $t('settings.publicUrlCurrent', { url: publicUrl }) }}
            </span>
          </div>
          <div class="setting-field">
            <div>
              <span id="setting-trafficAnalysisRegion-label" class="setting-label">{{ $t('settings.trafficAnalysisRegion') }}</span>
              <span id="setting-trafficAnalysisRegion-description" class="setting-description">{{ $t('settings.trafficAnalysisRegionDesc') }}</span>
            </div>
            <Select
              v-model="trafficAnalysisRegion"
              input-id="setting-trafficAnalysisRegion"
              aria-labelledby="setting-trafficAnalysisRegion-label"
              :pt="{ label: { 'aria-describedby': 'setting-trafficAnalysisRegion-description' } }"
              :options="trafficAnalysisRegionOptions"
              option-label="label"
              option-value="value"
              :empty-message="$t('common.noData')"
              :placeholder="$t('settings.trafficAnalysisRegionPlaceholder')"
              show-clear
              filter
              :filter-placeholder="$t('common.searchPlaceholder')"
              :empty-filter-message="$t('common.noData')"
              :filter-message="$t('common.totalCount', { count: '{0}' })"
              @update:model-value="onUpdateTrafficAnalysisRegion"
            >
              <template #clearicon="{ clearCallback }">
                <Button
                  unstyled
                  class="p-select-clear-icon clear-region"
                  :aria-label="$t('common.clear')"
                  @click="clearCallback"
                >
                  <X :size="14" aria-hidden="true" />
                </Button>
              </template>
            </Select>
          </div>
          <div class="setting-field">
            <div>
              <label for="setting-gatewayTimezone" class="setting-label">{{ $t('settings.gatewayTimezone') }}</label>
              <span id="setting-gatewayTimezone-description" class="setting-description">{{ $t('settings.gatewayTimezoneDesc') }}</span>
            </div>
            <div class="setting-actions setting-actions--inline">
              <AutoComplete
                v-model="gatewayTimezoneInput"
                input-id="setting-gatewayTimezone"
                :pt="{
                  pcInputText: { root: { 'aria-describedby': 'setting-gatewayTimezone-description' } },
                  dropdown: { 'aria-label': $t('common.expand') },
                  list: { 'aria-label': $t('settings.gatewayTimezone') },
                }"
                :suggestions="gatewayTimezoneSuggestions"
                :placeholder="$t('settings.gatewayTimezonePlaceholder')"
                :search-message="$t('common.totalCount', { count: '{0}' })"
                :empty-search-message="$t('common.noData')"
                class="setting-inline-input"
                size="small"
                dropdown
                fluid
                :disabled="savingGatewayTimezone"
                @complete="suggestGatewayTimezones"
              />
              <Button
                size="small"
                :disabled="savingGatewayTimezone || !isGatewayTimezoneChanged"
                @click="onSaveGatewayTimezone"
              >
                <LoaderCircle v-if="savingGatewayTimezone" :size="14" class="spin" aria-hidden="true" />
                {{ $t('common.save') }}
              </Button>
              <Button
                size="small"
                severity="secondary"
                variant="outlined"
                :disabled="!isGatewayTimezoneChanged"
                @click="onResetGatewayTimezone"
              >
                {{ $t('common.reset') }}
              </Button>
            </div>
          </div>
          <div class="setting-row">
            <div>
              <label for="setting-dashboardHideRequestSourceCard" class="setting-label">{{ $t('settings.dashboardHideRequestSourceCard') }}</label>
              <span id="setting-dashboardHideRequestSourceCard-description" class="setting-description">{{ $t('settings.dashboardHideRequestSourceCardDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="setting-dashboardHideRequestSourceCard"
              :pt="{ input: { 'aria-describedby': 'setting-dashboardHideRequestSourceCard-description' } }"
              :defaultValue="dashboardHideRequestSourceCard"
              @change="requestToggle($event, dashboardHideRequestSourceCard, onToggleDashboardHideRequestSourceCard)"
            />
          </div>
        </div>
      </section>
    </Panel>

    <Panel :title="$t('common.systemInfo')">
      <DescriptionList single>
        <DescriptionItem :label="$t('common.currentUser')">
          <div class="settings-users">
            <template v-for="(user, index) in allUsers" :key="user.id">
              <span v-if="index" class="settings-user-divider" aria-hidden="true">/</span>
              <span :class="{ 'settings-current-user': user.id === authStore.user?.id }">{{ user.username }}</span>
            </template>
          </div>
        </DescriptionItem>
        <DescriptionItem :label="$t('common.providerCount')">
          {{ providerStore.providers.length }}
        </DescriptionItem>
        <DescriptionItem :label="$t('common.virtualKeyCount')">
          {{ virtualKeyStore.virtualKeys.length }}
        </DescriptionItem>
        <DescriptionItem :label="$t('common.enabledKeys')">
          {{ enabledKeysCount }}
        </DescriptionItem>
      </DescriptionList>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { LoaderCircle, TriangleAlert, X } from 'lucide-vue-next';
import AutoComplete, { type AutoCompleteCompleteEvent } from 'primevue/autocomplete';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import { useConfirm } from 'primevue/useconfirm';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '@/stores/auth';
import { useProviderStore } from '@/stores/provider';
import { useVirtualKeyStore } from '@/stores/virtual-key';
import type { User } from '@/types';
import { useSystemConfig } from '@/composables/useSystemConfig';
import PageHeader from '@/components/PageHeader.vue';
import DescriptionItem from '@/components/ui/DescriptionItem.vue';
import DescriptionList from '@/components/ui/DescriptionList.vue';
import Panel from '@/components/ui/Panel.vue';
import { useNotify } from '@/composables/useNotify';

import { configApi } from '@/api/config';
import { authApi } from '@/api/auth';
import { COMMON_IANA_TIMEZONES } from '@/constants/timezones';

const { t, te } = useI18n();
const authStore = useAuthStore();
const providerStore = useProviderStore();
const virtualKeyStore = useVirtualKeyStore();
const { dashboardHideRequestSourceCard } = useSystemConfig();

const notify = useNotify();
const confirm = useConfirm();
// Both locales describe the same setting under different existing keys.
const compatLabel = computed(() => te('settings.litellmCompat') ? t('settings.litellmCompat') : t('settings.protocolCompat'));
const compatDescription = computed(() => te('settings.litellmCompatDesc') ? t('settings.litellmCompatDesc') : t('settings.protocolCompatDesc'));
const allowRegistration = ref(true);
const corsEnabled = ref(true);
const litellmCompatEnabled = ref(false);
const streamResumeEnabled = ref(false);
const upstreamWebsocketReuseEnabled = ref(false);
const publicUrl = ref('');
const publicUrlInput = ref('');
const trafficAnalysisRegion = ref<string | null>(null);
const trafficAnalysisRegionOptions = ref<Array<{ label: string; value: string }>>([]);
const savingPublicUrl = ref(false);
const allUsers = ref<User[]>([]);

// Suggestions do not restrict input; custom IANA timezones are still validated by the backend.
const gatewayTimezoneSuggestions = ref<string[]>([]);
const gatewayTimezone = ref('Asia/Shanghai');
const gatewayTimezoneInput = ref('Asia/Shanghai');
const savingGatewayTimezone = ref(false);
const isGatewayTimezoneChanged = computed(() => {
  return gatewayTimezoneInput.value.trim() !== '' && gatewayTimezoneInput.value.trim() !== gatewayTimezone.value;
});

const reasoningEffortSuffixesInput = ref('');
const reasoningEffortSuffixesOriginal = ref('');
const savingReasoningEffortSuffixes = ref(false);
const isReasoningEffortSuffixesChanged = computed(() => reasoningEffortSuffixesInput.value !== reasoningEffortSuffixesOriginal.value);

const isPublicUrlChanged = computed(() => {
  return publicUrlInput.value.trim() !== '' && publicUrlInput.value !== publicUrl.value;
});

// PrimeVue 5 detects uncontrolled mode from the camelCase defaultValue prop.
// Restore the native checkbox while the persisted value is unchanged.
function requestToggle(event: Event, current: boolean, update: (value: boolean) => Promise<void>) {
  (event.target as HTMLInputElement).checked = current;
  void update(!current);
}

async function onToggleAllowRegistration(val: boolean) {
  try {
    await configApi.updateSystemSettings({ allowRegistration: val });
    allowRegistration.value = val;
    notify.success(t('messages.operationSuccess'));
  } catch (e: any) {
    notify.error(t('messages.operationFailed'));
  }
}

async function onToggleCorsEnabled(val: boolean) {
  if (!val) {
    confirm.require({
      header: t('common.confirm'),
      message: t('settings.corsDisabled.content'),
      icon: TriangleAlert,
      acceptLabel: t('common.confirm'),
      rejectLabel: t('common.cancel'),
      acceptProps: { severity: 'warn' },
      rejectProps: { severity: 'secondary', variant: 'outlined' },
      defaultFocus: 'reject',
      accept: async () => {
        try {
          await configApi.updateSystemSettings({ corsEnabled: val });
          corsEnabled.value = val;
          notify.warning(t('messages.operationSuccess'));
        } catch (e: any) {
          notify.error(t('messages.operationFailed'));
        }
      }
    });
  } else {
    try {
      await configApi.updateSystemSettings({ corsEnabled: val });
      corsEnabled.value = val;
      notify.success(t('messages.operationSuccess'));
    } catch (e: any) {
      notify.error(t('messages.operationFailed'));
    }
  }
}

async function onToggleLitellmCompat(val: boolean) {
  try {
    await configApi.updateSystemSettings({ litellmCompatEnabled: val });
    litellmCompatEnabled.value = val;
    notify.success(t('messages.operationSuccess'));
  } catch (e: any) {
    notify.error(t('messages.operationFailed'));
  }
}

async function onToggleStreamResume(val: boolean) {
  try {
    await configApi.updateSystemSettings({ streamResumeEnabled: val });
    streamResumeEnabled.value = val;
    notify.success(t('messages.operationSuccess'));
  } catch (e: any) {
    notify.error(t('messages.operationFailed'));
  }
}

async function onToggleUpstreamWebsocketReuse(val: boolean) {
  try {
    await configApi.updateSystemSettings({ upstreamWebsocketReuseEnabled: val });
    upstreamWebsocketReuseEnabled.value = val;
    notify.success(t('messages.operationSuccess'));
  } catch (e: any) {
    notify.error(t('messages.operationFailed'));
  }
}

async function onToggleDashboardHideRequestSourceCard(val: boolean) {
  try {
    await configApi.updateSystemSettings({ dashboardHideRequestSourceCard: val });
    dashboardHideRequestSourceCard.value = val;
    notify.success(t('messages.operationSuccess'));
  } catch (e: any) {
    notify.error(t('messages.operationFailed'));
  }
}

async function onSavePublicUrl() {
  const url = publicUrlInput.value.trim();

  try {
    savingPublicUrl.value = true;
    await configApi.updateSystemSettings({ publicUrl: url });
    publicUrl.value = url;
    notify.success(t('messages.operationSuccess'));
  } catch (e: any) {
    notify.error(e.message || t('messages.operationFailed'));
  } finally {
    savingPublicUrl.value = false;
  }
}

function onResetPublicUrl() {
  publicUrlInput.value = publicUrl.value;
}

async function onUpdateTrafficAnalysisRegion(value: string | null) {
  try {
    await configApi.updateSystemSettings({ trafficAnalysisRegion: value });
    trafficAnalysisRegion.value = value;
    notify.success(t('messages.operationSuccess'));
  } catch (error: any) {
    notify.error(error.message || t('messages.operationFailed'));
  }
}

function suggestGatewayTimezones({ query }: AutoCompleteCompleteEvent) {
  const search = query.trim().toLowerCase();
  gatewayTimezoneSuggestions.value = COMMON_IANA_TIMEZONES.filter(tz => tz.toLowerCase().includes(search));
}

async function onSaveGatewayTimezone() {
  const tz = gatewayTimezoneInput.value.trim();
  try {
    savingGatewayTimezone.value = true;
    await configApi.updateSystemSettings({ gatewayTimezone: tz });
    gatewayTimezone.value = tz;
    gatewayTimezoneInput.value = tz;
    notify.success(t('messages.operationSuccess'));
  } catch (e: any) {
    notify.error(e.message || t('messages.operationFailed'));
  } finally {
    savingGatewayTimezone.value = false;
  }
}

function onResetGatewayTimezone() {
  gatewayTimezoneInput.value = gatewayTimezone.value;
}

async function loadTrafficAnalysisRegions() {
  try {
    const regions = await configApi.getTrafficAnalysisRegions();
    trafficAnalysisRegionOptions.value = regions.map(region => ({
      label: `${region.code} - ${region.name}`,
      value: region.code,
    }));
  } catch (error: any) {
    notify.error(error.message || t('messages.loadFailed'));
  }
}

async function onSaveReasoningEffortSuffixes() {
  const list = reasoningEffortSuffixesInput.value
    .split('\n')
    .map(s => s.trim())
    .filter(s => s);
  try {
    savingReasoningEffortSuffixes.value = true;
    await configApi.updateSystemSettings({ reasoningEffortModelSuffixes: list });
    reasoningEffortSuffixesOriginal.value = reasoningEffortSuffixesInput.value;
    notify.success(t('messages.operationSuccess'));
  } catch (e: any) {
    notify.error(e.message || t('messages.operationFailed'));
  } finally {
    savingReasoningEffortSuffixes.value = false;
  }
}

function onResetReasoningEffortSuffixes() {
  reasoningEffortSuffixesInput.value = reasoningEffortSuffixesOriginal.value;
}

const enabledKeysCount = computed(() => {
  return virtualKeyStore.virtualKeys.filter(k => k.enabled).length;
});

onMounted(async () => {
  try {
    const s = await configApi.getSystemSettings();
    allowRegistration.value = s.allowRegistration;
    corsEnabled.value = s.corsEnabled;
    litellmCompatEnabled.value = s.litellmCompatEnabled;
    streamResumeEnabled.value = s.streamResumeEnabled ?? false;
    upstreamWebsocketReuseEnabled.value = s.upstreamWebsocketReuseEnabled ?? false;
    publicUrl.value = s.publicUrl;
    publicUrlInput.value = s.publicUrl;
    trafficAnalysisRegion.value = s.trafficAnalysisRegion ?? null;
    gatewayTimezone.value = s.gatewayTimezone || 'Asia/Shanghai';
    gatewayTimezoneInput.value = gatewayTimezone.value;
    dashboardHideRequestSourceCard.value = s.dashboardHideRequestSourceCard || false;

    const suffixesText = (s.reasoningEffortModelSuffixes || []).join('\n');
    reasoningEffortSuffixesInput.value = suffixesText;
    reasoningEffortSuffixesOriginal.value = suffixesText;

    try {
      allUsers.value = await authApi.getAllUsers();
    } catch (error) {
      console.error('获取用户列表失败:', error);
    }

    // 并行加载提供商、虚拟密钥、地域列表
    await Promise.all([
      providerStore.fetchProviders(),
      virtualKeyStore.fetchVirtualKeys(),
      loadTrafficAnalysisRegions(),
    ]);
  } catch (error: any) {
    console.error('初始化设置页面失败:', error);
    notify.error(error?.message || t('messages.loadFailed'));
  }
});
</script>

<style scoped>
.settings-panel {
  padding-top: 14px;
}

.settings-section + .settings-section {
  border-top: 1px solid var(--color-line);
  margin-top: 24px;
  padding-top: 20px;
}

.settings-section-title {
  color: var(--color-ink);
  font-size: var(--font-size-section);
  font-weight: 600;
  margin: 0 0 16px;
}

.settings-section-content,
.setting-field {
  display: grid;
  min-width: 0;
  gap: 16px;
}

.setting-field {
  gap: 8px;
}

.setting-label {
  font-weight: 500;
}

.setting-description {
  display: block;
  margin-top: 4px;
  color: var(--color-muted);
  font-size: var(--font-size-caption);
  overflow-wrap: anywhere;
}

.setting-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}

.notice-title {
  display: block;
  font-weight: 600;
}

.setting-actions,
.settings-users {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.setting-inline-input {
  flex: 1 1 220px;
  min-width: 0;
}

.clear-region {
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.clear-region:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 2px;
}

.settings-user-divider {
  color: var(--color-muted);
}

.settings-current-user {
  color: var(--color-brand-700);
  font-weight: 600;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 560px) {
  .setting-actions--inline .setting-inline-input {
    flex-basis: 100%;
  }
}
</style>
