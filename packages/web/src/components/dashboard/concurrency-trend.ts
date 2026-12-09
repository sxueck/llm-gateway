import type { VirtualKeyConcurrencyTrend } from '@/api/virtual-key'

export function alignConcurrencySamples(trend: VirtualKeyConcurrencyTrend) {
  const samples = new Map(trend.points.map(point => [point.timestamp, point]))
  return Array.from({ length: (trend.endTime - trend.startTime) / trend.intervalMs + 1 }, (_, i) => {
    const timestamp = trend.startTime + i * trend.intervalMs
    return samples.get(timestamp) ?? { timestamp, active: null, queued: null, reportingInstances: null }
  })
}
