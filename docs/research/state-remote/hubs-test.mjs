// `DATABASE_URL=… node hubs-test.mjs [runs] [seed]`: several hubs over one list in PostgreSQL, changed at random by all of them at once. When it
// is quiet each has what the database has, in its order.
import pg from "pg";
import { Postgres } from "./components/postgres.mjs";
import { createStateHub } from "./dist/server.mjs";
let seed = +(process.argv[3] ?? 1); const runs = +(process.argv[2] ?? 60), rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const db = new pg.Client(process.env.DATABASE_URL); await db.connect(); await db.query("DROP TABLE IF EXISTS hubs");
const attrs = { "url-env": "DATABASE_URL", table: "hubs", columns: "id text, title text, n integer", shared: "" }; await Postgres.start(attrs, { room: null });
const access = { shape: (t) => ({ rows: t.list({ id: t.text(), title: t.maybe(t.text()), n: t.maybe(t.integer()) }) }), write: { "rows.*": true } };
// (`process` stands for another server: what one wrote is told to the others as if it came from elsewhere)
const hubs = []; for (let i = 0; i < 4; i++) { const h = createStateHub({ $remote: { paths: ["rows"] }, $listKeys: { rows: "id" }, rows: [] }, { access }), c = new Postgres(attrs, { room: null, hub: h, bound: { rows: "rows" } }); await c.ready; h.bind(c, { rows: "rows" }); const s = h.session({ id: `u${i}` }); s.page = null; await s.open(crypto.randomUUID(), null); hubs.push({ h, c, s, id: crypto.randomUUID(), seq: 0 }); }
const rowsOf = (x) => x.h.read((s) => JSON.stringify(s.rows.map((r) => [r.id, r.title, r.n]))), quiet = async () => { for (let i = 0; i < 200; i++) { const want = JSON.stringify((await db.query({ text: "SELECT id, title, n::int FROM hubs ORDER BY wcs_at", rowMode: "array" })).rows); if (hubs.every((x) => rowsOf(x) === want)) return null; await new Promise((r) => setTimeout(r, 10)); } return true; };
let bad = 0, kept = 0, refused = 0, made = 0; const quietly = console.error; console.error = () => {};
for (let r = 0; r < runs; r++) {
  await Promise.all(hubs.flatMap((x) => [...Array(1 + rnd(5))].map(async () => {
    const all = x.h.read((s) => s.rows.map((q) => q.id)), id = all[rnd(all.length || 1)], k = rnd(8);
    const ops = k < 3 || !id ? [["~", ["rows"], "id", [], [[null, { id: `r${made++}`, title: "new", n: r }]]]] : k < 6 ? [["=", ["rows", ["id", id], "title"], `t${rnd(99)}`]] : k < 7 ? [["~", ["rows"], "id", [id], []]] : [["~", ["rows"], "id", [], [[null, { id: `x${rnd(5)}`, title: "same key", n: r }]]]];
    const a = await x.s.push(x.id, ++x.seq, ops); if (a.ok) kept++; else refused++;
  })));
  if (await quiet()) { bad++; if (bad < 3) { console.log(`run ${r}:`, ...hubs.map((x) => rowsOf(x).length), hubs.map((x) => rowsOf(x) === JSON.stringify(x.c.rows.map((q) => [q.id, q.title, q.n])))); } }
}
console.log(`${runs} runs: ${kept} kept, ${refused} refused, ${bad} failures`); process.exit(bad ? 1 : 0);
