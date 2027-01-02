/**
 * The page's network. A page in the host has no server behind it, so what it asks for — a
 * `<wcs-fetch>`, a `fetch()` in the state's code — is held here until someone answers: the agent
 * is the server. It sees what the page asked, answers when and what it wants (a slow answer, an empty
 * one, a 500, none at all), and looks at the page in between.
 *
 * A `GET` for a file under the host's root is answered with the file, as a static server would:
 * `<wcs-state src="./state.json">` is such a request, and the page is not open before it is answered.
 * Nothing goes to a real network. An `EventSource` and a `WebSocket` wait for the agent too, who opens
 * them, sends over them and hears what the page sends (src/streams.ts).
 */
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { clearInterval, setInterval } from "node:timers";
import { realNow, type PageClock } from "./clock.js";
import type { RemoteSocket, Served } from "./remote.js";
import { isFile } from "./site.js";
import { streamClasses, type ServerMessage, type Stream, type StreamKind } from "./streams.js";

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
  /** It is a connection that stays open once it is answered: `send()` sends over it. */
  readonly opens?: StreamKind;
  /** It is the connection of the page's `$remote`, which shares these paths: answer it with `shared`. */
  readonly remote?: readonly string[];
}

/** What the page did with an open connection: sent something over it, or closed it. */
export interface Received {
  /** The connection's number: its request's. */
  readonly id: number;
  /** What it sent, as text. */
  readonly data?: string;
  /** It closed the connection; of a `WebSocket`, with this code. */
  readonly closed?: true | number;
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
  /** Answers a request that waits. Throws for one that does not, or for an answer HTTP cannot carry. A connection opens, unless `status` or `fail` refuses it; `serve` then has it, and not the agent. */
  respond(id: number, answer: RequestAnswer, serve?: (socket: RemoteSocket, heard: (what: unknown) => void) => Served): void;
  /** The address of a connection that waits or is open. */
  addressOf(id: number): string | undefined;
  /** Sends over an open connection, or ends it. Throws for one that is not open, or for what its kind cannot carry. */
  send(id: number, message: ServerMessage): void;
  /** What the page sent over its connections, and which it closed, since the last call. */
  received(): Received[];
  /** Whether the page made a request since the last `take()`: one that nobody has heard of. */
  isAsking(): boolean;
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

/** What a page sends over a connection, as text. */
const sentText = (data: unknown): string =>
  (data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? `[${data.byteLength} bytes]` : data instanceof Blob ? `[${data.size} bytes]` : String(data));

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
  readonly clock: PageClock;
  /** Hears of what a listener of a connection threw. */
  readonly onThrown: (error: unknown) => void;
}

/** Holds what the page asks `fetch()` for, the window's and the global one. One at a time in a thread. */
export function holdRequests({ origin, fileOf, clock, onThrown }: NetworkOptions): Network {
  const NativeRequest = globalThis.Request;
  const held = new Map<number, Held>();
  /** The connections that wait for an answer, with what is told of each, and those that are open. */
  const asked = new Map<number, { readonly shown: PageRequest; readonly stream: Stream }>();
  const open = new Map<number, Stream>();
  /** Those of the open ones that something here answers, and not the agent. */
  const served = new Map<number, Served>();
  let received: Received[] = [];
  let givenUp: PageRequest[] = [];
  let lastId = 0;
  /** The last of those that `take()` gave. */
  let lastTaken = 0;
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
      lastAt = realNow();
      signal?.addEventListener("abort", () => {
        // (answered before: nothing to say)
        if (held.delete(id)) givenUp.push({ ...shown, aborted: true });
        reject(signal.reason);
      }, { once: true });
    });
  };

  /** A connection is over. Whether it was open. */
  const over = (id: number): boolean => {
    served.get(id)?.end();
    served.delete(id);
    return open.delete(id);
  };

  const inWindow = window as unknown as { fetch: unknown; WebSocket: unknown; EventSource?: unknown };
  const originals = [globalThis.fetch, inWindow.fetch] as const;
  const { WebSocket } = inWindow;
  Object.assign(inWindow, streamClasses({
    clock,
    ask(stream, headers) {
      const id = ++lastId;
      const shown: PageRequest = { id, method: "GET", url: cut(stream.kind === "EventSource" && new URL(stream.url).origin === origin ? stream.url.slice(origin.length) : stream.url), opens: stream.kind, ...(Object.keys(headers).length === 0 ? {} : { headers }) };
      asked.set(id, { shown, stream });
      return id;
    },
    onSent(id, data) {
      const server = served.get(id);
      if (server !== undefined) {
        // (not within the page's own `send()`)
        queueMicrotask(() => { server.message(data); });
        return;
      }
      received.push({ id, data: cut(sentText(data)) });
    },
    onClosed(id, code) {
      const waiting = asked.get(id);
      if (waiting !== undefined) givenUp.push({ ...waiting.shown, aborted: true });
      else if (open.has(id)) received.push({ id, closed: code ?? true });
      asked.delete(id);
      over(id);
    },
    onThrown,
  }));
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
      const out = [...[...held.values(), ...asked.values()].map(({ shown }) => shown).sort((a, b) => a.id - b.id), ...givenUp];
      givenUp = [];
      lastTaken = lastId;
      return out;
    },

    isAsking: () => lastId > lastTaken,

    addressOf: (id) => (asked.get(id)?.stream ?? open.get(id))?.url,

    respond(id, { status = 200, body, headers = {}, fail = false }, serve) {
      const connection = asked.get(id);
      if (connection !== undefined) {
        const { shown: { opens }, stream } = connection;
        // (the body of a refusal is the server's to send, and not the page's to read)
        if (body !== undefined && (fail || status === 200 || status === 101)) throw new Error(`Request ${id} opens a connection (${opens}), and has no body: leave "body" out, and send over it with network_send.`);
        if (!fail && (!Number.isInteger(status) || status < 100 || status > 599)) throw new Error(`"status" must be an HTTP status; got ${JSON.stringify(status)}.`);
        const sent = new Headers(headers);
        asked.delete(id);
        if (fail) {
          stream.lose();
          return;
        }
        // (in the list before the page hears of it: its "open" listener may send)
        open.set(id, stream);
        if (serve !== undefined) {
          served.set(id, serve({
            send: (data) => { if (open.has(id)) stream.send({ data }); },
            close: (code, reason) => { if (over(id)) stream.end(code, reason); },
          }, (what) => { received.push({ id, data: cut(JSON.stringify(what)) }); }));
        }
        if (!stream.answer(status, sent)) over(id);
        return;
      }
      const request = held.get(id);
      if (request === undefined) {
        const waiting = [...held.values(), ...asked.values()].map(({ shown }) => `${shown.id} (${shown.opens ?? shown.method} ${shown.url})`);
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

    send(id, { data, event, lastEventId, retry, close, reason, fail = false }) {
      const stream = open.get(id);
      if (stream === undefined) {
        const list = [...open].map(([one, { kind, url }]) => `${one} (${kind} ${url})`);
        throw new Error(`No connection ${JSON.stringify(id)} is open.${asked.has(id) ? " It waits: network_respond opens it." : ""} Open: ${list.join(", ") || "(none)"}.`);
      }
      if (data !== undefined && served.has(id)) throw new Error(`Connection ${id} is the page's $remote, which is served here: say what somebody else wrote with "shared", not "data".`);
      const isSocket = stream.kind === "WebSocket";
      if (isSocket && (event ?? lastEventId ?? retry) !== undefined) throw new Error(`Connection ${id} is a WebSocket: its messages have "data" only, no "event", "lastEventId" or "retry".`);
      if (!isSocket && (typeof close === "number" || reason !== undefined)) throw new Error(`Connection ${id} is an EventSource, which ends without a code: "close": true.`);
      if (typeof close === "number" && (!Number.isInteger(close) || close < 1000 || close > 4999 || [1004, 1005, 1006, 1015].includes(close))) throw new Error(`"close" must be true, or a close code a server may send (1000, 1001, 1011, 3000 to 4999, …); got ${close}.`);
      if (event !== undefined && /[\r\n]/.test(event)) throw new Error(`"event" is one line.`);
      if (data === undefined && retry === undefined && close === undefined && !fail) throw new Error(`Nothing to send: give "data", or "close" or "fail" to end the connection.`);
      if (fail && close !== undefined) throw new Error(`"fail" is a connection lost, "close" one that the server ends: give one of them.`);
      if (retry !== undefined) stream.wait(retry);
      if (data !== undefined) stream.send({ data: typeof data === "string" ? data : JSON.stringify(data), event, lastEventId });
      // (the page may have closed it on that message)
      if ((close === undefined && !fail) || !over(id)) return;
      if (fail) stream.lose();
      else stream.end(typeof close === "number" ? close : 1000, reason ?? "");
    },

    received() {
      const out = received;
      received = [];
      return out;
    },

    countFrom(id) {
      lastId = id;
      lastTaken = id;
    },

    wait<T>(work: () => Promise<T>, { limit, ready = () => true }: { limit: number; ready?: () => boolean }) {
      const since = lastId;
      const start = realNow();
      return new Promise<{ readonly value: T } | "held" | "late">((done, fail) => {
        // Node's own timer, not the window's: `mount()` would wait for that one
        const look = setInterval(() => {
          const now = realNow();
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
      for (const stream of [...[...asked.values()].map(({ stream }) => stream), ...open.values()]) stream.drop();
      inWindow.WebSocket = WebSocket;
      delete inWindow.EventSource;
    },
  };
}
