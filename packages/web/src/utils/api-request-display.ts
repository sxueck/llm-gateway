import type { ApiRequest } from '@/api/api-request'
import { extractRequestPreview } from '@/utils/content-truncator'

const intFormat = new Intl.NumberFormat('en-US')
export const formatMs = (value: number) => intFormat.format(Math.round(value))
export const formatTokens = (value: unknown) => intFormat.format(Number(value) || 0)

export type JsonLike = Record<string, any> | string | null | undefined

export function parseJsonLike(value: JsonLike): Record<string, any> | null {
  if (!value) return null
  if (typeof value === 'object') return value
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

export function getRequestParams(row: ApiRequest): Record<string, any> | null {
  return parseJsonLike(row.request_params_json)
}

function previewFromJson(value: JsonLike): string {
  const parsed = parseJsonLike(value)
  if (!parsed) return '-'

  const text = JSON.stringify(parsed)
  if (!text) return '-'
  return text.length > 80 ? `${text.slice(0, 80)}...` : text
}

export function getRequestPreview(row: ApiRequest): string {
  if (row.request_body) {
    return extractRequestPreview(row.request_body)
  }
  return previewFromJson(row.request_params_json)
}

/**
 * 汇总口径里的 token 数不可信（流式部分请求 summary 与 body.usage 并存），
 * 优先读行列，缺失时回退解析 response_body 的 usage，与详情抽屉保持一致。
 */
export function getRequestTokens(row: ApiRequest, type: 'input' | 'output'): number {
  const isInput = type === 'input'
  const direct = isInput ? row.prompt_tokens : row.completion_tokens
  if (direct) return direct
  try {
    const usage = JSON.parse(row.response_body || '{}')?.usage
    if (!usage) return 0
    const base = isInput
      ? (usage.input_tokens ?? usage.prompt_tokens ?? 0)
      : (usage.output_tokens ?? usage.completion_tokens ?? 0)
    return isInput && base === 0
      ? base +
          (usage.input_tokens_details?.cached_tokens ??
            usage.prompt_tokens_details?.cached_tokens ??
            0)
      : base
  } catch {
    return 0
  }
}

function toPositiveFiniteNumber(value: unknown): number | null {
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? num : null
}

export function getRequestCachedTokens(row: ApiRequest): number {
  const direct = toPositiveFiniteNumber(row.cached_tokens)
  if (direct !== null) return direct

  const metaCached = toPositiveFiniteNumber(parseJsonLike(row.response_meta_json)?.cached_tokens)
  if (metaCached !== null) return metaCached

  const usage = parseJsonLike(row.response_body)?.usage
  if (!usage || typeof usage !== 'object') return 0

  const bodyCached = toPositiveFiniteNumber(
    usage.input_tokens_details?.cached_tokens ??
      usage.prompt_tokens_details?.cached_tokens ??
      usage.cache_read_input_tokens
  )
  return bodyCached ?? 0
}

export function getCacheInputTokens(inputTokens: number, cachedTokens: number): number {
  return cachedTokens > inputTokens ? inputTokens + cachedTokens : inputTokens
}

export function getRequestTotalInputTokens(row: ApiRequest): number {
  return getCacheInputTokens(getRequestTokens(row, 'input'), getRequestCachedTokens(row))
}

export function getCacheRateFromTokens(inputTokens: number, cachedTokens: number, cacheHit: boolean): number | null {
  if (cacheHit) return 100
  if (inputTokens <= 0 && cachedTokens <= 0) return null
  const totalInput = getCacheInputTokens(inputTokens, cachedTokens)
  return totalInput <= 0 ? null : Math.min(100, Math.max(0, (cachedTokens / totalInput) * 100))
}

export function getRequestCacheRate(row: ApiRequest): number | null {
  if (row.cache_hit === 1) return 100
  return getCacheRateFromTokens(getRequestTokens(row, 'input'), getRequestCachedTokens(row), false)
}

export function formatCacheRate(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return '-'
  if (rate <= 0) return '0%'
  if (rate >= 100) return '100%'
  if (rate < 0.1) return '<0.1%'
  if (rate >= 99.95) return '99.9%'
  return `${rate.toFixed(1)}%`
}
