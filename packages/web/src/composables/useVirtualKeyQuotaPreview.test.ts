import { describe, expect, it, vi } from 'vitest';
import { useVirtualKeyQuotaStatus } from '@/composables/useVirtualKeyQuotaStatus';
import type { VirtualKeyModelQuota } from '@/api/virtual-key';

vi.mock('@/utils/request', () => ({ default: { get: vi.fn() } }));

describe('quota preview cache', () => {
  it('uses the same two requests and invalidates stale preview after reset', async () => {
    type Response = { quotas: VirtualKeyModelQuota[] };
    let resolveOld!: (value: Response) => void;
    const old = new Promise<Response>(resolve => { resolveOld = resolve; });
    const get = vi.fn().mockImplementationOnce(() => old).mockImplementationOnce(() => old)
      .mockResolvedValue({ quotas: [{ model: 'fresh', limitMillions: 1, usedTokens: 0, requestCount: 0 }] });
    const { ensure, reset, statusById, previewById } = useVirtualKeyQuotaStatus(get);
    void ensure(['key']);
    reset();
    void ensure(['key']);
    await vi.waitFor(() => expect(statusById.value.key?.phase).toBe('loaded'));
    resolveOld({ quotas: [{ model: 'stale', limitMillions: 1, usedTokens: 0, requestCount: 0 }] });
    await Promise.resolve();
    await Promise.resolve();
    expect(previewById.value.key.map(x => x.model)).toEqual(['fresh']);
    expect(get).toHaveBeenCalledTimes(4);
    reset();
    expect(previewById.value).toEqual({});
  });
});
