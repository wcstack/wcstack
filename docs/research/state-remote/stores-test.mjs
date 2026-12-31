// `node stores-test.mjs <runs> <seed>` after a build: two databases that take their time, refuse, lose the connection and are written
// by another program, under pages, methods and handlers that write at random. Checked at every change sent to a page: it is saved.
// `BROKEN=early`: a store that says "saved" before it is — has to be noticed.
globalThis.document = {};
const { createStateHub } = await import("./dist/server.mjs");
let S = +(process.argv[3] ?? 1);
const R = (n) => { S = (S + 0x6d2b79f5) | 0; let t = Math.imul(S ^ (S >>> 15), 1 | S); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); };
const J = JSON.stringify, nap = (n) => new Promise((ok) => setTimeout(ok, n)), log = console.error;
let quiet = 0; console.error = () => { quiet++; };

class Store extends EventTarget {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "told" }], inputs: [{ name: "value" }] };
  static stores = { value: "save" };
  constructor(value, slow) { super(); this.disk = this.known = value; this.slow = slow; this.had = new Set([J(value)]); }
  get value() { return structuredClone(this.known); }
  save(v) {
    // (what was saved before is what the hub puts back: not refused here, see the end of this file)
    const old = this.had.has(J(v)), way = old ? 9 : R(10), based = J(this.known);
    const end = () => {
      if (way === 0) throw Object.assign(new Error("no"), { reason: "constraint" });
      if (way === 1) throw new Error("the connection is lost");
      if (J(this.disk) !== based) { this.known = this.disk; throw { stale: true, value: this.value }; }
      this.disk = this.known = structuredClone(v);
      this.had.add(J(v));
    };
    if (process.env.BROKEN) { nap(1).then(end).catch(() => {}); return; }
    return this.slow && R(3) ? nap(R(3)).then(end) : end();
  }
  /** Another program writes; the hub hears of it now, or finds out when it saves. */
  outside(v, tell) { this.disk = v; this.had.add(J(v)); if (tell) { this.known = v; this.dispatchEvent(new CustomEvent("told", { detail: this.value })); } }
}
const definition = () => ({
  $remote: { paths: ["items", "!items.*.secret", "note"], commands: ["both", "late", "fails"] }, $listKeys: { items: "id" }, $eventTokens: ["hook"],
  $on: { async hook(state, e) { await null; state.items = state.items.concat({ id: e.detail, text: e.detail }); } },
  items: [], note: "", secretCount: 0,
});
const access = { shape: (t) => ({ items: t.list({ id: t.text(9), text: t.text(20) }, 999), note: t.text(20) }), write: { items: true, "items.*": true, note: true }, commands: {
  both: { allow: true, args: (t) => [t.text(20)], returns: (t) => t.text(20), run: (s, { args: [x] }) => { s.items = s.items.concat({ id: x, text: x, secret: "s" + x }); s.note = x; return x; } },
  late: { allow: true, args: (t) => [t.text(20)], returns: (t) => t.text(20), run: async (s, { args: [x], write }) => { await nap(R(2)); await write((s) => { s.note = x; }); return x; } },
  fails: { allow: true, args: (t) => [t.text(20)], run: (s, { args: [x], refuse }) => { s.note = x; s.items = []; refuse("changed my mind"); } } } };

let fail = 0, saved = 0, refused = 0, patches = 0;
const N = +(process.argv[2] ?? 1500);
async function run(i) {
  const bad = (why, ...a) => { fail++; log(`run ${i}: ${why}`, ...a.map((x) => J(x))); };
  const h = createStateHub(definition(), { access }), A = new Store([{ id: "a", text: "a", secret: "sa" }], R(4)), B = new Store("n", R(4));
  h.bind(A, { value: "items" }); h.bind(B, { value: "note" });
  const plain = (rows) => rows.map(({ id, text }) => ({ id, text }));
  // (`of`: what a change is about; the other database may be a step ahead, its half of the next change is not sent yet)
  const same = (when, of = ["items", "note"]) => { const c = h.current(); if (of.includes("items") && J(plain(c.items)) !== J(plain(A.known))) bad(`${when}: rows not saved`, c.items, A.known); if (of.includes("note") && c.note !== B.known) bad(`${when}: note not saved`, c.note, B.known); };
  const sent = []; let ids = 0, open = true;
  const ears = h.session({ id: "ear" });
  ears.open("ear", null);
  ears.addEventListener("wcs-state:patch", (e) => { patches++; sent.push(J(e.detail.ops)); same("sent", e.detail.ops.map((o) => o[1][0])); });
  const pages = ["p", "q"].map((id) => ({ s: h.session({ id }), id, seq: 0 })), all = [];
  const hook = new Store("", 0); hook.constructor.wcBindable.properties.length === 1 && hook.constructor.wcBindable.properties.push({ name: "hook", event: "hook" });
  h.bind(hook, { "eventToken.hook": "hook" });
  const watch = (x, asked) => { all.push(Promise.resolve().then(asked).then((r) => (r?.ok === false ? Promise.reject(new Error(r.reason)) : r)).then(
    () => { saved++; if (!sent.some((s) => s.includes(`"${x}"`))) bad("said to be saved, not sent", x); },
    (e) => { refused++; if (sent.some((s) => s.includes(`"${x}"`))) bad(`refused (${e.message}), and sent`, x); })); };
  for (let k = 0; k < 14; k++) {
    const x = `x${++ids}`, p = pages[R(2)], at = h.current().items, some = at[R(at.length || 1)];
    const way = R(9);
    if (way < 4) {
      const ops = [];
      if (way !== 1) ops.push(["~", ["items"], "id", way === 2 && some ? [some.id] : [], [[null, { id: x, text: x }]]]);
      if (way !== 0) ops.push(["=", ["note"], x]);
      const seq = ++p.seq, go = () => p.s.push(p.id, seq, structuredClone(ops));
      const first = Promise.resolve(go());
      // sent again, as after a cut
      if (R(3) === 0) all.push(first.then(async (r) => { const again = await go(); if (r.ok ? !again.ok || !again.again : again.ok || again.reason !== r.reason) bad("sent again: another answer", r, again); }));
      watch(x, () => first);
    } else if (way === 4) watch(x, () => p.s.call("both", x));
    else if (way === 5) watch(x, () => p.s.call("late", x));
    else if (way === 6) watch(x, () => p.s.call("fails", x));
    else if (way === 7) { // (it does not build on half of a change that needs both databases: nothing could take that back)
      const v = [...A.disk.filter((r) => at.some((o) => o.id === r.id)).slice(-5), { id: x, text: x, secret: "o" }]; A.outside(v, R(2)); }
    else { const waits = []; hook.dispatchEvent(Object.assign(new CustomEvent("hook", { detail: x }), { waitUntil: (w) => waits.push(w) })); all.push(Promise.all(waits).then(() => { if (!sent.some((s) => s.includes(`"${x}"`)) && open) bad("the webhook was told it is saved", x); }, () => {})); }
    if (R(2)) await nap(R(3));
  }
  await Promise.all(all);
  // (a handler that heard of another's failure does not wait for its own write)
  await nap(80);
  same("at the end");
  const now = structuredClone(h.read((s) => ({ items: s.items, note: s.note })));
  if (J(plain(now.items)) !== J(plain(A.known)) || now.note !== B.known) bad("the server's state is not what is saved", now, A.known, B.known);
  // the column no page knows of
  for (const r of A.known) if (r.secret === undefined && !/^x/.test(r.id)) bad("a server's own field is lost", r);
  for (const r of now.items) if ((r.secret ?? null) !== (A.known.find((o) => o.id === r.id)?.secret ?? null)) bad("a server's own field differs", r);
  if (new Set(now.items.map((r) => r.id)).size !== now.items.length) bad("applied twice", now.items);
  if (sent.some((s) => s.includes("secret"))) bad("a server's own field was sent");
}
for (let i = 0; i < N && fail < 8; i += 50) await Promise.all(Array.from({ length: Math.min(50, N - i) }, (_, k) => run(i + k)));
log(`${N} runs: ${saved} saved, ${refused} refused, ${patches} changes sent, ${quiet} lines in the log, ${fail} failures`);
if (fail) process.exitCode = 1;
