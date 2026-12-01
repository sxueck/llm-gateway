import { describe, expect, it } from 'vitest'
import type { ApiRequest } from '@/api/api-request'
import {
  formatCacheRate,
  getRequestCacheRate,
  getRequestCachedTokens,
  getRequestTotalInputTokens
} from './api-request-display'

function makeRequest(overrides: Partial<ApiRequest> = {}): ApiRequest {
  return {
    id: 'req-1',
    virtual_key_id: 'vk-1',
    provider_id: 'p-1',
    model: 'gpt-4o',
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    cached_tokens: 0,
    status: 'success',
    response_time: 100,
    tffb_ms: 20,
    error_message: null,
    created_at: 1_700_000_000_000,
    request_body: null,
    response_body: null,
    cache_hit: 0,
    request_type: 'chat',
    compression_original_tokens: null,
    compression_saved_tokens: null,
    ...overrides
  }
}

describe('api-request-display cache helpers', () => {
  it('computes normal prompt cache rates and formats them', () => {
    const row = makeRequest({ prompt_tokens: 1000, cached_tokens: 800 })
    expect(getRequestCachedTokens(row)).toBe(800)
    expect(getRequestTotalInputTokens(row)).toBe(1000)
    expect(getRequestCacheRate(row)).toBe(80)
    expect(formatCacheRate(getRequestCacheRate(row))).toBe('80.0%')
  })

  it('avoids rounding near-100% prompt cache hits up to 100%', () => {
    const row1 = makeRequest({ prompt_tokens: 175496, cached_tokens: 175360 })
    expect(formatCacheRate(getRequestCacheRate(row1))).toBe('99.9%')

    const row2 = makeRequest({ prompt_tokens: 100000, cached_tokens: 99990 })
    expect(formatCacheRate(getRequestCacheRate(row2))).toBe('99.9%')
  })

  it('formats tiny non-zero cache rates as <0.1%', () => {
    const row = makeRequest({ prompt_tokens: 100000, cached_tokens: 50 })
    expect(formatCacheRate(getRequestCacheRate(row))).toBe('<0.1%')
  })

  it('returns 0% when prompt tokens exist without cached tokens', () => {
    const row = makeRequest({ prompt_tokens: 1000, cached_tokens: 0 })
    expect(getRequestCacheRate(row)).toBe(0)
    expect(formatCacheRate(getRequestCacheRate(row))).toBe('0%')
  })

  it('returns null and formats as - when both prompt and cached tokens are zero', () => {
    const row = makeRequest({ prompt_tokens: 0, cached_tokens: 0 })
    expect(getRequestCacheRate(row)).toBeNull()
    expect(formatCacheRate(getRequestCacheRate(row))).toBe('-')
  })

  it('returns 100% when gateway response cache_hit is 1', () => {
    const row = makeRequest({ cache_hit: 1, prompt_tokens: 0, cached_tokens: 0 })
    expect(getRequestCacheRate(row)).toBe(100)
    expect(formatCacheRate(getRequestCacheRate(row))).toBe('100%')
  })

  it('handles legacy rows where cached_tokens exceeds prompt_tokens', () => {
    const row = makeRequest({ prompt_tokens: 100, cached_tokens: 900 })
    expect(getRequestTotalInputTokens(row)).toBe(1000)
    expect(getRequestCacheRate(row)).toBe(90)
    expect(formatCacheRate(getRequestCacheRate(row))).toBe('90.0%')
  })

  it('extracts cached tokens from response_meta_json and response_body fallbacks', () => {
    const fromMeta = makeRequest({
      cached_tokens: 0,
      prompt_tokens: 500,
      response_meta_json: JSON.stringify({ cached_tokens: 250 })
    })
    expect(getRequestCachedTokens(fromMeta)).toBe(250)
    expect(formatCacheRate(getRequestCacheRate(fromMeta))).toBe('50.0%')

    const fromOpenAiBody = makeRequest({
      cached_tokens: null,
      response_body: JSON.stringify({
        usage: { prompt_tokens: 400, prompt_tokens_details: { cached_tokens: 100 } }
      })
    })
    expect(getRequestCachedTokens(fromOpenAiBody)).toBe(100)
    expect(formatCacheRate(getRequestCacheRate(fromOpenAiBody))).toBe('25.0%')

    const fromAnthropicBody = makeRequest({
      cached_tokens: null,
      prompt_tokens: 1000,
      response_body: JSON.stringify({
        usage: { input_tokens: 200, cache_read_input_tokens: 800 }
      })
    })
    expect(getRequestCachedTokens(fromAnthropicBody)).toBe(800)
    expect(formatCacheRate(getRequestCacheRate(fromAnthropicBody))).toBe('80.0%')
  })
})
