import type { Connection } from "mysql2/promise";

export async function ensureVirtualKeyConcurrencySamplesTable(conn: Connection): Promise<void> {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS virtual_key_concurrency_samples (
      sampled_at BIGINT UNSIGNED NOT NULL,
      instance_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      active_count INT UNSIGNED NOT NULL,
      queued_count INT UNSIGNED NOT NULL,
      PRIMARY KEY (sampled_at, instance_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}
