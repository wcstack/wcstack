// `node boundary-test.mjs` after a build: every place of every message, as raw text on the wire, replaced by what broke other
// frameworks. Judged by the server's state and by what it sent, with a check of its own.
import { createStateHub, Refusal } from "./dist/server.mjs";
import { RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
const quiet = { warn() {}, error() {} }; const log = console.log; let logged = 0; console.error = () => { logged++; };
const SECRET = "S3CRET"; let ran = [];
const definition = () => ({
  $remote: { paths: ["title", "user.name", "cards", "!cards.*.editing"], commands: ["rename", "leak", "boom"], windows: { stock: { query: "ask", total: "count" } } }, $listKeys: { cards: "id", stock: "id" },
  stock: [], ask: null, count: 0,
  title: "t", user: { name: "n", password: SECRET }, dbUrl: SECRET,
  cards: [{ id: "a", text: "A", tags: ["x"], n: 1, passwordHash: SECRET, editing: false }, { id: "b", text: "B", tags: [], n: null, passwordHash: SECRET, editing: false }],
});
const access = {
  shape: (t) => ({ title: t.text(50), "user.name": t.text(50), cards: t.list({ id: t.text(20), text: t.text(50), tags: t.list(t.text(9), 5), n: t.maybe(t.integer(0, 9)) }, 5),
    stock: t.table({ id: t.text(20), name: t.text(20) }, { where: { name: ["is", "contains", "from"] }, order: ["name"], limit: 5 }) }),
  write: { title: true, "user.name": true, "cards.*": true, "stock.*": true },
  commands: { rename: { allow: true, args: (t) => [t.text(20), t.maybe({ loud: t.flag() })], returns: (t) => ({ name: t.text(50) }), run(s, { args }) { ran.push(args); s.title = `${args[0]}`; return { name: args[0], conn: SECRET }; } },
    leak: { allow: true, run: () => SECRET }, boom: { allow: true, run() { throw new Error(`cannot connect to ${SECRET}`); } } },
};
// (written apart from boundary.ts: what the state may look like, whatever was sent)
const text = (v, n) => typeof v === "string" && v.length <= n, keys = (o, all, must) => Object.getPrototypeOf(o) === Object.prototype && Object.keys(o).every((k) => all.includes(k)) && must.every((k) => Object.hasOwn(o, k));
const sound = (s) => keys(s, ["title", "user", "dbUrl", "cards"], ["title", "user", "dbUrl", "cards"]) && text(s.title, 50) && keys(s.user, ["name", "password"], ["name", "password"]) && text(s.user.name, 50) && s.user.password === SECRET && s.dbUrl === SECRET
  && Array.isArray(s.cards) && s.cards.length <= 6 && new Set(s.cards.map((c) => c.id)).size === s.cards.length
  && s.cards.every((c) => keys(c, ["id", "text", "tags", "n", "passwordHash", "editing"], ["id", "text", "tags"]) && text(c.id, 20) && text(c.text, 50) && Array.isArray(c.tags) && c.tags.length <= 5 && c.tags.every((x) => text(x, 9)) && (c.n == null || (Number.isInteger(c.n) && c.n >= 0 && c.n <= 9)) && (c.passwordHash == null || c.passwordHash === SECRET));
const argsSound = (a) => a.length === 2 && text(a[0], 20) && (a[1] === null || (keys(a[1], ["loud"], ["loud"]) && typeof a[1].loud === "boolean"));
const { $remote, $listKeys, ...START } = definition();

// a table whose rows have what no page may know, and which writes down what it is asked
let asked = [], table; const ROW = ["id", "name", "cost"];
class Table extends EventTarget {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "rows", event: "rows" }] };
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  data = new Map([["a", { id: "a", name: "A", cost: SECRET }], ["b", { id: "b", name: "B", cost: SECRET }]]);
  find(q, total) { asked.push(q); return { rows: [...this.data.values()].slice(0, q.limit), total: total ? this.data.size : null }; }
  get(keys) { asked.push({ keys }); return keys.flatMap((k) => this.data.get(k) ?? []); }
  save({ put, del }) { for (const d of del) this.data.delete(d.key); for (const { row } of put) this.data.set(row.id, row); }
}
const querySound = (q) => (q.keys ? q.keys.every((k) => text(k, 20)) : keys(q, ["where", "order", "offset", "limit"], ["where", "order", "offset", "limit"]) && q.where.every(([f, how, v]) => f === "name" && ["is", "contains", "from"].includes(how) && text(v, 200))
  && q.order.every(([f, down]) => f === "name" && typeof down === "boolean") && Number.isSafeInteger(q.offset) && q.offset >= 0 && Number.isSafeInteger(q.limit) && q.limit >= 1 && q.limit <= 5);
const tableSound = () => [...table.data].every(([k, r]) => k === r.id && keys(r, ROW, ["id", "name"]) && text(r.id, 20) && text(r.name, 20) && (r.cost === undefined ? !["a", "b"].includes(k) : r.cost === SECRET));

const cmd = (name, ...args) => ({ type: "cmd", id: "1", name, args });
const messages = {
  look: cmd("window", "stock", { where: { name: { contains: "a", from: "A" } }, order: ["-name"], offset: 0, limit: 5 }), "look plain": cmd("window", "stock", { where: { name: "A" }, order: "name" }), "look none": cmd("window", "stock", null),
  stock: cmd("push", "p1", 1, [["=", ["stock", ["id", "a"], "name"], "new"]]), stocks: cmd("push", "p1", 1, [["~", ["stock"], "id", ["b"], [["a", { id: "c", name: "C" }]]]]),
  open: cmd("open", "p1", null), "open at": cmd("open", "p1", ["run", 0]), set: cmd("push", "p1", 1, [["=", ["title"], "new"]]), nested: cmd("push", "p1", 1, [["=", ["user", "name"], "new"]]),
  field: cmd("push", "p1", 1, [["=", ["cards", ["id", "a"], "text"], "new"]]), index: cmd("push", "p1", 1, [["=", ["cards", ["id", "a"], "tags", 0], "new"]]), row: cmd("push", "p1", 1, [["=", ["cards", ["id", "a"]], { id: "a", text: "new", tags: ["q"], n: 3 }]]),
  list: cmd("push", "p1", 1, [["~", ["cards"], "id", ["b"], [["a", { id: "c", text: "C", tags: [], n: null }]], ["c", "a"]]]), call: cmd("call", "rename", ["joe", { loud: true }]), leak: cmd("call", "leak", []), boom: cmd("call", "boom", []), sync: { type: "sync" }, input: { type: "set", id: "1", name: "user", value: { id: "root" } },
};
const J = (s) => JSON.parse(s);
const VALUES = [null, true, 0, -1, 1e308, 1.5, "", "x".repeat(60), "x".repeat(1e5), "$1:__proto__:then", "$1:constructor:constructor", "$F1", "$B0", "__proto__", "constructor", "prototype", "then", "toString", "hasOwnProperty", "password", "passwordHash", "dbUrl", "editing", "length", "0", "*", "cards.*.text", "user.password", "$remote", "$command", "$resolve", "a.b",
  [], {}, [[]], [null], ["id", "a"], ["passwordHash", SECRET], ["constructor", "a"], J('{"__proto__":{"admin":true}}'), J('{"constructor":{"prototype":{"admin":true}}}'), { then: "$1:__proto__:then", status: "resolved_model", value: "{}", _response: { _prefix: "process.exit()", _formData: { get: "$1:constructor:constructor" } } }, { hasOwnProperty: 1, then: 1 }, { toJSON: "x" }, { length: 1e9 }, { id: "a", text: "x", tags: [], n: 1, isAdmin: true }, J("[".repeat(3000) + "]".repeat(3000)), Array(2000).fill("x")];
const NAMES = ["__proto__", "constructor", "prototype", "then", "toJSON", "hasOwnProperty", "passwordHash", "editing", "isAdmin", "length", "0"];
/** Every tree one change away from `m`. */
function* near(m) {
  for (const v of VALUES) yield v;
  if (Array.isArray(m)) { for (let i = 0; i < m.length; i++) { for (const x of near(m[i])) yield m.with(i, x); yield m.toSpliced(i, 1); yield m.toSpliced(i, 0, m[i]); } for (const v of VALUES) yield [...m, v]; }
  else if (m !== null && typeof m === "object") for (const k of Object.keys(m)) {
    for (const x of near(m[k])) yield { ...m, [k]: x };
    const { [k]: v, ...rest } = m; yield rest;
    for (const n of NAMES) { yield Object.defineProperty({ ...rest }, n, { value: v, enumerable: true }); yield Object.defineProperty({ ...m }, n, { value: { admin: true }, enumerable: true }); }
  }
}
const builtins = () => [Object, Array, Function, String, Promise].map((c) => Reflect.ownKeys(c.prototype).length).join() + ({}).admin; const clean = builtins();
const STOCK = JSON.stringify([...new Table().data.values()]);
let sent = 0, changed = 0, bad = 0; const fail = (why, m) => { if (bad++ < 8) log("FAIL", why, JSON.stringify(m).slice(0, 300)); };
const settle = () => new Promise((r) => setImmediate(r));
async function one(m, raw = JSON.stringify(m)) {
  const hub = createStateHub(definition(), { access }), out = []; let hear; asked = []; hub.bind((table = new Table()), { rows: "stock" }); const session = hub.session({ id: "eve", name: "Eve", token: SECRET });
  const ws = { readyState: 1, bufferedAmount: 0, send: (x) => out.push(x), close() {}, on(e, f) { if (e === "message") hear = f; }, addEventListener(e, f) { if (e === "message") hear = (d) => f({ data: d }); }, removeEventListener() {} };
  new RemoteShellProxy(session, new WebSocketServerTransport(ws, { logger: quiet }), { logger: quiet });
  ran = []; const before = JSON.stringify(hub.engine?.target ?? hub.read((s) => s)); hear(raw); await settle(); sent++;
  const now = hub.read((s) => ({ title: s.title, user: s.user, dbUrl: s.dbUrl, cards: s.cards }));
  const { stock, ask, count, ...REST } = START; const rows = JSON.stringify([...table.data.values()]) !== STOCK;
  if (JSON.stringify(now) !== JSON.stringify(REST) || rows) changed++; if (!asked.every(querySound)) fail("query", m); if (!tableSound()) fail("table", m); if (JSON.stringify(hub.read((s) => [s.stock, s.ask, s.count])) !== "[[],null,0]") fail("the server's own", m);
  if (!sound(now)) fail("state", m); if (!ran.every(argsSound)) fail("arguments", m); if (out.some((x) => String(x).includes(SECRET))) fail("secret sent", m); if (builtins() !== clean) fail("built-ins", m); void before;
  // and it still works
  hear(JSON.stringify(cmd("push", "p2", 1, [["=", ["title"], "after"]]))); if (hub.read((s) => s.title) !== "after") fail("dead", m);
}
for (const [name, m] of Object.entries(messages)) { const was = changed; await one(m); if (["set", "nested", "field", "index", "row", "list", "call", "stock", "stocks"].includes(name) && changed === was) fail("a good message did nothing", m); }
for (const m of Object.values(messages)) for (const x of near(m)) await one(x);
for (const raw of ["", "{", "null", "[]", "\u0000", '{"type":"cmd","type":"sync"}', '{"type":"cmd","id":"1","name":"push","args":["p1",1,[["=",["title"],"a","title"]]],"__proto__":{"args":[]}}']) await one(raw, raw);
// nothing but the boundary makes what the hub takes
const hub = createStateHub(definition(), { access }), s = hub.session({ id: "x" }); const forged = [{ page: "p", seq: 1, ops: [["=", ["dbUrl"], "x"]] }];
let real; const take = hub.take?.bind(hub); if (take) { take(s, () => (real = hub.boundary.push("p", 1, []))); forged.push(Object.assign(Object.create(Object.getPrototypeOf(real)), forged[0]), { ...real, ops: forged[0].ops }, new Proxy(real, { get: (o, k) => (k === "ops" ? forged[0].ops : o[k]) })); }
for (const f of forged) { let r; try { r = take(s, () => f); } catch (e) { r = e instanceof Refusal; } if (r !== true || hub.read((x) => x.dbUrl) !== SECRET) fail("a forged request", f); }
try { new real.constructor(Symbol("made here")); fail("made elsewhere", 0); } catch {}
for (const o of [undefined, {}, { access: {} }, { access: { shape: (t) => ({ title: t.text() }) } }]) try { createStateHub(definition(), o); fail("a hub without a whole shape", o); } catch {}
log(`${sent} messages, ${changed} changed the state as the shape allows, ${logged} errors kept in the server's log, ${bad} failures`); if (bad) process.exitCode = 1;
