/**
 * 何も入っていない `for:` / `if:` のテンプレート（空白だけのものも。空白は描かれないので取り除かれる）。
 * 5.1 までは、行や枝がノードを 1 つも持たず、入れ替えるときに `reading 'remove'` で束縛が失敗して、`else:` の
 * 中身が出なかった。サーバーの描画は `reading 'before'` で失敗した（サーバーのものは ssr.test.ts）。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
beforeAll(() => bootstrapState());
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => { error = vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => {
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});

async function page(html: string, state: Record<string, any>) {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(host);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  return {
    text: () => root.textContent,
    write: async (fn: (s: any) => void) => { el.createState("writable", fn); await flush(); },
  };
}

describe.each([["空", ""], ["空白", " \n "]])("中身が%sのテンプレート", (_name, empty) => {
  it("if: と else: を行き来する", async () => {
    const { text, write } = await page(`<template data-wcs="if: on">${empty}</template><template data-wcs="else:"><b>off</b></template>`, { on: true });
    expect(text()).toBe("");
    await write((s) => { s.on = false; });
    expect(text()).toBe("off");
    await write((s) => { s.on = true; });
    expect(text()).toBe("");
  });

  it("for: の行を足し、並べ替え、消しても、隣の束縛が動く", async () => {
    const { text, write } = await page(`<template data-wcs="for: rows">${empty}</template><i>{{ rows.length }}</i>`, { rows: [1, 2] });
    for (const rows of [[1, 2, 3], [3, 1, 2], [2], []]) {
      await write((s) => { s.rows = rows; });
      expect(text()).toBe(String(rows.length));
    }
  });

  it("行の中のもの", async () => {
    const { text, write } = await page(
      `<template data-wcs="for: rows"><template data-wcs="if: .on">${empty}</template><template data-wcs="else:">{{ .n }}</template></template>`,
      { rows: [{ n: 1, on: true }, { n: 2, on: false }] },
    );
    expect(text()).toBe("2");
    await write((s) => { s["rows.0.on"] = false; });
    expect(text()).toBe("12");
    await write((s) => { s.rows = s.rows.toReversed(); });
    expect(text()).toBe("21");
    await write((s) => { s["rows.0.on"] = true; });
    expect(text()).toBe("1");
  });
});
