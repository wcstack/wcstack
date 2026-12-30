// Research prototype: `node serve.mjs <dir>` runs <dir>/server.html and serves <dir>/index.html.
import http from "node:http";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseFragment } from "parse5";
import { WebSocketServer } from "ws";
import { compile } from "@wcstack/server-lite";
import { parseBindTextsForElement } from "@wcstack/state/parser";
import { RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
import { createStateHub } from "./dist/server.mjs";
import { components } from "./components.mjs";

const dir = resolve(process.argv[2] ?? ".");
const routes = new Map();
const tags = parseFragment(readFileSync(join(dir, "server.html"), "utf8")).childNodes.filter((n) => n.tagName);
const attrs = (n) => Object.fromEntries(n.attrs.map((a) => [a.name, a.value]));

const read = (tag) => tags.filter((n) => n.tagName === tag).map(attrs);
const states = read("wcs-state"), accesses = read("wcs-access");
if (states.length !== 1) throw new Error("server.html: one <wcs-state src>");
// (who may do what is said, never assumed)
if (accesses.length !== 1 || !(accesses[0].src || "open" in accesses[0])) throw new Error("server.html: one <wcs-access src>, or <wcs-access open> to let everyone read and write");
const src = states[0].src;
const load = async (path) => (await import(pathToFileURL(join(dir, path)).href)).default;
const definition = await load(src);
const access = accesses[0].src ? await load(accesses[0].src) : null;
if (access && !(access.authenticate && access.connect)) throw new Error("access: authenticate and connect are needed");
const html = readFileSync(join(dir, "index.html"), "utf8");
const [, head, body, tail] = html.match(/^([\s\S]*<body[^>]*>)([\s\S]*)(<\/body>[\s\S]*)$/);

/** One state, its components and its page per room. Made for the first person let in, closed a while after the last left. */
const rooms = new Map();
function room(name) {
  let r = rooms.get(name);
  if (!r) {
    const hub = createStateHub(definition, access ? { access } : {}), cores = [];
    for (const n of tags) {
      if (n.tagName === "wcs-state" || n.tagName === "wcs-access") continue;
      const C = components[n.tagName];
      if (!C) throw new Error(`server.html: <${n.tagName}> is not a server component`);
      const { "data-wcs": text = "", ...rest } = attrs(n);
      const map = {};
      for (const b of parseBindTextsForElement(text)) {
        if (b.inFilters.length || b.outFilters.length || b.propModifiers.length) throw new Error(`<${n.tagName}>: filters and modifiers are not read here`);
        map[b.propName] = b.statePathName;
      }
      const core = new C(rest, { dir, routes, room: name });
      cores.push([core, hub.bind(core, map)]);
    }
    rooms.set(name, (r = { hub, page: compile(body, { states: { [src]: hub.current() } }), idle: 0, close() { for (const [c, off] of cores) { off(); c.close?.(); } } }));
  }
  r.idle = 0;
  return r;
}
if (!access) room(null);
/** The person and the room of a request: the page's and the WebSocket's alike. `status`: why not. */
function enter(req) {
  if (!access) return { user: null, name: null };
  const s = access.authenticate(req);
  if (!s) return { status: 401 };
  const name = access.connect(s.user, new URL(req.url, "http://x").searchParams);
  return typeof name === "string" && name ? { ...s, name } : { status: 403 };
}
const file = (res, type, path) => res.writeHead(200, { "content-type": type }).end(readFileSync(path));

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://x");
    if (routes.has(pathname)) return await routes.get(pathname)(req, res);
    if (pathname === "/") {
      const who = enter(req);
      if (who.status) return res.writeHead(who.status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(who.status === 401 ? "サインインが必要です" : "この部屋には入れません");
      const { hub, page } = room(who.name);
      hub.current(who.user);
      return res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(head + (await page.render({})) + tail);
    }
    if (pathname === "/client.js") return file(res, "text/javascript", new URL("./dist/client.js", import.meta.url));
    if (pathname === new URL(src, "http://x/").pathname) return file(res, "text/javascript", join(dir, src));
    res.writeHead(404).end();
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); }
});
const live = new Map();
new WebSocketServer({ server, path: "/wcs-state", maxPayload: 1 << 20, verifyClient: ({ origin, req }) => { try { return new URL(origin).host === req.headers.host; } catch { return false; } } })
  .on("connection", (ws, req) => {
    let who;
    try { who = enter(req); } catch (e) { console.error(e); return ws.close(1011); }
    // (after the handshake: a page cannot read the status of a refused one)
    if (who.status) return ws.close(who.status === 401 ? 4401 : 4403);
    const s = room(who.name).hub.session(who.user);
    new RemoteShellProxy(s, new WebSocketServerTransport(ws));
    live.set(ws, { req, name: who.name, end: (code) => { s.close(); ws.close(code); } });
    ws.on("close", () => { live.delete(ws); s.close(); });
  });
// signed out, or taken off the room, since the connection was made
if (access) setInterval(() => {
  for (const c of live.values()) {
    let who;
    try { who = enter(c.req); } catch { who = { status: 403 }; }
    if (who.status || who.name !== c.name) c.end(who.status === 401 ? 4401 : 4403);
  }
  for (const [name, r] of rooms) if (r.hub.sessions.size) r.idle = 0; else if (++r.idle > 30) { r.close(); rooms.delete(name); }
}, +(process.env.RECHECK ?? 1000)).unref();
server.listen(process.env.PORT ?? 3000, () => console.log("ready"));
