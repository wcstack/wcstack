// The sync part alone (sync.mjs, under an app's own server: sync-only/), in Chromium; and what does not start.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import WebSocket from "ws";
import { createSync } from "./sync.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const T = mkdtempSync(join(tmpdir(), "sync-")), PORT = 4640, O = `http://127.0.0.1:${PORT}`, DB = join(T, "app.db"), here = new URL(".", import.meta.url).pathname;
let bad = 0; const ok = (name, v, ...more) => { console.log(v ? "ok  " : "FAIL", name, ...(v ? [] : more)); if (!v) bad++; };
const nap = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 5000) => { const end = Date.now() + ms; for (;;) { if (await f()) return true; if (Date.now() > end) return false; await nap(20); } };
const db = new DatabaseSync(DB); db.exec(readFileSync(join(here, "sync-only/schema.sql"), "utf8")); const rows = (list = "home") => db.prepare("SELECT body FROM tasks WHERE list_id = ? ORDER BY rowid").all(list).map((r) => r.body).join();
const tables = db.prepare("SELECT group_concat(sql) AS s FROM sqlite_master").get().s;
let child; const up = () => new Promise((r) => { child = spawn("node", [join(here, "sync-only/server.mjs")], { env: { ...process.env, PORT, DB } }); child.stdout.on("data", r); child.stderr.on("data", (d) => process.env.LOUD && console.error(String(d))); }), down = (s) => new Promise((r) => { child.once("exit", r); child.kill(s); });
await up();
const browser = await chromium.launch(), page = async (user, list = "home") => { const c = await browser.newContext(); if (user) await c.addCookies([{ name: "user", value: user, url: O }]); const p = await c.newPage(); await p.goto(`${O}/?list=${list}`); return p; };
const state = (p) => p.textContent("#sync"), live = (p) => until(async () => (await state(p)) === "live"), items = (p) => p.$$eval("li span", (e) => e.map((x) => x.textContent).join()), add = async (p, t) => { await p.fill("#draft", t); await p.click("#add"); };
try {
  const a = await page("ann"), b = await page("bob"), w = await page("bob", "work");
  ok("the page's own HTML, and the values of the app's tables", await live(a) && await live(b) && await live(w) && await a.inputValue("#title") === "家のこと" && await w.inputValue("#title") === "仕事");
  await add(a, "牛乳"); ok("a row: the other page, and the app's table in its own words", await until(async () => await items(b) === "牛乳" && rows() === "牛乳"));
  await b.check("li input"); ok("a field: `done` is the table's done_at", await until(async () => await a.isChecked("li input") && db.prepare("SELECT done_at FROM tasks").get().done_at !== null));
  await a.fill("#title", "家"); await a.press("#title", "Enter"); ok("a value", await until(async () => await b.inputValue("#title") === "家" && db.prepare("SELECT name FROM lists WHERE id = 'home'").get().name === "家"));
  await b.fill("#title", "ぼくの"); await b.press("#title", "Enter"); ok("a rule: taken back, with its reason", await until(async () => await b.inputValue("#title") === "家" && /持ち主だけ/.test(await b.textContent("#error"))));
  await add(a, ""); ok("the store refuses: taken back, with its reason", await until(async () => /空の項目/.test(await a.textContent("#error"))) && await items(a) === "牛乳" && rows() === "牛乳");
  await fetch(`${O}/imported?list=home`, { method: "POST" }); ok("another part of the app writes: the pages follow", await until(async () => await items(b) === "牛乳,取り込んだ行"));
  // nobody said that the table changed: the store sees it, and the change is done on top
  db.exec("INSERT INTO tasks VALUES ('home', 'x', '黙って', NULL); UPDATE tasks SET body = '豆乳' WHERE body = '牛乳'"); await b.uncheck("li input"); ok("... also when nobody said so: both are kept", await until(async () => await items(a) === "豆乳,取り込んだ行,黙って" && !(await a.isChecked("li input"))) && db.prepare("SELECT count(*) AS n FROM tasks WHERE body = '豆乳' AND done_at IS NULL").get().n === 1, await items(a));
  ok("another list has none of it", await items(w) === "" && rows("work") === "");
  await down("SIGKILL"); await until(async () => await state(a) === "offline"); await add(a, "切れている間"); await up(); ok("killed and started: nothing is lost", await live(a) && await live(b) && await until(async () => /切れている間/.test(await items(b)) && /切れている間/.test(rows())));
  const n = await page(null); ok("nobody signed in: told so", await until(async () => await state(n) === "signed-out"));
  const from = (origin, host = `127.0.0.1:${PORT}`) => new Promise((r) => { const s = new WebSocket(`ws://127.0.0.1:${PORT}/wcs-state?list=home`, { origin, headers: { cookie: "user=ann", host } }); s.on("open", () => { s.close(); r("in"); }); s.on("unexpected-response", (_, x) => r(x.statusCode)); s.on("error", () => {}); });
  ok("a page of another site, or this one under another name, is not let in", await from("http://evil.example") === 401 && await from("http://evil.example", "evil.example") === 401 && await from(O) === "in");
  ok("the app's tables are as they were", db.prepare("SELECT group_concat(sql) AS s FROM sqlite_master").get().s === tables);
  await down("SIGTERM"); ok("ended by itself", child.exitCode === 0);
} finally { await browser.close(); child.kill("SIGKILL"); db.close(); rmSync(T, { recursive: true, force: true }); }

// what is forgotten does not start
const base = { state: { $remote: { paths: ["title", "items"] }, $listKeys: { items: "id" }, title: "", items: [] }, access: { authenticate: () => null, rooms: false, shape: (t) => ({ title: t.text(9), items: t.list({ id: t.id() }, 9) }), write: { title: true, "items.*": true } }, stores: { title: { load: () => "", save() {} }, items: { load: () => [], save() {} } } };
const why = (more) => createSync({ ...base, ...more }).then(async (s) => { await s.end(0); return "started"; }, (e) => e.message), no = async (name, re, more) => { const w = await why(more); ok(name, re.test(w), w); };
await no("(all there: it starts)", /^started$/, {});
await no("no store for a shared path", /"items" is shared and nothing keeps it/, { stores: { title: base.stores.title } });
await no("... said to be gone one day: it starts", /^started$/, { stores: { title: base.stores.title }, unsaved: ["items"] });
await no("unsaved, and there is a store", /unsaved: "title"/, { unsaved: ["title"] });
await no("a store that cannot save", /"items" needs save\(\)/, { stores: { ...base.stores, items: { load: () => [] } } });
await no("a store for what is not there", /./, { stores: { ...base.stores, titel: base.stores.title } }).then(() => {}); ok("... and says which", /titel/.test(await why({ stores: { ...base.stores, titel: base.stores.title } })), await why({ stores: { ...base.stores, titel: base.stores.title } }));
await no("no shape", /shape/, { access: { ...base.access, shape: undefined } });
await no("authenticate that is async", /no async/, { access: { ...base.access, authenticate: async () => null } });
// an app's server that does not ask `allowed` before it connects
{ const s = await createSync({ ...base, access: { ...base.access, authenticate: () => ({ user: { id: "x" } }) } }), { Socket } = await import("./sync.mjs"), dial = async (origin) => { let code = "in"; const k = new Socket({ send() {}, close: (c) => { code = c; } }); await s.connect(new Request("http://shop.example/wcs-state", { headers: { host: "shop.example", ...(origin ? { origin } : {}) } }), k); return code; };
  ok("a server that forgot to ask where a socket comes from: another site is not let in", await dial("http://evil.example") === 1008 && await dial(null) === 1008 && await dial("http://shop.example") === "in"); await s.end(0); }
// a table of $remote.windows, with the app's own functions
{ const all = [...Array(1000)].map((_, i) => ({ id: i, n: i })), W = { state: { $remote: { windows: { items: { query: "q" } } }, $listKeys: { items: "id" }, items: [], q: {} }, access: { ...base.access, shape: (t) => ({ items: t.table({ id: t.id(), n: t.integer() }, { where: { n: ["from"] }, order: ["n"], limit: 10 }) }), write: { "items.*": true } }, stores: { items: { find: ({ where, limit }) => ({ rows: all.filter((r) => where.every(([f, , v]) => r[f] >= v)).slice(0, limit), total: null }), get: (keys) => all.filter((r) => keys.includes(r.id)), save: ({ put }) => { for (const { row } of put) all[row.id] = row; } } } };
  const s = await createSync(W), hub = s.rooms.values().next().value.hub, one = hub.session({ id: "x" }), got = []; one.addEventListener("wcs-state:patch", (e) => got.push(e.detail)); await one.open("p", null); await one.window("items", { where: { n: { from: 500 } }, order: "n", limit: 10 }); const r = await one.push("p", 1, [["=", ["items", ["id", 503], "n"], 7777]]); ok("a table: only the rows asked for, saved by the app", r.ok && all[503].n === 7777 && JSON.stringify(got).includes("509") && !JSON.stringify(got).includes('"id":510'), r, JSON.stringify(got).slice(0, 300)); await s.end(0);
  await no("... without find", /"items" needs find\(\)/, { ...W, stores: { items: base.stores.items } }); }
console.log(bad ? `${bad} failures` : "all right"); process.exit(bad ? 1 : 0);
