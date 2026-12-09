import { setTimeout as sleep } from 'node:timers/promises';

const pluginId = 'com.llm-gateway.review';
const severityOrder = ['low', 'medium', 'high', 'critical'];
const failedStates = ['failed', 'cancelled', 'timed_out', 'budget_exceeded', 'expired'];

function readConfig(env) {
  function required(name, max = 8000) {
    const value = env[name]?.trim();
    if (!value || value.length > max) throw new Error(`${name} must contain 1–${max} characters`);
    return value;
  }

  const rawUrl = required('GATEWAY_URL');
  const url = URL.parse(rawUrl);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('GATEWAY_URL must be an HTTP(S) origin without credentials, path, query, or fragment');
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('GATEWAY_URL must use HTTPS outside loopback');
  }
  const version = env.REVIEW_PLUGIN_VERSION ?? '1.1.0';
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('REVIEW_PLUGIN_VERSION must be a concrete x.y.z version');
  const failOn = severityOrder.indexOf(env.REVIEW_FAIL_ON ?? 'high');
  if (failOn < 0) throw new Error('REVIEW_FAIL_ON must be low, medium, high, or critical');
  const partial = env.REVIEW_PARTIAL ?? 'fail';
  if (partial !== 'fail' && partial !== 'warn') throw new Error('REVIEW_PARTIAL must be fail or warn');
  // 默认值覆盖插件 1.1.0 的 1800 秒审计预算并预留 10 分钟排队。
  const timeout = Number(env.REVIEW_TIMEOUT_SECONDS ?? 2400);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 7200) {
    throw new Error('REVIEW_TIMEOUT_SECONDS must be an integer from 1 to 7200');
  }
  return {
    origin: url.origin, key: required('GATEWAY_VIRTUAL_KEY'), version, failOn, partial, timeout,
    snapshotId: required('REVIEW_SNAPSHOT_ID', 128), query: required('REVIEW_QUERY'),
    profile: env.REVIEW_MODEL_PROFILE === undefined ? undefined : required('REVIEW_MODEL_PROFILE', 128),
  };
}

const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

function isCitation(entry) {
  return entry && hasText(entry.path) && !/[\\\u0000]/.test(entry.path) &&
    !/^[a-z]:/i.test(entry.path) && entry.path.split('/').every((part) => part && part !== '.' && part !== '..') &&
    Number.isSafeInteger(entry.start_line) && entry.start_line > 0 &&
    Number.isSafeInteger(entry.end_line) && entry.end_line >= entry.start_line && hasText(entry.reason);
}

function isReview(report, id, snapshotId) {
  if (report?.status !== 'completed' || report.run_id !== id || !hasText(report.summary) ||
      report.repository?.source_type !== 'snapshot' || report.repository.snapshot_id !== snapshotId ||
      !Array.isArray(report.files) || !report.files.every(isCitation) ||
      !Array.isArray(report.findings) || !report.findings.every((item) => isCitation(item) &&
        severityOrder.includes(item.severity) && hasText(item.title) && hasText(item.recommendation)) ||
      !Array.isArray(report.uncertainties) || !report.uncertainties.every(hasText)) return false;
  if (report.coverage === 'partial') return report.uncertainties.length > 0;
  return report.coverage === 'complete' && report.uncertainties.length === 0 &&
    report.findings.length + report.files.length > 0;
}

async function review(config) {
  const { origin, key, version, profile, snapshotId, query, timeout, failOn, partial } = config;
  const signal = AbortSignal.timeout(timeout * 1000);
  const path = '/api/agent/searches';
  const started = Date.now();
  let previousStatus;
  let lastProgress = 0;
  const matchesPlugin = (plugin) => plugin?.id === pluginId && plugin.version === version;

  async function request(endpoint, method, expected, body) {
    let response;
    try {
      response = await fetch(`${origin}${endpoint}`, {
        method, redirect: 'error', signal,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new Error(`Gateway ${method} request failed (connection or redirect)`, { cause: error });
    }
    if (response.status !== expected) {
      let detail = '';
      if (response.status >= 400 && response.status < 500 && response.headers.get('content-type')?.startsWith('application/json')) {
        const code = (await response.json().catch(() => undefined))?.error?.code;
        if (typeof code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(code) && !code.includes(key)) detail = `: ${code}`;
      } else {
        await response.body?.cancel();
      }
      throw new Error(`Gateway ${method} returned HTTP ${response.status} (expected ${expected})${detail}`);
    }
    try {
      return await response.json();
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new Error(`Gateway ${method} response was not valid JSON`, { cause: error });
    }
  }

  try {
    console.error('CI Review: creating audit run');
    const created = await request(path, 'POST', 202, {
      plugin: { id: pluginId, version },
      source: { type: 'snapshot', snapshot_id: snapshotId },
      query,
      ...(profile === undefined ? {} : { options: { model_profile: profile } }),
    });
    const id = created?.run_id;
    if (typeof id !== 'string' || !/^asr_[a-zA-Z0-9_-]{1,128}$/.test(id) || !matchesPlugin(created.plugin) ||
        !hasText(created.model_profile) || (profile !== undefined && created.model_profile !== profile)) {
      throw new Error('Invalid gateway run creation response');
    }

    const progress = (status) => {
      const now = Date.now();
      if (status !== previousStatus || now - lastProgress >= 15_000) {
        console.error(`CI Review ${id}: ${status} (${Math.floor((now - started) / 1000)}s elapsed)`);
        previousStatus = status;
        lastProgress = now;
      }
    };
    console.error(`CI Review ${id}: run created`);
    if (created.status === 'queued' || created.status === 'running') progress(created.status);

    while (true) {
      const run = await request(`${path}/${id}`, 'GET', 200);
      if (run?.run_id !== id || !matchesPlugin(run.plugin) || run.model_profile !== created.model_profile ||
          run.source?.type !== 'snapshot' || run.source.snapshot_id !== snapshotId) {
        throw new Error('Gateway run identity or audit inputs did not match');
      }
      if (run.status === 'completed') {
        progress(run.status);
        const report = run.result;
        if (!isReview(report, id, snapshotId)) throw new Error('Invalid audit report');
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        const blocked = report.findings.some(({ severity }) => severityOrder.indexOf(severity) >= failOn);
        if (report.coverage === 'partial') {
          if (blocked) {
            console.error(`CI Review ${id}: not passed (partial coverage, finding threshold reached)`);
            return 1;
          }
          if (partial === 'fail') throw new Error('Audit coverage is partial');
          const prefix = process.env.GITHUB_ACTIONS === 'true' ? '::warning::' : '';
          console.error(`${prefix}CI Review ${id}: Audit coverage is partial (${report.uncertainties.length} gaps); no finding reached the threshold. See ci-review.json.`);
          return 0;
        }
        console.error(`CI Review ${id}: ${blocked ? 'not passed' : 'passed'} (${report.findings.length} findings)`);
        return blocked ? 1 : 0;
      }
      if (failedStates.includes(run.status)) {
        progress(run.status);
        throw new Error(`Gateway run ended with status ${run.status}`);
      }
      if (run.status !== 'queued' && run.status !== 'running') throw new Error('Unknown gateway run status');
      progress(run.status);
      await sleep(3000, undefined, { signal });
    }
  } catch (error) {
    if (signal.aborted) throw new Error('Timed out waiting for the gateway audit', { cause: error });
    throw error;
  }
}

try {
  process.exitCode = await review(readConfig(process.env));
} catch (error) {
  console.error(`CI Review: ${error.message}`);
  process.exitCode = 2;
}
