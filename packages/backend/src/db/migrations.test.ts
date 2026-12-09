import type { Connection } from "mysql2/promise";
import { describe, expect, test, vi } from "vitest";
import { applyMigrations, getCurrentVersion, migrations } from "./migrations.js";

function connection(names: string[] = [], generation: number | null = null) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("INFORMATION_SCHEMA.TABLES")) return [names.map((name) => ({ name }))];
    if (sql.includes("SELECT generation")) return [generation === null ? [] : [{ generation }]];
    if (sql.includes("INSERT INTO schema_baseline")) generation = 2;
    if (sql.includes("MAX(version)")) return [[{ version: null }]];
    return [[]];
  });
  return { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
}

describe("v2 database baseline", () => {
  test("establishes generation 2 on an empty database and applies pending migrations", async () => {
    const conn = connection();
    await applyMigrations(conn as unknown as Connection);
    expect(conn.query).toHaveBeenCalledWith("INSERT INTO schema_baseline (id, generation) VALUES (1, 2)");
    expect(conn.beginTransaction).toHaveBeenCalled();
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    // 空库的表由 createTables 连同 session_id 一起建；迁移只登记版本，绝不先跑 DDL。
    expect(issued.some((sql) => sql.includes("ALTER TABLE"))).toBe(false);
    expect(issued.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS virtual_key_concurrency_samples"))).toBe(true);
    expect(issued.some((sql) => /DROP |TRUNCATE /.test(sql))).toBe(false);
  });

  test.each([["users"], ["schema_migrations"], ["other_table"]])("rejects legacy objects before any writes: %s", async (name) => {
    const conn = connection([name]);
    await expect(applyMigrations(conn as unknown as Connection)).rejects.toThrow("Legacy database detected");
    expect(conn.query).toHaveBeenCalledTimes(1);
  });

  test("accepts the current baseline without reinitializing it", async () => {
    const conn = connection(["users", "schema_baseline", "schema_migrations"], 2);
    expect(await getCurrentVersion(conn as unknown as Connection)).toBe(0);
    expect(conn.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO schema_baseline"))).toBe(false);
  });

  test.each([null, 1, 3])("rejects missing or unsupported baseline %s", async (generation) => {
    const conn = connection(["users", "schema_baseline"], generation);
    await expect(getCurrentVersion(conn as unknown as Connection)).rejects.toThrow(/baseline/);
    expect(conn.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO schema_baseline"))).toBe(false);
  });

  test("propagates metadata read failures instead of treating them as an empty database", async () => {
    const conn = connection();
    conn.query.mockRejectedValueOnce(new Error("permission denied"));
    await expect(applyMigrations(conn as unknown as Connection)).rejects.toThrow("permission denied");
  });
});

describe("migration 1: api_requests.session_id", () => {
  // 已存在 session_id 列与索引的库：迁移必须幂等，不重跑 DDL。
  function provisionedConn(appliedVersion: number | null) {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[{ name: "api_requests" }, { name: "schema_baseline" }, { name: "schema_migrations" }]];
      }
      if (sql.includes("SELECT generation")) return [[{ generation: 2 }]];
      if (sql.includes("MAX(version)")) return [[{ version: appliedVersion }]];
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) return [[{ name: "session_id" }]];
      if (sql.includes("INFORMATION_SCHEMA.STATISTICS")) return [[{ name: "idx_api_requests_session" }]];
      return [[]];
    });
    return { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
  }

  test("skips DDL when the column and index already exist", async () => {
    const conn = provisionedConn(null);
    await migrations[0].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ALTER TABLE"))).toBe(false);
  });

  test("empty schema records nothing but the version (scratch dry-run / rebuild order)", async () => {
    const conn = connection();
    await migrations[0].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ALTER TABLE"))).toBe(false);
  });

  test("upgrades a table that predates session_id", async () => {
    const conn = connection(["api_requests", "schema_baseline", "schema_migrations"], 2);
    await migrations[0].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ADD COLUMN session_id"))).toBe(true);
    expect(issued.some((sql) => sql.includes("ADD INDEX idx_api_requests_session"))).toBe(true);
  });

  test("does not re-apply recorded migrations once all versions are applied", async () => {
    const conn = provisionedConn(14);
    await applyMigrations(conn as unknown as Connection);
    expect(conn.beginTransaction).not.toHaveBeenCalled();
    expect(conn.query.mock.calls.some(([sql]) => String(sql).includes("ALTER TABLE"))).toBe(false);
  });
});

describe("migration 4: model_daily_usage_batches", () => {
  test("creates the idempotency marker table idempotently", async () => {
    const conn = connection();
    await migrations[3].up!(conn as unknown as Connection);
    await migrations[3].up!(conn as unknown as Connection);

    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued).toHaveLength(2);
    expect(issued.every((sql) => sql.includes("CREATE TABLE IF NOT EXISTS model_daily_usage_batches"))).toBe(true);
  });
});

describe("migration 5: virtual_key_model_quotas", () => {
  test("creates the quota, usage and batch idempotency tables idempotently", async () => {
    const conn = connection();
    await migrations[4].up!(conn as unknown as Connection);
    await migrations[4].up!(conn as unknown as Connection);

    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued).toHaveLength(6);
    expect(
      issued.filter((sql) =>
        /CREATE TABLE IF NOT EXISTS virtual_key_model_quotas\b/.test(sql),
      ),
    ).toHaveLength(2);
    expect(
      issued.filter((sql) =>
        /CREATE TABLE IF NOT EXISTS virtual_key_model_daily_usage\b/.test(sql),
      ),
    ).toHaveLength(2);
    expect(
      issued.filter((sql) =>
        sql.includes(
          "CREATE TABLE IF NOT EXISTS virtual_key_model_daily_usage_batches",
        ),
      ),
    ).toHaveLength(2);
  });

  test("keeps the retired global quota tables' data (no DROP/TRUNCATE)", async () => {
    const conn = connection();
    await migrations[4].up!(conn as unknown as Connection);

    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    // 旧全局额度停用但数据保留：迁移绝不能删 model_daily_usage*。
    expect(issued.some((sql) => /DROP |TRUNCATE /.test(sql))).toBe(false);
  });

  test("down drops only the three new tables", async () => {
    const conn = connection();
    await migrations[4].down!(conn as unknown as Connection);

    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued).toEqual([
      expect.stringContaining(
        "DROP TABLE IF EXISTS virtual_key_model_daily_usage_batches",
      ),
      expect.stringContaining(
        "DROP TABLE IF EXISTS virtual_key_model_daily_usage",
      ),
      expect.stringContaining("DROP TABLE IF EXISTS virtual_key_model_quotas"),
    ]);
  });
});

describe("migration 6: login_ip_lockout", () => {
  test("is version 6 and rolls back reversibly", () => {
    expect(migrations[5].version).toBe(6);
    expect(migrations[5].name).toBe("login_ip_lockout");
    expect(typeof migrations[5].down).toBe("function");
  });

  test("creates both lockout tables idempotently (re-run issues the same DDL)", async () => {
    const conn = connection();
    await migrations[5].up!(conn as unknown as Connection);
    await migrations[5].up!(conn as unknown as Connection);

    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued).toHaveLength(4);
    expect(issued.filter((sql) => sql.includes("CREATE TABLE IF NOT EXISTS login_attempt_lockouts"))).toHaveLength(2);
    expect(issued.filter((sql) => sql.includes("CREATE TABLE IF NOT EXISTS login_lockout_events"))).toHaveLength(2);
    // 不含任何非幂等 DDL
    expect(issued.some((sql) => /ALTER TABLE|DROP /.test(sql))).toBe(false);
  });

  test("ships the bucket key and the indexes required by access and cleanup paths", async () => {
    const conn = connection();
    await migrations[5].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql)).join("\n");
    // 封锁桶 = (ip, username)：共享出口 IP 下一个用户名不能封锁其它账号
    expect(issued).toContain("username VARCHAR(64) NOT NULL");
    expect(issued).toContain("PRIMARY KEY (ip, username)");
    expect(issued).toContain("INDEX idx_login_attempt_lockouts_last_failed (last_failed_at)");
    expect(issued).toContain("INDEX idx_login_attempt_lockouts_locked_until (locked_until)");
    expect(issued).toContain("code VARCHAR(64) NOT NULL UNIQUE");
    expect(issued).toContain("INDEX idx_login_lockout_events_created_at (created_at)");
  });

  test("down drops both tables idempotently", async () => {
    const conn = connection();
    await migrations[5].down!(conn as unknown as Connection);
    await migrations[5].down!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued).toHaveLength(4);
    expect(issued.every((sql) => sql.startsWith("DROP TABLE IF EXISTS login_"))).toBe(true);
  });

  test("is applied when the recorded version is 5 and recorded afterwards", async () => {
    const recorded: Array<{ version: number; name: string }> = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[{ name: "users" }, { name: "schema_baseline" }, { name: "schema_migrations" }]];
      }
      if (sql.includes("SELECT generation")) return [[{ generation: 2 }]];
      if (sql.includes("MAX(version)")) return [[{ version: 5 }]];
      if (sql.includes("INSERT INTO schema_migrations")) {
        recorded.push({ version: params![0] as number, name: params![1] as string });
      }
      return [[]];
    });
    const conn = { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
    await applyMigrations(conn as unknown as Connection);
    const issued = query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS login_attempt_lockouts"))).toBe(true);
    expect(recorded).toEqual([
      { version: 6, name: "login_ip_lockout" },
      { version: 7, name: "virtual_key_model_quotas_weekly_limit" },
      { version: 8, name: "users_role" },
      { version: 9, name: "user_virtual_keys_binding" },
      { version: 10, name: "agent_search_runs_options_json" },
      { version: 11, name: "virtual_key_quota_usage_reset" },
      { version: 12, name: "virtual_keys_personal_owner" },
      { version: 13, name: "virtual_keys_concurrency_queue" },
      { version: 14, name: "virtual_key_concurrency_samples" },
    ]);
  });
});

describe("migration 7: virtual_key_model_quotas_weekly_limit", () => {
  function v7Conn(table: boolean, columns: Array<{ name: string; nullable: string }>) {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [table ? [{ name: "virtual_key_model_quotas" }] : []];
      }
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) return [columns];
      return [[]];
    });
    return { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
  }

  test("is version 7 and reversible", () => {
    expect(migrations[6].version).toBe(7);
    expect(migrations[6].name).toBe("virtual_key_model_quotas_weekly_limit");
    expect(typeof migrations[6].down).toBe("function");
  });

  test("empty schema records the version without DDL (scratch dry-run / rebuild order)", async () => {
    const conn = v7Conn(false, []);
    await migrations[6].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => /ALTER|DROP |UPDATE /.test(sql))).toBe(false);
  });

  test("adds the weekly column and relaxes limit_millions on legacy tables", async () => {
    const conn = v7Conn(true, [{ name: "limit_millions", nullable: "NO" }]);
    await migrations[6].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(
      issued.some((sql) =>
        sql.includes(
          "ADD COLUMN weekly_limit_millions DECIMAL(12,3) NULL DEFAULT NULL",
        )),
    ).toBe(true);
    expect(
      issued.some((sql) =>
        sql.includes("MODIFY COLUMN limit_millions DECIMAL(12,3) NULL DEFAULT NULL")),
    ).toBe(true);
  });

  test("skips DDL when schema.ts already created the nullable columns", async () => {
    const conn = v7Conn(true, [
      { name: "limit_millions", nullable: "YES" },
      { name: "weekly_limit_millions", nullable: "YES" },
    ]);
    await migrations[6].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ALTER TABLE"))).toBe(false);
  });

  test("backfills only the missing piece (weekly exists, daily still NOT NULL)", async () => {
    const conn = v7Conn(true, [
      { name: "limit_millions", nullable: "NO" },
      { name: "weekly_limit_millions", nullable: "YES" },
    ]);
    await migrations[6].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(
      issued.some((sql) => sql.includes("ADD COLUMN weekly_limit_millions")),
    ).toBe(false);
    expect(
      issued.some((sql) => sql.includes("MODIFY COLUMN limit_millions")),
    ).toBe(true);
  });

  test("down drops the weekly column and restores NOT NULL after zeroing NULLs", async () => {
    const conn = v7Conn(true, [
      { name: "limit_millions", nullable: "YES" },
      { name: "weekly_limit_millions", nullable: "YES" },
    ]);
    await migrations[6].down!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(
      issued.some((sql) => sql.includes("DROP COLUMN weekly_limit_millions")),
    ).toBe(true);
    expect(
      issued.some((sql) =>
        sql.includes("SET limit_millions = 0 WHERE limit_millions IS NULL")),
    ).toBe(true);
    expect(
      issued.some((sql) =>
        sql.includes("MODIFY COLUMN limit_millions DECIMAL(12,3) NOT NULL")),
    ).toBe(true);
  });

  test("down on an empty schema is a no-op beyond the metadata read", async () => {
    const conn = v7Conn(false, []);
    await migrations[6].down!(conn as unknown as Connection);
    expect(conn.query).toHaveBeenCalledTimes(1);
    expect(String(conn.query.mock.calls[0][0])).toContain("INFORMATION_SCHEMA.TABLES");
  });

  test("is applied when the recorded version is 6 and recorded afterwards", async () => {
    const recorded: Array<{ version: number; name: string }> = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[
          { name: "virtual_key_model_quotas" },
          { name: "schema_baseline" },
          { name: "schema_migrations" },
        ]];
      }
      if (sql.includes("SELECT generation")) return [[{ generation: 2 }]];
      if (sql.includes("MAX(version)")) return [[{ version: 6 }]];
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) {
        return [[{ name: "limit_millions", nullable: "NO" }]];
      }
      if (sql.includes("INSERT INTO schema_migrations")) {
        recorded.push({ version: params![0] as number, name: params![1] as string });
      }
      return [[]];
    });
    const conn = { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
    await applyMigrations(conn as unknown as Connection);
    const issued = query.mock.calls.map(([sql]) => String(sql));
    expect(
      issued.some((sql) => sql.includes("ADD COLUMN weekly_limit_millions")),
    ).toBe(true);
    expect(recorded).toEqual([
      { version: 7, name: "virtual_key_model_quotas_weekly_limit" },
      { version: 8, name: "users_role" },
      { version: 9, name: "user_virtual_keys_binding" },
      { version: 10, name: "agent_search_runs_options_json" },
      { version: 11, name: "virtual_key_quota_usage_reset" },
      { version: 12, name: "virtual_keys_personal_owner" },
      { version: 13, name: "virtual_keys_concurrency_queue" },
      { version: 14, name: "virtual_key_concurrency_samples" },
    ]);
  });
});

describe("migration 8: users_role", () => {
  function v8Conn(options: {
    table?: boolean;
    roleColumn?: boolean;
    roleIndex?: boolean;
    admins?: Array<{ id: string }>;
  }) {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [options.table ? [{ name: "users" }] : []];
      }
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) {
        return [options.roleColumn ? [{ name: "role" }] : []];
      }
      if (sql.includes("INFORMATION_SCHEMA.STATISTICS")) {
        return [options.roleIndex ? [{ name: "idx_users_role" }] : []];
      }
      if (sql.includes("SELECT id FROM users WHERE role = 'admin'")) {
        return [options.admins ?? []];
      }
      return [[]];
    });
    return { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
  }

  test("is version 8 and reversible", () => {
    expect(migrations[7].version).toBe(8);
    expect(migrations[7].name).toBe("users_role");
    expect(typeof migrations[7].down).toBe("function");
  });

  test("empty schema records the version without DDL (scratch dry-run / rebuild order)", async () => {
    const conn = v8Conn({});
    await migrations[7].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => /ALTER |UPDATE /.test(sql))).toBe(false);
  });

  test("adds the role column and index, then promotes the stable first user", async () => {
    const conn = v8Conn({ table: true });
    await migrations[7].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(
      issued.some((sql) =>
        sql.includes(
          "ADD COLUMN role ENUM('admin','user') NOT NULL DEFAULT 'user'",
        )),
    ).toBe(true);
    expect(issued.some((sql) => sql.includes("ADD INDEX idx_users_role (role)"))).toBe(true);
    // 旧数据回填：created_at 可能并列，再按 id 排序保证稳定，只提升首行
    expect(
      issued.some((sql) =>
        sql === "UPDATE users SET role = 'admin' ORDER BY created_at ASC, id ASC LIMIT 1"),
    ).toBe(true);
  });

  test("keeps an existing admin: idempotent re-run issues no DDL/DML", async () => {
    const conn = v8Conn({ table: true, roleColumn: true, roleIndex: true, admins: [{ id: "u1" }] });
    await migrations[7].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => /ALTER |UPDATE /.test(sql))).toBe(false);
  });

  test("recovers the backfill when the column exists but no admin does (crash after ALTER)", async () => {
    const conn = v8Conn({ table: true, roleColumn: true, roleIndex: true });
    await migrations[7].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ALTER TABLE"))).toBe(false);
    expect(
      issued.some((sql) =>
        sql === "UPDATE users SET role = 'admin' ORDER BY created_at ASC, id ASC LIMIT 1"),
    ).toBe(true);
  });

  test("down drops the index before the column", async () => {
    const conn = v8Conn({ table: true, roleColumn: true, roleIndex: true });
    await migrations[7].down!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    const indexDrop = issued.findIndex((sql) => sql.includes("DROP INDEX idx_users_role"));
    const columnDrop = issued.findIndex((sql) => sql.includes("DROP COLUMN role"));
    expect(indexDrop).toBeGreaterThanOrEqual(0);
    expect(columnDrop).toBeGreaterThan(indexDrop);
  });

  test("down on an empty schema is a no-op beyond the metadata read", async () => {
    const conn = v8Conn({});
    await migrations[7].down!(conn as unknown as Connection);
    expect(conn.query).toHaveBeenCalledTimes(1);
    expect(String(conn.query.mock.calls[0][0])).toContain("INFORMATION_SCHEMA.TABLES");
  });

  test("is applied when the recorded version is 7 and recorded afterwards", async () => {
    const recorded: Array<{ version: number; name: string }> = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[{ name: "users" }, { name: "schema_baseline" }, { name: "schema_migrations" }]];
      }
      if (sql.includes("SELECT generation")) return [[{ generation: 2 }]];
      if (sql.includes("MAX(version)")) return [[{ version: 7 }]];
      if (sql.includes("INSERT INTO schema_migrations")) {
        recorded.push({ version: params![0] as number, name: params![1] as string });
      }
      return [[]];
    });
    const conn = { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
    await applyMigrations(conn as unknown as Connection);
    const issued = query.mock.calls.map(([sql]) => String(sql));
    expect(
      issued.some((sql) => sql.includes("ADD COLUMN role ENUM('admin','user')")),
    ).toBe(true);
    expect(
      issued.some((sql) =>
        sql === "UPDATE users SET role = 'admin' ORDER BY created_at ASC, id ASC LIMIT 1"),
    ).toBe(true);
    expect(recorded).toEqual([{ version: 8, name: "users_role" }, { version: 9, name: "user_virtual_keys_binding" }, { version: 10, name: "agent_search_runs_options_json" }, { version: 11, name: "virtual_key_quota_usage_reset" }, { version: 12, name: "virtual_keys_personal_owner" }, { version: 13, name: "virtual_keys_concurrency_queue" }, { version: 14, name: "virtual_key_concurrency_samples" }]);
  });
});

describe("migration 2: virtual_keys.context_budget_tokens", () => {
  function v2Conn(columns: string[]) {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[{ name: "virtual_keys" }, { name: "schema_baseline" }, { name: "schema_migrations" }]];
      }
      if (sql.includes("SELECT generation")) return [[{ generation: 2 }]];
      if (sql.includes("MAX(version)")) return [[{ version: 1 }]];
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) return [columns.map((name) => ({ name }))];
      return [[]];
    });
    return { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
  }

  test("swaps dynamic_compression_enabled for context_budget_tokens", async () => {
    const conn = v2Conn(["dynamic_compression_enabled"]);
    await migrations[1].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ADD COLUMN context_budget_tokens"))).toBe(true);
    expect(issued.some((sql) => sql.includes("DROP COLUMN dynamic_compression_enabled"))).toBe(true);
  });

  test("skips DDL when the swap already happened", async () => {
    const conn = v2Conn(["context_budget_tokens"]);
    await migrations[1].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ALTER TABLE"))).toBe(false);
  });

  test("down restores the legacy column", async () => {
    const conn = v2Conn(["context_budget_tokens"]);
    await migrations[1].down!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("DROP COLUMN context_budget_tokens"))).toBe(true);
    expect(issued.some((sql) => sql.includes("ADD COLUMN dynamic_compression_enabled"))).toBe(true);
  });
});

describe("migration 10: agent_search_runs.options_json", () => {
  function conn(opts: { table: boolean; column?: boolean }) {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[...(opts.table ? [{ name: "agent_search_runs" }] : [])]];
      }
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) {
        return [[...(opts.column ? [{ name: "options_json" }] : [])]];
      }
      return [[]];
    });
    return { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
  }

  test("adds options_json after model_profile on existing tables", async () => {
    const c = conn({ table: true });
    await migrations[9].up!(c as unknown as Connection);
    const issued = c.query.mock.calls.map(([sql]) => String(sql));
    expect(
      issued.some(
        (sql) =>
          sql.includes("ALTER TABLE agent_search_runs ADD COLUMN options_json TEXT") &&
          sql.includes("AFTER model_profile"),
      ),
    ).toBe(true);
  });

  test("is idempotent when the column already exists", async () => {
    const c = conn({ table: true, column: true });
    await migrations[9].up!(c as unknown as Connection);
    expect(
      c.query.mock.calls.some(([sql]) => String(sql).includes("ALTER TABLE")),
    ).toBe(false);
  });

  test("empty schema records nothing but the version (rebuild creates the column via schema.ts)", async () => {
    const c = conn({ table: false });
    await migrations[9].up!(c as unknown as Connection);
    expect(
      c.query.mock.calls.some(([sql]) => String(sql).includes("ALTER TABLE")),
    ).toBe(false);
  });

  test("down drops the column when present", async () => {
    const c = conn({ table: true, column: true });
    await migrations[9].down!(c as unknown as Connection);
    expect(
      c.query.mock.calls.some(([sql]) => String(sql).includes("DROP COLUMN options_json")),
    ).toBe(true);
  });
});

describe("migration 11: virtual key quota reset baselines", () => {
  const names = ["daily_reset_tokens", "daily_reset_requests", "weekly_reset_tokens", "weekly_reset_requests"];

  function usageTable(columns: string[]) {
    const query = vi.fn(async (sql: string) => sql.includes("INFORMATION_SCHEMA.COLUMNS")
      ? [columns.map((name) => ({ name }))]
      : [[]]);
    return { query };
  }

  test("preserves existing usage and adds missing reset baselines with zero defaults", async () => {
    const conn = usageTable(["consumed_tokens", "request_count", "daily_reset_tokens"]);
    await migrations[10].up(conn as unknown as Connection);
    const [ddl] = conn.query.mock.calls[1];
    expect(ddl).toContain("ALTER TABLE virtual_key_model_daily_usage");
    expect(ddl).not.toContain("ADD COLUMN daily_reset_tokens");
    for (const name of names.slice(1)) {
      expect(ddl).toMatch(new RegExp(`ADD COLUMN ${name} (BIGINT|INT) NOT NULL DEFAULT 0`));
    }
  });

  test("does not alter a missing or already migrated table", async () => {
    for (const columns of [[], ["consumed_tokens", ...names]]) {
      const conn = usageTable(columns);
      await migrations[10].up(conn as unknown as Connection);
      expect(conn.query).toHaveBeenCalledTimes(1);
    }
  });
});

describe("migration 12: virtual_keys_personal_owner", () => {
  function v12Conn(opts: { table?: boolean; column?: boolean }) {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[...(opts.table ? [{ name: "virtual_keys" }] : [])]];
      }
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) {
        return [[...(opts.column ? [{ name: "personal_owner_id" }] : [])]];
      }
      return [[]];
    });
    return { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
  }

  test("is irreversible (ownership cannot be reconstructed)", () => {
    const migration = migrations[11];
    expect(migration.version).toBe(12);
    expect(migration.name).toBe("virtual_keys_personal_owner");
    // 删列会永久丢失归属事实，再次升级后专属密钥会退化为可共享密钥，故不提供 down。
    expect(migration.down).toBeUndefined();
  });

  test("empty schema records the version without DDL (scratch dry-run / rebuild order)", async () => {
    const conn = v12Conn({});
    await migrations[11].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => /ALTER|DROP |UPDATE /.test(sql))).toBe(false);
    expect(conn.query).toHaveBeenCalledTimes(1);
  });

  test("adds a nullable owner column and never backfills existing rows", async () => {
    const conn = v12Conn({ table: true });
    await migrations[11].up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    const ddl = issued.filter((sql) => sql.includes("ALTER TABLE virtual_keys"));
    expect(ddl).toHaveLength(1);
    expect(ddl[0]).toContain("ADD COLUMN personal_owner_id VARCHAR(255) DEFAULT NULL");
    expect(ddl[0]).not.toContain("NOT NULL");
    expect(ddl[0]).toContain("AFTER context_normalization_enabled");
    // 勿回填：存量密钥保持共享语义，迁移不得改写任何行。
    expect(issued.some((sql) => /UPDATE |INSERT |DELETE /.test(sql))).toBe(false);
  });

  test("is idempotent when schema.ts already created the column", async () => {
    const conn = v12Conn({ table: true, column: true });
    await migrations[11].up!(conn as unknown as Connection);
    await migrations[11].up!(conn as unknown as Connection);
    expect(
      conn.query.mock.calls.some(([sql]) => String(sql).includes("ALTER TABLE")),
    ).toBe(false);
  });

  test("is applied when the recorded version is 11 and recorded afterwards", async () => {
    const recorded: Array<{ version: number; name: string }> = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[{ name: "virtual_keys" }, { name: "schema_baseline" }, { name: "schema_migrations" }]];
      }
      if (sql.includes("SELECT generation")) return [[{ generation: 2 }]];
      if (sql.includes("MAX(version)")) return [[{ version: 11 }]];
      if (sql.includes("INSERT INTO schema_migrations")) {
        recorded.push({ version: params![0] as number, name: params![1] as string });
      }
      return [[]];
    });
    const conn = { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
    await applyMigrations(conn as unknown as Connection);
    expect(
      query.mock.calls.some(([sql]) => String(sql).includes("ADD COLUMN personal_owner_id")),
    ).toBe(true);
    expect(recorded).toEqual([{ version: 12, name: "virtual_keys_personal_owner" }, { version: 13, name: "virtual_keys_concurrency_queue" }, { version: 14, name: "virtual_key_concurrency_samples" }]);
  });
});

describe("migration 13: virtual_keys_concurrency_queue", () => {
  function v13Conn(opts: { table?: boolean; columns?: string[] }) {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [[...(opts.table ? [{ name: "virtual_keys" }] : [])]];
      }
      if (sql.includes("INFORMATION_SCHEMA.COLUMNS")) {
        return [[...(opts.columns ?? []).map((name) => ({ name }))]];
      }
      return [[]];
    });
    return { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
  }

  const migration = migrations.find((entry) => entry.version === 13)!;

  test("registers the concurrency queue migration", () => {
    expect(migration.version).toBe(13);
    expect(migration.name).toBe("virtual_keys_concurrency_queue");
  });

  test("empty schema records the version without DDL (scratch dry-run / rebuild order)", async () => {
    const conn = v13Conn({});
    await migration.up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ALTER TABLE"))).toBe(false);
    expect(conn.query).toHaveBeenCalledTimes(1);
  });

  test("adds all four concurrency columns when none exist", async () => {
    const conn = v13Conn({ table: true });
    await migration.up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ADD COLUMN max_concurrency INT"))).toBe(true);
    expect(issued.some((sql) => sql.includes("ADD COLUMN queue_enabled TINYINT"))).toBe(true);
    expect(issued.some((sql) => sql.includes("ADD COLUMN queue_timeout_ms INT"))).toBe(true);
    expect(issued.some((sql) => sql.includes("ADD COLUMN max_queue_size INT"))).toBe(true);
    // 勿回填：NULL/默认值走列定义，迁移不得改写任何行。
    expect(issued.some((sql) => /UPDATE |INSERT |DELETE /.test(sql))).toBe(false);
  });

  test("is idempotent per column when schema.ts already created them", async () => {
    const all = ["max_concurrency", "queue_enabled", "queue_timeout_ms", "max_queue_size"];
    const conn = v13Conn({ table: true, columns: all });
    await migration.up!(conn as unknown as Connection);
    await migration.up!(conn as unknown as Connection);
    expect(
      conn.query.mock.calls.some(([sql]) => String(sql).includes("ALTER TABLE")),
    ).toBe(false);
  });

  test("only adds the missing columns on a partially migrated table", async () => {
    const conn = v13Conn({ table: true, columns: ["max_concurrency", "queue_enabled"] });
    await migration.up!(conn as unknown as Connection);
    const issued = conn.query.mock.calls.map(([sql]) => String(sql));
    expect(issued.some((sql) => sql.includes("ADD COLUMN max_concurrency"))).toBe(false);
    expect(issued.some((sql) => sql.includes("ADD COLUMN queue_enabled"))).toBe(false);
    expect(issued.some((sql) => sql.includes("ADD COLUMN queue_timeout_ms"))).toBe(true);
    expect(issued.some((sql) => sql.includes("ADD COLUMN max_queue_size"))).toBe(true);
  });
});

describe("migration 14: virtual_key_concurrency_samples", () => {
  test("upgrades a v13 database when schema bootstrap already created the sample table", async () => {
    let version = 13;
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("INFORMATION_SCHEMA.TABLES")) {
        return [["schema_baseline", "schema_migrations", "virtual_key_concurrency_samples"].map((name) => ({ name }))];
      }
      if (sql.includes("SELECT generation")) return [[{ generation: 2 }]];
      if (sql.includes("MAX(version)")) return [[{ version }]];
      if (sql.includes("INSERT INTO schema_migrations")) version = Number(params?.[0]);
      return [[]];
    });
    const conn = { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn() };
    await applyMigrations(conn as unknown as Connection);
    await applyMigrations(conn as unknown as Connection);
    const ddl = query.mock.calls.filter(([sql]) => sql.includes("CREATE TABLE IF NOT EXISTS virtual_key_concurrency_samples"));
    expect(ddl).toHaveLength(1);
    expect(ddl[0][0]).toContain("PRIMARY KEY (sampled_at, instance_id)");
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO schema_migrations"),
      [14, "virtual_key_concurrency_samples", expect.any(Number)],
    );
    expect(conn.commit).toHaveBeenCalledTimes(1);
  });
});
