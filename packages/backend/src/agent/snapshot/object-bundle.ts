import { createHash } from 'crypto';
import { promisify } from 'util';
import { gunzip } from 'zlib';
import { SNAPSHOT_MAX_FILE_BYTES, type SnapshotManifest } from '@llm-gateway/shared';

/** 批量上传协议标识：create 响应原样返回，客户端据此决定是否打包上传。 */
export const OBJECT_BUNDLE_FORMAT = 'sha256-gzip-v1';

/** 记录头：32 字节原始 SHA-256 摘要（非 hex 编码），不携带路径。 */
export const OBJECT_HASH_BYTES = 32;

/** 压缩体上限 11 MiB（客户端目标 8 MiB，留出单对象 10 MiB 的余量）。 */
export const SNAPSHOT_BUNDLE_MAX_COMPRESSED_BYTES = 11 * 1024 * 1024;

/**
 * 解压输出上限 = 单文件上限 + 一个摘要头：一批恰好放得下一个 10 MiB 对象；
 * 多个小对象合计超出同一上限时同样拒绝，压缩炸弹在此被硬性截断。
 */
export const SNAPSHOT_BUNDLE_MAX_EXPANDED_BYTES = SNAPSHOT_MAX_FILE_BYTES + OBJECT_HASH_BYTES;

const gunzipAsync = promisify(gunzip);

export type ObjectBundleErrorCode =
  | 'invalid_bundle'
  | 'unknown_file'
  | 'hash_mismatch'
  | 'duplicate_file'
  | 'invalid_manifest'
  | 'bundle_too_large';

/** 解析/解压失败；service 负责映射为 SnapshotError。 */
export class ObjectBundleError extends Error {
  constructor(
    public readonly code: ObjectBundleErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface ObjectBundleObject {
  sha256: string;
  content: Buffer;
}

interface ManifestDigestEntry {
  /** 同一摘要对应多个 manifest 条目时取唯一 size；冲突则为 null。 */
  size: number | null;
}

/**
 * 摘要 → 期望 size 的索引。同一摘要允许对应多个路径（内容相同），但 size
 * 冲突说明 manifest 自相矛盾，此时该摘要不可上传。
 */
function indexManifestByHash(manifest: SnapshotManifest): Map<string, ManifestDigestEntry> {
  const byHash = new Map<string, ManifestDigestEntry>();
  for (const file of manifest.files) {
    const existing = byHash.get(file.sha256);
    if (!existing) {
      byHash.set(file.sha256, { size: file.size });
      continue;
    }
    if (existing.size !== file.size) existing.size = null;
  }
  return byHash;
}

/** 有界解压：输出超过 SNAPSHOT_BUNDLE_MAX_EXPANDED_BYTES 立即失败，不分配更大缓冲。 */
export async function expandObjectBundle(compressed: Buffer): Promise<Buffer> {
  try {
    return await gunzipAsync(compressed, { maxOutputLength: SNAPSHOT_BUNDLE_MAX_EXPANDED_BYTES });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      throw new ObjectBundleError(
        'bundle_too_large',
        `object bundle expands beyond ${SNAPSHOT_BUNDLE_MAX_EXPANDED_BYTES} bytes`,
      );
    }
    // 坏 CRC、截断、非 gzip 流、成员尾随垃圾等都落到这里，统一按非法 bundle 处理。
    throw new ObjectBundleError('invalid_bundle', 'object bundle is not a valid gzip stream');
  }
}

/**
 * 解析明文记录序列：`[32B sha256][恰好 entry.size 字节数据]*`。
 * 只读内存中的 manifest，不触碰存储；整批校验通过才返回全部对象。
 */
export function parseObjectBundle(plain: Buffer, manifest: SnapshotManifest): ObjectBundleObject[] {
  if (plain.length === 0) {
    throw new ObjectBundleError('invalid_bundle', 'object bundle contains no records');
  }
  const byHash = indexManifestByHash(manifest);
  const objects: ObjectBundleObject[] = [];
  const seen = new Set<string>();
  let offset = 0;

  while (offset < plain.length) {
    if (plain.length - offset < OBJECT_HASH_BYTES) {
      throw new ObjectBundleError('invalid_bundle', `truncated object hash at offset ${offset}`);
    }
    const sha256 = plain.subarray(offset, offset + OBJECT_HASH_BYTES).toString('hex');
    offset += OBJECT_HASH_BYTES;

    const entry = byHash.get(sha256);
    if (!entry) {
      throw new ObjectBundleError('unknown_file', `object sha256 ${sha256} is not in the snapshot manifest`);
    }
    if (entry.size === null) {
      throw new ObjectBundleError('invalid_manifest', `manifest lists sha256 ${sha256} with conflicting sizes`);
    }
    if (plain.length - offset < entry.size) {
      throw new ObjectBundleError('invalid_bundle', `object frame for ${sha256} is truncated`);
    }

    const content = plain.subarray(offset, offset + entry.size);
    offset += entry.size;
    if (createHash('sha256').update(content).digest('hex') !== sha256) {
      throw new ObjectBundleError('hash_mismatch', `sha256 mismatch for object ${sha256}`);
    }
    if (seen.has(sha256)) {
      throw new ObjectBundleError('duplicate_file', `duplicate object ${sha256} in bundle`);
    }
    seen.add(sha256);
    objects.push({ sha256, content });
  }

  return objects;
}
