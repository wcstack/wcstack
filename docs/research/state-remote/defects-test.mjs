// `npm run test:defects` after a build (with `DATABASE_URL=…` the ones of PostgreSQL too; it drops the tables it uses): what the review of
// 2026-12-31 found, each as it was found. No browser: the page's half of the engine runs here.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
process.env.SESSION_KEY = "a key for the tests, long enough.";
process.env.PG_BEAT ??= "300";
process.env.RECHECK = "30";
process.env.UPLOADS_STILL = "300";
globalThis.document ??= {};
const HERE = fileURLToPath(new URL(".", import.meta.url)), S = fileURLToPath(new URL("../../../packages/state/", import.meta.url)), T = mkdtempSync(join(tmpdir(), "defects-"));
const J = JSON.stringify, nap = (ms) => new Promise((ok) => setTimeout(ok, ms)), said = [], log = console.error;
console.error = (...a) => said.push(a.map((x) => x?.message ?? String(x)).join(" "));
let bad = 0;
const ok = (name, v, ...more) => { if (!v) { bad++; process.exitCode = 1; } console.log(v ? "ok  " : "FAIL", name, ...(v ? [] : more.map((x) => J(x)))); };
const until = async (f, n = 200) => { for (let i = 0; i < n; i++) { if (await f()) return true; await nap(10); } return false; };
const fails = async (f) => { try { await f(); return null; } catch (e) { return e.message; } };

// the page's half, for this process
await createRequire(S)("esbuild").build({ bundle: true, format: "esm", target: "es2022", platform: "node", absWorkingDir: S, outfile: join(T, "page.mjs"), stdin: { resolveDir: S, loader: "ts", contents: `
import { copyState } from "./src/copy"; import { Engine } from "./src/engine"; import { DirtyStrategy } from "./src/strategy/dirty"; import { hooks, installFeatures } from "./src/hooks";
import { listKeys } from "./src/features/list-keys"; import { recursion } from "./src/features/recursion"; import { temporal } from "./src/features/temporal"; import { remote, installRemote } from "./src/features/remote";
installFeatures([temporal, listKeys, recursion, remote]);
export { installRemote };
export function page(def: any) { const e = new Engine(copyState(def), new DirtyStrategy()); hooks.element!(e as any, "mounting" as any); hooks.element!(e as any, "connected" as any); return { s: e.proxy as any, drain: () => e.drain(), stop: () => hooks.element!(e as any, "disconnected" as any) }; }` } });
const { page, installRemote } = await import(pathToFileURL(join(T, "page.mjs")).href), { createStateHub } = await import("./dist/server.mjs");
/** The network: `hub` is the server, `lag` ms each way, and a link can be cut with what is on its way. */
const wire = { hub: null, links: [], lag: 1 };
installRemote((_url, _decl, onPatch, onClose) => {
  const s = wire.hub.session({ id: "u" }), waits = new Set(), link = { over: false, cut(code = 1006) { if (link.over) return; link.over = true; s.close(); for (const no of waits) no(new Error("closed")); setTimeout(() => onClose(code)); } };
  let up = Promise.resolve(), down = Promise.resolve();
  const back = (f) => { down = down.then(() => nap(wire.lag)).then(() => { if (!link.over) f(); }); };
  s.addEventListener("wcs-state:patch", (e) => { const t = J(e.detail); back(() => onPatch(JSON.parse(t))); });
  wire.links.push(link);
  return { close() { link.over = true; s.close(); }, invoke: (name, ...args) => new Promise((yes, no) => {
    waits.add(no);
    const t = J(args), end = (f) => back(() => { waits.delete(no); f(); });
    up = up.then(() => nap(wire.lag)).then(() => { if (!link.over) Promise.resolve().then(() => s[name](...JSON.parse(t))).then((v) => { const j = J(v ?? null); end(() => yes(JSON.parse(j))); }, (e) => end(() => no(new Error(e.message)))); });
  }) };
});
/** A table saved row by row. */
class Rows extends EventTarget {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "rows", event: "rows", getter: (e) => e.target.rows }], inputs: [{ name: "rows" }] };
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  constructor(disk, no = () => false) { super(); this.disk = disk; this.no = no; }
  get rows() { return structuredClone([...this.disk.values()]); }
  get(keys) { return keys.flatMap((k) => (this.disk.has(k) ? [structuredClone(this.disk.get(k))] : [])); }
  async find({ where, limit }, total) { await nap(1); if (this.away) throw new Error("the connection is lost"); const all = this.rows.filter((r) => where.every(([f, , v]) => r[f] === v)); return { rows: all.slice(0, limit), total: total ? all.length : null }; }
  async save({ put, del }) {
    await nap(this.slow ?? 0);
    if (this.no(put)) throw Object.assign(new Error("no"), { reason: "constraint" });
    for (const p of put) if (J(this.disk.get(p.row.id)) !== J(p.was)) throw { stale: true };
    for (const d of del) this.disk.delete(d.key);
    for (const p of put) this.disk.set(p.row.id, structuredClone(p.row));
  }
}
const definition = () => ({ $remote: { paths: ["items", "note"], status: "sync" }, $listKeys: { items: "id" }, items: [], note: "", sync: null });
const access = { shape: (t) => ({ items: t.list({ id: t.text(20), text: t.text(40) }, 99), note: t.text(40) }), write: ["items", "note"] };
const serve = (disk, no) => { const h = createStateHub(definition(), { access }), c = new Rows(disk, no); h.bind(c, { rows: "items" }); return Object.assign(h, { c }); };
const three = () => new Map(["a", "b", "c"].map((id) => [id, { id, text: id }])), ids = (rows) => rows.map((r) => r.id).join("");

{ // a change whose answer is lost with the server
  const disk = three(); wire.hub = serve(disk);
  const p = page(definition()), q = page(definition()); await nap(20);
  wire.lag = 15; p.s["items.0.text"] = "p's"; p.s.items = p.s.items.concat({ id: "d", text: "new" }); p.drain();
  await until(() => disk.has("d")); wire.links[0].cut(); wire.lag = 1; await nap(40);
  q.s["items.0.text"] = "q's, newer"; q.drain(); await until(() => disk.get("a").text.startsWith("q"));
  wire.hub = serve(disk); for (const l of wire.links) l.cut();
  await until(() => p.s.sync.state === "live" && p.s.sync.pending === 0, 300); await nap(50);
  ok("saved, its answer lost, the server started anew: what somebody wrote since stays, and nothing is there twice", disk.get("a").text === "q's, newer" && ids([...disk.values()]) === "abcd" && p.s.items[0].text === "q's, newer" && ids(p.s.items) === "abcd", [...disk.values()], p.s.items);
  ok("... and the page is told that it does not know", /changed by somebody else/.test(p.s.sync.error ?? ""), p.s.sync);
  // the same, but it never got there
  wire.links = wire.links.filter((l) => !l.over); wire.lag = 15; p.s["items.1.text"] = "never arrived"; p.s.items = p.s.items.concat({ id: "e", text: "nor this" }); p.drain(); wire.hub = serve(disk); for (const l of wire.links) l.cut(); wire.lag = 1;
  ok("one that never arrived is done by the new server", await until(() => disk.get("b").text === "never arrived" && disk.has("e"), 300) && await until(() => p.s.sync.pending === 0), [...disk.values()], p.s.sync);
  p.stop(); q.stop();
}
{ // refused, and the link is cut before the page hears of it
  const disk = three(); wire.links = []; wire.hub = serve(disk, (put) => put.some((p) => p.row.text === "bad")); wire.hub.c.slow = 30;
  const p = page(definition()); await nap(20); p.s["items.0.text"] = "bad"; p.drain(); await nap(12); wire.links[0].cut();
  ok("refused while the link was cut: the page goes back, and is told why", await until(() => p.s.sync.state === "live" && p.s.sync.error === "not saved: constraint", 300) && p.s.items[0].text === "a" && p.s.sync.pending === 0, p.s.sync, p.s.items);
  p.stop();
}
{ // the order of a table
  const disk = three(); wire.links = []; wire.hub = serve(disk);
  const p = page(definition()), q = page(definition()); await nap(20);
  p.s.items = [p.s.items[2], p.s.items[0], p.s.items[1]]; p.drain();
  ok("rows moved by hand in a table without places: refused, and back", await until(() => /the order is the database's/.test(p.s.sync.error ?? "")) && ids(p.s.items) === "abc" && ids(q.s.items) === "abc", p.s.sync, ids(p.s.items));
  p.s.items = [{ id: "n", text: "on top" }, ...p.s.items]; p.drain(); await until(() => disk.has("n")); await nap(30);
  const fresh = serve(disk).read((s) => ids(s.items)); ok("a row added on top is where everybody has it, now and after a start", [ids(p.s.items), ids(q.s.items), wire.hub.read((s) => ids(s.items)), fresh].every((x) => x === "abcn"), ids(p.s.items), ids(q.s.items), fresh);
  await wire.hub.write((s) => { s.items = [{ id: "m", text: "server's" }, ...s.items]; }); await nap(30); ok("... the server's own code, too", wire.hub.read((s) => ids(s.items)) === "abcnm" && ids(p.s.items) === "abcnm" && ids([...disk.values()]) === "abcnm", wire.hub.read((s) => ids(s.items)));
  ok("... and it may not sort them", /the order is the database's/.test(await fails(() => wire.hub.write((s) => { s.items = [...s.items].reverse(); })) ?? "") && wire.hub.read((s) => ids(s.items)) === "abcnm");
  p.stop(); q.stop();
  // where the whole value is kept, the order is, too
  const h = createStateHub(definition(), { access }), s = h.session({ id: "u" }); s.open("p", null); s.push("p", 1, [["~", ["items"], "id", [], [[null, { id: "a", text: "" }], ["a", { id: "b", text: "" }]]]]); ok("a list that is kept whole is moved as before", s.push("p", 2, [["~", ["items"], "id", [], [], ["b", "a"]]]).ok && h.read((x) => ids(x.items)) === "ba");
}
{ // a store that reads again as it refuses, and has said something else a moment before
  const disk = three(), h = serve(disk), s = h.session({ id: "u" }); await s.open("p", null);
  const now = (id) => { disk.set(id, { id, text: id }); }; let known = h.c.rows, told = false; Object.defineProperty(h.c, "rows", { get: () => structuredClone(known) });
  h.c.save = async () => { await nap(1); if (told) return; told = true; now("x"); known = [...disk.values()]; h.c.dispatchEvent(new Event("rows")); await nap(1); now("y"); known = [...disk.values()]; throw { stale: true }; };
  const r = await s.push("p", 1, [["~", ["items"], "id", [], [[null, { id: "y", text: "mine" }]]]]);
  ok("another server's row that came in while a change was refused as late is not missed", h.read((x) => ids(x.items)) === "abcxy", r, h.read((x) => ids(x.items)));
}
{ // a table that could not be asked
  const def = () => ({ $remote: { windows: { items: { query: "ask", total: "n" } }, status: "sync" }, $listKeys: { items: "id" }, items: [], n: 0, kind: 1, get ask() { return { where: { k: this.kind } }; }, sync: null });
  const disk = new Map([..."abcdef"].map((id) => [id, { id, k: id < "d" ? 1 : 2 }])), c = new Rows(disk); wire.links = []; wire.hub = createStateHub(def(), { access: { shape: (t) => ({ items: t.table({ id: t.text(9), k: t.integer() }, { where: { k: "is" } }) }), write: ["items"] } }); wire.hub.bind(c, { rows: "items" });
  const p = page(def()); await until(() => ids(p.s.items) === "abc"); c.away = true; p.s.kind = 2; p.drain(); await until(() => p.s.sync.error === "failed"); c.away = false;
  ok("a question the database could not answer is asked again: the rows are those of the question", await until(() => ids(p.s.items) === "def" && p.s.sync.error === null, 300), p.s.items, p.s.sync);
  c.away = true; disk.set("g", { id: "g", k: 2 }); c.dispatchEvent(new Event("rows")); await nap(50); c.away = false; ok("... and so is what another program changed meanwhile", await until(() => ids(p.s.items) === "defg", 300), p.s.items);
  c.away = true; wire.links[0].cut(); await nap(400); c.away = false; ok("... and after a cut link", await until(() => p.s.sync.state === "live" && p.s.sync.error === null, 300) && (disk.set("h", { id: "h", k: 2 }), c.dispatchEvent(new Event("rows")), await until(() => ids(p.s.items) === "defgh")), p.s.items, p.s.sync);
  p.stop();
}

{ // more rows than the list may have
  const h = createStateHub(definition(), { access }), s = h.session({ id: "u" }); s.open("p", null); let n = 0; const add = (from, count) => s.push("p", ++n, [["~", ["items"], "id", [], Array.from({ length: count }, (_, i) => [null, { id: `${from + i}`, text: "" }])]]), size = () => h.read((x) => x.items.length);
  const r = [add(0, 60), add(100, 60), add(100, 39), add(200, 1)]; ok("a list of 99 has 99 rows, however many messages come", J(r.map((x) => x.ok)) === "[true,false,true,false]" && /more than 99/.test(r[1].reason) && size() === 99, r, size());
  h.write((x) => { x.items = x.items.concat([{ id: "s1", text: "" }, { id: "s2", text: "" }]); }); ok("... one that has more already can be made shorter", size() === 101 && s.push("p", ++n, [["~", ["items"], "id", ["0"], []]]).ok && add(300, 1).ok === false && size() === 100, size());
}
{ // a rule that asks for what is never there
  const made = (rule, paths = ["items", "!items.*.mine"]) => { const h = createStateHub({ $remote: { paths }, $listKeys: { items: "id" }, items: [{ id: "a", text: "", locked: true, mine: 1 }] }, { access: { shape: (t) => ({ items: t.list({ id: t.text(9), text: t.maybe(t.text(9)), by: t.maybe({ name: t.text(9) }), tags: t.maybe(t.list(t.text(9), 3)), mine: t.maybe(t.integer()) }, 9) }), write: { "items.*": rule } } }), s = h.session({ id: "u" }); s.open("p", null); let n = 0; return (...op) => s.push("p", ++n, [op]).ok; };
  const set = ["=", ["items", ["id", "a"], "text"], "x"], put = ["~", ["items"], "id", [], [[null, { id: "b", by: { name: "z" }, tags: ["q"] }]]]; said.length = 0;
  ok("a rule that reads a field the shape has not: refused, and the log says which", made(({ row }) => row.locked !== true)(...set) === false && said.some((x) => /reads "items\.\*\.locked", which is not in the shape/.test(x)), said);
  ok("... nor one that is not shared, inside another, or asked for by `in`", !made(({ row }) => row.mine === undefined)(...set) && !made(({ next }) => !next.by.banned)(...put) && !made(({ next }) => !("locked" in next))(...set) && !made(({ value }) => value.role !== "x")(...put));
  ok("... and what may be missing may be asked for", made(({ row }) => row.by === undefined && row.text === "")(...set) && made(({ next, value }) => next.by.name === "z" && next.tags.includes("q") && next.tags.length === 1 && J(value) === J(next) && { ...next }.id === "b" && next.tags.map((x) => x).join() === "q" && !row0(next))(...put));
  ok("... but a rule changes nothing", !made(({ next }) => { next.text = "z"; return true; })(...set) && !made(({ next }) => { next.tags.push("z"); return true; })(...put));
  function row0(r) { return r.hasOwnProperty("text"); }
}
{ // thousands of rows in a message
  const old = (cur, [, , f, del, put]) => { const gone = new Set(del), out = cur.filter((r) => !gone.has(r[f])); for (const [after, row] of put) { if (out.some((r) => r[f] === row[f])) continue; out.splice(after === null ? 0 : out.findIndex((r) => r[f] === after) + 1 || out.length + 1, 0, row); } return out; };
  let seed = 7, wrong = 0; const R = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % n), shape = { shape: (t) => ({ items: t.list({ id: t.integer(), text: t.text(9) }, 1e5) }), write: ["items"] }, def = () => ({ $remote: { paths: ["items"] }, $listKeys: { items: "id" }, items: [] });
  for (let i = 0; i < 300; i++) { const h = createStateHub(def(), { access: shape }), s = h.session({ id: "u" }); s.open("p", null); let want = []; for (let k = 1; k < 8; k++) { const seen = new Set(), op = ["~", ["items"], "id", Array.from({ length: R(4) }, () => R(12)), Array.from({ length: R(7) }, () => [R(4) ? R(14) : null, { id: R(12), text: "" }]).filter(([, r]) => !seen.has(r.id) && seen.add(r.id))]; s.push("p", k, [op]); want = old(want, op); if (J(h.read((x) => x.items)) !== J(want)) wrong++; } }
  ok("rows put after others are where they were put before", wrong === 0, wrong);
  const h = createStateHub(def(), { access: shape }), s = h.session({ id: "u" }); s.open("p", null); let id = 0, ms = 0; for (let k = 1; k < 5; k++) { const m = [["~", ["items"], "id", [], Array.from({ length: 5000 }, () => [-1, { id: id++, text: "t" }])]], t = performance.now(); s.push("p", k, m); ms = Math.max(ms, performance.now() - t); }
  ok("5,000 rows put into 15,000 do not keep the others waiting for a second", ms < 1000 && h.read((x) => x.items.length) === 20000, ms);
  const t = performance.now(), many = s.push("p", 5, Array.from({ length: 1000 }, (_, i) => ["~", ["items"], "id", [], [[null, { id: -9 - i, text: "" }]]])); ok("... nor does one list changed a thousand times in a message", !many.ok && performance.now() - t < 1000, many);
  const at = [h.run, h.rev]; for (let k = 0; k < 12; k++) s.push("p", 6 + k, Array.from({ length: 1000 }, (_, i) => ["=", ["items", ["id", i], "text"], `${k}`.padEnd(9, "x")])); const small = s.open("p", at); for (let k = 0; k < 100; k++) s.push("p", 30 + k, Array.from({ length: 1000 }, (_, i) => ["=", ["items", ["id", i], "text"], `${k}`.padEnd(9, "y")]));
  ok("the changes kept for who comes back: not without an end, a thousand large ones", small.patches?.length === 12 && s.open("p", at).state !== undefined && s.open("p", [h.run, h.rev - 5]).patches?.length === 5);
}
{ // the page is told who it is now
  wire.links = []; wire.lag = 1; wire.hub = createStateHub(definition(), { access: { ...access, profile: (u) => ({ id: u.id, role: u.role ?? null }) } }); wire.hub.bind(new Rows(three()), { rows: "items" });
  const p = page(definition()); await until(() => p.s.sync.state === "live"); for (const s of wire.hub.sessions) s.renew({ id: "u", role: "reader" });
  ok("a role that changed is in the page's status", await until(() => p.s.sync.user.role === "reader" && p.s.sync.state === "live"), p.s.sync); p.stop();
}

// --- whole apps ---
const { openApp } = await import("./run/disk.mjs"), { cookieFor } = await import("./session-cookie.mjs"), { Session, Sqlite, PostgresSession, Postgres } = await import("./components.mjs");
cpSync(join(HERE, "session-cookie.mjs"), join(T, "session-cookie.mjs"));
mkdirSync(join(T, "data"));
let copies = 0;
/** A copy of an app beside the cookie's file, with some texts replaced. */
const copy = (name, edits = {}) => {
  const d = join(T, `${name}-${++copies}`);
  cpSync(join(HERE, name), d, { recursive: true, filter: (f) => !/[\\/]data/.test(f.slice(HERE.length)) });
  mkdirSync(join(d, "data"));
  for (const [f, pairs] of Object.entries(edits)) { let s = readFileSync(join(d, f), "utf8"); for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error(`${f}: ${a}`); s = s.replace(a, b); } writeFileSync(join(d, f), s); }
  return d;
};
process.env.TODO_HOOK_TOKEN = "x";
const O = "http://127.0.0.1", ask = (app, path, id) => app.serve(new Request(O + path, { headers: id ? { cookie: cookieFor({ id, name: id.toUpperCase() }, Date.now() + 1e6) } : {} }));
{ // who lets everybody in
  const was = 'authenticate: () => ({ user: { id: "guest" }, expires: Infinity }),';
  ok("async authenticate: the app does not start", /authenticate answers at once/.test(await fails(() => openApp(copy("todo", { "access.js": [[was, "authenticate: async () => null,"]] }))) ?? ""));
  const app = await openApp(copy("todo", { "access.js": [[was, "authenticate: (req) => (req.headers.has(\"cookie\") ? Promise.resolve(null) : null),"]] })), late = () => ({ headers: { cookie: "a=b" } }), r = await app.serve(new Request(`${O}/`, late()), undefined).catch((e) => e), closed = [];
  const { Socket } = await import("./app.mjs"), socket = new Socket({ send: (t) => closed.push(t), close: (c) => closed.push(c) }); await app.connect(new Request(`${O}/wcs-state`, { headers: { ...late().headers, origin: O, host: new URL(O).host } }), socket);
  ok("... nor with a promise from it", /it is not waited for/.test(await fails(() => openApp(copy("todo", { "access.js": [[was, "authenticate: () => Promise.resolve(null),"]] }))) ?? ""));
  ok("a promise from it lets nobody in: neither the page nor the connection", !(r instanceof Response && r.ok) && J(closed) === "[1011]", r instanceof Response ? r.status : r?.message, closed); await app.end(0);
}
{ // another person's page
  const app = await openApp(copy("board")), of = (t) => /"user":\{"id":"(\w+)"/.exec(t)?.[1]; let wrong = 0;
  for (let i = 0; i < 3; i++) { const all = await Promise.all(Array.from({ length: 100 }, async (_, k) => { const id = ["ann", "bob"][k % 2], r = await ask(app, `/?board=red&n=${id}`, id), t = await r.text(); return of(t) === id && t.includes(`n=${id}"`); })); wrong += all.filter((x) => !x).length; }
  ok("300 pages drawn for two people at once, in a room nobody was in: each has its own", wrong === 0, wrong); await app.end(0);
}
{ // a room called as the inside calls "no rooms"
  const edits = { "access.js": [["const b = params.get(\"board\");", "const b = params.get(\"board\"); if (user.id === \"eve\") return b;"]] }, app = await openApp(copy("board", edits)), red = await app.room("red"), s = red.hub.session({ id: "ann" }); s.open("p", null);
  s.push("p", 1, [["~", ["cards"], "id", [], [[null, { id: "1", title: "of red", owner: "ann", done: false }]]]]);
  const seen = await Promise.all(["all", "no.rooms", "no-rooms"].map(async (n) => { const r = await ask(app, `/?board=${n}`, "eve"); return [r.status, (await r.text()).includes("of red")]; }));
  ok("no room's name means all of them", J(seen) === "[[200,false],[403,false],[200,false]]" && (await (await ask(app, "/?board=red", "ann")).text()).includes("of red"), seen);
  ok("... and a table with a room's column is not opened without a room", /which room/.test(await fails(() => new Sqlite({ path: "./data/x.db", table: "x", columns: "id text", "room-column": "room" }, { dir: T, room: true })) ?? "")); await app.end(0);
}
{ // what a database does not keep as it is
  const d = copy("todo"); let app = await openApp(d); const { hub } = await app.room("no.rooms"), s = hub.session({ id: "g" }); s.open("p", null);
  const r = ["x\0a", "x\ud800"].map((id, i) => s.push("p", i + 1, [["~", ["items"], "id", [], [[null, { id, title: "a", done: false }]]]])); ok("a text with a NUL, or half a character: refused at the boundary", r.every((x) => x.ok === false && /not a text/.test(x.reason)), r);
  ok("... the server's own: refused by the store", /constraint/.test(await fails(() => hub.write((x) => { x.items = x.items.concat({ id: "y\0", title: "a", done: false }); })) ?? "")); s.push("p", 3, [["~", ["items"], "id", [], [[null, { id: "x", title: "a", done: false }]]]]); await app.end(0); app = await openApp(d); ok("... and it starts again", (await (await ask(app, "/")).text()).includes('"id":"x"')); await app.end(0);
}
{ // what nothing keeps
  const FILE = '<wcs-server-file path="./data/{room}-notice.txt" data-wcs="value: notice"></wcs-server-file>', RULES = '<wcs-server-access src="./access.js">', d = copy("board");
  ok("a shared path without a store: the app does not start", /"notice" is shared and nothing keeps it/.test(await fails(() => openApp(copy("board", { "server.html": [[FILE, ""]] }))) ?? ""));
  ok("... unless it says so", await fails(async () => (await openApp(copy("board", { "server.html": [[FILE, ""], [RULES, '<wcs-server-access src="./access.js" unsaved="notice">']] }))).end(0)) === null);
  ok("... and only then", /not a shared path that nothing keeps/.test(await fails(() => openApp(copy("board", { "server.html": [[RULES, '<wcs-server-access src="./access.js" unsaved="notice">']] }))) ?? ""));
  let app = await openApp(d); const s = (await app.room("red")).hub.session({ id: "bob", role: "admin" }); s.open("p", null); s.push("p", 1, [["=", ["notice"], "moved to 15:00"]]); await app.end(0); app = await openApp(d); ok("the board's notice is there after everybody left", (await (await ask(app, "/?board=red", "ann")).text()).includes("moved to 15:00") && !(await (await ask(app, "/?board=blue", "cho")).text()).includes("moved to 15:00")); await app.end(0);
}
/** A connection as a page has it: `ask(name, …args)`, and `code` once it is closed. */
const dial = async (app, id, headers = id ? { cookie: cookieFor({ id, name: id }, Date.now() + 1e6) } : {}, path = "/wcs-state") => {
  const { Socket } = await import("./app.mjs"), waits = new Map(), c = { code: null, got: [], ask: (name, ...args) => new Promise((r) => { const n = String(waits.size + 1); waits.set(n, r); socket.received(J({ type: "cmd", id: n, name, args })); }), close: () => socket.closed() };
  const socket = new Socket({ send: (t) => { const m = JSON.parse(t); c.got.push(m); waits.get(m.id)?.(m.value ?? m); }, close: (code) => { c.code = code; } }); await app.connect(new Request(O + path, { headers: { origin: `http://${headers.host ?? new URL(O).host}`, host: new URL(O).host, ...headers } }), socket); return c;
};
{ // who may do something else while connected
  globalThis.WHO = { user: { id: "ann", role: "admin" }, expires: Infinity }; const RULE = [['authenticate: () => ({ user: { id: "guest" }, expires: Infinity }),', "authenticate: () => globalThis.WHO,"], ['"items.*": true', '"items.*": ({ user }) => user.role === "admin" || "admins only"'], ["clearDone: true", 'clearDone: ({ user }) => user.role === "admin" || "admins only"']];
  const app = await openApp(copy("todo", { "access.js": RULE })), c = await dial(app), add = (n) => c.ask("push", "p", n, [["~", ["items"], "id", [], [[null, { id: `${n}`, title: "a", done: false }]]]]); await c.ask("open", "p", null); const was = await add(1);
  globalThis.WHO = { user: { id: "ann", role: "member" }, expires: Infinity }; await nap(100); const now = await add(2), call = await c.ask("call", "clearDone", []);
  ok("an admin who is one no more, still connected: judged as what they are now", was.ok && now.ok === false && now.reason === "admins only" && J(call).includes("admins only") && c.code === null, was, now, call);
  globalThis.WHO = { user: { id: "bob", role: "admin" }, expires: Infinity }; ok("... and somebody else on the same connection begins anew", await until(() => c.code === 4401), c.code);
  const d = await dial(app); await d.ask("open", "p", null); globalThis.WHO = { ...globalThis.WHO, expires: Date.now() - 1 }; ok("`expires` is looked at: the connection ends, and there is no page", await until(() => d.code === 4401) && (await ask(app, "/")).status === 401, d.code); await app.end(0);
}
{ // the same key in two rooms
  const app = await openApp(copy("board")), a = await dial(app, "ann", undefined, "/wcs-state?board=red"), c = await dial(app, "cho", undefined, "/wcs-state?board=blue"), add = (x, owner, title) => x.ask("push", "p", 1, [["~", ["cards"], "id", [], [[null, { id: "k", title, owner, done: false }]]]]); for (const x of [a, c]) await x.ask("open", "p", null);
  const r = [await add(a, "ann", "red's"), await add(c, "cho", "blue's")]; const gone = await a.ask("push", "p", 2, [["~", ["cards"], "id", ["k"], []]]), of = async (id, b) => (await ask(app, `/?board=${b}`, id)).text(); ok("two rooms use one key: each has a row of its own", r.every((x) => x.ok) && gone.ok && (await of("cho", "blue")).includes("blue's") && !(await of("ann", "red")).includes("red's"), r); await app.end(0);
  const db = new DatabaseSync(join(T, "data/k.db")); db.exec("CREATE TABLE x (id text, r text not null, PRIMARY KEY (id))"); db.close(); ok("... a table made for one key in all rooms is not taken as it is", /needs \(id,r\)/.test(await fails(() => new Sqlite({ path: "./data/k.db", table: "x", columns: "id text", "room-column": "r" }, { dir: T, room: "a" })) ?? ""));
}
{ // who only looks
  process.env.COUPON = "x"; const app = await openApp(copy("cart")), url = `${O}/`, key = () => crypto.randomUUID().replaceAll("-", "").padEnd(43, "0"), ck = key(), mine = { cookie: `wcs_single=${ck}`, host: "localhost" };
  const c = await dial(app, null, mine); await c.ask("open", "p", null); const kept = await c.ask("push", "p", 1, [["~", ["cart", "items"], "id", [], [[null, { id: "tea", count: 1 }]]]]); c.close(); const held = await dial(app, null, { cookie: `wcs_single=${key()}`, host: "localhost" }); await held.ask("open", "p", null); const name = [...app.rooms.keys()];
  for (let i = 0; i < 40; i++) await Promise.all(Array.from({ length: 10 }, async (_, k) => { const r = await app.serve(new Request(url, { headers: k % 2 ? { host: "localhost" } : { cookie: `wcs_single=${key()}`, host: "localhost" } })); await r.text(); if (!r.ok) throw new Error(r.status); if (k === 9) { const x = await dial(app, null, { cookie: `wcs_single=${key()}`, host: "localhost" }); await x.ask("open", "p", null); x.close(); } }));
  ok("440 visitors who only look: a hundred of their states are in memory, not all", app.rooms.size <= 102, app.rooms.size);
  ok("... who changed something, or is here, is still there", kept.ok && name.length === 2 && name.every((n) => app.rooms.has(n)) && (await held.ask("push", "p", 1, [["~", ["cart", "items"], "id", [], [[null, { id: "tea", count: 1 }]]]])).ok && (await (await app.serve(new Request(url, { headers: mine }))).text()).includes('"tea","count":1'), kept, name); await app.end(0);
}
{ // files that are announced, and do not come
  const app = await openApp(copy("files")), B = "b", form = (n) => new TextEncoder().encode(`--${B}\r\ncontent-disposition: form-data; name="f"; filename="a.txt"\r\n\r\n${"x".repeat(n)}\r\n--${B}--\r\n`), idle = [];
  const send = (id, body, length) => app.serve(new Request(`${O}/files?room=${id === "cho" ? "blue" : "red"}`, { method: "POST", duplex: "half", body, headers: { cookie: cookieFor({ id, name: id }, Date.now() + 1e6), origin: O, host: "127.0.0.1", "content-type": `multipart/form-data; boundary=${B}`, "content-length": String(length) } })), whole = (id, n) => { const b = form(n); return send(id, b, b.length); };
  const slow = (id, first) => { let c; const p = send(id, new ReadableStream({ start(x) { c = x; x.enqueue(first); } }), 2_000_000).then((r) => r.status); idle.push(p); return c; };
  for (let i = 0; i < 40; i++) slow("ann", new Uint8Array(10)); await nap(20); const during = [(await whole("bob", 1_500_000)).status, (await whole("ann", 5)).status]; ok("40 uploads that say nothing more: others are not in their way", J(during) === "[201,201]", during);
  for (let i = 0; i < 40; i++) slow("ann", new Uint8Array(1_900_000)); await nap(20); const full = [(await whole("cho", 1000)).status, (await whole("ann", 1_900_000)).status]; ok("... nor is one person who sent all the server holds: only they are to wait", J(full) === "[201,503]", full);
  ok("... and they are let go", (await Promise.all(idle)).every((s) => s === 408) && (await whole("ann", 1000)).status === 201); await app.end(0);
}
{ // a session that is over
  const at = { path: "./data/s.db", days: "30", poll: "50" }, where = { room: "A", dir: T, bound: { value: "cart" }, first: () => ({ items: [] }) };
  let a = new Session(at, where); a.save({ items: ["old"] }); a.close(); const db = new DatabaseSync(join(T, "data/s.db")); db.prepare("UPDATE session SET used = ?").run(Date.now() - 31 * 86400_000);
  a = new Session(at, where); const first = a.value; const late = await fails(() => a.save({ items: ["new"] })); a.close(); const b = new Session(at, where); ok("31 days later: the old cart does not come back, neither at once nor with the first change", first === undefined && late === null && J(b.value) === '{"items":["new"]}', first, late, b.value); b.close();
  a = new Session(at, where); a.close(); ok("... and one that is not over is kept longer by a visit", db.prepare("SELECT used FROM session").get().used > Date.now() - 5000); db.close();
}

if (process.env.DATABASE_URL) {
  const { default: pg } = await import("pg"), real = process.env.DATABASE_URL, db = new pg.Client(real); await db.connect(); await db.query("DROP TABLE IF EXISTS defects, defects_k, session_a, session_b");
  // a way to the database that can fall silent
  const to = new URL(real), mute = new Set(), ears = new Set(), relay = net.createServer((c) => { const s = net.connect(+(to.port || 5432), to.hostname); c.on("data", (d) => { if (d.includes("LISTEN")) ears.add(c); if (!mute.has(c)) s.write(d); }); s.on("data", (d) => { if (!mute.has(c)) c.write(d); }); for (const [x, y] of [[c, s], [s, c]]) { x.on("error", () => {}); x.on("close", () => y.destroy()); } });
  await new Promise((r) => relay.listen(0, "127.0.0.1", r)); const by = new URL(real); by.port = relay.address().port; by.hostname = "127.0.0.1"; process.env.RELAY_URL = by.href;
  const attrs = (env) => ({ "url-env": env, table: "defects", columns: "id text, text text", shared: "" }), hub = async (env) => { const h = createStateHub(definition(), { access }), c = new Postgres(attrs(env), { room: null, hub: h, bound: { rows: "items" } }); await c.ready; h.bind(c, { rows: "items" }); const s = h.session({ id: "u" }); await s.open("p", null); let n = 0; return { add: (id) => s.push("p", ++n, [["~", ["items"], "id", [], [[null, { id, text: id }]]]]), move: (...order) => s.push("p", ++n, [["~", ["items"], "id", [], [], order]]), ids: () => h.read((x) => x.items.map((r) => r.id).join()) }; };
  await Postgres.start(attrs("DATABASE_URL"), { room: null }); const A = await hub("RELAY_URL"), B = await hub("DATABASE_URL");
  // (an event nobody hears ends this very process)
  await db.query("BEGIN; LOCK TABLE defects IN ACCESS EXCLUSIVE MODE"); const saving = B.add("one"), other = new pg.Client(real); await other.connect(); let cut = 0; await until(async () => (cut = (await other.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'wcstack' AND wait_event_type = 'Lock'")).rowCount)); const r = await saving; await db.query("ROLLBACK");
  ok("the connection is lost during a save: the page is told, and the server goes on", cut === 1 && r.ok === false && r.reason === "not saved: unavailable" && (await B.add("two")).ok, r); await until(() => A.ids() === "two");
  for (const c of ears) mute.add(c); await B.add("three"); ok("the connection that listens dies without a word: it is noticed, and nothing is missed", await until(() => A.ids() === "two,three", 400), A.ids());
  ok("PostgreSQL: rows are not moved either", /the order is the database's/.test((await B.move("three", "two")).reason ?? "") && B.ids() === "two,three");
  const s = (table, room) => { const c = new PostgresSession({ "url-env": "DATABASE_URL", table, days: "30" }, { room, bound: { value: "cart" } }); return c.ready.then(() => c); }; for (const t of ["session_a", "session_b"]) await PostgresSession.start({ "url-env": "DATABASE_URL", table: t, days: t === "session_a" ? "30" : "0.00001" }, { room: "r" });
  const x = await s("session_a", "r"); await x.save({ from: "a" }); x.close(); const y = await s("session_b", "r"); ok("two apps in one database: neither has the other's sessions", y.value === undefined && (await db.query("SELECT 1 FROM session_a")).rowCount === 1); y.close();
  ok("... for each names its table", /table=/.test(await fails(() => PostgresSession.check({ "url-env": "DATABASE_URL" }, { room: "r" })) ?? ""));
  const k = { "url-env": "DATABASE_URL", table: "defects_k", columns: "id text, text text", "room-column": "r" }, row = (text) => ({ row: { id: "k", text } }); await db.query("CREATE TABLE defects_k (id text PRIMARY KEY, text text, r text NOT NULL, wcs_at bigint GENERATED ALWAYS AS IDENTITY)"); const why = await fails(() => Postgres.start(k, { room: "a" })); await db.query("DROP TABLE defects_k"); await Postgres.start(k, { room: "a" }); await Postgres.start(k, { room: "a" });
  const two = ["a", "b"].map((room) => new Postgres(k, { room })); await Promise.all(two.map((c) => c.ready)); for (const [i, c] of two.entries()) await c.save({ put: [row(`of ${i}`)], del: [] }); await two[0].save({ put: [{ row: { id: "k", text: "new" }, was: { id: "k", text: "of 0" } }], del: [] }); const held = two.map((c) => c.rows[0].text); await two[0].save({ put: [], del: [{ key: "k", was: { id: "k", text: "new" } }] });
  ok("PostgreSQL: two rooms use one key, and an older table is not taken as it is", /needs \(id,r\)/.test(why ?? "") && J(held) === '["new","of 1"]' && J((await db.query("SELECT text FROM defects_k")).rows) === '[{"text":"of 1"}]', why, held);
  await Postgres.end(); await db.query("DROP TABLE defects, defects_k, session_a, session_b"); await db.end(); await other.end(); relay.close();
}
if (bad) log(said.slice(-8).join("\n"));
console.log(`${bad} failures`);
rmSync(T, { recursive: true });
process.exit();
