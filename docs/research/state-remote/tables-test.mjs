// `node tables-test.mjs <runs> <seed>` after a build: a table no page has whole, slow, refusing, and written by another program,
// under pages that ask for other rows, change what they see (and what they do not), and methods that use `$remoteRows`.
// The test keeps its own idea of each page and of the rules. `BROKEN=stale|rules|refresh`: has to be noticed.
globalThis.document = {};
const { createStateHub } = await import("./dist/server.mjs");
let S = +(process.argv[3] ?? 1); const BROKEN = process.env.BROKEN;
const R = (n) => { S = (S + 0x6d2b79f5) | 0; let t = Math.imul(S ^ (S >>> 15), 1 | S); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); };
const J = JSON.stringify, nap = (n) => new Promise((ok) => setTimeout(ok, n)), pick = (a) => a[R(a.length)], log = console.error;
let quiet = 0; console.error = () => { quiet++; };
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
class Table extends EventTarget {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "rows", event: "rows" }] };
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  disk = new Map(); history = new Set(); undoing = 0;
  constructor(slow, seen) { super(); this.slow = slow; this.seen = seen; for (const id of ["a", "b", "c", "d", "e", "f"]) this.put({ id, owner: pick(["p", "q"]), text: `t${id}`, n: R(5), secret: `S${id}` }); }
  put(r) { this.disk.set(r.id, r); this.history.add(J([r.id, r.owner, r.text, r.n])); }
  late(fn) { return this.slow && R(3) ? nap(R(3)).then(fn) : fn(); }
  all({ where = [], order = [], offset = 0, limit = Infinity }) {
    const rows = [...this.disk.values()].filter((r) => where.every(([f, how, v]) => (how === "is" ? r[f] === v : how === "contains" ? r[f].includes(v) : how === "from" ? r[f] >= v : r[f] <= v)));
    rows.sort((a, b) => { for (const [f, down] of order) { const c = cmp(a[f], b[f]); if (c) return down ? -c : c; } return cmp(a.id, b.id); });
    return { rows: structuredClone(rows.slice(offset, offset + limit)), total: rows.length };
  }
  find(q, total) { return this.late(() => { if (R(40) === 0) throw new Error("the connection is lost"); const r = this.all(q); return total ? r : { rows: r.rows }; }); }
  get(keys) { return this.late(() => keys.flatMap((k) => (this.disk.has(k) ? [structuredClone(this.disk.get(k))] : []))); }
  save({ put, del }) {
    const no = R(8) === 0;
    return this.late(() => {
      if (no) throw Object.assign(new Error("no"), { reason: "constraint" });
      const same = (k, was) => J(this.disk.get(k)) === J(was);
      if (BROKEN !== "stale" && !(put.every((p) => same(p.row.id, p.was)) && del.every((d) => same(d.key, d.was)))) throw { stale: true };
      const before = structuredClone(this.disk);
      for (const d of del) this.disk.delete(d.key);
      for (const { row } of put) this.put({ id: row.id, owner: row.owner, text: row.text, n: row.n, secret: row.secret });
      this.seen(before, this.disk);
    });
  }
  tell() { this.dispatchEvent(new Event("rows")); }
}
const definition = () => ({ $remote: { paths: ["note"], windows: { items: { query: "ask", total: "count" } }, commands: ["bump", "swap"] }, $listKeys: { items: "id" }, $eventTokens: ["hook"],
  $on: { hook(state, e) { state.items = state.items.concat({ id: e.detail, owner: "srv", text: e.detail, n: 1, secret: "H" }); } },
  items: [], count: 0, note: "", ask: null });
const own = ({ user, row, next }) => (row ?? next).owner === user.id;
const access = {
  shape: (t) => ({ note: t.text(20), items: t.table({ id: t.text(9), owner: t.text(9), text: t.text(20), n: t.integer(0, 99) }, { where: { owner: "is", text: "contains", n: ["from", "to"] }, order: ["text", "n"], limit: 5 }) }),
  write: { note: true, "items.*": BROKEN === "rules" ? true : { add: own, change: own, remove: own }, "items.*.owner": BROKEN === "rules", "items.*.n": true },
  commands: {
    // (a field the page cannot see, of rows no page may have)
    bump: { allow: true, args: (t) => [t.text(20)], async run(s, { args: [x] }) { const rows = s.$remoteRows("items"), all = await rows.find({ where: { n: { to: 2 } } }); await rows.change(all.map((r) => ({ id: r.id, text: x }))); } },
    swap: { allow: true, args: (t) => [t.text(20)], run(s, { args: [x] }) { const rows = s.$remoteRows("items"); s.note = x; rows.put({ id: "a", owner: "p", text: x, n: 3 }); rows.change({ id: "a", secret: "new" }); rows.remove("b"); s.items = s.items.concat({ id: x, owner: "srv", text: x, n: 0, secret: "W" }); } },
  } };
let fail = 0, saved = 0, refused = 0, sentRows = 0;
const N = +(process.argv[2] ?? 1500);
async function run(i) {
  const bad = (why, ...a) => { fail++; log(`run ${i}: ${why}`, ...a.map((x) => J(x))); };
  let by = null;
  // the rules, once more, from what the store was made to hold: `by` is whose changes are on their way (null: more than one, or the server's)
  const T = new Table(R(4), (b, a) => { if (!by) return; for (const k of new Set([...b.keys(), ...a.keys()])) { const x = b.get(k), y = a.get(k); if (J(x) === J(y)) continue; if (x && y ? x.owner !== y.owner || (x.owner !== by && x.text !== y.text) : (x ?? y).owner !== by) bad(`a change ${by} may not make`, x, y); if (x && y && x.secret !== y.secret) bad("a server's own field changed", x, y); } });
  const h = createStateHub(definition(), { access }); h.bind(T, { rows: "items" });
  const hook = new (class extends EventTarget { static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "hook", event: "hook" }] }; })(); h.bind(hook, { "eventToken.hook": "hook" });
  const texts = [];
  const page = (id) => {
    const P = { id, s: h.session({ id }), doc: { items: [], count: 0, note: "" }, seq: 0, query: null };
    P.s.addEventListener("wcs-state:patch", (e) => {
      const d = e.detail; texts.push(J(d));
      if (d.ops?.some((o) => o[1][0] === "items")) bad("a table's change went to everyone", d);
      for (const op of [...(d.ops ?? []), ...(d.win ?? [])]) {
        const [w, at, a, del, put, order] = op;
        if (w === "=" && at.length === 1) P.doc[at[0]] = structuredClone(a);
        else if (w === "=") P.doc.items.find((r) => r.id === at[1][1])[at[2]] = a;
        else { let l = P.doc.items.filter((r) => !del.includes(r.id)); if (order) l.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id)); for (const [after, r] of put) l.splice(after === null ? 0 : l.findIndex((x) => x.id === after) + 1, 0, structuredClone(r)); P.doc.items = l; }
      }
      for (const r of P.doc.items) { sentRows++; if (!T.history.has(J([r.id, r.owner, r.text, r.n]))) { bad("a row that was never saved", r, d); break; } }
      if (P.doc.items.length > 5) bad("more than it may ask for", P.doc.items);
    });
    P.s.open(id, null);
    P.ask = (q) => { P.query = q; return Promise.resolve().then(() => P.s.window("items", q)).catch(() => { if (P.query === q) P.query = "?"; }); };
    return P;
  };
  const pages = [page("p"), page("q"), page("p")], all = [];
  pages[2].id = "p2"; pages[2].s.open("p2", null); for (const P of pages) all.push(P.ask({ order: "text", limit: 3 }));
  const single = R(2) === 0; if (single) by = pick(["p", "q"]);
  let ids = 0;
  const watch = (x, r) => { all.push(Promise.resolve(r).then((v) => (v?.ok === false ? Promise.reject(new Error(v.reason)) : v)).then(() => { saved++; }, (e) => { refused++; if (texts.some((t) => t.includes(`"${x}"`))) bad(`refused (${e.message}), and sent`, x); })); };
  for (let k = 0; k < 14; k++) {
    const x = `x${++ids}`, P = single ? pages.find((q) => q.s.user.id === by) : pick(pages), some = R(4) && P.doc.items.length ? pick(P.doc.items).id : pick([...T.disk.keys()]), who = P.s.user.id, way = single ? pick([0, 1, 2, 3, 4, 5, 6, 10]) : R(11);
    const push = (...ops) => watch(x, Promise.resolve().then(() => P.s.push(P.id, ++P.seq, ops)));
    if (way === 0) all.push(P.ask({ where: pick([{}, { owner: pick(["p", "q"]) }, { text: { contains: pick(["x", "t", "1"]) } }, { n: { from: 1, to: 3 } }]), order: pick(["text", "-text", "n", ["-n", "text"]]), offset: R(3), limit: 1 + R(5) }));
    else if (way === 1) push(["~", ["items"], "id", [], [[null, { id: x, owner: R(5) ? who : "q", text: x, n: R(5) }]]]);
    else if (way === 2) push(["=", ["items", ["id", some], "text"], x]);
    else if (way === 3) push(["=", ["items", ["id", some], "n"], R(9)], ["=", ["note"], x]);
    else if (way === 4) push(["~", ["items"], "id", [some], []]);
    else if (way === 5) push(["~", ["items"], "id", R(2) ? [some] : [], [[null, { id: some, owner: who, text: x, n: 1 }]]]);
    else if (way === 6) push(["=", ["items", ["id", some]], { id: some, owner: pick(["p", "q"]), text: x, n: 2 }]);
    else if (way === 7) watch(x, Promise.resolve().then(() => P.s.call("bump", [x])));
    else if (way === 8) watch(x, Promise.resolve().then(() => P.s.call("swap", [x])));
    else if (way === 9) { const w = []; hook.dispatchEvent(Object.assign(new CustomEvent("hook", { detail: x }), { waitUntil: (p) => w.push(p) })); watch(x, Promise.all(w)); }
    else { if (R(2)) T.disk.delete(some); else T.put({ id: pick([some, x]), owner: pick(["p", "q"]), text: `o${x}`, n: R(5), secret: "O" }); if (BROKEN !== "refresh") T.tell(); }
    if (R(2)) await nap(R(3));
  }
  await Promise.all(all); T.slow = 0; T.find = (q, total) => { const r = T.all(q); return total ? r : { rows: r.rows }; }; if (BROKEN !== "refresh") T.tell(); await nap(80);
  for (const P of pages) {
    if (P.query === "?") continue;
    const q = P.query, o = [].concat(q.order ?? []).map((f) => (f[0] === "-" ? [f.slice(1), true] : [f, false]));
    const where = Object.entries(q.where ?? {}).flatMap(([f, v]) => (typeof v === "object" ? Object.entries(v).map(([how, y]) => [f, how, y]) : [[f, "is", v]]));
    const want = T.all({ where, order: o, offset: q.offset ?? 0, limit: q.limit ?? 5 });
    if (J(P.doc.items) !== J(want.rows.map(({ secret, ...r }) => r)) || P.doc.count !== want.total) bad("a page has other rows than it asked for", q, P.doc.items, want.rows, P.doc.count, want.total);
  }
  if (h.read((s) => s.items.length)) bad("rows stay in the server's state", h.read((s) => s.items));
  if (texts.some((t) => t.includes("secret"))) bad("a server's own field was sent");
  for (const [k, r] of T.disk) if (r.owner === undefined) bad("half a row", r);
  if (J([...new Set(pages.map((P) => P.doc.note))]) !== J([h.current().note])) bad("notes differ", pages.map((P) => P.doc.note));
}
for (let i = 0; i < N && fail < 8; i += 50) await Promise.all(Array.from({ length: Math.min(50, N - i) }, (_, k) => run(i + k)));
log(`${N} runs: ${saved} saved, ${refused} refused, ${sentRows} rows looked at, ${quiet} lines in the log, ${fail} failures`);
if (fail) process.exitCode = 1;
