import { getDatabase } from '../connection.js';

class CircuitBreakerStatsRepository {
  async incrementTrigger(providerId: string): Promise<void> {
    const pool = getDatabase();
    const now = Date.now();

    // Insert-or-update trigger_count for provider (累计统计)
    await pool.query(
      `INSERT INTO circuit_breaker_stats (provider_id, trigger_count, last_trigger_at, created_at, updated_at)
       VALUES (?, 1, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         trigger_count = trigger_count + 1,
         last_trigger_at = VALUES(last_trigger_at),
         updated_at = VALUES(updated_at)`,
      [providerId, now, now, now]
    );

    await pool.query(
      `INSERT INTO circuit_breaker_events (provider_id, triggered_at) VALUES (?, ?)`,
      [providerId, now]
    );
  }
}

export const circuitBreakerStatsRepository = new CircuitBreakerStatsRepository();
