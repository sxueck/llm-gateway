import { describe, expect, it } from 'vitest'
import type { RoutingTargetStatus } from '@/api/config'
import { collectRoutingTargets } from '@/components/dashboard/routing-targets'

function target(targetKey: string, circuitState: RoutingTargetStatus['circuitState']): RoutingTargetStatus {
  return { targetKey, circuitState, isAnonymousAffinitySelected: false, boundSessionCount: 0 }
}

describe('collectRoutingTargets', () => {
  it('keeps enabled targets, deduplicates shared circuits and sorts incidents first', () => {
    expect(collectRoutingTargets([
      { configId: 'a', targets: [target('p1', 'CLOSED'), target('p2::model::variant', 'OPEN')] },
      { configId: 'b', targets: [target('p1', 'CLOSED'), target('p3', 'HALF_OPEN')] },
      { configId: 'disabled', targets: [target('p4', 'OPEN')] }
    ], new Set(['a', 'b']))).toEqual([
      { key: 'p2::model::variant', providerId: 'p2', model: 'model::variant', state: 'OPEN' },
      { key: 'p3', providerId: 'p3', model: null, state: 'HALF_OPEN' },
      { key: 'p1', providerId: 'p1', model: null, state: 'CLOSED' }
    ])
  })

  it('does not report incidents from disabled routes', () => {
    expect(collectRoutingTargets([{ configId: 'a', targets: [target('p1', 'OPEN')] }], new Set())).toEqual([])
  })
})
