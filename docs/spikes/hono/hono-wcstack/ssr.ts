// wcstack's server rendering inside a Hono app: renderToString() per URL, with the page's values from the server as
// seed volumes (seed.ts), a per-URL cache, and the requests a render makes to the app's own origin answered by the app
// itself (app.fetch, no socket). It imports nothing but Node's built-ins and seed.ts — renderToString comes from the
// app, and Hono only by the shape of what it hands over — so an app anywhere can import it by its path. Runs on Node,
// Bun, Deno and workerd (Cloudflare Workers). Needs @wcstack/server 4.35 or later, or @wcstack/server-lite.
import { AsyncLocalStorage } from "node:async_hooks";
import { seedJson, seedVolumes, type Seeds } from "./seed.ts";

/** Which of @wcstack/server's two ways drew a page: as text, or with happy-dom. */
export type Renderer = "string" | "dom";

/** renderToString of @wcstack/server, or of @wcstack/server-lite (the options this module passes). */
export type RenderToString = (
  html: string,
  options: {
    url?: string;
    bootstraps?: (() => void | Promise<void>)[];
    resolveModule?: (url: URL) => string | URL | null | undefined;
    timeoutMs?: number;
    renderer?: "dom" | "auto";
    // what @wcstack/fetch/server-lite and @wcstack/router/server-lite export: not a public type
    elements?: readonly any[];
    onDecision?: (decision: { renderer: Renderer; reasons: readonly { message: string }[] }) => void;
  },
) => Promise<string>;

export type WcstackSsrOptions = {
  /** renderToString of @wcstack/server or @wcstack/server-lite — from the npm install, or a build of the app's choosing. */
  renderToString: RenderToString;
  /** The origin the pages are rendered at (http://localhost:3000): a render's URL, and whose requests are the app's. */
  origin: string;
  /** The page's markup (the contents of <body>), or how to read it for each render. */
  template: string | (() => string | Promise<string>);
  /** The bootstraps of one render: a new list each time (an async loader may import a package that extends HTMLElement). */
  bootstraps?: () => (() => void | Promise<void>)[];
  /** "auto": what needs no DOM is drawn as text (@wcstack/server 5.2 or later). A page with `bootstraps` never is. */
  renderer?: "dom" | "auto";
  /** The packages whose elements run on the server, instead of their `bootstraps`: fetchElements, routerElements. */
  elements?: readonly any[];
  /** The local file of a <wcs-state src> module (renderToString's resolveModule). */
  resolveModule?: (url: URL) => string | URL | null | undefined;
  timeoutMs?: number;
  /**
   * Answers a render's requests to `origin` in process, e.g. `(request) => app.fetch(request, { render: true })`:
   * the page's fetch("/api/…") reaches the app's handlers without a socket. Without it they go over the network.
   */
  inProcess?: (request: Request) => Response | Promise<Response>;
  /** How long a rendered page is kept per URL (path and query) and seeds, in ms. 0 (the default): not kept. */
  cacheTtl?: number;
  /** The HTTP status of a rendered body. Default: 404 when what <wcs-outlet> rendered says data-http-status="404". */
  statusOf?: (body: string) => number;
  /** Told after each render. */
  onRender?: (info: { url: URL; ms: number; bytes: number; renderer?: Renderer; reasons: readonly { message: string }[] }) => void;
};

/** `renderer` is what drew the page, when the renderToString given says so (`renderer: "auto"`). */
export type Rendered = { body: string; status: number; renderer?: Renderer; cached: boolean };
type Drawn = Omit<Rendered, "cached">;

/** What a render is, for the fetch that routes its requests. */
type RenderContext = { origin: string; inProcess: NonNullable<WcstackSsrOptions["inProcess"]> };
const rendering = new AsyncLocalStorage<RenderContext>();

export function wcstackSsr(options: WcstackSsrOptions) {
  const { inProcess } = options;
  if (inProcess) routeRenderFetches();
  /** A kept page by its key: the page's path and query, then its seeds' JSON on a line of their own. */
  const cache = new Map<string, Drawn & { page: string; at: number }>();
  const ttl = options.cacheTtl ?? 0;
  const statusOf = options.statusOf ?? notFoundOutlet;

  async function renderNow(url: URL, seeds: Seeds | undefined): Promise<Drawn> {
    const markup = typeof options.template === "string" ? options.template : await options.template();
    // the seeds first: their volumes start before the template's root <wcs-state>
    const template = seeds ? `${seedVolumes(seeds)}\n${markup}` : markup;
    let renderer: Renderer | undefined;
    let reasons: readonly { message: string }[] = [];
    const draw = () => options.renderToString(template, {
      url: options.origin + url.pathname + url.search,
      bootstraps: options.bootstraps?.(),
      renderer: options.renderer,
      elements: options.elements,
      onDecision: (decision) => ({ renderer, reasons } = decision),
      resolveModule: options.resolveModule,
      timeoutMs: options.timeoutMs,
    });
    const t0 = performance.now();
    const body = await (inProcess ? rendering.run({ origin: options.origin, inProcess }, draw) : draw());
    options.onRender?.({ url, ms: Math.round(performance.now() - t0), bytes: body.length, renderer, reasons });
    return { body, status: statusOf(body), renderer };
  }

  /**
   * Renders `url` (its path and query, at `origin`) with `seeds` written before the template (seed.ts), or hands over
   * a page rendered less than `cacheTtl` ago for the same URL and the same seeds.
   */
  async function render(url: URL, seeds?: Seeds): Promise<Rendered> {
    const page = url.pathname + url.search;
    const given = seeds && Object.keys(seeds).length > 0 ? seeds : undefined;
    // a page per seeds: a page rendered with one reader's values is not the next reader's
    const key = given ? `${page}\n${seedJson(given)}` : page;
    const hit = cache.get(key);
    if (hit && ttl > 0 && Date.now() - hit.at < ttl) return { body: hit.body, status: hit.status, renderer: hit.renderer, cached: true };
    const fresh = await renderNow(url, given);
    if (ttl > 0) {
      // what is stale goes: with a key per reader's seeds, the cache would otherwise keep a page per reader for good
      const now = Date.now();
      for (const [old, kept] of cache) if (now - kept.at >= ttl) cache.delete(old);
      cache.set(key, { page, ...fresh, at: now });
    }
    return { ...fresh, cached: false };
  }

  return {
    render,
    /**
     * Drops the kept pages whose path and query match, whatever their seeds — a page carries its data in its
     * snapshot.
     */
    invalidate(match: (page: string) => boolean): void {
      for (const [key, kept] of cache) if (match(kept.page)) cache.delete(key);
    },
    /**
     * A GET handler: renders the request's URL, with the seeds `seeds` gives for the request (the page's values from
     * the server: seed.ts), and hands the result to `page`, which writes the response.
     */
    handler<C extends { req: { url: string } }>(
      page: (c: C, rendered: Rendered) => Response | Promise<Response>,
      seeds?: (c: C) => Seeds | undefined | Promise<Seeds | undefined>,
    ) {
      return async (c: C): Promise<Response> => page(c, await render(new URL(c.req.url), await seeds?.(c)));
    },
  };
}

// ---------------------------------------------------------------- a render's requests
// The page asks for its data with fetch("/api/…") — state's $connectedCallback, the <wcs-fetch> elements — and
// would call the server over HTTP. While a render runs (the AsyncLocalStorage says so, through every await inside
// renderToString), a request to its origin goes to `inProcess` instead, and is cut off when the render aborts it.
// Installed once, for every renderer of the process.
let routed = false;
function routeRenderFetches(): void {
  if (routed) return;
  routed = true;
  const networkFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const render = rendering.getStore();
    if (!render) return networkFetch(input, init);
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, render.origin);
    if (url.origin === render.origin) {
      const request = input instanceof Request ? new Request(input, init) : new Request(url.href, init);
      return untilAborted(request.signal, render.inProcess(request));
    }
    return networkFetch(input, init);
  }) as typeof fetch;
}

function untilAborted(signal: AbortSignal, response: Response | Promise<Response>): Promise<Response> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    Promise.resolve(response).then(resolve, reject);
  });
}

// ---------------------------------------------------------------- the rest
/** 404 when the content <wcs-outlet> rendered carries data-http-status="404" (the router's own <template>s and
 *  <wcs-ssr>'s hold that markup too, so only the outlet's content counts); 200 otherwise. */
function notFoundOutlet(body: string): number {
  const outlet = body.match(/<wcs-outlet\b[^>]*>([\s\S]*?)<\/wcs-outlet>/)?.[1] ?? body;
  return /data-http-status="404"/.test(outlet) ? 404 : 200;
}
