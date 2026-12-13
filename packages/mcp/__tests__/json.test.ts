import { textOf, toJsonable, typeOf } from "../src/json";

describe("toJsonable", () => {
  it("JSON の値はそのまま通す", () => {
    const value = { a: 1, b: "x", c: true, d: null, e: [1, [2, { f: 3 }]] };
    expect(toJsonable(value)).toEqual(value);
  });

  it("JSON が運べない値に名前を付ける", () => {
    expect(toJsonable(NaN)).toBe("NaN");
    expect(toJsonable(-Infinity)).toBe("-Infinity");
    expect(toJsonable(12n)).toBe("12n");
    expect(toJsonable(() => 1)).toBe("[function]");
    expect(toJsonable(Symbol("s"))).toBe("[symbol]");
  });

  it("undefined はトップではそのまま、オブジェクトでは省き、配列では null にする", () => {
    expect(toJsonable(undefined)).toBeUndefined();
    expect(toJsonable({ a: undefined, b: 1 })).toEqual({ b: 1 });
    expect(toJsonable([undefined, 1])).toEqual([null, 1]);
  });

  it("Date は toJSON の結果になる", () => {
    expect(toJsonable({ at: new Date(0) })).toEqual({ at: "1970-01-01T00:00:00.000Z" });
  });

  it("Map と Set は中身を保ったまま印を付ける", () => {
    expect(toJsonable(new Map<unknown, unknown>([["k", 1], [2, undefined]]))).toEqual({ "[Map]": [["k", 1], [2, null]] });
    expect(toJsonable(new Set([1, "a"]))).toEqual({ "[Set]": [1, "a"] });
  });

  it("DOM ノードはタグ名だけにする", () => {
    expect(toJsonable({ el: { nodeType: 1, nodeName: "DIV" } })).toEqual({ el: "[div]" });
    expect(toJsonable({ nodeType: 3 })).toBe("[node]");
  });

  it("循環は [circular] で止める", () => {
    const a: Record<string, unknown> = { name: "a" };
    a.self = a;
    a.list = [a];
    expect(toJsonable(a)).toEqual({ name: "a", self: "[circular]", list: ["[circular]"] });
  });

  it("同じ値を兄弟として二度持つのは循環ではない", () => {
    const shared = { n: 1 };
    expect(toJsonable({ x: shared, y: shared })).toEqual({ x: { n: 1 }, y: { n: 1 } });
  });

  it("深すぎる入れ子は [depth] で止める", () => {
    let deep: unknown = "end";
    for (let i = 0; i < 40; i++) deep = { next: deep };
    expect(JSON.stringify(toJsonable(deep))).toContain("[depth]");
  });
});

describe("typeOf", () => {
  it("値の種類を短い名前で返す", () => {
    expect(typeOf(null)).toBe("null");
    expect(typeOf([1, 2, 3])).toBe("array(3)");
    expect(typeOf({})).toBe("object");
    expect(typeOf("s")).toBe("string");
    expect(typeOf(1)).toBe("number");
    expect(typeOf(undefined)).toBe("undefined");
  });
});

describe("自分のコードが投げる値", () => {
  it("toJSON() や getter が投げても、その場所に理由を書いて続ける", () => {
    const value = { ok: 1, box: { toJSON() { throw new Error("no"); } }, get bad() { throw null; } };
    expect(toJsonable(value)).toEqual({ ok: 1, box: "[error: no]", bad: "[error: null]" });
  });

  it("投げられたものは何でも文字になる", () => {
    expect(textOf(new TypeError("x"))).toBe("x");
    expect(textOf("quota")).toBe("quota");
    expect(textOf(null)).toBe("null");
    expect(textOf({ code: 4 })).toBe(`{"code":4}`);
    expect(textOf(Object.create(null))).toBe("{}");
    expect(textOf(Symbol("s"))).toBe("Symbol(s)");
  });
});
