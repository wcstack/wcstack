// ssr-news on Hono — the wcstack seam app examples/ssr-news (a node:http server) moved to Hono v5.
// The page is the original's: template.html and state.js are copies. What changed is everything around
// renderToString(): routing, the API, the form handler, the page shell, the security headers.
//
// Run — the entry chooses the runtime (runtime.ts says what differs between them):
//   node server.ts                 Node 22.18 or later runs the .ts as it is (@hono/node-server)
//   bun run server.bun.ts          Bun (@hono/bun)
//   deno run -A server.deno.ts     Deno (@hono/deno)
//   node server.workers.ts         workerd, Cloudflare Workers' runtime (wrangler dev on worker.ts)
// http://localhost:3000. --prod: jsDelivr files with integrity=, a Content-Security-Policy. The switches are in config.ts.
import { Hono } from "hono";
import type { Context } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { NONCE, secureHeaders } from "hono/secure-headers";
import type { SecureHeadersVariables } from "hono/secure-headers";
import { api } from "./api.ts";
import { APP_DIR, CSP, DRAWN_BY, LOCAL, LOOPBACK, ORIGIN, PORT, SRI, WCSTACK_ROOT, log } from "./config.ts";
import { addComment, commentsOf } from "./data.ts";
import { page } from "./page.ts";
import type { Runtime } from "./runtime.ts";
import { addSeedCheck } from "./seed-check.ts";
import { createSsr, headFor } from "./ssr.ts";
import type { RenderBindings } from "./ssr.ts";

export function createApp(runtime: Runtime): Hono<{ Bindings: RenderBindings; Variables: SecureHeadersVariables }> {
  const app = new Hono<{ Bindings: RenderBindings; Variables: SecureHeadersVariables }>();

  // onError takes a handler called with (error, c), as in 4.x. (5.0.0-rc.1 had it take middleware, with the error in
  // c.error; 5.0.0 went back.) A thrown value that is not an Error arrives wrapped in one — with an empty message
  // unless it was a string.
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    console.error("render failed:", error);
    return c.text("Render failed: " + (error.message || "unknown error"), 500);
  });

  // script-src without 'unsafe-inline': the state is a file (src=), the client scripts carry the nonce.
  // style-src-attr: <wcs-fetch> still writes style="display: none;" on the server when fetch renders there.
  const cdn = SRI ? ["https://cdn.jsdelivr.net"] : ["https://esm.run", "https://cdn.jsdelivr.net"];
  app.use(secureHeaders({
    contentSecurityPolicy: CSP ? {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", NONCE, ...cdn],
      styleSrc: ["'self'", NONCE],
      styleSrcAttr: ["'unsafe-inline'"],
      connectSrc: ["'self'"],
      imgSrc: ["'self'", "data:"],
      baseUri: ["'self'"],
      objectSrc: ["'none'"],
      formAction: ["'self'"],
    } : undefined,
  }));

  app.route("/api", api);
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  // WCS_LOCAL=1 only: the client bundles (/packages/<pkg>/dist/…) from this repository.
  if (LOCAL) app.get("/packages/*", runtime.serveStatic({ root: WCSTACK_ROOT }), (c) => c.notFound());

  app.get("/favicon.ico", (c) => c.body(null, 204));

  // <wcs-state src="./state.js"> in the browser (resolved against <base href="/">)
  app.get("/state.js", runtime.serveStatic({ root: APP_DIR, path: "state.js" }));

  // The comment form without JavaScript (or before hydration): urlencoded → 303 back to the article.
  app.post("/articles/:id{[0-9]+}/comments", csrf(), async (c) => {
    const id = Number(c.req.param("id"));
    const form = await c.req.parseBody();
    const text = typeof form.text === "string" ? form.text : "";
    const author = typeof form.author === "string" ? form.author : "";
    log(`FORM POST ${c.req.path}`);
    if (commentsOf(id) && text.trim() !== "") addComment(id, author, text);
    return c.redirect(`/articles/${id}`, 303);
  });

  // /seed-check: hono-wcstack's seed on a page of its own (not the original's)
  addSeedCheck(app, runtime);

  // Every other path is the app's: the router in the template decides what it shows, the not-found page included.
  // A render's own requests (the page's fetch("/api/…")) are answered by this app, in process.
  const ssr = createSsr((request) => app.fetch(request, { render: true }));
  app.get("*", ssr.handler(async (c: Context<{ Bindings: RenderBindings; Variables: SecureHeadersVariables }>, { body, status, renderer, cached }) => {
    c.header("Cache-Control", "no-store");
    c.header("X-Render-Cache", cached ? "hit" : "miss");
    c.header("X-Renderer", renderer ?? DRAWN_BY); // only "auto" says which
    return c.html(page(body, headFor(new URL(c.req.url)), c.get("secureHeadersNonce")), status === 404 ? 404 : 200);
  }));

  app.all("*", (c) => c.body(null, 405));
  return app;
}

export function start(runtime: Runtime): void {
  const app = createApp(runtime);
  runtime.serve(app, PORT, () => {
    console.log(`ssr-news: ${ORIGIN}${LOCAL ? " (WCS_LOCAL: repository builds)" : ""}${LOOPBACK ? " (LOOPBACK)" : ""} — ${runtime.name}`);
  });
}
