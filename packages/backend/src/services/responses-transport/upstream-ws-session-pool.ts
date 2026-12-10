import WebSocket from 'ws';
import { matchReplay, type FullReplay, type ReplayBaseline, type ReplayMissReason } from './full-replay.js';

export type ReplayTakeResult =
  | { socket: WebSocket; responseId: string; offset: number }
  | { reason: 'no_session' | 'no_baseline' | 'expired' | ReplayMissReason };

export interface ResponsesWsReuseScope {
  virtualKeyId: string;
  providerId: string;
  sessionId: string;
}

interface IdleSession {
  socket: WebSocket;
  responseId: string;
  expiresAt: number;
  baseline?: ReplayBaseline;
  detach: () => void;
}

export class UpstreamWsSessionPool {
  private readonly idle = new Map<string, IdleSession>();

  constructor(private readonly idleMs = 60_000, private readonly maxIdle = 128) {}

  take(key: string, previousResponseId: unknown): WebSocket | undefined {
    if (typeof previousResponseId !== 'string') return;
    const session = this.idle.get(key);
    if (!session || session.responseId !== previousResponseId) return;
    return this.checkout(key, session);
  }

  takeForReplay(key: string, request: FullReplay): ReplayTakeResult {
    const session = this.idle.get(key);
    if (!session) return { reason: 'no_session' };
    if (!session.baseline) return { reason: 'no_baseline' };
    const miss = matchReplay(request, session.baseline);
    if (miss) return { reason: miss };
    const socket = this.checkout(key, session);
    if (!socket) return { reason: 'expired' };
    return { socket, responseId: session.responseId, offset: session.baseline.length };
  }

  private checkout(key: string, session: IdleSession) {
    if (session.socket.readyState !== WebSocket.OPEN || session.expiresAt <= Date.now()) {
      this.evict(key);
      return;
    }
    this.idle.delete(key);
    session.detach();
    return session.socket;
  }

  keep(key: string, responseId: string, socket: WebSocket, baseline?: ReplayBaseline): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    this.evict(key);
    if (this.idle.size >= this.maxIdle) {
      const oldest = this.idle.keys().next().value;
      if (oldest !== undefined) this.evict(oldest);
    }

    // Any application frame between turns makes this connection unsafe to reuse.
    const evict = () => this.evict(key);
    const timeout = setTimeout(evict, this.idleMs);
    timeout.unref();
    socket.once('close', evict);
    socket.once('error', evict);
    socket.once('message', evict);
    this.idle.set(key, {
      socket, responseId, baseline, expiresAt: Date.now() + this.idleMs,
      detach: () => {
        clearTimeout(timeout);
        socket.off('close', evict);
        socket.off('error', evict);
        socket.off('message', evict);
      },
    });
  }

  private evict(key: string): void {
    const session = this.idle.get(key);
    if (!session) return;
    this.idle.delete(key);
    session.detach();
    if (session.socket.readyState === WebSocket.OPEN) session.socket.terminate();
  }
}
