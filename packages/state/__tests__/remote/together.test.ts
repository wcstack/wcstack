// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStateHub } from "../../src/hub";

/**
 * 1 つの変更が、同じデータベースのいくつもの表に及ぶときの保存（`static tables` の `together`）。
 * 法則: データベースが確定した姿のどれを見ても、2 つの表は揃っている。
 */
type Row = { id: string; n: number };
const J = JSON.stringify;
/** 表の名前から、行へ。`commits` は、確定のたびの全体の写し。 */
class Database {
  tables: Record<string, Map<string, Row>> = { orders: new Map([["a", { id: "a", n: 1 }]]), stock: new Map([["a", { id: "a", n: 1 }]]) };
  commits: string[] = [];
  calls: string[] = [];
  slow = false;
  /** 次の確定の前に呼ぶ。投げれば、何も残らない。 */
  before: ((undo: boolean) => void) | null = null;
  private line: Promise<unknown> = Promise.resolve();
  commit(all: { core: any; name: string; changes: any }[], undo: boolean): unknown {
    const go = (): void => {
      this.calls.push(`${undo ? "undo " : ""}${all.map((x) => x.core.table).join("+")}`);
      this.before?.(undo);
      const next = Object.fromEntries(Object.entries(this.tables).map(([k, v]) => [k, new Map(v)]));
      for (const { core, name, changes } of all) {
        expect(name).toBe("rows");
        const t = next[core.table];
        for (const { key, was } of [...changes.del, ...changes.put.map((p: any) => ({ key: p.row.id, was: p.was }))]) if (J(t.get(key)) !== J(was)) throw { stale: true };
        for (const { key } of changes.del) t.delete(key);
        for (const { row } of changes.put) t.set(row.id, { id: row.id, n: row.n });
      }
      this.tables = next;
      this.commits.push(this.text());
    };
    if (!this.slow) return go();
    const p = this.line.then(() => new Promise((ok) => setTimeout(ok))).then(go);
    this.line = p.catch(() => {});
    return p;
  }
  text(): string { return Object.values(this.tables).map((t) => [...t.values()].map((r) => r.id + r.n).join()).join(" | "); }
  /** 2 つの表に、同じように書く。 */
  outside(id: string, n: number): void { for (const t of Object.values(this.tables)) t.set(id, { id, n }); this.commits.push(this.text()); }
  readonly file = { save: (all: any[], undo: boolean): unknown => this.commit(all, undo) };
}
class Rows extends EventTarget {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "rows", event: "rows" }] };
  static tables: any = { rows: { find: "find", get: "get", save: "save", together: "file" } };
  file: unknown;
  constructor(readonly db: Database, readonly table: string) { super(); this.file = db.file; }
  get rows(): Row[] { return structuredClone([...this.db.tables[this.table].values()]); }
  find(q: any, total: boolean): any { return { rows: this.rows.slice(q.offset, q.offset + q.limit), total: total ? this.rows.length : null }; }
  get(keys: string[]): Row[] { return this.rows.filter((r) => keys.includes(r.id)); }
  save(changes: any, undo: boolean): unknown { return this.db.commit([{ core: this, name: "rows", changes }], undo); }
  tell(): void { this.dispatchEvent(new CustomEvent("rows", { detail: this.rows })); }
}
class Value extends EventTarget {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "value" }] };
  static stores = { value: "save" };
  value = "";
  save(v: string): void { this.value = v; }
}
/** `stock` は丸ごと共有するか、`windows` の表にする。 */
function open(db: Database, windowed: boolean): any {
  const list = (t: any) => ({ id: t.text(9), n: t.integer(0, 99) });
  const definition = {
    $remote: { paths: ["orders", "note", ...(windowed ? [] : ["stock"])], ...(windowed && { windows: { stock: { query: "ask" } } }) },
    $listKeys: { orders: "id", stock: "id" }, orders: [], stock: [], note: "", ask: null,
  };
  const h: any = createStateHub(definition, {
    access: { shape: (t: any) => ({ orders: t.list(list(t), 50), note: t.text(40), stock: windowed ? t.table(list(t), { limit: 50 }) : t.list(list(t), 50) }), write: ["orders", "stock", "note"] } as any,
  });
  const orders = new Rows(db, "orders"), stock = new Rows(db, "stock"), note = new Value();
  h.bind(orders, { rows: "orders" });
  h.bind(stock, { rows: "stock" });
  h.bind(note, { value: "note" });
  const s = h.session({ id: "p" });
  s.open("p", null);
  let seq = 0;
  return { h, orders, stock, note, push: (...ops: any[]) => s.push("p", ++seq, ops) };
}
const set = (id: string, n: number): any[] => ["orders", "stock"].map((l) => ["=", [l, ["id", id], "n"], n]);
const add = (id: string, n: number): any[] => ["orders", "stock"].map((l) => ["~", [l], "id", [], [[null, { id, n }]]]);
const shown = (h: any): string => h.read((s: any) => s.orders.map((r: Row) => r.id + r.n).join());

describe.each([["丸ごと共有するリスト 2 つ", false], ["丸ごと共有するリストと、windows の表", true]])("1 つの変更の 2 つの表を、1 度に保存する: %s", (_, windowed) => {
  let said: any;
  beforeEach(() => { said = vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("2 つの表が変われば 1 回、1 つだけなら今までのとおり、その表だけに渡す", () => {
    const db = new Database(), { h, push } = open(db, windowed);
    expect(push(...set("a", 2), ...add("b", 5))).toEqual({ ok: true });
    expect(push(set("a", 3)[1])).toEqual({ ok: true });
    expect([db.calls, db.text()]).toEqual([["orders+stock", "stock"], "a2,b5 | a3,b5"]);
    expect(shown(h)).toBe("a2,b5");
    expect(said).not.toHaveBeenCalled();
  });

  it("断られれば、どちらの表も変わらず、ページにも見えない", () => {
    const db = new Database(), { h, push } = open(db, windowed);
    db.before = () => { throw Object.assign(new Error("no"), { reason: "constraint" }); };
    expect(push(...set("a", 2))).toEqual({ ok: false, reason: "not saved: constraint" });
    expect([db.calls, db.text(), db.commits, shown(h)]).toEqual([["orders+stock"], "a1 | a1", [], "a1"]);
  });

  it("ほかのプログラムが先に変えていれば、読み直して、もう一度 1 回で保存する", () => {
    const db = new Database(), { h, push } = open(db, windowed);
    db.outside("a", 7);
    db.outside("x", 1);
    db.commits = [];
    expect(push(...set("a", 2))).toEqual({ ok: true });
    expect([db.text(), db.commits]).toEqual(["a2,x1 | a2,x1", ["a2,x1 | a2,x1"]]);
    expect(shown(h)).toBe("a2,x1");
  });

  it("別の保存先が後で断れば、2 つの表を 1 回で戻す。戻せなければ、保存されているものを見せる", () => {
    const db = new Database(), { h, push, note } = open(db, windowed);
    // (the value is saved after the lists, or before the table)
    note.save = () => { throw Object.assign(new Error("no"), { reason: "full" }); };
    const both = [...set("a", 2), ["=", ["note"], "x"]];
    expect(push(...both)).toEqual({ ok: false, reason: "not saved: full" });
    expect([db.calls, db.text(), shown(h)]).toEqual([["orders+stock", "undo orders+stock"], "a1 | a1", "a1"]);
    db.before = (undo) => { if (undo) throw new Error("gone"); };
    expect(push(...both)).toEqual({ ok: false, reason: "not saved: full" });
    expect([db.calls.slice(2), db.text(), shown(h)]).toEqual([["orders+stock", ...Array(3).fill("undo orders+stock")], "a2 | a2", "a2"]);
    expect(said).toHaveBeenCalled();
  });

  it("together の値が違えば（別のデータベース）、または無ければ、1 つずつ保存する", () => {
    const db = new Database(), { orders, push } = open(db, windowed);
    orders.file = { save: () => { throw new Error("not asked"); } };
    expect(push(...set("a", 2))).toEqual({ ok: true });
    orders.file = undefined;
    expect(push(...set("a", 3))).toEqual({ ok: true });
    expect(db.calls).toEqual(["orders", "stock", "orders", "stock"]);
  });

  it("保存と、それを戻すときの間に together の値が変わっても、保存したものに戻させる", async () => {
    const db = new Database(), { orders, stock, note, push } = open(db, windowed);
    db.slow = true;
    note.save = () => { throw Object.assign(new Error("no"), { reason: "full" }); };
    const p = push(...set("a", 2), ["=", ["note"], "x"]);
    orders.file = stock.file = { save: () => { throw new Error("another file"); } };
    expect(await p).toEqual({ ok: false, reason: "not saved: full" });
    expect(db.calls).toEqual(["orders+stock", "undo orders+stock"]);
    expect(db.text()).toBe("a1 | a1");
  });

  it("でたらめな変更・断り・遅れ・ほかのプログラムの書き込みの後も、確定した姿はいつも揃っている", async () => {
    for (let seed = 1; seed <= 40; seed++) {
      let x = seed * 2654435761 >>> 0;
      const R = (n: number): number => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; };
      const db = new Database(), { h, orders, stock, note, push } = open(db, windowed);
      db.slow = true;
      db.before = () => { if (R(5) === 0) throw Object.assign(new Error("no"), { reason: "constraint" }); };
      note.save = (v: string) => { if (R(3) === 0) throw Object.assign(new Error("no"), { reason: "full" }); note.value = v; };
      const all: Promise<unknown>[] = [];
      for (let k = 0; k < 12; k++) {
        const id = "abc"[R(3)], n = R(90);
        if (R(5) === 0) { db.outside(id, n); orders.tell(); stock.tell(); }
        else all.push(Promise.resolve(push(...(R(2) ? set(id, n) : ["orders", "stock"].map((l) => ["~", [l], "id", [id], [[null, { id, n }]]])), ...(R(3) ? [] : [["=", ["note"], `n${k}`]]))));
        if (R(2)) await new Promise((ok) => setTimeout(ok));
      }
      await Promise.all(all);
      const sorted = (t: string): string => t.split(",").sort().join();
      for (const c of db.commits) { const [a, b] = c.split(" | "); expect(sorted(a), `seed ${seed}`).toBe(sorted(b)); }
      expect(sorted(shown(h)), `seed ${seed}`).toBe(sorted(db.text().split(" | ")[0]));
      expect(h.read((s: any) => s.note)).toBe(note.value);
    }
  });
});
