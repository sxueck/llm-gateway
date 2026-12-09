import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { virtualKeyConcurrency } from './virtual-key-concurrency.js';

const KEY = 'vk-test';

function acquire(limit: number | null, extra: Partial<Parameters<typeof virtualKeyConcurrency.acquire>[1]> = {}) {
  return virtualKeyConcurrency.acquire(KEY, {
    limit,
    queueEnabled: false,
    ...extra,
  });
}

beforeEach(() => {
  virtualKeyConcurrency.reset();
});

afterEach(() => {
  vi.useRealTimers();
  virtualKeyConcurrency.reset();
});

describe('virtualKeyConcurrency', () => {
  test('null or non-positive limits admit and count requests without queuing', async () => {
    const requests = [];
    for (const limit of [null, 0, -1]) {
      const result = await acquire(limit, { queueEnabled: true });
      expect(result.ok).toBe(true);
      requests.push(result);
    }
    expect(virtualKeyConcurrency.stats()[KEY]).toEqual({ active: 3, queued: 0 });
    for (const request of requests) {
      if (request.ok) request.release();
    }
    expect(virtualKeyConcurrency.stats()).toEqual({});
  });

  test('uncapped requests do not change handoff of a capped slot for the same key', async () => {
    const holder = await acquire(1);
    if (!holder.ok) throw new Error('Expected the first capped request to be admitted');
    const waiting = acquire(1, { queueEnabled: true, queueTimeoutMs: 100 });
    const releaseUnlimited = virtualKeyConcurrency.trackUnlimited(KEY);
    const releaseOtherUnlimited = virtualKeyConcurrency.trackUnlimited(KEY);
    releaseOtherUnlimited();
    releaseOtherUnlimited();
    expect(virtualKeyConcurrency.stats()[KEY]).toEqual({ active: 2, queued: 1 });

    holder.release();
    const admitted = await waiting;
    expect(admitted.ok).toBe(true);
    expect(virtualKeyConcurrency.stats()[KEY]).toEqual({ active: 2, queued: 0 });
    if (admitted.ok) admitted.release();
    expect(virtualKeyConcurrency.stats()[KEY]).toEqual({ active: 1, queued: 0 });
    releaseUnlimited();
    expect(virtualKeyConcurrency.stats()).toEqual({});
  });

  test('rejects at the limit when the queue is disabled', async () => {
    const first = await acquire(1);
    expect(first.ok).toBe(true);

    const rejected = await acquire(1);
    expect(rejected).toEqual({ ok: false, reason: 'limit' });

    if (first.ok) first.release();
    const third = await acquire(1);
    expect(third.ok).toBe(true);
  });

  test('hands slots to queued waiters in FIFO order', async () => {
    const order: string[] = [];
    const first = await acquire(1, { queueEnabled: true });
    expect(first.ok).toBe(true);

    const waiterA = virtualKeyConcurrency.acquire(KEY, { limit: 1, queueEnabled: true }).then((r) => {
      order.push('a');
      return r;
    });
    const waiterB = virtualKeyConcurrency.acquire(KEY, { limit: 1, queueEnabled: true }).then((r) => {
      order.push('b');
      return r;
    });
    // The queue is full: a further acquire at maxQueueSize 2... waiters are 2 already? no — 2 is the cap here.
    await vi.waitFor(() => expect(virtualKeyConcurrency.stats()[KEY]?.queued).toBe(2));

    if (first.ok) first.release();
    const a = await waiterA;
    expect(a.ok).toBe(true);
    expect(order).toEqual(['a']);
    if (a.ok) {
      expect(a.waitedMs).toBeGreaterThanOrEqual(0);
      a.release();
    }

    const b = await waiterB;
    expect(b.ok).toBe(true);
    expect(order).toEqual(['a', 'b']);
    if (b.ok) b.release();

    expect(virtualKeyConcurrency.stats()).toEqual({});
  });

  test('rejects with queue_full when the queue reaches maxQueueSize', async () => {
    const first = await acquire(1, { queueEnabled: true, maxQueueSize: 1 });
    expect(first.ok).toBe(true);

    const queued = virtualKeyConcurrency.acquire(KEY, { limit: 1, queueEnabled: true, maxQueueSize: 1 });
    await vi.waitFor(() => expect(virtualKeyConcurrency.stats()[KEY]?.queued).toBe(1));

    const overflow = await virtualKeyConcurrency.acquire(KEY, { limit: 1, queueEnabled: true, maxQueueSize: 1 });
    expect(overflow).toEqual({ ok: false, reason: 'queue_full' });

    if (first.ok) first.release();
    const r = await queued;
    if (r.ok) r.release();
  });

  test('times out a waiter and does not leak the slot', async () => {
    vi.useFakeTimers();
    const first = await acquire(1, { queueEnabled: true, queueTimeoutMs: 1000 });
    expect(first.ok).toBe(true);

    const queued = virtualKeyConcurrency.acquire(KEY, { limit: 1, queueEnabled: true, queueTimeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1100);
    await expect(queued).resolves.toEqual({ ok: false, reason: 'timeout' });

    // The slot must still belong to the first holder: releasing it leaves nothing behind.
    if (first.ok) first.release();
    expect(virtualKeyConcurrency.stats()).toEqual({});

    const fresh = await acquire(1);
    expect(fresh.ok).toBe(true);
  });

  test('aborting a queued waiter removes it so a later release does not hand to it', async () => {
    const first = await acquire(1, { queueEnabled: true });
    expect(first.ok).toBe(true);

    const controller = new AbortController();
    const queued = virtualKeyConcurrency.acquire(KEY, {
      limit: 1,
      queueEnabled: true,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(virtualKeyConcurrency.stats()[KEY]?.queued).toBe(1));

    controller.abort();
    await expect(queued).resolves.toEqual({ ok: false, reason: 'aborted' });
    expect(virtualKeyConcurrency.stats()[KEY]?.queued ?? 0).toBe(0);

    // Releasing the holder must free the slot instead of handing it to the dead waiter.
    if (first.ok) first.release();
    expect(virtualKeyConcurrency.stats()).toEqual({});

    const fresh = await acquire(1);
    expect(fresh.ok).toBe(true);
  });

  test('a pre-aborted signal never enqueues', async () => {
    const first = await acquire(1, { queueEnabled: true });
    expect(first.ok).toBe(true);

    const controller = new AbortController();
    controller.abort();
    const result = await virtualKeyConcurrency.acquire(KEY, {
      limit: 1,
      queueEnabled: true,
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(virtualKeyConcurrency.stats()[KEY]?.queued ?? 0).toBe(0);

    if (first.ok) first.release();
  });

  test('a double release only frees one slot', async () => {
    const first = await acquire(2);
    const second = await acquire(2);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    if (first.ok) {
      first.release();
      first.release();
    }
    expect(virtualKeyConcurrency.stats()[KEY]?.active).toBe(1);

    if (second.ok) second.release();
    expect(virtualKeyConcurrency.stats()).toEqual({});
  });

  test('lowering the limit below active count stops handoff but never kills in-flight slots', async () => {
    const first = await acquire(2, { queueEnabled: true });
    const second = await acquire(2, { queueEnabled: true });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    // New acquires observe the lowered limit of 1.
    const blocked = await virtualKeyConcurrency.acquire(KEY, { limit: 1, queueEnabled: false });
    expect(blocked).toEqual({ ok: false, reason: 'limit' });

    const queued = virtualKeyConcurrency.acquire(KEY, { limit: 1, queueEnabled: true });
    await vi.waitFor(() => expect(virtualKeyConcurrency.stats()[KEY]?.queued).toBe(1));

    // active(2) > limit(1): the release decrements instead of handing off.
    if (first.ok) first.release();
    expect(virtualKeyConcurrency.stats()[KEY]?.active).toBe(1);
    expect(virtualKeyConcurrency.stats()[KEY]?.queued).toBe(1);

    // active(1) <= limit(1): now the slot is handed to the waiter.
    if (second.ok) second.release();
    const r = await queued;
    expect(r.ok).toBe(true);
    expect(virtualKeyConcurrency.stats()[KEY]?.active).toBe(1);
    if (r.ok) r.release();
    expect(virtualKeyConcurrency.stats()).toEqual({});
  });

  test('state is cleaned up once everything is released', async () => {
    const first = await acquire(1);
    expect(first.ok).toBe(true);
    expect(Object.keys(virtualKeyConcurrency.stats())).toEqual([KEY]);
    if (first.ok) first.release();
    expect(virtualKeyConcurrency.stats()).toEqual({});
  });
});
