/**
 * first-sync.test.ts — 5.0: a two-way member whose input declares `initial: "target"` is held by the element at the first
 * sync — the element's value goes to the path, and the state's is applied only when the element has none (`undefined`).
 * dom/wc.ts attachProperty。docs/v5-direction-2026-11.md §3.1 の 2・§8 の 7。上流への提案 wc-bindable-protocol#67。
 * docs/migration-v5.md#storage-first-sync・#trigger-first-sync。4.x は state が勝った（`#init=element` を書かない限り）。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

/** A two-way member `value` (and an input-only `level`), with `initial: "target"` on both; every write is recorded. */
function held(start: unknown, tag = `fs-held-${seq++}`): string {
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: [{ name: "value", event: `${tag}:value`, getter: (e: Event) => (e.target as any).value }],
      inputs: [{ name: "value", initial: "target" }, { name: "level", initial: "target" }],
    };
    writes: [string, unknown][] = [];
    #value: unknown = start;
    #level: unknown = "own";
    get value() { return this.#value; }
    set value(v: unknown) { this.writes.push(["value", v]); this.#value = v; }
    get level() { return this.#level; }
    set level(v: unknown) { this.writes.push(["level", v]); this.#level = v; }
    /** The element's own change (a load, a cross-tab event). */
    change(v: unknown): void {
      this.#value = v;
      this.dispatchEvent(new CustomEvent(`${tag}:value`));
    }
  });
  return tag;
}

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`fs-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  const read = (path: string): unknown => {
    let v: unknown;
    el.createState("readonly", (s: any) => { v = s[path]; });
    return v;
  };
  const write = async (fn: (s: any) => void) => {
    el.createState("writable", fn);
    await flush();
  };
  return { root, read, write };
}

describe("initial: \"target\" の入力（双方向のメンバー）", () => {
  it("要素が値を持っていれば要素が勝つ: 要素の値がパスに入り、state の初期値は要素に書かない", async () => {
    const tag = held({ saved: 1 });
    const { root, read } = await page(`<${tag} data-wcs="value: cart"></${tag}>`, { cart: [] });
    const el = root.querySelector(tag) as any;
    expect(read("cart")).toEqual({ saved: 1 });
    expect(el.writes).toEqual([]);
  });

  it("要素の値が undefined（値が無い）なら state が勝つ: 初期値を要素に書く", async () => {
    const tag = held(undefined);
    const { root, read } = await page(`<${tag} data-wcs="value: cart"></${tag}>`, { cart: [] });
    const el = root.querySelector(tag) as any;
    expect(read("cart")).toEqual([]);
    expect(el.writes).toEqual([["value", []]]);
  });

  it("null は普通の値: 要素が勝ち、パスは null になる", async () => {
    const tag = held(null);
    const { read } = await page(`<${tag} data-wcs="value: cart"></${tag}>`, { cart: [] });
    expect(read("cart")).toBeNull();
  });

  it("trigger の形: 要素の false が、true で始めた state より先。要素には何も書かない", async () => {
    const tag = held(false);
    const { root, read } = await page(`<${tag} data-wcs="value: go"></${tag}>`, { go: true });
    expect(read("go")).toBe(false);
    expect((root.querySelector(tag) as any).writes).toEqual([]);
  });

  it("束ねた後は今までどおり: state の書き込みは要素へ、要素の変化は state へ", async () => {
    const tag = held("loaded");
    const { root, read, write } = await page(`<${tag} data-wcs="value: v"></${tag}>`, { v: "seed" });
    const el = root.querySelector(tag) as any;
    await write((s) => { s.v = "typed"; });
    expect(el.writes).toEqual([["value", "typed"]]);
    el.change("other tab");
    await flush();
    expect(read("v")).toBe("other tab");
  });

  it("#init= は束縛ごとに上書きする: state なら state が勝ち、none なら何もしない", async () => {
    const tag = held("loaded");
    const { root, read } = await page(
      `<${tag} class="state" data-wcs="value#init=state: a"></${tag}><${tag} class="none" data-wcs="value#init=none: b"></${tag}>`,
      { a: "seed-a", b: "seed-b" },
    );
    expect((root.querySelector(".state") as any).writes).toEqual([["value", "seed-a"]]);
    expect(read("a")).toBe("seed-a");
    expect((root.querySelector(".none") as any).writes).toEqual([]);
    expect(read("b")).toBe("seed-b");
  });

  it("入力だけのメンバーには効かない（双方向のメンバーだけ）: state が勝つ", async () => {
    const tag = held(1);
    const { root } = await page(`<${tag} data-wcs="level: lv"></${tag}>`, { lv: "seed" });
    expect((root.querySelector(tag) as any).writes).toEqual([["level", "seed"]]);
  });

  it("後から定義される要素・行の要素・スプレッドのメンバーも同じ", async () => {
    const late = `fs-late-${seq++}`;
    const tag = held("row value");
    const { root, read } = await page(
      `<${late} data-wcs="value: a"></${late}>`
      + `<template data-wcs="for: rows"><${tag} data-wcs="value: .v"></${tag}></template>`
      + `<${tag} class="spread" data-wcs="...: slot"></${tag}>`,
      { a: "seed", rows: [{ v: "seed" }], slot: { value: "seed" } },
    );
    held("late value", late);
    await flush();
    expect(read("a")).toBe("late value");
    expect(read("rows.0.v")).toBe("row value");
    expect(read("slot.value")).toBe("row value");
    expect((root.querySelector(".spread") as any).writes).toEqual([]);
  });

  it("state が読み込んだ後にコードが書いたパスは種ではない: 要素が後から定義されても、state の値が勝つ（$connectedCallback で書いた trigger）", async () => {
    const late = `fs-late-trigger-${seq++}`;
    const { root, read } = await page(`<${late} class="written" data-wcs="value: go"></${late}><${late} class="seed" data-wcs="value: other"></${late}>`, {
      go: false, other: true,
      $connectedCallback(this: any) { this.go = true; },
    });
    held(false, late);
    await flush();
    expect(read("go")).toBe(true);
    expect((root.querySelector(".written") as any).writes).toEqual([["value", true]]);
    // the seed of the other path is held by the element, as at the page's bind
    expect(read("other")).toBe(false);
    expect((root.querySelector(".seed") as any).writes).toEqual([]);
  });

  it("要素が勝つ最初の同期でも、要素の値が undefined（値が無い）なら種を残す: #init=element では state の値を要素に当て、出力だけのメンバーは何もしない（4.x は undefined で置き換えた）", async () => {
    const tag = held(undefined);
    const out = `fs-output-${seq++}`;
    customElements.define(out, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "picked", event: `${out}:picked` }] };
      picked: unknown = undefined;
    });
    const { root, read } = await page(
      `<${tag} data-wcs="value#init=element: cart"></${tag}><${out} data-wcs="picked: choices"></${out}>`,
      { cart: [], choices: ["kept"] },
    );
    expect(read("cart")).toEqual([]);
    // (the seed goes to the element — <wcs-storage> saves it — and the binding tracks its path: an accessor pair's getter
    // is evaluated, so a later edit reaches the element)
    expect((root.querySelector(tag) as any).writes).toEqual([["value", []]]);
    expect(read("choices")).toEqual(["kept"]);
    // null is a value: it is written
    const nul = held(null);
    const second = await page(`<${nul} data-wcs="value#init=element: cart"></${nul}>`, { cart: [] });
    expect(second.read("cart")).toBeNull();
  });

  it("保存の無いキーのアクセサペア（storage の README §2）: 束縛は getter を読み、後の編集が要素に届く（何も書かない形では、getter が読まれず保存されなかった）", async () => {
    for (const init of ["#init=element", ""]) {
      const tag = held(undefined);
      const { root, write } = await page(`<${tag} data-wcs="value${init}: snapshot"></${tag}>`, {
        form: { name: "" },
        get snapshot() { return { name: this["form.name"] }; },
        set snapshot(v: any) { if (v) this.form = { ...this.form, ...v }; },
      });
      const el = root.querySelector(tag) as any;
      expect(el.writes, init).toEqual([["value", { name: "" }]]);
      await write((s) => { s["form.name"] = "typed"; });
      expect(el.writes, init).toEqual([["value", { name: "" }], ["value", { name: "typed" }]]);
    }
  });

  it("宣言の無い（initial の無い）双方向のメンバーは、今までどおり state が勝つ", async () => {
    const tag = `fs-plain-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: `${tag}:value` }], inputs: [{ name: "value" }] };
      value: unknown = "own";
    });
    const { root, read } = await page(`<${tag} data-wcs="value: v"></${tag}>`, { v: "seed" });
    expect((root.querySelector(tag) as any).value).toBe("seed");
    expect(read("v")).toBe("seed");
  });
});
