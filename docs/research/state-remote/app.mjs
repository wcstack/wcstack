// Research prototype: an app of server.html, index.html, state.js and access.js, as requests and sockets see it. Nothing here knows
// what it runs on: run/ has one host for each runtime, which gives it `Request`s and `Socket`s.
import { parseFragment } from "parse5";
import { compile } from "@wcstack/server-lite";
import { parseBindTextsForElement } from "@wcstack/state/parser";
import { createStateHub } from "./dist/server.mjs";
import { sleep } from "./components/base.mjs";
import { accessOf, createSync, Full, ROOM } from "./sync.mjs";
export { AGAIN, Socket } from "./sync.mjs";

const TEXT = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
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
  const definition = await load(src), access = accessOf(await load(rules.src));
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
  const kept = parts.flatMap((n) => bindings(n.text).filter((b) => n.C.wcBindable?.properties.some((p) => p.name === b.propName)).map((b) => b.statePathName)), loose = createStateHub(definition, { access }).loose(kept), alone = access.rooms === false, wide = { ...where, access, room: alone ? null : "room" };
  for (const { map, attrs, C } of parts) C.check?.(attrs, wide, (core) => createStateHub(definition, { access }).bind(core, map));
  // (a value that is gone when everybody has left is said to be one)
  const passes = (rules.unsaved ?? "").split(",").map((p) => p.trim()).filter(Boolean), lost = loose.find((p) => !passes.includes(p)), idle = passes.find((p) => !loose.includes(p));
  if (idle) throw new Error(`<wcs-server-access unsaved="${idle}">: it is not a shared path that nothing keeps`);
  if (lost && !many) throw new Error(`server.html: "${lost}" is shared and nothing keeps it: it would be gone when everybody has left. Bind it to a store, or <wcs-server-access unsaved="${lost}">`);
  if (cores) for (const { attrs, C, empty } of parts) await C.start?.(attrs, { ...wide, empty });
  if (many && loose.length) throw new Error(`"${loose[0]}" is shared and no database has it: with several servers each would have its own. Bind it, or <wcs-server-access instances="one">`);
  /** What the state starts with at a path. */
  const first = (path) => path.split(".").reduce((v, k) => v?.[k], definition);

  /**
   * The clocks of an app with rooms: one each for all of them. When it is due every room has its turn, those too that nobody is in and only
   * the stores know of. (A host that sleeps gives `where.timer`, and has a clock for each room.)
   */
  const clocks = new Map();
  if (cores && !alone && !where.timer) for (const { attrs, C, map } of parts) if (C.clock) { const { key, next } = C.clock(attrs, map); clocks.set(key, { next, stop: null, busy: false }); }
  async function round(key) {
    const names = new Set(sync.rooms.keys());
    for (const { C, attrs } of parts) if (C.rooms) for (const n of await C.rooms(attrs, wide)) if (ROOM.test(n)) names.add(n);
    for (const name of names) {
      if (sync.ended) return;
      // (a clock is no visitor; and a room that was opened for this only goes at once)
      try {
        await sync.use(name, async (r) => { for (const [k, fire] of r.fires) if (k === key) await fire(); }, { visit: false, brief: true });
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
  /** The components of a room (null: an app without rooms), and its page. */
  async function open(hub, room) {
    const all = [], opened = new Map(), fires = [], close = () => { for (const [c, off] of all) { off?.(); c.close?.(); } };
    try {
      for (const { map, attrs, C, empty } of parts) {
        const core = new C(attrs, { ...where, ...(clocks.size ? { timer: (key, _next, fire) => { fires.push([key, fire]); } } : {}), empty, routes, access, room, hub, bound: map, first }), entry = [core, null, map];
        if (C.door && attrs[C.door]) opened.set(attrs[C.door], core);
        all.push(entry);
      }
      // (what is kept somewhere else is read first, all at once)
      await Promise.all(all.map(([c]) => c.ready));
      for (const e of all) e[1] = hub.bind(e[0], e[2]);
      return { page: compile(body, { states: { [src]: await hub.current() } }), fires, opened, visited() { for (const [c] of all) c.visited?.(); }, close };
    } catch (e) { close(); throw e; }
  }
  const sync = await createSync({ state: definition, access, unsaved: loose, kept, hosts, recheck, cores, open });
  for (const [key, c] of clocks) run(key, c);

  /** Who asks for this, where that matters: null for what is the same for everybody. */
  function who(req) {
    const { pathname } = new URL(req.url), door = /^(\/[\w-]+)(?:\/[^/]+)?$/.exec(pathname)?.[1];
    if (pathname === "/wcs-state" || doors.has(door)) return sync.enter(req);
    return pathname === "/" ? sync.begin(req) : null;
  }
  const failed = (e) => { if (e instanceof Full) return new Response(null, { status: 503 }); console.error(e); return new Response(null, { status: 500 }); };
  /** `w`: what `who(req)` said (a host may ask it somewhere else). */
  async function serve(req, w = who(req)) {
    try {
      const { pathname, search } = new URL(req.url);
      if (pathname === "/wcs-health") return new Response(sync.ended ? "ending" : "ok", { status: sync.ended ? 503 : 200, headers: TEXT });
      if (!sync.named(req)) return new Response("not a name of this site (HOSTS)", { status: 421, headers: TEXT });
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
        return await sync.use(w.name, (r) => r.opened.get(door).handle(req, { user: w.user, id: key }));
      }
      if (pathname === "/") {
        if (w.status || !w.name) return new Response(w.status === 401 ? "サインインが必要です" : "この部屋には入れません", { status: w.status ?? 403, headers: TEXT });
        return await sync.use(w.name, async (r) => new Response(head + (await r.hub.draw(w.user, { search }, () => r.page.render({}))) + tail, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...(w.cookie ? { "set-cookie": w.cookie } : {}) } }));
      }
      const file = files.get(pathname);
      return file ? await file() : new Response(null, { status: 404 });
    } catch (e) { return failed(e); }
  }
  /** Whether a page of this very site asks for the connection. */
  const sameSite = (req) => new URL(req.url).pathname === "/wcs-state" && sync.allowed(req);
  /** The server stops: no clock goes on, what is being saved is, and the pages are told to come again. */
  async function end(within) {
    for (const c of clocks.values()) c.stop?.();
    await sync.end(within);
    for (const { C } of parts) await C.end?.();
  }
  const { connect, room, watch, live, rooms } = sync;
  return { who, serve, connect, sameSite, end, room, watch, live, rooms, loose, alone: sync.alone };
}
