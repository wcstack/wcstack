// Server-side rendering, through ../hono-wcstack (renderToString per URL, the cache, a render's own requests
// answered in process). What is this app's: the template, the packages it renders with, the <title> a crawler
// gets, and which kept pages a comment makes stale.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { wcstackSsr, type WcstackSsrOptions } from "../hono-wcstack/index.ts";
import { APP_DIR, CACHE_TTL, DRAWN_BY, LOOPBACK, ORIGIN, RENDERER, load, log } from "./config.ts";
import { articles, onCommentAdded } from "./data.ts";

const { renderToString } = await load(RENDERER === "lite" ? "server-lite" : "server");

// What runs on the server beside the state: the router, and the article's and the comments' requests (their url comes
// from state) — the server waits for them, so the page goes out with the article in it.
const drawing: Pick<WcstackSsrOptions, "renderer" | "elements" | "bootstraps"> = RENDERER !== "dom"
  ? {
      renderer: RENDERER === "auto" ? "auto" : undefined,
      elements: [(await load("fetch/server-lite")).fetchElements, (await load("router/server-lite")).routerElements],
    }
  : {
      bootstraps: () => [
        async () => (await load("state")).bootstrapState(),
        async () => (await load("router")).bootstrapRouter(),
        async () => (await load("fetch")).bootstrapFetch(),
      ],
    };

export type Head = { title: string; description: string };

/** What a handler finds in c.env when the request came from a render, in process. */
export type RenderBindings = { render?: true };

/**
 * The renderer. `inProcess` answers a render's requests to this origin — `app.fetch()` with `{ render: true }` as
 * its env, which no request from the network can carry. LOOPBACK=1: they go over HTTP, as the original's do.
 */
export function createSsr(inProcess: (request: Request) => Response | Promise<Response>) {
  const ssr = wcstackSsr({
    renderToString,
    origin: ORIGIN,
    template: () => readFile(join(APP_DIR, "template.html"), "utf8"),
    ...drawing,
    // <wcs-state src="./state.js">: Node's loader reads no http: URL — the file next to the template
    resolveModule: (u) => (u.origin === ORIGIN && u.pathname === "/state.js" ? join(APP_DIR, "state.js") : null),
    timeoutMs: 10000,
    inProcess: LOOPBACK ? undefined : inProcess,
    cacheTtl: CACHE_TTL,
    onRender: ({ url, ms, bytes, renderer, reasons }) => {
      log(`render ${url.pathname}${url.search} (${renderer ?? DRAWN_BY}) ${ms}ms ${bytes}B`);
      if (RENDERER === "auto" && renderer === "dom") log(`${url.pathname} needs a DOM:`, reasons.map((r) => r.message).join("; "));
    },
  });
  // A kept page carries the old comments in its snapshot, and the client trusts a snapshot (it does not fetch
  // again): drop that article's kept pages.
  onCommentAdded((articleId) => ssr.invalidate((key) => key.split("?")[0] === `/articles/${articleId}`));
  return ssr;
}

// The <title> and description a crawler gets: the output is the body only, so the server writes them itself (the
// route's <wcs-head> applies them on the client). It duplicates the state's pageTitle.
export function headFor(url: URL): Head {
  const site = "SSR News", description = "Local news, server-rendered.";
  const id = url.pathname.match(/^\/articles\/(\d+)\/?$/)?.[1];
  if (id) {
    const article = articles.find((a) => a.id === Number(id));
    return article
      ? { title: `${article.title} — ${site}`, description: article.body.slice(0, 150) }
      : { title: `Article not found — ${site}`, description };
  }
  if (url.pathname === "/") return { title: site, description };
  return { title: `Not found — ${site}`, description };
}
