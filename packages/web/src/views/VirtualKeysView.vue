<template>
  <div class="virtual-keys-view">
    <PageHeader eyebrow="ACCESS" :title="t('virtualKeys.title')">
      <template #actions>
        <Button size="small" @click="openCreate">
          <Plus :size="14" aria-hidden="true" />
          {{ t('virtualKeys.addKey') }}
        </Button>
      </template>
    </PageHeader>

    <Panel flush class="key-table-panel">
      <div class="table-toolbar">
        <div class="search-field">
          <InputText v-model="searchText" size="small" :placeholder="t('virtualKeys.searchPlaceholder')" :aria-label="t('common.search')" />
          <Button v-if="searchText" icon-only variant="text" severity="secondary" size="small" :aria-label="t('common.clear')" @click="searchText = ''">
            <X :size="14" aria-hidden="true" />
          </Button>
        </div>
        <Select v-model="enabledFilter" :options="enabledOptions" option-label="label" option-value="value" size="small" :aria-label="t('virtualKeys.colStatus')" />
        <SelectButton
          v-model="metricsPeriod"
          :options="metricsPeriodOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          size="small"
          :pt="{ root: { 'aria-label': t('common.time') } }"
        />
        <Button
          size="small"
          variant="outlined"
          :severity="checkedRowKeys.length ? 'warn' : 'secondary'"
          :disabled="!virtualKeyStore.virtualKeys.length"
          @click="openBatchQuotaModal"
        >
          <Gauge :size="14" aria-hidden="true" />
          {{ t('virtualKeys.quotaSettings') }}
        </Button>
        <Button size="small" severity="secondary" variant="outlined" :disabled="virtualKeyStore.loading" @click="refreshAll">
          <LoaderCircle v-if="virtualKeyStore.loading" class="spin" :size="14" aria-hidden="true" />
          <RefreshCw v-else :size="14" aria-hidden="true" />
          {{ t('virtualKeys.refresh') }}
        </Button>
      </div>

      <Message v-if="metricsError" severity="warn" closable :close-button-props="{ 'aria-label': t('common.close') }" class="metrics-message" @close="metricsError = ''">
        <div class="metrics-alert">
          <span>{{ t('virtualKeys.metricsLoadError', { message: metricsError }) }}</span>
          <Button size="small" severity="warn" variant="text" :disabled="metricsLoading" @click="refreshMetrics">
            <LoaderCircle v-if="metricsLoading" class="spin" :size="14" aria-hidden="true" />
            {{ t('virtualKeys.metricsRetry') }}
          </Button>
        </div>
      </Message>
      <div v-if="metricsNotes.length" class="metrics-notes">
        <span v-for="note in metricsNotes" :key="note">{{ note }}</span>
      </div>

      <DataTable
        v-model:first="first"
        v-model:rows="rows"
        v-model:selection="selectedRows"
        :select-all="allPageRowsSelected"
        :value="pagedKeys"
        :loading="virtualKeyStore.loading"
        :total-records="filteredKeys.length"
        :rows-per-page-options="[10, 20, 50]"
        :page-link-size="3"
        :sort-field="sortField"
        :sort-order="sortOrder"
        paginator-template="PrevPageLink PageLinks NextPageLink RowsPerPageDropdown CurrentPageReport"
        :current-page-report-template="t('virtualKeys.totalCount', { n: '{totalRecords}' })"
        data-key="id"
        table-style="min-width: 74rem"
        size="small"
        scrollable
        lazy
        paginator
        removable-sort
        :pt="{
          tableContainer: { tabindex: 0, role: 'region', 'aria-label': t('virtualKeys.title') },
          pcPaginator: {
            pcRowPerPageDropdown: { label: { 'aria-label': t('models.itemsPerPage') } }
          }
        }"
        @select-all-change="togglePageSelection"
        @sort="handleSorterUpdate"
      >
        <template #loadingicon><LoaderCircle class="spin" :size="24" aria-hidden="true" /></template>
        <template #empty>{{ t('common.noData') }}</template>
        <Column selection-mode="multiple" style="width: 3rem" />
        <Column :header="t('virtualKeys.colName')" field="name" sortable>
          <template #body="{ data }">
            <Button variant="link" size="small" class="key-name" :title="data.name" @click="openDrawer(data)">{{ data.name }}</Button>
          </template>
        </Column>
        <Column :header="t('virtualKeys.colKeyValue')" field="keyValue">
          <template #body="{ data }"><code class="key-mono">{{ maskedKey(data.keyValue) }}</code></template>
        </Column>
        <Column :header="t('virtualKeys.colModels')">
          <template #body="{ data }">
            <div v-if="modelChipsOf(data).length" class="model-chips">
              <Tag
                v-for="entry in modelChipsOf(data).slice(0, 2)"
                :key="entry.id"
                :value="entry.label"
                :severity="entry.resolved ? 'secondary' : 'warn'"
              />
              <span
                v-if="modelChipsOf(data).length > 2"
                v-tooltip.focus="modelChipsOf(data).map(entry => entry.label).join(', ')"
                tabindex="0"
                :title="modelChipsOf(data).map(entry => entry.label).join(', ')"
              >
                <Tag severity="secondary" :value="t('virtualKeys.modelsMore', { n: modelChipsOf(data).length - 2 })" />
              </span>
            </div>
            <template v-else>-</template>
          </template>
        </Column>
        <Column :header="t('virtualKeys.colStatus')">
          <template #body="{ data }">
            <ToggleSwitch
              :model-value="pendingToggleValues.get(data.id) ?? data.enabled"
              :disabled="pendingToggleValues.has(data.id)"
              :aria-label="`${t('virtualKeys.enabled')}: ${data.name}`"
              @update:model-value="handleToggleEnabled(data, $event)"
            >
              <template v-if="pendingToggleValues.has(data.id)" #handle>
                <LoaderCircle class="spin" :size="10" aria-hidden="true" />
              </template>
            </ToggleSwitch>
          </template>
        </Column>
        <Column :header="t('virtualKeys.requestLimits')">
          <template #body="{ data }">
            <div class="request-limits">
              <span
                v-if="!hasRequestLimits(data)"
                class="limit-unlimited"
                role="img"
                :aria-label="unlimitedLimitsLabel"
                :title="`${unlimitedLimitsLabel} · ${t('virtualKeys.concurrencyShort')} ${concurrencyLimitText(data)} · ${concurrencyTooltip}`"
              >
                <InfinityIcon :size="14" aria-hidden="true" />
                <span aria-hidden="true">/</span>
                <InfinityIcon :size="14" aria-hidden="true" />
              </span>
              <div v-else class="limit-values">
                <span class="limit-item">
                  <span class="limit-label">{{ t('virtualKeys.rateLimitShort') }}</span>
                  <span class="limit-value">{{ rateLimitText(data) }}</span>
                </span>
                <span class="limit-item" :title="concurrencyTooltip">
                  <span class="limit-label">{{ t('virtualKeys.concurrencyShort') }}</span>
                  <span class="limit-value">{{ concurrencyLimitText(data) }}</span>
                </span>
              </div>
              <Tag
                v-if="queuedOf(data) > 0"
                severity="warn"
                :value="t('virtualKeys.concurrencyQueued', { n: queuedOf(data) })"
              />
            </div>
          </template>
        </Column>
        <Column :header="t('virtualKeys.colRequests')" field="requestCount" sortable>
          <template #body="{ data }"><span class="key-mono">{{ metricOf(data)?.requestCount ?? missingMetric }}</span></template>
        </Column>
        <Column :header="t('virtualKeys.colTokens')" field="totalTokens" sortable>
          <template #body="{ data }"><span class="key-mono">{{ metricOf(data) ? formatTokenNumber(metricOf(data).totalTokens) : missingMetric }}</span></template>
        </Column>
        <Column :header="t('virtualKeys.colLastUsed')" field="lastUsedAt" sortable>
          <template #body="{ data }">{{ formatLastUsedAgo(metricOf(data)?.lastUsedAt ?? null) }}</template>
        </Column>
        <Column :header="t('virtualKeys.colActions')" frozen align-frozen="right">
          <template #body="{ data }">
            <div class="row-actions">
              <VirtualKeyQuotaButton
                :status="quotaStatusById[data.id] ?? null"
                :preview="quotaPreviewById[data.id]"
                @select="openSingleQuotaModal(data)"
              />
              <Button icon-only size="small" variant="text" severity="secondary" :aria-label="t('virtualKeys.copyKey')" :title="t('virtualKeys.copyKey')" @click="copyText(data.keyValue)">
                <Copy :size="15" aria-hidden="true" />
              </Button>
              <Button icon-only size="small" variant="text" severity="secondary" :aria-label="t('virtualKeys.rotate')" :title="t('virtualKeys.rotate')" @click="handleRotateClick(data)">
                <RotateCw :size="15" aria-hidden="true" />
              </Button>
              <Button icon-only size="small" variant="text" severity="secondary" :aria-label="t('virtualKeys.edit')" :title="t('virtualKeys.edit')" @click="handleEdit(data)">
                <Pencil :size="15" aria-hidden="true" />
              </Button>
              <Button icon-only size="small" variant="text" severity="danger" :aria-label="t('virtualKeys.remove')" :title="t('virtualKeys.remove')" :disabled="pendingDeleteIds.has(data.id)" @click="confirmDelete(data, $event)">
                <Trash2 :size="15" aria-hidden="true" />
              </Button>
            </div>
          </template>
        </Column>
      </DataTable>
    </Panel>

    <Dialog
      v-model:visible="showModal"
      :header="editingId ? t('virtualKeys.editKey') : t('virtualKeys.addKey')"
      modal
      :draggable="false"
      :closable="!submitting"
      :close-on-escape="!submitting"
      :close-button-props="{ 'aria-label': t('common.close') }"
      :style="{ width: 'min(92vw, 46rem)', maxHeight: '90dvh' }"
      class="key-dialog edit-dialog"
    >
      <form id="virtual-key-form" class="key-form" novalidate @submit.prevent="handleSubmit">
        <fieldset class="form-section" :disabled="submitting">
          <legend>{{ t('virtualKeys.formBasic') }}</legend>
          <div class="form-field">
            <label for="vk-name">{{ t('virtualKeys.keyName') }}</label>
            <div>
              <InputText
                id="vk-name"
                v-model="formValue.name"
                :placeholder="t('virtualKeys.keyNamePlaceholder')"
                :invalid="Boolean(formErrors.name)"
                :aria-describedby="formErrors.name ? 'vk-name-error' : undefined"
                required
                size="small"
                fluid
                @input="dirty.name = true"
                @blur="dirty.name && (touched.name = true)"
              />
              <small v-if="formErrors.name" id="vk-name-error" class="form-error">{{ formErrors.name }}</small>
            </div>
          </div>
          <div class="form-field">
            <label for="vk-models">{{ t('virtualKeys.models') }}</label>
            <div>
              <MultiSelect
                input-id="vk-models"
                :model-value="formValue.modelIds"
                :options="modelOptions"
                option-label="label"
                option-value="value"
                :placeholder="t('virtualKeys.modelsPlaceholder')"
                :invalid="Boolean(formErrors.modelIds)"
                :pt="{ hiddenInput: { 'aria-required': true, 'aria-describedby': formErrors.modelIds ? 'vk-models-error' : undefined } }"
                filter
                :filter-placeholder="t('common.searchPlaceholder')"
                :empty-filter-message="t('common.noData')"
                :empty-message="t('common.noData')"
                :show-toggle-all="false"
                show-clear
                size="small"
                fluid
                @update:model-value="updateModels"
              />
              <small v-if="formErrors.modelIds" id="vk-models-error" class="form-error">{{ formErrors.modelIds }}</small>
            </div>
          </div>
          <div class="form-field">
            <label for="vk-enabled">{{ t('virtualKeys.enabled') }}</label>
            <ToggleSwitch input-id="vk-enabled" v-model="formValue.enabled" />
          </div>
        </fieldset>

        <fieldset v-if="!editingId" class="form-section" :disabled="submitting">
          <legend>{{ t('virtualKeys.formAccess') }}</legend>
          <div class="form-field">
            <span id="vk-generate-mode">{{ t('virtualKeys.generateMode') }}</span>
            <div class="choice-row" role="radiogroup" aria-labelledby="vk-generate-mode">
              <label v-for="mode in keyModes" :key="mode.value" class="choice">
                <RadioButton v-model="formValue.keyType" name="vk-generate" :value="mode.value" size="small" />
                {{ mode.label }}
              </label>
            </div>
          </div>
          <div v-if="formValue.keyType === 'custom'" class="form-field">
            <label for="vk-custom-key">{{ t('virtualKeys.customKey') }}</label>
            <div>
              <InputText
                id="vk-custom-key"
                v-model="formValue.customKey"
                :placeholder="t('virtualKeys.customKeyPlaceholder')"
                :invalid="Boolean(formErrors.customKey)"
                :aria-describedby="formErrors.customKey ? 'vk-custom-error' : undefined"
                required
                size="small"
                fluid
                @input="dirty.customKey = true"
                @blur="dirty.customKey && (touched.customKey = true)"
              />
              <small v-if="formErrors.customKey" id="vk-custom-error" class="form-error">{{ formErrors.customKey }}</small>
            </div>
          </div>
          <div v-if="showOwnerField" class="form-field">
            <label for="vk-owner">{{ t('virtualKeys.personalOwner') }}</label>
            <div class="field-stack">
              <Select
                input-id="vk-owner"
                v-model="formValue.personalOwnerId"
                :options="ownerOptions"
                option-label="label"
                option-value="value"
                :placeholder="t('virtualKeys.personalOwnerPlaceholder')"
                :loading="ownersLoading"
                :empty-message="t('virtualKeys.personalOwnerEmpty')"
                filter
                :filter-placeholder="t('common.searchPlaceholder')"
                :empty-filter-message="t('common.noData')"
                show-clear
                size="small"
                fluid
              />
              <div v-if="ownersError" class="owner-error" role="alert">
                <span class="form-error">{{ t('virtualKeys.personalOwnerLoadFailed') }}</span>
                <Button size="small" severity="warn" variant="text" :disabled="ownersLoading" @click="loadOwners">
                  {{ t('virtualKeys.personalOwnerRetry') }}
                </Button>
              </div>
            </div>
          </div>
        </fieldset>

        <fieldset class="form-section" :disabled="submitting">
          <legend>{{ t('virtualKeys.requestLimits') }}</legend>
          <div class="form-field">
            <label for="vk-rate-limit">{{ t('virtualKeys.fieldRateLimit') }}</label>
            <InputNumber input-id="vk-rate-limit" v-model="formValue.rateLimit" :placeholder="t('virtualKeys.rateLimitPlaceholder')" :min="1" :max-fraction-digits="20" :use-grouping="false" size="small" fluid />
          </div>
          <div class="form-field">
            <label for="vk-max-concurrency">{{ t('virtualKeys.fieldConcurrency') }}</label>
            <InputNumber input-id="vk-max-concurrency" v-model="formValue.maxConcurrency" :placeholder="t('virtualKeys.maxConcurrencyPlaceholder')" :min="1" :max="1000" :use-grouping="false" size="small" fluid />
          </div>
          <div class="form-field">
            <label for="vk-queue-enabled">{{ t('virtualKeys.queueEnabled') }}</label>
            <ToggleSwitch input-id="vk-queue-enabled" v-model="formValue.queueEnabled" :disabled="formValue.maxConcurrency == null" />
          </div>
          <template v-if="formValue.queueEnabled && formValue.maxConcurrency != null">
            <div class="form-field">
              <label for="vk-queue-timeout">{{ t('virtualKeys.queueTimeout') }}</label>
              <InputNumber input-id="vk-queue-timeout" v-model="formValue.queueTimeoutSeconds" :min="1" :max="600" :use-grouping="false" size="small" fluid />
            </div>
            <div class="form-field">
              <label for="vk-max-queue-size">{{ t('virtualKeys.maxQueueSize') }}</label>
              <InputNumber input-id="vk-max-queue-size" v-model="formValue.maxQueueSize" :min="1" :max="10000" :use-grouping="false" size="small" fluid />
            </div>
          </template>
        </fieldset>

        <fieldset class="form-section" :disabled="submitting">
          <legend>{{ t('virtualKeys.formAdvanced') }}</legend>
          <div class="form-field">
            <label for="vk-cache">{{ t('virtualKeys.enableCache') }}</label>
            <ToggleSwitch input-id="vk-cache" v-model="formValue.cacheEnabled" />
          </div>
          <div class="form-field">
            <label for="vk-logging">{{ t('virtualKeys.disableLogging') }}</label>
            <ToggleSwitch input-id="vk-logging" v-model="formValue.disableLogging" />
          </div>
          <div class="form-field">
            <label for="vk-budget">{{ t('virtualKeys.contextBudget') }}</label>
            <div class="choice-row">
              <Select
                input-id="vk-budget"
                v-model="formValue.contextBudgetTokens"
                :options="contextBudgetOptions"
                option-label="label"
                option-value="value"
                :placeholder="t('virtualKeys.contextBudgetOff')"
                :pt="{ label: { 'aria-describedby': 'vk-budget-hint' } }"
                show-clear
                size="small"
              />
              <small id="vk-budget-hint" class="form-hint">{{ t('virtualKeys.contextBudgetHint') }}</small>
            </div>
          </div>
          <div class="form-field">
            <label for="vk-image">{{ t('virtualKeys.imageCompression') }}</label>
            <div class="choice-row">
              <ToggleSwitch input-id="vk-image" v-model="formValue.imageCompressionEnabled" :pt="{ input: { 'aria-describedby': 'vk-image-hint' } }" />
              <small id="vk-image-hint" class="form-hint">{{ t('virtualKeys.imageCompressionHint') }}</small>
            </div>
          </div>
          <div class="form-field">
            <label for="vk-zero-temp">{{ t('virtualKeys.interceptZeroTemp') }}</label>
            <div class="choice-row">
              <ToggleSwitch input-id="vk-zero-temp" v-model="formValue.interceptZeroTemperature" :pt="{ input: { 'aria-describedby': 'vk-zero-temp-hint' } }" />
              <InputNumber
                v-model="formValue.zeroTemperatureReplacement"
                :disabled="!formValue.interceptZeroTemperature"
                :aria-label="t('virtualKeys.policyZeroTempValue')"
                :min="0"
                :max="2"
                :step="0.1"
                :max-fraction-digits="20"
                size="small"
                class="temperature-input"
              />
              <small id="vk-zero-temp-hint" class="form-hint">{{ t('virtualKeys.interceptZeroTempHint') }}</small>
            </div>
          </div>
          <div class="form-field">
            <label for="vk-pii">{{ t('virtualKeys.piiProtection') }}</label>
            <div class="choice-row">
              <ToggleSwitch input-id="vk-pii" v-model="formValue.piiProtectionEnabled" :pt="{ input: { 'aria-describedby': 'vk-pii-hint' } }" />
              <small id="vk-pii-hint" class="form-hint">{{ t('virtualKeys.piiProtectionHint') }}</small>
            </div>
          </div>
        </fieldset>
      </form>
      <template #footer>
        <Button size="small" variant="outlined" severity="secondary" :disabled="submitting" @click="showModal = false">{{ t('virtualKeys.cancel') }}</Button>
        <Button size="small" type="submit" form="virtual-key-form" :disabled="submitting">
          <LoaderCircle v-if="submitting" class="spin" :size="14" aria-hidden="true" />
          {{ editingId ? t('virtualKeys.update') : t('virtualKeys.create') }}
        </Button>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="showRotateModal"
      :header="t('virtualKeys.rotateTitle')"
      modal
      :draggable="false"
      :closable="!rotating"
      :close-on-escape="!rotating"
      :close-button-props="{ 'aria-label': t('common.close') }"
      :style="{ width: 'min(92vw, 30rem)' }"
      class="key-dialog rotate-dialog"
    >
      <form id="rotate-key-form" class="key-form" @submit.prevent="handleRotate">
        <Message severity="warn" :closable="false">{{ t('virtualKeys.rotateWarning') }}</Message>
        <fieldset class="form-section" :disabled="rotating">
          <legend>{{ t('virtualKeys.formAccess') }}</legend>
          <div class="form-field">
            <span id="vk-rotate-mode">{{ t('virtualKeys.generateMode') }}</span>
            <div class="choice-row" role="radiogroup" aria-labelledby="vk-rotate-mode">
              <label v-for="mode in rotationModes" :key="mode.value" class="choice">
                <RadioButton v-model="rotateForm.keyType" name="vk-rotate" :value="mode.value" size="small" />
                {{ mode.label }}
              </label>
            </div>
          </div>
          <div v-if="rotateForm.keyType === 'custom'" class="form-field">
            <label for="vk-rotate-key">{{ t('virtualKeys.customKey') }}</label>
            <InputText id="vk-rotate-key" v-model="rotateForm.customKey" :placeholder="t('virtualKeys.customKeyPlaceholder')" size="small" fluid />
          </div>
        </fieldset>
      </form>
      <template #footer>
        <Button size="small" variant="outlined" severity="secondary" :disabled="rotating" @click="showRotateModal = false">{{ t('virtualKeys.cancel') }}</Button>
        <Button size="small" type="submit" severity="warn" form="rotate-key-form" :disabled="rotating">
          <LoaderCircle v-if="rotating" class="spin" :size="14" aria-hidden="true" />
          {{ t('virtualKeys.rotateConfirm') }}
        </Button>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="showKeyModal"
      :header="resultTitle"
      modal
      :draggable="false"
      :close-button-props="{ 'aria-label': t('common.close') }"
      :style="{ width: 'min(92vw, 40rem)' }"
      class="key-dialog result-dialog"
    >
      <div class="result-body">
        <Message severity="success" :closable="false">{{ resultMessage }}</Message>
        <div class="copy-row">
          <InputText :model-value="createdKeyValue" :aria-label="t('virtualKeys.fieldKeyValue')" class="key-mono" readonly />
          <Button size="small" variant="outlined" @click="copyText(createdKeyValue)">{{ t('virtualKeys.copy') }}</Button>
        </div>
        <Panel v-if="curlSnippets" :title="t('virtualKeys.curlTitle')" class="curl-panel">
          <p class="curl-base">{{ t('virtualKeys.curlBase', { base: curlBaseUrl }) }}</p>
          <p v-if="curlOriginAssumed" class="curl-base">{{ t('virtualKeys.curlOriginAssumed') }}</p>
          <div v-for="entry in curlEntries" :key="entry.label" class="curl-block">
            <div class="curl-block-head">
              <span>{{ entry.label }}</span>
              <Button size="small" variant="text" @click="copyText(entry.command)">{{ t('virtualKeys.copyCurl') }}</Button>
            </div>
            <pre class="curl-pre" tabindex="0">{{ entry.command }}</pre>
          </div>
        </Panel>
        <Message v-else-if="resultVirtualKey" severity="warn" :closable="false">{{ t('virtualKeys.curlNoModel') }}</Message>
      </div>
      <template #footer>
        <Button size="small" @click="showKeyModal = false">{{ t('virtualKeys.confirm') }}</Button>
      </template>
    </Dialog>

    <VirtualKeyQuotaModal
      v-model:show="showQuotaModal"
      :virtual-keys="virtualKeyStore.virtualKeys"
      :selected-ids="checkedRowKeys"
      :single-key-id="quotaSingleKeyId"
      @quota-changed="refreshVisibleQuotaStatus"
    />

    <Drawer
      v-model:visible="showDrawer"
      :header="t('virtualKeys.drawerTitle')"
      position="right"
      class="key-drawer"
      :aria-label="t('virtualKeys.drawerTitle')"
      :close-button-props="{ 'aria-label': t('common.close') }"
    >
      <div v-if="drawerKey">
        <Panel :title="t('virtualKeys.sectionBasic')">
          <DescriptionList single>
            <DescriptionItem :label="t('virtualKeys.keyName')" :value="drawerKey.name" />
            <DescriptionItem :label="t('virtualKeys.fieldKeyValue')">
              <code class="key-mono">{{ drawerKey.keyValue }}</code>
              <Button size="small" variant="text" @click="copyText(drawerKey.keyValue)">{{ t('virtualKeys.copy') }}</Button>
            </DescriptionItem>
            <DescriptionItem :label="t('virtualKeys.colStatus')" :value="drawerKey.enabled ? t('virtualKeys.filterEnabled') : t('virtualKeys.filterDisabled')" />
            <DescriptionItem :label="t('virtualKeys.fieldOwner')">
              <template v-if="bindingsLoading">{{ t('common.loading') }}</template>
              <template v-else-if="bindingsError">{{ t('userAccess.loadFailed') }}</template>
              <template v-else-if="boundUsers.length">{{ boundUsers.map(user => user.username).join(', ') }}</template>
              <template v-else>{{ t('common.noData') }}</template>
            </DescriptionItem>
            <DescriptionItem :label="t('virtualKeys.fieldRoutingStrategy')" :value="drawerKey.routingStrategy || '-'" />
            <DescriptionItem :label="t('virtualKeys.fieldProvider')" :value="drawerKey.providerId || '-'" />
            <DescriptionItem :label="t('virtualKeys.fieldSingleModel')" :value="drawerKey.modelId || '-'" />
            <DescriptionItem v-if="drawerKey.routingConfig" :label="t('virtualKeys.fieldRoutingConfig')">
              <code class="key-mono">{{ JSON.stringify(drawerKey.routingConfig) }}</code>
            </DescriptionItem>
          </DescriptionList>
        </Panel>
        <VirtualKeyLimits :virtual-key="drawerKey" />
        <Panel :title="t('virtualKeys.sectionModels')">
          <div class="model-chips">
            <Tag
              v-for="entry in drawerModelEntries"
              :key="entry.id"
              :value="entry.label"
              :severity="entry.resolved ? (entry.virtual ? 'info' : 'secondary') : 'warn'"
              :rounded="entry.resolved && entry.virtual"
            />
            <span v-if="!drawerModelEntries.length">-</span>
          </div>
        </Panel>
        <Panel :title="t('virtualKeys.sectionPolicy')">
          <DescriptionList single>
            <DescriptionItem :label="t('virtualKeys.policyCache')" :value="onOff(drawerKey.cacheEnabled)" />
            <DescriptionItem :label="t('virtualKeys.policyLogging')" :value="drawerKey.disableLogging ? t('virtualKeys.valueOff') : t('virtualKeys.valueOn')" />
            <DescriptionItem :label="t('virtualKeys.policyBudget')">
              {{
                drawerKey.contextBudgetTokens
                  ? `${drawerKey.contextBudgetTokens / 1000}K`
                  : t('virtualKeys.budgetOff')
              }}
            </DescriptionItem>
            <DescriptionItem :label="t('virtualKeys.policyImage')" :value="onOff(drawerKey.imageCompressionEnabled)" />
            <DescriptionItem :label="t('virtualKeys.policyZeroTemp')">
              {{
                drawerKey.interceptZeroTemperature
                  ? `${t('virtualKeys.valueOn')} · ${t('virtualKeys.policyZeroTempValue')} ${
                      drawerKey.zeroTemperatureReplacement ?? '-'
                    }`
                  : t('virtualKeys.valueOff')
              }}
            </DescriptionItem>
            <DescriptionItem :label="t('virtualKeys.policyPii')" :value="onOff(drawerKey.piiProtectionEnabled)" />
            <DescriptionItem :label="t('virtualKeys.policyNormalization')" :value="drawerKey.contextNormalizationEnabled === undefined ? t('virtualKeys.valueUnknown') : onOff(drawerKey.contextNormalizationEnabled)" />
          </DescriptionList>
        </Panel>
        <Panel :title="t('virtualKeys.sectionMeta')">
          <DescriptionList single>
            <DescriptionItem :label="t('virtualKeys.fieldCreatedAt')" :value="formatDateTime(drawerKey.createdAt)" />
            <DescriptionItem :label="t('virtualKeys.fieldUpdatedAt')" :value="formatDateTime(drawerKey.updatedAt)" />
          </DescriptionList>
        </Panel>
        <Button size="small" variant="outlined" @click="goToRequests(drawerKey.id)">
          <ExternalLink :size="14" aria-hidden="true" />
          {{ t('virtualKeys.viewRequests') }}
        </Button>
      </div>
    </Drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import type { DataTableSelectAllChangeEvent, DataTableSortEvent } from 'primevue/datatable'
import Dialog from 'primevue/dialog'
import Drawer from 'primevue/drawer'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import MultiSelect from 'primevue/multiselect'
import RadioButton from 'primevue/radiobutton'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import Tag from 'primevue/tag'
import ToggleSwitch from 'primevue/toggleswitch'
import vTooltip from 'primevue/tooltip'
import { useConfirm } from 'primevue/useconfirm'
import { Copy, ExternalLink, Gauge, Infinity as InfinityIcon, LoaderCircle, Pencil, Plus, RefreshCw, RotateCw, Trash2, X } from 'lucide-vue-next'
import { useVirtualKeyStore } from '@/stores/virtual-key'
import { useModelStore } from '@/stores/model'
import { useModelOptions } from '@/composables/useModelOptions'
import { virtualKeyApi, type VirtualKeyConcurrencyStatsResponse } from '@/api/virtual-key'
import { userAccessApi } from '@/api/user-access'
import { configApi } from '@/api/config'
import type { OpsPeriod } from '@/api/ops-metrics'
import type { User, VirtualKey } from '@/types'
import { formatDateTime } from '@/utils/date'
import { formatTokenNumber } from '@/utils/format'
import { buildVirtualKeyCurlSnippets } from '@/utils/curl-snippet'
import {
  VK_METRICS_BACKEND_DIMENSION_LIMIT,
  VK_METRICS_MAX_PAGES,
  VK_METRICS_PAGE_SIZE,
  collectBoundModelIds,
  createVirtualKeyMetricsLoader,
  filterVirtualKeys,
  pageVirtualKeys,
  resolveFirstModelIdentifier,
  type VirtualKeyEnabledFilter,
  type VirtualKeyMetricsData
} from '@/utils/virtual-key-helpers'
import { createDefaultVirtualKeyForm } from '@/types/virtual-key'
import { CONTEXT_BUDGET_TIERS } from '@llm-gateway/shared'
import PageHeader from '@/components/PageHeader.vue'
import VirtualKeyLimits from '@/components/VirtualKeyLimits.vue'
import VirtualKeyQuotaModal from '@/components/VirtualKeyQuotaModal.vue'
import DescriptionItem from '@/components/ui/DescriptionItem.vue'
import DescriptionList from '@/components/ui/DescriptionList.vue'
import Panel from '@/components/ui/Panel.vue'
import { useNotify } from '@/composables/useNotify'
import VirtualKeyQuotaButton from '@/components/VirtualKeyQuotaButton.vue'
import { useVirtualKeyQuotaStatus } from '@/composables/useVirtualKeyQuotaStatus'

const notify = useNotify()
const confirm = useConfirm()
const router = useRouter()
const { t } = useI18n()
const virtualKeyStore = useVirtualKeyStore()
const modelStore = useModelStore()

const searchText = ref('')
const enabledFilter = ref<VirtualKeyEnabledFilter>('all')
const metricsPeriod = ref<OpsPeriod>('24h')
const first = ref(0)
const rows = ref(10)

const metricsPeriodOptions = computed(() => [
  { label: t('virtualKeys.period24h'), value: '24h' },
  { label: t('virtualKeys.period7d'), value: '7d' },
  { label: t('virtualKeys.period30d'), value: '30d' }
])

// Checked rows are the quota dialog's "selected keys" batch scope.
const checkedRowKeys = ref<string[]>([])
const showQuotaModal = ref(false)
// null = batch scope (selected/all); a key id = single-key quota view with usage.
const quotaSingleKeyId = ref<string | null>(null)

const { statusById: quotaStatusById, previewById: quotaPreviewById, ensure: ensureQuotaStatus, reset: resetQuotaStatus } =
  useVirtualKeyQuotaStatus()

function openSingleQuotaModal(row: VirtualKey) {
  quotaSingleKeyId.value = row.id
  showQuotaModal.value = true
}

function openBatchQuotaModal() {
  quotaSingleKeyId.value = null
  showQuotaModal.value = true
}

const enabledOptions = computed(() => [
  { label: t('virtualKeys.filterAll'), value: 'all' },
  { label: t('virtualKeys.filterEnabled'), value: 'enabled' },
  { label: t('virtualKeys.filterDisabled'), value: 'disabled' }
])

watch([searchText, enabledFilter], () => {
  // Keeping the old page number after filtering can land on an empty page.
  first.value = 0
})

const metrics = ref<VirtualKeyMetricsData | null>(null)
const metricsLoading = ref(false)
const metricsError = ref('')
const loadMetrics = createVirtualKeyMetricsLoader()
// The loader is the single source of truth for staleness; this counter only keeps the
// spinner up while any request is in flight, which a newest-request id cannot express.
let metricsInFlight = 0

async function refreshMetrics() {
  metricsInFlight += 1
  metricsLoading.value = true
  // Drop the previous window immediately: showing old-period numbers under a
  // new period (while pending or after a failure) would be misleading.
  metrics.value = null
  metricsError.value = ''
  try {
    const outcome = await loadMetrics(metricsPeriod.value)
    if (outcome.stale) return
    metrics.value = outcome
  } catch (error: any) {
    // The loader only rejects for the newest request, so this error is current.
    metricsError.value = error?.message || String(error)
  } finally {
    metricsInFlight -= 1
    if (metricsInFlight === 0) metricsLoading.value = false
  }
}

watch(metricsPeriod, () => {
  void refreshMetrics()
})

const metricsById = computed(() => metrics.value?.byId ?? {})

// A missing dimension may be read as "no calls" only when the fetch covered
// the whole window: no client-side page cap, no backend dimension cap, and
// backend coverage reported as exact without gaps.
const metricsComplete = computed(
  () =>
    Boolean(metrics.value) &&
    !metrics.value!.truncated &&
    !metrics.value!.backendCapHit &&
    !metrics.value!.hasCoverageGaps
)

const metricsNotes = computed(() => {
  const notes: string[] = []
  if (!metrics.value) return notes
  if (metrics.value.truncated) {
    notes.push(t('virtualKeys.metricsTruncated', { limit: VK_METRICS_PAGE_SIZE * VK_METRICS_MAX_PAGES }))
  }
  if (metrics.value.backendCapHit) {
    notes.push(t('virtualKeys.metricsBackendCap', { limit: VK_METRICS_BACKEND_DIMENSION_LIMIT }))
  }
  if (metrics.value.hasCoverageGaps) {
    notes.push(t('virtualKeys.metricsCoverageGaps'))
  }
  return notes
})

// One shared lookup map instead of repeated Array.find over the model list.
const modelById = computed(() => new Map(modelStore.models.map((m) => [m.id, m])))

const filteredKeys = computed(() =>
  filterVirtualKeys(
    virtualKeyStore.virtualKeys,
    {
      search: searchText.value,
      enabled: enabledFilter.value
    },
    (modelId) => modelById.value.get(modelId)?.name
  )
)

watch(rows, () => { first.value = 0 })
watch(filteredKeys, (keys) => {
  const lastFirst = Math.max(0, Math.ceil(keys.length / rows.value) - 1) * rows.value
  first.value = Math.min(first.value, lastFirst)
})

const sortField = ref<string>()
const sortOrder = ref<1 | -1>()

function handleSorterUpdate(event: DataTableSortEvent) {
  sortField.value = typeof event.sortField === 'string' ? event.sortField : undefined
  sortOrder.value = event.sortOrder === 1 || event.sortOrder === -1 ? event.sortOrder : undefined
}

const { modelOptions } = useModelOptions({
  uniqueByIdentifier: false,
  labelStyle: 'nameWithProvider',
  valueField: 'id'
})

const contextBudgetOptions = CONTEXT_BUDGET_TIERS.map((tokens) => ({
  label: `${tokens / 1000}K`,
  value: tokens
}))

// Set once the first model fetch settles; until then a cache miss is a pending
// lookup, not evidence that a model was deleted.
const modelsLoaded = ref(false)

async function loadModels() {
  try {
    await modelStore.fetchModels()
  } finally {
    modelsLoaded.value = true
  }
}

function modelChipState(id: string): { label: string; resolved: boolean } {
  const model = modelById.value.get(id)
  if (model) return { label: model.name, resolved: true }
  if (!modelsLoaded.value) return { label: id, resolved: true }
  return { label: t('virtualKeys.modelsUnresolved', { id }), resolved: false }
}

// The table shows at most 2 model chips; the full list (including unresolved
// ids) stays reachable through the hover tooltip and the drawer.
const modelChipsByKey = computed(() => new Map(virtualKeyStore.virtualKeys.map((key) => [
  key.id,
  collectBoundModelIds(key).map((id) => ({ id, ...modelChipState(id) }))
])))

function modelChipsOf(key: VirtualKey) {
  return modelChipsByKey.value.get(key.id) ?? []
}

const drawerModelEntries = computed(() => drawerKey.value
  ? modelChipsOf(drawerKey.value).map((entry) => ({
      ...entry,
      virtual: Boolean(modelById.value.get(entry.id)?.isVirtual)
    }))
  : [])

const pendingToggleValues = reactive(new Map<string, boolean>())
const pendingDeleteIds = reactive(new Set<string>())
const missingMetric = computed(() => metricsComplete.value ? '0' : '-')

// Keep already-masked API values intact; never render a full key in the list.
function maskedKey(value: string) {
  if (/^\*{3}(?:[\w-]{4})?$/.test(value)) return value
  return value.length <= 8 ? '***' : `***${value.slice(-4)}`
}

function metricOf(row: VirtualKey) {
  return metricsById.value[row.id]
}

function formatLastUsedAgo(ts: number | null): string {
  if (!ts) return '-'
  const minutes = Math.floor(Math.max(0, Date.now() - ts) / 60_000)
  if (minutes < 1) return t('agentMetrics.relative.justNow')
  if (minutes < 60) return t('agentMetrics.relative.minutesAgo', { n: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('agentMetrics.relative.hoursAgo', { n: hours })
  return t('agentMetrics.relative.daysAgo', { n: Math.floor(hours / 24) })
}

function sortNumber(read: (row: VirtualKey) => number | null | undefined) {
  return (a: VirtualKey, b: VirtualKey) => {
    const av = read(a) ?? null
    const bv = read(b) ?? null
    if (av === null && bv === null) return 0
    if (av === null) return 1
    if (bv === null) return -1
    return av - bv
  }
}

const sorters: Record<string, (a: VirtualKey, b: VirtualKey) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  requestCount: sortNumber((row) => metricOf(row)?.requestCount),
  totalTokens: sortNumber((row) => metricOf(row)?.totalTokens),
  lastUsedAt: sortNumber((row) => metricOf(row)?.lastUsedAt)
}

// Render the same slice used for quota reads (two GETs per visible key).
const pagedKeys = computed(() => pageVirtualKeys(filteredKeys.value, {
  page: Math.floor(first.value / rows.value) + 1,
  pageSize: rows.value,
  sortKey: sortField.value,
  sortOrder: sortOrder.value === 1 ? 'ascend' : sortOrder.value === -1 ? 'descend' : null
}, (key) => sorters[key] ?? null))

const selectedRows = computed({
  get: () => {
    const ids = new Set(checkedRowKeys.value)
    return virtualKeyStore.virtualKeys.filter((key) => ids.has(key.id))
  },
  set: (keys: VirtualKey[]) => {
    checkedRowKeys.value = keys.map((key) => key.id)
  }
})
const allPageRowsSelected = computed(() => {
  const selected = new Set(checkedRowKeys.value)
  return pagedKeys.value.length > 0 && pagedKeys.value.every((key) => selected.has(key.id))
})

function togglePageSelection({ checked }: DataTableSelectAllChangeEvent) {
  if (virtualKeyStore.loading) return
  const selected = new Set(checkedRowKeys.value)
  for (const { id } of pagedKeys.value) {
    if (checked) selected.add(id)
    else selected.delete(id)
  }
  checkedRowKeys.value = [...selected]
}

watch(() => virtualKeyStore.virtualKeys, (keys) => {
  const ids = new Set(keys.map((key) => key.id))
  checkedRowKeys.value = checkedRowKeys.value.filter((id) => ids.has(id))
})

watch(pagedKeys, (keys) => {
  void ensureQuotaStatus(keys.map((key) => key.id))
}, { immediate: true })

function refreshVisibleQuotaStatus() {
  resetQuotaStatus()
  void ensureQuotaStatus(pagedKeys.value.map((key) => key.id))
}

watch(showQuotaModal, (open) => {
  if (!open) refreshVisibleQuotaStatus()
})

const showDrawer = ref(false)
// The drawer resolves its id against the current store data on every render:
// concurrent refreshes/toggles are reflected live, and a key deleted from the
// store closes the drawer instead of showing a stale snapshot.
const drawerKeyId = ref<string | null>(null)
const drawerKey = computed(
  () => virtualKeyStore.virtualKeys.find((key) => key.id === drawerKeyId.value) ?? null
)

const boundUsers = ref<Array<{ userId: string; username: string; boundAt: number }>>([])
const bindingsLoading = ref(false)
const bindingsError = ref(false)
let bindingsRequest = 0

async function openDrawer(row: VirtualKey) {
  drawerKeyId.value = row.id
  showDrawer.value = true
  const requestId = ++bindingsRequest
  boundUsers.value = []
  bindingsLoading.value = true
  bindingsError.value = false
  try {
    const response = await userAccessApi.getVirtualKeyBindings(row.id)
    if (requestId === bindingsRequest) boundUsers.value = response.users
  } catch {
    if (requestId === bindingsRequest) bindingsError.value = true
  } finally {
    if (requestId === bindingsRequest) bindingsLoading.value = false
  }
}

watch(drawerKey, (key) => {
  if (!key && showDrawer.value) showDrawer.value = false
})

function onOff(value: boolean) {
  return value ? t('virtualKeys.valueOn') : t('virtualKeys.valueOff')
}

function goToRequests(virtualKeyId: string) {
  router.push({ name: 'ApiRequests', query: { virtualKeyId } })
}

const showModal = ref(false)
const submitting = ref(false)
const editingId = ref<string | null>(null)
const formValue = ref(createDefaultVirtualKeyForm())

const keyModes = computed(() => [
  { value: 'auto', label: t('virtualKeys.generateAuto') },
  { value: 'custom', label: t('virtualKeys.generateCustom') }
] as const)

const dirty = reactive({ name: false, customKey: false })
const touched = reactive({ name: false, modelIds: false, customKey: false })
const submitted = ref(false)
const formErrors = computed(() => ({
  name: (submitted.value || touched.name) && !formValue.value.name ? t('virtualKeys.nameRequired') : '',
  modelIds: (submitted.value || touched.modelIds) && !formValue.value.modelIds.length ? t('virtualKeys.modelsRequired') : '',
  customKey: !editingId.value && formValue.value.keyType === 'custom'
    && (submitted.value || touched.customKey) && !formValue.value.customKey ? t('virtualKeys.customKeyRequired') : ''
}))

function updateModels(ids: string[] | null | undefined) {
  touched.modelIds = true
  formValue.value.modelIds = ids ?? []
}

// 专属用户只能随新建的自动生成密钥一起指定；编辑既有密钥不提供归属入口。
const showOwnerField = computed(() => !editingId.value && formValue.value.keyType === 'auto')

// 每次打开创建对话框都重新拉取真实用户列表：期间被删除的用户不能继续出现在候选里。
const owners = ref<User[]>([])
const ownersLoading = ref(false)
const ownersError = ref(false)
let ownersRequest = 0

const ownerOptions = computed(() => owners.value.map((user) => ({ label: user.username, value: user.id })))

async function loadOwners() {
  const requestId = ++ownersRequest
  ownersLoading.value = true
  ownersError.value = false
  try {
    const users = await userAccessApi.getAllUsers()
    if (requestId === ownersRequest) owners.value = users
  } catch {
    if (requestId === ownersRequest) ownersError.value = true
  } finally {
    if (requestId === ownersRequest) ownersLoading.value = false
  }
}

function clearOwners() {
  // Bumping the token also discards a list that is still in flight for a closed dialog.
  ownersRequest += 1
  owners.value = []
  ownersLoading.value = false
  ownersError.value = false
}

function openCreate() {
  resetForm()
  showModal.value = true
}

watch(showModal, (open) => {
  if (open) {
    void loadModels()
    if (!editingId.value) void loadOwners()
  } else {
    // Reset on close so cancel-after-edit never leaks the previous key's values.
    resetForm()
    clearOwners()
  }
})

function handleEdit(vk: VirtualKey) {
  editingId.value = vk.id
  formValue.value = {
    name: vk.name,
    modelIds: collectBoundModelIds(vk),
    keyType: 'auto',
    customKey: '',
    personalOwnerId: null,
    rateLimit: vk.rateLimit ?? null,
    maxConcurrency: vk.maxConcurrency ?? null,
    queueEnabled: vk.queueEnabled ?? false,
    queueTimeoutSeconds: vk.queueTimeoutMs != null ? vk.queueTimeoutMs / 1000 : 60,
    maxQueueSize: vk.maxQueueSize ?? 100,
    enabled: vk.enabled,
    cacheEnabled: vk.cacheEnabled,
    disableLogging: vk.disableLogging,
    contextBudgetTokens: vk.contextBudgetTokens ?? null,
    imageCompressionEnabled: vk.imageCompressionEnabled,
    interceptZeroTemperature: vk.interceptZeroTemperature,
    // `??` keeps a legitimate replacement of 0 (`||` would swallow it into the default)
    zeroTemperatureReplacement: vk.zeroTemperatureReplacement ?? 0.7,
    piiProtectionEnabled: vk.piiProtectionEnabled
  }
  showModal.value = true
}

function resetForm() {
  editingId.value = null
  formValue.value = createDefaultVirtualKeyForm()
  submitted.value = false
  Object.assign(dirty, { name: false, customKey: false })
  Object.assign(touched, { name: false, modelIds: false, customKey: false })
}

/** Off or an emptied box sends an explicit null, which is what actually clears the stored value. */
function zeroTemperaturePayload(): number | null {
  if (!formValue.value.interceptZeroTemperature) return null
  return formValue.value.zeroTemperatureReplacement ?? null
}

async function handleSubmit() {
  if (submitting.value) return
  submitted.value = true
  if (Object.values(formErrors.value).some(Boolean)) return

  submitting.value = true
  try {
    if (editingId.value) {
      await virtualKeyApi.update(editingId.value, {
        name: formValue.value.name,
        modelIds: formValue.value.modelIds,
        enabled: formValue.value.enabled,
        rateLimit: formValue.value.rateLimit,
        maxConcurrency: formValue.value.maxConcurrency,
        ...queuePayload(),
        cacheEnabled: formValue.value.cacheEnabled,
        disableLogging: formValue.value.disableLogging,
        interceptZeroTemperature: formValue.value.interceptZeroTemperature,
        zeroTemperatureReplacement: zeroTemperaturePayload(),
        contextBudgetTokens: formValue.value.contextBudgetTokens,
        imageCompressionEnabled: formValue.value.imageCompressionEnabled,
        piiProtectionEnabled: formValue.value.piiProtectionEnabled
      })
      notify.success(t('virtualKeys.updateSuccess'))
      showModal.value = false
    } else {
      // Ownership exists only on auto-generated keys, and an unset owner stays off the
      // wire so shared-key requests keep their previous shape.
      const personalOwnerId = formValue.value.keyType === 'auto' ? formValue.value.personalOwnerId : null
      const ownerName = personalOwnerId
        ? owners.value.find((user) => user.id === personalOwnerId)?.username
        : undefined
      const { personalOwnerId: _formOwner, queueTimeoutSeconds: _queueSeconds, ...baseForm } = formValue.value
      const result = await virtualKeyApi.create({
        ...baseForm,
        ...queuePayload(),
        ...(personalOwnerId ? { personalOwnerId } : {}),
        zeroTemperatureReplacement: zeroTemperaturePayload()
      })
      createdKeyValue.value = result.keyValue
      resultVirtualKey.value = result.virtualKey
      resultTitle.value = t('virtualKeys.resultTitleCreate')
      resultMessage.value = ownerName
        ? t('virtualKeys.resultMessageCreatePersonal', { name: ownerName })
        : t('virtualKeys.resultMessageCreate')
      showModal.value = false
      await ensureCurlBaseUrl()
      showKeyModal.value = true
    }

    resetForm()
    await virtualKeyStore.fetchVirtualKeys()
  } catch (error: any) {
    if (typeof error?.message === 'string' && error.message) {
      notify.error(error.message)
    }
  } finally {
    submitting.value = false
  }
}

async function handleToggleEnabled(row: VirtualKey, value: boolean) {
  // Per-row guard: ignore re-entrant toggles while this row's update is pending.
  if (pendingToggleValues.has(row.id)) return
  pendingToggleValues.set(row.id, value)
  try {
    const updated = await virtualKeyApi.update(row.id, { enabled: value })
    // Resolve the row against the store again: a concurrent refresh may have
    // replaced the row object that triggered this handler.
    const current = virtualKeyStore.virtualKeys.find((key) => key.id === row.id)
    if (current) current.enabled = updated?.enabled ?? value
  } catch (error: any) {
    // Dropping the pending value restores the last confirmed state.
    notify.error(
      t('virtualKeys.toggleError', { message: error?.message || String(error ?? 'unknown') })
    )
  } finally {
    pendingToggleValues.delete(row.id)
  }
}

function confirmDelete(row: VirtualKey, event: MouseEvent) {
  confirm.require({
    target: event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined,
    header: t('virtualKeys.remove'),
    message: t('virtualKeys.deleteConfirm'),
    acceptLabel: t('common.delete'),
    rejectLabel: t('common.cancel'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', variant: 'outlined' },
    defaultFocus: 'reject',
    accept: () => { void handleDelete(row.id) }
  })
}

async function handleDelete(id: string) {
  if (pendingDeleteIds.has(id)) return
  pendingDeleteIds.add(id)
  try {
    await virtualKeyApi.delete(id)
    checkedRowKeys.value = checkedRowKeys.value.filter((keyId) => keyId !== id)
    notify.success(t('virtualKeys.deleteSuccess'))
    await virtualKeyStore.fetchVirtualKeys()
    if (quotaSingleKeyId.value === id) {
      quotaSingleKeyId.value = null
      showQuotaModal.value = false
    }
  } catch (error: any) {
    notify.error(error?.message || String(error ?? 'unknown'))
  } finally {
    pendingDeleteIds.delete(id)
  }
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    notify.success(t('virtualKeys.copySuccess'))
  } catch {
    notify.error(t('virtualKeys.copyFailed'))
  }
}

const showKeyModal = ref(false)
const createdKeyValue = ref('')
const resultTitle = ref('')
const resultMessage = ref('')
const resultVirtualKey = ref<VirtualKey | null>(null)
const publicUrl = ref('')
// Set when the system settings request failed and the cURL examples fall back
// to window.location.origin; the modal labels that assumption explicitly.
const curlOriginAssumed = ref(false)

const showRotateModal = ref(false)
const rotating = ref(false)
const rotatingKey = ref<VirtualKey | null>(null)
const rotationModes = computed(() => rotatingKey.value?.personalOwnerId ? keyModes.value.filter(mode => mode.value === 'auto') : keyModes.value)
const rotateForm = ref<{ keyType: 'auto' | 'custom'; customKey: string }>({
  keyType: 'auto',
  customKey: ''
})

const curlBaseUrl = computed(() =>
  (publicUrl.value || window.location.origin).replace(/\/+$/, '')
)

const curlSnippets = computed(() => {
  if (!resultVirtualKey.value) return null
  const modelIdentifier = resolveFirstModelIdentifier(resultVirtualKey.value, modelStore.models)
  if (!modelIdentifier) return null
  return buildVirtualKeyCurlSnippets({
    baseUrl: curlBaseUrl.value,
    keyValue: createdKeyValue.value,
    modelIdentifier
  })
})

const curlEntries = computed(() => {
  const snippets = curlSnippets.value
  if (!snippets) return []
  return [
    { label: t('virtualKeys.curlOpenai'), command: snippets.openai },
    { label: t('virtualKeys.curlAnthropic'), command: snippets.anthropic }
  ]
})

function handleRotateClick(vk: VirtualKey) {
  rotatingKey.value = vk
  rotateForm.value = { keyType: 'auto', customKey: '' }
  showRotateModal.value = true
}

async function handleRotate() {
  if (!rotatingKey.value || rotating.value) return
  if (rotateForm.value.keyType === 'custom' && !rotateForm.value.customKey) {
    notify.error(t('virtualKeys.rotateCustomRequired'))
    return
  }

  try {
    rotating.value = true
    const result = await virtualKeyApi.rotate(rotatingKey.value.id, {
      keyType: rotateForm.value.keyType,
      customKey: rotateForm.value.keyType === 'custom' ? rotateForm.value.customKey : undefined
    })
    createdKeyValue.value = result.keyValue
    resultVirtualKey.value = rotatingKey.value
    resultTitle.value = t('virtualKeys.resultTitleRotate')
    resultMessage.value = t('virtualKeys.resultMessageRotate')
    showRotateModal.value = false
    await ensureCurlBaseUrl()
    showKeyModal.value = true
    await virtualKeyStore.fetchVirtualKeys()
  } catch (error: any) {
    if (error?.message) {
      notify.error(error.message)
    }
  } finally {
    rotating.value = false
  }
}

function refreshAll() {
  virtualKeyStore.fetchVirtualKeys().catch((error: any) => {
    notify.error(error?.message || String(error ?? 'unknown'))
  })
  void loadModels()
  void refreshMetrics()
  void refreshConcurrencyStats()
}

// The configured gateway address is only consumed by the cURL examples, so it is read
// when a result modal is about to open instead of on every mount.
let curlBaseUrlPending = true

async function ensureCurlBaseUrl() {
  if (!curlBaseUrlPending) return
  try {
    const settings = await configApi.getSystemSettings()
    if (settings?.publicUrl) {
      publicUrl.value = settings.publicUrl
      curlOriginAssumed.value = false
    } else {
      // Configured-but-empty is an answer: the examples use the browsing origin and the
      // modal says so instead of retrying a setting that will stay empty.
      curlOriginAssumed.value = true
    }
    curlBaseUrlPending = false
  } catch {
    // Transient failure: keep the fallback labelled and ask again on the next modal.
    curlOriginAssumed.value = true
  }
}

/** Seconds in the form, milliseconds on the wire; disabled queues clear overrides. */
function queuePayload() {
  const queueEnabled = formValue.value.maxConcurrency != null && formValue.value.queueEnabled
  if (!queueEnabled) {
    return { queueEnabled: false, queueTimeoutMs: null, maxQueueSize: null }
  }
  return {
    queueEnabled: true,
    queueTimeoutMs: formValue.value.queueTimeoutSeconds != null ? formValue.value.queueTimeoutSeconds * 1000 : null,
    maxQueueSize: formValue.value.maxQueueSize,
  }
}

const concurrencyStats = ref<VirtualKeyConcurrencyStatsResponse['stats'] | null>(null)
let concurrencyTimer: ReturnType<typeof setInterval> | undefined
let concurrencyLoading = false

async function refreshConcurrencyStats() {
  if (concurrencyLoading) return
  concurrencyLoading = true
  try {
    const res = await virtualKeyApi.getConcurrencyStats()
    concurrencyStats.value = res.stats
  } catch {
    concurrencyStats.value = null
  } finally {
    concurrencyLoading = false
  }
}

const unlimitedLimit = '∞'
const unlimitedLimitsLabel = computed(() => `${t('virtualKeys.requestLimits')}: ${t('virtualKeys.unlimited')}`)
const concurrencyTooltip = computed(() => concurrencyStats.value
  ? t('virtualKeys.concurrencyStatScope')
  : `${t('virtualKeys.concurrencyUnavailable')} · ${t('virtualKeys.concurrencyStatScope')}`)

function hasRequestLimits(row: VirtualKey) {
  return (row.rateLimit ?? 0) > 0 || row.maxConcurrency != null
}

function rateLimitText(row: VirtualKey) {
  return (row.rateLimit ?? 0) > 0
    ? t('virtualKeys.rateLimitPerMinShort', { n: row.rateLimit })
    : unlimitedLimit
}

function concurrencyLimitText(row: VirtualKey) {
  const active = concurrencyStats.value ? concurrencyStats.value[row.id]?.active ?? 0 : '—'
  return `${active}/${row.maxConcurrency ?? unlimitedLimit}`
}

function queuedOf(row: VirtualKey) {
  return concurrencyStats.value?.[row.id]?.queued ?? 0
}

let quotaRefreshTimer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  refreshAll()
  quotaRefreshTimer = setInterval(refreshVisibleQuotaStatus, 60_000)
  concurrencyTimer = setInterval(() => {
    if (document.visibilityState === 'visible') void refreshConcurrencyStats()
  }, 5_000)
})

onUnmounted(() => {
  if (quotaRefreshTimer) clearInterval(quotaRefreshTimer)
  if (concurrencyTimer) clearInterval(concurrencyTimer)
})
</script>

<style scoped>
.virtual-keys-view {
  max-width: 1400px;
  min-width: 0;
  margin: 0 auto;
}

.key-table-panel {
  overflow: hidden;
}

.table-toolbar,
.search-field,
.metrics-alert,
.row-actions,
.model-chips,
.choice-row,
.choice,
.copy-row,
.curl-block-head,
.owner-error {
  display: flex;
  align-items: center;
  gap: 8px;
}

.table-toolbar {
  padding: 12px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--color-line);
}

.search-field {
  flex: 0 1 17rem;
  min-width: 0;
}

.search-field :deep(input),
.copy-row :deep(input) {
  flex: 1;
  min-width: 0;
}

.metrics-message,
.metrics-notes {
  margin: 10px 12px;
}

.metrics-alert,
.choice-row,
.model-chips {
  flex-wrap: wrap;
}

.request-limits {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-size: 12px;
}

.limit-values {
  display: inline-flex;
  gap: 8px;
  white-space: nowrap;
}

.limit-item {
  display: grid;
  gap: 1px;
}

.limit-item + .limit-item {
  padding-inline-start: 8px;
  border-inline-start: 1px solid var(--color-line);
}

.limit-label {
  color: var(--color-muted);
  font-size: 11px;
}

.limit-unlimited {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.limit-value {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.metrics-notes,
.key-form,
.result-body {
  display: grid;
  gap: 12px;
}

.metrics-notes {
  gap: 4px;
}

.metrics-notes,
.form-hint,
.curl-base,
.curl-block-head {
  font-size: 12px;
  color: var(--color-muted);
}

.model-chips,
.row-actions {
  gap: 4px;
}

.model-chips :deep(.p-tag) {
  max-width: 12rem;
  overflow-wrap: anywhere;
}

.key-name {
  display: inline-block;
  max-width: 12rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.key-mono,
.curl-pre {
  font-family: var(--font-mono);
  font-size: 12px;
}

.key-drawer.p-drawer {
  width: min(30rem, 100vw);
}

.form-section {
  min-width: 0;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-lg);
  display: grid;
  gap: 12px;
}

.form-section legend {
  padding-inline: 4px;
  color: var(--color-ink);
  font-size: 13px;
  font-weight: 600;
}

.form-field {
  display: grid;
  grid-template-columns: minmax(0, 10rem) minmax(0, 1fr);
  align-items: baseline;
  gap: 8px 12px;
  color: var(--color-ink);
  font-size: 13px;
}

.field-stack {
  display: grid;
  justify-items: start;
  gap: 4px;
}

.form-error {
  display: block;
  margin-top: 4px;
  color: var(--color-error);
}

.owner-error,
.owner-error .form-error {
  margin-top: 0;
}

.temperature-input :deep(input) {
  width: 7rem;
}

.curl-panel {
  margin: 0;
}

.curl-base {
  margin: 0 0 8px;
  overflow-wrap: anywhere;
}

.curl-block + .curl-block {
  margin-top: 8px;
}

.curl-block-head {
  justify-content: space-between;
  flex-wrap: wrap;
}

.curl-pre {
  margin: 0;
  padding: 8px;
  background: var(--color-neutral-50);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-lg);
  line-height: 1.5;
  overflow-x: auto;
}

@media (max-width: 620px) {
  .key-table-panel :deep(.p-datatable-scrollable .p-datatable-frozen-column) {
    position: static;
  }
}

@media (max-width: 480px) {
  .key-table-panel :deep(.p-paginator-content) {
    flex-wrap: wrap;
    justify-content: center;
  }

  .search-field {
    flex-basis: 100%;
  }

  .form-field {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
