import { nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type { RoutingConfigType, VirtualModelTarget } from '@/types/virtual-model';
import { useRoutingTargets } from './useRoutingTargets';

describe('routing editor targets', () => {
  it('keeps the targets and order while resetting only strategy settings', async () => {
    const type = ref<RoutingConfigType>('hash');
    const targets = ref<VirtualModelTarget[]>([
      { providerId: 'a', modelName: 'first', weight: 1 },
      { providerId: 'b', modelName: 'second', weight: 0 },
    ]);
    const editor = useRoutingTargets(type, targets);
    editor.moveTarget(1, -1);
    type.value = 'fallback';
    await nextTick();
    expect(targets.value).toEqual([
      { providerId: 'b', modelName: 'second', weight: undefined, onStatusCodes: [] },
      { providerId: 'a', modelName: 'first', weight: undefined, onStatusCodes: [] },
    ]);
    targets.value[0].onStatusCodes!.push(503);
    expect(targets.value[1].onStatusCodes).toEqual([]);
    expect(editor.getTotalWeight()).toBe(0);

    type.value = 'loadbalance';
    await nextTick();
    editor.removeTarget(0);
    editor.addTarget();
    expect(targets.value).toEqual([
      { providerId: 'a', modelName: 'first', weight: 0.5, onStatusCodes: undefined },
      { providerId: '', modelName: '', weight: 0.5, onStatusCodes: undefined },
    ]);
    expect(editor.getTotalWeight()).toBe(1);
  });
});
