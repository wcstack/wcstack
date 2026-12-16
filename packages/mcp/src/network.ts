/**
 * The page's network. A page in the host has no server behind it, so what it asks for — a
 * `<wcs-fetch>`, a `fetch()` in the state's code — is held here until someone answers: the agent
 * is the server. It sees what the page asked, answers when and what it wants (a slow answer, an empty
 * one, a 500, none at all), and looks at the page in between.
 *
 * A `GET` for a file under the host's root is answered with the file, as a static server would:
 * `<wcs-state src="./state.json">` is such a request, and the page is not open before it is answered.
 * Nothing goes to a real network: a `WebSocket` finds no server, and closes as it does without a connection.
 */
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { clearInterval, setInterval } from "node:timers";
import { isFile } from "./site.js";

/** A request the page made, waiting for its answer — or given up by the page. */
export interface PageRequest {
  readonly id: number;
  readonly method: string;
  /** Under the page's own origin its path and query (`"/api/search?q=a"`), else the whole URL. */
  readonly url: string;
  /** The headers the page set, by lower-case name. */
  readonly headers?: Readonly<Record<string, string>>;
  /** What the page sent, as text (a `FormData` as its entries), cut at `MAX_BODY_CHARS` characters. */
  readonly body?: string;
  /** The page gave it up (its `AbortSignal`): a newer request took its place, its element went, … */
  readonly aborted?: true;
}

/** The answer to a request. */
export interface RequestAnswer {
  /** The HTTP status, 200 to 599 (default 200). */
  readonly status?: number;
  /**
   * What is sent: any JSON value, as `application/json` — or, with a `content-type` of another kind
   * in `headers`, a string as it is. Left out: an empty body.
   */
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  /** No answer comes: the request fails as it does without a connection (`fetch()` rejects). */
  readonly fail?: boolean;
}

export interface Network {
  /** The requests waiting for an answer, oldest first, then those the page gave up since the last call. */
  take(): PageRequest[];
  /** Answers a request that waits. Throws for one that does not, or for an answer HTTP cannot carry. */
  respond(id: number, answer: RequestAnswer): void;
  /** Counts on from the requests of the pages before: an id an agent has from one of them names no request of this one. */
  countFrom(id: number): void;
  /**
   * Does `work` and waits for it, but not for ever: `"held"` once it can only be waiting for an answer
   * — a request waits, and nothing new was asked for a while — and `"late"` past `limit` ms, whatever
   * it waits for. `work` then goes on by itself.
   *
   * A request made since it began is taken for what it waits for as soon as `ready()` says that the
   * rest is done; one that waited before, or a rest that is not done, only after a longer while — and
   * so is one of a page that never stops asking (it polls).
   */
  wait<T>(work: () => Promise<T>, until: { readonly limit: number; readonly ready?: () => boolean }): Promise<{ readonly value: T } | "held" | "late">;
  /** Ends every `wait()`, as past its limit: the host closes. */
  release(): void;
  /** Puts the process's own `fetch` and `Request` back. */
  restore(): void;
}

/** The longest request body (or URL) shown; the rest is counted. */
export const MAX_BODY_CHARS = 2000;

/** How long after its last request a page that still works on something is taken to wait for an answer, in ms. */
const QUIET_MS = 100;

/** The same when that is less sure: the request was there before, or something else is still to come. */
const LONG_QUIET_MS = 1000;

/** Statuses whose response has no body. */
const NO_BODY = new Set([204, 205, 304]);

const TYPES: Readonly<Record<string, string>> = {
  ".json": "application/json",
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".md": "text/plain",
  ".csv": "text/csv",
};

/** A request's body as text. */
function bodyText(body: unknown): string {
  if (typeof body === "string") return body;
  if (body instanceof FormData) {
    return JSON.stringify([...body].map(([name, value]) => [name, typeof value === "string" ? value : `[file ${value.name}, ${value.size} bytes]`]));
  }
  if (body instanceof Blob) return `[${body.type || "blob"}, ${body.size} bytes]`;
  // the window's own URLSearchParams, not Node's
  if ((body as object).constructor.name === "URLSearchParams") return String(body);
  return `[${(body as object).constructor.name}]`;
}

const cut = (text: string): string => (text.length <= MAX_BODY_CHARS ? text : `${text.slice(0, MAX_BODY_CHARS)}… (+${text.length - MAX_BODY_CHARS} characters)`);

/** A `WebSocket` that gets no connection. */
function unconnected(onNote: (text: string) => void): unknown {
  return class WebSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readonly url: string;
    readonly protocol = "";
    readonly extensions = "";
    readonly bufferedAmount = 0;
    readyState = 0;
    binaryType = "blob";
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: Event) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onclose: ((event: Event) => void) | null = null;

    constructor(to: string | URL) {
      super();
      const url = new URL(String(to), document.baseURI);
      url.protocol = url.protocol.replace(/^http/, "ws");
      if (!/^wss?:$/.test(url.protocol)) throw new DOMException(`Failed to construct 'WebSocket': The URL's scheme must be either 'http', 'https', 'ws', or 'wss'. '${url.protocol.slice(0, -1)}' is not allowed.`, "SyntaxError");
      this.url = url.href;
      onNote(`new WebSocket(${JSON.stringify(this.url)}) → no connection: there is no network here`);
      setTimeout(() => {
        this.readyState = 3;
        // (the window's `EventTarget` calls `onerror` and `onclose` too)
        this.dispatchEvent(new Event("error"));
        this.dispatchEvent(Object.assign(new Event("close"), { code: 1006, reason: "", wasClean: false }));
      }, 0);
    }

    send(): void {
      if (this.readyState === 0) throw new DOMException("Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.", "InvalidStateError");
    }

    close(): void {
      if (this.readyState === 0) this.readyState = 2;
    }
  };
}

interface Held {
  readonly shown: PageRequest;
  readonly resolve: (response: Response) => void;
  readonly reject: (reason: unknown) => void;
}

export interface NetworkOptions {
  /** The page's origin. */
  readonly origin: string;
  /** The path under the host's root that a URL of the page's origin names, whether or not a file is there. */
  readonly fileOf: (url: URL) => string | null;
  /** Hears of a connection that the page asked for and does not get. */
  readonly onNote: (text: string) => void;
}

/** Holds what the page asks `fetch()` for, the window's and the global one. One at a time in a thread. */
export function holdRequests({ origin, fileOf, onNote }: NetworkOptions): Network {
  const NativeRequest = globalThis.Request;
  const held = new Map<number, Held>();
  let givenUp: PageRequest[] = [];
  let lastId = 0;
  let lastAt = 0;
  let released = false;

  const hold = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const request = input instanceof NativeRequest ? input : null;
    // (a URL that cannot be one rejects with the TypeError a browser's fetch() gives)
    const url = new URL(request?.url ?? String(input), document.baseURI);
    const method = (init.method ?? request?.method ?? "GET").toUpperCase();
    const signal = init.signal ?? request?.signal;
    signal?.throwIfAborted();
    // (the page's own: `URL.createObjectURL(blob)`, a `data:` URL)
    if (url.protocol === "blob:" || url.protocol === "data:") return originals[0](url, init);

    // (looked up, and the id taken, in the same turn: requests made together keep their order)
    const file = method === "GET" && url.origin === origin ? fileOf(url) : null;
    if (file !== null && isFile(file)) {
      // (read in this turn too: the answer to the click that asked for it shows what came of it)
      return new Response(readFileSync(file), { headers: { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" } });
    }

    const id = ++lastId;
    const headers = Object.fromEntries(new Headers(init.headers ?? request?.headers));
    const body = init.body ?? (request?.body ? await request.clone().text() : null);
    signal?.throwIfAborted();
    const shown: PageRequest = {
      id,
      method,
      url: cut(url.origin === origin ? `${url.pathname}${url.search}` : url.href),
      ...(Object.keys(headers).length === 0 ? {} : { headers }),
      ...(body === null ? {} : { body: cut(bodyText(body)) }),
    };
    return new Promise<Response>((resolve, reject) => {
      held.set(id, { shown, resolve, reject });
      lastAt = Date.now();
      signal?.addEventListener("abort", () => {
        // (answered before: nothing to say)
        if (held.delete(id)) givenUp.push({ ...shown, aborted: true });
        reject(signal.reason);
      }, { once: true });
    });
  };

  const inWindow = window as unknown as { fetch: unknown; WebSocket: unknown };
  const originals = [globalThis.fetch, inWindow.fetch] as const;
  const { WebSocket } = inWindow;
  inWindow.WebSocket = unconnected(onNote);
  globalThis.fetch = hold as typeof fetch;
  inWindow.fetch = hold;
  // `new Request("/api/items")`: Node's takes whole URLs only
  globalThis.Request = class Request extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input instanceof NativeRequest ? input : new URL(String(input), document.baseURI).href, init);
    }
  };

  return {
    take() {
      const out = [...[...held.values()].map(({ shown }) => shown), ...givenUp];
      givenUp = [];
      return out;
    },

    respond(id, { status = 200, body, headers = {}, fail = false }) {
      const request = held.get(id);
      if (request === undefined) {
        const waiting = [...held.values()].map(({ shown }) => `${shown.id} (${shown.method} ${shown.url})`);
        throw new Error(`No request ${JSON.stringify(id)} waits for an answer. Waiting: ${waiting.join(", ") || "(none)"}.`);
      }
      if (fail) {
        if (body !== undefined) throw new Error(`"fail" means that no answer comes: leave "body" out.`);
        held.delete(id);
        request.reject(new TypeError("Failed to fetch"));
        return;
      }
      if (!Number.isInteger(status) || status < 200 || status > 599) throw new Error(`"status" must be an HTTP status from 200 to 599; got ${JSON.stringify(status)}.`);
      if (body !== undefined && NO_BODY.has(status)) throw new Error(`A ${status} response has no body: leave "body" out.`);
      const sent = new Headers(headers);
      const type = sent.get("content-type");
      let content: string | null = null;
      if (body !== undefined) {
        const asIs = typeof body === "string" && type !== null && !/\bjson\b/i.test(type);
        content = asIs ? body : JSON.stringify(body);
        if (type === null) sent.set("content-type", "application/json");
      }
      const response = new Response(content, { status, headers: sent });
      held.delete(id);
      request.resolve(response);
    },

    countFrom(id) {
      lastId = id;
    },

    wait<T>(work: () => Promise<T>, { limit, ready = () => true }: { limit: number; ready?: () => boolean }) {
      const since = lastId;
      const start = Date.now();
      return new Promise<{ readonly value: T } | "held" | "late">((done, fail) => {
        // Node's own timer, not the window's: `mount()` would wait for that one
        const look = setInterval(() => {
          const now = Date.now();
          const asked = [...held.keys()].some((id) => id > since) && ready();
          const waits = held.size > 0 && (now - Math.max(lastAt, start) >= (asked ? QUIET_MS : LONG_QUIET_MS) || (asked && now - start >= LONG_QUIET_MS));
          if (!waits && !released && now - start < limit) return;
          clearInterval(look);
          done(waits ? "held" : "late");
        }, QUIET_MS / 4);
        work().then(
          (value) => { clearInterval(look); done({ value }); },
          (error: unknown) => { clearInterval(look); fail(error); },
        );
      });
    },

    release() {
      released = true;
    },

    restore() {
      [globalThis.fetch, inWindow.fetch] = originals as [typeof fetch, unknown];
      globalThis.Request = NativeRequest;
      inWindow.WebSocket = WebSocket;
    },
  };
}
