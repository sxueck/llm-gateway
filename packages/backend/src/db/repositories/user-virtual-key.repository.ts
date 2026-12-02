import { getDatabase } from '../connection.js';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { VirtualKey } from '../../types/index.js';

export interface UserVirtualKeyBinding {
  user_id: string;
  virtual_key_id: string;
  created_at: number;
}

/** 管理端列表行：绑定时间 + 两侧可读名称。 */
export interface UserVirtualKeyBindingView extends UserVirtualKeyBinding {
  username: string | null;
  virtual_key_name: string | null;
}

export interface BindResult {
  /** 本次真正新写入的 virtual_key_id。 */
  bound: string[];
  /** 请求里已处于绑定状态的 virtual_key_id（幂等重放不报错）。 */
  alreadyBound: string[];
}

/**
 * 把个人专属密钥（virtual_keys.personal_owner_id 非空）绑给归属之外的用户。
 * 密钥存在、请求本身也合法，只是归属不可转让——HTTP 层映射为 409。
 */
export class PersonalKeyBindingError extends Error {
  readonly code = 'personal_key_binding_forbidden';
  /** 发起绑定的用户。 */
  readonly userId: string;
  /** 被拒绝的 virtual_key_id（专属且归属他人的那部分）。 */
  readonly virtualKeyIds: string[];

  constructor(userId: string, virtualKeyIds: string[]) {
    super(`虚拟密钥为个人专属，不能绑定给其他用户: ${virtualKeyIds.join(', ')}`);
    this.name = 'PersonalKeyBindingError';
    this.userId = userId;
    this.virtualKeyIds = virtualKeyIds;
  }
}

export class InvalidVirtualKeyBindingError extends Error {
  readonly code = 'invalid_virtual_key_binding';

  constructor(message = '绑定的虚拟密钥不存在或重复') {
    super(message);
    this.name = 'InvalidVirtualKeyBindingError';
  }
}

function inPlaceholders(ids: string[]): string {
  return ids.map(() => '?').join(', ');
}

export const userVirtualKeyRepository = {
  /**
   * INNER JOIN：密钥行随 FK CASCADE 删除后绑定行同亡，不会返回半行。
   * vk.* 连同 personal_owner_id 一起带出（归属用户或 null），供上层区分
   * personal / shared 序列化。
   */
  async getVirtualKeysByUserId(
    userId: string,
  ): Promise<Array<VirtualKey & { bound_at: number }>> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        `SELECT vk.*, uvk.created_at AS bound_at
         FROM user_virtual_keys uvk
         INNER JOIN virtual_keys vk ON vk.id = uvk.virtual_key_id
         WHERE uvk.user_id = ? AND (vk.personal_owner_id IS NULL OR vk.personal_owner_id = uvk.user_id)
         ORDER BY vk.created_at DESC`,
        [userId],
      );
      return rows as Array<VirtualKey & { bound_at: number }>;
    } finally {
      conn.release();
    }
  },

  async listBoundUsersByVirtualKey(
    virtualKeyId: string,
  ): Promise<Array<{ user_id: string; username: string; bound_at: number }>> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        `SELECT uvk.user_id, u.username, uvk.created_at AS bound_at
         FROM user_virtual_keys uvk
         INNER JOIN users u ON u.id = uvk.user_id
         WHERE uvk.virtual_key_id = ?
         ORDER BY uvk.created_at ASC`,
        [virtualKeyId],
      );
      return rows as Array<{
        user_id: string;
        username: string;
        bound_at: number;
      }>;
    } finally {
      conn.release();
    }
  },

  /** 管理端全量绑定视图；users 无 FK，两侧都 LEFT JOIN 防御半删状态。 */
  async getAllBindings(): Promise<UserVirtualKeyBindingView[]> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.query(
        `SELECT uvk.user_id, u.username, uvk.virtual_key_id,
                vk.name AS virtual_key_name, uvk.created_at
         FROM user_virtual_keys uvk
         LEFT JOIN users u ON u.id = uvk.user_id
         LEFT JOIN virtual_keys vk ON vk.id = uvk.virtual_key_id
         ORDER BY uvk.created_at DESC`,
      );
      return rows as UserVirtualKeyBindingView[];
    } finally {
      conn.release();
    }
  },

  /** 传入 connection 时复用调用方的连接（如其事务内），不再自行取连接。 */
  async getBoundVirtualKeyIds(
    userId: string,
    virtualKeyIds: string[],
    connection?: PoolConnection,
  ): Promise<string[]> {
    if (virtualKeyIds.length === 0) return [];
    const conn = connection ?? await getDatabase().getConnection();
    try {
      const [rows] = await conn.query(
        `SELECT virtual_key_id FROM user_virtual_keys
         WHERE user_id = ? AND virtual_key_id IN (${inPlaceholders(virtualKeyIds)})`,
        [userId, ...virtualKeyIds],
      );
      return (rows as Array<{ virtual_key_id: string }>).map(
        (row) => row.virtual_key_id,
      );
    } finally {
      if (!connection) conn.release();
    }
  },

  /**
   * 幂等绑定：唯一键冲突时不修改现有绑定；其他数据库错误必须传播。
   *
   * 个人专属密钥（personal_owner_id 非空）只能绑给归属用户：请求里只要有一个
   * 密钥归属他人，整个请求以 PersonalKeyBindingError 失败，且不留任何写入——
   * 校验与写入在同一事务内完成。不传 connection 时事务由这里开启；传入时由
   * 调用方掌握事务边界（如签发的建钥 + 首次绑定同事务）。
   */
  async bind(
    userId: string,
    virtualKeyIds: string[],
    connection?: PoolConnection,
  ): Promise<BindResult> {
    const uniqueIds = [...new Set(virtualKeyIds)];
    if (uniqueIds.length === 0) return { bound: [], alreadyBound: [] };

    const run = async (conn: PoolConnection): Promise<BindResult> => {
      // 行锁把“读归属 → 写绑定”之间的密钥行钉住：归属虽创建后不可改，但并发
      // 删钥会让 INSERT 撞外键，并发建钥则可能让刚签发给别人的专属密钥在
      // 归属未被读到的情况下被绑出。
      const [keyRows] = await conn.query(
        `SELECT id, personal_owner_id FROM virtual_keys
         WHERE id IN (${inPlaceholders(uniqueIds)}) FOR UPDATE`,
        uniqueIds,
      );
      // MySQL compares key IDs using the table collation. Authorize the actual
      // locked rows, not a case-sensitive lookup by client-supplied spelling.
      const keys = keyRows as Array<{ id: string; personal_owner_id: string | null }>;
      const denied = keys.filter(key => key.personal_owner_id !== null && key.personal_owner_id !== userId).map(key => key.id);
      if (denied.length > 0) throw new PersonalKeyBindingError(userId, denied);

      const canonicalIds = keys.map(key => key.id);
      if (canonicalIds.length !== uniqueIds.length) throw new InvalidVirtualKeyBindingError('绑定的虚拟密钥不存在或重复');
      const existing = await this.getBoundVirtualKeyIds(userId, canonicalIds, conn);
      const already = new Set(existing);
      const missing = canonicalIds.filter((id) => !already.has(id));

      if (missing.length > 0) {
        await conn.query(
          `INSERT INTO user_virtual_keys (user_id, virtual_key_id, created_at) VALUES ${missing
            .map(() => '(?, ?, ?)')
            .join(', ')} ON DUPLICATE KEY UPDATE user_id = user_id`,
          missing.flatMap((id) => [userId, id, Date.now()]),
        );
      }

      return { bound: missing, alreadyBound: existing };
    };

    if (connection) return run(connection);

    const conn = await getDatabase().getConnection();
    try {
      await conn.beginTransaction();
      try {
        const result = await run(conn);
        await conn.commit();
        return result;
      } catch (error) {
        await conn.rollback();
        throw error;
      }
    } finally {
      conn.release();
    }
  },

  /** 解除单个绑定；返回 false 表示绑定本来就不存在（供路由层转 404）。 */
  async unbind(userId: string, virtualKeyId: string): Promise<boolean> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [result] = await conn.query(
        'DELETE FROM user_virtual_keys WHERE user_id = ? AND virtual_key_id = ?',
        [userId, virtualKeyId],
      );
      return ((result as ResultSetHeader).affectedRows ?? 0) > 0;
    } finally {
      conn.release();
    }
  },

  /** 解除某用户的全部绑定；返回被删除的行数（撤销立即生效的批量形态）。 */
  async unbindAllByUser(userId: string): Promise<number> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [result] = await conn.query(
        'DELETE FROM user_virtual_keys WHERE user_id = ?',
        [userId],
      );
      return (result as ResultSetHeader).affectedRows ?? 0;
    } finally {
      conn.release();
    }
  },

};
