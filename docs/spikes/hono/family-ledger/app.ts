// family-ledger on Hono — the wcstack seam app examples/family-ledger (a node:http server) moved to Hono v5: a
// household budget (家計簿) shared by two people. The page is the original's (public/ holds copies of index.html,
// state.js, lib.js and app.css); the server around it is rewritten.
// What it is about: <wcs-upload> against parseBody() and bodyLimit(), <wcs-sse auto-reconnect> against streamSSE().
//
// Run — the entry chooses the runtime (runtime.ts says what differs between them):
//   node server.ts                 Node 22.18 or later (@hono/node-server)
//   bun run server.bun.ts          Bun (@hono/bun)
//   deno run -A server.deno.ts     Deno (@hono/deno)
// http://localhost:3000 (PORT=… to change). WCS_LOCAL=1: this repository's packages/*/dist instead of esm.run.
// DRAIN=1 / DRAIN=0: an answer waits for the rest of the request body, or does not (default: on Node only).
//
// Users: mom@example.com (母) and dad@example.com (父), password "pass". The API is in api.ts.
//
// Test hooks (POST; used by wcstack's e2e/tests/family-ledger.spec.ts; never 502):
//   /__reset                  fresh data (the seeded entries, budgets, receipts; every session ends; streams closed)
//   /__token-ttl?ms=          the lifetime of tokens issued from now on (default 30 minutes)
//   /__expire                 every token expires now
//   /__drop                   close every event stream (the browser reconnects by itself)
//   /__restart?ms=            close every stream and answer 502 to everything for that long (the browser gives the
//                             stream up after the 502; <wcs-sse auto-reconnect> opens it again)
//   /__receipt-max?bytes=     the largest receipt the server takes (default 5 MB) — makes it refuse a file the page let through
// GET /__log                  the server's view: the open streams, every /api/events request with its status, every
//                             receipt upload with how its token came (header / query / none) and the answer
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { api } from "./api.ts";
import type { Env } from "./api.ts";
import { MAX_RECEIPT, dropStreams, ledger, reset } from "./ledger.ts";
import type { Runtime } from "./runtime.ts";

const APP_DIR = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = join(APP_DIR, "public");
const WCSTACK_ROOT = resolve(APP_DIR, "..", "..", "..", "..");   // the wcstack checkout this app is in, four folders up
const PORT = Number(process.env.PORT || 3000);
const LOCAL = process.env.WCS_LOCAL === "1";

// WCS_LOCAL=1: the esm.run one-liners become this repository's bundles (served below from packages/).
async function page(): Promise<string> {
  const html = await readFile(join(PUBLIC_DIR, "index.html"), "utf8");
  return LOCAL ? html.replace(/https:\/\/esm\.run\/@wcstack\/([\w-]+)\/auto/g, (_match, pkg) => `/packages/${pkg}/dist/auto.min.js`) : html;
}

function hook(name: string, q: (key: string) => string | undefined): object | null {
  const { state } = ledger;
  const ms = Number(q("ms") || 0);
  switch (name) {
    case "__reset": reset(); return { ok: true };
    case "__token-ttl": state.ttl = ms; return { ttl: ms };
    case "__expire": for (const session of state.sessions.values()) session.expiresAt = 0; return { ok: true };
    case "__drop": dropStreams(); return { ok: true };
    case "__restart": state.downUntil = Date.now() + ms; dropStreams(); return { downMs: ms };
    case "__receipt-max": state.maxReceipt = Number(q("bytes") ?? MAX_RECEIPT); return { maxReceipt: state.maxReceipt };
    default: return null;
  }
}

// An answer waits for the rest of the request body, which is read and dropped. Some answers are ready before
// the body has arrived — 401 (the token expired), 404, 413 (bodyLimit), 502 — and @hono/node-server (2.1.11)
// closes the connection 500 ms after such an answer when the body is still on its way. After bodyLimit(), which
// looks at c.req.raw.body, its drain does not even start: touching the body makes node-server wrap `incoming`
// with Readable.toWeb(), whose unread queue pauses `incoming` again after every resume(). On Windows a browser
// that is still uploading then reports a network error, not the status it was sent, and sends the upload a
// second time (Linux keeps the answer readable). node:http alone reads the body to its end. Reported as
// honojs/node-server#435 (../upstream/node-server-drain); e2e/uploads.spec.ts pins it on e2e/early-answer.ts.
// Beyond DRAIN_MAX the connection is left to the server.
const DRAIN_MAX = 64 * 1024 * 1024;
const drainBeforeAnswer = async (c: { req: { method: string; raw: Request; header(name: string): string | undefined } }, next: () => Promise<void>) => {
  await next();
  if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.raw.bodyUsed) return;
  if (Number(c.req.header("content-length")) > DRAIN_MAX) return;
  const body = c.req.raw.body;
  if (body && !body.locked) await body.pipeTo(new WritableStream()).catch(() => {});
};

// What the server answers itself is never stored; the files of public/ (the last route) say nothing.
const noStore = async (c: { header(name: string, value: string): void }, next: () => Promise<void>) => {
  await next();
  c.header("Cache-Control", "no-store");
};

export function createApp(runtime: Runtime, drain: boolean): Hono<Env> {
  const app = new Hono<Env>();

  app.use(secureHeaders());
  if (drain) app.use(drainBeforeAnswer);

  // ---- test hooks (never 502) ----
  app.get("/__log", noStore, (c) => c.json({ now: Date.now(), openStreams: ledger.state.streams.size, ...ledger.state.log }));
  app.all("/:hook{__.*}", noStore, (c) => {
    if (c.req.method !== "POST") return c.text("POST only", 405);
    const out = hook(c.req.param("hook"), (key) => c.req.query(key));
    return out ? c.json(out) : c.text("no such hook", 404);
  });

  // ---- WCS_LOCAL=1: the bundles the page names instead of esm.run (the CDN does not restart with the server) ----
  if (LOCAL) app.get("/packages/*", noStore, runtime.serveStatic({ root: WCSTACK_ROOT }), (c) => c.notFound());

  // ---- /__restart: 502 to everything else for a while ----
  app.use(async (c, next) => {
    const { state } = ledger;
    if (Date.now() >= state.downUntil) return next();
    if (c.req.path === "/api/events") state.log.streams.push({ at: Date.now(), status: 502, lastEventId: c.req.header("last-event-id") ?? null });
    return c.text("Bad Gateway", 502, { "Cache-Control": "no-store" });
  });

  app.use("/api/*", noStore);
  app.route("/api", api);

  app.get("/receipts/:name", noStore, (c) => {
    const receipt = ledger.state.receipts.get(c.req.param("name"));
    return receipt ? c.body(receipt.data, 200, { "Content-Type": receipt.type }) : c.text("not found", 404);
  });

  // Every other extensionless GET is the app (history fallback).
  app.get("*", async (c, next) => {
    if (extname(c.req.path) !== "") return next();
    return c.html(await page(), 200, { "Cache-Control": "no-store" });
  });
  app.get("*", runtime.serveStatic({ root: PUBLIC_DIR }));   // state.js, lib.js, app.css
  return app;
}

export function start(runtime: Runtime): void {
  const drain = process.env.DRAIN ? process.env.DRAIN === "1" : runtime.drainByDefault;
  const app = createApp(runtime, drain);
  runtime.serve(app, PORT, () => {
    console.log(`🚀 Demo server running at http://localhost:${PORT}`);
    console.log(`   ${runtime.name}; answers ${drain ? "wait for" : "do not wait for"} the rest of a request body${LOCAL ? "; WCS_LOCAL=1: esm.run one-liners rewritten to this repository's packages/*/dist" : ""}`);
    console.log("   Users: mom@example.com / dad@example.com, password pass");
  });
}
