import type { CostStats, ModelStat } from '@/api/config'
import { brandScale } from '@/styles/color-tokens'

export type ModelDistributionView = 'usage' | 'cost' | 'latency' | 'detail'
export type ModelDistributionMetric = 'requests' | 'tokens'

export interface ModelDistributionItem {
  key: string
  model: string
  providerName: string
  requestCount: number
  totalTokens: number
  avgResponseTime: number
  cost: number | null
  value: number
  share: number
  color: string
}

export interface ModelCostDistributionItem {
  model: string
  cost: number
  share: number
  promptTokens: number
  completionTokens: number
  cachedTokens: number
  pricingSource?: string
  color: string
}

export interface ModelLatencyDistributionItem {
  key: string
  model: string
  providerName: string
  avgResponseTime: number
  requestCount: number
  totalTokens: number
  color: string
}

export const MODEL_DISTRIBUTION_VIEW_STORAGE_KEY = 'llm-gateway.dashboard.modelDistributionView'

const VALID_VIEWS = new Set<ModelDistributionView>(['usage', 'cost', 'latency', 'detail'])

export function parseStoredDistributionView(raw: string | null | undefined): ModelDistributionView {
  if (raw && VALID_VIEWS.has(raw as ModelDistributionView)) {
    return raw as ModelDistributionView
  }
  return 'usage'
}

export function formatModelCost(cost: number): string {
  return cost > 0 && cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)
}

function resolvePalette(colors: readonly string[]): readonly string[] {
  return colors.length ? colors : [brandScale[600]]
}

export function buildModelDistributionItems(
  modelStats: ModelStat[],
  costStats: CostStats | null,
  metric: ModelDistributionMetric,
  colors: readonly string[]
): ModelDistributionItem[] {
  const costByModel = new Map<string, number>()
  for (const entry of costStats?.modelCosts || []) {
    costByModel.set(entry.model, Number(entry.cost || 0))
  }

  const modelTokenTotals = new Map<string, number>()
  const modelRequestTotals = new Map<string, number>()
  for (const row of modelStats) {
    modelTokenTotals.set(row.model, (modelTokenTotals.get(row.model) || 0) + Number(row.total_tokens || 0))
    modelRequestTotals.set(row.model, (modelRequestTotals.get(row.model) || 0) + Number(row.request_count || 0))
  }

  const filtered = modelStats
    .map((row) => {
      const requestCount = Number(row.request_count || 0)
      const totalTokens = Number(row.total_tokens || 0)
      const value = metric === 'requests' ? requestCount : totalTokens
      const totalModelCost = costByModel.get(row.model)
      let cost: number | null = null
      if (totalModelCost !== undefined) {
        const tokenSum = modelTokenTotals.get(row.model) || 0
        const reqSum = modelRequestTotals.get(row.model) || 0
        if (tokenSum > 0) {
          cost = totalModelCost * (totalTokens / tokenSum)
        } else if (reqSum > 0) {
          cost = totalModelCost * (requestCount / reqSum)
        } else {
          cost = totalModelCost
        }
      }
      return {
        key: `${row.model}::${row.provider_name || ''}`,
        model: row.model,
        providerName: row.provider_name || '',
        requestCount,
        totalTokens,
        avgResponseTime: Number(row.avg_response_time || 0),
        cost,
        value
      }
    })
    .filter((item) => item.value > 0)
    .sort((a, b) => {
      if (b.value !== a.value) return b.value - a.value
      const modelCmp = a.model.localeCompare(b.model)
      if (modelCmp !== 0) return modelCmp
      return a.providerName.localeCompare(b.providerName)
    })

  const total = filtered.reduce((sum, item) => sum + item.value, 0)
  const palette = resolvePalette(colors)

  return filtered.map((item, index) => ({
    ...item,
    share: total > 0 ? (item.value / total) * 100 : 0,
    color: palette[index % palette.length]
  }))
}

export function buildModelCostItems(
  costStats: CostStats | null,
  colors: readonly string[]
): ModelCostDistributionItem[] {
  const filtered = (costStats?.modelCosts || [])
    .map((entry) => ({
      model: entry.model,
      cost: Number(entry.cost || 0),
      promptTokens: Number(entry.promptTokens || 0),
      completionTokens: Number(entry.completionTokens || 0),
      cachedTokens: Number(entry.cachedTokens || 0),
      pricingSource: entry.pricingSource
    }))
    .filter((entry) => entry.cost > 0)
    .sort((a, b) => {
      if (b.cost !== a.cost) return b.cost - a.cost
      return a.model.localeCompare(b.model)
    })

  const totalCost = filtered.reduce((sum, entry) => sum + entry.cost, 0)
  const palette = resolvePalette(colors)

  return filtered.map((entry, index) => ({
    ...entry,
    share: totalCost > 0 ? (entry.cost / totalCost) * 100 : 0,
    color: palette[index % palette.length]
  }))
}

export function buildModelLatencyItems(
  modelStats: ModelStat[],
  colors: readonly string[]
): ModelLatencyDistributionItem[] {
  const filtered = modelStats
    .map((row) => ({
      key: `${row.model}::${row.provider_name || ''}`,
      model: row.model,
      providerName: row.provider_name || '',
      avgResponseTime: Number(row.avg_response_time || 0),
      requestCount: Number(row.request_count || 0),
      totalTokens: Number(row.total_tokens || 0)
    }))
    .filter((entry) => entry.avgResponseTime > 0)
    .sort((a, b) => {
      if (b.avgResponseTime !== a.avgResponseTime) return b.avgResponseTime - a.avgResponseTime
      if (b.requestCount !== a.requestCount) return b.requestCount - a.requestCount
      const modelCmp = a.model.localeCompare(b.model)
      if (modelCmp !== 0) return modelCmp
      return a.providerName.localeCompare(b.providerName)
    })

  const palette = resolvePalette(colors)
  return filtered.map((entry, index) => ({
    ...entry,
    color: palette[index % palette.length]
  }))
}
