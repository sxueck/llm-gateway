import { watch, type Ref } from 'vue';
import type { VirtualModelTarget, RoutingConfigType } from '@/types/virtual-model';

export function useRoutingTargets(configType: Ref<RoutingConfigType>, targets: Ref<VirtualModelTarget[]>) {
  function isWeighted() {
    return ['loadbalance', 'hash', 'affinity'].includes(configType.value);
  }

  function strategyDefaults() {
    return {
      weight: isWeighted() ? 0.5 : undefined,
      onStatusCodes: configType.value === 'fallback' ? [] : undefined,
    };
  }

  function addTarget() {
    targets.value.push({ providerId: '', modelName: '', ...strategyDefaults() });
  }

  function removeTarget(index: number) {
    targets.value.splice(index, 1);
  }

  function moveTarget(index: number, direction: -1 | 1) {
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= targets.value.length) return;
    const items = [...targets.value];
    [items[index], items[newIndex]] = [items[newIndex], items[index]];
    targets.value = items;
  }

  function getTotalWeight(): number {
    return isWeighted() ? targets.value.reduce((sum, t) => sum + (t.weight || 0), 0) : 0;
  }

  watch(configType, () => {
    targets.value = targets.value.map(t => ({ ...t, ...strategyDefaults() }));
  });

  return { addTarget, removeTarget, moveTarget, getTotalWeight };
}
