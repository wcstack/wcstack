/**
 * ネイティブ要素のプロパティ名の誤字（issue #957）: `[wcs/property-unknown]`。タグと名前ごとに 1 回なので、テストごとに
 * 違う組を使う。
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, diagnostics } from "../src/index";

let seq = 0;

beforeAll(() => {
  installFeatures([diagnostics]);
  bootstrapState();
});

async function bound(html: string, state: Record<string, any>) {
  const h = document.createElement(`property-test-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  return { root, el };
}

describe("ネイティブ要素のプロパティ名の誤字", () => {
  let warn: MockInstance<typeof console.warn>;
  const said = () => warn.mock.calls.map((c) => String(c[0])).filter((w) => w.includes("[wcs/property-unknown]"));
  /** 知らせた [タグ, 名前, 候補]。 */
  const names = () => said().map((w) => /<(\S+)> has no property "([^"]+)".* Did you mean "([^"]+)"\?/.exec(w)?.slice(1));
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    document.documentElement.removeAttribute("data-wcs-server");
  });

  it("要素・書いた名前・候補を 1 回知らせる", async () => {
    const { el } = await bound(
      `<p data-wcs="textcontent: name"></p><p data-wcs="textcontent: name"></p><button data-wcs="disabeld: busy"></button><input data-wcs="vlaue: name">`,
      { name: "Alice", busy: true },
    );
    expect(said()[0]).toBe('[@wcstack/state] [wcs/property-unknown] <p> has no property "textcontent" ("textcontent: name"): the element shows nothing of it. Did you mean "textContent"? Validate statically: npx @wcstack/lint <file>.');
    expect(names()).toEqual([["p", "textcontent", "textContent"], ["button", "disabeld", "disabled"], ["input", "vlaue", "value"]]);
    await el.createStateAsync("writable", async (s: any) => { s.name = "Bob"; });
    expect(said()).toHaveLength(3);
  });

  it("行の中・入れ子の行・枝の中でも知らせる", async () => {
    await bound(
      `<ul><template data-wcs="for: rows"><li data-wcs="textcontent: .n"><b data-wcs="classname: .n"></b><template data-wcs="for: .kids"><i data-wcs="innerhtml: .k"></i></template></li></template></ul>`
      + `<template data-wcs="if: on"><em data-wcs="textcontent: name"></em></template><template data-wcs="else:"><u data-wcs="textcontent: name"></u></template>`,
      { name: "x", on: true, rows: [{ n: "1", kids: [{ k: "a" }] }, { n: "2", kids: [] }] },
    );
    expect(names().map((n) => n!.slice(0, 2)).sort()).toEqual([
      ["b", "classname"], ["em", "textcontent"], ["i", "innerhtml"], ["li", "textcontent"], ["u", "textcontent"],
    ]);
  });

  it("実在するプロパティ・近い候補の無い名前・短い名前・カスタム要素・is=・テンプレートでない if: には言わない", async () => {
    const { root } = await bound(
      `<div data-wcs="title: name; record: name; data: name; item: name; row: name"></div><x-typo data-wcs="textcontent: name"></x-typo>`
      + `<s is="x-s" data-wcs="textcontent: name"></s><q data-wcs="if: name"></q><q data-wcs="attr.titel: name"></q>`
      + `<template data-wcs="for: rows"><dd data-wcs="record: .; title: .n"></dd></template>`,
      { name: "x", rows: [{ n: "1" }] },
    );
    expect((root.querySelector("div") as any).record).toBe("x");
    expect(said()).toEqual([]);
  });

  it("サーバーの描画では言わない", async () => {
    document.documentElement.setAttribute("data-wcs-server", "");
    await bound(`<h6 data-wcs="textcontent: name"></h6>`, { name: "x" });
    expect(said()).toEqual([]);
  });
});
