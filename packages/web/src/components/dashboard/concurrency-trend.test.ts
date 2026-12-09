import { expect, it } from 'vitest'
import { alignConcurrencySamples } from '@/components/dashboard/concurrency-trend'

it('aligns samples on the server window, preserving true zero and gaps as distinct values', () => {
  expect(alignConcurrencySamples({
    startTime: 30_000,
    endTime: 90_000,
    intervalMs: 30_000,
    points: [
      { timestamp: 30_000, active: 0, queued: 0, reportingInstances: 1 },
      { timestamp: 90_000, active: 2, queued: 1, reportingInstances: 2 },
    ],
  })).toEqual([
    { timestamp: 30_000, active: 0, queued: 0, reportingInstances: 1 },
    { timestamp: 60_000, active: null, queued: null, reportingInstances: null },
    { timestamp: 90_000, active: 2, queued: 1, reportingInstances: 2 },
  ])
})
