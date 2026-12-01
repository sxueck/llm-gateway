import { describe, expect, it } from 'vitest'
import type { CostStats, ModelStat } from '@/api/config'
import {
  buildModelCostItems,
  buildModelDistributionItems,
  buildModelLatencyItems,
  formatModelCost,
  parseStoredDistributionView
} from './model-distribution'

describe('model-distribution helpers', () => {
  it('sorts descending, computes share percentages, and prorates duplicate model costs by token share', () => {
    const modelStats: ModelStat[] = [
      { model: 'gpt-4o', provider_name: 'openai-a', request_count: 10, total_tokens: 3000, avg_response_time: 850 },
      { model: 'gpt-4o', provider_name: 'openai-b', request_count: 5, total_tokens: 1000, avg_response_time: 920 },
      { model: 'claude-sonnet', provider_name: 'anthropic', request_count: 20, total_tokens: 6000, avg_response_time: 1200 },
      { model: 'unused-model', provider_name: 'other', request_count: 0, total_tokens: 0, avg_response_time: 0 }
    ]
    const costStats: CostStats = {
      totalCost: 2.0,
      modelCosts: [
        { model: 'gpt-4o', cost: 0.8, promptTokens: 3000, completionTokens: 1000, cachedTokens: 0 },
        { model: 'claude-sonnet', cost: 1.2, promptTokens: 4000, completionTokens: 2000, cachedTokens: 0 }
      ]
    }

    const items = buildModelDistributionItems(modelStats, costStats, 'tokens', ['#111111', '#222222'])
    expect(items).toHaveLength(3)
    expect(items.map(i => `${i.model}:${i.providerName}`)).toEqual([
      'claude-sonnet:anthropic',
      'gpt-4o:openai-a',
      'gpt-4o:openai-b'
    ])
    expect(items[0].share).toBeCloseTo(60)
    expect(items[1].share).toBeCloseTo(30)
    expect(items[2].share).toBeCloseTo(10)
    expect(items[0].cost).toBeCloseTo(1.2)
    expect(items[1].cost).toBeCloseTo(0.6)
    expect(items[2].cost).toBeCloseTo(0.2)
    expect(items.map(i => i.color)).toEqual(['#111111', '#222222', '#111111'])
  })

  it('orders by request_count when metric is requests and ignores zero-value items', () => {
    const modelStats: ModelStat[] = [
      { model: 'low-req-high-tok', provider_name: 'p1', request_count: 2, total_tokens: 9000, avg_response_time: 400 },
      { model: 'high-req-low-tok', provider_name: 'p2', request_count: 8, total_tokens: 1000, avg_response_time: 200 },
      { model: 'zero-req', provider_name: 'p3', request_count: 0, total_tokens: 100, avg_response_time: 100 }
    ]

    const items = buildModelDistributionItems(modelStats, null, 'requests', ['#111111'])
    expect(items.map(i => i.model)).toEqual(['high-req-low-tok', 'low-req-high-tok'])
    expect(items[0].share).toBeCloseTo(80)
    expect(items[1].share).toBeCloseTo(20)
    expect(items[0].cost).toBeNull()
  })

  it('builds cost distribution sorted descending and drops zero-cost models', () => {
    const costStats: CostStats = {
      totalCost: 2.5,
      modelCosts: [
        { model: 'gpt-4o-mini', cost: 0.5, promptTokens: 1000, completionTokens: 500, cachedTokens: 0 },
        { model: 'claude-sonnet', cost: 2.0, promptTokens: 5000, completionTokens: 1000, cachedTokens: 200 },
        { model: 'free-model', cost: 0, promptTokens: 100, completionTokens: 50, cachedTokens: 0 }
      ]
    }

    const items = buildModelCostItems(costStats, ['#111111', '#222222'])
    expect(items.map(i => i.model)).toEqual(['claude-sonnet', 'gpt-4o-mini'])
    expect(items[0].share).toBeCloseTo(80)
    expect(items[1].share).toBeCloseTo(20)
    expect(items.map(i => i.color)).toEqual(['#111111', '#222222'])
  })

  it('builds latency distribution sorted slowest-first and drops zero-latency items', () => {
    const modelStats: ModelStat[] = [
      { model: 'fast-model', provider_name: 'p1', request_count: 100, total_tokens: 5000, avg_response_time: 320 },
      { model: 'slow-model', provider_name: 'p2', request_count: 20, total_tokens: 4000, avg_response_time: 1450 },
      { model: 'zero-latency', provider_name: 'p3', request_count: 5, total_tokens: 100, avg_response_time: 0 }
    ]

    const items = buildModelLatencyItems(modelStats, ['#111111', '#222222'])
    expect(items.map(i => i.model)).toEqual(['slow-model', 'fast-model'])
    expect(items[0].avgResponseTime).toBe(1450)
    expect(items[1].avgResponseTime).toBe(320)
  })

  it('formats small and standard costs', () => {
    expect(formatModelCost(0)).toBe('0.00')
    expect(formatModelCost(0.0042)).toBe('0.0042')
    expect(formatModelCost(1.236)).toBe('1.24')
  })

  it('parses valid stored business dimensions and falls back to usage', () => {
    expect(parseStoredDistributionView('usage')).toBe('usage')
    expect(parseStoredDistributionView('cost')).toBe('cost')
    expect(parseStoredDistributionView('latency')).toBe('latency')
    expect(parseStoredDistributionView('detail')).toBe('detail')
    expect(parseStoredDistributionView('meter')).toBe('usage')
    expect(parseStoredDistributionView('pie')).toBe('usage')
    expect(parseStoredDistributionView('invalid')).toBe('usage')
    expect(parseStoredDistributionView(null)).toBe('usage')
  })
})
