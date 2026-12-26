/**
 * rows-by-id.test.ts — 5.0: 一覧の行を `id` で合わせる（list.ts の reconcile、engine の itemChanged。
 * docs/v5-direction-2026-11.md §8 の 4・18、docs/migration-v5.md#rows-by-id）。
 *
 * 参照で見つからない項目は、同じ `id` の古い項目の行を受け継ぐ: 行の DOM と、束縛が書いていない中身（打った文字）が残り、
 * 行は新しい項目を描く。新しい配列のどの項目も、`id` を持つ plain なオブジェクトで、`id` が重ならないときだけ。
 * そうでない配列は、4.x と同じく参照だけで合わせ、何も言わない。opt-out は無い（明示の `$listKeys` は今までどおり）。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, temporal } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([temporal]);
  bootstrapState();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`rows-by-id-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  const write = async (fn: (s: any) => void) => {
    el.createState("writable", fn);
    await flush();
  };
  const read = <T>(fn: (s: any) => T): T => {
    let out!: T;
    el.createState("readonly", (s: any) => { out = fn(s); });
    return out;
  };
  return { root, write, read };
}

const LIST = `<ul><template data-wcs="for: people"><li><b>{{ $1 }}</b><i>{{ .name }}</i><input class="note"></li></template></ul>`;
const lis = (root: ShadowRoot) => [...root.querySelectorAll("li")];
const texts = (root: ShadowRoot, sel: string) => [...root.querySelectorAll(sel)].map((n) => n.textContent);

describe("5.0: 同じ id の別のオブジェクトは、その id の行を受け継ぐ", () => {
  it("取り直した一覧: 行の DOM と打った文字は残り、新しい値を描く。state の項目は新しいオブジェクト", async () => {
    const { root, write, read } = await page(LIST, { people: [{ id: 1, name: "a" }, { id: 2, name: "b" }] });
    const before = lis(root);
    (before[1].querySelector("input") as HTMLInputElement).value = "typed";
    const fetched = [{ id: 1, name: "a2" }, { id: 2, name: "b2" }];
    await write((s) => { s.people = fetched; });
    expect(lis(root)).toEqual(before);
    expect(texts(root, "i")).toEqual(["a2", "b2"]);
    expect((before[1].querySelector("input") as HTMLInputElement).value).toBe("typed");
    expect(read((s) => s.people[1] === fetched[1])).toBe(true);
  });

  it("半分が消え、半分が新しく、残りが逆順: 残った行は同じノードのまま動き、添字も描き直す", async () => {
    const { root, write } = await page(LIST, {
      people: [1, 2, 3, 4].map((id) => ({ id, name: `p${id}` })),
    });
    const [n1, n2, n3, n4] = lis(root);
    await write((s) => { s.people = [{ id: 4, name: "p4" }, { id: 9, name: "p9" }, { id: 3, name: "p3!" }, { id: 8, name: "p8" }]; });
    const now = lis(root);
    expect(now[0]).toBe(n4);
    expect(now[2]).toBe(n3);
    expect([n1, n2].some((n) => n.isConnected)).toBe(false);
    expect(texts(root, "b")).toEqual(["0", "1", "2", "3"]);
    expect(texts(root, "i")).toEqual(["p4", "p9", "p3!", "p8"]);
  });

  it("getter が毎回返す新しいオブジェクトの一覧でも行は残る（$listKeys の届かない一覧）", async () => {
    const { root, write } = await page(`<ul><template data-wcs="for: shown"><li>{{ .name }}</li></template></ul>`, {
      source: [{ id: 1, name: "a" }, { id: 2, name: "b" }],
      suffix: "",
      get shown() { return this.source.map((each: any) => ({ id: each.id, name: each.name + this.suffix })); },
    });
    const before = lis(root);
    await write((s) => { s.suffix = "!"; });
    expect(lis(root)).toEqual(before);
    expect(texts(root, "li")).toEqual(["a!", "b!"]);
  });

  it("受け継いだ行の入れ子の一覧と行の getter は、新しい項目から描き直す", async () => {
    const { root, write } = await page(
      `<template data-wcs="for: people"><section><h2>{{ people.*.upper }}</h2><template data-wcs="for: .tags"><i>{{ . }}</i></template></section></template>`,
      {
        people: [{ id: 1, name: "a", tags: ["x"] }],
        get "people.*.upper"() { return (this as any)["people.*.name"].toUpperCase(); },
      },
    );
    const section = root.querySelector("section")!;
    await write((s) => { s.people = [{ id: 1, name: "b", tags: ["y", "z"] }]; });
    expect(root.querySelector("section")).toBe(section);
    expect(texts(root, "h2")).toEqual(["B"]);
    expect(texts(root, "i")).toEqual(["y", "z"]);
  });

  // the row lands as a write of the element (engine.itemChanged): the add-ons hear of it, as of a row that came in
  it("受け継いだ行の $watch は、入ってきた行と同じく呼ばれる（prev は undefined。並びは位置の順）", async () => {
    const calls: unknown[][] = [];
    const { write } = await page(LIST, {
      people: [{ id: 1, name: "a" }, { id: 2, name: "b" }],
      $watch: { "people.*.name"(cur: unknown, prev: unknown) { calls.push([cur, prev]); } },
    });
    await write((s) => { s.people = [{ id: 3, name: "c" }, { id: 1, name: "a2" }]; });
    expect(calls).toEqual([["c", undefined], ["a2", undefined]]);
  });

  it("プロトタイプの無いオブジェクトも plain なオブジェクトとして合わせる", async () => {
    const bare = (id: number, name: string) => Object.assign(Object.create(null), { id, name });
    const { root, write } = await page(LIST, { people: [bare(1, "a")] });
    const before = lis(root);
    await write((s) => { s.people = [bare(1, "a2")]; });
    expect(lis(root)).toEqual(before);
    expect(texts(root, "i")).toEqual(["a2"]);
  });

  it("参照で見つかる行の並べ替えと追加は、今までどおり（id は使わない）", async () => {
    const a = { id: 1, name: "a" };
    const b = { id: 2, name: "b" };
    const c = { id: 3, name: "c" };
    const { root, write } = await page(LIST, { people: [a, b, c] });
    const [na, nb, nc] = lis(root);
    await write((s) => { s.people = [a, c, b, { id: 4, name: "d" }]; });
    expect(lis(root).slice(0, 3)).toEqual([na, nc, nb]);
    expect(texts(root, "i")).toEqual(["a", "c", "b", "d"]);
  });
});

describe("5.0: id で合わせない一覧は、エラーなしに参照だけで合わせる（4.x と同じ）", () => {
  class Row {
    constructor(public id: number, public name: string) {}
  }
  it.each([
    ["id の無い項目", [{ id: 1, name: "a" }, { id: 2, name: "b" }], [{ id: 1, name: "a2" }, { name: "b2" }]],
    ["null の id", [{ id: 1, name: "a" }], [{ id: null, name: "a2" }]],
    ["重なる id", [{ id: 1, name: "a" }, { id: 2, name: "b" }], [{ id: 1, name: "a2" }, { id: 1, name: "b2" }]],
    ["plain でない項目（クラスのインスタンス）", [new Row(1, "a")], [new Row(1, "a2")]],
  ])("%s: 行を作り直す", async (_name, before, after) => {
    const error = vi.spyOn(console, "error");
    const { root, write } = await page(LIST, { people: before });
    const old = lis(root);
    await write((s) => { s.people = after; });
    expect(old.some((n) => n.isConnected)).toBe(false);
    expect(texts(root, "i")).toEqual(after.map((x) => x.name));
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("古い項目に id が無い行・古い配列に 2 度あったオブジェクトの行は、id で渡さない", async () => {
    const twice = { id: 1, name: "a" };
    const { root, write } = await page(LIST, { people: [twice, twice, { name: "no id" }] });
    const old = lis(root);
    await write((s) => { s.people = [{ id: 1, name: "a2" }, { id: 2, name: "b" }]; });
    expect(old.some((n) => n.isConnected)).toBe(false);
    expect(texts(root, "i")).toEqual(["a2", "b"]);
  });

  it("項目がオブジェクトでない一覧（文字列）は、値で合わせる", async () => {
    const { root, write } = await page(`<ul><template data-wcs="for: words"><li>{{ . }}</li></template></ul>`, { words: ["a", "b"] });
    const [, nb] = lis(root);
    await write((s) => { s.words = ["b", "c"]; });
    expect(lis(root)[0]).toBe(nb);
    expect(texts(root, "li")).toEqual(["b", "c"]);
  });
});
