import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  getEnabledNamesByIds: vi.fn(),
}));

vi.mock("../db/connection.js", () => ({
  getDatabase: () => ({
    query: mocks.query,
    getConnection: async () => ({ query: mocks.query, release: vi.fn() }),
  }),
  withTransaction: vi.fn(),
}));

vi.mock("../db/repositories/model.repository.js", () => ({
  modelRepository: {
    getEnabledNamesByIds: mocks.getEnabledNamesByIds,
  },
}));

import { virtualKeyModelQuotaRepository } from "../db/repositories/virtual-key-quota.repository.js";
import { virtualKeyQuota } from "./virtual-key-quota.js";

const NOW = new Date("2026-12-02T12:00:00+08:00").getTime();

describe("bound quota balances visibility and pending deltas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    virtualKeyQuota.resetForTesting();
    mocks.getEnabledNamesByIds.mockResolvedValue([]);
  });

  it("exposes committed daily/weekly usage for bound regular keys and hides unlogged keys", async () => {
    mocks.query.mockResolvedValueOnce([[
      {
        virtual_key_id: "vk-shared",
        virtual_key_name: "Shared Key",
        enabled: 1,
        model_id: null,
        model_ids: null,
        model: "gpt-4o",
        limit_millions: 1,
        weekly_limit_millions: 2,
        usage_visible: 1,
        used_daily_tokens: "100000",
        used_weekly_tokens: "250000",
      },
      {
        virtual_key_id: "vk-unlogged",
        virtual_key_name: "Unlogged Key",
        enabled: 1,
        model_id: null,
        model_ids: null,
        model: "gpt-4o",
        limit_millions: 1,
        weekly_limit_millions: null,
        usage_visible: 0,
        used_daily_tokens: null,
        used_weekly_tokens: null,
      },
    ]]);

    const rows = await virtualKeyModelQuotaRepository.getBoundQuotaUsage("u1", "2026-12-02", "2026-11-30");
    const sql = mocks.query.mock.calls[0][0] as string;

    expect(sql).toContain("COALESCE(vk.disable_logging, 0) = 0");
    expect(sql).not.toContain("vk.personal_owner_id = uvk.user_id AND COALESCE(vk.disable_logging, 0) = 0");
    expect(rows).toEqual([
      {
        virtualKeyId: "vk-shared",
        virtualKeyName: "Shared Key",
        enabled: true,
        model_id: null,
        model_ids: null,
        model: "gpt-4o",
        limitMillions: 1,
        weeklyLimitMillions: 2,
        usedDailyTokens: 100_000,
        usedWeeklyTokens: 250_000,
      },
      {
        virtualKeyId: "vk-unlogged",
        virtualKeyName: "Unlogged Key",
        enabled: true,
        model_id: null,
        model_ids: null,
        model: "gpt-4o",
        limitMillions: 1,
        weeklyLimitMillions: null,
        usedDailyTokens: null,
        usedWeeklyTokens: null,
      },
    ]);
  });

  it("includes unflushed in-memory pending tokens in user quota balances", async () => {
    mocks.query.mockResolvedValueOnce([[
      {
        virtual_key_id: "vk-shared",
        virtual_key_name: "Shared Key",
        enabled: 1,
        model_id: null,
        model_ids: null,
        model: "gpt-4o",
        limit_millions: 0.001,
        weekly_limit_millions: 0.004,
        usage_visible: 1,
        used_daily_tokens: "200",
        used_weekly_tokens: "1200",
      },
      {
        virtual_key_id: "vk-unlogged",
        virtual_key_name: "Unlogged Key",
        enabled: 1,
        model_id: null,
        model_ids: null,
        model: "gpt-4o",
        limit_millions: 0.001,
        weekly_limit_millions: null,
        usage_visible: 0,
        used_daily_tokens: null,
        used_weekly_tokens: null,
      },
    ]]);

    virtualKeyQuota.record("vk-shared", "gpt-4o", 300, NOW);
    virtualKeyQuota.record("vk-unlogged", "gpt-4o", 300, NOW);

    const balances = await virtualKeyQuota.getBalancesForUser("u1", NOW);
    expect(balances).toEqual([
      {
        virtualKeyId: "vk-shared",
        virtualKeyName: "Shared Key",
        enabled: true,
        model: "gpt-4o",
        daily: { limitTokens: 1000, remainingTokens: 500 },
        weekly: { limitTokens: 4000, remainingTokens: 2500 },
      },
      {
        virtualKeyId: "vk-unlogged",
        virtualKeyName: "Unlogged Key",
        enabled: true,
        model: "gpt-4o",
        daily: { limitTokens: 1000, remainingTokens: null },
        weekly: null,
      },
    ]);
  });
});
