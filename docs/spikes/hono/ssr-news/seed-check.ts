// hono-wcstack's seed (../hono-wcstack/seed.ts) on a page of its own: /seed-check is a page of this port, not of the
// original ssr-news, whose template.html and state.js stay as they are. The handler gives the page's values for each
// request — the reader's name (?name=, else the cookie "name", else Alice) and roles — and wcstackSsr writes them
// before seed-check.html as a JSON data block and a volume mounted at "user", the way wcstack's islands guide passes a
// server's values (docs/islands.md). The server renders with them, and the client starts from the same block.
// e2e/seed.spec.ts checks the render, hydration, a "</script>" the reader typed, and the cache's page per seeds.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { SecureHeadersVariables } from "hono/secure-headers";
import { wcstackSsr } from "../hono-wcstack/index.ts";
import { APP_DIR, CACHE_TTL, DRAWN_BY, ORIGIN, RENDERER, load, log } from "./config.ts";
import { page } from "./page.ts";
import type { Runtime } from "./runtime.ts";
import type { RenderBindings } from "./ssr.ts";

const { renderToString } = await load(RENDERER === "lite" ? "server-lite" : "server");

type Env = { Bindings: RenderBindings; Variables: SecureHeadersVariables };

const HEAD = { title: "Seed check — SSR News", description: "hono-wcstack: the server's values for a page as a seed volume." };

export function addSeedCheck(app: Hono<Env>, runtime: Runtime): void {
  const ssr = wcstackSsr({
    renderToString,
    origin: ORIGIN,
    template: () => readFile(join(APP_DIR, "seed-check.html"), "utf8"),
    renderer: RENDERER === "auto" ? "auto" : undefined,
    resolveModule: (u) => (u.origin === ORIGIN && u.pathname === "/seed-check.js" ? join(APP_DIR, "seed-check.js") : null),
    timeoutMs: 10000,
    cacheTtl: CACHE_TTL,
    onRender: ({ url, ms, bytes, renderer }) => log(`render ${url.pathname}${url.search} (${renderer ?? DRAWN_BY}) ${ms}ms ${bytes}B`),
  });

  // <wcs-state src="./seed-check.js"> in the browser (resolved against <base href="/">)
  app.get("/seed-check.js", runtime.serveStatic({ root: APP_DIR, path: "seed-check.js" }));

  app.get("/seed-check", ssr.handler(
    (c: Context<Env>, { body, renderer, cached }) => {
      c.header("Cache-Control", "no-store");
      c.header("X-Render-Cache", cached ? "hit" : "miss");
      c.header("X-Renderer", renderer ?? DRAWN_BY); // only "auto" says which
      return c.html(page(body, HEAD, c.get("secureHeadersNonce")));
    },
    (c) => ({ user: { name: c.req.query("name") ?? getCookie(c, "name") ?? "Alice", roles: ["admin", "editor"] } }),
  ));
}
