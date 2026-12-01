import type { RoutingConfigStatus, RoutingTargetStatus } from '@/api/config'

type CircuitState = RoutingTargetStatus['circuitState']

const priority: Record<CircuitState, number> = { OPEN: 0, HALF_OPEN: 1, CLOSED: 2 }

export function collectRoutingTargets(configs: RoutingConfigStatus[], enabledIds: ReadonlySet<string>) {
  const states = new Map<string, CircuitState>()
  for (const config of configs) {
    if (!enabledIds.has(config.configId)) continue
    for (const { targetKey, circuitState } of config.targets) {
      states.set(targetKey, circuitState)
    }
  }

  return [...states].map(([key, state]) => {
    // The runtime key is either providerId or providerId::modelOverride.
    const separator = key.indexOf('::')
    return {
      key,
      state,
      providerId: separator === -1 ? key : key.slice(0, separator),
      model: separator === -1 ? null : key.slice(separator + 2)
    }
  }).sort((a, b) => priority[a.state] - priority[b.state] || a.key.localeCompare(b.key))
}
