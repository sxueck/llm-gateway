const DEFAULT_QUEUE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_QUEUE_SIZE = 100;

export type ConcurrencyRejectReason = 'limit' | 'queue_full' | 'timeout' | 'aborted';

export type AcquireResult =
  | { ok: true; release: () => void; waitedMs: number }
  | { ok: false; reason: ConcurrencyRejectReason };

export interface AcquireOptions {
  /** A missing or nonpositive limit still tracks activity until release. */
  limit: number | null | undefined;
  queueEnabled: boolean;
  queueTimeoutMs?: number | null;
  maxQueueSize?: number | null;
  signal?: AbortSignal;
}

interface QueueWaiter {
  enqueuedAt: number;
  timer: NodeJS.Timeout;
  signal?: AbortSignal;
  onAbort?: () => void;
  settle: (result: AcquireResult) => void;
}

interface KeyState {
  active: number;
  /** Uncapped requests contribute to metrics without affecting slot handoff. */
  unlimitedActive: number;
  /** Latest limit observed on acquire; release consults it for handoff decisions. */
  limit: number;
  queue: QueueWaiter[];
}

/**
 * In-memory per-virtual-key concurrency limiter with an optional FIFO queue.
 *
 * Single-process only (like virtual-key-rate-limiter.ts): slots are per
 * instance, so N replicas each admit the full limit. Multi-instance
 * deployments need a shared store; swap the internals when that day comes.
 *
 * Handoff rule: release() passes the slot directly to the head waiter without
 * dropping `active`, but only while active <= the key's latest limit. Lowering
 * the limit never kills in-flight requests — with active > limit the slot is
 * simply decremented away instead of handed off.
 */
class VirtualKeyConcurrency {
  private states = new Map<string, KeyState>();

  private stateFor(keyId: string): KeyState {
    let state = this.states.get(keyId);
    if (!state) {
      state = { active: 0, unlimitedActive: 0, limit: 0, queue: [] };
      this.states.set(keyId, state);
    }
    return state;
  }

  private cleanup(state: KeyState, keyId: string): void {
    if (state.active === 0 && state.unlimitedActive === 0 && state.queue.length === 0) {
      this.states.delete(keyId);
    }
  }

  trackUnlimited(keyId: string): () => void {
    const state = this.stateFor(keyId);
    state.unlimitedActive += 1;
    return this.makeRelease(keyId, state, true);
  }

  acquire(keyId: string, opts: AcquireOptions): Promise<AcquireResult> {
    const limit = opts.limit && opts.limit > 0 ? Math.floor(opts.limit) : 0;
    if (limit <= 0) {
      return Promise.resolve({ ok: true, release: this.trackUnlimited(keyId), waitedMs: 0 });
    }

    const state = this.stateFor(keyId);
    state.limit = limit;

    if (state.active < state.limit && state.queue.length === 0) {
      state.active += 1;
      return Promise.resolve({
        ok: true,
        release: this.makeRelease(keyId, state),
        waitedMs: 0,
      });
    }

    if (!opts.queueEnabled) {
      return Promise.resolve({ ok: false, reason: 'limit' });
    }

    if (opts.signal?.aborted) {
      return Promise.resolve({ ok: false, reason: 'aborted' });
    }

    const maxQueueSize =
      opts.maxQueueSize && opts.maxQueueSize > 0
        ? Math.floor(opts.maxQueueSize)
        : DEFAULT_MAX_QUEUE_SIZE;
    if (state.queue.length >= maxQueueSize) {
      return Promise.resolve({ ok: false, reason: 'queue_full' });
    }

    const timeoutMs =
      opts.queueTimeoutMs && opts.queueTimeoutMs > 0
        ? opts.queueTimeoutMs
        : DEFAULT_QUEUE_TIMEOUT_MS;

    return new Promise<AcquireResult>((resolve) => {
      const waiter: QueueWaiter = {
        enqueuedAt: Date.now(),
        timer: undefined as unknown as NodeJS.Timeout,
        signal: opts.signal,
        settle: () => {},
      };

      const settle = (result: AcquireResult): void => {
        clearTimeout(waiter.timer);
        if (waiter.signal && waiter.onAbort) {
          waiter.signal.removeEventListener('abort', waiter.onAbort);
        }
        resolve(result);
      };
      waiter.settle = settle;

      waiter.timer = setTimeout(() => {
        this.removeWaiter(state, waiter);
        settle({ ok: false, reason: 'timeout' });
        this.cleanup(state, keyId);
      }, timeoutMs);
      waiter.timer.unref();

      if (opts.signal) {
        waiter.onAbort = () => {
          this.removeWaiter(state, waiter);
          settle({ ok: false, reason: 'aborted' });
          this.cleanup(state, keyId);
        };
        opts.signal.addEventListener('abort', waiter.onAbort, { once: true });
      }

      state.queue.push(waiter);
    });
  }

  private removeWaiter(state: KeyState, waiter: QueueWaiter): void {
    const index = state.queue.indexOf(waiter);
    if (index !== -1) state.queue.splice(index, 1);
  }

  private makeRelease(keyId: string, state: KeyState, unlimited = false): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      const head = state.queue[0];
      if (unlimited) {
        state.unlimitedActive -= 1;
      } else if (head && state.active <= state.limit) {
        // Direct handoff: `active` is unchanged, the slot moves to the waiter.
        state.queue.shift();
        const release = this.makeRelease(keyId, state);
        const waitedMs = Date.now() - head.enqueuedAt;
        head.settle({ ok: true, release, waitedMs });
      } else {
        state.active -= 1;
      }
      this.cleanup(state, keyId);
    };
  }

  stats(): Record<string, { active: number; queued: number }> {
    const result: Record<string, { active: number; queued: number }> = {};
    for (const [keyId, state] of this.states) {
      const active = state.active + state.unlimitedActive;
      if (active > 0 || state.queue.length > 0) {
        result[keyId] = { active, queued: state.queue.length };
      }
    }
    return result;
  }

  private drainQueue(state: KeyState): void {
    for (const waiter of state.queue) {
      clearTimeout(waiter.timer);
      if (waiter.signal && waiter.onAbort) {
        waiter.signal.removeEventListener('abort', waiter.onAbort);
      }
    }
    state.queue.length = 0;
  }

  reset(keyId?: string): void {
    if (keyId === undefined) {
      for (const state of this.states.values()) {
        this.drainQueue(state);
      }
      this.states.clear();
    } else {
      const state = this.states.get(keyId);
      if (state) this.drainQueue(state);
      this.states.delete(keyId);
    }
  }
}

export const virtualKeyConcurrency = new VirtualKeyConcurrency();
