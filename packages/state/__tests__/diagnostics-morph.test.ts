import { describe, it, expect, beforeAll, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, diagnostics, scopes } from "../src/index";

// Turbo の morph が束縛の書いた値を上書きし、画面と state が食い違ったときの警告（wcs/morphed-binding、#1039）。
// Turbo のイベントは自分で起こす。本物の Turbo は e2e/tests/turbo.spec.ts。

let warn: MockInstance<typeof console.warn>;
const said = (): string[] => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("morphed-binding"));
const later = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

async function page(html: string, state: Record<string, any>): Promise<any> {
  document.body.innerHTML = html;
  const el = document.createElement("wcs-state") as any;
  el.setInitialState(state);
  document.body.prepend(el);
  await el.connectedCallbackPromise;
  await getBindingsReady(document);
  return el;
}
const $ = (selector: string): any => document.querySelector(selector);
const before = (el: Element, detail: object | null = { newElement: el.cloneNode() }): boolean =>
  el.dispatchEvent(new CustomEvent("turbo:before-morph-element", { bubbles: true, cancelable: true, detail }));
/** 要素を 1 つ morph する。 */
async function morph(el: Element, change: () => void): Promise<void> {
  before(el);
  change();
  await later();
}

beforeAll(() => {
  installFeatures([scopes, diagnostics]);
  bootstrapState();
});
beforeEach(() => { warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => {
  warn.mockRestore();
  document.body.innerHTML = "";
});

describe("morph が束縛の値を上書きした（wcs/morphed-binding）", () => {
  it("パスと要素を、ルートごとに 1 回言う", async () => {
    await page(`<output data-wcs="textContent: total"></output>`, { total: 3 });
    await morph($("output"), () => { $("output").textContent = "2"; });
    expect(said()).toEqual([
      `[@wcstack/state] [wcs/morphed-binding] A Turbo morph overwrote what "total" shows on <output data-wcs="textContent: total">: the page has the server's value, the state its own. Load @wcstack/turbo, which hands the server's data to the state, or keep the element (data-turbo-permanent). See https://github.com/wcstack/wcstack/blob/main/docs/islands.md`,
    ]);
    await morph($("output"), () => { $("output").textContent = "1"; });
    expect(said()).toHaveLength(1);
  });

  it.each<[string, string, (el: any) => void]>([
    ["class", `<p data-wcs="class.on: yes"></p>`, (el) => { el.className = ""; }],
    ["attr", `<p data-wcs="attr.title: text"></p>`, (el) => { el.removeAttribute("title"); }],
    ["style", `<p data-wcs="style.color: color"></p>`, (el) => { el.removeAttribute("style"); }],
    ["style（DOM の書き方）", `<p data-wcs="style.backgroundColor: color"></p>`, (el) => { el.removeAttribute("style"); }],
    ["html", `<p data-wcs="html: text"></p>`, (el) => { el.textContent = "b"; }],
    ["欄の値", `<input data-wcs="value: text">`, (el) => { el.value = "b"; }],
    ["radio", `<input type="radio" value="a" data-wcs="radio: text">`, (el) => { el.checked = false; }],
    ["checkbox", `<input type="checkbox" value="a" data-wcs="checkbox: list">`, (el) => { el.checked = false; }],
    ["{{ }} の文字を書き換えた", `<p>{{ text }}</p>`, (el) => { el.firstChild.data = "b"; }],
    ["{{ }} の文字を取り除いた", `<p>{{ text }}</p>`, (el) => { el.replaceChildren("b"); }],
  ])("%s", async (_name, html, change) => {
    await page(html, { yes: true, text: "a", color: "red", list: ["a"] });
    const el = document.body.lastElementChild!;
    await morph(el, () => change(el));
    expect(said()).toHaveLength(1);
  });

  it("次のページの state にも、また 1 回言う", async () => {
    for (const n of [1, 2]) {
      await page(`<output data-wcs="textContent: total"></output>`, { total: 3 });
      await morph($("output"), () => { $("output").textContent = "2"; });
      expect(said()).toHaveLength(n);
    }
  });
});

describe("言わない", () => {
  it("サーバーの値が画面と同じ・束縛の無い所だけ変わった", async () => {
    await page(`<p data-wcs="class.on: yes; onclick: go; record: data" title="a"><b>x</b></p>`, { yes: true, go() {}, data: {} });
    await morph($("p"), () => { $("p").title = "b"; $("p").record = {}; $("b").textContent = "y"; });
    expect(said()).toEqual([]);
  });

  it("ページが state をサーバーの値にした", async () => {
    const el = await page(`<output data-wcs="textContent: total"></output>`, { total: 3 });
    await morph($("output"), () => {
      $("output").textContent = "2";
      el.createState("writable", (s: any) => { s.total = 2; });
    });
    expect($("output").textContent).toBe("2");
    expect(said()).toEqual([]);
  });

  it("要素が取り除かれた・後から取り除かれた", async () => {
    await page(`<output data-wcs="textContent: total"></output><p data-wcs="textContent: total"></p>`, { total: 3 });
    before($("output"), {});
    before($("output"), null);
    $("output").remove();
    await morph($("p"), () => { const p = $("p"); p.textContent = "2"; p.remove(); });
    expect(said()).toEqual([]);
  });

  it("morph の外で変わった", async () => {
    await page(`<output data-wcs="textContent: total"></output>`, { total: 3 });
    $("output").textContent = "2";
    await later();
    expect(said()).toEqual([]);
  });
});
