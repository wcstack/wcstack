// Research prototype: `node serve.mjs <dir>` runs <dir>/server.html and serves <dir>/index.html.
import http from "node:http";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseFragment } from "parse5";
import { WebSocketServer } from "ws";
import { compile } from "@wcstack/server-lite";
import { parseBindTextsForElement } from "@wcstack/state/parser";
import { RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
import { createStateHub } from "./dist/server.mjs";
import { components } from "./components.mjs";
import { readAccess } from "./single.mjs";

// The process itself has no use for what an attacker wants most: it does not start with it (start.mjs gives the flags).
const armed = () => { try { return !!Function("return 1")(); } catch { return false; } };
if (armed() || "__proto__" in Object.prototype || !Object.isFrozen(Array.prototype) || !process.permission || process.permission.has("child") || process.permission.has("worker") || process.permission.has("fs.write", fileURLToPath(import.meta.url))) throw new Error("run it with start.mjs: no code from strings, no __proto__, frozen intrinsics, no child process or worker, writes in data/ only");

const dir = resolve(process.argv[2] ?? ".");
const routes = new Map();
const tags = parseFragment(readFileSync(join(dir, "server.html"), "utf8")).childNodes.filter((n) => n.tagName);
const attrs = (n) => Object.fromEntries(n.attrs.map((a) => [a.name, a.value]));

const read = (tag) => tags.filter((n) => n.tagName === tag).map(attrs);
const states = read("wcs-state"), accesses = read("wcs-server-access");
if (states.length !== 1) throw new Error("server.html: one <wcs-state src>");
if (accesses.length !== 1 || !accesses[0].src) throw new Error("server.html: one <wcs-server-access src>: what can come in, from whom");
const src = states[0].src;
const load = async (path) => (await import(pathToFileURL(join(dir, path)).href)).default;
const definition = await load(src);
const access = readAccess(await load(accesses[0].src));
if (!access.authenticate || (access.rooms !== false && !access.connect) || !access.shape) throw new Error("access: authenticate, connect and shape are needed");
const html = readFileSync(join(dir, "index.html"), "utf8");
const [, head, body, tail] = html.match(/^([\s\S]*<body[^>]*>)([\s\S]*)(<\/body>[\s\S]*)$/);

// (an attribute nobody reads is a mistake: a `readonly` misspelt would be a file anyone writes)
for (const n of tags) {
  const names = n.tagName === "wcs-state" || n.tagName === "wcs-server-access" ? ["src"] : components[n.tagName]?.attributes;
  if (!names) throw new Error(`server.html: <${n.tagName}> is not a server component`);
  for (const a of n.attrs) if (a.name !== "data-wcs" && !names.includes(a.name)) throw new Error(`server.html: <${n.tagName}> has no "${a.name}"`);
}
// the addresses components answer at: known before any room is, and asked for only by those who may enter one
const doors = new Set();
for (const n of tags) {
  const at = components[n.tagName]?.door, url = at && attrs(n)[at];
  if (!at || url === undefined) continue;
  if (!/^\/[\w-]+$/.test(url) || url === "/wcs-state" || doors.has(url)) throw new Error(`<${n.tagName} ${at}="${url}">: an address of its own, like /files`);
  doors.add(url);
}

// a mistake in server.html is seen at the start, not when somebody enters the first room
if (access.rooms !== false) createStateHub(definition, { access });
for (const n of tags) {
  const { "data-wcs": text = "", ...rest } = attrs(n);
  components[n.tagName]?.check?.(rest, { dir, room: access.rooms === false ? null : "room" }, (core) => createStateHub(definition, { access }).bind(core, Object.fromEntries(parseBindTextsForElement(text).map((b) => [b.propName, b.statePathName]))));
}

for (const n of tags) { const { "data-wcs": _, ...rest } = attrs(n); components[n.tagName]?.start?.(rest, { dir, room: access.rooms === false ? null : "room" }); }
/** What the state starts with at a path. */
const first = (path) => path.split(".").reduce((v, k) => v?.[k], definition);

/** One state, its components and its page per room. Made for the first person let in, closed a while after the last left. */
const rooms = new Map();
class Full extends Error {}
/** An app without rooms (`rooms: false`): one, there from the start. */
const ONE = "all";
function room(name) {
  let r = rooms.get(name);
  if (!r) {
    if (rooms.size >= (access.most ?? Infinity)) {
      // (the one left the longest, of those nobody is in)
      const [old] = [...rooms].filter(([, x]) => !x.hub.sessions.size && !x.busy).sort((a, b) => b[1].idle - a[1].idle);
      if (!old) throw new Full();
      old[1].close();
      rooms.delete(old[0]);
    }
    const hub = createStateHub(definition, { access }), cores = [], opened = new Map();
    for (const n of tags) {
      if (n.tagName === "wcs-state" || n.tagName === "wcs-server-access") continue;
      const C = components[n.tagName];
      const { "data-wcs": text = "", ...rest } = attrs(n);
      const map = {};
      for (const b of parseBindTextsForElement(text)) {
        if (b.inFilters.length || b.outFilters.length || b.propModifiers.length) throw new Error(`<${n.tagName}>: filters and modifiers are not read here`);
        map[b.propName] = b.statePathName;
      }
      const core = new C(rest, { dir, routes, access, room: name === ONE ? null : name, hub, bound: map, first });
      if (C.door && rest[C.door]) opened.set(rest[C.door], core);
      cores.push([core, hub.bind(core, map)]);
    }
    rooms.set(name, (r = { hub, page: compile(body, { states: { [src]: hub.current() } }), idle: 0, busy: 0, used: false, opened, close() { for (const [c, off] of cores) { off(); c.close?.(); } } }));
  }
  r.idle = 0;
  return r;
}
if (access.rooms === false) room(ONE);
/** The room of a person already let in, or null. */
const nameFor = (s, req) => { const name = access.rooms === false ? ONE : access.connect(s.user, new URL(req.url, "http://x").searchParams); return typeof name === "string" && /^[\w-]{1,64}$/.test(name) ? name : null; };
/** The person and the room of a request: the page's and the WebSocket's alike. `status`: why not. */
function enter(req) {
  const s = access.authenticate(req);
  if (!s) return { status: 401 };
  const name = nameFor(s, req);
  return name ? { ...s, name } : { status: 403 };
}
const file = (res, type, path) => res.writeHead(200, { "content-type": type }).end(readFileSync(path));

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://x");
    if (routes.has(pathname)) return await routes.get(pathname)(req, res);
    const [, door, id = null] = /^(\/[\w-]+)(?:\/([^/]+))?$/.exec(pathname) ?? [];
    if (doors.has(door)) {
      const who = enter(req);
      if (who.status) {
        // (a sender that is cut off is not told: what is short is let in and thrown away)
        const short = !(+req.headers["content-length"] > 1 << 20) && !req.headers["transfer-encoding"];
        if (short) for await (const _ of req);
        return res.writeHead(who.status, { "cache-control": "no-store", ...(short ? {} : { connection: "close" }) }).end();
      }
      let key;
      try { key = id === null ? null : decodeURIComponent(id); } catch { return res.writeHead(404).end(); }
      const r = room(who.name);
      r.busy++;
      try { return await r.opened.get(door).handle(req, res, { user: who.user, id: key }); } finally { r.busy--; }
    }
    if (pathname === "/") {
      let who;
      if (!access.begin) who = enter(req);
      else {
        const { cookie, ...s } = access.begin(req);
        res.setHeader("set-cookie", cookie);
        who = { ...s, name: nameFor(s, req) };
      }
      if (who.status) return res.writeHead(who.status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(who.status === 401 ? "サインインが必要です" : "この部屋には入れません");
      const { hub, page } = room(who.name);
      await hub.current(who.user, { search: new URL(req.url, "http://x").search });
      return res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(head + (await page.render({})) + tail);
    }
    if (pathname === "/client.js") return file(res, "text/javascript", new URL("./dist/client.js", import.meta.url));
    if (pathname === "/upload.js") return file(res, "text/javascript", new URL("./dist/upload.js", import.meta.url));
    if (pathname === new URL(src, "http://x/").pathname) return file(res, "text/javascript", join(dir, src));
    res.writeHead(404).end();
  } catch (e) { if (!(e instanceof Full)) console.error(e); if (!res.headersSent) res.writeHead(e instanceof Full ? 503 : 500); res.end(); }
});
const live = new Map(), RECHECK = +(process.env.RECHECK ?? 1000);
new WebSocketServer({ server, path: "/wcs-state", maxPayload: 1 << 20, verifyClient: ({ origin, req }) => { try { return new URL(origin).host === req.headers.host; } catch { return false; } } })
  .on("connection", (ws, req) => {
    let who;
    try { who = enter(req); } catch (e) { console.error(e); return ws.close(1011); }
    // (after the handshake: a page cannot read the status of a refused one)
    if (who.status) return ws.close(who.status === 401 ? 4401 : 4403);
    let r;
    try { r = room(who.name); } catch (e) { if (!(e instanceof Full)) console.error(e); return ws.close(1013); }
    r.used = true;
    const s = r.hub.session(who.user);
    new RemoteShellProxy(s, new WebSocketServerTransport(ws));
    live.set(ws, { req, name: who.name, end: (code) => { s.close(true); ws.close(code); } });
    ws.on("close", () => { live.delete(ws); s.close(); });
  });
// signed out, or taken off the room, since the connection was made
setInterval(() => {
  for (const c of live.values()) {
    let who;
    try { who = enter(c.req); } catch { who = { status: 403 }; }
    if (who.status || who.name !== c.name) c.end(who.status === 401 ? 4401 : 4403);
  }
  for (const [name, r] of rooms) if (access.rooms !== false) if (r.hub.sessions.size || r.busy) r.idle = 0; else if ((r.idle += RECHECK) > 1000 * (r.used ? access.idle ?? 30 : 30)) { r.close(); rooms.delete(name); }
}, RECHECK).unref();
server.listen(process.env.PORT ?? 3000, () => console.log("ready"));
