/**
 * state をどう書いたかの誤りに、診断の後付けが添える案内（人が手で書いたレシピ帳アプリ、5.0.0-rc.4）:
 * JSON を JS のオブジェクトのように書いた（#1011）、`<wcs-state>` の中に JSON を直接書いた（#1005）、
 * `mount=` と同じキーをルートに置いた（#1008）。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapState, diagnostics, installFeatures, scopes } from "../src/index";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
let errors: string[];
let warns: string[];

beforeAll(() => {
  installFeatures([scopes, diagnostics]);
  bootstrapState();
});
beforeEach(() => {
  errors = [];
  warns = [];
  vi.stubGlobal("reportError", undefined);
  vi.spyOn(console, "error").mockImplementation((...a) => { errors.push(a.map(String).join(" ")); });
  vi.spyOn(console, "warn").mockImplementation((...a) => { warns.push(a.map(String).join(" ")); });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function page(html: string): Promise<any> {
  document.body.innerHTML = html;
  const el = document.querySelector("wcs-state") as any;
  el.connectedCallbackPromise.catch(() => {});
  await wait();
  return el;
}
const HINT = "not as a JavaScript object";

describe("JSON の文法の誤り（#1011）", () => {
  it.each([
    ["state=", `<script type="application/json" id="s">{ items: [] }</script><wcs-state state="s"></wcs-state>`],
    ["json=", `<wcs-state json="{ 'items': [] }"></wcs-state>`],
    ["volume の json=", `<wcs-state mount="m" json="{ a: 1 }"></wcs-state>`],
  ])("%s の誤りに、JSON として読むことと直し方を添える", async (_name, html) => {
    await page(html);
    const told = errors.filter((e) => e.includes("failed to initialize"));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(HINT);
    expect(told[0]).toContain('src="./state.js"');
  });

  it(".json の src も同じで、HTML のページが返ったときと、JSON 以外の失敗には添えない", async () => {
    const fetched = (body: string, ok = true) => vi.stubGlobal("fetch", async () => ({ ok, status: ok ? 200 : 500, json: async () => JSON.parse(body) }));
    fetched("{ a: 1 }");
    await page(`<wcs-state src="./data.json"></wcs-state>`);
    expect(errors.join()).toContain(HINT);
    errors = [];
    fetched("<!doctype html>");
    await page(`<wcs-state src="./data.json"></wcs-state>`);
    expect(errors.join()).toContain("failed to initialize");
    expect(errors.join()).not.toContain(HINT);
    errors = [];
    fetched("{}", false);
    await page(`<wcs-state src="./data.json"></wcs-state>`);
    expect(errors.join()).toContain("500");
    expect(errors.join()).not.toContain(HINT);
  });

  it("読めた JSON はそのまま束ねる", async () => {
    await page(`<wcs-state json='{ "a": 1 }'></wcs-state><p data-wcs="textContent: a"></p>`);
    expect(document.querySelector("p")!.textContent).toBe("1");
    expect(errors).toEqual([]);
  });
});

describe("<wcs-state> の中に直接書いた状態（#1005）", () => {
  const told = () => warns.filter((w) => w.includes("[wcs/state-content-ignored]"));

  it.each([
    ["JSON の script", `<wcs-state><script type="application/json">{ "a": 1 }</script></wcs-state>`, "<wcs-state>"],
    ["JSON の文字", `<wcs-state>{ "a": 1 }</wcs-state>`, "<wcs-state>"],
    ["volume", `<wcs-state mount="m">{ "a": 1 }</wcs-state>`, `<wcs-state mount="m">`],
    ["module でない export default", `<wcs-state>export default { a: 1 }</wcs-state>`, "<wcs-state>"],
  ])("%s は読まれないことを 1 回だけ警告する", async (_name, html, tag) => {
    const el = await page(html);
    expect(told()).toHaveLength(1);
    expect(told()[0]).toContain(`inside ${tag} is not read`);
    const parent = el.parentNode;
    el.remove();
    parent.append(el);
    await wait();
    expect(told()).toHaveLength(1);
  });

  it("空の要素、setInitialState() で渡した要素、見る前に外した要素には言わない", async () => {
    await page("<wcs-state></wcs-state>");
    document.body.innerHTML = `<wcs-state>{ "a": 1 }</wcs-state>`;
    (document.querySelector("wcs-state") as any).setInitialState({ a: 2 });
    await wait();
    document.body.innerHTML = `<wcs-state>{ "a": 1 }</wcs-state>`;
    document.body.replaceChildren();
    await wait();
    expect(told()).toEqual([]);
  });

  it("読み込み中のページでは load の後に見る", async () => {
    const state = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    await page(`<wcs-state>{ "a": 1 }</wcs-state>`);
    expect(told()).toEqual([]);
    state.mockReturnValue("complete");
    window.dispatchEvent(new Event("load"));
    await wait();
    expect(told()).toHaveLength(1);
  });
});

describe("mount= と同じキーを持つルート（#1008）", () => {
  it("直し方を言い、拒否されたボリュームの下のパスには binding-path-missing を重ねない", async () => {
    await page(`<wcs-state json='{ "recipes": [], "user": { "name": 1 } }'></wcs-state><wcs-state mount="recipes" json='{ "items": [] }'></wcs-state><p data-wcs="textContent: recipes.items"></p><p data-wcs="textContent: user.typo"></p>`);
    await wait(30);
    expect(errors.join()).toContain('already has "recipes". Remove it from the root state, or set it to undefined.');
    expect(warns.filter((w) => w.includes("[wcs/binding-path-missing]")).map((w) => /"([^"]+)"/.exec(w)![1])).toEqual(["user.typo"]);
  });

  it("読み込みに失敗したボリュームの下にも重ねず、接ぎ木したボリュームの下の書き間違いは言う", async () => {
    await page(`<wcs-state json='{ "a": 1 }'></wcs-state><wcs-state mount="bad" json='{ x: 1 }'></wcs-state><wcs-state mount="ok" json='{ "x": 1 }'></wcs-state><p data-wcs="textContent: bad.x"></p><p data-wcs="textContent: ok.y"></p>`);
    await wait(30);
    expect(warns.filter((w) => w.includes("[wcs/binding-path-missing]")).map((w) => /"([^"]+)"/.exec(w)![1])).toEqual(["ok.y"]);
  });
});
