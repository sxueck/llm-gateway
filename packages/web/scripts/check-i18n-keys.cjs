// 校验：视图里用到的 i18n key 在两个 locale 文件里都存在（含动态命名空间展开）。
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const locales = {};
for (const name of ['zh-CN', 'en-US']) {
  const src = fs
    .readFileSync(path.join(root, 'src/i18n/locales/' + name + '.ts'), 'utf8')
    .replace(/export default/, 'module.exports =');
  const tmp = path.join('/tmp', 'loc-' + name + '.cjs');
  fs.writeFileSync(tmp, src);
  locales[name] = require(tmp);
}

const files = [
  'src/App.vue',
  'src/views/PlaygroundView.vue',
  'src/components/AgentMetricsPanel.vue',
  'src/views/OperationsMonitoringView.vue',
  'src/components/PageHeader.vue',
  'src/layouts/MainLayout.vue',
  'src/components/CommandPalette.vue',
  'src/components/LanguageSwitcher.vue',
  'src/composables/useNavigation.ts',
  'src/components/AlertCenter.vue',
  'src/views/CostAnalysisView.vue',
  'src/components/VirtualKeyQuotaModal.vue',
  'src/views/DeveloperSettingsView.vue',
  'src/views/ApiRequestsView.vue',
  'src/views/VirtualKeysView.vue',
  'src/views/DashboardView.vue',
  'src/components/dashboard/DashboardFailedRequests.vue',
  'src/components/dashboard/DashboardModelDistribution.vue',
  'src/views/UserDashboardView.vue',
  'src/components/dashboard/UserQuotaBalancesPanel.vue',
  'src/views/MyVirtualKeysView.vue',
  'src/views/MyApiRequestsView.vue',
  'src/views/UserAccessView.vue',
  'src/views/BackupView.vue',
  'src/views/LogsView.vue',
  'src/views/ProvidersView.vue',
  'src/components/ProviderDialog.vue',
  'src/views/VirtualModelsView.vue',
  'src/views/WorkerPluginsView.vue',
  'src/views/auth/LoginView.vue',
  'src/views/auth/RegisterView.vue',
  'src/components/api-requests/RequestTable.vue',
  'src/components/api-requests/RequestDetailDrawer.vue',
  'src/components/api-requests/MyRequestDetailDrawer.vue',
  'src/components/api-requests/RequestSessionNavigation.vue',
  'src/components/api-requests/RequestFilters.vue',
  'src/views/TrafficAnalysisView.vue',
  'src/views/WorkerMonitoringView.vue',
  'src/views/AgentRunDetailView.vue',
  'src/views/ExpertRoutingView.vue',
  'src/views/ExpertRoutingDetailView.vue',
  'src/views/DatabaseMaintenanceView.vue',
  'src/views/SettingsView.vue',
  'src/views/SecuritySettingsView.vue',
  'src/views/AlertRulesView.vue',
  'src/views/ModelsView.vue',
  'src/components/BatchModelAdder.vue',
  'src/components/ModelPresetSelector.vue',
  'src/components/ModelAttributesEditor.vue',
  'src/components/ModelTester.vue',
  'src/components/ModelSelector.vue',
  'src/components/ExposureSettings.vue',
  'src/components/ModelAvailabilityCell.vue',
  'src/components/RoutingConfigCard.vue',
  'src/components/RoutingConfigEditor.vue',
  'src/components/RoutingLogTable.vue',
  'src/components/RoutingSimulator.vue',
  'src/components/TimePriorityRulesEditor.vue',
  'src/components/SessionPolicyForm.vue',
  'src/components/TierBoard.vue',
  'src/components/TierModelCard.vue',
  'src/components/ExpertRoutingStatistics.vue',
  'src/components/VirtualKeyQuotaButton.vue',
  'src/components/VirtualKeyQuotaInfo.vue',
];

const used = new Map();
const dyn = new Map();
const localeNamespaces = new Set(Object.keys(locales['zh-CN']));
for (const f of files) {
  const s = fs.readFileSync(path.join(root, f), 'utf8');
  for (const m of s.matchAll(/(?:\$t|\bt|\bte)\(\s*['"]([a-zA-Z0-9_.]+)['"]/g)) {
    if (!used.has(m[1])) used.set(m[1], f);
  }
  // Also collect keys used as branches in expressions such as
  // t(condition ? 'providers.form.a' : 'providers.form.b').
  for (const m of s.matchAll(/[?:]\s*['"]([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)['"]/g)) {
    if (localeNamespaces.has(m[1].split('.')[0]) && !used.has(m[1])) used.set(m[1], f);
  }
  for (const m of s.matchAll(/(?:\bt|\bte)\(\s*`([a-zA-Z0-9_.]+)\$\{/g)) {
    if (!dyn.has(m[1])) dyn.set(m[1], f);
  }
}

// 动态前缀需要展开的候选值（从代码里出现的枚举推断）
const candidates = {
  'agentMetrics.category.': ['coding-agent', 'sdk', 'script', 'browser', 'worker', 'unknown'],
  'agentMetrics.status.': [
    'completed', 'failed', 'cancelled', 'running', 'queued', 'timed_out', 'budget_exceeded', 'expired',
  ],
  'playground.chat.role.': ['user', 'assistant', 'system'],
  // tabs 动态前缀只用于 DIMENSIONS 三个分支（见模板里的三元表达式）
  'operationsMonitoring.tabs.': ['virtualKeys', 'models', 'providers'],
  'operationsMonitoring.filters.search': ['VirtualKey', 'Model', 'Provider'],
  // 告警面板按后端 code 取文案；code 集合必须与 services/alerts.ts 里_push 的保持一致
  'alerts.codes.': [
    'worker_executor_missing',
    'worker_image_missing',
    'worker_docker_unavailable',
    'worker_run_failed',
    'worker_queue_saturated',
    'model_preset_unavailable',
    'model_preset_stale',
    'model_price_missing',
    'model_pricing_unmapped',
    'agent_prompt_cache_hit_rate_low',
    'prompt_cache_hit_rate_low',
    'provider_circuit_open',
    'provider_degraded',
    'api_request_buffer_backlog',
    'backup_missing',
    'backup_stale',
  ],
  'alerts.level.': ['error', 'warning', 'info'],
  'alerts.category.': ['worker', 'cost', 'provider', 'storage', 'security'],
  'alertRules.windows.': ['24h', '7d', 'realtime'],
  'alertRules.ruleNames.': [
    'agent_prompt_cache_hit_rate_low',
    'prompt_cache_hit_rate_low',
    'model_preset_unavailable',
    'model_preset_stale',
    'model_price_missing',
    'model_pricing_unmapped',
    'provider_circuit_open',
    'provider_degraded',
    'api_request_buffer_backlog',
    'backup_missing',
    'backup_stale',
    'worker_executor_missing',
    'worker_image_missing',
    'worker_docker_unavailable',
    'worker_run_failed',
    'worker_queue_saturated',
    'login_ip_lockout',
  ],
  'alertRules.ruleConditions.': [
    'agent_prompt_cache_hit_rate_low',
    'prompt_cache_hit_rate_low',
    'model_preset_unavailable',
    'model_preset_stale',
    'model_price_missing',
    'model_pricing_unmapped',
    'provider_circuit_open',
    'provider_degraded',
    'api_request_buffer_backlog',
    'backup_missing',
    'backup_stale',
    'worker_executor_missing',
    'worker_image_missing',
    'worker_docker_unavailable',
    'worker_run_failed',
    'worker_queue_saturated',
    'login_ip_lockout',
  ],
  'costAnalysis.prices.sources.': ['direct', 'official', 'mapping', 'approx', 'unknown'],
  'expertRouting.band.': ['low', 'medium', 'high'],
  'workerMonitoring.status.': ['queued', 'running', 'completed', 'failed', 'cancelled', 'timed_out', 'budget_exceeded', 'expired'],
};

function lookup(obj, dotted) {
  let cur = obj;
  for (const p of dotted.split('.')) {
    if (cur == null || typeof cur !== 'object' || !(p in cur)) return false;
    cur = cur[p];
  }
  return true;
}

const problems = [];
for (const [k, f] of used) {
  for (const name of Object.keys(locales)) {
    if (!lookup(locales[name], k)) problems.push(`${name}: ${k}  (${f})`);
  }
}
for (const [prefix, f] of dyn) {
  const vals = candidates[prefix];
  if (!vals) {
    problems.push(`DYN-NOCHECK ${prefix} (${f})`);
    continue;
  }
  for (const v of vals) {
    const k = prefix + v;
    for (const name of Object.keys(locales)) {
      if (!lookup(locales[name], k)) problems.push(`${name}: ${k}  (${f})`);
    }
  }
}

console.log('static keys checked:', used.size, ' dynamic prefixes:', dyn.size);
console.log(problems.length ? 'MISSING:\n' + problems.join('\n') : 'ALL I18N KEYS RESOLVE');
process.exitCode = problems.length ? 1 : 0;
