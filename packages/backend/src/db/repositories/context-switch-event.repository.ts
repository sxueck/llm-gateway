import { randomUUID } from 'node:crypto';
import { getDatabase } from '../connection.js';

export interface ContextSwitchEventInput {
  virtualKeyId: string | null;
  sessionId: string;
  protocol: string;
  sourceFingerprint: string | null;
  targetFingerprint: string;
  sourceContextVersion: number | null;
  targetContextVersion: number;
  strategy: string;
  cleanedBlocks: number;
  cleanedChars: number;
  reason?: string | null;
}

export const contextSwitchEventRepository = {
  async insertSwitchEvent(event: ContextSwitchEventInput, now: number = Date.now()): Promise<void> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      await conn.query(
        `INSERT INTO context_switch_events
           (id, virtual_key_id, session_id, protocol, source_fingerprint, target_fingerprint,
            source_context_version, target_context_version, strategy, cleaned_blocks,
            cleaned_chars, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          event.virtualKeyId,
          event.sessionId,
          event.protocol,
          event.sourceFingerprint,
          event.targetFingerprint,
          event.sourceContextVersion,
          event.targetContextVersion,
          event.strategy,
          event.cleanedBlocks,
          event.cleanedChars,
          event.reason ?? null,
          now,
        ]
      );
    } finally {
      conn.release();
    }
  },

  async cleanupOldSwitchEvents(
    now: number = Date.now(),
    retentionMs: number = 30 * 24 * 3600 * 1000,
    batchSize: number = 500
  ): Promise<number> {
    const pool = getDatabase();
    const conn = await pool.getConnection();
    try {
      const [result] = await conn.query(
        `DELETE FROM context_switch_events
         WHERE created_at <= ?
         LIMIT ?`,
        [now - retentionMs, batchSize]
      );
      return (result as any).affectedRows || 0;
    } finally {
      conn.release();
    }
  },
};
