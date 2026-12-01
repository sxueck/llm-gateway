export const PROMPT_CACHE_LOW_HIT_RATE_PERCENT = 60;

export const PROMPT_CACHE_AGENT_MIN_REQUESTS = 20;
export const PROMPT_CACHE_AGENT_MIN_INPUT_TOKENS = 500_000;
export const PROMPT_CACHE_AGENT_MIN_AVG_INPUT_TOKENS = 2_000;

export const PROMPT_CACHE_FALLBACK_MIN_REQUESTS = 30;
export const PROMPT_CACHE_FALLBACK_MIN_INPUT_TOKENS = 1_000_000;
export const PROMPT_CACHE_FALLBACK_MIN_AVG_INPUT_TOKENS = 2_000;

export const PROMPT_CACHE_MIN_REQUESTS = PROMPT_CACHE_AGENT_MIN_REQUESTS;
export const PROMPT_CACHE_MIN_INPUT_TOKENS = PROMPT_CACHE_AGENT_MIN_INPUT_TOKENS;

export interface PromptCacheAlertRuleConfig {
  enabled: boolean;
  thresholdPercent: number;
  agentMinRequests: number;
  agentMinInputTokens: number;
  agentMinAvgInputTokens: number;
  fallbackMinRequests: number;
  fallbackMinInputTokens: number;
  fallbackMinAvgInputTokens: number;
}

export const DEFAULT_PROMPT_CACHE_ALERT_RULE: PromptCacheAlertRuleConfig = {
  enabled: true,
  thresholdPercent: PROMPT_CACHE_LOW_HIT_RATE_PERCENT,
  agentMinRequests: PROMPT_CACHE_AGENT_MIN_REQUESTS,
  agentMinInputTokens: PROMPT_CACHE_AGENT_MIN_INPUT_TOKENS,
  agentMinAvgInputTokens: PROMPT_CACHE_AGENT_MIN_AVG_INPUT_TOKENS,
  fallbackMinRequests: PROMPT_CACHE_FALLBACK_MIN_REQUESTS,
  fallbackMinInputTokens: PROMPT_CACHE_FALLBACK_MIN_INPUT_TOKENS,
  fallbackMinAvgInputTokens: PROMPT_CACHE_FALLBACK_MIN_AVG_INPUT_TOKENS,
};

function clampNonNegativeInt(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.floor(num));
}

function clampThresholdPercent(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(99, Math.max(1, num));
}

export function normalizePromptCacheAlertRule(
  raw?: Partial<PromptCacheAlertRuleConfig> | null,
): PromptCacheAlertRuleConfig {
  return {
    enabled: raw?.enabled !== false,
    thresholdPercent: clampThresholdPercent(
      raw?.thresholdPercent,
      DEFAULT_PROMPT_CACHE_ALERT_RULE.thresholdPercent,
    ),
    agentMinRequests: clampNonNegativeInt(
      raw?.agentMinRequests,
      DEFAULT_PROMPT_CACHE_ALERT_RULE.agentMinRequests,
    ),
    agentMinInputTokens: clampNonNegativeInt(
      raw?.agentMinInputTokens,
      DEFAULT_PROMPT_CACHE_ALERT_RULE.agentMinInputTokens,
    ),
    agentMinAvgInputTokens: clampNonNegativeInt(
      raw?.agentMinAvgInputTokens,
      DEFAULT_PROMPT_CACHE_ALERT_RULE.agentMinAvgInputTokens,
    ),
    fallbackMinRequests: clampNonNegativeInt(
      raw?.fallbackMinRequests,
      DEFAULT_PROMPT_CACHE_ALERT_RULE.fallbackMinRequests,
    ),
    fallbackMinInputTokens: clampNonNegativeInt(
      raw?.fallbackMinInputTokens,
      DEFAULT_PROMPT_CACHE_ALERT_RULE.fallbackMinInputTokens,
    ),
    fallbackMinAvgInputTokens: clampNonNegativeInt(
      raw?.fallbackMinAvgInputTokens,
      DEFAULT_PROMPT_CACHE_ALERT_RULE.fallbackMinAvgInputTokens,
    ),
  };
}

export interface PromptCacheHealthInput {
  totalRequests?: number | null;
  /** Total input tokens, including cached tokens. */
  promptTokens?: number | null;
  cachedTokens?: number | null;
}

export interface PromptCacheHealthOptions {
  thresholdPercent?: number;
  minRequests?: number;
  minInputTokens?: number;
  minAvgInputTokens?: number;
}

export interface PromptCacheHealth {
  hitRate: number;
  inputTokens: number;
  avgInputTokens: number;
  totalRequests: number;
  hasEnoughSample: boolean;
  isLow: boolean;
  thresholdPercent: number;
}

export type PromptCacheAlertScope = 'coding-agent' | 'overall';

export interface PromptCacheScopedHealth extends PromptCacheHealth {
  scope: PromptCacheAlertScope;
}

/**
 * Evaluate whether prompt cache hit rate is below the configured threshold
 * once request count, total input tokens, and average input length meet the floor.
 */
export function evaluatePromptCacheHealth(
  input: PromptCacheHealthInput | null | undefined,
  options: PromptCacheHealthOptions = {},
): PromptCacheHealth {
  const thresholdPercent = options.thresholdPercent ?? PROMPT_CACHE_LOW_HIT_RATE_PERCENT;
  const minRequests = options.minRequests ?? PROMPT_CACHE_AGENT_MIN_REQUESTS;
  const minInputTokens = options.minInputTokens ?? PROMPT_CACHE_AGENT_MIN_INPUT_TOKENS;
  const minAvgInputTokens = options.minAvgInputTokens ?? PROMPT_CACHE_AGENT_MIN_AVG_INPUT_TOKENS;

  const totalRequests = Math.max(0, Number(input?.totalRequests || 0));
  const inputTokens = Math.max(0, Number(input?.promptTokens || 0));
  const cachedTokens = Math.max(0, Number(input?.cachedTokens || 0));
  const avgInputTokens = totalRequests > 0 ? inputTokens / totalRequests : 0;
  const hitRate = inputTokens > 0 ? (Math.min(cachedTokens, inputTokens) / inputTokens) * 100 : 0;
  const hasEnoughSample =
    totalRequests >= minRequests &&
    inputTokens >= minInputTokens &&
    avgInputTokens >= minAvgInputTokens;
  const isLow = hasEnoughSample && hitRate < thresholdPercent;

  return {
    hitRate,
    inputTokens,
    avgInputTokens,
    totalRequests,
    hasEnoughSample,
    isLow,
    thresholdPercent,
  };
}

/**
 * Prefer evaluating recognized Coding Agent traffic so short-prompt workloads
 * (such as translation) do not dilute hit rate or cause false alarms. Only when
 * Coding Agent traffic has not reached its sample floor does it fall back to
 * evaluating overall traffic under a stricter volume and context-length floor.
 */
export function evaluateScopedPromptCacheHealth(
  params: {
    codingAgent?: PromptCacheHealthInput | null;
    overall?: PromptCacheHealthInput | null;
  },
  options?: Partial<PromptCacheAlertRuleConfig> | null,
): PromptCacheScopedHealth {
  const rule = normalizePromptCacheAlertRule(options);

  const agentHealth = evaluatePromptCacheHealth(params.codingAgent, {
    thresholdPercent: rule.thresholdPercent,
    minRequests: rule.agentMinRequests,
    minInputTokens: rule.agentMinInputTokens,
    minAvgInputTokens: rule.agentMinAvgInputTokens,
  });

  if (agentHealth.hasEnoughSample) {
    return {
      ...agentHealth,
      isLow: rule.enabled && agentHealth.isLow,
      scope: 'coding-agent',
    };
  }

  const overallHealth = evaluatePromptCacheHealth(params.overall, {
    thresholdPercent: rule.thresholdPercent,
    minRequests: rule.fallbackMinRequests,
    minInputTokens: rule.fallbackMinInputTokens,
    minAvgInputTokens: rule.fallbackMinAvgInputTokens,
  });

  return {
    ...overallHealth,
    isLow: rule.enabled && overallHealth.isLow,
    scope: 'overall',
  };
}
