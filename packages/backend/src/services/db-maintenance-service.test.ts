import { beforeEach, describe, expect, test, vi } from "vitest";

// Shared mutable mock connection. The service under test imports
// `getDatabase` from '../connection.js'; each test installs its own
// connection with a `query` implementation.
const connectionMock = vi.hoisted(() => {
  let current: any = null;
  return {
    getDatabase: () => ({ getConnection: async () => current }),
    setQuery: (handler: (sql: string, params?: any[]) => [any, any?]) => {
      current = {
        query: vi.fn(async (sql: string, params?: any[]) => handler(sql, params)),
        release: vi.fn(() => {}),
      };
    },
    currentConnection: () => current,
  };
});

vi.mock("../db/connection.js", () => ({ getDatabase: connectionMock.getDatabase }));

const repoMock = vi.hoisted(() => ({
  cleanupOldSwitchEvents: vi.fn(async (): Promise<number> => 0),
  configGet: vi.fn(async (): Promise<any> => undefined),
  configSet: vi.fn(async (): Promise<void> => {}),
}));

vi.mock("../db/index.js", () => ({
  contextSwitchEventDb: {
    cleanupOldSwitchEvents: repoMock.cleanupOldSwitchEvents,
  },
  systemConfigDb: { get: repoMock.configGet, set: repoMock.configSet },
}));

import {
  DEFAULT_RETENTION_DAYS,
  buildPurgePlans,
  getMaintenanceSettings,
  isValidPurgeTarget,
  listPurgeTargets,
  optimizeTables,
  runPurge,
  saveMaintenanceSettings,
} from "./db-maintenance-service.js";

const NOW = 1_700_000_000_000;

function mockSelect(rows: any[]) {
  connectionMock.setQuery(() => [rows]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("purge targets", () => {
  test("lists only age-based targets (bindings expire via Redis TTL)", () => {
    const targets = listPurgeTargets();
    expect(targets).toEqual([
      "api_requests",
      "expert_routing_logs",
      "expert_routing_training_records",
      "circuit_breaker_events",
      "context_switch_events",
    ]);
    expect(targets).not.toContain("expert_routing_session_bindings");
    expect(targets).not.toContain("session_context_bindings");
  });

  test("rejects legacy binding targets", () => {
    expect(isValidPurgeTarget("expert_routing_session_bindings")).toBe(false);
    expect(isValidPurgeTarget("session_context_bindings")).toBe(false);
    expect(isValidPurgeTarget("api_requests")).toBe(true);
  });
});

describe("buildPurgePlans", () => {
  test("builds age plans with cutoff estimates", async () => {
    mockSelect([{ total: 12 }]);
    const plans = await buildPurgePlans(["api_requests"], { retentionDays: { api_requests: 7 } }, NOW);
    const cutoffAt = NOW - 7 * 24 * 60 * 60 * 1000;
    expect(plans).toEqual([
      { table: "api_requests", mode: "age", cutoffAt, estimatedRows: 12 },
    ]);
    const queries = connectionMock.currentConnection().query.mock.calls as [string, any[]][];
    expect(queries[0][0]).toContain("COUNT(*)");
    expect(queries[0][1]).toEqual(["api_requests", "created_at", cutoffAt]);
  });

  test("rejects legacy binding targets", async () => {
    mockSelect([{ total: 0 }]);
    await expect(
      buildPurgePlans(["session_context_bindings"], { retentionDays: {} }, NOW),
    ).rejects.toThrow(/unknown purge target/);
    await expect(
      buildPurgePlans(["expert_routing_session_bindings"], { retentionDays: {} }, NOW),
    ).rejects.toThrow(/unknown purge target/);
  });
});

describe("runPurge", () => {
  test("batch-deletes age targets until a partial batch", async () => {
    let call = 0;
    connectionMock.setQuery(() => {
      call += 1;
      return [{ affectedRows: call < 3 ? 3 : 1 }];
    });
    const results = await runPurge(["circuit_breaker_events"], { retentionDays: {} }, 3, NOW);
    expect(results).toEqual([{ table: "circuit_breaker_events", deleted: 7, batches: 3 }]);
    const queries = connectionMock.currentConnection().query.mock.calls as [string, any[]][];
    expect(queries).toHaveLength(3);
    expect(queries[0][0]).toContain("DELETE FROM");
    expect(queries[0][1]).toEqual([
      "circuit_breaker_events",
      "triggered_at",
      NOW - DEFAULT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
      3,
    ]);
  });

  test("purges switch events through the repository with a retention window", async () => {
    repoMock.cleanupOldSwitchEvents.mockResolvedValue(0);
    const results = await runPurge(["context_switch_events"], { retentionDays: { context_switch_events: 30 } }, 5, NOW);
    expect(results).toEqual([{ table: "context_switch_events", deleted: 0, batches: 1 }]);
    expect(repoMock.cleanupOldSwitchEvents).toHaveBeenCalledWith(NOW, 30 * 24 * 60 * 60 * 1000, 5);
  });

  test("rejects legacy binding targets", async () => {
    await expect(
      runPurge(["expert_routing_session_bindings"], { retentionDays: {} }, 10, NOW),
    ).rejects.toThrow(/unknown purge target/);
    await expect(
      runPurge(["session_context_bindings"], { retentionDays: {} }, 10, NOW),
    ).rejects.toThrow(/unknown purge target/);
  });

  test("rejects unknown targets", async () => {
    await expect(runPurge(["models"], { retentionDays: {} }, 10, NOW)).rejects.toThrow(
      /unknown purge target/,
    );
  });
});

describe("optimizeTables", () => {
  test("reports missing tables without executing SQL", async () => {
    mockSelect([{ total: 0 }]);
    const results = await optimizeTables(["no_such_table"]);
    expect(results).toEqual([{ table: "no_such_table", ok: false, messages: ["table not found"] }]);
  });

  test("optimizes an existing table and maps the result rows", async () => {
    connectionMock.setQuery((sql) =>
      sql.includes("information_schema")
        ? [[{ total: 1 }]]
        : [[{ Msg_type: "note", Msg_text: "Table does not support optimize, doing recreate + analyze instead" }, { Msg_type: "status", Msg_text: "OK" }]],
    );
    const results = await optimizeTables(["api_requests"]);
    expect(results).toEqual([
      {
        table: "api_requests",
        ok: true,
        messages: [
          "note: Table does not support optimize, doing recreate + analyze instead",
          "status: OK",
        ],
      },
    ]);
    const optimizeCall = (connectionMock.currentConnection().query.mock.calls as [string, any[]][]).find(
      ([sql]) => sql.includes("OPTIMIZE TABLE"),
    );
    expect(optimizeCall?.[0]).toContain("OPTIMIZE TABLE ??");
    expect(optimizeCall?.[1]).toEqual(["api_requests"]);
  });
});

describe("settings persistence", () => {
  test("reads and normalizes the stored JSON", async () => {
    repoMock.configGet.mockResolvedValue({ value: JSON.stringify({ retentionDays: { api_requests: 14 } }) });
    const settings = await getMaintenanceSettings();
    expect(settings.retentionDays).toEqual({ api_requests: 14 });
  });

  test("falls back to defaults on unparsable storage", async () => {
    repoMock.configGet.mockResolvedValue({ value: "{broken" });
    expect(await getMaintenanceSettings()).toEqual({ retentionDays: {} });
  });

  test("saves the normalized settings payload", async () => {
    await saveMaintenanceSettings({ retentionDays: { api_requests: -5 } });
    expect(repoMock.configSet).toHaveBeenCalledWith(
      "db_maintenance_settings",
      JSON.stringify({ retentionDays: { api_requests: 1 } }),
      expect.any(String),
    );
  });
});
