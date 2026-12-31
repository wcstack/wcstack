/**
 * random.test.ts — `$remote` の乱数の試験: ページ・サーバーのメソッド・データベース・ほかのプログラムがでたらめな順に書き、接続が切れ、
 * 保存が遅れたり断られたりしても、約束が保たれる。`REMOTE_RUNS` で回数、`REMOTE_SEED` で始まりを変える。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStateHub } from "../../src/hub";
import { Replica } from "../../src/remote/replica";
import { J, nap, page, quiet, random, wire } from "./support";

const RUNS = Number(process.env.REMOTE_RUNS ?? 20);
const SEED = Number(process.env.REMOTE_SEED ?? 1);
const each = async (run: (seed: number) => Promise<void>, together = 1): Promise<void> => {
  for (let i = 0; i < RUNS; i += together) await Promise.all(Array.from({ length: together }, (_, k) => run(SEED * 7919 + i + k)));
};
let said: string[];
beforeEach(() => {
  said = quiet();
});
/** A store that is slow at times and refuses at times. */
class Store extends EventTarget {
  static wcBindable = { properties: [{ name: "v", event: "v" }], inputs: [{ name: "v" }] };
  static stores = { v: "save" };
  constructor(public v: any, private readonly R: (n: number) => number) { super(); }
  save(v: any): unknown {
    const no = this.R(6) === 0;
    const end = (): void => { if (no) throw { reason: "db" }; this.v = v; };
    return this.R(3) ? nap(this.R(3)).then(end) : end();
  }
}

describe("ページとサーバー（切れる接続の上で）", () => {
  afterEach(() => { wire.lag = () => 0; });

  it("最後には、どのページも、サーバーと、保存されたものと同じになる", async () => {
    let next = 100;
    const definition = (): any => ({
      $remote: { paths: ["title", "user.name", "items", "!items.*.editing", "nums", "rows.*.done"], status: "st" }, $listKeys: { items: "id", rows: "id" },
      title: "t", user: { name: "n", draft: "d" }, nums: [1, 2, 3], st: null,
      items: [1, 2, 3].map((id) => ({ id, text: `a${id}`, tags: ["x"], editing: false })),
      rows: [1, 2, 3].map((id) => ({ id, label: `r${id}`, done: false })),
      get count(): number { return (this as any).items.length; },
      bump(this: any) { this.title += "!"; this.items = this.items.concat({ id: next++, text: "srv", tags: [], editing: false }); },
    });
    const paths = definition().$remote.paths;
    await each(async (seed) => {
      const R = random(seed), pick = (a: any[]): any => a[R(a.length)];
      let refused = 0;
      const maybe = (): true | string => (R(12) === 0 ? (refused++, "no") : true);
      Object.assign(wire, { links: [], lag: () => R(3), user: { id: "u" } });
      const hub: any = (wire.hub = createStateHub(definition(), {
        history: pick([0, 3, 1000]),
        access: {
          shape: (t) => ({ title: t.text(), "user.name": t.maybe(t.text()), items: t.list({ id: t.integer(), text: t.text(), tags: t.list(t.text(), 9) }), nums: t.list(t.integer(), 9), rows: t.list({ id: t.integer(), done: t.maybe(t.flag()) }) }),
          write: Object.fromEntries(["title", "user.name", "items", "items.*", "nums", "rows.*.done"].map((p) => [p, maybe])),
        },
      }));
      const items = new Store(definition().items, R), title = new Store("t", R);
      hub.bind(items, { v: "items" });
      hub.bind(title, { v: "title" });
      const pages = [page(definition()), page(definition())];
      const act = ({ e, s }: ReturnType<typeof page>, c: number): void => {
        const t: any = e.target, n = t.items.length;
        [
          () => { s.title = `t${R(1000)}`; },
          () => { if (t.user) s["user.name"] = `n${R(1000)}`; },
          () => { s.user = { name: `N${R(1000)}`, draft: `mine${c}` }; },
          () => { s.user = null; },
          () => { s.items = [...t.items, { id: next++, text: "new", tags: [], editing: `e${c}` }]; },
          () => { s.items = [{ id: next++, text: "first", tags: [], editing: `e${c}` }, ...t.items]; },
          () => { s.items = t.items.toSpliced(R(n), 1); },
          () => { s.items = [...t.items].sort(() => R(2) - 0.5); },
          () => { if (n) s[`items.${R(n)}.text`] = `x${R(1000)}`; },
          () => { if (n) s[`items.${R(n)}.editing`] = `e${c}`; },
          () => { if (n) s[`items.${R(n)}.tags`] = [`g${R(9)}`]; },
          () => { s.nums = [...t.nums.slice(-4), R(100)]; },
          () => { s[`nums.${R(t.nums.length)}`] = R(100); },
          () => { s[`rows.${R(t.rows.length)}.done`] = R(2) === 1; },
          () => { s.rows = [1, 2, 3].map((id) => ({ id, label: `re${R(9)}`, done: false })).slice(R(2)); },
        ][R(15)]();
      };
      for (let i = 0; i < 30; i++) {
        // a page the server drew, changed before its script connects
        if (i === 12) { const p = page(hub.current(), false); pages.push(p); act(p, 2); setTimeout(p.connect, R(8)); }
        const way = R(16);
        if (way === 0) pick(wire.links)?.cut();
        else if (way === 1) void Promise.resolve().then(() => hub.write((s: any) => s.bump())).catch(() => {});
        else { const c = R(pages.length); act(pages[c], c); if (R(3) === 0) act(pages[c], c); }
        if (R(2)) await nap(R(3));
      }
      for (let i = 0; i < 400 && (pages.some((p) => p.s.st.state !== "live" || p.s.st.pending) || hub.saving()); i++) await nap(5);
      const plain = (d: any): string => J([d.title, d.user, d.nums, d.items.map((r: any) => [r.id, r.text, r.tags])]);
      // (what is on its way to the others)
      await nap(40);
      const agreed = plain(hub.rep.agreed);
      expect(plain(new Replica(hub.engine, hub.engine.target, paths, true).agreed), `seed ${seed}: the server's state`).toBe(agreed);
      expect(J([title.v, items.v.map((r: any) => [r.id, r.text, r.tags])]), `seed ${seed}: what is saved`).toBe(J([hub.rep.agreed.title, hub.rep.agreed.items.map((r: any) => [r.id, r.text, r.tags])]));
      pages.forEach(({ e, stop }, c) => {
        expect(plain(new Replica(e, e.target, paths, false).agreed), `seed ${seed}: page ${c}`).toBe(agreed);
        for (const r of (e.target as any).rows) expect(r.done, `seed ${seed}: rows.${r.id}.done of page ${c}`).toBe(hub.engine.target.rows.find((x: any) => x.id === r.id).done);
        stop();
      });
      expect(J([hub.engine.target.items, hub.engine.target.user]), `seed ${seed}: a page's own`).not.toMatch(/"e\d"|mine/);
      expect(said.filter((x) => !/db|\[object Object\]/.test(x)), `seed ${seed}`).toEqual([]);
      void refused;
    });
  }, 120_000 + RUNS * 1000);
});

/** What two stores and a table have in common: another program, a lost connection, a constraint. */
const lost = (R: (n: number) => number, n: number): void => {
  const way = R(n);
  if (way === 0) throw Object.assign(new Error("no"), { reason: "constraint" });
  if (way === 1) throw new Error("the connection is lost");
};

describe("2 つのデータベース", () => {
  class Db extends EventTarget {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "told" }], inputs: [{ name: "value" }] };
    static stores = { value: "save" };
    disk: any;
    readonly had = new Set<string>();
    constructor(public known: any, private readonly slow: boolean, private readonly R: (n: number) => number) { super(); this.disk = known; this.had.add(J(known)); }
    get value(): any { return structuredClone(this.known); }
    save(v: any): unknown {
      // (what was saved before is what the hub puts back: never refused, or nothing could take back half of a change)
      const old = this.had.has(J(v)), based = J(this.known);
      const end = (): void => {
        if (!old) lost(this.R, 10);
        if (J(this.disk) !== based) { this.known = this.disk; throw { stale: true, value: this.value }; }
        this.disk = this.known = structuredClone(v);
        this.had.add(J(v));
      };
      return this.slow && this.R(3) ? nap(this.R(3)).then(end) : end();
    }
    outside(v: any, tell: boolean): void {
      this.disk = v;
      this.had.add(J(v));
      if (tell) { this.known = v; this.dispatchEvent(new CustomEvent("told", { detail: this.value })); }
    }
  }
  class Hook extends EventTarget { static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "hook", event: "hook" }] }; }

  it("送られる変更は、どれも保存済み。断られた変更は、頼んだ人にだけ知られる", async () => {
    const definition = (): any => ({
      $remote: { paths: ["items", "!items.*.secret", "note"] }, $listKeys: { items: "id" }, $eventTokens: ["hook"],
      $on: { async hook(state: any, e: any) { await null; state.items = state.items.concat({ id: e.detail, text: e.detail }); } },
      items: [], note: "",
    });
    await each(async (seed) => {
      const R = random(seed);
      const access: any = {
        shape: (t: any) => ({ items: t.list({ id: t.text(9), text: t.text(20) }, 999), note: t.text(20) }), write: { items: true, "items.*": true, note: true },
        commands: {
          both: { allow: true, args: (t: any) => [t.text(20)], run: (s: any, { args: [x] }: any) => { s.items = s.items.concat({ id: x, text: x, secret: `s${x}` }); s.note = x; } },
          late: { allow: true, args: (t: any) => [t.text(20)], run: async (_s: any, { args: [x], write }: any) => { await nap(R(2)); await write((s: any) => { s.note = x; }); } },
          fails: { allow: true, args: (t: any) => [t.text(20)], run: (s: any, { args: [x], refuse }: any) => { s.note = x; s.items = []; refuse("changed my mind"); } },
        },
      };
      const h: any = createStateHub(definition(), { access });
      const A = new Db([{ id: "a", text: "a", secret: "sa" }], R(4) > 0, R), B = new Db("n", R(4) > 0, R), hook = new Hook();
      h.bind(A, { value: "items" });
      h.bind(B, { value: "note" });
      h.bind(hook, { "eventToken.hook": "hook" });
      const plain = (rows: any[]): string => J(rows.map(({ id, text }) => ({ id, text })));
      const same = (when: string, of = ["items", "note"]): void => {
        const c = h.current();
        if (of.includes("items")) expect(plain(c.items), `seed ${seed}: ${when}`).toBe(plain(A.known));
        if (of.includes("note")) expect(c.note, `seed ${seed}: ${when}`).toBe(B.known);
      };
      const sent: string[] = [], all: Promise<unknown>[] = [], wrong: unknown[] = [];
      const ears = h.session({ id: "ear" });
      ears.open("ear", null);
      // (the other database may be a step ahead: its half of the next change is not sent yet)
      ears.addEventListener("wcs-state:patch", (e: any) => { sent.push(J(e.detail.ops)); try { same("sent", e.detail.ops.map((o: any) => o[1][0])); } catch (x) { wrong.push(x); } });
      const pages = ["p", "q"].map((id) => ({ s: h.session({ id }), id, seq: 0 }));
      // (a row may be put after the key of one that was refused meanwhile: it is the last one then, for everybody)
      const known = (x: string): boolean => sent.some((s) => s.includes(`"text":"${x}"`) || s.includes(`["note"],"${x}"`));
      const watch = (x: string, r: Promise<any>): void => {
        all.push(r.then((v) => { if (v?.ok === false) throw new Error(v.reason); }).then(() => { if (!known(x)) wrong.push(`seed ${seed}: said to be saved, not sent: ${x}`); }, (e) => { if (known(x)) wrong.push(`seed ${seed}: refused (${e.message}), and sent: ${x}`); }));
      };
      for (let k = 0; k < 14; k++) {
        const x = `x${k}`, p = pages[R(2)], at = h.current().items, some = at[R(at.length || 1)], way = R(9);
        if (way < 4) {
          const ops: any[] = [];
          if (way !== 1) ops.push(["~", ["items"], "id", way === 2 && some ? [some.id] : [], [[null, { id: x, text: x }]]]);
          if (way !== 0) ops.push(["=", ["note"], x]);
          const seq = ++p.seq, go = (): any => p.s.push(p.id, seq, structuredClone(ops)), once = Promise.resolve(go());
          // sent again, as after a cut
          if (R(3) === 0) all.push(once.then(async (r) => { const again = await go(); if (r.ok ? !again.ok || !again.again : again.ok || again.reason !== r.reason) wrong.push([seed, "sent again: another answer", r, again]); }));
          watch(x, once);
        } else if (way < 7) watch(x, Promise.resolve().then(() => p.s.call(["both", "late", "fails"][way - 4], [x])));
        else if (way === 7) A.outside([...A.disk.filter((r: any) => at.some((o: any) => o.id === r.id)).slice(-5), { id: x, text: x, secret: "o" }], R(2) > 0);
        else {
          const waits: Promise<unknown>[] = [];
          hook.dispatchEvent(Object.assign(new CustomEvent("hook", { detail: x }), { waitUntil: (w: Promise<unknown>) => waits.push(w) }));
          all.push(Promise.all(waits).then(() => { if (!known(x)) wrong.push(`seed ${seed}: the webhook was told it is saved: ${x}`); }, () => {}));
        }
        if (R(2)) await nap(R(3));
      }
      await Promise.all(all);
      for (let i = 0; i < 100 && h.saving(); i++) await nap(2);
      await nap(80);
      same("at the end");
      expect(wrong).toEqual([]);
      const now = structuredClone(h.read((s: any) => ({ items: s.items, note: s.note })));
      expect([plain(now.items), now.note], `seed ${seed}: the server's state`).toEqual([plain(A.known), B.known]);
      // the column no page knows of
      for (const r of now.items) expect(r.secret, `seed ${seed}`).toBe(A.known.find((o: any) => o.id === r.id).secret);
      expect(new Set(now.items.map((r: any) => r.id)).size, `seed ${seed}: applied twice`).toBe(now.items.length);
      expect(sent.join()).not.toContain("secret");
    }, 10);
  }, 120_000 + RUNS * 1000);
});

describe("大きな表", () => {
  const cmp = (a: any, b: any): number => (a < b ? -1 : a > b ? 1 : 0);
  type Row = { id: string; owner: string; text: string; n: number; secret?: string };
  class Table extends EventTarget {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "rows", event: "rows" }] };
    static tables = { rows: { find: "find", get: "get", save: "save" } };
    disk = new Map<string, Row>();
    readonly history = new Set<string>();
    calm = false;
    constructor(private readonly slow: boolean, private readonly R: (n: number) => number, private readonly seen: (before: Map<string, Row>, after: Map<string, Row>) => void) {
      super();
      for (const id of "abcdef") this.put({ id, owner: "pq"[R(2)], text: `t${id}`, n: R(5), secret: `S${id}` });
    }
    put(r: Row): void { this.disk.set(r.id, r); this.history.add(J([r.id, r.owner, r.text, r.n])); }
    private late(f: () => unknown): unknown { return this.slow && !this.calm && this.R(3) ? nap(this.R(3)).then(f) : f(); }
    all({ where, order, offset, limit }: any): { rows: Row[]; total: number } {
      const rows: any[] = [...this.disk.values()].filter((r: any) => where.every(([f, how, v]: any) => (how === "is" ? r[f] === v : how === "contains" ? r[f].includes(v) : how === "from" ? r[f] >= v : r[f] <= v)));
      rows.sort((a, b) => { for (const [f, down] of order) { const c = cmp(a[f], b[f]); if (c) return down ? -c : c; } return cmp(a.id, b.id); });
      return { rows: structuredClone(rows.slice(offset, offset + limit)), total: rows.length };
    }
    find(q: any, total: boolean): unknown { return this.late(() => { if (!this.calm && this.R(40) === 0) throw new Error("the connection is lost"); const r = this.all(q); return total ? r : { rows: r.rows }; }); }
    get(keys: string[]): unknown { return this.late(() => keys.flatMap((k) => (this.disk.has(k) ? [structuredClone(this.disk.get(k))] : []))); }
    save({ put, del }: any): unknown {
      const no = this.R(8) === 0;
      return this.late(() => {
        if (no) throw Object.assign(new Error("no"), { reason: "constraint" });
        const same = (k: string, was: unknown): boolean => J(this.disk.get(k)) === J(was);
        if (!(put.every((p: any) => same(p.row.id, p.was)) && del.every((d: any) => same(d.key, d.was)))) throw { stale: true };
        const before = structuredClone(this.disk);
        for (const d of del) this.disk.delete(d.key);
        for (const { row } of put) this.put({ id: row.id, owner: row.owner, text: row.text, n: row.n, secret: row.secret });
        this.seen(before, this.disk);
      });
    }
    tell(): void { this.dispatchEvent(new Event("rows")); }
  }
  class Hook extends EventTarget { static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "hook", event: "hook" }] }; }

  it("ページは尋ねた行だけを持ち、保存された値だけを見て、規則の外の行を変えられない", async () => {
    const definition = (): any => ({
      $remote: { paths: ["note"], windows: { items: { query: "ask", total: "count" } } }, $listKeys: { items: "id" }, $eventTokens: ["hook"],
      $on: { hook(state: any, e: any) { state.items = state.items.concat({ id: e.detail, owner: "srv", text: e.detail, n: 1, secret: "H" }); } },
      items: [], count: 0, note: "", ask: null,
    });
    const own = ({ user, row, next }: any): boolean => (row ?? next).owner === user.id;
    const access: any = {
      shape: (t: any) => ({ note: t.text(20), items: t.table({ id: t.text(9), owner: t.text(9), text: t.text(20), n: t.integer(0, 99) }, { where: { owner: "is", text: "contains", n: ["from", "to"] }, order: ["text", "n"], limit: 5 }) }),
      write: { note: true, "items.*": { add: own, change: own, remove: own }, "items.*.owner": false, "items.*.n": true },
      commands: {
        // (a field the page cannot see, of rows no page may have)
        bump: { allow: true, args: (t: any) => [t.text(20)], async run(s: any, { args: [x] }: any) { const rows = s.$remoteRows("items"), all = await rows.find({ where: { n: { to: 2 } } }); await rows.change(all.map((r: Row) => ({ id: r.id, text: x }))); } },
        swap: { allow: true, args: (t: any) => [t.text(20)], run(s: any, { args: [x] }: any) { const rows = s.$remoteRows("items"); s.note = x; rows.put({ id: "a", owner: "p", text: x, n: 3 }); rows.change({ id: "a", secret: "new" }); rows.remove("b"); s.items = s.items.concat({ id: x, owner: "srv", text: x, n: 0, secret: "W" }); } },
      },
    };
    await each(async (seed) => {
      const R = random(seed), pick = (a: any): any => a[R(a.length)], wrong: unknown[] = [], bad = (...a: unknown[]): void => void wrong.push([seed, ...a]);
      // the rules, once more, from what the store was made to hold: `by` is whose changes are on their way (null: more than one's)
      const by = R(2) ? pick("pq") : null;
      const T = new Table(R(4) > 0, R, (b, a) => {
        if (by) for (const k of new Set([...b.keys(), ...a.keys()])) {
          const x = b.get(k), y = a.get(k);
          if (J(x) === J(y)) continue;
          if (x && y ? x.owner !== y.owner || (x.owner !== by && x.text !== y.text) : (x ?? y)!.owner !== by) bad(`a change ${by} may not make`, x, y);
          if (x && y && x.secret !== y.secret) bad("a server's own field changed", x, y);
        }
      });
      const h: any = createStateHub(definition(), { access }), hook = new Hook(), texts: string[] = [], all: Promise<unknown>[] = [];
      h.bind(T, { rows: "items" });
      h.bind(hook, { "eventToken.hook": "hook" });
      const pages = ["p", "q", "p"].map((id, i) => {
        const P: any = { id: `${id}${i}`, s: h.session({ id }), doc: { items: [], count: 0, note: "" }, seq: 0, query: null };
        P.s.addEventListener("wcs-state:patch", (e: any) => {
          const d = e.detail;
          texts.push(J(d));
          if (d.ops?.some((o: any) => o[1][0] === "items")) bad("a table's change went to everyone", d);
          for (const [w, at, a, del, put, order] of [...(d.ops ?? []), ...(d.win ?? [])]) {
            if (w === "=" && at.length === 1) P.doc[at[0]] = structuredClone(a);
            else if (w === "=") P.doc.items.find((r: Row) => r.id === at[1][1])[at[2]] = a;
            else {
              const l = P.doc.items.filter((r: Row) => !del.includes(r.id));
              if (order) l.sort((x: Row, y: Row) => order.indexOf(x.id) - order.indexOf(y.id));
              for (const [after, r] of put) l.splice(after === null ? 0 : l.findIndex((x: Row) => x.id === after) + 1, 0, structuredClone(r));
              P.doc.items = l;
            }
          }
          for (const r of P.doc.items) if (!T.history.has(J([r.id, r.owner, r.text, r.n]))) bad("a row that was never saved", r, d);
          if (P.doc.items.length > 5) bad("more than it may ask for");
        });
        P.s.open(P.id, null);
        P.ask = (q: any): Promise<unknown> => { P.query = q; return Promise.resolve().then(() => P.s.window("items", q)).catch(() => { if (P.query === q) P.query = "?"; }); };
        all.push(P.ask({ order: "text", limit: 3 }));
        return P;
      });
      const watch = (x: string, r: () => any): void => {
        all.push(Promise.resolve().then(r).then((v) => { if (v?.ok === false) throw new Error(v.reason); }).catch((e) => { if (texts.some((t) => t.includes(`"${x}"`))) bad(`refused (${e.message}), and sent`, x); }));
      };
      for (let k = 0; k < 14; k++) {
        const x = `x${k}`, P = by ? pages.find((q) => q.s.user.id === by) : pick(pages), some = R(4) && P.doc.items.length ? pick(P.doc.items).id : pick([...T.disk.keys()]), who = P.s.user.id, way = by ? pick([0, 1, 2, 3, 4, 5, 6, 10]) : R(11);
        const push = (...ops: any[]): void => watch(x, () => P.s.push(P.id, ++P.seq, ops));
        if (way === 0) all.push(P.ask({ where: pick([{}, { owner: pick("pq") }, { text: { contains: pick("xt1") } }, { n: { from: 1, to: 3 } }]), order: pick(["text", "-text", "n", ["-n", "text"]]), offset: R(3), limit: 1 + R(5) }));
        else if (way === 1) push(["~", ["items"], "id", [], [[null, { id: x, owner: R(5) ? who : "q", text: x, n: R(5) }]]]);
        else if (way === 2) push(["=", ["items", ["id", some], "text"], x]);
        else if (way === 3) push(["=", ["items", ["id", some], "n"], R(9)], ["=", ["note"], x]);
        else if (way === 4) push(["~", ["items"], "id", [some], []]);
        else if (way === 5) push(["~", ["items"], "id", R(2) ? [some] : [], [[null, { id: some, owner: who, text: x, n: 1 }]]]);
        else if (way === 6) push(["=", ["items", ["id", some]], { id: some, owner: pick("pq"), text: x, n: 2 }]);
        else if (way < 9) watch(x, () => P.s.call(way === 7 ? "bump" : "swap", [x]));
        else if (way === 9) { const w: Promise<unknown>[] = []; hook.dispatchEvent(Object.assign(new CustomEvent("hook", { detail: x }), { waitUntil: (p: Promise<unknown>) => w.push(p) })); watch(x, () => Promise.all(w)); }
        else { if (R(2)) T.disk.delete(some); else T.put({ id: pick([some, x]), owner: pick("pq"), text: `o${x}`, n: R(5), secret: "O" }); T.tell(); }
        if (R(2)) await nap(R(3));
      }
      await Promise.all(all);
      T.calm = true;
      T.tell();
      for (let i = 0; i < 100 && h.saving(); i++) await nap(2);
      await nap(10);
      for (const P of pages) {
        if (P.query === "?") continue;
        const q = P.query, order = [q.order].flat().map((f: string) => (f[0] === "-" ? [f.slice(1), true] : [f, false]));
        const where = Object.entries(q.where ?? {}).flatMap(([f, v]: any) => (typeof v === "object" ? Object.entries(v).map(([how, y]) => [f, how, y]) : [[f, "is", v]]));
        const want = T.all({ where, order, offset: q.offset ?? 0, limit: q.limit });
        expect([P.doc.items, P.doc.count], `seed ${seed}: ${P.id} asked ${J(q)}`).toEqual([want.rows.map(({ secret: _, ...r }) => r), want.total]);
      }
      expect(h.read((s: any) => s.items), `seed ${seed}: rows stay in the server's state`).toEqual([]);
      expect(texts.join()).not.toContain("secret");
      expect(new Set(pages.map((P) => P.doc.note))).toEqual(new Set([h.current().note]));
      expect(wrong).toEqual([]);
    }, 10);
  }, 120_000 + RUNS * 1000);
});
