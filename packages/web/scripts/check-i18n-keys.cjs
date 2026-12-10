// 校验：视图里用到的 i18n key 在两个 locale 文件里都存在（含动态命名空间展开）、双语 key 对等，并统计未使用 key。
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const args = new Set(process.argv.slice(2));
const showUnused = args.has('--unused');
const strictUnused = args.has('--strict-unused');
const locales = {};
for (const name of ['zh-CN', 'en-US']) {
  const src = fs
    .readFileSync(path.join(root, 'src/i18n/locales/' + name + '.ts'), 'utf8')
    .replace(/export default/, 'module.exports =');
  const tmp = path.join('/tmp', 'loc-' + name + '.cjs');
  fs.writeFileSync(tmp, src);
  locales[name] = require(tmp);
}

function collectSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full.endsWith(path.join('src', 'i18n', 'locales'))) continue;
      collectSourceFiles(full, out);
    } else if (/\.(vue|ts)$/.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name)) {
      out.push(path.relative(root, full));
    }
  }
  return out;
}

const files = collectSourceFiles(path.join(root, 'src')).sort();

const used = new Map();
const referenced = new Set();
const dyn = new Map();
const localeNamespaces = new Set(Object.keys(locales['zh-CN']));
for (const f of files) {
  const s = fs.readFileSync(path.join(root, f), 'utf8');
  for (const m of s.matchAll(/(?:\$t|\bt|\bte)\(\s*['"]([a-zA-Z0-9_.]+)['"]/g)) {
    if (!used.has(m[1])) used.set(m[1], f);
    referenced.add(m[1]);
  }
  // Also collect keys used as branches in expressions such as
  // t(condition ? 'providers.form.a' : 'providers.form.b').
  for (const m of s.matchAll(/[?:]\s*['"]([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)['"]/g)) {
    if (localeNamespaces.has(m[1].split('.')[0]) && !used.has(m[1])) used.set(m[1], f);
  }
  // Collect general dotted namespace literals (e.g. configs/maps passed to t(var))
  // so they are not falsely reported as unused.
  for (const m of s.matchAll(/['"]([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)['"]/g)) {
    if (localeNamespaces.has(m[1].split('.')[0])) referenced.add(m[1]);
  }
  for (const m of s.matchAll(/(?:\$t|\bt|\bte)\(\s*`([a-zA-Z0-9_.]+)\$\{/g)) {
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

function flattenKeys(obj, prefix = '', out = new Set()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? prefix + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flattenKeys(v, key, out);
    else out.add(key);
  }
  return out;
}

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

const zhKeys = flattenKeys(locales['zh-CN']);
const enKeys = flattenKeys(locales['en-US']);
for (const k of zhKeys) {
  if (!enKeys.has(k)) problems.push(`PARITY en-US missing: ${k}`);
}
for (const k of enKeys) {
  if (!zhKeys.has(k)) problems.push(`PARITY zh-CN missing: ${k}`);
}

const allLocaleKeys = new Set([...zhKeys, ...enKeys]);
const dynPrefixes = [...new Set([...dyn.keys(), ...Object.keys(candidates)])];
const unused = [...allLocaleKeys]
  .filter((k) => !referenced.has(k) && !dynPrefixes.some((p) => k.startsWith(p)))
  .sort();

console.log(
  'static keys checked:', used.size,
  ' dynamic prefixes:', dyn.size,
  ' unused keys:', unused.length,
  unused.length > 0 && !showUnused ? '(run with --unused to list)' : '',
);
if (showUnused && unused.length > 0) {
  console.log('UNUSED:\n' + unused.join('\n'));
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'ALL I18N KEYS RESOLVE');
process.exitCode = problems.length || (strictUnused && unused.length) ? 1 : 0;
