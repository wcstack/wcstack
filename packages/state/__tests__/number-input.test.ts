/**
 * number-input.test.ts — 5.0: a two-way `value:` on `<input type="number">` writes a number, and null while the
 * control holds none (dom/view.ts fieldValue; docs/v5-direction-2026-11.md §3.4 D と §8 の 18、2026-11-28・29 の著者の
 * 決定。docs/migration-v5.md#number-input)。4.x は要素の value の文字列を書き、`count + 1` が "51" になった。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { bootstrapState, getBindingsReady, registerFilters } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`number-page-${seq++}`);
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

/** The user types `value` (the control's `input` event). */
async function type(input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event(input.localName === "select" ? "change" : "input", { bubbles: true }));
  await flush();
}

describe("type=\"number\" の双方向の value:（5.0）", () => {
  it("数値を書く。空欄は null、数でない書きかけ（ブラウザは \"\" を返す）も null", async () => {
    const { root, read } = await page(`<input type="number" data-wcs="value: count">`, { count: 5 });
    const input = root.querySelector("input")!;
    expect(input.value).toBe("5");
    await type(input, "7");
    expect(read("count")).toBe(7);
    await type(input, "-2.5");
    expect(read("count")).toBe(-2.5);
    await type(input, "");
    expect(read("count")).toBeNull();
    // happy-dom keeps "1e" where a browser gives "": either way the state gets null
    await type(input, "1e");
    expect(read("count")).toBeNull();
  });

  it("書いた値を、表示している文字に書き戻さない（書きかけの 1.0 も、null の書きかけも残る）", async () => {
    const { root, read } = await page(`<input type="number" data-wcs="value: price">`, { price: 1 });
    const input = root.querySelector("input")!;
    await type(input, "1.0");
    expect(read("price")).toBe(1);
    expect(input.value).toBe("1.0");
    await type(input, "1e");
    expect(read("price")).toBeNull();
    expect(input.value).toBe("1e");
  });

  it("state からは今までどおり: 数値を表示し、null で空にする", async () => {
    const { root, write } = await page(`<input type="number" data-wcs="value: qty">`, { qty: 3 });
    const input = root.querySelector("input")!;
    await write((s) => { s.qty = 12; });
    expect(input.value).toBe("12");
    await write((s) => { s.qty = null; });
    expect(input.value).toBe("");
  });

  it("入力フィルタは数値（null）を受け取る", async () => {
    registerFilters({ doubled: { factory: () => (v: unknown) => (v === null ? "none" : (v as number) * 2), arity: [0, 0] } });
    const { root, read } = await page(`<input type="number" data-wcs="value|doubled: total">`, { total: 0 });
    const input = root.querySelector("input")!;
    await type(input, "21");
    expect(read("total")).toBe(42);
    await type(input, "");
    expect(read("total")).toBe("none");
  });

  it("行の中の数値の入力も数値を書く", async () => {
    const { root, read } = await page(
      `<template data-wcs="for: lines"><input type="number" data-wcs="value: .qty"></template>`,
      { lines: [{ qty: 1 }, { qty: 2 }] },
    );
    await type(root.querySelectorAll("input")[1], "5");
    expect(read("lines.1.qty")).toBe(5);
  });

  it("ほかの欄（text・range・textarea・select）と valueAsNumber: は今までどおり", async () => {
    const { root, read } = await page(
      `<input id="t" data-wcs="value: text"><input id="r" type="range" data-wcs="value: level"><textarea data-wcs="value: memo"></textarea>` +
      `<select data-wcs="value: pick"><option value="1">1</option><option value="2">2</option></select>` +
      `<input id="n" type="number" data-wcs="valueAsNumber: exact">`,
      { text: 0, level: 50, memo: "", pick: "1", exact: 1 },
    );
    await type(root.querySelector("#t")!, "8");
    expect(read("text")).toBe("8");
    await type(root.querySelector("#r")!, "60");
    expect(read("level")).toBe("60");
    await type(root.querySelector("textarea")!, "9");
    expect(read("memo")).toBe("9");
    await type(root.querySelector("select")!, "2");
    expect(read("pick")).toBe("2");
    await type(root.querySelector("#n")!, "");
    expect(Number.isNaN(read("exact"))).toBe(true);
  });
});
