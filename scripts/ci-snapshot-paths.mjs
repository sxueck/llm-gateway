// 同步自 packages/shared/src/types/agent-search.ts 的 SNAPSHOT_FORBIDDEN_PATH_GLOBS 与
// snapshotFileEntrySchema 的 size 约束。含禁传路径的 manifest 会被网关整体拒绝，
// 所以客户端先剔除；审计范围也用同一规则，避免把快照里不存在的文件列给审计器。
const FORBIDDEN_PATHS = [
  /^\.env$/, /^\.env\.[^/]*$/, /^\.git\/.*$/, /^node_modules\/.*$/, /^dist\/.*$/, /^build\/.*$/, /^coverage\/.*$/,
  /^[^/]*\.(pem|key|p12|crt)$/, /^id_rsa$/, /^id_rsa\.[^/]*$/, /^credentials[^/]*$/, /^auth\.json$/,
];
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const BINARY_ASSET = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|eot|otf|pdf|zip|gz|tgz)$/i;

/** 返回文件不能进入快照的原因；可进入时返回 null。 */
export function snapshotExclusion(file, size) {
  const segments = file.split('/');
  if (FORBIDDEN_PATHS.some((pattern) => segments.some((_, i) => pattern.test(segments.slice(i).join('/'))))) {
    return 'platform-forbidden path';
  }
  if (segments.slice(0, -1).some((directory) => directory.startsWith('.'))) return 'hidden directory';
  if (size === 0) return 'empty file';
  if (size > MAX_FILE_BYTES) return 'exceeds the 10 MB snapshot file limit';
  if (BINARY_ASSET.test(file)) return 'binary asset';
  return null;
}
