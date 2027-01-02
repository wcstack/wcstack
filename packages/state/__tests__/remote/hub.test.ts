/**
 * hub.test.ts — `$remote` のサーバーの側（@wcstack/state/hub）: 判断し、保存し、それから全員に送る。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStateHub, NotSaved, Refusal } from "../../src/hub";
import { disk, fails, ids, J, nap, quiet, random, Rows, until, Value } from "./support";

const definition = (more: any = {}): any => Object.defineProperties({ $remote: { paths: ["items", "!items.*.mine", "note"], status: "sync" }, $listKeys: { items: "id" }, items: [], note: "", sync: null, hidden: 0 }, Object.getOwnPropertyDescriptors(more));
const shape = (t: any): any => ({ items: t.list({ id: t.text(20), text: t.maybe(t.text(40)) }, 99), note: t.text(40) });
const access: any = { shape, write: ["items", "note"] };
const open = (more?: any, rules: any = {}): any => {
  const h: any = createStateHub(definition(more), { access: { ...access, ...rules } }), s = h.session({ id: "u", name: "U", mail: "x" }), got: any[] = [];
  s.addEventListener("wcs-state:patch", (e: any) => got.push(e.detail));
  s.open("p", null);
  let n = 0;
  return { h, s, got, push: (...ops: any[]) => s.push("p", ++n, ops) };
};
const put = (id: string, text = id, after: string | null = null): any => ["~", ["items"], "id", [], [[after, { id, text }]]];
const set = (id: string, text: string): any => ["=", ["items", ["id", id], "text"], text];
const table = (more?: any, rules?: any): any => open({ $remote: { paths: ["note"], windows: { items: { query: "ask", total: "n" } } }, n: 0, ask: null, ...more }, {
  shape: (t: any) => ({ items: t.table({ id: t.text(9), text: t.text(40) }, { where: { text: ["is", "contains"] }, order: ["text"], limit: 9 }), note: t.text(40) }), ...rules,
});
let said: string[];
beforeEach(() => {
  said = quiet();
});

describe("ページとの接続", () => {
  it("open は、今の値と番号を返す。続きから来たページには、その後の変更だけを返す", () => {
    const { h, s, push } = open();
    push(put("a"));
    const at = [h.run, h.rev];
    push(set("a", "x"));
    expect(s.open("p", at)).toMatchObject({ rev: 2, acked: 2, refused: [], user: { id: "u", name: "U" }, patches: [{ rev: 2, client: null, ops: [set("a", "x")] }] });
    for (const other of [null, ["another-run", 1], [h.run, 99]]) expect(s.open("p", other)).toMatchObject({ rev: 2, state: { items: [{ id: "a", text: "x" }], note: "" } });
    // a page this server never heard of is told so: what it sent before may have been done by another
    expect(s.open("new", null).acked).toBeNull();
    // the same id of another person is another page
    expect(h.session({ id: "v" }).open("p", null).acked).toBeNull();
    expect(h.session().open("p", null)).toMatchObject({ acked: null, user: null });
    expect(s.patch).toBeNull();
  });

  it("取っておく変更には、数と大きさの限りがある", () => {
    const { h, s, push } = open({}, { shape: (t: any) => ({ ...shape(t), note: t.text(3_000_000) }) });
    const at = [h.run, h.rev];
    push(["=", ["note"], "x".repeat(2_500_000)]);
    expect(s.open("p", at).patches).toHaveLength(1);
    push(["=", ["note"], "y".repeat(2_500_000)]);
    expect(s.open("p", at).state).toBeDefined();
    expect(s.open("p", [h.run, 1]).patches).toHaveLength(1);
    const few: any = createStateHub(definition(), { access, history: 1 }), f = few.session();
    f.push("p", 1, [put("a")]);
    f.push("p", 2, [put("b")]);
    expect([f.open("p", [few.run, 0]).patches, f.open("p", [few.run, 1]).patches.length]).toEqual([undefined, 1]);
  });

  it("同じ番号の変更は二度行わない。断った変更は、もう一度同じ理由で答える", async () => {
    const { h, s } = open(), c = new Value("", (v) => { if (v === "bad") throw { reason: "constraint" }; return nap(2); });
    h.bind(c, { value: "note" });
    const once = s.push("p", 1, [["=", ["note"], "a"]]), again = s.push("p", 1, [["=", ["note"], "a"]]);
    expect(await Promise.all([once, again])).toEqual([{ ok: true }, { ok: true }]);
    expect(s.push("p", 1, [["=", ["note"], "b"]])).toEqual({ ok: true, again: true });
    expect(await s.push("p", 2, [["=", ["note"], "bad"]])).toEqual({ ok: false, reason: "not saved: constraint" });
    expect(s.push("p", 2, [["=", ["note"], "c"]])).toEqual({ ok: false, reason: "not saved: constraint" });
    expect(s.open("p", null).refused).toEqual([[2, "not saved: constraint"]]);
    expect(c.saves).toEqual(["a"]);
  });

  it("ほかのサーバーに保存されたかもしれない変更（was）は、残りだけを行う", () => {
    const { h, s, push } = open();
    push(put("a", "old"), put("b", "b", "a"), ["=", ["note"], "n"]);
    // the marks of what it was made on: from the page's side
    const first: any = createStateHub(definition({ items: [{ id: "a", text: "old" }, { id: "b", text: "b" }], note: "n" }), { access }).current();
    expect(first.items).toHaveLength(2);
    return import("../../src/remote/doc").then(({ marks }) => {
      const now = (): any => h.engine.target, ops = [set("a", "new"), put("c"), ["=", ["note"], "n2"]], was = marks(now(), ops);
      expect(s.push("p", 5, ops, was)).toEqual({ ok: true });
      const rev = h.rev;
      // all of it is there: nothing is done, and nothing is wrong
      expect(s.push("p", 6, ops, was)).toEqual({ ok: true });
      expect(ids(now().items)).toBe("cab");
      push(["=", ["note"], "somebody's"]);
      expect(s.push("p", 20, [["=", ["note"], "n2"]], [was[2]])).toMatchObject({ ok: true });
      const late = s.push("p", 21, [["=", ["note"], "n3"]], [was[2]]);
      expect(late).toEqual({ ok: false, reason: "changed by somebody else meanwhile: note" });
      expect(s.push("p", 22, [set("zz", "gone")], [was[0]])).toEqual({ ok: true });
      const order = ["~", ["items"], "id", [], [], ["b", "a", "c"]];
      expect(s.push("p", 23, [order], marks(now(), [order as any]))).toEqual({ ok: true });
      expect(ids(now().items)).toBe("bac");
      // (rows were added since: the order is not taken over, only what it adds)
      expect(s.push("p", 24, [["~", ["items"], "id", [], [], ["a", "b", "c"]]], ["1-a-b"])).toEqual({ ok: true });
      expect(ids(now().items)).toBe("bac");
      expect(h.rev).toBeGreaterThan(rev);
    });
  });

  it("閉じた後は何もできない。サインアウトさせると、待っている変更も行わない", async () => {
    const { h, s } = open({}, { commands: { go: { allow: true, run: (st: any) => { st.note = "called"; } } } }), c = new Value("", () => nap(5));
    h.bind(c, { value: "note" });
    const first = s.push("p", 1, [["=", ["note"], "a"]]), second = s.push("p", 2, [["=", ["note"], "b"]]), third = fails(() => s.call("go", []));
    const closed = vi.fn();
    s.addEventListener("wcs-state:closed", closed);
    h.disconnect((u: any) => u.id === "u");
    s.close();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(await first).toEqual({ ok: true });
    expect(await second).toEqual({ ok: false, reason: "the session is closed" });
    expect(await third).toBe("the session is closed");
    expect(() => s.open("p", null)).toThrow("the session is closed");
    expect(c.saves).toEqual(["a"]);
    // who only left has what was sent done
    const t = h.session({ id: "v" });
    const last = t.push("q", 1, [["=", ["note"], "z"]]);
    t.close();
    expect(await last).toEqual({ ok: true });
    h.session({ id: "w" }).open("w", null);
    h.disconnect(() => false);
    expect(h.sessions.size).toBe(1);
  });

  it("別の権限になった人: 次の変更から判断し、profile が変わったときだけ知らせる", () => {
    const { h, s, got, push } = open({}, { write: { note: ({ user }: any) => user.role === "admin" }, profile: ({ id, role }: any) => ({ id, role: role ?? null }) });
    expect(push(["=", ["note"], "x"]).ok).toBe(false);
    s.renew({ id: "u", name: "U", mail: "x" });
    s.renew({ id: "u", token: "refreshed" });
    expect(got).toEqual([]);
    s.renew({ id: "u", role: "admin" });
    expect(got).toEqual([{ rev: h.rev, user: { id: "u", role: "admin" } }]);
    expect(push(["=", ["note"], "x"]).ok).toBe(true);
  });

  it("覚えておくページの数には限りがあり、いるページは忘れない", () => {
    const { h, s } = open();
    s.push("p", 7, []);
    const other = h.session({ id: "v" });
    for (let i = 0; i < 11_100; i++) other.open(`q${i}`, null);
    expect(s.open("p", null).acked).toBe(7);
    expect(other.open("q1", null).acked).toBeNull();
    expect(h.acked.size).toBeLessThanOrEqual(11_001);
    const no = open({}, { write: [] });
    for (let i = 0; i < 1010; i++) no.s.push(`r${i}`, 1, [["=", ["note"], "x"]]);
    expect([no.h.refused.size, no.s.open("r0", null).refused, no.s.open("r1009", null).refused]).toEqual([1000, [], [[1, "read-only: note"]]]);
  });
});

describe("変更の判断", () => {
  it("getter・共有しないもの・多すぎる行", () => {
    const { h, push } = open({ get "items.*.long"() { return (this as any)["items.*.id"].length; } }, { shape: (t: any) => ({ ...shape(t), items: t.list({ id: t.text(9), long: t.maybe(t.integer()) }, 99) }) });
    expect(push(["=", ["items", ["id", "0"], "long"], 1]).reason).toBe("computed: items.*.long");
    expect(push(["=", ["hidden"], 1]).reason).toBe("hidden: no such field".replace("hidden", "message"));
    const many = (from: number, n: number): any => ["~", ["items"], "id", [], Array.from({ length: n }, (_, i) => [null, { id: `${from + i}` }])];
    expect([push(many(0, 60)).ok, push(many(100, 60)).reason, push(many(100, 39)).ok, push(many(200, 1)).ok]).toEqual([true, "more than 99: items", true, false]);
    // the server's own code may have more; then a page can make it shorter only
    h.write((s: any) => { s.items = s.items.concat([{ id: "s1" }, { id: "s2" }]); });
    expect([push(["~", ["items"], "id", ["0"], []]).ok, push(many(300, 1)).ok, h.read((s: any) => s.items.length)]).toEqual([true, false, 100]);
  });

  it("何も変えない操作は、番号を進めて答えるだけ", () => {
    const { got, push } = open();
    expect(push(set("none", "x"))).toEqual({ ok: true });
    expect(got).toEqual([{ rev: 1, client: "p", seq: 1, ops: [] }]);
  });

  it("並べた後に置く行は、どの便でも同じ場所に入る。数千行でも遅くならない", () => {
    const old = (cur: any[], [, , f, del, puts]: any): any[] => {
      const gone = new Set(del), out = cur.filter((r) => !gone.has(r[f]));
      for (const [after, row] of puts) if (!out.some((r) => r[f] === row[f])) out.splice(after === null ? 0 : out.findIndex((r) => r[f] === after) + 1 || out.length + 1, 0, row);
      return out;
    };
    const R = random(7), big = (): any => open({}, { shape: (t: any) => ({ items: t.list({ id: t.integer(), text: t.text(9) }, 1e5), note: t.text(9) }) });
    for (let i = 0; i < 100; i++) {
      const { h, push } = big();
      let want: any[] = [];
      for (let k = 0; k < 7; k++) {
        const seen = new Set(), op = ["~", ["items"], "id", Array.from({ length: R(4) }, () => R(12)), Array.from({ length: R(7) }, () => [R(4) ? R(14) : null, { id: R(12), text: "" }]).filter(([, r]: any) => !seen.has(r.id) && seen.add(r.id))];
        push(op);
        want = old(want, op);
        expect(h.engine.target.items).toEqual(want);
      }
    }
    const { h, push } = big(), started = performance.now();
    for (let k = 0; k < 4; k++) push(["~", ["items"], "id", [], Array.from({ length: 5000 }, (_, i) => [-1, { id: k * 5000 + i, text: "t" }])]);
    expect(h.engine.target.items).toHaveLength(20_000);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("サーバーが足した行（add）は、その人のページが足したように判断する", () => {
    const { h, got } = open({}, { write: { "items.*": { add: ({ user }: any) => user.id === "u" } } });
    expect(h.add({ id: "u" }, "items", [{ id: "a", text: "x", secret: 1 }])).toEqual({ ok: true });
    expect(h.add({ id: "v" }, "items", [{ id: "b", text: "x" }])).toEqual({ ok: false, reason: "refused: items.*" });
    expect(got).toEqual([{ rev: 1, client: null, seq: 1, ops: [["~", ["items"], "id", [], [[null, { id: "a", text: "x" }]]]] }]);
    expect(() => h.add({ id: "u" }, "note", [])).toThrow(/needs \$listKeys/);
  });
});

describe("変更の前と後（state・after）", () => {
  const parts = (rule: any): any => open({
    $remote: { paths: ["items", "!items.*.mine", "note"] }, items: [{ id: "a", n: 40, mine: 1, cost: 2 }, { id: "b", n: 40, mine: 1, cost: 3 }], limit: 100,
    get total() { return (this as any).$getAll("items.*.n", []).reduce((x: number, y: number) => x + y, 0); },
    get "items.*.price"() { return (this as any)["items.*.n"] * (this as any)["items.*.cost"]; },
    get prices() { return (this as any).$getAll("items.*.price", []); },
  }, { shape: (t: any) => ({ items: t.list({ id: t.text(9), n: t.integer() }, 9), note: t.text(40) }), write: { items: rule, note: rule } });
  const n = (id: string, v: number): any => ["=", ["items", ["id", id], "n"], v];
  const add = (id: string, v: number): any => ["~", ["items"], "id", [], [[null, { id, n: v }]]];

  it("合計は変更の後で確かめられる: 超える変更は断り、戻す変更は通す。1 つの変更の中のものは、全部あわせて見る", () => {
    const { h, push } = parts(({ after }: any) => after.total <= after.limit || "over");
    const total = (): number => h.read((s: any) => s.total);
    expect(push(n("a", 90))).toEqual({ ok: false, reason: "over" });
    expect(push(n("a", 60), n("b", 60))).toEqual({ ok: false, reason: "over" });
    expect(push(add("c", 21))).toEqual({ ok: false, reason: "over" });
    expect(total()).toBe(80);
    expect(push(n("a", 90), n("b", 10))).toEqual({ ok: true });
    h.write((s: any) => { s["items.0.n"] = 300; });
    expect(push(n("a", 20))).toEqual({ ok: true });
    expect(push(["~", ["items"], "id", ["a"], []])).toEqual({ ok: true });
    expect(total()).toBe(10);
  });
  it("state は前のまま: 持ち主を自分に書き換える変更で、自分を通すことはできない。after に書いても、何も変わらない", () => {
    const seen: any[] = [];
    const { h, push } = parts(({ state, after }: any) => {
      seen.push([state.total, after.total, state.prices, after.prices, after.items.map((r: any) => r.mine), after.note]);
      after.note = "by a rule";
      return state.note === "";
    });
    expect(push(n("b", 50), add("c", 1), ["=", ["note"], "me"])).toEqual({ ok: true });
    // (the server's own fields are there, of a row that is new none; asked once for each place, of one and the same state)
    expect(seen[0]).toEqual([80, 91, [80, 120], [NaN, 80, 150], [undefined, 1, 1], "me"]);
    expect(h.current()).toMatchObject({ note: "me", items: [{ id: "c", n: 1 }, { id: "a", n: 40 }, { id: "b", n: 50 }] });
    expect(push(["=", ["note"], "x"]).ok).toBe(false);
  });
  it("after は 1 つの変更に 1 つで、どの規則にも同じものを渡す", () => {
    const seen: any[] = [], { push } = parts(({ after }: any) => seen.push(after) > 0);
    push(n("a", 1), n("b", 2));
    push(n("a", 3));
    expect(seen.length).toBe(3);
    expect([seen[0] === seen[1], seen[1] === seen[2]]).toEqual([true, false]);
  });
  it("一部の項目だけの共有と、表のそばでも読める。表の行は、state にも after にも無い", () => {
    const rule = ({ after }: any): any => after.done <= 1 || "one at a time";
    const some = open({ $remote: { paths: ["rows.*.done"] }, $listKeys: { rows: "id" }, rows: [{ id: "a", done: true, name: "A" }, { id: "b", name: "B" }], get done() { return (this as any).rows.filter((r: any) => r.done && r.name).length; } }, {
      shape: (t: any) => ({ rows: t.list({ id: t.id(), done: t.maybe(t.flag()) }) }), write: { "rows.*.done": rule },
    });
    const done = (id: string, v: boolean): any => ["=", ["rows", ["id", id], "done"], v];
    expect(some.push(done("b", true))).toEqual({ ok: false, reason: "one at a time" });
    expect(some.push(done("a", false), done("b", true))).toEqual({ ok: true });
    const seen: any[] = [], { h, push } = table({}, { write: { items: ({ state, after }: any) => { seen.push([state.items.length, after.items.length, after.note]); return true; }, note: true } });
    h.bind(new Rows(disk("a")), { rows: "items" });
    expect(push(set("a", "x"), ["=", ["note"], "n"])).toEqual({ ok: true });
    expect(seen).toEqual([[0, 0, "n"]]);
  });
});

describe("サーバーのコードの変更（write・コマンド）", () => {
  it("write は保存できてから返る。断られると、その間に書いたものは元に戻る", async () => {
    const { h, got } = open();
    expect(h.write((s: any) => { s.note = "x"; return 5; })).toBe(5);
    const c = new Value("x", (v) => { if (v === "bad") throw new Error("the disk is full"); return v === "slow" ? nap(2) : undefined; });
    h.bind(c, { value: "note" });
    expect(await h.write((s: any) => { s.note = "slow"; return 6; })).toBe(6);
    expect(() => h.write((s: any) => { s.note = "bad"; s.items = [{ id: "a" }]; })).toThrow(NotSaved);
    expect([h.read((s: any) => s.note), h.read((s: any) => s.items), got.length]).toEqual(["slow", [], 2]);
    expect(() => h.write(() => { throw new Error("own"); })).toThrow("own");
    try { h.write((s: any) => { s.note = "bad"; }); } catch (e: any) { expect([e.code, e.message, e instanceof Refusal]).toEqual(["failed", "not saved: failed", true]); }
    // nested: the same change
    h.write((s: any) => { s.note = "a"; h.write((x: any) => { x.note = "b"; }); });
    expect([got.length, h.wrote]).toEqual([3, true]);
  });

  it("断られた変更が消した行を戻すとき、サーバーだけの項目も戻る（ストアがあっても無くても）", () => {
    const rows = [{ id: "a", text: "a", secret: "s" }], bad = (h: any): void => expect(() => h.write((s: any) => { s.items = []; s.note = "x"; s.hidden = 1; throw new Error("no"); })).toThrow("no");
    const { h } = open({ items: rows });
    bad(h);
    expect(h.read((s: any) => s.items)).toEqual(rows);
    for (const c of [new Value(rows), new Rows(new Map([["a", rows[0]]]))]) {
      const { h } = open();
      h.bind(c, { [c instanceof Rows ? "rows" : "value"]: "items" });
      bad(h);
      expect(h.read((s: any) => s.items)).toEqual(rows);
      // (a field of its own, changed beside)
      expect(() => h.write((s: any) => { s["items.0.secret"] = "z"; throw new Error("no"); })).toThrow("no");
      expect(h.read((s: any) => s["items.0.secret"])).toBe("s");
      h.write((s: any) => { s["items.0.secret"] = "z"; });
      expect(c instanceof Rows ? c.rows : c.value).toEqual([{ id: "a", text: "a", secret: "z" }]);
      expect(h.current().items).toEqual([{ id: "a", text: "a" }]);
    }
  });

  it("コマンド: 許し・引数・戻り値・断り・後からの書き込み。名前だけのものは state のメソッドを呼ぶ", async () => {
    const { h, s } = open({ hello(this: any, x: string) { this.note = x; return x; } }, {
      commands: {
        hello: { allow: true, args: (t: any) => [t.text(9)], returns: (t: any) => t.text(9) }, silent: true, closed: ({ state }: any) => state.note === "never",
        no: { allow: ({ args }: any) => `not ${args[0]}`, args: (t: any) => [t.text(9)] },
        late: { allow: true, returns: (t: any) => t.integer(), async run(_s: any, { write, refuse, user }: any) { await nap(1); await write((x: any) => { x.note = user.id; }); if (user.id === "v") refuse("not you"); return 3; } },
      },
      silent: 0,
    });
    h.engine.target.silent = () => "a secret";
    expect(s.call("hello", ["hi"])).toBe("hi");
    expect(h.read((x: any) => x.note)).toBe("hi");
    expect(s.call("silent", [])).toBeNull();
    expect(() => s.call("closed", [])).toThrow("refused: closed");
    expect(() => s.call("no", ["x"])).toThrow("not x");
    expect(() => s.call("constructor", [])).toThrow("no such command");
    expect(() => s.call("hello", [])).toThrow("1 expected");
    expect(await s.call("late", [])).toBe(3);
    expect(await fails(() => h.session({ id: "v" }).call("late", []))).toBe("not you");
    expect(h.read((x: any) => x.note)).toBe("v");
  });

  it("待った後に、job の外で書いたものも、保存してから送る。断られれば戻る", async () => {
    const { h, got } = open(), c = new Value("", (v) => { if (v === "bad") throw { reason: "x" }; });
    h.bind(c, { value: "note" });
    h.engine.proxy.note = "later";
    await until(() => got.length === 1);
    expect(c.value).toBe("later");
    h.engine.proxy.note = "bad";
    await nap(5);
    expect([h.read((s: any) => s.note), got.length]).toEqual(["later", 1]);
    // (not shared: nobody is told)
    h.engine.proxy.hidden = 5;
    await nap(5);
    expect(got).toHaveLength(1);
  });

  it("一部だけを共有するリスト: サーバーが行を入れ替えると、鍵とその項目が届く", () => {
    const { h, got, s } = open({ $remote: { paths: ["rows.*.done", "rows.*.by.name"] }, $listKeys: { rows: "id" }, rows: [{ id: 1, label: "a", done: false }, { id: 2, label: "b" }] }, { shape: (t: any) => ({ rows: t.list({ id: t.integer(), done: t.maybe(t.flag()), by: t.maybe({ name: t.maybe(t.text(5)) }) }) }), write: ["rows.*.done"] });
    expect(s.open("p", null).state).toEqual({ rows: [{ id: 1, done: false, by: {} }, { id: 2, by: {} }] });
    h.write((x: any) => { x.rows = [{ id: 2, label: "B", done: true, by: { name: "z" } }, { id: 3, label: "c" }, { id: 1, label: "a" }]; });
    expect(got).toHaveLength(1);
    expect(s.open("p", null).state).toEqual({ rows: [{ id: 2, done: true, by: { name: "z" } }, { id: 3, by: {} }, { id: 1, done: null, by: {} }] });
    expect(() => h.write((x: any) => { x.rows = []; throw new Error("no"); })).toThrow("no");
    expect(h.read((x: any) => x.rows.map((r: any) => r.label))).toEqual(["B", "c", "a"]);
    h.write((x: any) => { x.rows = [{ id: 2, by: { name: "z" } }, { id: 3 }, { id: 1 }]; });
    expect(got.at(-1).ops).toEqual([["=", ["rows", ["id", 2], "done"], null]]);
    h.write((x: any) => { x.rows = null; });
    expect(s.open("p", null).state).toEqual({ rows: [] });
    // a list that was not there yet
    const late = open({ $remote: { paths: ["rows.*.done"] }, $listKeys: { rows: "id" }, rows: null }, { shape: (t: any) => ({ rows: t.list({ id: t.integer(), done: t.maybe(t.flag()) }) }), write: [] });
    expect(late.h.current().rows).toBeNull();
    late.h.write((x: any) => { x.rows = [{ id: 9 }]; });
    expect(late.s.open("p", null).state).toEqual({ rows: [{ id: 9 }] });
    expect(late.h.current().rows).toBeNull();
  });

  it("JSON にならない値は送らずに記録する", () => {
    const { h, got } = open();
    h.write((s: any) => { s.note = new Date(0); });
    h.write((s: any) => { s.items = [{ id: "a", text: Number.NaN }]; });
    expect(got).toEqual([]);
    expect(said.filter((x) => /is not JSON data/.test(x))).toHaveLength(2);
  });
});

describe("値のままのストア（static stores）", () => {
  it("初めの値を読み、ほかのプログラムの変更を受け取る", () => {
    const { h, got } = open(), c = new Value([{ id: "a", text: "a" }]);
    const off = h.bind(c, { value: "items" });
    expect(ids(h.current().items)).toBe("a");
    c.tell([{ id: "a", text: "new" }, { id: "b" }]);
    expect(got.at(-1)).toMatchObject({ client: null, ops: [["~", ["items"], "id", [], [["a", { id: "b" }]]], ["=", ["items", ["id", "a"], "text"], "new"]] });
    c.tell([{ id: "a", text: "new" }, { id: "b" }]);
    expect(got).toHaveLength(2);
    h.bind(new Value(undefined), { value: "note" });
    expect(h.current().note).toBe("");
    off();
    c.tell([]);
    expect(ids(h.current().items)).toBe("ab");
    expect(h.wrote).toBe(false);
  });

  it("保存の間に別のプログラムが変えていたら、その上にもう一度行う", async () => {
    const { h, push } = open(), c: any = new Value([{ id: "a", text: "a" }]);
    let theirs = true;
    h.bind(c, { value: "items" });
    c.save = (v: any) => { if (theirs) { theirs = false; throw { stale: true, value: [{ id: "x" }, { id: "a", text: "a" }] }; } c.value = v; };
    expect(push(put("b", "b", "a"))).toEqual({ ok: true });
    expect(ids(c.value)).toBe("xab");
    // told of it while it was saving, instead of refusing
    c.save = async (v: any) => { await nap(1); if (!theirs) { theirs = true; c.tell([{ id: "y" }]); return; } c.value = v; };
    expect(await push(put("c"))).toEqual({ ok: true });
    expect(ids(c.value)).toBe("cy");
    c.save = () => { throw { stale: true }; };
    expect(push(put("d"))).toEqual({ ok: false, reason: "not saved: busy" });
  });

  it("行を保存するたびに、値のほうも変わる（トリガー）データベースでも、1 度で保存できる", () => {
    const { h, push } = open(), c = new Rows(disk("a")), v = new Value("0"), save = c.save.bind(c);
    let n = 0;
    c.save = (x: any) => { const r = save(x); v.value = `t${++n}`; v.dispatchEvent(new CustomEvent("value", { detail: v.value })); return r; };
    h.bind(c, { rows: "items" });
    h.bind(v, { value: "note" });
    expect(push(set("a", "A"), ["=", ["note"], "x"])).toEqual({ ok: true });
    expect([n, h.current().note]).toEqual([1, "x"]);
  });

  it("2 つのストアの 2 つ目が断ると、1 つ目は戻る。戻すのに失敗すれば、保存されているものが正しい", async () => {
    const { h, push } = open(), a: any = new Value([]), b = new Value("", (v) => { if (v !== "") throw { reason: "full" }; });
    h.bind(a, { value: "items" });
    h.bind(b, { value: "note" });
    push(put("z"));
    expect(push(put("a"), ["=", ["note"], "x"])).toEqual({ ok: false, reason: "not saved: full" });
    expect([ids(a.value), ids(h.current().items)]).toEqual(["z", "z"]);
    let tries = 0;
    a.save = (v: any) => { if (v.length > 1) { a.value = v; return; } tries++; throw new Error("gone"); };
    expect(push(put("b"), ["=", ["note"], "x"]).ok).toBe(false);
    expect([tries, ids(h.current().items)]).toEqual([3, "bz"]);
    a.save = async (v: any) => { if (v.length > 2) { a.value = v; return; } throw { stale: true, value: [{ id: "q" }] }; };
    expect((await push(put("c"), ["=", ["note"], "x"])).ok).toBe(false);
    expect(ids(h.current().items)).toBe("q");
  });

  it("getter や、一部だけの共有には、ストアを付けられない", () => {
    const { h } = open({ $remote: { paths: ["o.x"] }, o: { x: "" } }, { shape: (t: any) => ({ "o.x": t.text() }), write: [] });
    expect(() => h.bind(new Value({}), { value: "o" })).toThrow(/a store needs a path that is shared whole/);
    for (const p of ["sum", "rows.*.sum"]) expect(() => open({ $remote: { paths: [p] }, $listKeys: { rows: "id" }, rows: [], get sum() { return 1; }, get "rows.*.sum"() { return 1; } })).toThrow(`$remote "${p}" is computed`);
    // where nothing is shared it is an input as any other
    const c = new Value(7);
    h.bind(c, { value: "hidden" });
    h.write((s: any) => { s.hidden = 8; });
    expect(c.saves).toEqual([7, 8]);
  });

  it("宣言から: 何が保存されないか（loose）・形に合うか（fits）・空でよいか（empty）", () => {
    const { h } = open();
    expect([h.loose([]), h.loose(["items"]), h.loose(["items", "note"])]).toEqual([["items", "note"], ["note"], []]);
    expect([h.fits("items", [{ id: "a" }]), h.fits("items", [{ id: 1 }]), h.fits("items", "x")]).toEqual([true, false, false]);
    expect([h.empty("items.*.text"), h.empty("items.*.id"), h.empty("items.*.other")]).toEqual([true, false, true]);
    expect([h.isTable("items"), table().h.isTable("items"), h.saving()]).toEqual([false, true, false]);
  });
});

describe("行ごとのストア（static tables）を、丸ごと共有するリストに付ける", () => {
  const bound = (d = disk("a", "b", "c"), no?: (put: any[]) => unknown): any => { const o = open(), c = new Rows(d, no); o.h.bind(c, { rows: "items" }); return { ...o, c }; };

  it("変わった行だけを書く。新しい行は最後に入り、並べ替えは断る", () => {
    const { h, push, c } = bound(), saves: any[] = [], save = c.save.bind(c);
    c.save = (x: any) => { saves.push(structuredClone(x)); return save(x); };
    expect(push(set("b", "B"), ["~", ["items"], "id", ["c"], [[null, { id: "d" }]]])).toEqual({ ok: true });
    expect(saves).toEqual([{ put: [{ row: { id: "b", text: "B" }, was: { id: "b", text: "b" } }, { row: { id: "d" }, was: undefined }], del: [{ key: "c", was: { id: "c", text: "c" } }] }]);
    expect([ids([...c.disk.values()]), ids(h.current().items)]).toEqual(["abd", "abd"]);
    expect(push(["~", ["items"], "id", [], [], ["b", "a", "d"]]).reason).toBe("the order is the database's: items");
    expect(push(["=", ["items"], [{ id: "d" }, { id: "a", text: "a" }]]).reason).toMatch(/the order is/);
    expect(push(["=", ["items"], [{ id: "e" }, { id: "a", text: "A" }, { id: "b", text: "B" }]])).toEqual({ ok: true });
    expect(h.current().items).toEqual([{ id: "a", text: "A" }, { id: "b", text: "B" }, { id: "e" }]);
    // the order it already has is no move
    expect(push(["~", ["items"], "id", [], [], ["a", "b", "e"]])).toEqual({ ok: true });
    expect(() => h.write((s: any) => { s.items = [...s.items].reverse(); })).toThrow(/the order is/);
    expect(ids(h.read((s: any) => s.items))).toBe("abe");
    h.write((s: any) => { s.items = [{ id: "f", own: 1 }, ...s.items]; });
    expect([ids(h.read((s: any) => s.items)), c.disk.get("f")]).toEqual(["abef", { id: "f", own: 1 }]);
    expect(said).toEqual([]);
  });

  it("ほかのプログラムが変えた行は、読み直してからもう一度行う。いつまでも違えば busy", () => {
    const { h, push, c } = bound();
    c.disk.set("a", { id: "a", text: "theirs" });
    c.disk.set("n", { id: "n", text: "theirs" });
    expect(push(set("a", "mine"))).toEqual({ ok: true });
    expect([c.disk.get("a").text, ids(h.current().items)]).toEqual(["mine", "abcn"]);
    c.save = () => { throw { stale: true }; };
    expect(push(set("a", "x"))).toEqual({ ok: false, reason: "not saved: busy" });
    expect(h.current().items[0].text).toBe("mine");
  });

  it("断った後に読み直す間に、続けて来た行を逃さない", async () => {
    const { h, s } = open(), d = disk("a"), c = new Rows(d);
    let known = c.rows, told = false;
    Object.defineProperty(c, "rows", { get: () => structuredClone(known) });
    h.bind(c, { rows: "items" });
    const now = (id: string): void => { d.set(id, { id, text: id }); known = [...d.values()]; };
    c.save = async () => { await nap(1); if (told) return; told = true; now("x"); c.tell(); await nap(1); now("y"); throw { stale: true }; };
    await s.push("p", 1, [["~", ["items"], "id", [], [[null, { id: "y", text: "mine" }]]]]);
    expect(ids(h.current().items)).toBe("axy");
  });

  it("リストでない値になれば、丸ごと保存する。順を持つストア（ordered）は、その並びに合わせる", () => {
    const { h } = bound();
    expect(() => h.write((s: any) => { s.items = null; })).toThrow();
    class Ordered extends Rows { static override tables = { rows: { find: "find", get: "get", save: "save", ordered: true } }; override get rows(): any[] { return super.rows.sort((a, b) => (a.text < b.text ? -1 : 1)); } }
    const o = open(), c = new Ordered(disk("b", "d"));
    o.h.bind(c, { rows: "items" });
    expect(o.push(put("a"))).toEqual({ ok: true });
    expect(ids(o.h.current().items)).toBe("abd");
    // a second store of the job refuses: the rows go back
    o.h.bind(new Value("", () => { throw { reason: "full" }; }), { value: "note" });
    expect(o.push(put("c"), set("a", "z"), ["~", ["items"], "id", ["b"], []], ["=", ["note"], "x"]).reason).toBe("not saved: full");
    expect([o.h.current().items, ids(c.rows)]).toEqual([[{ id: "a", text: "a" }, { id: "b", text: "b" }, { id: "d", text: "d" }], "abd"]);
  });
});

describe("表（$remote.windows）", () => {
  const bound = (n = 12, no?: any, more?: any, rules?: any): any => { const o = table(more, rules), c = new Rows(new Map(Array.from({ length: n }, (_, i) => `r${String(i).padStart(2, "0")}`).map((id) => [id, { id, text: id, secret: "s" }])), no); const off = o.h.bind(c, { rows: "items" }); return { ...o, c, off }; };
  const win = (got: any[]): any => got.at(-1).win;

  it("尋ねた行と件数が届く。変更は、行を持つページにだけ、その行が届く", () => {
    const { h, s, got, push, c } = bound();
    expect(s.window("items", { order: "-text", limit: 2 })).toBeNull();
    expect(win(got)).toEqual([["=", ["items"], [{ id: "r11", text: "r11" }, { id: "r10", text: "r10" }]], ["=", ["n"], 12]]);
    const other = h.session({ id: "v" }), theirs: any[] = [];
    other.addEventListener("wcs-state:patch", (e: any) => theirs.push(e.detail));
    other.open("q", null);
    other.window("items", { limit: 1 });
    expect(push(set("r11", "zz"))).toEqual({ ok: true });
    expect([got.at(-1), theirs.at(-1)]).toMatchObject([{ rev: 1, ops: [], win: [["=", ["items", ["id", "r11"], "text"], "zz"]] }, { rev: 1, ops: [] }]);
    expect(theirs.at(-1).win).toBeUndefined();
    // a change of what it sorts by moves rows; of what it neither sorts nor filters by, nothing is asked
    const asked = c.asked.length;
    h.write((x: any) => x.$remoteRows("items").change({ id: "r05", secret: "new" }));
    expect(c.asked.length).toBe(asked);
    expect(push(["~", ["items"], "id", ["r11"], []])).toEqual({ ok: true });
    expect(win(got)).toEqual([["~", ["items"], "id", ["r11"], [["r10", { id: "r09", text: "r09" }]]], ["=", ["n"], 11]]);
    expect(push(set("gone", "x"))).toEqual({ ok: true });
    expect(push(put("r10")).reason).toBe("the key is taken: items");
    expect(push(["~", ["items"], "id", ["r10"], [["r09", { id: "r10", text: "again" }]]])).toEqual({ ok: true });
    expect(c.disk.get("r10")).toEqual({ id: "r10", text: "again", secret: "s" });
  });

  it("$remoteRows: サーバーのコードが、全部の行を探し、足し、変え、消す", async () => {
    const { h, c } = bound(3);
    const all = h.read((s: any) => s.$remoteRows("items"));
    expect(all.find().map((r: any) => r.secret)).toEqual(["s", "s", "s"]);
    expect(ids(all.find({ where: { text: "r01" } }))).toBe("r01");
    all.put({ id: "n", text: "new", secret: "x" }, { id: "r00", text: "over" });
    all.change([{ id: "r01", text: "changed" }, { id: "nobody", text: "x" }]);
    all.remove("r02", "nobody");
    expect([...c.disk.values()]).toEqual([{ id: "r00", text: "over", secret: "s" }, { id: "r01", text: "changed", secret: "s" }, { id: "n", text: "new", secret: "x" }]);
    c.slow = 1;
    expect(ids(await all.find({ limit: 1 }))).toBe("r00");
    expect(await fails(() => all.put({ id: "bad", text: 5 }))).toMatch(/a row is not as access.shape says: items\.\*\.text: missing/);
    expect(() => h.read((s: any) => s.$remoteRows("note"))).toThrow(/no table is bound/);
    // rows written into the list itself are put into the table, and do not stay
    await h.write((s: any) => { s.items = s.items.concat({ id: "w", text: "w", secret: "own" }); });
    expect([c.disk.get("w"), h.read((s: any) => s.items)]).toEqual([{ id: "w", text: "w", secret: "own" }, []]);
  });

  it("断られた・古かった・読めなかったとき", async () => {
    let no = true;
    const { h, s, got, push, c } = bound(3, () => no);
    s.window("items", null);
    expect(push(set("r00", "x")).reason).toBe("not saved: constraint");
    no = false;
    const get = c.get.bind(c);
    let late = 2;
    c.get = (k: any) => { const r = get(k); if (late-- > 0) c.disk.set("r00", { id: "r00", text: `t${late}`, secret: "s" }); return r; };
    expect(push(set("r00", "mine"))).toEqual({ ok: true });
    expect(c.disk.get("r00").text).toBe("mine");
    // saved, and then the rows of a page cannot be read: the change is done, and the page is told in a moment
    c.away = true;
    expect(push(put("new", "0"))).toEqual({ ok: true });
    c.tell();
    c.away = false;
    const n = got.length;
    expect(await until(() => got.length > n && win(got).length === 2, 400)).toBe(true);
    c.away = true;
    expect(await fails(() => s.window("items", { limit: 1 }))).toBe("failed");
    c.away = false;
    // a stored row the shape does not know is not judged as if it were not there
    c.disk.set("odd", { id: 5, text: "x" });
    expect(push(set("odd", "x")).reason).toBe("failed");
    expect(said.join()).toMatch(/a stored row is not as access\.shape says/);
    expect(h.saving()).toBe(false);
  });

  it("保存の途中でほかのストアが断ると、表の行も戻る", async () => {
    const { h, push, c } = bound(3), note = new Value("", () => {});
    c.slow = 1;
    h.bind(note, { value: "note" });
    expect(await push(set("r00", "x"), ["~", ["items"], "id", ["r01"], [[null, { id: "n", text: "n" }]]], ["=", ["note"], "a"])).toEqual({ ok: true });
    c.no = () => true;
    expect((await push(set("r00", "y"), ["=", ["note"], "b"])).ok).toBe(false);
    expect([note.value, c.disk.get("r00").text]).toEqual(["a", "x"]);
  });

  it("描いたページの最初の問いの行が、描かれる。止めた表・去ったページ", async () => {
    const { h, s, c, off } = bound(3, undefined, { ask: { limit: 2 }, $remote: { paths: ["note"], windows: { items: { query: "ask", total: "n" } }, status: "sync" } });
    expect(h.current()).toMatchObject({ n: 3, items: [{ id: "r00" }, { id: "r01" }] });
    c.slow = 2;
    expect(await h.current()).toMatchObject({ n: 3 });
    const late = s.window("items", { limit: 1 }), later = s.window("items", { limit: 2 });
    await Promise.all([late, later]);
    const leaves = s.window("items", { limit: 1 });
    s.close();
    await leaves;
    c.slow = null;
    off();
    expect(h.current().n).toBe(3);
    const other = h.session({ id: "z" });
    other.open("z", null);
    expect(other.window("items", null)).toBeNull();
    expect(other.push("z", 1, [set("r00", "x")])).toMatchObject({ ok: false, reason: "failed" });
    expect(said.join()).toMatch(/"items" has no table/);
  });

  it("件数（total）の無い表", () => {
    const { s, got, c, push } = bound(3, undefined, { $remote: { windows: { items: { query: "ask" } } } }, { write: ["items"], shape: (t: any) => ({ items: t.table({ id: t.text(9), text: t.text(9) }) }) });
    s.window("items", null);
    expect(win(got)).toHaveLength(1);
    push(set("r00", "x"));
    expect(win(got)).toEqual([["=", ["items", ["id", "r00"], "text"], "x"]]);
    expect(c.asked.length).toBe(2);
  });

  it("表には、行を持つ Core が 1 つだけ要る", () => {
    const { h, c } = bound();
    expect(() => h.bind(new Value([]), { value: "items" })).toThrow(/a table needs one Core with rows/);
    expect(() => h.bind(c, { rows: "items" })).toThrow(/a table needs one Core/);
  });
});

describe("遅い表", () => {
  /** 答えを 1 つずつ、試験が決めた時に返す表。 */
  class Held extends Rows {
    waits: { q: any; total: boolean; answer(): void; fail(): void }[] = [];
    override find(q: any, total: boolean): any {
      const r = super.find(q, total);
      return new Promise((ok, no) => this.waits.push({ q, total, answer: () => ok(r), fail: () => no(new Error("gone")) }));
    }
    async all(): Promise<void> {
      for (await nap(); this.waits.length; await nap()) for (const w of this.waits.splice(0)) w.answer();
    }
  }
  const like = (text: string, more: any = {}): any => ({ where: { text: { contains: text } }, ...more });
  const slow = async (pages: number, query = (i: number): any => like("", { offset: i })): Promise<any> => {
    const t = table(), c = new Held(disk("a", "b"));
    t.h.bind(c, { rows: "items" });
    const sessions: any[] = [];
    for (let i = 0; i < pages; i++) {
      const s = t.h.session({ id: `u${i}` }), got: any[] = [];
      s.addEventListener("wcs-state:patch", (e: any) => got.push(...(e.detail.win ?? [])));
      s.open("p", null);
      sessions.push({ s, got });
      const asked = s.window("items", query(i));
      await c.all();
      await asked;
      got.length = 0;
    }
    return { ...t, c, sessions };
  };

  it("だれかの遅い検索は、ほかの人の変更を待たせない。検索は 8 つまで同時に尋ね、待つ間に用の無くなったものは尋ねない", async () => {
    const { h, c, push, sessions } = await slow(12);
    const asked = sessions.map(({ s }: any, i: number) => s.window("items", like("a", { offset: i })));
    await nap();
    expect(c.waits.length).toBe(8);
    expect(push(["=", ["note"], "hi"])).toEqual({ ok: true });
    sessions[9].s.close();
    const other = sessions[10].s.window("items", like("b"));
    const offsets: number[] = [];
    for (await nap(); c.waits.length; await nap()) for (const w of c.waits.splice(0)) { offsets.push(w.q.offset); w.answer(); }
    await Promise.all([...asked, other]);
    expect(offsets).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 0]);
    expect(sessions[10].got).toEqual([["=", ["items"], [{ id: "b", text: "b" }]], ["=", ["n"], 1]]);
    expect(h.saving()).toBe(false);
  });
  it("変更の後の読み直しも 8 つまで同時に尋ねる。件数は、同じ条件に 1 度だけ数える", async () => {
    const { c, push, sessions } = await slow(12);
    const saved = push(put("c"));
    await nap();
    expect(c.waits.length).toBe(8);
    const totals: boolean[] = [];
    for (; c.waits.length; await nap()) for (const w of c.waits.splice(0)) { totals.push(w.total); w.answer(); }
    expect(await saved).toEqual({ ok: true });
    expect([totals.length, totals.filter(Boolean).length]).toEqual([12, 1]);
    for (const [i, { got }] of sessions.entries()) expect(got.at(-1), `page ${i}`).toEqual(["=", ["n"], 3]);
  });
  it("件数を数えるはずの問いが失敗したら、次の問いが数える。失敗したページは、今の行のままで、後で読み直す", async () => {
    const { c, push, sessions } = await slow(3);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const turn = async (): Promise<void> => { for (let i = 0; i < 20; i++) await null; };
      const saved = push(put("c"));
      await turn();
      expect(c.waits.map((w: any) => w.total)).toEqual([true, false, false]);
      const [first, ...others] = c.waits.splice(0);
      first.fail();
      for (const w of others) w.answer();
      await turn();
      expect(c.waits.map((w: any) => [w.q.offset, w.total])).toEqual([[1, true], [2, false]]);
      for (const w of c.waits.splice(0)) w.answer();
      expect(await saved).toEqual({ ok: true });
      expect(sessions.map(({ got }: any) => got.at(-1))).toEqual([undefined, ["=", ["n"], 3], ["=", ["n"], 3]]);
      vi.advanceTimersByTime(1000);
      await turn();
      for (const w of c.waits.splice(0)) w.answer();
      await turn();
      expect(sessions[0].got.at(-1)).toEqual(["=", ["n"], 3]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("読んでいる間に表が変わったら、読み直す。変わり続けるなら、最後は列の中で読む", async () => {
    const { c, push, sessions: [{ s, got }] } = await slow(1);
    const asked = s.window("items", like("x"));
    for (let i = 0; i < 3; i++) {
      await nap();
      // (the page's search was read before this change)
      const [search] = c.waits.splice(0), saved = push(put(`x${i}`));
      await c.all();
      await saved;
      search.answer();
    }
    await nap();
    expect(got.filter((o: any) => o[1][0] === "items" && o[0] === "=")).toEqual([]);
    // now nothing overtakes it
    const late = push(put("x3"));
    await nap();
    expect(c.waits.length).toBe(1);
    await c.all();
    await Promise.all([asked, late]);
    expect(ids(got.find((o: any) => o[1][0] === "items" && o[0] === "=")[2])).toBe("x0x1x2");
    expect(got.at(-1)).toEqual(["=", ["n"], 4]);
  });
  it("答えられなかった検索は、頼んだ人に伝わる。もう別のことを尋ねていれば、何も言わない", async () => {
    const { c, sessions: [{ s }] } = await slow(1);
    const first = s.window("items", like("a")), second = s.window("items", like("b"));
    await nap();
    for (const w of c.waits.splice(0)) w.fail();
    expect(await fails(() => first)).toBeNull();
    expect(await fails(() => second)).toBe("failed");
  });
  it("find がその場で例外を投げても、頼んだ人にだけ伝わり、後の仕事は続く", async () => {
    const { h, push, s } = table(), c = new Rows(disk("a"));
    h.bind(c, { rows: "items" });
    await s.window("items", like(""));
    c.find = () => { throw new Error("gone"); };
    expect(await fails(() => s.window("items", like("a")))).toBe("failed");
    expect(await push(["=", ["note"], "hi"])).toEqual({ ok: true });
    expect(h.saving()).toBe(false);
  });
  it("数え直しも失敗したページには、行も件数も送らない", async () => {
    const { c, push, sessions } = await slow(2);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const turn = async (): Promise<void> => { for (let i = 0; i < 20; i++) await null; };
      const saved = push(put("c"));
      await turn();
      const [first, second] = c.waits.splice(0);
      first.fail();
      second.answer();
      await turn();
      c.waits.splice(0)[0].fail();
      expect(await saved).toEqual({ ok: true });
      expect(sessions.map(({ got }: any) => got)).toEqual([[], []]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("I/O の Core をつなぐ（bind）", () => {
  class Io extends EventTarget {
    static wcBindable = {
      protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "value", getter: (e: any) => e.detail.v }, { name: "plain", event: "plain" }, { name: "error", event: "error" }],
      inputs: [{ name: "url" }, { name: "plain" }], commands: [{ name: "fetch" }, { name: "save" }],
    };
    value: any;
    plain: any;
    url: any;
    did: any[] = [];
    fetch(...a: any[]): unknown { this.did.push(["fetch", ...a]); return Promise.reject(new Error("offline")); }
    save(v: any): void { this.did.push(["save", v]); if (v === "bad") throw new Error("disk"); }
    fire(name: string, detail: any): void { this.dispatchEvent(new CustomEvent(name, { detail })); }
  }

  it("プロパティは書き、入力は書かれ、コマンドは新しい値で呼ばれる", async () => {
    const { h, got } = open({ link: "/a", get upper() { return (this as any).note.toUpperCase(); } }), io = new Io();
    io.value = "first";
    const off = h.bind(io, { value: "note", url: "link", "command.save": "note" });
    expect([h.read((s: any) => s.note), io.url, io.did]).toEqual(["first", "/a", [["save", "first"]].slice(0, io.did.length)]);
    io.fire("value", { v: "second" });
    io.fire("value", { v: "second" });
    io.fire("value", { v: undefined });
    expect([h.read((s: any) => s.note), got.length]).toEqual(["second", 2]);
    h.write((s: any) => { s.link = "/b"; s.note = "bad"; });
    expect([io.url, io.did.at(-1)]).toEqual(["/b", ["save", "bad"]]);
    expect(said.join()).toContain("disk");
    off();
    h.write((s: any) => { s.link = "/c"; });
    expect(io.url).toBe("/b");
    // a getter is looked at after each change; what a Core gave is not given back to it
    const two = new Io();
    h.bind(two, { url: "upper", plain: "hidden", "command.fetch": "hidden" });
    two.fire("plain", 7);
    expect([two.url, two.plain, two.did]).toEqual(["BAD", 0, []]);
    h.write((s: any) => { s.hidden = 8; });
    expect([two.plain, two.did]).toEqual([8, [["fetch", 8]]]);
    await nap(1);
    expect(said.join()).toContain("offline");
  });

  it("イベントは $on に届き、書いたものが保存されたかを waitUntil に返す", async () => {
    const on = vi.fn();
    const { h } = open({ $eventTokens: ["failed"], $commandTokens: ["go"], $on: { failed: (s: any, e: any) => { on(); s.note = e.detail; } }, go(this: any) { this.$command.go.emit(1, 2); } });
    const c = new Value("", (v) => { if (v === "bad") throw { reason: "full" }; }), io = new Io();
    h.bind(c, { value: "note" });
    const off = h.bind(io, { "eventToken.error": "failed", "command.save": "$command.go" });
    const wait = (detail: string): Promise<unknown> => { let p!: Promise<unknown>; io.dispatchEvent(Object.assign(new CustomEvent("error", { detail }), { waitUntil: (x: Promise<unknown>) => { p = x; } })); return p; };
    await wait("ok");
    expect(c.value).toBe("ok");
    expect(await fails(() => wait("bad"))).toBe("not saved: full");
    io.fire("error", "bad");
    await nap(2);
    h.engine.target.go.call(h.engine.proxy);
    expect(io.did).toEqual([["save", 1]]);
    off();
    io.fire("error", "x");
    expect(on).toHaveBeenCalledTimes(3);
  });

  it("宣言に無い名前と、サーバーだけのもの（serverOnly）を共有のパスにつなぐことは断る", () => {
    const { h } = open({ $eventTokens: ["e"] }), io: any = new Io();
    for (const map of [{ nope: "note" }, { "command.nope": "note" }, { "command.save": "$command.nope" }, { "eventToken.nope": "e" }, { "eventToken.error": "nope" }]) expect(() => h.bind(io, map)).toThrow(/is not declared/);
    io.serverOnly = true;
    expect(() => h.bind(io, { value: "note" })).toThrow(/it is the server's own, and "note" is shared/);
    h.bind(io, { value: "hidden" });
  });
});

describe("ページを描く", () => {
  it("draw は 1 枚ずつ、その人の profile と、続きの場所を入れて描く", async () => {
    const { h } = open({ $remote: { paths: ["o.name", "items", "rows.*.done"], status: "sync" }, $listKeys: { items: "id", rows: "id" }, o: null, rows: [{ id: 1, label: "l", done: false }], items: [{ id: "a", secret: 1 }] }, { shape: (t: any) => ({ "o.name": t.maybe(t.text()), items: shape(t).items, rows: t.list({ id: t.integer(), done: t.flag() }) }), write: [] });
    h.write((s: any) => { s["rows.0.done"] = true; s.o = { name: "n", password: "p" }; });
    const drawn: any[] = [];
    const one = (id: string): Promise<number> => h.draw({ id, name: id }, { room: "r" }, async () => { const d = h.drawn; await nap(1); drawn.push(structuredClone({ sync: d.sync, o: d.o, rows: d.rows, items: d.items })); return drawn.length; });
    expect(await Promise.all([one("a"), h.draw(null, undefined, () => { throw new Error("no template"); }).catch((e: Error) => e.message), one("b")])).toEqual([1, "no template", 2]);
    expect(drawn.map((d) => d.sync.user.id)).toEqual(["a", "b"]);
    expect(drawn[0]).toEqual({ sync: { room: "r", state: "connecting", pending: 0, error: null, user: { id: "a", name: "a" }, at: [h.run, 1] }, o: { name: "n" }, rows: [{ id: 1, label: "l", done: true }], items: [{ id: "a" }] });
  });
});

describe("込み入った順番", () => {
  const nullable = { shape: (t: any) => ({ items: t.maybe(t.list({ id: t.text(20), text: t.maybe(t.text(40)), sub: t.maybe(t.list(t.text(5), 5)) }, 3)), note: t.maybe(t.text(40)) }) };

  it("リストが null になる・null からリストになる", () => {
    const { h, push, s } = open({ items: [{ id: "a" }] }, nullable), all: string[] = [];
    expect(push(["=", ["items"], null])).toEqual({ ok: true });
    expect(push(put("a"))).toEqual({ ok: true });
    expect(h.read((x: any) => x.items)).toBeNull();
    expect(push(["=", ["items"], [{ id: "b", sub: ["1"] }]])).toEqual({ ok: true });
    expect(push(["=", ["items", ["id", "b"], "sub"], ["1"]])).toEqual({ ok: true });
    expect(push(["=", ["items"], null], ["=", ["items"], [..."abcd"].map((id) => ({ id }))]).ok).toBe(false);
    push(["=", ["items"], null]);
    expect(push(["~", ["items"], "id", [], []], ["=", ["items"], [..."abc"].map((id) => ({ id }))], put("d")).reason).toBe("more than 3: items");
    // (sent again to a server that may have it)
    expect(s.push("p", 99, [put("a")], ["1-a-b"])).toEqual({ ok: true });
    const asks = open({ items: null }, { ...nullable, write: { items: ({ kind, path }: any) => { all.push(`${kind} ${path}`); return path !== "items"; } } });
    expect(asks.push(["=", ["items"], [{ id: "a" }]]).reason).toBe("refused: items");
    expect(all).toEqual(["change items"]);
    const inner = open({ items: null, $listKeys: { items: "id", "items.*.sub": "no" } }, { shape: (t: any) => ({ items: t.maybe(t.list({ id: t.text(9), sub: t.maybe(t.list({ no: t.text(5) }, 5)) }, 5)), note: t.text(9) }), write: ["items", "!items.*.sub.*.no"] });
    expect(inner.push(["=", ["items"], []])).toEqual({ ok: true });
    expect(inner.push(["~", ["items"], "id", [], [[null, { id: "a", sub: [{ no: "1" }] }]]]).reason).toBe("read-only: items.*.sub.*.no");
    expect(inner.push(["~", ["items"], "id", [], [[null, { id: "a", sub: [] }]]])).toEqual({ ok: true });
    // rows one by one, where there is no list
    const rows = open({}, nullable), c = new Rows(disk("a"));
    rows.h.bind(c, { rows: "items" });
    expect(rows.push(["=", ["items"], null]).reason).toBe("rows are saved there: items");
    expect(() => rows.h.write((x: any) => { x.items = null; })).toThrow("rows are saved there: items");
    expect(rows.h.read((x: any) => x.items)).toEqual([{ id: "a", text: "a" }]);
    // a store that has no list yet
    const late = open({ items: null }, nullable), none = new Rows(disk());
    Object.defineProperty(none, "rows", { get: () => (none.disk.size ? [...none.disk.values()] : undefined) });
    late.h.bind(none, { rows: "items" });
    expect(late.push(["=", ["items"], [{ id: "a" }]])).toEqual({ ok: true });
    expect([...none.disk.keys()]).toEqual(["a"]);
    none.disk.clear();
    none.tell();
    expect(late.h.current().items).toEqual([]);
    const keyless = open({ $listKeys: {}, items: [] }, { shape: (t: any) => ({ items: t.list(t.text(9)), note: t.text(9) }) });
    expect(() => keyless.h.bind(new Rows(disk()), { rows: "items" })).toThrow("rows are saved by their key ($listKeys)");
  });

  it("まだ値の無かったストア・値の無くなった入力・待つ保存の下のプロパティ", async () => {
    const { h, push } = open({ link: "x" }, nullable), first: any = new Value(undefined), saves: any[] = [];
    first.save = (v: any) => { saves.push(v); };
    h.bind(first, { value: "items" });
    h.bind(new Value("", (v) => { if (v === "bad") throw { reason: "full" }; return nap(1); }), { value: "note" });
    expect((await push(put("a"), ["=", ["note"], "bad"])).ok).toBe(false);
    expect(saves).toEqual([[{ id: "a", text: "a" }], undefined]);
    class Io extends EventTarget { static wcBindable = { properties: [{ name: "out", event: "out" }], inputs: [{ name: "in" }] }; in: any; out: any; }
    const io = new Io();
    h.bind(io, { out: "note", in: "link" });
    h.write((s: any) => { s.link = undefined; });
    await until(() => !h.saving());
    expect(io.in).toBeUndefined();
    io.dispatchEvent(new CustomEvent("out", { detail: "bad" }));
    io.dispatchEvent(new CustomEvent("out", { detail: "good" }));
    await until(() => h.read((s: any) => s.note) === "good" && !h.saving());
    expect(h.current().note).toBe("good");
    // a store that answers at once refuses, or the value cannot be shared: the listener throws nothing (it would end the process)
    const sync = open({ link: "x" }), dev = new Io();
    sync.h.bind(new Value("", (v) => { if (v === "bad") throw { reason: "full" }; }), { value: "note" });
    sync.h.bind(dev, { out: "note" });
    const failures: unknown[] = [];
    dev.dispatchEvent = ((e: any) => { try { return EventTarget.prototype.dispatchEvent.call(dev, e); } catch (x) { failures.push(x); return false; } }) as any;
    dev.dispatchEvent(new CustomEvent("out", { detail: "bad" }));
    dev.dispatchEvent(new CustomEvent("out", { detail: new Map() }));
    dev.dispatchEvent(new CustomEvent("out", { detail: "good" }));
    expect([failures, sync.h.current().note]).toEqual([[], "good"]);
    const rows = open(), list = new Io();
    rows.h.bind(new Rows(disk("a")), { rows: "items" });
    rows.h.bind(list, { out: "items" });
    said.length = 0;
    list.dispatchEvent(new CustomEvent("out", { detail: null }));
    expect([said.length, rows.h.current().items]).toEqual([1, [{ id: "a", text: "a" }]]);
  });

  const two = (a: Rows, b: Rows, more: any = {}): any => {
    const o = open({ $remote: { paths: ["items"], windows: { x: { query: "q" }, y: { query: "q" } } }, $listKeys: { items: "id", x: "id", y: "id" }, x: [], y: [], q: null, ...more }, { shape: (t: any) => ({ items: shape(t).items, x: t.table({ id: t.text(9), text: t.text(9) }), y: t.table({ id: t.text(9), text: t.text(9) }) }), write: ["items", "x", "y"] });
    o.h.bind(a, { rows: "x" });
    o.h.bind(b, { rows: "y" });
    return o;
  };
  const at = (list: string, id: string, text: string): any => ["=", [list, ["id", id], "text"], text];

  it("2 つの表の 2 つ目が断ると、1 つ目の行も戻る。戻せなければ、ページは保存されている行を受け取る", async () => {
    let no: any = () => true;
    const a = new Rows(disk("a", "b")), b = new Rows(disk("c"), (p) => no(p)), { s, got, push, h } = two(a, b);
    s.window("x", null);
    expect(h.current().x).toHaveLength(2);
    expect(push(at("x", "a", "A"), ["~", ["x"], "id", ["b"], [[null, { id: "n", text: "n" }]]], at("y", "c", "C")).reason).toBe("not saved: constraint");
    expect([...a.disk.values()].sort((x, y) => (x.id < y.id ? -1 : 1))).toEqual([{ id: "a", text: "a" }, { id: "b", text: "b" }]);
    const save = a.save.bind(a);
    a.save = (c: any) => { if (c.put[0].row.text === "A") return save(c); throw new Error("gone"); };
    expect(push(at("x", "a", "A"), at("y", "c", "C")).ok).toBe(false);
    expect([a.disk.get("a").text, got.at(-1).win]).toEqual(["A", [["=", ["x", ["id", "a"], "text"], "A"]]]);
    // the second was written by another program meanwhile: both once more, on what is there now
    no = () => false;
    a.save = save;
    const rows = new Rows(disk("m"));
    h.bind(rows, { rows: "items" });
    const get = b.get.bind(b);
    let late = true;
    b.get = (k: any) => { const r = get(k); if (late) { late = false; b.disk.set("c", { id: "c", text: "theirs" }); } return r; };
    expect(push(["=", ["items", ["id", "m"], "text"], "M"], at("x", "a", "AA"), at("y", "c", "C"))).toEqual({ ok: true });
    expect([rows.disk.get("m").text, a.disk.get("a").text, b.disk.get("c").text]).toEqual(["M", "AA", "C"]);
  });

  it("サーバーのコードの変更でも、保存の間に来たほかの行を合わせる。順を持つストアの並びも", async () => {
    const { h, got } = open(), c = new Rows(disk("a")), save = c.save.bind(c);
    h.bind(c, { rows: "items" });
    c.save = async (x: any) => { await nap(1); const r = save(x); c.disk.set("z", { id: "z", text: "theirs" }); c.tell(); return r; };
    await h.write((s: any) => { s["items.0.text"] = "mine"; });
    expect(h.read((s: any) => s.items)).toEqual([{ id: "a", text: "mine" }, { id: "z", text: "theirs" }]);
    expect(got.length).toBeGreaterThan(1);
    // the same for a page's change, with one of the server's own waiting
    const page = h.session({ id: "v" }).push("q", 1, [set("a", "page's")]);
    h.engine.proxy.note = "waiting";
    await page;
    await until(() => !h.saving());
    expect([h.read((s: any) => s.items[0].text), h.current().note]).toEqual(["page's", "waiting"]);
  });

  it("読めなかった表は、外されていれば、もう尋ねない", async () => {
    vi.useFakeTimers();
    try {
      const a = new Rows(disk("a")), b = new Rows(disk("b")), o = two(a, b), off = o.h.bind(new Rows(disk()), { rows: "items" });
      o.s.window("x", null);
      a.away = true;
      a.tell();
      a.tell();
      const n = a.asked.length;
      o.s.close();
      vi.advanceTimersByTime(3000);
      expect(a.asked.length).toBe(n);
      off();
      expect(said.filter((x) => /connection is lost/.test(x)).length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("保存先の無い共有パスを言う。$listKeys は無くても、関数でもよい", () => {
    const by = (more: any, paths: string[], rules: any): any => createStateHub({ $remote: { paths }, ...more }, { access: { write: [], ...rules } });
    const partial = by({ $listKeys: { rows: "id", other: (r: any) => r.x }, rows: [], other: [], n: 1 }, ["rows.*.done", "n"], { shape: (t: any) => ({ rows: t.list({ id: t.integer(), done: t.flag() }), n: t.integer() }) });
    expect(partial.loose(["n"])).toEqual(["rows"]);
    expect(by({ n: 1 }, ["n"], { shape: (t: any) => ({ n: t.integer() }) }).loose([])).toEqual(["n"]);
  });

  it("ページの変更を保存する間にストアへ来た行は、待っているサーバーの変更を消さずに合わせる", async () => {
    const { h } = open(), c = new Rows(disk("a")), v = h.session({ id: "v" }), save = c.save.bind(c);
    h.bind(c, { rows: "items" });
    let once = true;
    c.save = async (x: any) => {
      await nap(1);
      save(x);
      if (!once) return;
      once = false;
      h.engine.proxy["items.0.text"] = "server's";
      h.engine.drain();
      c.disk.set("z", { id: "z", text: "theirs" });
      c.tell();
    };
    await v.push("q", 1, [set("a", "page's")]);
    await until(() => !h.saving());
    expect(h.current().items).toEqual([{ id: "a", text: "server's" }, { id: "z", text: "theirs" }]);
    expect([...c.disk.values()]).toEqual(h.current().items);
  });
});
