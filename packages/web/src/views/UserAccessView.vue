<template>
  <div class="user-access-view ui-body">
    <PageHeader eyebrow="ADMIN" :title="t('userAccess.title')" :subtitle="t('userAccess.subtitle')">
      <template #actions>
        <Button size="small" severity="secondary" variant="outlined" :disabled="loading || roleSubmitting" @click="refresh">
          <LoaderCircle v-if="loading" :size="14" class="spin" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          {{ t('userAccess.refresh') }}
        </Button>
      </template>
    </PageHeader>

    <Panel flush>
      <Message severity="warn" class="binding-notice">{{ t('userAccess.bindingRiskNotice') }}</Message>
      <DataTable :value="users" :loading="loading" :aria-busy="loading" data-key="id" size="small" scrollable>
        <template #empty><span v-if="!loading">{{ t('common.noData') }}</span></template>
        <Column field="username" :header="t('userAccess.colUsername')" />
        <Column field="id" :header="t('userAccess.colUserId')">
          <template #body="{ data }"><span class="user-id-cell">{{ data.id }}</span></template>
        </Column>
        <Column field="role" :header="t('userAccess.colRole')">
          <template #body="{ data }">
            <Tag :severity="data.role === 'admin' ? 'warn' : 'secondary'">
              {{ data.role === 'admin' ? t('auth.role.admin') : t('auth.role.user') }}
            </Tag>
          </template>
        </Column>
        <Column :header="t('userAccess.colRoleActions')">
          <template #body="{ data }">
            <div class="role-actions">
              <Button
                size="small"
                severity="warn"
                variant="text"
                :disabled="loading || roleSubmitting || authStore.user?.id === data.id || data.role === 'admin'"
                @click="changeRole(data, 'admin')"
              >
                {{ t('userAccess.promote') }}
              </Button>
              <Button
                size="small"
                severity="danger"
                variant="text"
                :disabled="loading || roleSubmitting || authStore.user?.id === data.id || data.role !== 'admin'"
                @click="changeRole(data, 'user')"
              >
                {{ t('userAccess.demote') }}
              </Button>
            </div>
          </template>
        </Column>
        <Column :header="t('userAccess.colActions')">
          <template #body="{ data }">
            <Button size="small" variant="outlined" severity="secondary" :disabled="loading" @click="openBindings(data)">
              {{ t('userAccess.manageBindings') }}
            </Button>
          </template>
        </Column>
      </DataTable>
    </Panel>

    <Dialog
      v-model:visible="bindingsModalShow"
      :header="t('userAccess.bindingsModalTitle', { name: selectedUser?.username ?? '' })"
      :close-button-props="{ 'aria-label': t('common.close') }"
      :closable="!bindingSubmitting"
      :close-on-escape="!bindingSubmitting && !confirming"
      :draggable="false"
      modal
      :style="{ width: 'min(640px, calc(100% - 32px))' }"
      class="bindings-dialog"
    >
      <div class="bindings-content ui-body" :aria-busy="bindingsLoading || bindingSubmitting">
        <Message severity="warn">{{ t('userAccess.bindingRiskDetail') }}</Message>

        <div v-if="bindingsLoading" class="bindings-loading" role="status">
          <LoaderCircle :size="16" class="spin" aria-hidden="true" />
          {{ t('common.loading') }}
        </div>
        <template v-else>
          <div class="bindings-list">
            <p v-if="boundKeys.length === 0" class="bindings-empty">{{ t('userAccess.noBindings') }}</p>
            <div v-for="key in boundKeys" :key="key.id" class="binding-row">
              <span class="binding-name">{{ key.name }}</span>
              <Button size="small" severity="danger" variant="text" :disabled="bindingSubmitting" @click="unbind(key)">
                <LoaderCircle v-if="unbindingKeyId === key.id" :size="14" class="spin" aria-hidden="true" />
                {{ t('userAccess.unbind') }}
              </Button>
            </div>
          </div>

          <label for="new-virtual-keys" class="bind-label">{{ t('userAccess.bindNewSection') }}</label>
          <MultiSelect
            v-model="selectedNewKeyIds"
            input-id="new-virtual-keys"
            :options="unboundKeyOptions"
            option-label="label"
            option-value="value"
            :placeholder="t('userAccess.bindSelectPlaceholder')"
            :filter-placeholder="t('common.searchPlaceholder')"
            :pt="{ list: { 'aria-label': t('userAccess.bindNewSection') } }"
            :filter-message="t('common.totalCount', { count: '{0}' })"
            :selection-message="t('common.totalCount', { count: '{0}' })"
            :empty-message="t('common.noData')"
            :empty-filter-message="t('commandPalette.empty')"
            :empty-selection-message="t('userAccess.bindSelectPlaceholder')"
            :show-toggle-all="false"
            :disabled="bindingSubmitting"
            filter
            fluid
          />
          <div class="binding-actions">
            <Button
              v-if="selectedNewKeyIds.length"
              severity="secondary"
              variant="text"
              :disabled="bindingSubmitting"
              @click="selectedNewKeyIds = []"
            >
              {{ t('common.clear') }}
            </Button>
            <Button :disabled="bindingSubmitting || selectedNewKeyIds.length === 0" @click="confirmBind">
              <LoaderCircle v-if="bindSubmitting" :size="14" class="spin" aria-hidden="true" />
              {{ t('userAccess.bind') }}
            </Button>
          </div>
        </template>
      </div>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import Dialog from 'primevue/dialog';
import Message from 'primevue/message';
import MultiSelect from 'primevue/multiselect';
import Tag from 'primevue/tag';
import { useConfirm } from 'primevue/useconfirm';
import { LoaderCircle, RefreshCw } from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import Panel from '@/components/ui/Panel.vue';
import { useNotify } from '@/composables/useNotify';
import { userAccessApi } from '@/api/user-access';
import { virtualKeyApi } from '@/api/virtual-key';
import { useAuthStore } from '@/stores/auth';
import type { User, UserRole, VirtualKey } from '@/types';

const { t } = useI18n();
const notify = useNotify();
const confirm = useConfirm();
const authStore = useAuthStore();

const loading = ref(false);
const users = ref<User[]>([]);
const allKeys = ref<VirtualKey[]>([]);
const roleSubmitting = ref(false);
const confirming = ref(false);

const bindingsModalShow = ref(false);
const bindingsLoading = ref(false);
const bindSubmitting = ref(false);
const unbindingKeyId = ref<string | null>(null);
const bindingSubmitting = computed(() => bindSubmitting.value || unbindingKeyId.value !== null);
const selectedUser = ref<User | null>(null);
const boundKeys = ref<VirtualKey[]>([]);
const selectedNewKeyIds = ref<string[]>([]);
let bindingsSession = 0;

/** 已绑定到当前用户的密钥之外的候选，避免重复绑定。 */
const unboundKeyOptions = computed(() =>
  allKeys.value
    .filter((key) => !boundKeys.value.some((bound) => bound.id === key.id))
    .map((key) => ({ label: key.name, value: key.id }))
);

async function refresh() {
  loading.value = true;
  try {
    const [userList, keyList] = await Promise.all([
      userAccessApi.getAllUsers(),
      virtualKeyApi.getAll(),
    ]);
    users.value = userList;
    allKeys.value = keyList.virtualKeys;
  } catch (error) {
    notify.error(error instanceof Error ? error.message : t('userAccess.loadFailed'));
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);

function confirmAction(message: string, accept: () => void) {
  if (confirming.value) return;
  // PrimeVue dialogs listen for Escape on the document. Keep the bindings dialog open
  // when Escape dismisses the confirmation above it.
  confirming.value = true;
  const release = () => { confirming.value = false; };
  confirm.require({
    header: t('common.warning'),
    message,
    acceptLabel: t('common.confirm'),
    rejectLabel: t('common.cancel'),
    rejectProps: { severity: 'secondary', variant: 'outlined' },
    defaultFocus: 'reject',
    onHide: release,
    reject: release,
    accept: () => {
      release();
      accept();
    },
  });
}

function changeRole(row: User, nextRole: UserRole) {
  const canChange = () => !loading.value && !roleSubmitting.value && authStore.user?.id !== row.id && row.role !== nextRole;
  if (!canChange()) return;
  const key = nextRole === 'admin' ? 'userAccess.confirmPromote' : 'userAccess.confirmDemote';
  confirmAction(t(key, { name: row.username }), async () => {
    if (!canChange()) return;
    roleSubmitting.value = true;
    try {
      await userAccessApi.updateUserRole(row.id, nextRole);
      row.role = nextRole;
      notify.success(t('userAccess.roleUpdated', { name: row.username }));
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('userAccess.roleUpdateFailed'));
    } finally {
      roleSubmitting.value = false;
    }
  });
}

function isActiveBindingsSession(session: number) {
  return bindingsModalShow.value && bindingsSession === session;
}

async function openBindings(row: User) {
  const session = ++bindingsSession;
  selectedUser.value = row;
  boundKeys.value = [];
  selectedNewKeyIds.value = [];
  bindingsModalShow.value = true;
  bindingsLoading.value = true;
  try {
    const { virtualKeys } = await userAccessApi.getUserBindings(row.id);
    if (isActiveBindingsSession(session)) boundKeys.value = virtualKeys;
  } catch (error) {
    if (isActiveBindingsSession(session)) {
      notify.error(error instanceof Error ? error.message : t('userAccess.loadFailed'));
      bindingsModalShow.value = false;
    }
  } finally {
    if (bindingsSession === session) bindingsLoading.value = false;
  }
}

function unbind(key: VirtualKey) {
  const user = selectedUser.value;
  if (!user || bindingSubmitting.value) return;
  const session = bindingsSession;
  confirmAction(t('userAccess.confirmUnbind', { key: key.name, name: user.username }), async () => {
    if (!isActiveBindingsSession(session) || bindingSubmitting.value) return;
    unbindingKeyId.value = key.id;
    try {
      await userAccessApi.removeBinding(user.id, key.id);
      boundKeys.value = boundKeys.value.filter((item) => item.id !== key.id);
      selectedNewKeyIds.value = selectedNewKeyIds.value.filter((id) => id !== key.id);
      notify.success(t('userAccess.unbindSuccess'));
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('userAccess.unbindFailed'));
    } finally {
      unbindingKeyId.value = null;
    }
  });
}

function confirmBind() {
  const user = selectedUser.value;
  if (!user || bindingSubmitting.value || selectedNewKeyIds.value.length === 0) return;
  const session = bindingsSession;
  const nextIds = [...selectedNewKeyIds.value];
  // 绑定即授权：再次确认安全后果，避免误操作把明文密钥可见性开放给该用户。
  confirmAction(t('userAccess.confirmBindRisk', { name: user.username }), async () => {
    if (!isActiveBindingsSession(session) || bindingSubmitting.value) return;
    bindSubmitting.value = true;
    try {
      await userAccessApi.bindUserKeys(user.id, nextIds);
      const { virtualKeys } = await userAccessApi.getUserBindings(user.id);
      boundKeys.value = virtualKeys;
      selectedNewKeyIds.value = [];
      notify.success(t('userAccess.bindSuccess'));
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('userAccess.bindFailed'));
    } finally {
      bindSubmitting.value = false;
    }
  });
}
</script>

<style scoped>
.user-access-view {
  min-width: 0;
}

.binding-notice {
  margin: 12px;
}

.user-id-cell {
  color: var(--color-muted);
  font-family: var(--font-mono);
  font-size: var(--font-size-caption);
}

.role-actions,
.binding-actions {
  display: flex;
  gap: 6px;
}

.role-actions {
  white-space: nowrap;
}

.binding-actions {
  justify-content: flex-end;
}

.bindings-content,
.bindings-list {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.bindings-content {
  gap: 12px;
}

.binding-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--color-edge);
  border-radius: var(--radius-md);
}

.binding-name {
  overflow-wrap: anywhere;
}

.bind-label {
  font-weight: 600;
}

.bindings-empty,
.bindings-loading {
  margin: 0;
  color: var(--color-muted);
}

.bindings-loading {
  display: flex;
  align-items: center;
  gap: 8px;
}

@media (prefers-reduced-motion: no-preference) {
  .spin { animation: spin 0.9s linear infinite; }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
