// @vitest-environment node
/**
 * headless.test.ts — `@wcstack/state/headless`（docs/headless-state-design.md）: DOM の無い環境で state を動かす。
 * 同じ確かめを、ソースと、配布物と同じ作り方のバンドル（名前の短縮と terser）の両方に行う。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import type { createHeadlessState as Create } from "../src/headless";
// @ts-ignore — a plain ES module next to build.mjs
import { MANGLE_PROPS } from "../mangle.mjs";
// @ts-ignore — the second minifier pass build.mjs runs
import { terse } from "../minify.mjs";

const messageOf = (fn: () => unknown): string => {
  try { fn(); return "(no error)"; } catch (e) { return (e as Error).message; }
};

const cart = () => ({
  rate: 10,
  items: [{ name: "a", price: 100, qty: 1 }, { name: "b", price: 50, qty: 2 }],
  get "items.*.sub"(): number { return (this as any)["items.*.price"] * (this as any)["items.*.qty"]; },
  get total(): number { return (this as any).$getAll("items.*.sub").reduce((a: number, b: number) => a + b, 0); },
  get taxed(): number { return (this as any).total * (100 + (this as any).rate) / 100; },
  add(name: string, price: number) { (this as any).items = (this as any).items.concat({ name, price, qty: 1 }); return "added"; },
});

const sources: [string, () => Promise<{ createHeadlessState: typeof Create }>][] = [
  ["ソース", () => import("../src/headless")],
  ["配布物と同じ作りのバンドル", async () => {
    const dir = resolve(__dirname, "../node_modules/.cache/state-next");
    mkdirSync(dir, { recursive: true });
    const outfile = resolve(dir, "headless.bundle.mjs");
    await build({
      entryPoints: [resolve(__dirname, "../src/headless.ts")], bundle: true, minify: true, format: "esm",
      target: "es2022", outfile, legalComments: "none", mangleProps: MANGLE_PROPS, logLevel: "error",
    });
    await terse(outfile);
    return import(/* @vite-ignore */ `${pathToFileURL(outfile).href}?t=${Date.now()}`);
  }],
];

describe.each(sources)("createHeadlessState（%s）", (_name, load) => {
  let create: typeof Create;
  beforeAll(async () => {
    expect(typeof document).toBe("undefined");
    ({ createHeadlessState: create } = await load());
  }, 60_000);

  it("getter・ワイルドカードのパス・メソッドが画面と同じに動き、結果を返す", () => {
    const s = create(cart());
    expect(s.read((x) => x.taxed)).toBeCloseTo(220);
    expect(s.write((x) => { x["items.*.qty" as never] as unknown; (x as any)["items.1.qty"] = 4; x.rate = 0; return x.add("c", 5); })).toBe("added");
    expect(s.read((x) => [x.total, x.taxed, (x as any)["items.2.sub"]])).toEqual([305, 305, 5]);
  });

  it("定義を写す: 作った state どうしも、元の定義も、互いの書き込みを見ない", () => {
    const definition = { user: { name: "A", tags: ["x"] }, list: [{ v: 1 }] };
    const a = create(definition);
    const b = create(definition);
    a.write((x) => { (x as any)["user.name"] = "B"; (x as any)["list.0.v"] = 9; x.user.tags.push("y"); });
    expect(a.read((x) => [(x as any)["user.name"], (x as any)["list.0.v"]])).toEqual(["B", 9]);
    expect(b.read((x) => [(x as any)["user.name"], (x as any)["list.0.v"], x.user.tags.length])).toEqual(["A", 1, 1]);
    expect(definition).toEqual({ user: { name: "A", tags: ["x"] }, list: [{ v: 1 }] });
  });

  it("凍結した定義も書ける", () => {
    const definition = Object.freeze({ n: 1, o: Object.freeze({ v: 1 }), l: Object.freeze([1, 2]) as readonly number[] });
    const s = create(definition as { n: number; o: { v: number }; l: number[] });
    s.write((x) => { x.n = 2; (x as any)["o.v"] = 3; (x as any)["l.0"] = 4; });
    expect(s.read((x) => [x.n, (x as any)["o.v"], (x as any)["l.0"], (x as any)["l.1"]])).toEqual([2, 3, 4, 2]);
    expect(definition.o.v).toBe(1);
  });

  it("循環と共有は形を保ち、空きのある配列は長さを保ち、入れ子のアクセサは写す", () => {
    const shared = { v: 1 };
    const ring: any = { shared, again: shared, bare: Object.assign(Object.create(null), { k: 1 }), get twice() { return this.shared.v * 2; } };
    ring.self = ring;
    const holes: unknown[] = [1];
    holes.length = 3;
    const s = create({ ring, holes });
    s.read((x) => {
      const r = x.ring;
      expect(r === ring).toBe(false);
      expect(r.self === r).toBe(true);
      expect(r.shared === r.again).toBe(true);
      expect(r.bare.k).toBe(1);
      expect(r.twice).toBe(2);
      expect([x.holes.length, 1 in x.holes]).toEqual([3, false]);
    });
  });

  it("クラスのインスタンス・Date・関数は写さずに共有する。クラスで書いた state はメソッドを継承する", () => {
    class Money { constructor(public yen: number) {} }
    const money = new Money(1);
    const at = new Date(0);
    class Counter { count = 1; money = money; at = at; get double() { return this.count * 2; } inc() { this.count++; } }
    const s = create(new Counter());
    s.write((x) => x.inc());
    expect(s.read((x) => [x.count, x.double])).toEqual([2, 4]);
    expect(s.read((x) => x.money === money && x.at === at)).toBe(true);
  });

  it("read の中の書き込みは誤りになり、抜けたあとは（throw しても）書ける", () => {
    const s = create({ n: 1 });
    expect(messageOf(() => s.read((x) => { x.n = 2; }))).toMatch(/^\[@wcstack\/state\]/);
    expect(() => s.read(() => { throw new Error("mine"); })).toThrow("mine");
    s.write((x) => { x.n = 3; });
    expect(s.read((x) => x.n)).toBe(3);
  });

  it("誤りには説明の文が付く", () => {
    const s = create(cart());
    const message = messageOf(() => s.write((x) => { (x as any).total = 1; }));
    expect(message).toMatch(/total/);
    expect(message).toMatch(/setter/);
  });

  it("オブジェクトでない定義は断る", () => {
    for (const bad of [null, undefined, 1, "x", [], () => ({})]) {
      expect(messageOf(() => create(bad as any))).toContain("createHeadlessState: the definition must be an object");
    }
  });

  it("$watch・$stream・ライフサイクルは動かない。$stream の値は initial のまま", async () => {
    const ran = vi.fn();
    const s = create({
      n: 1, $watch: { n: ran }, $connectedCallback: ran, $updatedCallback: ran, $disconnectedCallback: ran,
      $stream: { ticks: { source: ran, initial: 3 } },
    } as Record<string, any>);
    s.write((x) => { x.n = 2; });
    await new Promise((r) => setTimeout(r, 10));
    expect(s.read((x) => x.ticks)).toBe(3);
    expect(ran).not.toHaveBeenCalled();
  });

  it("$command は受け手なし（[]）、$stateElement は null", () => {
    const s = create({ $commandTokens: ["go"], go() { return (this as any).$command.go.emit(1); } } as Record<string, any>);
    expect(s.write((x) => x.go())).toEqual([]);
    expect(s.read((x) => (x as any).$stateElement)).toBe(null);
  });

  it("$afterRender は受けるだけで呼ばない（描画がない）", async () => {
    const ran = vi.fn();
    const s = create({ n: 1, inc() { (this as any).n++; (this as any).$afterRender(ran); return (this as any).n; } } as Record<string, any>);
    expect(s.write((x) => x.inc())).toBe(2);
    await new Promise((r) => setTimeout(r, 10));
    expect(ran).not.toHaveBeenCalled();
  });

  it("$listKeys と $recursion が使える", () => {
    const s = create({
      $listKeys: { rows: "id" }, $recursion: { "tree.*": "children.*" },
      rows: [{ id: 1, v: 1 }, { id: 2, v: 2 }],
      tree: [{ v: 1, children: [{ v: 2, children: [] }] }],
      get "tree.**.sum"() { return (this as any)["tree.**.v"] + (this as any).$getAll("tree.**.children.*.sum").reduce((a: number, b: number) => a + b, 0); },
      get "rows.*.twice"() { return (this as any)["rows.*.v"] * 2; },
    } as Record<string, any>);
    s.write((x) => { x.rows = [{ id: 2, v: 5 }, { id: 1, v: 1 }]; });
    expect(s.read((x) => [x["rows.0.twice"], x["rows.1.twice"], x["tree.0.sum"]])).toEqual([10, 2, 3]);
  });

  describe("subscribe と version", () => {
    const make = () => {
      const s = create({
        a: 1, b: 1, o: { x: 1 }, items: [{ q: 1 }, { q: 2 }],
        get sum() { return this.a + this.b; },
        async slow() { this.a = 2; await 0; this.a = 3; this.b = 3; await 0; this.b = 4; },
        bad() { this.a = 99; throw new Error("mine"); },
      } as Record<string, any>);
      const seen: number[] = [];
      const off = s.subscribe(() => seen.push(s.read((x) => x.sum)));
      return { s, seen, off };
    };
    const settle = async () => { for (let i = 0; i < 5; i++) await 0; };

    it("write が返る前に 1 回だけ呼び、そのとき getter は新しい値になっている", async () => {
      const { s, seen } = make();
      const before = s.version;
      s.write((x) => { x.a = 5; x.b = 6; });
      expect(seen).toEqual([11]);
      expect(s.version).not.toBe(before);
      await settle();
      expect(seen).toEqual([11]);
      s.write((x) => { s.write((y) => { y.a = 1; }); x.b = 1; });
      expect(seen).toEqual([11, 2]);
    });

    it("入れ子のパス・一覧の差し替え・$update も知らせる", () => {
      const { s, seen } = make();
      s.write((x) => { x["o.x"] = 2; });
      s.write((x) => { x["items.1.q"] = 5; });
      s.write((x) => { x.items = x.items.concat({ q: 3 }); });
      s.write((x) => x.$update("items.*.q", [0], (q: number) => q + 1));
      expect(seen.length).toBe(4);
    });

    it("変わらない write と、read では呼ばず、version も同じ", async () => {
      const { s, seen } = make();
      const before = s.version;
      s.write((x) => { x.a = 1; });
      s.write((x) => x.sum);
      s.read((x) => x.sum);
      await settle();
      expect(seen).toEqual([]);
      expect(s.version).toBe(before);
    });

    it("await の後の書き込みは、マイクロタスクごとに 1 回知らせる", async () => {
      const { s, seen } = make();
      const done = s.write((x) => x.slow());
      expect(seen).toEqual([3]);
      await done;
      await settle();
      expect(seen).toEqual([3, 6, 7]);
    });

    it("途中で throw した write も、書けた分を知らせ、例外を渡す", () => {
      const { s, seen } = make();
      expect(() => s.write((x) => x.bad())).toThrow("mine");
      expect(seen).toEqual([100]);
    });

    it("購読の中の write は次のマイクロタスクで知らせる（再帰しない）", async () => {
      const { s, seen } = make();
      let depth = 0;
      let deepest = 0;
      s.subscribe(() => {
        deepest = Math.max(deepest, ++depth);
        if (s.read((x) => x.a) < 3) s.write((x) => { x.a++; });
        depth--;
      });
      s.write((x) => { x.b = 0; });
      expect(seen).toEqual([1]);
      await settle();
      expect(seen).toEqual([1, 2, 3]);
      expect(deepest).toBe(1);
    });

    it("解除すると呼ばない。同じ関数の 2 回の登録は別々で、知らせの途中の解除も効く", () => {
      const { s, seen, off } = make();
      off();
      const fn = vi.fn();
      const one = s.subscribe(fn);
      let two = () => {};
      s.subscribe(() => two());
      two = s.subscribe(fn);
      s.write((x) => { x.a = 2; });
      expect(fn).toHaveBeenCalledTimes(1);
      one();
      one();
      s.write((x) => { x.a = 3; });
      expect(fn).toHaveBeenCalledTimes(1);
      expect(seen).toEqual([]);
    });

    it("購読が throw しても残りを呼び、誤りを報告する。別の state の購読は呼ばない", () => {
      const { s, seen } = make();
      const other = make();
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        s.subscribe(() => { throw new Error("listener"); });
        const last = vi.fn();
        s.subscribe(last);
        s.write((x) => { x.a = 2; });
        expect(last).toHaveBeenCalledTimes(1);
        expect((error.mock.calls[0][0] as Error).message).toBe("listener");
      } finally {
        error.mockRestore();
      }
      expect(seen).toEqual([3]);
      expect(other.seen).toEqual([]);
    });
  });
});
