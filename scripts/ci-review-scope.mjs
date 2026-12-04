import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { snapshotExclusion } from './ci-snapshot-paths.mjs';

const exec = promisify(execFile);

// 二进制和锁文件对审计没有意义，不进范围；文档排在源码之后，超出上限时先被截掉。
const isIgnored = (file) => /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|eot|otf|pdf|zip|gz|tgz)$/i.test(file) ||
  /(^|\/)(bun\.lock|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock)$/.test(file);
const isDoc = (file) => /\.md$/i.test(file) || /^docs\//.test(file);
const MAX_PATHS = 60;
const MAX_COMMITS = 15;
const WHOLE_REPOSITORY = 'No commit range could be determined for this run; audit the main source packages for ' +
  'correctness regressions, data integrity, defensive security controls, and missing regression tests, ' +
  'prioritizing request handling, authorization, and database write paths.';

const short = (sha) => sha.slice(0, 7);

async function mergeBase(cwd, ref) {
  try {
    const { stdout } = await exec('git', ['merge-base', ref, 'HEAD'], { cwd });
    return stdout.trim() || null;
  } catch (error) {
    // ref 不存在（新建分支/tag 的全零 before、未拉取的默认分支）或与 HEAD 历史无关时没有分叉点。
    if (typeof error.code === 'number') return null;
    throw error;
  }
}

/** 范围基准依次为：显式 REVIEW_BASE → 推送前的提交（分支推送）→ 默认分支上的分叉点（新分支、tag、手动触发；落在默认分支上的 tag 为空范围）。 */
async function resolveBase(cwd, env) {
  const explicit = env.REVIEW_BASE?.trim();
  if (explicit) {
    const base = await mergeBase(cwd, explicit);
    if (!base) throw new Error('REVIEW_BASE must name a commit that shares history with HEAD');
    return { base, via: explicit };
  }
  const before = env.REVIEW_BEFORE?.trim();
  const branch = env.REVIEW_DEFAULT_BRANCH?.trim();
  for (const ref of [before, branch && `refs/remotes/origin/${branch}`]) {
    if (!ref) continue;
    const base = await mergeBase(cwd, ref);
    if (base) return { base, via: ref };
  }
  return null;
}

async function changes(cwd, base) {
  const { stdout } = await exec('git', ['diff', '--name-status', '-z', base, 'HEAD'], { cwd, maxBuffer: 16 * 1024 * 1024 });
  const tokens = stdout.split('\0');
  const changed = [];
  const deleted = [];
  for (let i = 0; tokens[i];) {
    const status = tokens[i++];
    if (status[0] === 'R' || status[0] === 'C') i++; // 重命名/复制只保留新路径
    const file = tokens[i++];
    const isDeleted = status[0] === 'D';
    const size = isDeleted ? undefined : (await stat(path.join(cwd, file))).size;
    if (!snapshotExclusion(file, size)) (isDeleted ? deleted : changed).push(file);
  }
  return { changed, deleted };
}

async function commits(cwd, base) {
  const { stdout } = await exec('git', ['log', '--format=%h %s', `${base}..HEAD`], { cwd, maxBuffer: 16 * 1024 * 1024 });
  return stdout.split('\n').filter(Boolean);
}

const section = (title, files, limit) => [
  `${title} (${files.length}${files.length > limit ? `, ${limit} listed` : ''}):`,
  ...files.slice(0, limit).map((file) => `- ${file}`),
];

/** 返回空字符串表示范围内没有可审计的改动。 */
function buildQuery({ base, head, changed, deleted, commits }) {
  const auditable = changed.filter((file) => !isIgnored(file));
  if (auditable.length === 0 && deleted.length === 0) return '';
  const prioritized = [...auditable.filter((file) => !isDoc(file)), ...auditable.filter(isDoc)];
  const lines = [
    `Audit the changes in ${short(base)}..${short(head)} for correctness regressions, data integrity, ` +
    'defensive security controls, and missing regression tests. Read callers and existing tests as needed.',
  ];
  if (commits.length > 0) lines.push(...section('Commits', commits.map((subject) => subject.slice(0, 120)), MAX_COMMITS));
  if (prioritized.length > 0) lines.push(...section('Changed files', prioritized, MAX_PATHS));
  if (deleted.length > 0) lines.push(...section('Deleted files; verify nothing still references them', deleted, MAX_PATHS));
  return lines.join('\n');
}

async function main(cwd, env) {
  const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd })).stdout.trim();
  const resolved = await resolveBase(cwd, env);
  if (!resolved) {
    console.error('CI Review scope: no commit range found; auditing the whole repository');
    return WHOLE_REPOSITORY;
  }
  const { base, via } = resolved;
  const { changed, deleted } = await changes(cwd, base);
  const query = buildQuery({ base, head, changed, deleted, commits: await commits(cwd, base) });
  console.error(query
    ? `CI Review scope: ${short(base)}..${short(head)} (${via})`
    : `CI Review scope: nothing changed since ${short(base)} (${via}); nothing to audit`);
  return query;
}

try {
  const query = await main(path.resolve(process.argv[2] ?? '.'), process.env);
  if (query) process.stdout.write(`${query}\n`);
} catch (error) {
  console.error(`CI Review scope: ${error.message}`);
  process.exitCode = 1;
}
