// Research prototype: the part that is to be a package of its own (`@wcstack/sync`): a state of the server's, who may enter it, and the pages connected
// to it. It knows no server.html, no database and no runtime: an app gives it functions to load and save with, and its own server gives it `Request`s and
// `Socket`s. What must not be forgotten is asked for here (a shape, a store for each shared path, the site a socket comes from), not in what is built on it.
import { RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
import { createStateHub } from "./dist/server.mjs";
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
/** The usual WebSocket of Node.js (`ws`), as a Socket. */
export function fromWs(ws) {
  const s = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.bufferedAmount });
  ws.on("message", (d) => s.received(d)).on("close", () => s.closed()).on("error", () => s.closed());
  return s;
}
export class Full extends Error {}
/** An app without rooms (`rooms: false`): one, there from the start. No room can have this name (ROOM). */
const ONE = "no.rooms";
/** What a room may be called. */
export const ROOM = /^[\w-]{1,64}$/;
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
/** What a connection is told: sign in, no entry, come again (somewhere else, or later). */
const CODES = { 401: 4401, 403: 4403 };
export const AGAIN = 1012;

const read = new WeakSet();
/** The rules as they are asked: a rule nobody reads, or one that cannot hold, is no rule, and stops the start. */
export function accessOf(rules) {
  if (read.has(rules)) return rules;
  const access = readAccess(rules);
  if (!access.authenticate || (access.rooms !== false && !access.connect) || !access.shape) throw new Error("access: authenticate, connect and shape are needed");
  for (const k of ["authenticate", "connect", "begin"]) if (access[k]?.constructor.name === "AsyncFunction") throw new Error(`access: ${k} answers at once: it is not waited for (no async)`);
  // (somebody without a cookie comes sooner or later: a key that is missing, or a promise, is seen now)
  known("authenticate", access.authenticate(new Request("http://localhost/")));
  read.add(access);
  return access;
}
const declare = (name) => ({ protocol: "wc-bindable", version: 1, properties: [{ name, event: `wcs-sync:${name}` }] });
/** What a store says of a change it does not take: to the one who asked for it. */
export const refuse = (reason) => Object.assign(new Error(reason), { reason });
/** ... that is no longer as it was read: the change is done again on top of what is there. */
export const stale = () => Object.assign(new Error("stale"), { stale: true });
/** `{ load(room), save(value | { put, del }, room) }`, or `{ find, get, save }` for a list of `$remote.windows`: an app's own functions, as a Core the hub can keep a path with. */
const needs = (path, s, table) => { for (const f of table ? ["find", "get", "save"] : ["load", "save"]) if (typeof s?.[f] !== "function") throw new Error(`stores: "${path}" needs ${f}()`); };
class Whole extends EventTarget {
  static wcBindable = declare("value");
  static stores = { value: "save" };
  constructor(own, room) { super(); [this.own, this.room] = [own, room]; }
  async read() { this.value = await this.own.load(this.room); }
  async changed() { await this.read(); this.dispatchEvent(new CustomEvent("wcs-sync:value", { detail: this.value })); }
  async save(v) {
    try { await this.own.save(v, this.room); } catch (e) { if (e?.stale === true) { await this.read(); throw Object.assign(stale(), { value: this.value }); } throw e; }
    this.value = v;
  }
}
class Rows extends EventTarget {
  static wcBindable = declare("rows");
  static tables = { rows: { save: "save", ordered: true } };
  constructor(own, room, key) { super(); [this.own, this.room, this.key] = [own, room, key]; }
  async read() { this.rows = await this.own.load(this.room); }
  async changed() { await this.read(); this.dispatchEvent(new CustomEvent("wcs-sync:rows", { detail: this.rows })); }
  async save(changes) {
    try { await this.own.save(changes, this.room); } catch (e) { if (e?.stale === true) { await this.read(); throw Object.assign(stale(), { value: this.rows }); } throw e; }
    const by = new Map(this.rows.map((r) => [r[this.key], r]));
    for (const { key } of changes.del) by.delete(key);
    for (const { row } of changes.put) by.set(row[this.key], row);
    this.rows = [...by.values()];
  }
}
class Table extends EventTarget {
  static wcBindable = declare("rows");
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  constructor(own, room) { super(); [this.own, this.room] = [own, room]; }
  async read() {}
  async changed() { this.dispatchEvent(new CustomEvent("wcs-sync:rows")); }
  find(query, total) { return this.own.find(query, total, this.room); }
  get(keys) { return this.own.get(keys, this.room); }
  save(changes) { return this.own.save(changes, this.room); }
}

/**
 * `state`: the page's own state file. `access`: what can come in, and from whom. `stores`: path → functions of the app (above); `unsaved`: shared paths that
 * may be gone when everybody has left. `hosts`: the names this site has; another one is answered to nobody. `recheck`: ms between two looks at who is still let in.
 *
 * What is built on this gives `open(hub, room)` instead of `stores`: it binds what it has, and gives `{ close(), … }`, which is the room's (`kept`: the paths it keeps).
 */
export async function createSync({ state: definition, access: rules, stores = {}, unsaved = [], kept = [], hosts = null, recheck = 1000, cores = true, open = null }) {
  const access = accessOf(rules);
  const alone = access.rooms === false, trial = createStateHub(definition, { access }), own = [];
  for (const [path, s] of Object.entries(stores)) {
    const table = trial.isTable(path), key = definition.$listKeys?.[path];
    needs(path, s, table);
    const make = (room) => (table ? new Table(s, room) : key ? new Rows(s, room, key) : new Whole(s, room)), map = { [table || key ? "rows" : "value"]: path };
    trial.bind(Object.assign(make(null), table || key ? { rows: [] } : {}), map);
    own.push({ path, make, map });
  }
  // (a value that is gone when everybody has left is said to be one)
  const loose = createStateHub(definition, { access }).loose([...own.map((o) => o.path), ...kept]), lost = loose.find((p) => !unsaved.includes(p)), idle = unsaved.find((p) => !loose.includes(p));
  if (idle) throw new Error(`unsaved: "${idle}" is not a shared path that nothing keeps`);
  if (lost) throw new Error(`"${lost}" is shared and nothing keeps it: it would be gone when everybody has left. Give it a store, or name it in unsaved`);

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
  async function make(name) {
    const hub = createStateHub(definition, { access }), room = name === ONE ? null : name, cores = new Map(), off = [];
    let more = null;
    const close = () => { for (const f of off) f(); more?.close?.(); };
    try {
      for (const { path, make } of own) cores.set(path, make(room));
      // (what is kept somewhere else is read first, all at once)
      await Promise.all([...cores.values()].map((c) => c.read()));
      for (const { path, map } of own) off.push(hub.bind(cores.get(path), map));
      more = await open?.(hub, room);
      // (what the stores have said so far, they say again)
      hub.wrote = false;
      return { ...more, hub, cores, seen: 0, visited() { if (Date.now() - this.seen > 60_000) { this.seen = Date.now(); more?.visited?.(); } }, idle: 0, busy: 0, close };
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
  /** `fn` with the room, which is not closed meanwhile. `visit`: somebody is there (a clock is no visitor); `brief`: it goes at once if it was opened for this only. */
  async function use(name, fn, { visit = true, brief = false } = {}) {
    const there = rooms.has(name), r = await room(name);
    if (visit) r.visited();
    r.busy++;
    try { return await fn(r); } finally { left(name, r); if (brief && !there && rooms.get(name) === r && empty(r)) drop(name, r); }
  }
  /** Another program changed what `path` has: the pages are sent it. (`room`: null for an app without rooms.) */
  const changed = async (path, name = null) => { const r = rooms.get(name ?? ONE); if (r) await r.cores.get(path).changed(); };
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
  /** ... of a page: with `mode: "single"` a browser that comes for the first time is given its `cookie`. */
  function begin(req) {
    if (!access.begin) return enter(req);
    const { cookie, ...s } = known("begin", access.begin(req));
    return { ...s, cookie, name: nameFor(s, req) };
  }
  /** Whether this site is meant. (Any name can be made to lead here: a page of that name would then be this very site to the browser.) */
  const named = (req) => { try { return !hosts || hosts.has(new URL(`http://${req.headers.get("host") ?? new URL(req.url).host}`).hostname); } catch { return false; } };
  /** Whether a page of this very site asks for the connection. */
  const allowed = (req) => { try { return named(req) && new URL(req.headers.get("origin")).host === req.headers.get("host"); } catch { return false; } };
  const live = new Map();
  async function connect(req, socket, w) {
    // (asked here too: a server that forgot to ask lets nobody in from another site)
    if (!allowed(req)) return socket.close(1008);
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
    const until = Date.now() + within, all = [...live.values()], gap = Math.min(20, 2000 / (all.length || 1));
    let last = 0;
    for (const [i, c] of all.entries()) { if (i * gap - last > 20) { last = i * gap; await new Promise((ok) => setTimeout(ok, 20)); } c.end(AGAIN); }
    while (Date.now() < until && [...rooms.values()].some((r) => r.busy || r.hub.saving())) await new Promise((ok) => setTimeout(ok, 20));
    for (const r of rooms.values()) r.close();
    rooms.clear();
    spare.clear();
  }
  if (cores && alone) await room(ONE);
  return { access, enter, nameFor, begin, named, allowed, connect, use, room, changed, end, watch, live, rooms, loose, alone: alone && ONE, get ended() { return ended; } };
}
