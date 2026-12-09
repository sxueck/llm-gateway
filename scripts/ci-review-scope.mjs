import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { snapshotExclusion } from './ci-snapshot-paths.mjs';

const exec = promisify(execFile);

// SVG 和锁文件保留在快照中供查阅，但不列入自动范围的变更文件清单。
const isIgnored = (file) => /\.svg$/i.test(file) ||
  /(^|\/)(bun\.lock|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock)$/.test(file);
const isDoc = (file) => /\.md$/i.test(file) || /^docs\//.test(file);
const MAX_PATHS = 60;
const MAX_COMMITS = 15;
const MAX_QUERY_CHARS = 8000;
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

async function changedRanges(cwd, base, head, file) {
  try {
    const { stdout } = await exec('git', ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv',
      '--no-renames', '--no-color', '--unified=0', base, head, '--', file], { cwd, maxBuffer: 16 * 1024 * 1024 });
    // 只传 hunk 坐标，不把历史源码或 diff 的函数名和正文加到查询。
    return [...stdout.matchAll(/^@@ (-\d+(?:,\d+)? \+\d+(?:,\d+)?) @@/gm)].map((hunk) => hunk[1]).join('; ');
  } catch (error) {
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return null;
    throw error;
  }
}

/** 返回空字符串表示范围内没有可审计的改动。 */
async function buildQuery(cwd, { base, head, changed, deleted, commits }) {
  const auditable = changed.filter((file) => !isIgnored(file));
  if (auditable.length === 0 && deleted.length === 0) return '';
  const prioritized = [...auditable.filter((file) => !isDoc(file)), ...auditable.filter(isDoc)];
  const intro = [
    `Audit the changes in ${short(base)}..${short(head)} for correctness regressions, data integrity, ` +
    'defensive security controls, and missing regression tests. Read callers and existing tests as needed.',
  ];
  if (commits.length > 0) intro.push(...section('Commits', commits.map((subject) => subject.slice(0, 120)), MAX_COMMITS));

  const snapshotNote = 'The snapshot has no Git history. Use the changed ranges below to locate edits in the current source; report any material gaps in coverage.';
  const pathsOmitted = 'Some paths omitted by the scope limit; the listed files do not cover the full commit range.';
  const rangeTitle = '\nChanged line ranges (base -start,count; snapshot +start,count):';
  const rangesOmitted = '\nSome line ranges omitted by the scope limit; review those files in the snapshot.';
  let changedLimit = Math.min(prioritized.length, MAX_PATHS);
  let deletedLimit = Math.min(deleted.length, MAX_PATHS);
  let query;
  const budget = MAX_QUERY_CHARS - rangeTitle.length - rangesOmitted.length;
  while (true) {
    const lines = [...intro];
    if (prioritized.length > 0) lines.push(...section('Changed files', prioritized, changedLimit));
    if (deleted.length > 0) lines.push(...section('Deleted files; verify nothing still references them', deleted, deletedLimit));
    if (changedLimit < prioritized.length || deletedLimit < deleted.length) lines.push(pathsOmitted);
    lines.push(snapshotNote);
    query = lines.join('\n');
    if (query.length <= budget) break;
    if (changedLimit >= deletedLimit) changedLimit--;
    else deletedLimit--;
  }

  const ranges = [];
  let chars = query.length;
  let omitted = false;
  for (const file of prioritized.slice(0, changedLimit)) {
    const hunk = await changedRanges(cwd, base, head, file);
    if (hunk === '') continue;
    const line = `\n- ${file}: ${hunk}`;
    if (hunk === null || chars + line.length > budget) {
      omitted = true;
    } else {
      ranges.push(line);
      chars += line.length;
    }
  }
  return query + (ranges.length > 0 ? rangeTitle + ranges.join('') : '') + (omitted ? rangesOmitted : '');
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
  const query = await buildQuery(cwd, { base, head, changed, deleted, commits: await commits(cwd, base) });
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
