// Research prototype: an app of server.html, index.html, state.js and access.js, as requests and sockets see it. Nothing here knows
// what it runs on: run/ has one host for each runtime, which gives it `Request`s and `Socket`s.
import { parseFragment } from "parse5";
import { compile } from "@wcstack/server-lite";
import { parseBindTextsForElement } from "@wcstack/state/parser";
import { RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
import { createStateHub } from "./dist/server.mjs";
import { sleep } from "./components/base.mjs";
import { readAccess } from "./single.mjs";

/** One connection, whatever carries it. What comes before anybody listens is kept until somebody does. */
export class Socket {
  #on = { message: [], close: [], error: [] };
  #early = [];
  #send; #close; #waiting;
  over = false;
  constructor({ send, close, waiting }) { [this.#send, this.#close, this.#waiting] = [send, close, waiting]; }
  get bufferedAmount() { return this.#waiting?.() ?? 0; }
  send(text) { if (!this.over) this.#send(text); }
  close(code = 1000) { if (this.over) return; try { this.#close(code); } finally { this.closed(); } }
  on(type, f) { this.#on[type].push(f); if (type === "message") for (const d of this.#early.splice(0)) f(d); }
  off(type, f) { this.#on[type] = this.#on[type].filter((x) => x !== f); }
  /** The host calls these two. */
  received(data) {
    if (this.over) return;
    if (this.#on.message.length) for (const f of this.#on.message) f(data);
    // (a page says a few words before its room is there, not a book)
    else if (this.#early.push(data) > 64) this.close(1008);
  }
  closed() { if (this.over) return; this.over = true; for (const f of this.#on.close) f(); }
}
class Full extends Error {}
/** An app without rooms (`rooms: false`): one, there from the start. No room can have this name (ROOM). */
const ONE = "no.rooms", ROOM = /^[\w-]{1,64}$/;
/**
 * Who `authenticate` or `begin` says it is: `{ user, expires? }`, or nobody. Anything else is a mistake of access.js, and lets nobody in: a promise
 * most of all, which is there for everybody.
 */
function known(name, s) {
  if (s === null || s === undefined || s === false) return null;
  if (typeof s.expires === "number" && !(s.expires > Date.now())) return null;
  if (typeof s === "object" && typeof s.then !== "function" && s.user !== null && typeof s.user === "object" && typeof s.user.then !== "function") return s;
  throw new Error(`access: ${name} gives { user, expires } or null, at once: it is not waited for`);
}
/** (the pages take more than the library's usual at once: build.mjs) */
const LOG = { warn: (text, ...more) => { if (!/over the default frame limit/.test(text)) console.warn(text, ...more); }, error: (...a) => console.error(...a) };
const TEXT = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
/** What a connection is told: sign in, no entry, come again (somewhere else, or later). */
const CODES = { 401: 4401, 403: 4403 };
export const AGAIN = 1012;

/**
 * `texts`: { server, index } of the two pages. `load(path)`: a module of the app. `passing`: who takes the disk away. `files`: path → `() => Response` of what a browser may have.
 * `hosts`: the names this site has; a request for another one is answered to nobody. `where`: what the host gives every component. `components`: the tags there are. `recheck`: ms between two looks at who is still let in.
 */
export async function createApp({ texts, load, files, components, where = {}, recheck = 1000, cores = true, passing = null, hosts = null }) {
  const tags = parseFragment(texts.server).childNodes.filter((n) => n.tagName).map((n) => {
    const { "data-wcs": text = "", ...attrs } = Object.fromEntries(n.attrs.map((a) => [a.name, a.value]));
    const C = Object.hasOwn(components, n.tagName) ? components[n.tagName] : undefined;
    return { tag: n.tagName, text, attrs, C: C?.of?.(attrs) ?? C };
  });
  const OWN = ["wcs-state", "wcs-server-access"], one = (tag) => { const all = tags.filter((n) => n.tag === tag); return all.length === 1 && all[0].attrs.src ? all[0].attrs : null; };
  const src = one("wcs-state")?.src, rules = one("wcs-server-access");
  if (!src) throw new Error("server.html: one <wcs-state src>");
  if (!rules) throw new Error("server.html: one <wcs-server-access src>: what can come in, from whom");
  const definition = await load(src), access = readAccess(await load(rules.src));
  if (!access.authenticate || (access.rooms !== false && !access.connect) || !access.shape) throw new Error("access: authenticate, connect and shape are needed");
  for (const k of ["authenticate", "connect", "begin"]) if (access[k]?.constructor.name === "AsyncFunction") throw new Error(`access: ${k} answers at once: it is not waited for (no async)`);
  // (somebody without a cookie comes sooner or later: a key that is missing, or a promise, is seen now)
  known("authenticate", access.authenticate(new Request("http://localhost/")));
  const [, head, body, tail] = texts.index.match(/^([\s\S]*<body[^>]*>)([\s\S]*)(<\/body>[\s\S]*)$/);

  // (an attribute nobody reads is a mistake: a `readonly` misspelt would be a file anyone writes)
  for (const { tag, attrs, C } of tags) {
    const names = tag === "wcs-state" ? ["src"] : tag === "wcs-server-access" ? ["src", "instances", "unsaved"] : C?.attributes;
    if (!names) throw new Error(`server.html: <${tag}> is not a server component${typeof C === "string" ? ` here: ${C}` : ""}`);
    for (const a of Object.keys(attrs)) if (!names.includes(a)) throw new Error(`server.html: <${tag}> has no "${a}"`);
  }
  const parts = tags.filter((n) => !OWN.includes(n.tag));
  const bindings = (text) => parseBindTextsForElement(text);
  /** Property → path of a component's `data-wcs`. */
  const mapOf = ({ tag, text }) => Object.fromEntries(bindings(text).map((b) => {
    if (b.inFilters.length || b.outFilters.length || b.propModifiers.length) throw new Error(`<${tag}>: filters and modifiers are not read here`);
    return [b.propName, b.statePathName];
  }));
  // the addresses components answer at: known before any room is, and asked for only by those who may enter one
  const doors = new Set(), routes = new Map();
  for (const { tag, attrs, C } of parts) {
    const at = C.door, url = at && attrs[at];
    if (!at || url === undefined) continue;
    if (!/^\/[\w-]+$/.test(url) || url === "/wcs-state" || url === "/wcs-health" || doors.has(url)) throw new Error(`<${tag} ${at}="${url}">: an address of its own, like /files`);
    doors.add(url);
  }
  // several servers may have this app at once: what only one of them would know is a mistake, and is seen now
  if (!["one", undefined].includes(rules.instances)) throw new Error(`<wcs-server-access instances="${rules.instances}">: only "one"`);
  const many = rules.instances !== "one" && parts.some((n) => n.C.many);
  for (const { tag, attrs, C } of parts) {
    const local = typeof C.local === "function" ? C.local(attrs) : C.local, other = !many ? null : C.alone ?? (local ? "a store in the database" : null);
    // (nor does a cloud's container keep what is written in it)
    if (local && passing) throw new Error(`server.html: <${tag}>: ${passing} throws the disk away with the container: a store in a database, or DATA_STAYS=1 when data/ is a disk of its own that one server has`);
    if (other) throw new Error(`server.html: <${tag}>: with a database several servers may run this app, and each would have its own: ${other}, or <wcs-server-access instances="one">`);
  }

  // a mistake in the markup is seen at the start, not when somebody enters the first room: the page is compiled, and each component bound, once for nobody
  const trial = createStateHub(definition, { access });
  try { compile(body, { states: { [src]: trial.current() } }); } catch (e) { throw new Error(`index.html: ${e.message}`, { cause: e }); }
  for (const n of parts) {
    n.map = mapOf(n);
    class Trial extends EventTarget { static wcBindable = n.C.wcBindable; static tables = n.C.tables; static stores = n.C.stores; }
    try { trial.bind(new Trial(), n.map); } catch (e) { throw new Error(`server.html: <${n.tag} data-wcs="${n.text}">: ${e.message}`, { cause: e }); }
    const [list] = Object.keys(n.C.tables ?? {}).map((p) => n.map[p]).filter(Boolean);
    n.empty = (field) => !list || trial.empty(`${list}.*.${field}`);
  }
  const loose = createStateHub(definition, { access }).loose(parts.flatMap((n) => bindings(n.text).filter((b) => n.C.wcBindable?.properties.some((p) => p.name === b.propName)).map((b) => b.statePathName))), alone = access.rooms === false, wide = { ...where, access, room: alone ? null : "room" };
  for (const { map, attrs, C } of parts) C.check?.(attrs, wide, (core) => createStateHub(definition, { access }).bind(core, map));
  // (a value that is gone when everybody has left is said to be one)
  const passes = (rules.unsaved ?? "").split(",").map((p) => p.trim()).filter(Boolean), lost = loose.find((p) => !passes.includes(p)), idle = passes.find((p) => !loose.includes(p));
  if (idle) throw new Error(`<wcs-server-access unsaved="${idle}">: it is not a shared path that nothing keeps`);
  if (lost && !many) throw new Error(`server.html: "${lost}" is shared and nothing keeps it: it would be gone when everybody has left. Bind it to a store, or <wcs-server-access unsaved="${lost}">`);
  if (cores) for (const { attrs, C, empty } of parts) await C.start?.(attrs, { ...wide, empty });
  if (many && loose.length) throw new Error(`"${loose[0]}" is shared and no database has it: with several servers each would have its own. Bind it, or <wcs-server-access instances="one">`);
  /** What the state starts with at a path. */
  const first = (path) => path.split(".").reduce((v, k) => v?.[k], definition);

  /** One state, its components and its page per room. Made for the first person let in, closed a while after the last left. */
  const rooms = new Map(), coming = new Map();
  /**
   * Rooms nobody is in and nothing was changed in, the one left the longest first: all there is of them is in the stores, so only a few
   * are kept for whoever comes back. (Who only looks, or makes up a cookie for each request, makes one each time.)
   */
  const spare = new Map(), SPARE = 100;
  const empty = (r) => !r.hub.sessions.size && !r.busy && !r.hub.saving();
  function drop(name, r) { rooms.delete(name); spare.delete(name); r.close(); }
  /** Somebody left it. */
  function left(name, r) {
    r.busy--;
    if (alone || rooms.get(name) !== r || r.hub.wrote || !empty(r)) return;
    spare.delete(name);
    spare.set(name, r);
    for (const [n, x] of spare) { if (spare.size <= SPARE) break; if (!x.hub.wrote && empty(x)) drop(n, x); else spare.delete(n); }
  }
  let ended = false;
  /**
   * The clocks of an app with rooms: one each for all of them. When it is due every room has its turn, those too that nobody is in and only
   * the stores know of. (A host that sleeps gives `where.timer`, and has a clock for each room.)
   */
  const clocks = new Map();
  if (cores && !alone && !where.timer) for (const { attrs, C, map } of parts) if (C.clock) { const { key, next } = C.clock(attrs, map); clocks.set(key, { next, stop: null, busy: false }); }
  async function round(key) {
    const names = new Set(rooms.keys());
    for (const { C, attrs } of parts) if (C.rooms) for (const n of await C.rooms(attrs, wide)) if (ROOM.test(n)) names.add(n);
    for (const name of names) {
      if (ended) return;
      const there = rooms.has(name);
      try {
        const r = await room(name);
        r.busy++;
        try { for (const [k, fire] of r.fires) if (k === key) await fire(); } finally { left(name, r); }
        // (it was opened for this only, and what is saved is saved)
        if (!there && rooms.get(name) === r && empty(r)) drop(name, r);
      } catch (e) { console.error(`${key}, room ${name}: ${e instanceof Full ? "no more rooms at once" : e.message}`); }
    }
  }
  function run(key, c) {
    c.stop = sleep(c.next(), () => {
      run(key, c);
      // (one that takes longer than the time between two is not done twice at once)
      if (c.busy) return;
      c.busy = true;
      round(key).catch((e) => console.error(e)).finally(() => { c.busy = false; });
    });
  }
  async function make(name) {
    const hub = createStateHub(definition, { access }), all = [], opened = new Map(), fires = [], close = () => { for (const [c, off] of all) { off?.(); c.close?.(); } };
    try {
      for (const { map, attrs, C, empty } of parts) {
        const core = new C(attrs, { ...where, ...(clocks.size ? { timer: (key, _next, fire) => { fires.push([key, fire]); } } : {}), empty, routes, access, room: name === ONE ? null : name, hub, bound: map, first }), entry = [core, null, map];
        if (C.door && attrs[C.door]) opened.set(attrs[C.door], core);
        all.push(entry);
      }
      // (what is kept somewhere else is read first, all at once)
      await Promise.all(all.map(([c]) => c.ready));
      for (const e of all) e[1] = hub.bind(e[0], e[2]);
      // (what the components have said so far, they say again)
      hub.wrote = false;
      return { hub, page: compile(body, { states: { [src]: await hub.current() } }), fires, seen: 0, visited() { if (Date.now() - this.seen > 60_000) { this.seen = Date.now(); for (const [c] of all) c.visited?.(); } }, idle: 0, busy: 0, opened, close };
    } catch (e) { close(); throw e; }
  }
  function room(name) {
    const r = rooms.get(name);
    if (r) { r.idle = 0; spare.delete(name); return r; }
    let p = coming.get(name);
    if (p) return p;
    if (rooms.size + coming.size >= (access.most ?? Infinity)) {
      // (the one left the longest, of those nobody is in, nor about to be)
      const [old] = [...rooms].filter(([, x]) => empty(x)).sort((a, b) => b[1].idle - a[1].idle);
      if (!old) throw new Full();
      drop(...old);
    }
    p = make(name).then((r) => { if (ended) { r.close(); throw new Full(); } rooms.set(name, r); return r; }).finally(() => coming.delete(name));
    coming.set(name, p);
    return p;
  }
  if (cores && alone) await room(ONE);
  for (const [key, c] of clocks) run(key, c);

  const paramsOf = (req) => new URL(req.url).searchParams;
  /** The room of a person already let in, or null. */
  const nameFor = (s, req) => { if (alone) return ONE; const name = access.connect(s.user, paramsOf(req)); return typeof name === "string" && ROOM.test(name) ? name : null; };
  /** The person and the room of a request: the page's and the WebSocket's alike. `status`: why not. */
  function enter(req) {
    const s = known("authenticate", access.authenticate(req));
    if (!s) return { status: 401 };
    const name = nameFor(s, req);
    return name ? { ...s, name } : { status: 403 };
  }
  /** Who asks for this, where that matters: null for what is the same for everybody. */
  function who(req) {
    const { pathname } = new URL(req.url), door = /^(\/[\w-]+)(?:\/[^/]+)?$/.exec(pathname)?.[1];
    if (pathname === "/wcs-state" || doors.has(door)) return enter(req);
    if (pathname !== "/") return null;
    if (!access.begin) return enter(req);
    const { cookie, ...s } = known("begin", access.begin(req));
    return { ...s, cookie, name: nameFor(s, req) };
  }
  /** Whether this site is meant. (Any name can be made to lead here: a page of that name would then be this very site to the browser.) */
  const named = (req) => { try { return !hosts || hosts.has(new URL(`http://${req.headers.get("host") ?? new URL(req.url).host}`).hostname); } catch { return false; } };
  const failed = (e) => { if (e instanceof Full) return new Response(null, { status: 503 }); console.error(e); return new Response(null, { status: 500 }); };
  /** `w`: what `who(req)` said (a host may ask it somewhere else). */
  async function serve(req, w = who(req)) {
    try {
      const { pathname, search } = new URL(req.url);
      if (pathname === "/wcs-health") return new Response(ended ? "ending" : "ok", { status: ended ? 503 : 200, headers: TEXT });
      if (!named(req)) return new Response("not a name of this site (HOSTS)", { status: 421, headers: TEXT });
      if (routes.has(pathname)) return await routes.get(pathname)(req);
      const [, door, id = null] = /^(\/[\w-]+)(?:\/([^/]+))?$/.exec(pathname) ?? [];
      if (doors.has(door)) {
        if (w.status) {
          // (a sender that is cut off is not told: what is short is let in and thrown away)
          const n = req.headers.get("content-length");
          if (n !== null && +n <= 1 << 20 && req.body) try { for await (const _ of req.body); } catch { /* it left */ }
          return new Response(null, { status: w.status, headers: { "cache-control": "no-store" } });
        }
        let key;
        try { key = id === null ? null : decodeURIComponent(id); } catch { return new Response(null, { status: 404 }); }
        const r = await room(w.name);
        r.visited();
        r.busy++;
        try { return await r.opened.get(door).handle(req, { user: w.user, id: key }); } finally { left(w.name, r); }
      }
      if (pathname === "/") {
        if (w.status || !w.name) return new Response(w.status === 401 ? "サインインが必要です" : "この部屋には入れません", { status: w.status ?? 403, headers: TEXT });
        const r = await room(w.name);
        r.visited();
        r.busy++;
        try {
          return new Response(head + (await r.hub.draw(w.user, { search }, () => r.page.render({}))) + tail, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...(w.cookie ? { "set-cookie": w.cookie } : {}) } });
        } finally { left(w.name, r); }
      }
      const file = files.get(pathname);
      return file ? await file() : new Response(null, { status: 404 });
    } catch (e) { return failed(e); }
  }
  /** Whether a page of this very site asks for the connection. */
  const sameSite = (req) => { try { return named(req) && new URL(req.url).pathname === "/wcs-state" && new URL(req.headers.get("origin")).host === req.headers.get("host"); } catch { return false; } };
  const live = new Map();
  async function connect(req, socket, w) {
    try { w ??= enter(req); } catch (e) { console.error(e); return socket.close(1011); }
    // (after the handshake: a page cannot read the status of a refused one)
    if (w.status) return socket.close(CODES[w.status]);
    let r;
    try { r = await room(w.name); } catch (e) { if (!(e instanceof Full)) console.error(e); return socket.close(1013); }
    if (socket.over) return;
    if (ended) return socket.close(AGAIN);
    const s = r.hub.session(w.user);
    r.visited();
    r.busy++;
    live.set(socket, { req, name: w.name, s, end: (code) => { s.close(true); socket.close(code); } });
    socket.on("close", () => { live.delete(socket); s.close(); left(w.name, r); });
    new RemoteShellProxy(s, new WebSocketServerTransport(socket, { logger: LOG }));
  }
  /** Who signed out, or was taken off the room, since the connection was made goes, and who may do something else now is known as such; and rooms nobody is in. */
  function look() {
    for (const c of live.values()) {
      let w;
      try { w = enter(c.req); } catch { w = { status: 403 }; }
      if (w.status || w.name !== c.name) c.end(CODES[w.status] ?? 4403);
      // (somebody else's cookie by now: the page is to begin anew)
      else if (w.user.id !== c.s.user.id) c.end(4401);
      else c.s.renew(w.user);
    }
    if (!alone) for (const [name, r] of rooms) if (!empty(r)) r.idle = 0; else if ((r.idle += recheck) > 1000 * (r.hub.wrote ? access.idle ?? 30 : 30)) drop(name, r);
  }
  let timer = null;
  const watch = (on) => { if (on && !timer && !ended) { if (live.size) look(); timer = setInterval(look, recheck); timer?.unref?.(); } else if (!on) { clearInterval(timer); timer = null; } };
  if (cores) watch(true);
  /**
   * The server stops: nothing new comes in, what is being saved is, and the pages are told to come again; they find another server, or
   * this one started anew. (Not all in one moment.)
   */
  async function end(within = 8000) {
    if (ended) return;
    ended = true;
    watch(false);
    for (const c of clocks.values()) c.stop?.();
    const until = Date.now() + within, all = [...live.values()], gap = Math.min(20, 2000 / (all.length || 1));
    let last = 0;
    for (const [i, c] of all.entries()) { if (i * gap - last > 20) { last = i * gap; await new Promise((ok) => setTimeout(ok, 20)); } c.end(AGAIN); }
    while (Date.now() < until && [...rooms.values()].some((r) => r.busy || r.hub.saving())) await new Promise((ok) => setTimeout(ok, 20));
    for (const r of rooms.values()) r.close();
    rooms.clear();
    spare.clear();
    for (const { C } of parts) await C.end?.();
  }
  return { who, serve, connect, sameSite, end, room, watch, live, rooms, loose, alone: alone && ONE };
}
