import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('./ci-review.mjs', import.meta.url));
const id = 'asr_ci_1';
const snapshot = 'snap_ci_1';
const plugin = { id: 'com.llm-gateway.review', version: '1.1.0' };
const source = { type: 'snapshot', snapshot_id: snapshot };
const key = 'ci-local-test-key';
const file = { path: 'limits.ts', start_line: 1, end_line: 2, reason: 'Defines the retry budget.' };
const finding = { ...file, title: 'Unbounded retries', severity: 'high', recommendation: 'Set a finite maximum.' };
const completed = {
  run_id: id, status: 'completed', coverage: 'complete', summary: 'Reviewed retry limits.',
  repository: { source_type: 'snapshot', snapshot_id: snapshot }, files: [file], findings: [], uncertainties: [],
};

async function run({ result = completed, status = 'completed', env = {}, reply, runFields = {} } = {}) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : undefined });
    if (reply) return reply(req, res);
    res.setHeader('content-type', 'application/json');
    const model_profile = env.REVIEW_MODEL_PROFILE ?? 'search-fast';
    if (req.method === 'POST') {
      res.statusCode = 202;
      res.end(JSON.stringify({ run_id: id, plugin, model_profile, result_url: '/ignore-this' }));
    } else {
      res.end(JSON.stringify({ run_id: id, plugin, model_profile, source, status, result, ...runFields }));
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const child = await exec(process.execPath, [script], {
      timeout: 6000,
      env: {
        GATEWAY_URL: `http://127.0.0.1:${server.address().port}`, GATEWAY_VIRTUAL_KEY: key,
        REVIEW_SNAPSHOT_ID: snapshot, REVIEW_QUERY: 'Audit limits.ts', ...env,
      },
    }).then((output) => ({ code: 0, ...output }), (error) => {
      if (typeof error.code !== 'number') throw error;
      const { code, stdout, stderr } = error;
      return { code, stdout, stderr };
    });
    return { ...child, seen };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('starts the pinned review with a model override and reads the canonical polling endpoint', async () => {
  const result = await run({ env: { REVIEW_MODEL_PROFILE: 'search-deep' } });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), completed);
  assert.deepEqual(result.seen, [
    { method: 'POST', url: '/api/agent/searches', auth: `Bearer ${key}`,
      body: { plugin, source, query: 'Audit limits.ts', options: { model_profile: 'search-deep' } } },
    { method: 'GET', url: `/api/agent/searches/${id}`, auth: `Bearer ${key}`, body: undefined },
  ]);
});

test('streams queued and running progress to stderr and keeps stdout as the JSON report', async () => {
  let polls = 0;
  const model_profile = 'search-fast';
  const result = await run({ reply: (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'POST') {
      res.writeHead(202).end(JSON.stringify({ run_id: id, plugin, model_profile, status: 'queued' }));
    } else {
      const status = polls++ === 0 ? 'running' : 'completed';
      res.end(JSON.stringify({ run_id: id, plugin, model_profile, source, status, result: completed }));
    }
  } });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), completed);
  assert.match(result.stderr, new RegExp(`${id}: queued .*elapsed.*\\n.*${id}: running .*elapsed.*\\n.*${id}: completed`));
  assert.match(result.stderr, /passed \(0 findings\)/);
});

test('uses inclusive block threshold and keeps the JSON report on failure', async () => {
  const result = { ...completed, findings: [finding] };
  const blocked = await run({ result });
  assert.equal(blocked.code, 1, blocked.stderr);
  assert.deepEqual(JSON.parse(blocked.stdout), result);
  const passed = await run({ result, env: { REVIEW_FAIL_ON: 'critical' } });
  assert.equal(passed.code, 0, passed.stderr);
  assert.equal(Object.hasOwn(passed.seen[0].body, 'options'), false);
});

test('does not pass partial coverage, a malformed report, or a failed run', async () => {
  const partial = { ...completed, coverage: 'partial', uncertainties: ['Could not inspect callers.'] };
  const incomplete = await run({ result: partial });
  assert.equal(incomplete.code, 2);
  assert.deepEqual(JSON.parse(incomplete.stdout), partial);
  for (const inputs of [
    { result: { ...completed, files: [] } },
    { result: { ...completed, findings: [{ ...finding, severity: 'unknown' }] } },
    { status: 'failed' },
    { status: 'unexpected' },
  ]) {
    const result = await run(inputs);
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
  }
});

test('warns on valid partial coverage without waiving the finding threshold', async () => {
  const partial = { ...completed, coverage: 'partial', uncertainties: ['Could not inspect callers.'] };
  const env = { REVIEW_PARTIAL: 'warn', GITHUB_ACTIONS: 'true' };
  const warned = await run({ result: { ...partial, findings: [{ ...finding, severity: 'medium' }] }, env });
  assert.equal(warned.code, 0, warned.stderr);
  assert.match(warned.stderr, /::warning::.*coverage is partial.*ci-review\.json/);
  assert.equal(JSON.parse(warned.stdout).coverage, 'partial');

  const blocked = await run({ result: { ...partial, findings: [finding] }, env });
  assert.equal(blocked.code, 1, blocked.stderr);
  assert.equal(JSON.parse(blocked.stdout).findings[0].severity, 'high');

  const malformed = await run({ result: { ...partial, uncertainties: [] }, env });
  assert.equal(malformed.code, 2, malformed.stderr);
  assert.equal(malformed.stdout, '');

  const failed = await run({ status: 'failed', env });
  assert.equal(failed.code, 2, failed.stderr);
  assert.equal(failed.stdout, '');
});

test('rejects an unknown partial coverage policy before sending a request', async () => {
  const result = await run({ env: { REVIEW_PARTIAL: 'ignore' } });
  assert.equal(result.code, 2);
  assert.equal(result.seen.length, 0);
  assert.match(result.stderr, /REVIEW_PARTIAL must be fail or warn/);
});

test('rejects mismatched plugin, model, or snapshot metadata on the polled run', async () => {
  for (const runFields of [
    { plugin: { ...plugin, version: '1.1.1' } },
    { model_profile: 'search-deep' },
    { source: { ...source, snapshot_id: 'snap_different' } },
  ]) {
    const result = await run({ runFields });
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /did not match/);
  }
});

test('requires HTTPS for remote origins and rejects embedded credentials', async () => {
  for (const GATEWAY_URL of ['http://gateway.example', 'https://user:secret@gateway.example']) {
    const result = await run({ env: { GATEWAY_URL } });
    assert.equal(result.code, 2);
    assert.equal(result.seen.length, 0);
    assert.match(result.stderr, /GATEWAY_URL must/);
    assert.ok(!result.stderr.includes('user:secret'));
  }
});

test('times out even if the HTTP request hangs', async () => {
  const result = await run({ env: { REVIEW_TIMEOUT_SECONDS: '1' }, reply: () => {} });
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Timed out/);
  assert.equal(result.stdout, '');
});

test('accepts a timeout up to 7200 seconds and rejects larger or non-integer values', async () => {
  const accepted = await run({ env: { REVIEW_TIMEOUT_SECONDS: '7200' } });
  assert.equal(accepted.code, 0, accepted.stderr);
  for (const REVIEW_TIMEOUT_SECONDS of ['7201', '0', '2.5', 'abc']) {
    const result = await run({ env: { REVIEW_TIMEOUT_SECONDS } });
    assert.equal(result.code, 2);
    assert.equal(result.seen.length, 0);
    assert.match(result.stderr, /REVIEW_TIMEOUT_SECONDS must be an integer from 1 to 7200/);
  }
});

test('prints the gateway error code on a rejected audit without echoing the response message', async () => {
  const result = await run({ reply: (_req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({
      error: { code: 'model_profile_not_configured', message: `sensitive response: ${key}` },
    }));
  } });
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /HTTP 400 \(expected 202\): model_profile_not_configured/);
  assert.doesNotMatch(result.stderr, /sensitive response/);
  assert.ok(!result.stderr.includes(key));
});

test('rejects redirects without a second request or printing the credential', async () => {
  const result = await run({ reply: (_req, res) => res.writeHead(307, { location: '/not-the-run-api' }).end() });
  assert.equal(result.code, 2);
  assert.equal(result.seen.length, 1);
  assert.ok(!result.stderr.includes(key));
});
