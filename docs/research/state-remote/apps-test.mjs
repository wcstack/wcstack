// `npm run test:apps` after a build (with `DATABASE_URL=…` the ones of PostgreSQL too; it drops the tables it uses): what is seen when an app
// starts, tables whose columns changed, the clock of an app with rooms, and what a page may send and be sent.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
process.env.SESSION_KEY = "a key for the tests, long enough.";
process.env.TODO_HOOK_TOKEN = "x";
process.env.COUPON = "x";
process.env.RECHECK = "30";
const HERE = fileURLToPath(new URL(".", import.meta.url)), T = mkdtempSync(join(tmpdir(), "apps-")), URL_ = process.env.DATABASE_URL, O = "http://127.0.0.1";
const J = JSON.stringify, nap = (ms) => new Promise((ok) => setTimeout(ok, ms)), said = [];
console.error = (...a) => said.push(a.map((x) => x?.message ?? String(x)).join(" "));
const ok = (name, v, ...more) => { if (!v) process.exitCode = 1; console.log(v ? "ok  " : "FAIL", name, ...(v ? [] : more.map((x) => J(x)))); };
const until = async (f, n = 300) => { for (let i = 0; i < n; i++) { if (await f()) return true; await nap(10); } return false; };
const fails = async (f) => { try { await f(); return ""; } catch (e) { return e.message; } };
/** One that fails is a failure, and the others are done all the same. */
const part = async (name, f) => { try { await f(); } catch (e) { ok(name, false, e.stack); } };

const { openApp } = await import("./run/disk.mjs"), { cookieFor } = await import("./session-cookie.mjs"), { createStateHub } = await import("./dist/server.mjs");
cpSync(join(HERE, "session-cookie.mjs"), join(T, "session-cookie.mjs"));
let copies = 0;
const copy = (name, edits = {}) => {
  const d = join(T, `${name}-${++copies}`);
  cpSync(join(HERE, name), d, { recursive: true, filter: (f) => !/[\\/]data/.test(f.slice(HERE.length)) });
  mkdirSync(join(d, "data"));
  edit(d, edits);
  return d;
};
const edit = (d, edits) => { for (const [f, pairs] of Object.entries(edits)) { let s = readFileSync(join(d, f), "utf8"); for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error(`${f}: ${a}`); s = s.replace(a, b); } writeFileSync(join(d, f), s); } };
/** The app with other texts, over the same data. (A module is loaded once from one place.) */
const again = (d, edits) => { const to = join(T, `again-${++copies}`); cpSync(d, to, { recursive: true }); edit(to, edits); return to; };
const starts = async (name, edits) => fails(async () => { await (await openApp(copy(name, edits))).end(0); });
const as = (id) => ({ headers: { cookie: cookieFor({ id, name: id }, Date.now() + 1e6) } }), page = async (app, path, id) => (await app.serve(new Request(O + path, id ? as(id) : {}))).text();

await part("a mistake in the markup", async () => {
  // (board/ has rooms: nobody has entered one)
  const bad = async (name, edits, says) => { const why = await starts("board", edits); ok(`an app with rooms does not start: ${name}`, says.test(why), why); };
  const CARD = 'data-wcs="rows: cards"', TAG = "<wcs-server-file ";
  await bad("a property the component has not", { "server.html": [[CARD, 'data-wcs="row: cards"']] }, /<wcs-server-sqlite data-wcs="row: cards">.*"row" is not declared/);
  await bad("a filter in server.html", { "server.html": [[CARD, 'data-wcs="rows: cards|slice(1)"']] }, /filters and modifiers are not read here/);
  await bad("an event the state does not name", { "server.html": [[TAG, `<wcs-server-schedule every="1000" data-wcs="eventToken.fired: tidy"></wcs-server-schedule>\n${TAG}`]] }, /tidy" is not declared/);
  await bad("a clock without a time", { "server.html": [[TAG, `<wcs-server-schedule at="25:00"></wcs-server-schedule>\n${TAG}`]] }, /every="60000" \(ms\) or at="03:00"/);
  await bad("a webhook, which it cannot have", { "server.html": [[TAG, `<wcs-server-webhook url="/hooks/x" token-env="TODO_HOOK_TOKEN" shape="x"></wcs-server-webhook>\n${TAG}`]] }, /not with rooms yet/);
  await bad("columns that are no SQL", { "server.html": [["id text, title text", "id text, title text oops("]] }, /syntax error|incomplete/);
  const why = await starts("board", { "index.html": [["<body>", '<body><p data-wcs="textContent: notice|nosuchfilter"></p>']] }); ok("... nor with a mistake in index.html", /index\.html: .*nosuchfilter/s.test(why), why);
  ok("... and without one it does", (await starts("board")) === "" && (await starts("files")) === "" && (await starts("cart")) === "" && (await starts("settings")) === "");
});
await part("the key", async () => {
  const was = process.env.SESSION_KEY, tries = [];
  for (const k of ["", "short", undefined]) { if (k === undefined) delete process.env.SESSION_KEY; else process.env.SESSION_KEY = k; tries.push(await starts("board")); }
  process.env.SESSION_KEY = was;
  ok("a cookie's key that is empty, short or missing: the app does not start", tries.every((t) => /SESSION_KEY: 32 characters/.test(t)), tries);
});
await part("whose name", async () => {
  const get = (port, host) => new Promise((ok, no) => http.get({ port, host: "127.0.0.1", path: "/", headers: { host } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", no));
  const app = async (env, port) => { const c = spawn(process.execPath, [join(HERE, "start.mjs"), copy("todo")], { env: { ...process.env, PORT: String(port), ...env }, stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => { c.stdout.once("data", r); c.once("exit", r); }); return c; };
  const [a, b] = await Promise.all([app({}, 4471), app({ HOST: "0.0.0.0", HOSTS: "app.example" }, 4472)]);
  const got = [await get(4471, "localhost:4471"), await get(4471, "rebind.example:4471"), await get(4472, "app.example"), await get(4472, "rebind.example"), (await fetch("http://127.0.0.1:4472/wcs-health", { headers: { host: "10.0.0.9" } })).status];
  ok("a page of another name that leads here is not answered", J(got) === "[200,421,200,421,200]", got); a.kill(); b.kill();
});

await part("columns", async () => {
  const OLD = "id text, title text, owner text, done boolean", board = copy("board"), db = () => new DatabaseSync(join(d, "data", "board.db")), add = async (app, card) => { const s = (await app.room("red")).hub.session({ id: "ann" }); await s.open("p", null); return s.push("p", 1, [["~", ["cards"], "id", [], [[null, card]]]]); };
  let d = board, app = await openApp(d); await add(app, { id: "1", title: "from before", owner: "ann", done: false }); await app.end(0);
  const SHAPE = "done: t.flag() }", change = (c, shape) => { d = again(d, { "server.html": [[/columns="[^"]*"/.exec(readFileSync(join(d, "server.html"), "utf8"))[0], `columns="${c}"`]], ...(shape ? { "access.js": [[SHAPE, shape]] } : {}) }); };
  change(`${OLD}, note text, level integer`, "done: t.flag(), note: t.maybe(t.text(50)), level: t.integer() }");
  ok("a new column that must have a value, in a table with rows: it says what is missing", /"level" is new, and the rows there are have none: "level integer DEFAULT …"/.test(await fails(() => openApp(d))), await fails(() => openApp(d)));
  const c = db(); ok("... and has changed nothing", !c.prepare("SELECT name FROM pragma_table_info('card')").all().some((x) => x.name === "note")); c.close();
  change(`${OLD}, note text, level integer DEFAULT 3, pinned boolean`); d = again(d, { "access.js": [["level: t.integer() }", "level: t.integer(), pinned: t.flag() }"]] });
  app = await openApp(d); const r = await add(app, { id: "2", title: "new", owner: "ann", done: false, note: "n", level: 1, pinned: true }), rows = (await app.room("red")).hub.read((s) => J(s.cards.map((x) => [x.id, x.note ?? null, x.level, x.pinned])));
  ok("new columns are added, and the rows from before have their default", r.ok && rows === '[["1",null,3,false],["2","n",1,true]]', r, rows); await app.end(0);
  change(OLD); d = again(d, { "access.js": [[", note: t.maybe(t.text(50)), level: t.integer(), pinned: t.flag()", ""]] }); app = await openApp(d); ok("a column that is not named any more is in nobody's way", (await add(app, { id: "3", title: "", owner: "ann", done: false })).ok); await app.end(0);
  const e = db(); ok("... and is left with what is in it", e.prepare("SELECT note FROM card WHERE id = '2'").get().note === "n"); e.close();
  change(OLD.replace("title text", "title integer")); ok("another type: it does not start", /its column "title" is text, and columns= says integer/i.test(await fails(() => openApp(d))), await fails(() => openApp(d))); change(OLD);
  const f = db(); f.exec("DROP TABLE card; CREATE TABLE card (id text, title text, owner text, done boolean, board text NOT NULL, must text NOT NULL, PRIMARY KEY (id, board))"); f.close(); ok("a column nobody would fill: it does not start", /its column "must" is not in columns=/.test(await fails(() => openApp(d))));
});
if (URL_) await part("columns of PostgreSQL", async () => {
  const pg = (await import("pg")).default, { Postgres } = await import("./components.mjs"), db = new pg.Client(URL_); await db.connect(); await db.query("DROP TABLE IF EXISTS apps_rows");
  const at = (columns, more) => ({ "url-env": "DATABASE_URL", table: "apps_rows", columns, "room-column": "teamId", ...more }), open = async (a) => { await Postgres.start(a, { room: true, empty: (n) => n !== "level" }); const c = new Postgres(a, { room: "r", bound: { rows: "rows" } }); await c.ready; return c; };
  let c = await open(at("id text, createdAt integer")); await c.save({ put: [{ row: { id: "a", createdAt: 5 } }], del: [] }); c.close(); c = await open(at("id text, createdAt integer")); ok("PostgreSQL: a column in camelCase keeps its values", J(c.rows) === '[{"id":"a","createdAt":5}]' && J((await c.find({ where: [["createdAt", "from", 5]], order: [["createdAt", true]], offset: 0, limit: 9 }, true)).rows) === J(c.rows) && J(await c.get(["a"])) === J(c.rows), c.rows);
  await c.save({ put: [{ row: { id: "a", createdAt: 6 }, was: { id: "a", createdAt: 5 } }], del: [] }); c.close();
  ok("PostgreSQL: a new column without a value for the rows there are", /"level" is new/.test(await fails(() => open(at("id text, createdAt integer, level integer")))));
  const both = await Promise.all([1, 2, 3].map(() => open(at("id text, createdAt integer, level integer DEFAULT 3, note text, pinned boolean", { index: "level" })))); ok("... added once, by three servers at once", both.every((x) => J(x.rows) === '[{"id":"a","createdAt":6,"level":3,"note":null,"pinned":false}]'), both[0].rows); for (const x of both) x.close();
  c = await open(at("id text")); await c.save({ put: [{ row: { id: "b" } }], del: [] }); ok("... and one that is not named any more stays", J((await db.query('SELECT id, "createdAt" AS c FROM apps_rows ORDER BY id')).rows) === '[{"id":"a","c":"6"},{"id":"b","c":null}]'); c.close();
  ok("... another type: it does not start", /its column "createdAt" is bigint, and columns= says text/.test(await fails(() => open(at("id text, createdAt text"))))); await db.query("DROP TABLE apps_rows"); await db.end(); await Postgres.end();
  // (a table of windows, whose first page a server draws)
  const d = copy("catalog"); edit(d, { "server.html": [[/<wcs-server-sqlite path="[^"]*"/.exec(readFileSync(join(d, "server.html"), "utf8"))[0], '<wcs-server-postgres url-env="DATABASE_URL"'], ["</wcs-server-sqlite>", "</wcs-server-postgres>"]] });
  const e = new pg.Client(URL_); await e.connect(); const table = /table="(\w+)"/.exec(readFileSync(join(d, "server.html"), "utf8"))[1]; await e.query(`DROP TABLE IF EXISTS ${table}`);
  const app = await openApp(d), { hub } = await app.room("no.rooms"); await hub.write((s) => { s.$remoteRows("items").put({ id: "1", name: "drawn from PostgreSQL", kind: "k", stock: 1 }); }); ok("PostgreSQL: the first rows of a large table are in the page a server draws", (await page(app, "/")).includes("drawn from PostgreSQL")); await app.end(0); await e.query(`DROP TABLE ${table}`); await e.end();
});

await part("a clock with rooms", async () => {
  const STATE = [["$listKeys", "$eventTokens: [\"tick\"],\n  $on: { tick(state) { state.cards = state.cards.filter((c) => !c.done); state.notice = `ticked ${state.cards.length}`; } },\n  $listKeys"]], TAG = "<wcs-server-file ", clock = (every) => [[TAG, `<wcs-server-schedule every="${every}" data-wcs="eventToken.fired: tick"></wcs-server-schedule>\n${TAG}`]];
  const card = (id, done) => [null, { id, title: id, owner: "x", done }]; let d = copy("board"), app = await openApp(d);
  for (const [room, user] of [["red", "ann"], ["blue", "cho"]]) { const s = (await app.room(room)).hub.session({ id: user }); s.open("p", null); s.push("p", 1, [["~", ["cards"], "id", [], [card("a", false), card("b", true)].map(([k, r]) => [k, { ...r, owner: user }])]]); } await app.end(0);
  d = again(d, { "state.js": STATE, "server.html": clock(150) }); app = await openApp(d);
  const rows = () => { const c = new DatabaseSync(join(d, "data", "board.db"), { readOnly: true }); try { return J(c.prepare("SELECT board, id FROM card ORDER BY board, id").all().map((r) => r.board + r.id)); } finally { c.close(); } };
  ok("a room's clock runs though nobody is in it", await until(() => rows() === '["bluea","reda"]' && ["red", "blue"].every((r) => existsSync(join(d, "data", `${r}-notice.txt`))), 150), rows());
  ok("... and the room is put away again", await until(() => app.rooms.size === 0), app.rooms.size); await app.end(0); const n = said.length; await nap(400); ok("... and it stops with the app", said.length === n, said.slice(n));
  // a clock is no visitor: what a browser kept is over after its days all the same
  const c = copy("cart"); edit(c, { "server.html": [['days="30"', 'days="0.00002"'], [/<wcs-server-env /.exec(readFileSync(join(c, "server.html"), "utf8"))[0], '<wcs-server-schedule every="100" data-wcs="eventToken.fired: tick"></wcs-server-schedule>\n<wcs-server-env ']], "state.js": [["$listKeys", "$eventTokens: [\"tick\"], $on: { tick() {} },\n  $listKeys"]] });
  app = await openApp(c); const cookie = (await app.serve(new Request(`${O}/`))).headers.get("set-cookie").split(";")[0], name = app.who(new Request(`${O}/`, { headers: { cookie } })).name, s = (await app.room(name)).hub.session({ id: "x" }); s.open("p", null); ok("a cart is kept", (await s.push("p", 1, [["~", ["cart", "items"], "id", [], [[null, { id: "tea", count: 1 }]]]])).ok); s.close(); app.rooms.get(name).close(); app.rooms.delete(name);
  const file = /<wcs-server-session path="([^"]+)"/.exec(readFileSync(join(c, "server.html"), "utf8"))[1], kept = () => { const x = new DatabaseSync(join(c, file), { readOnly: true }); try { return x.prepare("SELECT count(*) AS n FROM session").get().n; } finally { x.close(); } }; ok("... and forgotten, whatever the clock does", kept() === 1 && await until(() => kept() === 0, 600), kept()); await app.end(0);
  const { Schedule } = await import("./components.mjs"), far = new Schedule({ every: String(30 * 86400_000) }); let fired = 0; far.addEventListener("wcs-server:fired", () => fired++); await nap(100); far.close(); ok("every 30 days is not at once", fired === 0, fired);
  const { mock } = await import("node:test"), local = (h, m, s, ms = 0) => new Date(2027, 0, 5, h, m, s, ms).getTime(); mock.timers.enable({ apis: ["setTimeout", "Date"], now: local(2, 59, 50) }); let at = [];
  try { const daily = new Schedule({ at: "03:00" }); daily.addEventListener("wcs-server:fired", (e) => at.push(new Date(e.detail.at).toString().slice(0, 21))); mock.timers.tick(9_000); const early = at.length; mock.timers.tick(2_000); mock.timers.tick(86400_000); daily.close(); ok("at 03:00, once a day", early === 0 && at.join() === "Tue Jan 05 2027 03:00,Wed Jan 06 2027 03:00", at); mock.timers.setTime(local(2, 59, 59, 999)); ok("... also when the timer was a millisecond early", Schedule.next({ at: "03:00" })() > 86_000_000); } finally { mock.timers.reset(); }
});

await part("what a page may send, and is sent", async () => {
  const def = () => ({ $remote: { paths: ["items", "!items.*.note"] }, $listKeys: { items: "id" }, items: [{ id: "1", text: "o", note: "server's" }] }), h = createStateHub(def(), { access: { shape: (t) => ({ items: t.list({ id: t.text(9), text: t.text(2000), note: t.maybe(t.text(20)) }, 5000) }), write: ["items"] } }), s = h.session({ id: "a" }); s.open("p", null);
  const r = [s.push("p", 1, [["=", ["items", ["id", "1"]], { id: "1", text: "o", note: "mine" }]]), s.push("p", 2, [["~", ["items"], "id", [], [[null, { id: "2", text: "", note: "mine" }]]]]), s.push("p", 3, [["=", ["items", ["id", "1"]], { id: "1", text: "new" }]])];
  ok("a field that is not shared, inside a row: refused, and nobody is sent it", J(r.map((x) => x.ok)) === "[false,false,true]" && !J(h.session({ id: "b" }).open("q", null)).includes("mine") && h.read((x) => x.items[0].note) === "server's", r);
  for (let i = 0; i < 12000; i++) { const x = h.session({ id: "a" }); x.open(`page-${i}`, null); x.push(`page-${i}`, 1, [["=", ["items", ["id", "1"], "text"], `${i}`]]); x.close(); }
  ok("pages that came and went are not remembered for ever", h.session({ id: "a" }).open("page-2", null).acked === null); const o = h.session({ id: "a" }).open("page-1", null), n = h.session({ id: "a" }).open("page-11999", null); ok("... and one that comes back after that hears that it is not known", o.acked === null && n.acked === 1, o.acked, n.acked);
});
await part("files at once", async () => {
  process.env.GUEST = "1"; const app = await openApp(copy("files")), f = new FormData(); f.append("file", new Blob(["x"]), "a.txt"); const form = new Request(O, { method: "POST", body: f }), type = form.headers.get("content-type"), body = await form.arrayBuffer();
  const send = (body, type) => app.serve(new Request(`${O}/files?room=red`, { method: "POST", body, headers: { origin: O, host: "127.0.0.1", "content-length": String(body.byteLength), "content-type": type } })).then((r) => r.status);
  const all = await Promise.all(Array.from({ length: 60 }, () => send(body, type))); ok("60 files at the same moment, where 20 may be: 20", all.filter((s) => s === 201).length === 20 && all.filter((s) => s === 507).length === 40, all);
  const many = new TextEncoder().encode(`${'--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n\r\n'.repeat(35000)}--b--\r\n`), t = performance.now(), status = await app.serve(new Request(`${O}/files?room=red`, { method: "POST", body: many, headers: { origin: O, host: "127.0.0.1", "content-length": String(many.byteLength), "content-type": "multipart/form-data; boundary=b" } })).then(async (r) => `${r.status} ${await r.text()}`); ok("a form of 35,000 parts is not read to its end", status === "400 more than 200 parts" && performance.now() - t < 100, status, performance.now() - t); await app.end(0);
});
rmSync(T, { recursive: true, force: true });
console.log(process.exitCode ? "failed" : "all right");
process.exit();
