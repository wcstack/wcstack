// shift-desk on Hono — the wcstack seam app examples/shift-desk (node:http + ws) moved to Hono v5: a support desk's
// operator console that stays open for a whole shift. The page is the original's (public/ holds copies of
// index.html, state.js and app.css); the server around it is rewritten.
// What it is about: <wcs-sse> against Hono's streamSSE(), <wcs-ws> against the runtime's upgradeWebSocket().
//
// Run — the entry chooses the runtime (runtime.ts says what differs between them):
//   node server.ts                 Node 22.18 or later (@hono/node-server, ws)
//   bun run server.bun.ts          Bun (@hono/bun)
//   deno run -A server.deno.ts     Deno (@hono/deno)
// http://localhost:3000 (PORT=… to change). WCS_LOCAL=1: this repository's packages/*/dist instead of esm.run.
//
// Users: ana, ben, carl — password "pw". carl is the other operator: the server lets him claim a ticket now and then.
//
// Switches (environment):
//   TICK_MS=<ms>     a new ticket every <ms> of server time (default 20000; 0: none)
//   PING_MS=<ms>     the chat's application-level ping (default 20000)
//   TOKEN_TTL=<ms>   how long an access token lives (default 15 minutes of server time)
//   START_AT=<ms>    the server's clock at start (default: real time)
//   A page URL may carry ?stale=<ms>: the page goes out with that stale-after on its stream and chat (tests).
// The API is in api.ts, the test hooks in hooks.ts.
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { api, tokenOf } from "./api.ts";
import type { Env } from "./api.ts";
import { customerMayTypeFirst, desk, lifeTick, now, reset, settings, whoIs } from "./desk.ts";
import { hooks, outage } from "./hooks.ts";
import { chatClients, startPing, toTicket } from "./live.ts";
import type { ChatClient } from "./live.ts";
import { useRuntime } from "./runtime.ts";
import type { Runtime } from "./runtime.ts";

const APP_DIR = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = join(APP_DIR, "public");
const WCSTACK_ROOT = resolve(APP_DIR, "..", "..", "..", "..");   // the wcstack checkout this app is in, four folders up
const PORT = Number(process.env.PORT || 3000);
const LOCAL = process.env.WCS_LOCAL === "1";

const isUpgrade = (c: { req: { header(name: string): string | undefined } }) => c.req.header("upgrade")?.toLowerCase() === "websocket";

// ---------------------------------------------------------------- the page
// WCS_LOCAL=1: the esm.run one-liners become this repository's bundles (served below from packages/).
async function page(url: URL): Promise<string> {
  let html = await readFile(join(PUBLIC_DIR, "index.html"), "utf8");
  if (LOCAL) html = html.replace(/https:\/\/esm\.run\/@wcstack\/([\w-]+)\/auto/g, (_match, pkg) => `/packages/${pkg}/dist/auto.min.js`);
  const stale = Number(url.searchParams.get("stale"));
  if (stale > 0) html = html.replace(/stale-after="\d+"/g, `stale-after="${stale}"`);
  return html;
}

// ---------------------------------------------------------------- routes
export function createApp(runtime: Runtime): Hono<Env> {
  const app = new Hono<Env>();

  app.use(secureHeaders());

  if (LOCAL) app.get("/packages/*", runtime.serveStatic({ root: WCSTACK_ROOT }), (c) => c.notFound());

  app.route("/api/test", hooks);

  // /api/test/restart: everything else answers 502 for a while, the chat's handshake too.
  app.use(async (c, next) => {
    if (Date.now() < outage.downUntil || (isUpgrade(c) && c.req.path !== "/ws/chat")) return c.text("502 Bad Gateway", 502);
    await next();
  });

  app.route("/api", api);

  // <wcs-ws>: /ws/chat?ticket=<id>&token= — { type: "message", id, from, text, at } | { type: "typing", from } |
  // { type: "ping" } every PING_MS; the customer answers after a few seconds.
  // The handshake is a request like any other: what is answered before upgradeWebSocket() — the 401, the 404,
  // the 502 above — goes back as the handshake's refusal.
  app.get(
    "/ws/chat",
    async (c, next) => {
      if (!isUpgrade(c)) return next();                       // a plain GET is the app's page, below
      const who = whoIs(tokenOf(c));                          // ?token= — a WebSocket cannot set a header
      if ("error" in who) return c.body(null, 401);
      const ticket = desk.tickets.get(Number(c.req.query("ticket")));
      if (!ticket) return c.body(null, 404);
      c.set("user", who.user);
      c.set("ticket", ticket);
      await next();
    },
    runtime.upgradeWebSocket((c) => {
      const ticketId = c.get("ticket").id, user = c.get("user");
      let client: ChatClient | undefined;
      return {
        onOpen(_event, ws) {
          client = { ws, ticket: ticketId, user };
          chatClients.add(client);
          desk.joins.push({ ticket: ticketId, user, at: now() });
        },
        onMessage(event) {
          let message;
          try { message = JSON.parse(String(event.data)); } catch { return; }
          if (message?.type === "typing") toTicket(ticketId, { type: "typing", from: user });
        },
        onClose() {
          if (client) chatClients.delete(client);
        },
      };
    }),
  );

  app.get("/elsewhere", (c) => c.html(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><link rel="icon" href="data:,"><title>Somewhere else</title></head>
<body><h1>Another site</h1><p>The operator looked something up here, then pressed Back.</p></body></html>`));

  // Every other extensionless GET is the app (history fallback). Not no-store: a page served with
  // Cache-Control: no-store is never restored from the back/forward cache.
  app.get("*", async (c, next) => {
    if (extname(c.req.path) !== "") return next();
    c.header("Cache-Control", "no-cache");
    return c.html(await page(new URL(c.req.url)));
  });
  app.get("*", runtime.serveStatic({ root: PUBLIC_DIR }));   // state.js, app.css
  return app;
}

// ---------------------------------------------------------------- the desk's life, and the server
export function start(runtime: Runtime): void {
  useRuntime(runtime);
  const app = createApp(runtime);
  reset(process.env.START_AT ? Number(process.env.START_AT) : Date.now());
  setInterval(lifeTick, 500);
  startPing(settings.pingMs);
  setInterval(() => { for (const client of chatClients) customerMayTypeFirst(client.ticket); }, 30000);
  runtime.serve(app, PORT, () => {
    console.log(`🚀 Demo server running at http://localhost:${PORT}`);
    console.log(`   ${runtime.name}${LOCAL ? "; WCS_LOCAL=1: esm.run one-liners rewritten to this repository's packages/*/dist" : ""}`);
    console.log("   Users: ana / ben / carl, password pw");
  });
}
