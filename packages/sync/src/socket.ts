/** What `Socket` needs of the connection under it. */
export interface SocketHost {
  send(text: string): void;
  close(code: number): void;
  /** Bytes waiting to be sent: a page that does not read is let go. */
  waiting?(): number | undefined;
}
/** A WebSocket as the standard has it: `ws` (Node.js), Deno's. */
export interface WebSocketLike {
  send(text: string): void;
  close(code?: number): void;
  readonly bufferedAmount?: number;
  addEventListener(type: "message", listener: (e: any) => void): void;
  addEventListener(type: "close" | "error", listener: () => void): void;
}

/**
 * How a connection ends. Codes of an application's own, because a standard WebSocket cannot be closed with others. A page
 * tries again after all of them but the first two.
 */
export const SIGNED_OUT = 4401;
export const REFUSED = 4403;
export const TOO_MUCH = 4400;
export const FAILED = 4500;
export const AGAIN = 4503;

/** What a page may say before its room is there. */
const EARLY = 64;
type Listener = (data?: unknown) => void;

/**
 * One connection, whatever carries it. A server whose sockets have no listeners of their own (Bun) calls `received` and `closed`.
 * What comes before anybody listens is kept until somebody does.
 */
export class Socket {
  private readonly listeners: Record<string, Listener[]> = { message: [], close: [], error: [] };
  private early: unknown[] = [];
  /** It is over: nothing is sent or heard any more. */
  over = false;
  constructor(private readonly host: SocketHost) {}
  get bufferedAmount(): number | undefined {
    return this.host.waiting?.();
  }
  send(text: string): void {
    if (!this.over) this.host.send(text);
  }
  close(code: number): void {
    if (this.over) return;
    this.closed();
    // (the transport has codes of the protocol's own for a page that does not read)
    this.host.close(code >= 3000 ? code : AGAIN);
  }
  on(type: "message" | "close" | "error", listener: Listener): void {
    this.listeners[type].push(listener);
    if (type === "message") for (const d of this.early.splice(0)) listener(d);
  }
  off(type: "message" | "close" | "error", listener: Listener): void {
    this.listeners[type] = this.listeners[type].filter((f) => f !== listener);
  }
  received(data: unknown): void {
    if (this.over) return;
    if (this.listeners.message.length) for (const f of this.listeners.message) f(data);
    else if (this.early.push(data) > EARLY) this.close(TOO_MUCH);
  }
  closed(): void {
    if (this.over) return;
    this.over = true;
    this.early = [];
    for (const f of this.listeners.close) f();
  }
}
export function fromWebSocket(ws: WebSocketLike): Socket {
  const s = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.bufferedAmount });
  ws.addEventListener("message", (e) => s.received(e.data));
  ws.addEventListener("close", () => s.closed());
  ws.addEventListener("error", () => s.closed());
  return s;
}
