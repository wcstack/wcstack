/**
 * enable-ssr="markup-1": the rows another server drew, taken over (docs/server-markup-format.md).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bootstrapState, diagnostics, getBindingsReady, installFeatures, scopes, ssr } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([ssr, scopes, diagnostics]);
  bootstrapState();
});
afterEach(() => vi.restoreAllMocks());

async function load(html: string, state: Record<string, any>, before?: (root: ShadowRoot) => void) {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const h = document.createElement(`ssr-markup-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state enable-ssr="markup-1"></wcs-state>${html}`;
  before?.(root);
  const served = Array.from(root.querySelectorAll("li, p, tr, input"));
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  return {
    root, served, warn,
    texts: (s: string) => Array.from(root.querySelectorAll(s)).map((e) => e.textContent),
    write: async (fn: (s: any) => void) => { el.createState("writable", fn); await flush(); },
  };
}

const list = `<ul><template data-wcs="for: items"><li><b data-wcs="textContent: .name"></b></li></template>
  <!--wcs-rows-->
    <!-- wcs-row -->
    <li><b data-wcs="textContent: .name">a</b></li>
    <!--wcs-row-->
    <li><b data-wcs="textContent: .name">b</b></li>
  <!--wcs-end-->
</ul>`;
const items = (...names: string[]) => names.map((name) => ({ name }));

describe("ほかのサーバーが描いた行の引き継ぎ（markup-1）", () => {
  it("行の要素をそのまま使い、以後の変更が効き、警告しない", async () => {
    vi.useFakeTimers();
    try {
      const loadP = load(list, { items: items("a", "b") });
      await vi.advanceTimersByTimeAsync(0);
      const p = await loadP;
      expect(Array.from(p.root.querySelectorAll("li"))).toEqual(p.served);
      expect(p.root.innerHTML).not.toContain("wcs-row");
      const writeP = p.write((s) => { s["items.1.name"] = "B"; s.items = s.items.concat(items("c")); });
      await vi.advanceTimersByTimeAsync(0);
      await writeP;
      expect(p.texts("li")).toEqual(["a", "B", "c"]);
      expect(p.root.querySelectorAll("li")[0]).toBe(p.served[0]);
      await vi.advanceTimersByTimeAsync(1300);
      expect(p.warn).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("$connectedCallback が動く（サーバーでは動いていない）", async () => {
    const p = await load(list, { items: items("a", "b"), ran: 0, $connectedCallback(this: any) { this.ran++; this["items.0.name"] = "x"; } });
    expect(p.texts("li")).toEqual(["x", "b"]);
    expect(p.root.querySelector("li")).toBe(p.served[0]);
  });

  it("入れ子の for と、行の中の if / else を引き継ぐ", async () => {
    const inner = `<template data-wcs="for: .tags"><li data-wcs="textContent: .t"></li></template>`;
    const chain = `<template data-wcs="if: .ok"><p class="y">yes</p></template><template data-wcs="else:"><p class="n">no</p></template>`;
    const row = (name: string, tags: string[], ok: boolean) => `<!--wcs-row-->
      <div><h2>${name}</h2><ul>${inner}
        <!--wcs-rows-->${tags.map((t) => `<!--wcs-row--><li>${t}</li>`).join("\n")}<!--wcs-end--></ul>
      ${chain}<!--wcs-branch:${ok ? 0 : 1}--><p class="${ok ? "y" : "n"}">${ok ? "yes" : "no"}</p><!--wcs-end--></div>`;
    const html = `<template data-wcs="for: groups"><div><h2 data-wcs="textContent: .name"></h2><ul>${inner}</ul>
      ${chain}</div></template><!--wcs-rows-->${row("g", ["1", "2"], true)}${row("h", [], false)}<!--wcs-end-->`;
    const p = await load(html, { groups: [{ name: "g", ok: true, tags: [{ t: "1" }, { t: "2" }] }, { name: "h", ok: false, tags: [] }] });
    expect(p.warn).not.toHaveBeenCalled();
    expect(Array.from(p.root.querySelectorAll("li, p"))).toEqual(p.served);
    await p.write((s) => { s["groups.1.tags"] = [{ t: "3" }]; s["groups.0.ok"] = false; });
    expect(p.texts("li")).toEqual(["1", "2", "3"]);
    expect(p.texts("p")).toEqual(["no", "no"]);
  });

  it("行の最上位にある if と for も引き継ぐ", async () => {
    const parts = `<template data-wcs="if: .ok"><p>ok</p></template>`;
    const p = await load(`<template data-wcs="for: items"><li data-wcs="textContent: .name"></li>${parts}</template>
      <!--wcs-rows--><!--wcs-row--> <li>a</li> ${parts} <!--wcs-branch:0--> <p>ok</p> <!--wcs-end-->
      <!--wcs-row--> <li>b</li> ${parts} <!--wcs-end-->`, { items: [{ name: "a", ok: true }, { name: "b", ok: false }] });
    expect(p.warn).not.toHaveBeenCalled();
    expect(Array.from(p.root.querySelectorAll("li, p"))).toEqual(p.served);
    await p.write((s) => { s["items.1.ok"] = true; });
    expect(p.texts("li, p")).toEqual(["a", "ok", "b", "ok"]);
  });

  it("表の行を引き継ぐ（テンプレート言語が残す空白があってもよい）", async () => {
    const p = await load(`<table><tbody>
      <!--wcs-rows-->
      <!--wcs-row--><tr>
        <td>a</td>
        <td>-</td>
      </tr>
      <!--wcs-end--></tbody></table>`, { items: items("a") }, (root) => {
      // (happy-dom moves a <template> written in a <tbody> before the table; a browser keeps it: e2e/tests/server-markup.spec.ts)
      const t = document.createElement("template");
      t.setAttribute("data-wcs", "for: items");
      const tr = document.createElement("tr");
      tr.innerHTML = `<td data-wcs="textContent: .name"></td><td>-</td>`;
      t.content.append(tr);
      root.querySelector("tbody")!.prepend(t);
    });
    expect(p.warn).not.toHaveBeenCalled();
    expect(p.root.querySelector("tr")).toBe(p.served[0]);
    await p.write((s) => { s["items.0.name"] = "z"; });
    expect(p.texts("td")).toEqual(["z", "-"]);
  });

  it("空の一覧は行の印を持たない。あとから行を足せる", async () => {
    const p = await load(`<ul><template data-wcs="for: items"><li data-wcs="textContent: .name"></li></template><!--wcs-rows--><!--wcs-end--></ul>`, { items: [] });
    await p.write((s) => { s.items = items("n"); });
    expect(p.texts("li")).toEqual(["n"]);
    expect(p.warn).not.toHaveBeenCalled();
  });

  it("利用者がスクリプトの前に入力した値を残し、状態にも入れる", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = document.createElement(`ssr-markup-${seq++}`);
    const root = h.attachShadow({ mode: "open" });
    root.innerHTML = `<wcs-state enable-ssr="markup-1"></wcs-state><template data-wcs="for: items"><input data-wcs="value: .name"></template><!--wcs-rows--><!--wcs-row--><input value="a"><!--wcs-end--><i data-wcs="textContent: items.0.name"></i>`;
    root.querySelector("input")!.value = "typed";
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState({ items: items("a") });
    document.body.appendChild(h);
    await getBindingsReady(root);
    await flush();
    expect(root.querySelector("input")!.value).toBe("typed");
    expect(root.querySelector("i")!.textContent).toBe("typed");
    expect(warn).not.toHaveBeenCalled();
  });

  const drifted = (p: { warn: any }) => p.warn.mock.calls.map((c: any[]) => c[0]).filter((m: string) => m.includes("[wcs/server-markup]"));

  it.each([
    ["行の数が多い", list, { items: items("a") }, ["a"]],
    ["行の数が少ない", list, { items: items("a", "b", "c") }, ["a", "b", "c"]],
    ["行の形が違う", list.replace(/<li><b data-wcs="textContent: .name">b<\/b>/, "<li><i>b</i>"), { items: items("a", "b") }, ["a", "b"]],
    ["空のはず", list.replace(/<!--wcs-rows-->[^]*(?=<!--wcs-end)/, "<!--wcs-rows-->"), { items: items("a") }, ["a"]],
  ])("データやテンプレートと合わない行は描き直し、1 度だけ警告する: %s", async (_n, html, state, texts) => {
    const p = await load(html, state);
    expect(p.texts("li")).toEqual(texts);
    expect(drifted(p).length).toBe(1);
    expect(drifted(p)[0]).toContain(`"for: items"`);
  });

  it("違う枝が描かれていれば描き直して警告する", async () => {
    const p = await load(`<template data-wcs="if: ok"><p>y</p></template><template data-wcs="else:"><p>n</p></template><!--wcs-branch:0--><p>y</p><!--wcs-end-->`, { ok: false });
    expect(p.texts("p")).toEqual(["n"]);
    expect(drifted(p).length).toBe(1);
  });

  it("値だけが違うときは状態の値に直し、警告しない", async () => {
    const p = await load(list, { items: items("a", "other") });
    expect(p.texts("li")).toEqual(["a", "other"]);
    expect(p.root.querySelectorAll("li")[1]).toBe(p.served[1]);
    expect(p.warn).not.toHaveBeenCalled();
  });

  it("data-wcs-ignore の中の印は読まない", async () => {
    const p = await load(`${list}<div data-wcs-ignore><!--wcs-row--></div>`, { items: items("a", "b") });
    expect(p.root.querySelector("div")!.innerHTML).toBe("<!--wcs-row-->");
  });

  it("印が無ければ、いつものように描く", async () => {
    const p = await load(`<template data-wcs="for: items"><li data-wcs="textContent: .name"></li></template>`, { items: items("a") });
    expect(p.texts("li")).toEqual(["a"]);
  });

  it.each([
    ["markup-2", list, "a format this version does not read"],
    ["markup-1", "<!--wcs-row-->", "is not in a list's region"],
    ["markup-1", "<!--wcs-end-->", "ends nothing"],
    ["markup-1", "<p></p><!--wcs-rows--><!--wcs-end-->", "has no for: <template>"],
    ["markup-1", `<template data-wcs="for: items"></template><!--wcs-branch:0--><!--wcs-end-->`, "has no if: / elseif: / else: <template>"],
    ["markup-1", `<template data-wcs="for: items"></template><!--wcs-rows-->`, "has no <!--wcs-end-->"],
  ])("読めない書き方は初期化を止め、サーバーの HTML に触らない: %s %s", async (format, html, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const h = document.createElement(`ssr-markup-${seq++}`);
    const root = h.attachShadow({ mode: "open" });
    root.innerHTML = `<wcs-state enable-ssr="${format}"></wcs-state>${html}`;
    const before = root.innerHTML;
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState({ items: [] });
    document.body.appendChild(h);
    await expect(el.connectedCallbackPromise).rejects.toThrow(message);
    expect(root.innerHTML).toBe(before);
  });
});
