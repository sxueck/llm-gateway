<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Dialog from "primevue/dialog";
import Drawer from "primevue/drawer";
import Message from "primevue/message";
import MultiSelect from "primevue/multiselect";
import Select from "primevue/select";
import Tag from "primevue/tag";
import Textarea from "primevue/textarea";
import ToggleSwitch from "primevue/toggleswitch";
import { useConfirm } from "primevue/useconfirm";
import { Info, LoaderCircle, Plus, RefreshCw } from "lucide-vue-next";
import { modelApi } from "@/api/model";
import {
  workerPluginApi,
  type PluginEnrollment,
  type PublishPluginPayload,
  type WorkerPluginVersion,
} from "@/api/worker-plugin";
import { formatTimestamp } from "@/utils/common";
import PageHeader from "@/components/PageHeader.vue";
import DescriptionItem from "@/components/ui/DescriptionItem.vue";
import DescriptionList from "@/components/ui/DescriptionList.vue";
import Panel from "@/components/ui/Panel.vue";
import Divider from "primevue/divider";
import { useNotify } from "@/composables/useNotify";

const notify = useNotify();
const confirm = useConfirm();
const { t, tm } = useI18n();
// The localized example contains literal JSON braces, not i18n interpolation.
const bundlePlaceholder = computed(() => tm("workerPlugins.bundlePlaceholder") as string);
const loading = ref(false);
const plugins = ref<WorkerPluginVersion[]>([]);
const enrollments = ref<PluginEnrollment[]>([]);
const selectedPlugin = ref<WorkerPluginVersion | null>(null);
const showDetails = ref(false);
const showPublishModal = ref(false);
const publishBundleText = ref("");
const publishing = ref(false);
const confirmationOpen = ref(false);
const pendingToggles = ref(new Map<string, { version: string; enabled: boolean }>());

const enabledModelNames = ref<string[]>([]);
const modelsLoading = ref(false);
const modelsLoadFailed = ref(false);
const policyDefault = ref<string | null>(null);
const policyOptional = ref<string[]>([]);
const savingPolicy = ref(false);

const policyEditable = computed(() => {
  const plugin = selectedPlugin.value;
  return plugin?.profile_source === "deployment" &&
    (plugin.status === "published" || plugin.status === "deprecated");
});
const readonlyOptional = computed(() => (selectedPlugin.value?.allowed_profiles ?? [])
  .filter((name) => name !== selectedPlugin.value?.model_profile));
const defaultOptions = computed(() => [...new Set([
  ...enabledModelNames.value, ...(policyDefault.value ? [policyDefault.value] : []),
])]);
const optionalOptions = computed(() => [...new Set([...enabledModelNames.value, ...policyOptional.value])]
  .filter((name) => name !== policyDefault.value));
const unavailableProfiles = computed(() => [policyDefault.value, ...policyOptional.value]
  .filter((name): name is string => name !== null && !enabledModelNames.value.includes(name)));
const policyDisabled = computed(() => modelsLoading.value || modelsLoadFailed.value || savingPolicy.value);

async function loadModels() {
  if (modelsLoading.value) return;
  modelsLoading.value = true;
  modelsLoadFailed.value = false;
  try {
    const { models } = await modelApi.getAll();
    enabledModelNames.value = [...new Set(models.filter((model) => model.enabled).map((model) => model.name))]
      .sort((a, b) => a.localeCompare(b));
  } catch {
    modelsLoadFailed.value = true;
  } finally {
    modelsLoading.value = false;
  }
}

function setPolicyDefault(name: string) {
  policyDefault.value = name;
  policyOptional.value = policyOptional.value.filter((model) => model !== name);
}

async function saveModelPolicy() {
  const plugin = selectedPlugin.value;
  const defaultProfile = policyDefault.value;
  if (!plugin || !policyEditable.value || !defaultProfile || policyDisabled.value || unavailableProfiles.value.length) return;
  savingPolicy.value = true;
  try {
    await workerPluginApi.updateModelPolicy(plugin.id, plugin.version, {
      model_profiles: [defaultProfile, ...policyOptional.value],
    });
    notify.success(t("workerPlugins.policy.saved"));
    await load();
  } catch (error: any) {
    notify.error(error?.message || t("workerPlugins.policy.saveFailed"));
  } finally {
    savingPolicy.value = false;
  }
}

const enrollmentByPlugin = computed(() => {
  const map = new Map<string, PluginEnrollment>();
  for (const enrollment of enrollments.value) {
    map.set(enrollment.plugin_id, enrollment);
  }
  return map;
});

const selectedEnrollment = computed(() =>
  selectedPlugin.value
    ? enrollmentByPlugin.value.get(selectedPlugin.value.id)
    : undefined,
);

async function load() {
  loading.value = true;
  try {
    const res = await workerPluginApi.list();
    plugins.value = res.plugins;
    enrollments.value = res.enrollments;
    if (selectedPlugin.value) {
      selectedPlugin.value =
        res.plugins.find(
          (plugin) =>
            plugin.id === selectedPlugin.value?.id &&
            plugin.version === selectedPlugin.value?.version,
        ) ?? null;
      if (!selectedPlugin.value) showDetails.value = false;
    }
  } catch (error: any) {
    notify.error(error?.message || t("workerPlugins.loadFailed"));
  } finally {
    loading.value = false;
  }
}

const statusSeverity: Record<
  WorkerPluginVersion["status"],
  "success" | "warn" | "danger" | "secondary"
> = {
  published: "success",
  deprecated: "warn",
  revoked: "danger",
  draft: "secondary",
};

const statusLabel = computed(() => ({
  published: t("workerPlugins.status.published"),
  deprecated: t("workerPlugins.status.deprecated"),
  revoked: t("workerPlugins.status.revoked"),
  draft: t("workerPlugins.status.draft"),
}));

function isEnabled(row: WorkerPluginVersion) {
  const pending = pendingToggles.value.get(row.id);
  if (pending?.version === row.version) return pending.enabled;
  const enrollment = enrollmentByPlugin.value.get(row.id);
  return !enrollment || (enrollment.enabled && enrollment.version === row.version);
}

function isDefaultVersion(row: WorkerPluginVersion) {
  const enrollment = enrollmentByPlugin.value.get(row.id);
  return enrollment?.is_default && enrollment.version === row.version;
}

function openDetails(row: WorkerPluginVersion) {
  selectedPlugin.value = row;
  policyDefault.value = row.model_profile;
  policyOptional.value = readonlyOptional.value;
  showDetails.value = true;
  if (policyEditable.value) void loadModels();
}

async function toggleEnabled(row: WorkerPluginVersion, enabled: boolean) {
  if (pendingToggles.value.has(row.id)) return;
  const current = enrollmentByPlugin.value.get(row.id);
  pendingToggles.value.set(row.id, { version: row.version, enabled });
  try {
    await workerPluginApi.enroll(row.id, {
      version: row.version,
      enabled,
      is_default: enabled ? (current?.is_default ?? false) : false,
    });
    await load();
  } catch (error: any) {
    notify.error(error?.message || t("workerPlugins.enrollFailed"));
  } finally {
    pendingToggles.value.delete(row.id);
  }
}

async function setDefault(row: WorkerPluginVersion) {
  try {
    await workerPluginApi.enroll(row.id, {
      version: row.version,
      enabled: true,
      is_default: true,
    });
    await load();
  } catch (error: any) {
    notify.error(error?.message || t("workerPlugins.setDefaultFailed"));
  }
}

async function transition(
  row: WorkerPluginVersion,
  action: "deprecate" | "republish" | "revoke",
) {
  try {
    await workerPluginApi[action](row.id, row.version);
    notify.success(t("workerPlugins.statusUpdated", { id: row.id, version: row.version }));
    await load();
  } catch (error: any) {
    notify.error(error?.message || t("workerPlugins.statusUpdateFailed"));
  }
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

async function removeVersion(row: WorkerPluginVersion) {
  try {
    await workerPluginApi.remove(row.id, row.version);
    notify.success(t("workerPlugins.deleted", { id: row.id, version: row.version }));
    if (
      selectedPlugin.value?.id === row.id &&
      selectedPlugin.value?.version === row.version
    ) {
      showDetails.value = false;
      selectedPlugin.value = null;
    }
    await load();
  } catch (error: any) {
    notify.error(errorText(error, t("workerPlugins.deleteFailed")));
  }
}

async function unenroll(row: WorkerPluginVersion) {
  try {
    await workerPluginApi.unenroll(row.id);
    notify.success(t("workerPlugins.unenrolled", { id: row.id }));
    await load();
  } catch (error: any) {
    notify.error(errorText(error, t("workerPlugins.unenrollFailed")));
  }
}

async function submitPublish() {
  if (publishing.value) return;
  let payload: PublishPluginPayload;
  try {
    payload = JSON.parse(publishBundleText.value);
  } catch {
    notify.error(t("workerPlugins.bundleInvalid"));
    return;
  }
  if (!payload?.manifest || !payload?.files) {
    notify.error(t("workerPlugins.bundleFields"));
    return;
  }
  publishing.value = true;
  try {
    const res = await workerPluginApi.publish(payload);
    notify.success(t("workerPlugins.published", { id: res.id, version: res.version }));
    showPublishModal.value = false;
    publishBundleText.value = "";
    await load();
  } catch (error: any) {
    notify.error(error?.message || t("workerPlugins.publishFailed"));
  } finally {
    publishing.value = false;
  }
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

const latestVersionByPlugin = computed(() => {
  const map = new Map<string, string>();
  for (const plugin of plugins.value) {
    const current = map.get(plugin.id);
    if (!current || compareVersions(plugin.version, current) > 0) {
      map.set(plugin.id, plugin.version);
    }
  }
  return map;
});

function rowClassName(row: WorkerPluginVersion) {
  return row.status === "revoked" ? "plugin-row-revoked" : "";
}

function pluginKey(row: WorkerPluginVersion) {
  return `${row.id}@${row.version}`;
}

function confirmVersionAction(
  row: WorkerPluginVersion,
  action: "unenroll" | "revoke" | "deleteVersion",
  target: HTMLElement,
) {
  const label = action === "unenroll"
    ? t("workerPlugins.unenroll")
    : action === "revoke"
      ? t("workerPlugins.revoke")
      : t("workerPlugins.deleteVersion");
  const message = action === "unenroll"
    ? t("workerPlugins.unenrollConfirm")
    : action === "revoke"
      ? t("workerPlugins.revokeConfirm")
      : t("workerPlugins.deleteConfirm", { id: row.id, version: row.version });
  const dismiss = () => { confirmationOpen.value = false; };
  confirmationOpen.value = true;
  confirm.require({
    target,
    header: label,
    message,
    acceptLabel: label,
    rejectLabel: t("common.cancel"),
    acceptProps: { severity: "danger" },
    rejectProps: { severity: "secondary", variant: "outlined" },
    defaultFocus: "reject",
    onHide: dismiss,
    reject: dismiss,
    accept: () => {
      dismiss();
      if (action === "unenroll") void unenroll(row);
      else if (action === "revoke") void transition(row, "revoke");
      else void removeVersion(row);
    },
  });
}

onMounted(load);
onBeforeUnmount(() => {
  if (confirmationOpen.value) confirm.close();
});
</script>

<template>
  <div class="worker-plugins-view">
    <PageHeader
      eyebrow="EXPERIMENTAL"
      :title="t('workerPlugins.title')"
      :subtitle="t('workerPlugins.subtitle')"
    >
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading" @click="load">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          {{ t('common.refresh') }}
        </Button>
        <Button size="small" @click="showPublishModal = true">
          <Plus :size="14" aria-hidden="true" />
          {{ t('workerPlugins.publish') }}
        </Button>
      </template>
    </PageHeader>

    <Panel class="plugin-panel">
      <Message severity="info" :closable="false" class="plugin-notice">
        <template #icon="{ class: iconClass }"><Info :class="iconClass" :size="16" aria-hidden="true" /></template>
        {{ t('workerPlugins.immutableHint') }}
      </Message>

      <DataTable
        :value="plugins"
        :loading="loading"
        size="small"
        :row-class="rowClassName"
        :data-key="pluginKey"
        table-style="min-width: 795px"
        :pt="{ tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('workerPlugins.title') } }"
      >
        <Column field="name" :header="t('workerPlugins.colVersion')" style="min-width: 230px">
          <template #body="{ data: row }">
            <div class="plugin-identity">
              <div class="inline-controls">
                <strong>{{ row.name }}</strong>
                <Tag :value="`v${row.version}`" severity="secondary" />
                <Tag v-if="latestVersionByPlugin.get(row.id) === row.version && row.status !== 'revoked'" severity="success" :value="t('workerPlugins.latest')" />
              </div>
              <code class="plugin-identity-id">{{ row.id }}</code>
            </div>
          </template>
        </Column>
        <Column field="status" :header="t('common.status')">
          <template #body="{ data: row }">
            <Tag :severity="statusSeverity[row.status as WorkerPluginVersion['status']]" :value="statusLabel[row.status as WorkerPluginVersion['status']]" />
          </template>
        </Column>
        <Column :header="t('workerPlugins.colRuntime')" style="min-width: 190px">
          <template #body="{ data: row }">
            <div class="configuration-summary">
              <code class="configuration-profile">{{ row.model_profile ?? t('workerPlugins.modelProfileNotConfigured') }}</code>
              <span>{{ t('workerPlugins.toolCount', { count: row.tools.length }) }}</span>
              <span>{{ t('workerPlugins.turnBudget', { turns: row.max_turns, seconds: row.timeout_seconds }) }}</span>
            </div>
          </template>
        </Column>
        <Column :header="t('workerPlugins.colMine')" style="min-width: 170px">
          <template #body="{ data: row }">
            <span v-if="row.status === 'revoked'" class="muted-value">{{ t('workerPlugins.unavailable') }}</span>
            <div v-else class="inline-controls">
              <ToggleSwitch
                :model-value="isEnabled(row)"
                :disabled="pendingToggles.has(row.id)"
                :aria-label="`${t('workerPlugins.enrollment')}: ${row.name} v${row.version}`"
                @update:model-value="toggleEnabled(row, $event)"
              />
              <Tag v-if="isDefaultVersion(row)" severity="info" :value="t('common.default')" />
              <Button v-else size="small" variant="text" :disabled="row.status === 'draft' || pendingToggles.has(row.id)" @click="setDefault(row)">
                {{ t('workerPlugins.setDefault') }}
              </Button>
            </div>
          </template>
        </Column>
        <Column body-class="plugin-detail-cell">
          <template #body="{ data: row }">
            <Button size="small" severity="secondary" variant="outlined" @click="openDetails(row)">{{ t('workerPlugins.details') }}</Button>
          </template>
        </Column>
        <template #empty><div class="table-empty">{{ t('common.noData') }}</div></template>
      </DataTable>
    </Panel>

    <Drawer
      v-model:visible="showDetails"
      position="right"
      style="width: min(480px, 100vw)"
      :close-on-escape="!confirmationOpen"
      :aria-label="selectedPlugin?.name ?? t('workerPlugins.details')"
      :close-button-props="{ 'aria-label': t('common.close') }"
    >
      <template #header>
        <div v-if="selectedPlugin" class="drawer-title">
          <strong>{{ selectedPlugin.name }}</strong>
          <Tag :severity="statusSeverity[selectedPlugin.status]" :value="statusLabel[selectedPlugin.status]" />
          <Button size="small" severity="secondary" variant="text" :disabled="loading" @click="load">
            <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
            {{ t('common.refresh') }}
          </Button>
        </div>
      </template>

      <div v-if="selectedPlugin" class="drawer-body">
        <code class="plugin-id">{{ selectedPlugin.id }}@{{ selectedPlugin.version }}</code>
        <p class="plugin-description">{{ selectedPlugin.description || t('workerPlugins.noDescription') }}</p>

        <DescriptionList single>
          <DescriptionItem :label="t('workerPlugins.budget')">
            {{ t('workerPlugins.budgetValue', { turns: selectedPlugin.max_turns, seconds: selectedPlugin.timeout_seconds }) }}
          </DescriptionItem>
          <DescriptionItem :label="t('workerPlugins.publishedAt')">
            {{ selectedPlugin.published_at ? formatTimestamp(selectedPlugin.published_at) : "—" }}
          </DescriptionItem>
          <DescriptionItem :label="t('agentRunDetail.metaFields.digest')">
            <code class="digest-value">{{ selectedPlugin.digest }}</code>
          </DescriptionItem>
        </DescriptionList>

        <section class="detail-section policy-section">
          <div class="inline-controls">
            <span class="section-label">{{ t('workerPlugins.policy.title') }}</span>
            <Tag
              :severity="selectedPlugin.profile_source === 'deployment' ? 'info' : 'secondary'"
              :value="t(selectedPlugin.profile_source === 'deployment' ? 'workerPlugins.policy.sourceDeployment' : 'workerPlugins.policy.sourceManifest')"
            />
          </div>
          <p>{{ t(selectedPlugin.profile_source === 'deployment' ? 'workerPlugins.policy.sourceDeploymentHint' : 'workerPlugins.policy.sourceManifestHint') }}</p>

          <template v-if="policyEditable">
            <Message v-if="modelsLoadFailed" severity="error" :closable="false">
              {{ t('workerPlugins.policy.modelsLoadFailed') }}
              <Button size="small" severity="secondary" variant="text" @click="loadModels">{{ t('workerPlugins.policy.retry') }}</Button>
            </Message>
            <Message v-else-if="!modelsLoading && !enabledModelNames.length" severity="warn" :closable="false">
              {{ t('workerPlugins.policy.noEnabledModels') }}
            </Message>
            <Message v-else-if="!modelsLoading && unavailableProfiles.length" severity="warn" :closable="false">
              {{ t('workerPlugins.policy.unavailable', { models: unavailableProfiles.join(', ') }) }}
            </Message>
            <div class="policy-field">
              <label for="policy-default">{{ t('workerPlugins.policy.defaultProfile') }}</label>
              <Select
                input-id="policy-default"
                :model-value="policyDefault"
                :options="defaultOptions"
                :placeholder="t('workerPlugins.modelProfileNotConfigured')"
                :disabled="policyDisabled"
                :loading="modelsLoading"
                filter
                @update:model-value="setPolicyDefault"
              />
            </div>
            <div class="policy-field">
              <label for="policy-optional">{{ t('workerPlugins.policy.optionalProfiles') }}</label>
              <MultiSelect
                v-model="policyOptional"
                input-id="policy-optional"
                :options="optionalOptions"
                :disabled="policyDisabled"
                :selection-limit="99"
                filter
                display="chip"
              />
            </div>
            <p v-if="!selectedPlugin.allow_client_override">{{ t('workerPlugins.policy.overrideOffHint') }}</p>
            <Button
              :loading="savingPolicy"
              :disabled="policyDisabled || !policyDefault || unavailableProfiles.length > 0"
              @click="saveModelPolicy"
            >
              {{ t('common.save') }}
            </Button>
          </template>
          <template v-else>
            <DescriptionList single>
              <DescriptionItem :label="t('workerPlugins.policy.defaultProfile')">
                {{ selectedPlugin.model_profile ?? t('workerPlugins.modelProfileNotConfigured') }}
              </DescriptionItem>
              <DescriptionItem v-if="readonlyOptional.length" :label="t('workerPlugins.policy.optionalProfiles')">
                <div class="inline-controls">
                  <Tag v-for="profile in readonlyOptional" :key="profile" :value="profile" severity="secondary" />
                </div>
              </DescriptionItem>
            </DescriptionList>
            <p v-if="!selectedPlugin.allow_client_override">{{ t('workerPlugins.policy.overrideOffHint') }}</p>
          </template>
        </section>

        <section class="detail-section">
          <span class="section-label">{{ t('workerPlugins.allowedTools') }}</span>
          <div class="inline-controls">
            <Tag v-for="tool in selectedPlugin.tools" :key="tool" :value="tool" severity="secondary" />
          </div>
        </section>

        <section
          v-if="selectedPlugin.status !== 'revoked' || selectedEnrollment"
          class="detail-section enrollment-section"
        >
          <div>
            <span class="section-label">{{ t('workerPlugins.enrollment') }}</span>
            <p v-if="selectedPlugin.status === 'revoked'">{{ t('workerPlugins.revokedHint') }}</p>
            <p v-else>{{ isEnabled(selectedPlugin) ? t('workerPlugins.enrollmentEnabled') : t('workerPlugins.enrollmentDisabled') }}</p>
          </div>
          <div class="inline-controls">
            <ToggleSwitch
              v-if="selectedPlugin.status !== 'revoked'"
              :model-value="isEnabled(selectedPlugin)"
              :disabled="pendingToggles.has(selectedPlugin.id)"
              :aria-label="t('workerPlugins.enrollment')"
              @update:model-value="toggleEnabled(selectedPlugin!, $event)"
            />
            <Button
              v-if="selectedEnrollment"
              size="small"
              variant="text"
              :disabled="pendingToggles.has(selectedPlugin.id)"
              @click="confirmVersionAction(selectedPlugin, 'unenroll', $event.currentTarget as HTMLElement)"
            >
              {{ t('workerPlugins.unenroll') }}
            </Button>
          </div>
        </section>

        <Button
          v-if="selectedPlugin.status !== 'revoked' && !isDefaultVersion(selectedPlugin)"
          fluid
          severity="info"
          variant="outlined"
          :disabled="pendingToggles.has(selectedPlugin.id)"
          @click="setDefault(selectedPlugin)"
        >
          {{ t('workerPlugins.setDefaultVersion') }}
        </Button>

        <Divider style="margin: 24px 0" />

        <section class="detail-section">
          <span class="section-label danger-label">{{ t('workerPlugins.versionStatus') }}</span>
          <p>{{ t('workerPlugins.statusHint') }}</p>
          <div class="inline-controls">
            <Button
              v-if="selectedPlugin.status === 'published'"
              size="small"
              @click="transition(selectedPlugin, 'deprecate')"
            >
              {{ t('workerPlugins.markDeprecated') }}
            </Button>
            <Button
              v-if="selectedPlugin.status === 'deprecated'"
              size="small"
              variant="outlined"
              @click="transition(selectedPlugin, 'republish')"
            >
              {{ t('workerPlugins.republish') }}
            </Button>
            <Button
              v-if="selectedPlugin.status === 'published' || selectedPlugin.status === 'deprecated'"
              size="small"
              severity="danger"
              variant="outlined"
              @click="confirmVersionAction(selectedPlugin, 'revoke', $event.currentTarget as HTMLElement)"
            >
              {{ t('workerPlugins.revoke') }}
            </Button>
            <Button
              size="small"
              severity="danger"
              @click="confirmVersionAction(selectedPlugin, 'deleteVersion', $event.currentTarget as HTMLElement)"
            >
              {{ t('workerPlugins.deleteVersion') }}
            </Button>
          </div>
        </section>
      </div>
    </Drawer>

    <Dialog
      v-model:visible="showPublishModal"
      modal
      :draggable="false"
      :header="t('workerPlugins.publishTitle')"
      :close-button-props="{ 'aria-label': t('common.close') }"
      style="width: min(720px, 92vw)"
    >
      <div class="publish-body">
        <Message severity="warn" :closable="false">
          {{ t('workerPlugins.publishHint') }}
        </Message>
        <Textarea
          v-model="publishBundleText"
          :aria-label="t('workerPlugins.bundleLabel', 'Plugin bundle JSON')"
          :placeholder="bundlePlaceholder"
          :rows="14"
          class="bundle-input"
        />
      </div>
      <template #footer>
        <Button severity="secondary" variant="outlined" @click="showPublishModal = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="publishing" @click="submitPublish">
          <LoaderCircle v-if="publishing" :size="14" class="spin" aria-hidden="true" />
          {{ t('workerPlugins.publishAction') }}
        </Button>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.worker-plugins-view {
  max-width: 1440px;
  margin: 0 auto;
}

.plugin-panel {
  padding-top: 14px;
}

.section-label {
  color: var(--color-muted);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.plugin-description,
.detail-section p {
  margin: 0;
  color: var(--color-muted);
  font-size: 13px;
  line-height: 1.7;
}

.plugin-notice {
  margin-bottom: 16px;
}

.plugin-id,
.digest-value {
  color: var(--color-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.drawer-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.drawer-title strong {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.drawer-body {
  display: grid;
  gap: 20px;
}

.plugin-id {
  display: block;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--color-neutral-50);
}

.detail-section {
  display: grid;
  gap: 8px;
}

.policy-section {
  padding: 12px;
  border: 1px solid var(--color-edge);
  border-radius: 8px;
}

.policy-field {
  display: grid;
  gap: 6px;
}

.policy-field > label {
  font-size: 13px;
  font-weight: 600;
}

.enrollment-section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px;
  border: 1px solid var(--color-edge);
  border-radius: 8px;
}

.danger-label {
  color: var(--color-error);
}
.plugin-identity {
  display: grid;
  gap: 2px;
}

.inline-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.plugin-identity strong {
  color: var(--color-ink);
  font-weight: 600;
}

.plugin-identity-id {
  color: var(--color-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.configuration-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  color: var(--color-muted);
  font-size: 12px;
}

.configuration-summary > :not(:last-child)::after {
  margin-left: 8px;
  color: var(--color-neutral-500);
  content: "·";
}

.configuration-profile {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--color-neutral-50);
  font-size: 12px;
}

.muted-value {
  color: var(--color-text-muted);
}

.plugin-panel :deep(.plugin-row-revoked) {
  opacity: 0.55;
}

.plugin-panel :deep(.plugin-row-revoked):hover {
  opacity: 0.8;
}
.plugin-panel :deep(.plugin-detail-cell) {
  text-align: right;
}
.table-empty {
  padding: 24px 0;
  color: var(--color-muted);
  text-align: center;
}
.publish-body {
  display: grid;
  gap: 16px;
}
.bundle-input {
  width: 100%;
  max-height: 45vh;
  font-family: var(--font-mono);
  resize: vertical;
}
@media (max-width: 450px) {
  .enrollment-section {
    align-items: flex-start;
    flex-direction: column;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .spin {
    animation: spin 0.9s linear infinite;
  }
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
