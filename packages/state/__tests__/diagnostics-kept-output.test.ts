import { describe, it, expect, beforeAll, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, diagnostics, scopes, ssr } from "../src/index";

// 出力にしか束ねられていないパスへの true（wcs/output-path-written、#834）と、前のページから残った要素の束縛
// （wcs/kept-binding、#894）。どちらも、画面には何も出ない。

let seq = 0;
let warn: MockInstance<typeof console.warn>;
const said = (code: string): string[] => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(code));

const define = (properties: string[], inputs: string[] | null): string => {
  const tag = `ko-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: properties.map((name) => ({ name, event: `${tag}:${name}` })),
      ...(inputs && { inputs: inputs.map((name) => ({ name })) }),
    };
  });
  return tag;
};

async function start(root: ShadowRoot, state: Record<string, any>): Promise<any> {
  const el = document.createElement("wcs-state") as any;
  el.setInitialState(state);
  root.prepend(el);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  return el;
}
async function page(html: string, state: Record<string, any>): Promise<{ root: ShadowRoot; el: any }> {
  const root = document.body.appendChild(document.createElement(`ko-page-${seq++}`)).attachShadow({ mode: "open" });
  root.innerHTML = html;
  return { root, el: await start(root, state) };
}
const write = (el: any, path: string, value: unknown): void => el.createState("writable", (s: any) => { s[path] = value; });

beforeAll(() => {
  installFeatures([scopes, diagnostics, ssr]);
  bootstrapState();
});
beforeEach(() => { warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => {
  warn.mockRestore();
  document.body.innerHTML = "";
});

describe("出力にしか束ねられていないパスへ true を書く（wcs/output-path-written）", () => {
  it("要素には届かないことを、パスごとに 1 回言う。表示にも使っていても言う", async () => {
    const tag = define(["trigger"], ["prompt"]);
    const { el } = await page(`<${tag} data-wcs="trigger: send; prompt: text"></${tag}><p data-wcs="class.on: send; textContent: send"></p>`, { send: false, text: "" });
    expect(said("output-path")).toEqual([]);
    write(el, "send", true);
    write(el, "send", false);
    write(el, "send", true);
    expect(said("output-path")).toEqual([
      `[@wcstack/state] [wcs/output-path-written] "send" was set to true, but it is bound to <${tag}>'s output "trigger": the element is not told. Use its command, or have its author declare an input.`,
    ]);
  });

  it("スプレッドで束ねた出力も見る。inputs の宣言が無くてもよい", async () => {
    const tag = define(["loading"], null);
    const { el } = await page(`<${tag} data-wcs="...: box"></${tag}>`, { box: { loading: false } });
    write(el, "box.loading", true);
    expect(said("output-path")).toEqual([expect.stringContaining(`"box.loading" was set to true, but it is bound to <${tag}>'s output "loading"`)]);
  });

  it("true でない値、要素が書いた true、束ねられていないパス、data-wcs-ignore の中では言わない", async () => {
    const tag = define(["on"], []);
    const { root, el } = await page(`<${tag} data-wcs="on: a"></${tag}><div data-wcs-ignore><${tag} data-wcs="on: c"></${tag}></div>`, { a: false, b: false, c: false });
    root.querySelector(tag)!.dispatchEvent(new CustomEvent(`${tag}:on`, { detail: true }));
    write(el, "a", null);
    write(el, "a", "x");
    write(el, "b", true);
    write(el, "c", true);
    expect(said("output-path")).toEqual([]);
  });

  it.each([
    ["入力にも束ねている", (t: string, i: string) => `<${t} data-wcs="on: a"></${t}><${i} data-wcs="on: a"></${i}>`],
    ["ネイティブの入力欄にも束ねている", (t: string) => `<${t} data-wcs="on: a"></${t}><input type="checkbox" data-wcs="checked: a">`],
    ["宣言の分からない要素にも束ねている", (t: string) => `<${t} data-wcs="on: a"></${t}><ko-unknown data-wcs="on: a"></ko-unknown>`],
  ])("%s パスは、そちらへの書き込みかもしれないので言わない", async (_, html) => {
    const { el } = await page(html(define(["on"], []), define(["on"], ["on"])), { a: false });
    write(el, "a", true);
    expect(said("output-path")).toEqual([]);
  });

  it("宣言に無いメンバーの束縛（#38）だけのパスでは言わない", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const tag = define(["on"], []);
    const { el } = await page(`<${tag} data-wcs="off: a"></${tag}>`, { a: false });
    write(el, "a", true);
    expect(said("output-path")).toEqual([]);
    error.mockRestore();
  });
});

describe("前のページから残った要素（wcs/kept-binding）", () => {
  /** ページを移る: `keep` は同じ要素のまま、ほかは新しくなる（Turbo の data-turbo-permanent の形）。 */
  async function visit(root: ShadowRoot, html: string, state: Record<string, any>): Promise<any> {
    const keep = root.querySelector("#keep")!;
    root.replaceChildren();
    root.innerHTML = html;
    root.append(keep);
    return start(root, state);
  }

  it("残った要素のいちばん外側を名指して、ルートごとに 1 回言う。束縛は前の state のまま", async () => {
    const html = `<p data-wcs="textContent: title"></p>`;
    const { root } = await page(`${html}<div id="keep"><section><b data-wcs="textContent: title"></b></section></div>`, { title: "one" });
    expect(said("kept-binding")).toEqual([]);
    await visit(root, html, { title: "two" });
    expect([root.querySelector("p")!.textContent, root.querySelector("b")!.textContent]).toEqual(["two", "one"]);
    expect(said("kept-binding")).toEqual([
      `[@wcstack/state] [wcs/kept-binding] <div id="keep"> was kept as the page changed (data-turbo-permanent, hx-preserve): its bindings stay with the earlier <wcs-state>, not this one. See https://github.com/wcstack/wcstack/blob/main/docs/islands.md`,
    ]);
    await visit(root, html, { title: "three" });
    expect(said("kept-binding")).toHaveLength(1);
  });

  it("残った一覧を、キャッシュの写しとは言わない（wcs/rendered-copy）", async () => {
    const { root } = await page(`<ul id="keep"><template data-wcs="for: items"><li data-wcs="textContent: .v"></li></template></ul>`, { items: [{ v: 1 }] });
    await visit(root, "", { items: [] });
    expect(said("rendered-copy")).toEqual([]);
    expect(said("kept-binding")).toEqual([expect.stringContaining(`<ul id="keep"> was kept`)]);
  });

  it("サーバーが描いた行に data-wcs が残っていても、残った要素とは言わない。次のページに残れば言う", async () => {
    const root = document.body.appendChild(document.createElement(`ko-page-${seq++}`)).attachShadow({ mode: "open" });
    const row = (v: string) => `<li data-wcs="textContent: .v">${v}</li>`;
    root.innerHTML = `<wcs-ssr><script type="application/json">{"items":[{"v":"a"},{"v":"b"}]}</script><template id="wcs-t0" data-wcs="for: items">${row("")}</template></wcs-ssr>`
      + `<wcs-state enable-ssr></wcs-state><ul id="keep"><!--wcs-p:wcs-t0--><!--wcs-[--><!--wcs-|-->${row("a")}<!--wcs-|-->${row("b")}<!--wcs-]--></ul>`;
    const first = root.querySelector("li");
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState({ items: [] });
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    expect(root.querySelector("li")).toBe(first);
    write(el, "items.0.v", "c");
    await vi.waitFor(() => expect(first!.textContent).toBe("c"));
    expect(said("kept-binding")).toEqual([]);
    await visit(root, "", { items: [] });
    expect(said("kept-binding")).toEqual([expect.stringContaining(`<ul id="keep"> was kept`)]);
  });

  it("束縛の無い要素が残っても言わない", async () => {
    const { root } = await page(`<div id="keep"><i>plain</i></div>`, {});
    await visit(root, "", {});
    expect(said("kept-binding")).toEqual([]);
  });

  it("Light DOM の部品の中身では言わない。部品が残れば、部品を名指す", async () => {
    const tag = `ko-part-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      state = {};
    });
    const part = (id: string) => `<${tag} id="${id}" data-wcs="state: part"><wcs-state bind-component="state"></wcs-state><b data-wcs="textContent: v"></b><template data-wcs="for: items"><i></i></template></${tag}>`;
    const { root } = await page(part("keep"), { part: { v: 2, items: [1, 2] } });
    await vi.waitFor(() => expect(root.querySelectorAll("i")).toHaveLength(2));
    expect(said("[wcs/")).toEqual([]);
    await visit(root, part("new"), { part: { v: 3, items: [1] } });
    await vi.waitFor(() => expect(root.querySelector("#new b")!.textContent).toBe("3"));
    expect(said("rendered-copy")).toEqual([]);
    expect(said("kept-binding")).toEqual([expect.stringContaining(`<${tag} id="keep"> was kept`)]);
  });
});

describe("サーバーの出力を引き取るページ（wcs/rendered-copy）", () => {
  /** サーバーとして描いた HTML */
  async function serverRender(html: string, state: Record<string, any>): Promise<string> {
    document.documentElement.setAttribute("data-wcs-server", "orchestrated");
    try {
      const host = document.createElement(`ko-server-${seq++}`);
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = html;
      const el = root.querySelector("wcs-state") as any;
      el.setInitialState(state);
      document.body.append(host);
      await el.connectedCallbackPromise;
      await getBindingsReady(root);
      (globalThis as any)[Symbol.for("wcstack.ssr.snapshotBuilder")].build(root);
      host.remove();
      return root.innerHTML;
    } finally {
      document.documentElement.removeAttribute("data-wcs-server");
    }
  }

  it.each([
    ["条件の中の要素にある一覧と、描かれていない条件", `<template data-wcs="if: shown"><ul><template data-wcs="for: items"><li><i data-wcs="textContent: .v"></i></li></template></ul><div><template data-wcs="if: error"><p>e</p></template></div></template>`],
    ["行の中の要素にある条件と一覧", `<ul><template data-wcs="for: items"><li><b><template data-wcs="if: .v"><i data-wcs="textContent: .v"></i></template></b><div><template data-wcs="for: .none"><u></u></template></div></li></template></ul>`],
  ])("%s を、キャッシュの写しとは言わず、ノードも引き取る", async (_, body) => {
    const state = () => ({ shown: true, error: null, items: [{ v: 1, none: [] }, { v: 2, none: [] }] });
    const html = await serverRender(`<wcs-state enable-ssr></wcs-state>${body}`, state());
    const root = document.body.appendChild(document.createElement(`ko-client-${seq++}`)).attachShadow({ mode: "open" });
    root.innerHTML = html;
    const cells = [...root.querySelectorAll("i")];
    expect(cells.map((x) => x.textContent)).toEqual(["1", "2"]);
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState(state());
    root.host.remove();
    document.body.append(root.host);
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    write(el, "items.0.v", 5);
    await vi.waitFor(() => expect(cells.map((x) => x.isConnected && x.textContent)).toEqual(["5", "2"]));
    expect(said("[wcs/")).toEqual([]);
  });
});
