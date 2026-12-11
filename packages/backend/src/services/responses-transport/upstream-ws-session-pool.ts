import WebSocket from 'ws';

export interface ResponsesWsReuseScope {
  virtualKeyId: string;
  providerId: string;
  sessionId: string;
  downstream?: AbortSignal;
}

interface IdleSession {
  socket: WebSocket;
  responseId: string;
  expiresAt: number;
  downstream?: AbortSignal;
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

  private checkout(key: string, session: IdleSession) {
    if (session.socket.readyState !== WebSocket.OPEN || session.expiresAt <= Date.now()) {
      this.evict(key);
      return;
    }
    this.idle.delete(key);
    session.detach();
    return session.socket;
  }

  keep(key: string, responseId: string, socket: WebSocket, downstream?: AbortSignal): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (downstream?.aborted) {
      socket.terminate();
      return;
    }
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
      socket, responseId, downstream, expiresAt: Date.now() + this.idleMs,
      detach: () => {
        clearTimeout(timeout);
        socket.off('close', evict);
        socket.off('error', evict);
        socket.off('message', evict);
      },
    });
  }

  releaseDownstream(downstream: AbortSignal): void {
    for (const [key, entry] of this.idle) {
      if (entry.downstream === downstream) this.evict(key);
    }
  }

  private evict(key: string): void {
    const session = this.idle.get(key);
    if (!session) return;
    this.idle.delete(key);
    session.detach();
    if (session.socket.readyState === WebSocket.OPEN) session.socket.terminate();
  }
}
