<template>
  <div class="ui-body">
    <PageHeader eyebrow="SETTINGS" :title="$t('settings.security')" />

    <Panel :title="$t('settings.headerForwarding.title')">
      <div class="setting-row">
        <div>
          <label for="security-forwardClientUserAgent" class="setting-label">{{ $t('settings.headerForwarding.forwardClientUserAgent') }}</label>
          <span id="security-forwardClientUserAgent-description" class="setting-description">{{ $t('settings.headerForwarding.forwardClientUserAgentDesc') }}</span>
        </div>
        <ToggleSwitch
          input-id="security-forwardClientUserAgent"
          :pt="{ input: { 'aria-describedby': 'security-forwardClientUserAgent-description' } }"
          :defaultValue="forwardClientUserAgent"
          @change="requestToggle($event, forwardClientUserAgent, onToggleForwardClientUserAgent)"
        />
      </div>
    </Panel>

    <Panel :title="$t('settings.ssl.title')">
      <div class="security-settings">
        <div class="setting-row">
          <div>
            <label for="security-skipUpstreamSslVerify" class="setting-label">{{ $t('settings.ssl.skipUpstreamSslVerify') }}</label>
            <span id="security-skipUpstreamSslVerify-description" class="setting-description">{{ $t('settings.ssl.skipUpstreamSslVerifyDesc') }}</span>
          </div>
          <ToggleSwitch
            input-id="security-skipUpstreamSslVerify"
            :pt="{ input: { 'aria-describedby': 'security-skipUpstreamSslVerify-description' } }"
            :defaultValue="skipUpstreamSslVerify"
            @change="requestToggle($event, skipUpstreamSslVerify, onToggleSkipUpstreamSslVerify)"
          />
        </div>
        <Message v-if="skipUpstreamSslVerify" severity="warn">
          <strong class="notice-title">{{ $t('settings.ssl.warning.title') }}</strong>
          <span>{{ $t('settings.ssl.warning.content') }}</span>
        </Message>
      </div>
    </Panel>

    <Panel :title="$t('settings.antiBot.title')">
      <div class="security-settings">
        <div class="setting-row">
          <div>
            <label for="security-antiBotEnabled" class="setting-label">{{ $t('settings.antiBot.enabled') }}</label>
            <span id="security-antiBotEnabled-description" class="setting-description">{{ $t('settings.antiBot.enabledDesc') }}</span>
          </div>
          <ToggleSwitch
            input-id="security-antiBotEnabled"
            :pt="{ input: { 'aria-describedby': 'security-antiBotEnabled-description' } }"
            :defaultValue="antiBotEnabled"
            @change="requestToggle($event, antiBotEnabled, onToggleAntiBotEnabled)"
          />
        </div>
        <template v-if="antiBotEnabled">
          <Message severity="info">
            <strong class="notice-title">{{ $t('settings.antiBot.enabled_info.title') }}</strong>
            <span>{{ $t('settings.antiBot.enabled_info.content') }}</span>
          </Message>
          <div class="setting-row">
            <div>
              <label for="security-antiBotLogOnly" class="setting-label">{{ $t('settings.antiBot.logOnly') }}</label>
              <span id="security-antiBotLogOnly-description" class="setting-description">{{ $t('settings.antiBot.logOnlyDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="security-antiBotLogOnly"
              :pt="{ input: { 'aria-describedby': 'security-antiBotLogOnly-description' } }"
              :defaultValue="antiBotLogOnly"
              @change="requestToggle($event, antiBotLogOnly, onToggleAntiBotLogOnly)"
            />
          </div>
          <div class="setting-row">
            <div>
              <label for="security-antiBotBlockBots" class="setting-label">{{ $t('settings.antiBot.blockBots') }}</label>
              <span id="security-antiBotBlockBots-description" class="setting-description">{{ $t('settings.antiBot.blockBotsDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="security-antiBotBlockBots"
              :pt="{ input: { 'aria-describedby': 'security-antiBotBlockBots-description' } }"
              :defaultValue="antiBotBlockBots"
              @change="requestToggle($event, antiBotBlockBots, onToggleAntiBotBlockBots)"
            />
          </div>
          <div class="setting-row">
            <div>
              <label for="security-antiBotBlockSuspicious" class="setting-label">{{ $t('settings.antiBot.blockSuspicious') }}</label>
              <span id="security-antiBotBlockSuspicious-description" class="setting-description">{{ $t('settings.antiBot.blockSuspiciousDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="security-antiBotBlockSuspicious"
              :pt="{ input: { 'aria-describedby': 'security-antiBotBlockSuspicious-description' } }"
              :defaultValue="antiBotBlockSuspicious"
              @change="requestToggle($event, antiBotBlockSuspicious, onToggleAntiBotBlockSuspicious)"
            />
          </div>
          <div class="setting-row">
            <div>
              <label for="security-antiBotBlockThreatIPs" class="setting-label">{{ $t('settings.antiBot.blockThreatIPs') }}</label>
              <span id="security-antiBotBlockThreatIPs-description" class="setting-description">{{ $t('settings.antiBot.blockThreatIPsDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="security-antiBotBlockThreatIPs"
              :pt="{ input: { 'aria-describedby': 'security-antiBotBlockThreatIPs-description' } }"
              :defaultValue="antiBotBlockThreatIPs"
              @change="requestToggle($event, antiBotBlockThreatIPs, onToggleAntiBotBlockThreatIPs)"
            />
          </div>
          <div class="setting-row">
            <div>
              <label for="security-antiBotLogHeaders" class="setting-label">{{ $t('settings.antiBot.logHeaders') }}</label>
              <span id="security-antiBotLogHeaders-description" class="setting-description">{{ $t('settings.antiBot.logHeadersDesc') }}</span>
            </div>
            <ToggleSwitch
              input-id="security-antiBotLogHeaders"
              :pt="{ input: { 'aria-describedby': 'security-antiBotLogHeaders-description' } }"
              :defaultValue="antiBotLogHeaders"
              @change="requestToggle($event, antiBotLogHeaders, onToggleAntiBotLogHeaders)"
            />
          </div>
          <div class="setting-field">
            <div>
              <label for="security-antiBotAllowedUa" class="setting-label">{{ $t('settings.antiBot.allowedUserAgents') }}</label>
              <span id="security-antiBotAllowedUa-description" class="setting-description">{{ $t('settings.antiBot.allowedUserAgentsDesc') }}</span>
            </div>
            <Textarea
              id="security-antiBotAllowedUa"
              v-model="antiBotAllowedUa"
              aria-describedby="security-antiBotAllowedUa-description"
              :placeholder="$t('settings.antiBot.allowedUserAgentsPlaceholder')"
              :rows="4"
            />
            <Button size="small" :disabled="!isAntiBotAllowedUaChanged" @click="onSaveAntiBotAllowedUa">
              {{ $t('common.save') }}
            </Button>
          </div>
          <div class="setting-field">
            <div>
              <label for="security-antiBotBlockedUa" class="setting-label">{{ $t('settings.antiBot.blockedUserAgents') }}</label>
              <span id="security-antiBotBlockedUa-description" class="setting-description">{{ $t('settings.antiBot.blockedUserAgentsDesc') }}</span>
            </div>
            <Textarea
              id="security-antiBotBlockedUa"
              v-model="antiBotBlockedUa"
              aria-describedby="security-antiBotBlockedUa-description"
              :placeholder="$t('settings.antiBot.blockedUserAgentsPlaceholder')"
              :rows="4"
            />
            <Button size="small" :disabled="!isAntiBotBlockedUaChanged" @click="onSaveAntiBotBlockedUa">
              {{ $t('common.save') }}
            </Button>
          </div>
          <Message severity="warn">
            <strong class="notice-title">{{ $t('settings.antiBot.warning.title') }}</strong>
            <span>{{ $t('settings.antiBot.warning.content') }}</span>
          </Message>
        </template>
      </div>
    </Panel>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Button from 'primevue/button';
import Message from 'primevue/message';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import { useI18n } from 'vue-i18n';
import { configApi } from '@/api/config';
import PageHeader from '@/components/PageHeader.vue';
import Panel from '@/components/ui/Panel.vue';
import { useNotify } from '@/composables/useNotify';

const { t } = useI18n();

const notify = useNotify();

const forwardClientUserAgent = ref(false);
const skipUpstreamSslVerify = ref(false);
const antiBotEnabled = ref(false);
const antiBotBlockBots = ref(true);
const antiBotBlockSuspicious = ref(false);
const antiBotBlockThreatIPs = ref(false);
const antiBotLogOnly = ref(true);
const antiBotLogHeaders = ref(false);
const antiBotAllowedUa = ref('');
const antiBotBlockedUa = ref('');
const antiBotAllowedUaOriginal = ref('');
const antiBotBlockedUaOriginal = ref('');

const isAntiBotAllowedUaChanged = computed(() => {
  return antiBotAllowedUa.value !== antiBotAllowedUaOriginal.value;
});

const isAntiBotBlockedUaChanged = computed(() => {
  return antiBotBlockedUa.value !== antiBotBlockedUaOriginal.value;
});

// PrimeVue 5 detects uncontrolled mode from the camelCase defaultValue prop.
// Restore the native checkbox while the persisted value is unchanged.
function requestToggle(event: Event, current: boolean, update: (value: boolean) => Promise<void>) {
  (event.target as HTMLInputElement).checked = current;
  void update(!current);
}

async function updateSetting(patch: Parameters<typeof configApi.updateSystemSettings>[0], onSaved: () => void) {
  try {
    const result = await configApi.updateSystemSettings(patch);
    notify.success(t('messages.operationSuccess'));
    if (result) onSaved();
  } catch (error: any) {
    notify.error(`${t('messages.operationFailed')}: ${error.message || error}`);
  }
}

async function onToggleAntiBotEnabled(val: boolean) {
  await updateSetting({ antiBot: { enabled: val } }, () => {
    antiBotEnabled.value = val;
  });
}

async function onToggleForwardClientUserAgent(val: boolean) {
  await updateSetting({ forwardClientUserAgent: val }, () => {
    forwardClientUserAgent.value = val;
  });
}

async function onToggleSkipUpstreamSslVerify(val: boolean) {
  await updateSetting({ skipUpstreamSslVerify: val }, () => {
    skipUpstreamSslVerify.value = val;
  });
}

async function onToggleAntiBotLogOnly(val: boolean) {
  await updateSetting({ antiBot: { logOnly: val } }, () => {
    antiBotLogOnly.value = val;
  });
}

async function onToggleAntiBotBlockBots(val: boolean) {
  await updateSetting({ antiBot: { blockBots: val } }, () => {
    antiBotBlockBots.value = val;
  });
}

async function onToggleAntiBotBlockSuspicious(val: boolean) {
  await updateSetting({ antiBot: { blockSuspicious: val } }, () => {
    antiBotBlockSuspicious.value = val;
  });
}

async function onToggleAntiBotBlockThreatIPs(val: boolean) {
  await updateSetting({ antiBot: { blockThreatIPs: val } }, () => {
    antiBotBlockThreatIPs.value = val;
  });
}

async function onToggleAntiBotLogHeaders(val: boolean) {
  await updateSetting({ antiBot: { logHeaders: val } }, () => {
    antiBotLogHeaders.value = val;
  });
}

async function onSaveAntiBotAllowedUa() {
  const list = antiBotAllowedUa.value.split('\n').map(s => s.trim()).filter(s => s);
  await updateSetting({ antiBot: { allowedUserAgents: list } }, () => {
    antiBotAllowedUaOriginal.value = antiBotAllowedUa.value;
  });
}

async function onSaveAntiBotBlockedUa() {
  const list = antiBotBlockedUa.value.split('\n').map(s => s.trim()).filter(s => s);
  await updateSetting({ antiBot: { blockedUserAgents: list } }, () => {
    antiBotBlockedUaOriginal.value = antiBotBlockedUa.value;
  });
}

onMounted(async () => {
  const s = await configApi.getSystemSettings();

  forwardClientUserAgent.value = !!s.forwardClientUserAgent;
  skipUpstreamSslVerify.value = !!s.skipUpstreamSslVerify;

  // 加载反爬虫配置
  if (s.antiBot) {
    antiBotEnabled.value = s.antiBot.enabled;
    antiBotBlockBots.value = s.antiBot.blockBots;
    antiBotBlockSuspicious.value = s.antiBot.blockSuspicious;
    antiBotBlockThreatIPs.value = s.antiBot.blockThreatIPs;
    antiBotLogOnly.value = s.antiBot.logOnly;
    antiBotLogHeaders.value = s.antiBot.logHeaders;
    antiBotAllowedUa.value = s.antiBot.allowedUserAgents.join('\n');
    antiBotBlockedUa.value = s.antiBot.blockedUserAgents.join('\n');
    antiBotAllowedUaOriginal.value = antiBotAllowedUa.value;
    antiBotBlockedUaOriginal.value = antiBotBlockedUa.value;
  }
});
</script>

<style scoped>
.security-settings {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}

.setting-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}

.setting-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

.setting-field > button {
  justify-self: start;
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

.notice-title {
  display: block;
  font-weight: 600;
}
</style>
