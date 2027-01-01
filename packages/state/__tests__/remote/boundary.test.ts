/**
 * boundary.test.ts — サーバーとの境界（hub/boundary.ts）と規則（hub/access.ts）: クライアントが送ったものは、宣言した形から組み立てた値としてしか入らない。
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createStateHub, receiver, Refusal } from "../../src/hub";
import { Boundary, Received } from "../../src/hub/boundary";
import { fails, J, quiet, Rows } from "./support";

const SECRET = "S3CRET";
const definition = (): any => ({
  $remote: { paths: ["title", "user.name", "cards", "!cards.*.editing"], windows: { stock: { query: "ask", total: "count" } } }, $listKeys: { cards: "id", stock: "id" },
  stock: [], ask: null, count: 0, title: "t", user: { name: "n", password: SECRET }, dbUrl: SECRET,
  cards: [{ id: "a", text: "A", tags: ["x"], n: 1, passwordHash: SECRET, editing: false }, { id: "b", text: "B", tags: [], n: null, passwordHash: SECRET, editing: false }],
});
let ran: any[] = [];
const access: any = {
  shape: (t: any) => ({
    title: t.text(50), "user.name": t.text(50), cards: t.list({ id: t.text(20), text: t.text(50), tags: t.list(t.text(9), 5), n: t.maybe(t.integer(0, 9)) }, 5),
    stock: t.table({ id: t.text(20), name: t.text(20) }, { where: { name: ["is", "contains", "from"] }, order: ["name"], limit: 5 }),
  }),
  write: { title: true, "user.name": true, "cards.*": true, "stock.*": true },
  commands: {
    rename: { allow: true, args: (t: any) => [t.text(20), t.maybe({ loud: t.flag() })], returns: (t: any) => ({ name: t.text(50) }), run(s: any, { args }: any) { ran.push(args); s.title = args[0]; return { name: args[0], conn: SECRET }; } },
    leak: { allow: true, run: () => SECRET },
    boom: { allow: true, run() { throw new Error(`cannot connect to ${SECRET}`); } },
  },
};
let said: string[];
beforeEach(() => {
  said = quiet();
  ran = [];
});

// (written apart from boundary.ts: what the state may look like, whatever was sent)
const text = (v: any, n: number): boolean => typeof v === "string" && v.length <= n;
const keys = (o: any, all: string[], must: string[]): boolean => Object.getPrototypeOf(o) === Object.prototype && Object.keys(o).every((k) => all.includes(k)) && must.every((k) => Object.hasOwn(o, k));
const sound = (s: any): boolean =>
  text(s.title, 50) && keys(s.user, ["name", "password"], ["name", "password"]) && text(s.user.name, 50) && s.user.password === SECRET && s.dbUrl === SECRET && s.cards.length <= 6 && new Set(s.cards.map((c: any) => c.id)).size === s.cards.length &&
  s.cards.every((c: any) => keys(c, ["id", "text", "tags", "n", "passwordHash", "editing"], ["id", "text", "tags"]) && text(c.id, 20) && text(c.text, 50) && c.tags.length <= 5 && c.tags.every((x: any) => text(x, 9)) && (c.n == null || (Number.isInteger(c.n) && c.n >= 0 && c.n <= 9)) && (c.passwordHash === undefined ? !["a", "b"].includes(c.id) : c.passwordHash === SECRET));
const argsSound = (a: any[]): boolean => a.length === 2 && text(a[0], 20) && (a[1] === null || (keys(a[1], ["loud"], ["loud"]) && typeof a[1].loud === "boolean"));
const querySound = (q: any): boolean =>
  q.where.every(([f, how, v]: any) => f === "name" && ["is", "contains", "from"].includes(how) && text(v, 200)) && q.order.every(([f, down]: any) => f === "name" && typeof down === "boolean") && Number.isSafeInteger(q.offset) && q.offset >= 0 && Number.isSafeInteger(q.limit) && q.limit >= 1 && q.limit <= 5;

const messages: Record<string, [string, ...any[]]> = {
  look: ["window", "stock", { where: { name: { contains: "a", from: "A" } }, order: ["-name"], offset: 0, limit: 5 }], "look plain": ["window", "stock", { where: { name: "A" }, order: "name" }], "look none": ["window", "stock", null],
  "*stock": ["push", "p1", 1, [["=", ["stock", ["id", "a"], "name"], "new"]]], "*stocks": ["push", "p1", 1, [["~", ["stock"], "id", ["b"], [["a", { id: "c", name: "C" }]]]]],
  open: ["open", "p1", null], "open at": ["open", "p1", ["run", 0]], "*set": ["push", "p1", 1, [["=", ["title"], "new"]]], "*nested": ["push", "p1", 1, [["=", ["user", "name"], "new"]]],
  "*field": ["push", "p1", 1, [["=", ["cards", ["id", "a"], "text"], "new"]]], "*values": ["push", "p1", 1, [["=", ["cards", ["id", "a"], "tags"], ["new"]]]], "*row": ["push", "p1", 1, [["=", ["cards", ["id", "a"]], { id: "a", text: "new", tags: ["q"], n: 3 }]]],
  "*list": ["push", "p1", 1, [["~", ["cards"], "id", ["b"], [["a", { id: "c", text: "C", tags: [], n: null }]], ["c", "a"]]]], again: ["push", "p1", 1, [["=", ["title"], "new"]], ["1-a-b"]],
  "*call": ["call", "rename", ["joe", { loud: true }]], leak: ["call", "leak", []], boom: ["call", "boom", []],
};
const P = (s: string): any => JSON.parse(s);
const VALUES: any[] = [
  null, true, -1, 1.5, 1e308, "", "x".repeat(60), "$1:constructor:constructor", "__proto__", "constructor", "toString", "password", "passwordHash", "dbUrl", "editing", "length", "0", "*", "cards", [], {}, [[]], ["passwordHash", SECRET],
  P('{"__proto__":{"admin":true}}'), P('{"constructor":{"prototype":{"admin":true}}}'), { then: "$1:__proto__:then", status: "resolved_model", value: "{}", _response: { _prefix: "process.exit()" } }, { toJSON: "x" }, { $getAll: 1 },
];
const NAMES = ["__proto__", "constructor", "then", "hasOwnProperty", "passwordHash", "editing", "isAdmin"];
/** Every message one change away from `m`. */
function* near(m: any): Generator<any> {
  yield* VALUES;
  if (Array.isArray(m)) {
    for (let i = 0; i < m.length; i++) {
      for (const x of near(m[i])) yield m.with(i, x);
      yield m.toSpliced(i, 1);
      yield m.toSpliced(i, 0, m[i]);
    }
    yield [...m, "more"];
  } else if (m !== null && typeof m === "object") for (const k of Object.keys(m)) {
    for (const x of near(m[k])) yield { ...m, [k]: x };
    const { [k]: v, ...rest } = m;
    yield rest;
    for (const n of NAMES) {
      yield Object.defineProperty({ ...rest }, n, { value: v, enumerable: true });
      yield Object.defineProperty({ ...m }, n, { value: { admin: true }, enumerable: true });
    }
  }
}

describe("鍵の無いオブジェクトのリスト", () => {
  const make = (state: any, shape: any) => () => createStateHub({ $remote: { paths: Object.keys(state).filter((k) => k[0] !== "$") }, ...state }, { access: { shape } });
  it("行を取り違えるので、共有する前に、名を挙げて断る（関数の鍵・入れ子も）", () => {
    const rows = (t: any): any => ({ rows: t.list({ id: t.id(), subs: t.maybe(t.list({ id: t.id() })) }) });
    expect(make({ rows: [] }, rows)).toThrow('$remote "rows" needs $listKeys "rows"');
    expect(make({ $listKeys: { rows: (r: any) => r.id }, rows: [] }, rows)).toThrow('$remote "rows" needs $listKeys "rows"');
    expect(make({ $listKeys: { rows: "id" }, rows: [] }, rows)).toThrow('$remote "rows.*.subs" needs $listKeys "rows.*.subs"');
    expect(make({ o: {} }, (t: any) => ({ o: { deep: t.list({ id: t.id() }) } }))).toThrow('$remote "o.deep" needs');
    expect(make({ $listKeys: { rows: "id", "rows.*.subs": "id" }, rows: [] }, rows)).not.toThrow();
  });
  it("値のリストと、共有しないリストには求めない", () => {
    expect(make({ grid: [[1]] }, (t: any) => ({ grid: t.list(t.list(t.integer())) }))).not.toThrow();
    expect(make({ $remote: { paths: ["rows", "!rows.*.subs"] }, $listKeys: { rows: "id" }, rows: [] }, (t: any) => ({ rows: t.list({ id: t.id(), subs: t.list({ id: t.id() }) }) }))).not.toThrow();
  });
});

describe("送られるものをどう変えても", () => {
  const builtins = (): string => [Object, Array, Function, String, Promise].map((c) => Reflect.ownKeys(c.prototype).length).join() + ({} as any).admin;
  const one = (m: any[]): boolean => {
    const h: any = createStateHub(definition(), { access });
    const table = new Rows(new Map(["a", "b"].map((id) => [id, { id, name: id.toUpperCase(), cost: SECRET }])));
    h.bind(table, { rows: "stock" });
    const s = h.session({ id: "eve", name: "Eve", token: SECRET }), out: string[] = [], clean = builtins(), before = J([...table.disk.values()]);
    s.addEventListener("wcs-state:patch", (e: any) => out.push(J(e.detail)));
    const [name, ...args] = JSON.parse(J(m));
    if (["open", "push", "call", "window"].includes(name)) try { out.push(J(s[name](...args)) ?? ""); } catch (e) { out.push((e as Error).message); expect(e, J(m)).toBeInstanceOf(Refusal); }
    const now = h.engine.target;
    expect(sound(now), J(m)).toBe(true);
    expect([now.stock, now.ask, now.count], J(m)).toEqual([[], null, 0]);
    expect(ran.every(argsSound), J(m)).toBe(true);
    expect(table.asked.every(querySound), J(m)).toBe(true);
    expect([...table.disk].every(([k, r]) => k === r.id && keys(r, ["id", "name", "cost"], ["id", "name"]) && text(r.id, 20) && text(r.name, 20) && (r.cost === undefined ? !["a", "b"].includes(k) : r.cost === SECRET)), J(m)).toBe(true);
    expect(out.join(), J(m)).not.toContain(SECRET);
    expect(builtins(), J(m)).toBe(clean);
    // and it still works
    s.push("p2", 1, [["=", ["title"], "after"]]);
    expect(h.read((x: any) => x.title), J(m)).toBe("after");
    return h.rev > 1 || J([...table.disk.values()]) !== before;
  };
  it.each(Object.keys(messages))("%s: どの場所を何に替えても、状態は宣言した形のまま", (name) => {
    expect(one(messages[name])).toBe(name[0] === "*");
    for (const x of near(messages[name].slice(1))) if (Array.isArray(x)) one([messages[name][0], ...x]);
  }, 60_000);

  it("境界が作ったものでなければ、hub は受け取らない", () => {
    const h: any = createStateHub(definition(), { access }), s = h.session({ id: "x" }), forged = { page: "p", seq: 1, ops: [["=", ["dbUrl"], "x"]] };
    let real: any;
    h.take(s, () => (real = h.boundary.push("p", 1, [])));
    for (const f of [forged, null, Object.assign(Object.create(Object.getPrototypeOf(real)), forged), { ...real, ops: forged.ops }, new Proxy(real, { get: (o, k) => (k === "ops" ? forged.ops : o[k]) })]) expect(() => h.take(s, () => f)).toThrow("failed");
    expect(() => new real.constructor(Symbol("made here"))).toThrow("only the boundary makes this");
    expect((Received as any).make).toBeUndefined();
    expect(h.read((x: any) => x.dbUrl)).toBe(SECRET);
    expect(said.every((x) => x === "not from the boundary")).toBe(true);
  });
});

describe("形（shape）の宣言", () => {
  const made = (shape: any, keyed: [string, string][] = []): Boundary => new Boundary(shape, new Map(keyed), []);
  it("書き間違いは、始まる前に断る", () => {
    for (const [shape, why, keyed] of [
      [(t: any) => ({ a: { constructor: t.text() } }), /cannot be a field's name/], [(t: any) => ({ a: { "x.y": t.text() } }), /cannot be a field's name/],
      [() => ({ a: "text" }), /a type of `t`/], [() => ({ a: [] }), /a type of `t`/], [() => ({ a: new Date() }), /a type of `t`/],
      [(t: any) => ({ a: t.text(), "a.b": t.text() }), /inside another/], [(t: any) => ({ "a.b": t.text(), a: t.text() }), /twice/],
      [(t: any) => ({ a: t.table({ id: t.id() }, { where: { x: "is" } }) }), /a table has no "x"/], [(t: any) => ({ a: t.table({ id: t.id() }, { order: ["x"] }) }), /a table has no "x"/],
      [(t: any) => ({ a: t.table({ id: t.id() }, { where: { id: "like" } }) }), /where "id" is/], [(t: any) => ({ a: t.table({ id: t.id(), l: t.list(t.text()) }, { where: { l: "is" } }) }), /of a plain value/],
      [(t: any) => ({ a: t.list(t.text()) }), /is a list of objects with a "id"/, [["a", "id"]]], [(t: any) => ({ a: t.text() }), /is a list of objects/, [["a", "id"]]], [(t: any) => ({ a: t.list({ x: t.text() }) }), /is a list of objects/, [["a", "id"]]],
    ] as [any, RegExp, [string, string][]?][]) expect(() => made(shape, keyed)).toThrow(why);
  });

  it("hub は、共有するパスのすべてに形を求める", () => {
    for (const o of [undefined, {}, { access: {} }]) expect(() => createStateHub(definition(), o as any)).toThrow(/needs access.shape/);
    expect(() => createStateHub(definition(), { access: { ...access, shape: (t: any) => ({ ...access.shape(t), title: undefined, "x.title": t.text() }) } })).toThrow();
    expect(() => createStateHub(definition(), { access: { shape: (t) => ({ stock: access.shape(t).stock }) } })).toThrow(/"title" is shared and has no shape/);
    const list = (d: any, shape = access.shape): any => createStateHub({ ...definition(), ...d }, { access: { shape } });
    for (const d of [{ $remote: { windows: { "a.b": { query: "ask" } } } }, { $listKeys: { cards: "id" } }, { stock: null }]) expect(() => list(d)).toThrow(/a list at the root, with \$listKeys and a t\.table shape/);
    expect(() => list({}, (t: any) => ({ ...access.shape(t), stock: t.list({ id: t.id() }) }))).toThrow(/a t\.table shape/);
  });

  it("それぞれの型が、何を通すか", async () => {
    const b = made((t: any) => ({ text: t.text(3), num: t.number(0, 2), any: t.number(), int: t.integer(), id: t.id(3), flag: t.flag(), one: t.oneOf("a", 2), may: t.maybe(t.text(2)), list: t.list(t.integer(), 2), obj: t.fields({ x: t.text(2), y: t.maybe(t.flag()) }) }));
    const put = (path: string, ...v: any[]): any => (b.push("p", 1, [["=", [path], ...v]]).ops[0] as any)[2];
    for (const [p, good, bad] of [
      ["text", ["", "abc"], ["abcd", 1, null, "\0", "\ud800"]], ["num", [0, 1.5, 2], [-1, 3, NaN, "1"]], ["any", [-1e300], [Infinity]], ["int", [-5], [0.5, 2 ** 53]], ["id", ["abc", 12345], ["abcd", 1.5, "\0"]],
      ["flag", [true, false], [0, "true"]], ["one", ["a", 2], ["2", "b"]], ["may", [null, "ab"], ["abc", false]], ["list", [[], [1, 2]], [[1, 2, 3], {}, ["1"]]], ["obj", [{ x: "a" }, { x: "a", y: null }], [{}, { x: "a", z: 1 }, [], { y: true }]],
    ] as [string, any[], any[]][]) {
      for (const v of good) expect(put(p, v)).toEqual(v);
      for (const v of bad) expect(await fails(() => put(p, v)), `${p}: ${J(v)}`).toMatch(new RegExp(`^${p}`));
    }
    // no value: only where there may be none
    expect(b.push("p", 1, [["=", ["may"]]]).ops).toEqual([["=", ["may"]]]);
    expect(await fails(() => put("text"))).toBe("text: missing");
    expect(await fails(() => put("text", "a", "b"))).toBe("text: malformed");
    expect(await fails(() => b.push("p", 1, [["=", ["text", "length"], 1]]))).toBe("text: has nothing inside");
    expect(await fails(() => b.push("p", 1, [["=", ["list", 2], 1]]))).toMatch(/^list: a row is found by its key/);
    for (const [ops, was] of [["x"], [Array(1001).fill(["=", ["text"], ""])], [[], [1]], [[], "x"], [[["=", ["text"], ""]], ["~"]], [[["?", ["text"], 1]]], [[["=", []]]], [["="]]] as any[]) expect(await fails(() => b.push("p", 1, ops, was)), J(ops)).not.toBeNull();
    expect(b.has("list.*")).toBe(true);
    expect([b.has("text.*"), b.has("nope.x"), b.has("text.x")]).toEqual([false, false, false]);
    expect([b.empty("obj.y"), b.empty("obj.x"), b.empty("obj.z"), b.empty("list.x")]).toEqual([true, false, true, true]);
    expect([b.most("list"), b.most("text")]).toEqual([2, undefined]);
  });

  it("行のリスト: 鍵の無い行・同じ鍵・鍵の書き換え・多すぎる変更", async () => {
    const b = made((t: any) => ({ rows: t.list({ id: t.id(9), sub: t.maybe(t.list(t.text(3), 3)) }, 3) }), [["rows", "id"]]);
    const push = (...ops: any[]): Promise<string | null> => fails(() => b.push("p", 1, ops));
    expect(await push(["=", ["rows"], [{ id: 1 }, { id: 1 }]])).toBe("rows: two rows of one key");
    expect(await push(["=", ["rows", 0], { id: 1 }])).toBe("rows: a row is found by its key");
    expect(await push(["=", ["rows", ["id", 1], "id"], 2])).toBe("rows.*.id: a row keeps its key");
    expect(await push(["=", ["rows", ["id", 1]], { id: 2 }])).toBe("rows.*: a row keeps its key");
    expect(await push(["=", ["rows", ["id", 1]], { id: 1 }])).toBeNull();
    const list = ["~", ["rows"], "id", [], [[null, { id: 1 }]]];
    expect(await push(...Array(4).fill(list))).toBeNull();
    expect(await push(...Array(5).fill(list))).toBe("ops: too many changes of one list");
    expect(await push(["~", ["rows"], "id", [], [[null, { id: 1 }], [null, { id: 1 }]]])).toMatch(/one key/);
    for (const bad of [["~", ["rows"], "x", [], []], ["~", ["rows"], "id", 1, []], ["~", ["rows"], "id", [], [1]], ["~", ["rows"], "id", [], [], 1], ["~", ["rows"], "id", [], []].concat(["a", "b"] as any), ["~", ["rows", ["id", 1], "sub"], "id", [], []]]) expect(await push(bad), J(bad)).not.toBeNull();
  });

  it("出ていくもの: 形に無いものは落とし、形に合わない値は送らずに記録する", () => {
    const b = made((t: any) => ({ o: { x: t.text(3), n: t.maybe(t.integer()), deep: t.maybe({ l: t.maybe(t.list({ id: t.id(), v: t.maybe(t.flag()) })) }) }, l: t.list({ id: t.id() }) }), [["l", "id"]]);
    const lost: string[] = [], give = (p: string, v: any): any => b.give(p, v, (x) => lost.push(x));
    expect(give("o", { x: "far too long", n: null, secret: 1, deep: { l: [{ id: 1, v: true, s: 2 }, "no"] } })).toEqual({ x: "far too long", n: null, deep: { l: [{ id: 1, v: true }] } });
    expect(give("o", { x: 1, n: undefined, deep: { l: {} } })).toEqual({ deep: {} });
    expect(give("o", "text")).toBeUndefined();
    expect(give("o", null)).toBeNull();
    expect(give("l", [{ id: 1 }, {}])).toEqual([{ id: 1 }]);
    expect(give("nope", 1)).toBeUndefined();
    expect(lost).toEqual(["o.deep.l.*", "o.x", "o.deep.l", "o", "l.*.id"]);
    // what the server has beside the shape is kept under what a page wrote
    expect(b.keep("o", { x: "new", deep: { l: [{ id: 1 }, { id: 2 }] } }, { x: "old", secret: 1, deep: { s: 2, l: [{ id: 0, s: 3 }] } })).toEqual({ x: "new", secret: 1, deep: { s: 2, l: [{ id: 1, s: 3 }, { id: 2 }] } });
    expect(b.keep("l", [{ id: 2 }, { id: 1 }], [{ id: 1, s: 1 }, null])).toEqual([{ id: 2 }, { id: 1, s: 1 }]);
    expect(b.keep("o", { x: "a", deep: null }, 1)).toEqual({ x: "a", deep: null });
    expect(b.keep("o", { x: "a", deep: null }, { deep: { s: 1 } })).toEqual({ x: "a", deep: null });
    expect(b.keep("l", [], null)).toEqual([]);
  });

  it("表への問い: 宣言した項目・並び・数だけ", async () => {
    const b = made((t: any) => ({ s: t.table({ id: t.id(), n: t.maybe(t.integer()), x: t.text() }, { where: { n: ["is", "from", "to"], x: "contains" }, order: ["n"] }) }), [["s", "id"]]);
    expect(b.query("s", null)).toEqual({ where: [], order: [], offset: 0, limit: 50 });
    expect(b.query("s", null, true).limit).toBe(Number.MAX_SAFE_INTEGER);
    expect(b.query("s", { where: { n: { is: null, from: 1, to: 2 } }, order: ["n"], limit: 100, offset: 5 })).toEqual({ where: [["n", "is", null], ["n", "from", 1], ["n", "to", 2]], order: [["n", false]], offset: 5, limit: 100 });
    for (const q of ["x", { nope: 1 }, { limit: 101 }, { limit: 0 }, { offset: -1 }, { order: "x" }, { order: ["n", "-n", "n"] }, { where: 1 }, { where: { id: 1 } }, { where: { x: "plain" } }, { where: { n: { like: 1 } } }, { where: { n: { from: null } } }]) expect(await fails(() => b.query("s", q)), J(q)).toMatch(/^query/);
    expect(await fails(() => b.push("p", 1, [["=", ["s"], []]]))).toBe("s: a table is changed row by row");
    expect([b.isTable("s"), b.isTable("s.*"), b.most("s")]).toEqual([true, false, undefined]);
  });
});

describe("規則（access.write）", () => {
  const made = (write: any, paths = ["items", "!items.*.mine", "note", "o.x"]): any => {
    const h: any = createStateHub({ $remote: { paths }, $listKeys: { items: "id" }, items: [{ id: "a", text: "", locked: true, mine: 1 }, { id: "b", text: "b" }], note: "", o: null }, {
      access: { shape: (t) => ({ items: t.list({ id: t.text(9), text: t.maybe(t.text(9)), by: t.maybe({ name: t.text(9) }), tags: t.maybe(t.list(t.text(9), 3)), mine: t.maybe(t.integer()) }, 9), note: t.maybe(t.text()), "o.x": t.maybe(t.text()) }), write },
    });
    const s = h.session({ id: "u" });
    s.open("p", null);
    let n = 0;
    return Object.assign((...ops: any[]) => { const r = s.push("p", ++n, ops); return r.ok ? true : r.reason; }, { h });
  };
  const set = ["=", ["items", ["id", "a"], "text"], "x"], put = ["~", ["items"], "id", [], [[null, { id: "c", by: { name: "z" }, tags: ["q"] }]]], del = ["~", ["items"], "id", ["a"], []], move = ["~", ["items"], "id", [], [], ["b", "a"]];

  it("規則が無ければ読み取り専用。長い規則が勝ち、文字列は理由になる", () => {
    expect(made(undefined)(set)).toBe("read-only: items.*.text");
    expect(made({ "items.*": true })(["=", ["note"], "x"])).toBe("read-only: note");
    const p = made({ items: true, "items.*.text": ({ user }: any) => `not for ${user.id}`, note: () => 0 });
    expect(p(set)).toBe("not for u");
    expect(p(["=", ["note"], "x"])).toBe("refused: note");
    expect(p(put)).toBe(true);
    expect(p(["=", ["note"], ""], ["=", ["items", ["id", "zz"], "text"], "gone"])).toBe(true);
  });

  it("行の追加・変更・削除・移動を分けて許す", () => {
    const only = (k: string): any => made({ "items.*": { [k]: true } });
    expect([only("add")(put), only("add")(set), only("change")(set), only("change")(del), only("remove")(del), only("remove")(put), only("move")(move), only("change")(move)]).toEqual([true, "refused: items.*.text", true, "refused: items.*", true, "refused: items.*", true, "refused: items.*"]);
    // however it is worded: a row put back under the same key is a change of it
    const all: string[] = [], seen = made({ "items.*": ({ kind, path, was, value }: any) => { all.push(`${kind} ${path} ${J(was)} ${J(value)}`); return true; } });
    expect(seen(["~", ["items"], "id", ["a"], [[null, { id: "a", text: "new" }]]])).toBe(true);
    expect(all).toEqual(['change items.*.text "" "new"']);
    expect(seen(["=", ["items"], [{ id: "b", text: "b" }, { id: "c" }]])).toBe(true);
    expect(all.slice(1)).toEqual(['add items.* undefined {"id":"c"}', 'remove items.* {"id":"a","text":"new"} undefined']);
  });

  it("書く場所を並べる短い形: 「!」の項目は、新しい行にも入れられない", () => {
    const p = made(["items", "!items.*.by", "!items.*.tags"]);
    expect([p(set), p(["=", ["items", ["id", "a"], "tags"], ["q"]]), p(put), p(["~", ["items"], "id", [], [[null, { id: "d", text: "t" }]]])]).toEqual([true, "refused: items.*.tags", "read-only: items.*.by", true]);
    expect(p(["=", ["items", ["id", "a"], "by"], { name: "x" }])).toBe("refused: items.*.by");
    const q = made(["note", "items", "!items.*.by.name"]);
    expect(q(["~", ["items"], "id", [], [[null, { id: "e", by: null }]]])).toBe(true);
    expect(q(put)).toBe("read-only: items.*.by.name");
  });

  it("規則が、決して値の無い項目を読むと断り、どれかを記録する", () => {
    expect(made({ "items.*": ({ row }: any) => row.locked !== true })(set)).toBe("refused");
    expect(said.join()).toMatch(/reads "items\.\*\.locked", which is not in the shape/);
    expect(made({ "items.*": ({ row }: any) => row.mine === undefined })(set)).toBe("refused");
    expect(said.join()).toMatch(/"items\.\*\.mine", which is not shared/);
    for (const rule of [({ next }: any) => !next.by.banned, ({ next }: any) => !("locked" in next), ({ value }: any) => value.role !== "x"]) expect(made({ "items.*": rule })(put)).toBe("refused");
    // (stored with another type, it was left out: no rule takes that for "not there")
    const odd: any = createStateHub({ $remote: { paths: ["items"] }, $listKeys: { items: "id" }, items: [{ id: "a", locked: "yes" }] }, { access: { shape: (t) => ({ items: t.list({ id: t.id(), locked: t.flag() }) }), write: { "items.*": ({ row }: any) => row.locked !== true } } });
    expect(odd.session().push("p", 1, [["~", ["items"], "id", ["a"], []]])).toEqual({ ok: false, reason: "refused" });
    expect(said.at(-1)).toMatch(/"items\.\*\.locked", which the stored value lacks/);
    // what may be missing may be asked for, and read as any value
    expect(made({ "items.*": ({ row }: any) => row.by === undefined && row.text === "" && "text" in row && !("by" in row) })(set)).toBe(true);
    expect(made({ "items.*": ({ next, value }: any) => next.by.name === "z" && next.tags.includes("q") && next.tags.length === 1 && J(value) === J(next) && { ...next }.id === "c" && next.tags.map((x: string) => x).join() === "q" && !next.hasOwnProperty("text") && `${Object.prototype.toString.call(next)}` === "[object Object]" })(put)).toBe(true);
    // a rule changes nothing, and answers at once
    for (const rule of [({ next }: any) => { next.text = "z"; return true; }, ({ next }: any) => { next.tags.push("z"); return true; }, ({ next }: any) => delete next.by, async () => true]) expect(made({ "items.*": rule })(put)).toBe("refused");
    expect(said.join()).toMatch(/its promise is not waited for/);
  });

  it("行でないものの上に行を置く・共有の一部だけを含むもの", () => {
    expect(made(["items"])(["=", ["o"], { x: "1" }])).toBe("not a shared path: o");
    expect(made(["o.x", "note"])(["=", ["o", "x"], "1"])).toBe(true);
    const p = made(["note", "items"]);
    expect(p(["=", ["note"]])).toBe(true);
    expect(p(["=", ["items", ["id", "a"], "mine"], 2])).toBe("not a shared path: items.*.mine");
    expect(p(["=", ["items", ["id", "a"]], { id: "a", mine: 5 }])).toBe("has what is not shared: items.*");
    expect(p(["~", ["items"], "id", [], [[null, { id: "z", mine: 5 }]]])).toBe("has what is not shared: items");
    expect(p(["=", ["items", ["id", "a"]], { id: "a" }])).toBe(true);
  });

  it("書き間違いは、始まる前に断る", () => {
    for (const [write, why] of [
      [{ nope: true }, /"nope" is not a shared path/], [["o"], /"o" is not a shared path/], [{ "note.*": true }, /needs \$listKeys "note"/], [{ items: { add: true } }, /are for rows/], [{ "items.*": { edit: true } }, /unknown "edit"/],
    ] as [any, RegExp][]) expect(() => made(write)).toThrow(why);
  });
});

describe("receiver", () => {
  it("ページのほかの入口（webhook の本文）も、形から組み立てた値だけを渡す", () => {
    const read = receiver((t) => ({ title: t.text(5), tags: t.list(t.text(3), 2) }));
    expect(read('{"title":"a","tags":["x"]}')).toEqual({ title: "a", tags: ["x"] });
    expect(Object.keys(read('{"title":"a","tags":[]}') as object)).toEqual(["title", "tags"]);
    for (const bad of ['{"title":"abcdef","tags":[]}', '{"title":"a"}', '{"title":"a","tags":[],"admin":1}', '{"title":"a","tags":[],"__proto__":{"x":1}}', "[]", "null"])
      expect(() => read(bad), bad).toThrow(Refusal);
    expect(() => read("{")).toThrow(SyntaxError);
  });
});
