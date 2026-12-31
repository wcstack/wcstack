/**
 * doc.test.ts — 操作とパス（remote/doc.ts・paths.ts・replica.ts）: どの写しでも同じ結果になる計算だけを、単独で確かめる。
 */
import { describe, expect, it } from "vitest";
import { apply, changes, diff, key, mark, marks, merge, notJson, valueAt } from "../../src/remote/doc";
import { after } from "../../src/hub/access";
import { Paths } from "../../src/remote/paths";
import { random } from "./support";

describe("操作", () => {
  it("diff を merge すると、その並びになる。apply と after は同じ結果で、after は元を変えない", () => {
    const R = random(3);
    for (let i = 0; i < 500; i++) {
      const pick = (): any[] => [...Array(8).keys()].filter(() => R(2)).map((id) => ({ id, v: R(3) })).sort(() => R(3) - 1);
      const was = pick(), now = pick(), kept = now.map((r) => was.find((o) => o.id === r.id) ?? r);
      const op = diff(["l"], "id", was.map((r) => r.id), kept);
      expect(op ? merge(was, op) : was).toEqual(kept);
      const ops = changes(["l"], "id", was, now), doc = { l: was }, before = structuredClone(doc), next = after(doc, ops);
      expect(next).toEqual({ l: now });
      expect(doc).toEqual(before);
      for (const o of ops) apply(doc, o);
      expect(doc).toEqual({ l: now });
    }
  });

  it("changes: 鍵の無いリストと値は丸ごと。無くなった項目は、値の無い操作になる", () => {
    expect(changes(["a"], undefined, [1], [1])).toEqual([]);
    expect(changes(["a"], undefined, [1], [2])).toEqual([["=", ["a"], [2]]]);
    expect(changes(["a"], "id", null, undefined)).toEqual([["=", ["a"]]]);
    expect(changes(["a"], "id", [{ id: 1, x: 1 }], [{ id: 1, y: 2 }])).toEqual([["=", ["a", ["id", 1], "x"]], ["=", ["a", ["id", 1], "y"], 2]]);
  });

  it("行やオブジェクトが無くなっていれば、何も変えない", () => {
    const doc = (): any => ({ l: [{ id: 1 }], n: null, s: "x", u: [1, 2] });
    for (const op of [["=", ["l", ["id", 2], "x"], 1], ["=", ["n", "x"], 1], ["=", ["s", "x"], 1], ["=", ["none", "x"], 1], ["=", ["n", ["id", 1]], 1], ["=", ["u", 5], 1], ["=", ["s", 0], 1], ["~", ["n"], "id", [], []], ["=", ["__proto__", "x"], 1]] as any[]) {
      const d = doc();
      expect(apply(d, op), JSON.stringify(op)).toBe(false);
      expect(d).toEqual(doc());
      expect(after(d, [op])).toBe(d);
    }
    const d = doc();
    expect(apply(d, ["=", ["u", 1], 9])).toBe(true);
    expect(apply(d, ["=", ["s"]])).toBe(true);
    expect(d).toEqual({ l: [{ id: 1 }], n: null, s: undefined, u: [1, 9] });
    // a name is no way into an array: "0" would be a row no rule sees
    expect(after({ l: [1] }, [["=", ["l", "0"], 2]])).toEqual({ l: [1] });
    expect(after({ a: 1 }, [["=", ["b"]]])).toHaveProperty("b", undefined);
    const same = { a: undefined };
    expect(after(same, [["=", ["a"]]])).toBe(same);
    expect([key([1], 0), key([1], -1), key({}, "prototype")]).toEqual([0, undefined, undefined]);
    expect([valueAt(doc(), ["l", ["id", 1], "id"]), valueAt(doc(), ["n", "x"]), valueAt(doc(), ["l", ["id", 9]])]).toEqual([1, undefined, undefined]);
  });

  it("mark: 項目の順は問わず、値が違えば違う。リストは鍵だけを見る", () => {
    expect(mark({ a: 1, b: { d: 1, c: [2] } })).toBe(mark({ b: { c: [2], d: 1 }, a: 1 }));
    expect(new Set([undefined, null, 0, "0", [], {}, [0], { a: 0 }].map(mark)).size).toBe(8);
    const doc = { l: [{ id: 1, x: 1 }] };
    expect(marks(doc, [["~", ["l"], "id", [], []]])).toEqual([mark([1])]);
    expect(marks({ l: null }, [["~", ["l"], "id", [], []]])).toEqual([mark(null)]);
  });

  it("notJson: JSON にならない値の場所", () => {
    expect([notJson({ a: [1, "x", null, true] }), notJson(Object.create(null)), notJson({ a: [1, { b: Number.NaN }] }), notJson(new Map()), notJson([undefined]), notJson(() => 0)]).toEqual([undefined, undefined, ".a.1.b", "(the value)", ".0", "(the value)"]);
  });
});

describe("共有するパス", () => {
  it("「*」は 1 つまでで、そのリストには鍵が要る", () => {
    expect(() => new Paths(["a.*.b.*.c"], new Map([["a", "id"]]))).toThrow('$remote "a.*.b.*.c": one "*" at most.');
    expect(() => new Paths(["a.*.b"], new Map())).toThrow('$remote "a.*.b" needs $listKeys "a"');
  });

  it("除いたパスは、深いところでも、写すと消え、書くと手元のものが残る", () => {
    const p = new Paths(["o", "!o.in.own", "!o.l.*.own", "!o.k.*.own"], new Map([["o.k", "id"]]));
    const v = { in: { own: 1, x: 1 }, l: [{ own: 1, x: 1 }, 5], k: [{ id: 1, own: "a" }] };
    expect(p.strip(v, "o")).toEqual({ in: { x: 1 }, l: [{ x: 1 }, 5], k: [{ id: 1 }] });
    expect(p.strip({ in: null, l: 3 }, "o")).toEqual({ in: null, l: 3 });
    expect(p.graft({ in: { x: 2 }, l: [{ x: 2 }], k: [{ id: 2 }, { id: 1 }] }, v, "o")).toEqual({ in: { x: 2, own: 1 }, l: [{ x: 2, own: 1 }], k: [{ id: 2 }, { id: 1, own: "a" }] });
    expect([p.mixed(v, "o"), p.mixed({ in: { x: 1 } }, "o"), p.mixed(null, "o"), p.mixed(1, "o.in.x")]).toEqual([true, false, false, false]);
    expect(["o", "o.in", "o.in.own", "o.in.own.x", "p"].map((x) => p.cover(x))).toEqual(["in", "in", "no", "no", "no"]);
    expect(new Paths(["a.b"], new Map()).cover("a")).toBe("above");
  });
});
