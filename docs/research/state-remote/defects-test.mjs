// `npm run test:defects` after a build (with `DATABASE_URL=…` the ones of PostgreSQL too; it drops the tables it uses): what the review of
// 2026-12-31 found, each as it was found. No browser: the page's half of the engine runs here.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
process.env.SESSION_KEY = "test key";
process.env.PG_BEAT ??= "300";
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
  const app = await openApp(copy("todo", { "access.js": [[was, "authenticate: () => Promise.resolve(null),"]] })), r = await app.serve(new Request(`${O}/`), undefined).catch((e) => e), closed = [];
  const { Socket } = await import("./app.mjs"), socket = new Socket({ send: (t) => closed.push(t), close: (c) => closed.push(c) }); await app.connect(new Request(`${O}/wcs-state`), socket);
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
{ // a session that is over
  const at = { path: "./data/s.db", days: "30", poll: "50" }, where = { room: "A", dir: T, bound: { value: "cart" }, first: () => ({ items: [] }) };
  let a = new Session(at, where); a.save({ items: ["old"] }); a.close(); const db = new DatabaseSync(join(T, "data/s.db")); db.prepare("UPDATE session SET used = ?").run(Date.now() - 31 * 86400_000);
  a = new Session(at, where); const first = a.value; const late = await fails(() => a.save({ items: ["new"] })); a.close(); const b = new Session(at, where); ok("31 days later: the old cart does not come back, neither at once nor with the first change", first === undefined && late === null && J(b.value) === '{"items":["new"]}', first, late, b.value); b.close();
  a = new Session(at, where); a.close(); ok("... and one that is not over is kept longer by a visit", db.prepare("SELECT used FROM session").get().used > Date.now() - 5000); db.close();
}

if (process.env.DATABASE_URL) {
  const { default: pg } = await import("pg"), real = process.env.DATABASE_URL, db = new pg.Client(real); await db.connect(); await db.query("DROP TABLE IF EXISTS defects, session_a, session_b");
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
  await Postgres.end(); await db.query("DROP TABLE defects, session_a, session_b"); await db.end(); await other.end(); relay.close();
}
if (bad) log(said.slice(-8).join("\n"));
console.log(`${bad} failures`);
rmSync(T, { recursive: true });
process.exit();
