import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, diagnostics } from "../src/index";

// F26（#401）: 1 つのオブジェクトを getter が結ばない 2 つの配列に置き、片方の行の下へ書くと、もう片方の行には
// 届かない。diagnostics の後付けがそれを [wcs/shared-object-two-arrays] で 1 回言う。

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([diagnostics]);
  bootstrapState();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`shared-object-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  return { root, el };
}

/** The [wcs/shared-object-two-arrays] warnings `run` leads to. */
async function warnings(run: () => Promise<unknown> | unknown): Promise<string[]> {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await run();
    await flush();
    return warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("[wcs/shared-object-two-arrays]"));
  } finally {
    warn.mockRestore();
  }
}

const write = (el: any, path: string, value: unknown) => el.createState("writable", (s: any) => { s[path] = value; });

const NODE = (value: number) => ({ value, children: [] as unknown[] });
const TREE = `<template data-wcs="for: nodes"><div>
  <template data-wcs="for: .children"><i>{{ .value }}</i></template>
</div></template>`;

describe("1 つのオブジェクトを 2 つの配列に置いて、片方の行の下へ書く（wcs/shared-object-two-arrays、F26）", () => {
  it("別々に作った 2 つの配列（#401 の形 A）: 書いた行と、届かない行と、回避の $postUpdate を言う", async () => {
    const e = NODE(20);
    const { root, el } = await page(TREE, { nodes: [{ value: 1, children: [NODE(10), e] }, { value: 2, children: [NODE(77), e] }] });
    const got = await warnings(() => write(el, "nodes.0.children.1.value", 88));
    // （言うとおり、書いた行は描き直され、もう片方の行は古いまま）
    expect([...root.querySelectorAll("i")].map((i) => i.textContent)).toEqual(["10", "88", "77", "20"]);
    expect(got).toEqual([
      '[@wcstack/state] [wcs/shared-object-two-arrays] "nodes.0.children.1.value" was written in an object that is also "nodes.1.children.1", in another array: the write does not reach it there — its bindings, its row getters and a $getAll over those getters keep the old value (#401). Put a copy in each array, or call $postUpdate("nodes.1.children") after the write.',
    ]);
  });

  it("写し（[...kids]）で作った配列（#401 の形 B）でも言う", async () => {
    const kids = [NODE(10), NODE(20)];
    const { el } = await page(TREE, { nodes: [{ value: 1, children: kids }, { value: 2, children: [...kids] }] });
    const got = await warnings(() => write(el, "nodes.1.children.0.value", 5));
    expect(got).toHaveLength(1);
    expect(got[0]).toContain('"nodes.1.children.0.value" was written in an object that is also "nodes.0.children.0"');
  });

  it("同じ 2 つの一覧のパスについては 1 回だけ言う（別の行・別のキーへの書き込みでも）", async () => {
    const a = NODE(1);
    const b = NODE(2);
    const { el } = await page(TREE, { nodes: [{ value: 1, children: [a, b] }, { value: 2, children: [b, a] }] });
    const got = await warnings(async () => {
      write(el, "nodes.0.children.0.value", 3);
      await flush();
      write(el, "nodes.0.children.1.value", 4);
      await flush();
      write(el, "nodes.1.children.0.value", 5);
    });
    expect(got).toHaveLength(1);
  });

  it("ルートの 2 つの一覧の間でも言う", async () => {
    const t = { title: "a" };
    const { el } = await page(
      `<ul><template data-wcs="for: items"><li>{{ .title }}</li></template></ul><ol><template data-wcs="for: picked"><li>{{ .title }}</li></template></ol>`,
      { items: [t, { title: "b" }], picked: [t] },
    );
    const got = await warnings(() => write(el, "items.0.title", "c"));
    expect(got).toEqual([
      '[@wcstack/state] [wcs/shared-object-two-arrays] "items.0.title" was written in an object that is also "picked.0", in another array: the write does not reach it there — its bindings, its row getters and a $getAll over those getters keep the old value (#401). Put a copy in each array, or call $postUpdate("picked") after the write.',
    ]);
  });

  it("言うとおり、もう片方の行・その行 getter・その getter への $getAll は古い値のまま、キーの $getAll は新しい値を見る", async () => {
    const t = { title: "a" };
    const { root, el } = await page(
      `<ul><template data-wcs="for: items"><li>{{ .title }}</li></template></ul><ol><template data-wcs="for: picked"><li>{{ .label }}</li></template></ol>`,
      { items: [t], picked: [t], get "picked.*.label"() { return (this as any)["picked.*.title"].toUpperCase(); } },
    );
    await warnings(() => write(el, "items.0.title", "c"));
    let read: unknown[] = [];
    el.createState("readonly", (s: any) => { read = [s["picked.0.label"], s.$getAll("picked.*.label"), s.$getAll("picked.*.title")]; });
    expect(read).toEqual(["A", ["A"], ["c"]]);
    expect(root.querySelector("ol li")!.textContent).toBe("A");
  });

  it("同じ配列を 2 つのパスが持つとき（書き込みは両方に届く）は言わず、もう片方も描き直される", async () => {
    const items = [{ title: "a" }];
    const { root, el } = await page(
      `<ul><template data-wcs="for: items"><li>{{ .title }}</li></template></ul><ol><template data-wcs="for: backup"><li>{{ .title }}</li></template></ol>`,
      { items, backup: items },
    );
    const got = await warnings(() => write(el, "items.0.title", "c"));
    expect(got).toEqual([]);
    expect(root.querySelector("ol li")!.textContent).toBe("c");
  });

  it("getter の返す一覧（filter）は、getter が結ぶので言わない", async () => {
    const { el } = await page(
      `<ul><template data-wcs="for: items"><li>{{ .title }}</li></template></ul><ol><template data-wcs="for: open"><li>{{ .title }}</li></template></ol>`,
      { items: [{ title: "a", done: false }, { title: "b", done: true }], get open() { return this.items.filter((x: any) => !x.done); } },
    );
    const got = await warnings(() => write(el, "items.0.title", "c"));
    expect(got).toEqual([]);
  });

  it("行の要素そのものを置き換える書き込みは、共有されたオブジェクトへの書き込みではないので言わない", async () => {
    const t = { title: "a" };
    const { el } = await page(
      `<ul><template data-wcs="for: items"><li>{{ .title }}</li></template></ul><ol><template data-wcs="for: picked"><li>{{ .title }}</li></template></ol>`,
      { items: [t], picked: [t] },
    );
    const got = await warnings(() => write(el, "items.0", { title: "new" }));
    expect(got).toEqual([]);
  });

  it("もう片方の配列からオブジェクトが外れた後は言わない", async () => {
    const t = { title: "a" };
    const { el } = await page(
      `<ul><template data-wcs="for: items"><li>{{ .title }}</li></template></ul><ol><template data-wcs="for: picked"><li>{{ .title }}</li></template></ol>`,
      { items: [t], picked: [t] },
    );
    const got = await warnings(async () => {
      write(el, "picked", []);
      await flush();
      write(el, "items.0.title", "c");
    });
    expect(got).toEqual([]);
  });

  it("プリミティブの行と、1 つの配列にしか無いオブジェクトには何も言わない", async () => {
    const { el } = await page(
      `<ul><template data-wcs="for: tags"><li>{{ . }}</li></template></ul><ol><template data-wcs="for: items"><li>{{ .title }}</li></template></ol>`,
      { tags: ["x", "y"], items: [{ title: "a" }] },
    );
    const got = await warnings(() => {
      write(el, "tags.0", "z");
      write(el, "items.0.title", "b");
    });
    expect(got).toEqual([]);
  });
});
