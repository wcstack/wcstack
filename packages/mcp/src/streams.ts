/**
 * Connections that stay open: the page's `EventSource` and `WebSocket`. There is no server behind a page
 * here, so each is told of as a request is (src/network.ts), and waits until the agent opens it, or
 * refuses. Then the agent sends over it, and hears what the page sends.
 *
 * What the page hears, and when, is what Chromium was recorded to do (__tests__/fixtures/streams).
 */
import { setImmediate } from "node:timers";
import type { PageClock } from "./clock.js";

export type StreamKind = "EventSource" | "WebSocket";

/** A message the agent sends over a connection, or its end. */
export interface ServerMessage {
  /** Sent as it is when it is a string, else as JSON. */
  readonly data?: unknown;
  /** `EventSource`: the event's name (default `"message"`). */
  readonly event?: string;
  /** `EventSource`: the message's id, which the page sends back when it connects again. */
  readonly lastEventId?: string;
  /** `EventSource`: how long the page waits before it connects again, in ms (default 3000). */
  readonly retry?: number;
  /** Ends the connection, after `data`: `true`, or for a `WebSocket` its close code (default 1000). */
  readonly close?: true | number;
  /** `WebSocket`: the reason beside the close code. */
  readonly reason?: string;
  /** The connection is lost, as when the network goes. */
  readonly fail?: boolean;
}

/** The server's end of a connection. */
export interface Stream {
  readonly kind: StreamKind;
  readonly url: string;
  /** The server answers: the connection opens (true), or the page hears that it does not. */
  answer(status: number, headers: Headers): boolean;
  send(message: { readonly data: string; readonly event?: string; readonly lastEventId?: string }): void;
  /** `EventSource`: how long the page waits before it connects again. */
  wait(ms: number): void;
  /** The server ends it. */
  end(code: number, reason: string): void;
  /** It is lost, or was never made. */
  lose(): void;
  /** The page is gone: nothing comes of it any more. */
  drop(): void;
}

/** Who holds the connections (src/network.ts). */
export interface StreamHolder {
  /** The page's clock: an `EventSource` waits by it before it connects again. */
  readonly clock: Pick<PageClock, "setTimeout" | "clearTimeout">;
  /** Takes a connection that the page asks for, and gives its number. */
  ask(stream: Stream, headers: Readonly<Record<string, string>>): number;
  /** The page sent something over one. */
  onSent(id: number, data: unknown): void;
  /** The page closed one, or gave it up before it was open. */
  onClosed(id: number, code?: number): void;
  /** Hears of what a listener threw. */
  onThrown(error: unknown): void;
}

type Listener = { readonly type: string; readonly callback: unknown; readonly once: boolean };

/**
 * An `EventTarget` whose `on…` handlers are called among the listeners, in the order they were set, as in a
 * browser. (happy-dom calls them last.) Made when the page's window is there: the class is the window's.
 */
function emitter(onThrown: (error: unknown) => void, types: readonly string[]) {
  class Emitter extends EventTarget {
    #listeners: Listener[] = [];
    #handlers = new Map<string, unknown>();

    constructor() {
      super();
      for (const type of types) {
        // (there from the first time it is set, whatever it is set to after that)
        const call = (event: Event): unknown => {
          const handler = this.#handlers.get(type);
          return typeof handler === "function" ? (handler as (event: Event) => unknown).call(this, event) : undefined;
        };
        Object.defineProperty(this, `on${type}`, {
          configurable: true,
          enumerable: true,
          get: () => this.#handlers.get(type) ?? null,
          set: (next: unknown) => {
            if (!this.#handlers.has(type)) this.#listeners.push({ type, callback: call, once: false });
            this.#handlers.set(type, typeof next === "function" ? next : null);
          },
        });
      }
    }

    override addEventListener(type: string, callback: unknown, options?: boolean | AddEventListenerOptions): void {
      if (callback === null || callback === undefined || this.#listeners.some((one) => one.type === type && one.callback === callback)) return;
      const { once = false, signal } = typeof options === "object" ? options : {};
      if (signal?.aborted === true) return;
      this.#listeners.push({ type, callback, once });
      signal?.addEventListener("abort", () => { this.removeEventListener(type, callback); }, { once: true });
    }

    override removeEventListener(type: string, callback: unknown): void {
      this.#listeners = this.#listeners.filter((one) => one.type !== type || one.callback !== callback);
    }

    override dispatchEvent(event: Event): boolean {
      for (const name of ["target", "currentTarget", "srcElement"]) Object.defineProperty(event, name, { configurable: true, value: this });
      for (const one of this.#listeners.filter(({ type }) => type === event.type)) {
        // (one before it may have taken it off)
        if (!this.#listeners.includes(one)) continue;
        if (one.once) this.removeEventListener(one.type, one.callback);
        try {
          if (typeof one.callback === "function") (one.callback as (event: Event) => void).call(this, event);
          else (one.callback as EventListenerObject).handleEvent(event);
        } catch (error) {
          onThrown(error);
        }
      }
      return !event.defaultPrevented;
    }
  }
  return Emitter;
}

const syntaxError = (what: string, why: string): DOMException => new DOMException(`Failed to construct '${what}': ${why}`, "SyntaxError");

function addressOf(what: StreamKind, given: unknown): URL {
  if (!URL.canParse(String(given), document.baseURI)) throw syntaxError(what, `${what === "EventSource" ? "Cannot open an EventSource to" : "The URL"} '${String(given)}'${what === "EventSource" ? ". The URL is invalid." : " is invalid."}`);
  return new URL(String(given), document.baseURI);
}

/** The codes a page may close a `WebSocket` with. */
const mayClose = (code: number): boolean => code === 1000 || (code >= 3000 && code <= 4999);

/** How long a page waits before it connects again, in ms, unless the server says. (Chromium's; Firefox waits 5 s.) */
const RETRY_MS = 3000;

/** The two classes for a page's window. `drop()` ends what is left of them. */
export function streamClasses({ clock, ask, onSent, onClosed, onThrown }: StreamHolder): { readonly EventSource: unknown; readonly WebSocket: unknown } {
  class PageEventSource extends emitter(onThrown, ["open", "message", "error"]) {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSED = 2;
    readonly url: string;
    readonly withCredentials: boolean;
    #state = 0;
    #id = 0;
    #lastEventId = "";
    #retry = RETRY_MS;
    #timer: number | undefined;

    constructor(url: string | URL, { withCredentials = false }: { withCredentials?: boolean } = {}) {
      super();
      this.url = addressOf("EventSource", url).href;
      this.withCredentials = Boolean(withCredentials);
      this.#connect();
    }

    get readyState(): number {
      return this.#state;
    }

    get [Symbol.toStringTag](): string {
      return "EventSource";
    }

    close(): void {
      if (this.#state === 2) return;
      // (between two connections there is none to close)
      const isOne = this.#timer === undefined;
      this.#end();
      if (isOne) onClosed(this.#id);
    }

    #end(): void {
      this.#state = 2;
      clock.clearTimeout(this.#timer);
      this.#timer = undefined;
    }

    #connect(): void {
      this.#id = ask({
        kind: "EventSource",
        url: this.url,
        answer: (status, headers) => {
          const type = headers.get("content-type");
          if (status === 200 && (type === null || /^text\/event-stream\b/i.test(type))) {
            this.#state = 1;
            this.dispatchEvent(new Event("open"));
            return true;
          }
          // (for good: the page does not connect again)
          this.#end();
          this.dispatchEvent(new Event("error"));
          return false;
        },
        send: ({ data, event = "", lastEventId }) => {
          if (lastEventId !== undefined) this.#lastEventId = lastEventId;
          this.dispatchEvent(new MessageEvent(event === "" ? "message" : event, { data, origin: new URL(this.url).origin, lastEventId: this.#lastEventId }));
        },
        wait: (ms) => { this.#retry = ms; },
        end: () => { this.#again(); },
        lose: () => { this.#again(); },
        drop: () => { this.#end(); },
      }, { accept: "text/event-stream", ...(this.#lastEventId === "" ? {} : { "last-event-id": this.#lastEventId }) });
    }

    #again(): void {
      this.#state = 0;
      this.#timer = clock.setTimeout(() => {
        this.#timer = undefined;
        this.#connect();
      }, this.#retry);
      this.dispatchEvent(new Event("error"));
    }
  }

  class PageWebSocket extends emitter(onThrown, ["open", "message", "error", "close"]) {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readonly url: string;
    readonly extensions = "";
    readonly bufferedAmount = 0;
    #protocol = "";
    #binaryType = "blob";
    #state = 0;
    #id: number;

    constructor(given: string | URL, protocols: string | readonly string[] = []) {
      super();
      const url = addressOf("WebSocket", given);
      url.protocol = url.protocol.replace(/^http/, "ws");
      if (!/^wss?:$/.test(url.protocol)) throw syntaxError("WebSocket", `The URL's scheme must be either 'http', 'https', 'ws', or 'wss'. '${url.protocol.slice(0, -1)}' is not allowed.`);
      if (url.hash !== "") throw syntaxError("WebSocket", `The URL contains a fragment identifier ('${url.hash.slice(1)}'). Fragment identifiers are not allowed in WebSocket URLs.`);
      const names = typeof protocols === "string" ? [protocols] : [...protocols].map(String);
      const bad = names.find((name, i) => !/^[\w!#$%&'*+.^`|~-]+$/.test(name) || names.indexOf(name) !== i);
      if (bad !== undefined) throw syntaxError("WebSocket", `The subprotocol '${bad}' is invalid${names.indexOf(bad) === names.lastIndexOf(bad) ? "" : " or duplicated"}.`);
      this.url = url.href;
      this.#id = ask({
        kind: "WebSocket",
        url: this.url,
        answer: (status, headers) => {
          if (status !== 101 && status !== 200) {
            this.#over(1006, "", false, true);
            return false;
          }
          // (a browser takes no connection whose server chose none of the protocols it named)
          this.#protocol = headers.get("sec-websocket-protocol") ?? names[0] ?? "";
          this.#state = 1;
          this.dispatchEvent(new Event("open"));
          return true;
        },
        send: ({ data }) => { if (this.#state === 1) this.dispatchEvent(new MessageEvent("message", { data, origin: url.origin })); },
        wait: () => undefined,
        end: (code, reason) => { this.#over(code, reason, true); },
        lose: () => { this.#over(1006, "", false, this.#state === 0); },
        drop: () => { this.#state = 3; },
      }, names.length === 0 ? {} : { "sec-websocket-protocol": names.join(", ") });
    }

    get readyState(): number {
      return this.#state;
    }

    get protocol(): string {
      return this.#protocol;
    }

    get binaryType(): string {
      return this.#binaryType;
    }

    set binaryType(next: string) {
      if (next === "blob" || next === "arraybuffer") this.#binaryType = next;
    }

    get [Symbol.toStringTag](): string {
      return "WebSocket";
    }

    send(data: unknown): void {
      if (this.#state === 0) throw new DOMException("Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.", "InvalidStateError");
      if (this.#state === 1) onSent(this.#id, data);
    }

    close(code?: number, reason = ""): void {
      if (code !== undefined && !mayClose(code)) throw new DOMException(`Failed to execute 'close' on 'WebSocket': The close code must be either 1000, or between 3000 and 4999. ${code} is neither.`, "InvalidAccessError");
      if (new TextEncoder().encode(reason).length > 123) throw new DOMException("Failed to execute 'close' on 'WebSocket': The close reason must not be greater than 123 UTF-8 bytes.", "SyntaxError");
      if (this.#state >= 2) return;
      const wasOpen = this.#state === 1;
      this.#state = 2;
      onClosed(this.#id, wasOpen ? code ?? 1005 : undefined);
      // (the server's answer takes its way)
      setImmediate(() => { this.#over(wasOpen ? code ?? 1005 : 1006, wasOpen ? reason : "", wasOpen, !wasOpen); });
    }

    #over(code: number, reason: string, wasClean: boolean, isError = false): void {
      if (this.#state === 3) return;
      this.#state = 3;
      if (isError) this.dispatchEvent(new Event("error"));
      this.dispatchEvent(Object.assign(new Event("close"), { code, reason, wasClean }));
    }
  }

  for (const [name, one] of [["EventSource", PageEventSource], ["WebSocket", PageWebSocket]] as const) Object.defineProperty(one, "name", { value: name });
  return { EventSource: PageEventSource, WebSocket: PageWebSocket };
}
