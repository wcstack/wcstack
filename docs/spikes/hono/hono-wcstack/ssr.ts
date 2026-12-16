// wcstack's server rendering inside a Hono app: renderToString() per URL, with the page's values from the server as
// seed volumes (seed.ts), a per-URL cache, and the requests a render makes to the app's own origin answered by the app
// itself (app.fetch, no socket). It imports nothing but Node's built-ins and seed.ts — renderToString comes from the
// app, and Hono only by the shape of what it hands over — so an app anywhere can import it by its path. Runs on Node,
// Bun, Deno and workerd (Cloudflare Workers — with happy-dom's vm aliased to workerd-vm.js).
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { copyFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { seedJson, seedVolumes, type Seeds } from "./seed.ts";

/** @wcstack/server's renderToString (the options this module passes). */
export type RenderToString = (
  html: string,
  options: {
    url?: string;
    bootstraps?: (() => void | Promise<void>)[];
    resolveModule?: (url: URL) => string | URL | null | undefined;
    timeoutMs?: number;
  },
) => Promise<string>;

export type WcstackSsrOptions = {
  /** @wcstack/server's renderToString — from the npm install, or a build of the app's choosing. */
  renderToString: RenderToString;
  /** The origin the pages are rendered at (http://localhost:3000): a render's URL, and whose requests are the app's. */
  origin: string;
  /** The page's markup (the contents of <body>), or how to read it for each render. */
  template: string | (() => string | Promise<string>);
  /** The bootstraps of one render: a new list each time (an async loader may import a package that extends HTMLElement). */
  bootstraps?: () => (() => void | Promise<void>)[];
  /** The local file of a <wcs-state src> module (renderToString's resolveModule). */
  resolveModule?: (url: URL) => string | URL | null | undefined;
  timeoutMs?: number;
  /**
   * Answers a render's requests to `origin` in process, e.g. `(request) => app.fetch(request, { render: true })`:
   * the page's fetch("/api/…") reaches the app's handlers without a socket. Without it they go over the network,
   * with relative URLs resolved against `origin` first.
   */
  inProcess?: (request: Request) => Response | Promise<Response>;
  /** How long a rendered page is kept per URL (path and query) and seeds, in ms. 0 (the default): not kept. */
  cacheTtl?: number;
  /** The HTTP status of a rendered body. Default: 404 when what <wcs-outlet> rendered says data-http-status="404". */
  statusOf?: (body: string) => number;
  /**
   * On Bun, give each render its own copy of a <wcs-state src> module (default true). Bun keeps one module per file
   * path, whatever the query @wcstack/server adds to make each render's module its own, so every render would share
   * one state object. From 4.35 @wcstack/server needs no copy (wcstack/wcstack#851, #898): pass false there, or every
   * render compiles the state again — it keeps what it compiled by the file, and each copy is another file.
   */
  copyStateModulesOnBun?: boolean;
  /** Told after each render. */
  onRender?: (info: { url: URL; ms: number; bytes: number }) => void;
};

export type Rendered = { body: string; status: number; cached: boolean };

/** What a render is, for the fetch that routes its requests. */
type RenderContext = { origin: string; inProcess?: WcstackSsrOptions["inProcess"] };
const rendering = new AsyncLocalStorage<RenderContext>();

export function wcstackSsr(options: WcstackSsrOptions) {
  routeRenderFetches();
  /** A kept page by its key: the page's path and query, then its seeds' JSON on a line of their own. */
  const cache = new Map<string, { page: string; body: string; status: number; at: number }>();
  const ttl = options.cacheTtl ?? 0;
  const statusOf = options.statusOf ?? notFoundOutlet;
  const copyOnBun = (options.copyStateModulesOnBun ?? true) && typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

  async function renderNow(url: URL, seeds: Seeds | undefined): Promise<{ body: string; status: number }> {
    const markup = typeof options.template === "string" ? options.template : await options.template();
    // the seeds first: their volumes start before the template's root <wcs-state>
    const template = seeds ? `${seedVolumes(seeds)}\n${markup}` : markup;
    const copies: string[] = [];
    const resolveModule = options.resolveModule && copyOnBun ? copying(options.resolveModule, copies) : options.resolveModule;
    const t0 = performance.now();
    try {
      const body = await rendering.run({ origin: options.origin, inProcess: options.inProcess }, () =>
        options.renderToString(template, {
          url: options.origin + url.pathname + url.search,
          bootstraps: options.bootstraps?.(),
          resolveModule,
          timeoutMs: options.timeoutMs,
        }),
      );
      options.onRender?.({ url, ms: Math.round(performance.now() - t0), bytes: body.length });
      return { body, status: statusOf(body) };
    } finally {
      for (const copy of copies) rmSync(copy, { force: true });
    }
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
    if (hit && ttl > 0 && Date.now() - hit.at < ttl) return { body: hit.body, status: hit.status, cached: true };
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
// renderToString), a request to its origin goes to `inProcess` when there is one, with what was cut off when the
// render aborts it. Without one, a relative URL is resolved against the origin here: @wcstack/server up to 4.34
// resolves it by patching globalThis.URL, which only Node's fetch reads — Bun's and Deno's throw on "/api/…"
// (wcstack/wcstack#850). Installed once, for every renderer of the process.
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
    if (render.inProcess && url.origin === render.origin) {
      const request = input instanceof Request ? new Request(input, init) : new Request(url.href, init);
      return untilAborted(request.signal, render.inProcess(request));
    }
    return networkFetch(typeof input === "string" ? url.href : input, init);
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
/** resolveModule, handing over a copy of each file next to it (removed after the render). */
function copying(resolve: NonNullable<WcstackSsrOptions["resolveModule"]>, copies: string[]) {
  return (url: URL): string | null | undefined => {
    const file = resolve(url);
    if (file === null || file === undefined) return file;
    const path = file instanceof URL || /^file:/i.test(file) ? fileURLToPath(file) : file;
    const copy = join(dirname(path), `.hono-wcstack-${randomUUID()}-${basename(path)}`);
    copyFileSync(path, copy);
    copies.push(copy);
    return copy;
  };
}

/** 404 when the content <wcs-outlet> rendered carries data-http-status="404" (the router's own <template>s and
 *  <wcs-ssr>'s hold that markup too, so only the outlet's content counts); 200 otherwise. */
function notFoundOutlet(body: string): number {
  const outlet = body.match(/<wcs-outlet\b[^>]*>([\s\S]*?)<\/wcs-outlet>/)?.[1] ?? body;
  return /data-http-status="404"/.test(outlet) ? 404 : 200;
}
