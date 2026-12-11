// workerd (Cloudflare Workers' runtime, locally under `wrangler dev`): wrangler serves the app — worker.ts exports
// it — so there is no serve() here. The static files are Workers static assets (the ASSETS binding, with the worker
// run first so that this app's routes and headers apply): server.workers.ts copies what the app serves as files into
// .workers/assets, at the paths the browser asks for.
import type { MiddlewareHandler } from "hono";
import type { Runtime } from "./runtime.ts";

type Assets = { fetch(request: Request): Promise<Response> };

export const workers: Runtime = {
  name: `workerd (${navigator.userAgent})`,
  // `root` is not needed: the assets mirror the URL paths. `path`: that one file, at /<path>.
  serveStatic: ({ path }): MiddlewareHandler => async (c, next) => {
    const assets = (c.env as { ASSETS?: Assets } | undefined)?.ASSETS;
    if (!assets || (c.req.method !== "GET" && c.req.method !== "HEAD")) return next();
    const url = new URL(c.req.url);
    if (path) url.pathname = "/" + path;
    const res = await assets.fetch(new Request(url, { method: c.req.method, headers: c.req.raw.headers }));
    if (res.status === 404) return next();
    // a fetch's headers are immutable, and secureHeaders() writes its own after this
    return new Response(res.body, res);
  },
  serve() {
    throw new Error("on workerd, wrangler serves the app: node server.workers.ts (or wrangler dev)");
  },
};
