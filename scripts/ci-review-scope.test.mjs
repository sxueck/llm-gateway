import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('./ci-review-scope.mjs', import.meta.url));
const ZERO_SHA = '0'.repeat(40);
const short = (sha) => sha.slice(0, 7);

/**
 * main：base（a.ts、b.ts、.env.example）→ main（改 a.ts 和 .env.example、删 b.ts、加 img.png）；
 * feature 基于 main 加 c.ts；refs/remotes/origin/main 指向 main。结束时 HEAD 在 feature。
 */
async function fixture() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'ci-review-scope-'));
  const git = async (...args) => (await exec('git', args, { cwd })).stdout.trim();
  await git('init', '-q', '-b', 'main');
  await git('config', 'user.name', 'test');
  await git('config', 'user.email', 'test@example.com');
  const commit = async (message, changes) => {
    for (const [name, content] of Object.entries(changes)) {
      const target = path.join(cwd, name);
      if (content === null) {
        await rm(target);
      } else {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, content);
      }
    }
    await git('add', '-A', '-f');
    await git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  const base = await commit('add a and b', { 'a.ts': 'a\n', 'b.ts': 'b\n', '.env.example': 'X=1\n' });
  const main = await commit('change a and drop b', { 'a.ts': 'a2\n', '.env.example': 'X=2\n', 'b.ts': null, 'img.png': 'x' });
  await git('checkout', '-q', '-b', 'feature');
  const feature = await commit('add c', { 'c.ts': 'c\n' });
  await git('update-ref', 'refs/remotes/origin/main', main);
  return { cwd, commit, git, base, main, feature };
}

async function run(cwd, env = {}) {
  return exec(process.execPath, [script, cwd], { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } }).then(
    ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
    (error) => {
      if (typeof error.code !== 'number') return Promise.reject(error);
      const { code, stdout, stderr } = error;
      return { code, stdout, stderr };
    },
  );
}

test('scopes a branch push to the push-before merge-base and lists only files present in the snapshot', async () => {
  const { cwd, git, base, main } = await fixture();
  await git('checkout', '-q', 'main');
  const result = await run(cwd, { REVIEW_BEFORE: base, REVIEW_DEFAULT_BRANCH: 'main' });
  assert.equal(result.code, 0, result.stderr);
  // .env.example 进不了快照，img.png 是二进制：都不列。
  assert.equal(result.stdout, [
    `Audit the changes in ${short(base)}..${short(main)} for correctness regressions, data integrity, defensive security controls, and missing regression tests. Read callers and existing tests as needed.`,
    'Commits (1):',
    `- ${short(main)} change a and drop b`,
    'Changed files (1):',
    '- a.ts',
    'Deleted files; verify nothing still references them (1):',
    '- b.ts',
    'The snapshot has no Git history. Use the changed ranges below to locate edits in the current source; report any material gaps in coverage.',
    'Changed line ranges (base -start,count; snapshot +start,count):',
    '- a.ts: -1 +1',
    '',
  ].join('\n'));
  assert.ok(result.stderr.startsWith(`CI Review scope: ${short(base)}..${short(main)} (${base})`), result.stderr);
});

test('falls back to the default-branch merge-base for new refs and reports nothing to audit when HEAD is on it', async () => {
  const { cwd, git, main, feature } = await fixture();
  const onFeature = await run(cwd, { REVIEW_BEFORE: ZERO_SHA, REVIEW_DEFAULT_BRANCH: 'main' });
  assert.equal(onFeature.code, 0, onFeature.stderr);
  assert.match(onFeature.stdout, new RegExp(`^Audit the changes in ${short(main)}..${short(feature)} `));
  assert.match(onFeature.stdout, /Changed files \(1\):\n- c\.ts\n/);
  await git('checkout', '-q', 'main');
  const onMain = await run(cwd, { REVIEW_BEFORE: ZERO_SHA, REVIEW_DEFAULT_BRANCH: 'main' });
  assert.equal(onMain.code, 0, onMain.stderr);
  assert.equal(onMain.stdout, '');
  assert.match(onMain.stderr, /nothing changed since .* \(refs\/remotes\/origin\/main\); nothing to audit/);
});

test('prefers REVIEW_BASE and rejects a base that shares no history with HEAD', async () => {
  const { cwd, commit, git, base, feature } = await fixture();
  const explicit = await run(cwd, { REVIEW_BASE: base, REVIEW_BEFORE: 'refs/remotes/origin/main' });
  assert.equal(explicit.code, 0, explicit.stderr);
  assert.match(explicit.stdout, /Changed files \(2\):\n- a\.ts\n- c\.ts\nDeleted files; verify nothing still references them \(1\):\n- b\.ts\n/);
  assert.doesNotMatch(explicit.stdout, /\.env\.example|img\.png/);
  await git('checkout', '-q', '--orphan', 'unrelated');
  await commit('unrelated root', { 'z.ts': 'z\n' });
  const unrelated = await git('rev-parse', 'HEAD');
  await git('checkout', '-q', 'feature');
  const rejected = await run(cwd, { REVIEW_BASE: unrelated });
  assert.equal(rejected.code, 1);
  assert.equal(rejected.stdout, '');
  assert.match(rejected.stderr, /REVIEW_BASE must name a commit that shares history with HEAD/);
});

test('audits the whole repository when no commit range can be determined', async () => {
  const { cwd } = await fixture();
  const result = await run(cwd, { REVIEW_DEFAULT_BRANCH: 'missing-branch' });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^No commit range could be determined for this run; audit the main source packages/);
});

test('excludes changes and deletions in hidden directories from the query but keeps a standalone dotfile', async (t) => {
  const { cwd, commit } = await fixture();
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const base = await commit('add issue template', { '.github/ISSUE_TEMPLATE/bug_report.md': 'template\n' });
  await commit('update repository files', {
    '.github/ISSUE_TEMPLATE/bug_report.md': null,
    'packages/x/.cache/note.md': 'fixture\n',
    '.dockerignore': '*.log\n',
  });
  const result = await run(cwd, { REVIEW_BEFORE: base });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Changed files \(1\):\n- \.dockerignore\n/);
  assert.doesNotMatch(result.stdout, /\.github|\.cache|Deleted files/);
});

test('passes changed line ranges without passing patch bodies or excluded paths', async (t) => {
  const { cwd, commit } = await fixture();
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const base = await commit('seed files', { 'a[1].ts': 'kept\nold body\n', '.env.example': 'OLD_SECRET=fixture\n' });
  await commit('edit files', { 'a[1].ts': 'kept\nnew body\nextra\n', '.env.example': 'NEW_SECRET=fixture\n' });
  const result = await run(cwd, { REVIEW_BASE: base });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /a\[1\]\.ts: -2 \+2,2/);
  assert.match(result.stdout, /no Git history/i);
  assert.doesNotMatch(result.stdout, /old body|new body|OLD_SECRET|NEW_SECRET|\.env\.example/);
});

test('keeps automatic scope within the query limit even with long paths', async (t) => {
  const { cwd, commit, feature } = await fixture();
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const bulk = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${'d'.repeat(180)}/file${i}.ts`, 'x\n']));
  await commit('long paths', bulk);
  const result = await run(cwd, { REVIEW_BASE: feature });
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.trim().length <= 8000);
  assert.match(result.stdout, /Changed files \(60, \d+ listed\)/);
  assert.match(result.stdout, /paths omitted/i);
});

test('caps the path list at 60 with docs last and leaves out lockfiles', async () => {
  const { cwd, commit } = await fixture();
  const bulk = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`f${String(i).padStart(2, '0')}.ts`, 'x\n']));
  await commit('bulk change', { ...bulk, 'notes.md': 'x', 'bun.lock': 'lockfile' });
  const result = await run(cwd, { REVIEW_BASE: 'refs/remotes/origin/main' });
  assert.equal(result.code, 0, result.stderr);
  // git log 顺序：新提交在前。
  assert.match(result.stdout, /Commits \(2\):\n- [0-9a-f]+ bulk change\n- [0-9a-f]+ add c\n/);
  assert.match(result.stdout, /Changed files \(67, 60 listed\):\n/);
  const listed = result.stdout.split('Changed files (67, 60 listed):\n')[1].split('\nSome paths omitted')[0]
    .split('\n').map((line) => line.slice(2));
  assert.equal(listed.length, 60);
  assert.deepEqual(listed.slice(0, 2), ['c.ts', 'f00.ts']);
  assert.ok(listed.every((file) => /^(c|f\d\d)\.ts$/));
});
