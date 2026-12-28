import { describe, expect, it } from "vitest";
import { merge, same, writeChanges } from "../src/merge";

const row = (id: string, qty: number, more = {}) => ({ id, qty, ...more });

describe("merge: サーバーが変えた所はサーバーの値、ほかは利用者の値", () => {
  it.each<[string, any, any, any, any]>([
    ["サーバーが変えていない値は、利用者のまま", 1, 5, 1, 5],
    ["サーバーが変えた値は、サーバーのもの", 1, 5, 2, 2],
    ["キーごとに決める", { a: 1, b: 1 }, { a: 9, b: 1 }, { a: 1, b: 2 }, { a: 9, b: 2 }],
    ["サーバーが足したキーと、ページが足したキーは残る", { a: 1 }, { a: 1, mine: 3 }, { a: 2, theirs: 4 }, { a: 2, mine: 3, theirs: 4 }],
    ["サーバーが消したキーは消える", { a: 1, b: 1 }, { a: 1, b: 1 }, { a: 1 }, { a: 1 }],
    ["前のデータが分からなければ、サーバーのもの", undefined, { a: 9 }, { a: 1 }, { a: 1 }],
    ["行は id で合わせる", [row("a", 1), row("b", 1)], [row("a", 5), row("b", 1)], [row("b", 2), row("a", 1)], [row("b", 2), row("a", 5)]],
    ["サーバーが足した行と、利用者が足した行は残る", [row("a", 1)], [row("a", 1), row("m", 1)], [row("a", 1), row("n", 1)], [row("a", 1), row("n", 1), row("m", 1)]],
    ["利用者が消した行は戻らず、サーバーが消した行は消える", [row("a", 1), row("b", 1), row("c", 1)], [row("b", 1), row("c", 1)], [row("a", 1), row("b", 2)], [row("b", 2)]],
    ["id が無ければ、同じ長さのときに位置で合わせる", [1, 2], [9, 2], [1, 3], [9, 3]],
    ["id が無く長さが違えば、サーバーのもの", [1, 2], [9, 2], [1], [1]],
    ["id が重なっていれば、位置で合わせる", [row("a", 1), row("a", 1)], [row("a", 9), row("a", 1)], [row("a", 1), row("a", 2)], [row("a", 9), row("a", 2)]],
    ["形が変われば、サーバーのもの", { a: [1] }, { a: [2] }, { a: { b: 1 } }, { a: { b: 1 } }],
  ])("%s", (_name, base, now, next, expected) => {
    expect(merge(base, now, next)).toEqual(expected);
  });

  it("same は中身で比べる", () => {
    expect(same({ a: [1, { b: null }] }, { a: [1, { b: null }] })).toBe(true);
    expect(same({ a: 1 }, { b: 1 })).toBe(false);
    expect(same({ a: 1 }, { a: 1, b: 1 })).toBe(false);
    expect(same([1], [1, 2])).toBe(false);
    expect(same([1], { 0: 1 })).toBe(false);
    expect(same(null, {})).toBe(false);
  });
});

describe("writeChanges: 変わった所だけを、できるだけ深く書く", () => {
  const writes = (now: any, next: any) => {
    const out: [string, any][] = [];
    writeChanges("cart", now, next, (p, v) => out.push([p, v]));
    return out;
  };
  it.each<[string, any, any, [string, any][]]>([
    ["同じなら書かない", { a: 1 }, { a: 1 }, []],
    ["行の中の 1 つ", { items: [row("a", 1), row("b", 1)] }, { items: [row("a", 1), row("b", 2)] }, [["cart.items.1.qty", 2]]],
    ["id の無い行", [1, 2], [1, 3], [["cart.1", 3]]],
    ["行の並びが変われば一覧ごと", [row("a", 1), row("b", 1)], [row("b", 1), row("a", 1)], [["cart", [row("b", 1), row("a", 1)]]]],
    ["行の数が変われば一覧ごと", { items: [1] }, { items: [1, 2] }, [["cart.items", [1, 2]]]],
    ["キーが増えればオブジェクトごと", { a: 1 }, { a: 1, b: 2 }, [["cart", { a: 1, b: 2 }]]],
    ["キーが減ればオブジェクトごと", { a: 1, b: 2 }, { a: 1 }, [["cart", { a: 1 }]]],
    ["道に書けないキーがあればオブジェクトごと", { "a.b": 1 }, { "a.b": 2 }, [["cart", { "a.b": 2 }]]],
  ])("%s", (_name, now, next, expected) => {
    expect(writes(now, next)).toEqual(expected);
  });
});
