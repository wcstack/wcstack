/**
 * post-update-wildcard.test.ts — 5.0: `$postUpdate` のパスに書いた `*` はすべての行（engine.ts の $postUpdate。
 * docs/v5-direction-2026-11.md §8 の 5、docs/migration-v5.md#post-update-wildcard）。
 *
 * 4.x の `*` は、getter と同じく呼んだ行だった: 行のハンドラから呼べばその行だけ、行の外から呼べば何も起きず、何も
 * 言わなかった。5.0 は、添字の段はその行のまま、`*` の段をすべての行にする。行からの相対パス（`.label`）は呼んだ行。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`post-update-page-${seq++}`);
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
  return { root, write };
}

const texts = (root: ShadowRoot, sel: string) => [...root.querySelectorAll(sel)].map((n) => n.textContent);
const ROWS = `<ul><template data-wcs="for: rows"><li><b>{{ .label }}</b><button data-wcs="onclick: own">x</button><button data-wcs="onclick: mine">y</button></li></template></ul>`;

/** Rows whose labels the methods change in place, then post: every row with a `*`, the caller's row with `.label`. */
function rowsState() {
  return {
    rows: [{ label: "a" }, { label: "b" }, { label: "c" }],
    bump(this: any) { for (const row of this.rows) row.label += "!"; },
    all(this: any) { this.bump(); this.$postUpdate("rows.*.label"); },
    own(this: any) { this.bump(); this.$postUpdate("rows.*.label"); },
    mine(this: any) { this.bump(); this.$postUpdate(".label"); },
  };
}

describe("5.0: $postUpdate のパスの * はすべての行", () => {
  it("行の外から呼べば、すべての行を描き直す（4.x は何もしなかった）", async () => {
    const { root, write } = await page(ROWS, rowsState());
    await write((s) => { s.all(); });
    expect(texts(root, "b")).toEqual(["a!", "b!", "c!"]);
  });

  it("行のハンドラから呼んでも、すべての行を描き直す（4.x はその行だけ）", async () => {
    const { root } = await page(ROWS, rowsState());
    (root.querySelectorAll("button")[2] as HTMLElement).click(); // row 1's "own"
    await flush();
    expect(texts(root, "b")).toEqual(["a!", "b!", "c!"]);
  });

  it("行からの相対パス（.label）は、呼んだ行だけ", async () => {
    const { root } = await page(ROWS, rowsState());
    (root.querySelectorAll("button")[3] as HTMLElement).click(); // row 1's "mine"
    await flush();
    expect(texts(root, "b")).toEqual(["a", "b!", "c"]);
  });

  it("添字と * が混ざるパスは、添字の段はその行、* の段はすべての行", async () => {
    const GRID = `<template data-wcs="for: grid"><p><template data-wcs="for: .cells"><i>{{ .text }}</i></template></p></template>`;
    const state = () => ({
      grid: [{ cells: [{ text: "a" }, { text: "b" }] }, { cells: [{ text: "c" }, { text: "d" }] }],
      bump(this: any) { for (const row of this.grid) for (const cell of row.cells) cell.text += "!"; },
    });
    const one = await page(GRID, state());
    await one.write((s) => { s.bump(); s.$postUpdate("grid.1.cells.*.text"); });
    expect(texts(one.root, "i")).toEqual(["a", "b", "c!", "d!"]);
    const two = await page(GRID, state());
    await two.write((s) => { s.bump(); s.$postUpdate("grid.*.cells.0.text"); });
    expect(texts(two.root, "i")).toEqual(["a!", "b", "c!", "d"]);
  });

  it("行からの相対パスに * があれば、呼んだ行の下のすべての行（.cells.*.text）", async () => {
    const { root } = await page(
      `<template data-wcs="for: grid"><p><button data-wcs="onclick: touch">t</button><template data-wcs="for: .cells"><i>{{ .text }}</i></template></p></template>`,
      {
        grid: [{ cells: [{ text: "a" }, { text: "b" }] }, { cells: [{ text: "c" }, { text: "d" }] }],
        touch(this: any) { for (const row of this.grid) for (const cell of row.cells) cell.text += "!"; this.$postUpdate(".cells.*.text"); },
      },
    );
    (root.querySelectorAll("button")[1] as HTMLElement).click(); // grid row 1
    await flush();
    expect(texts(root, "i")).toEqual(["a", "b", "c!", "d!"]);
  });

  it("* の無いパスは今までどおり（配列でないオブジェクトの数字のキー sales.2024.total も）", async () => {
    const { root, write } = await page(`<p>{{ sales.2024.total }}</p>`, {
      sales: { 2024: { total: 1 } },
      bump(this: any) { this.sales[2024].total = 2; this.$postUpdate("sales.2024.total"); },
    });
    await write((s) => { s.bump(); });
    expect(texts(root, "p")).toEqual(["2"]);
  });

  it("要素そのもの（rows.*）: その場で置き換えた要素を読み直す", async () => {
    const { root, write } = await page(`<ul><template data-wcs="for: rows"><li>{{ .label }}</li></template></ul>`, {
      rows: [{ label: "a" }, { label: "b" }],
      swap(this: any) { const arr = this.rows; arr[0] = { label: "x" }; arr[1] = { label: "y" }; this.$postUpdate("rows.*"); },
    });
    await write((s) => { s.swap(); });
    expect(texts(root, "li")).toEqual(["x", "y"]);
  });

  it("どこにも描かれていない一覧（行が無い）でも投げない", async () => {
    const { write } = await page(`<p>{{ n }}</p>`, { n: 1, hidden: [{ v: 1 }] });
    await expect(write((s) => { s.$postUpdate("hidden.*.v"); })).resolves.toBeUndefined();
  });
});
