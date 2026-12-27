import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { bootstrapState, getBindingsReady } from "@wcstack/state";
import * as api from "../src/exports";
import { setConfig } from "../src/config";
import { registerComponents } from "../src/registerComponents";

/**
 * `<wcs-fetch-defaults>`（issue #832）: 子の `<wcs-fetch-header>` を、文書のすべての `<wcs-fetch>` の要求に足す。
 * 足すのは同じオリジンへの要求だけ。要素自身のヘッダーと、コマンドの `init.headers` が勝つ。
 */
let fetchSpy: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
const win = window as any;

beforeAll(() => { bootstrapState(); registerComponents(); });
beforeEach(() => {
  win.happyDOM.setURL("https://app.example/base/page");
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { headers: { "Content-Type": "application/json" } }));
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  setConfig({ tagNames: { fetchHeader: "wcs-fetch-header", fetchDefaults: "wcs-fetch-defaults" } });
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const header = (name: string, value: string): string => `<wcs-fetch-header name="${name}" value="${value}"></wcs-fetch-header>`;
/** `el` の要求が送ったヘッダー。 */
async function sent(el: any, ...args: unknown[]): Promise<Record<string, string>> {
  fetchSpy.mockClear();
  await el.fetch(...args);
  return (fetchSpy.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
}
function page(html: string): any {
  document.body.innerHTML = html;
  return document.querySelector("wcs-fetch");
}

describe("<wcs-fetch-defaults>", () => {
  it("同じオリジンへの要求に足す: 相対の url でも、絶対の url でも。shadow root の中の要素の要求にも", async () => {
    const el = page(`<wcs-fetch-defaults>${header("Accept", "application/json")}</wcs-fetch-defaults><wcs-fetch manual url="/api"></wcs-fetch>`);
    expect(await sent(el)).toEqual({ Accept: "application/json" });
    expect(await sent(el, "items")).toEqual({ Accept: "application/json" });
    expect(await sent(el, "https://app.example/x")).toEqual({ Accept: "application/json" });
    const host = document.createElement("div");
    host.attachShadow({ mode: "open" }).innerHTML = `<wcs-fetch manual url="/api"></wcs-fetch>`;
    document.body.appendChild(host);
    expect(await sent(host.shadowRoot!.querySelector("wcs-fetch"))).toEqual({ Accept: "application/json" });
  });

  it("ヘッダーの要素でない子は飛ばす", async () => {
    const el = page(`<wcs-fetch-defaults><p>note</p>${header("Accept", "application/json")}</wcs-fetch-defaults><wcs-fetch manual url="/api"></wcs-fetch>`);
    expect(await sent(el)).toEqual({ Accept: "application/json" });
    expect(warn).not.toHaveBeenCalled();
  });

  it("別のオリジンへの要求には足さない: ホスト・ポート・スキームのどれかが違うもの、// で始まるもの", async () => {
    const el = page(`<wcs-fetch-defaults>${header("X-CSRF-Token", "t")}</wcs-fetch-defaults><wcs-fetch manual>${header("X-Own", "1")}</wcs-fetch>`);
    for (const url of ["https://api.example/x", "https://app.example:8443/x", "http://app.example/x", "//api.example/x", "https://app.example@evil.example/", "https://[bad"]) {
      expect(await sent(el, url), url).toEqual({ "X-Own": "1" });
    }
  });

  it("<base href> が別のオリジンを指すページでは、相対の url も別のオリジン", async () => {
    const base = document.createElement("base");
    base.href = "https://api.example/";
    document.head.appendChild(base);
    try {
      const el = page(`<wcs-fetch-defaults>${header("X-CSRF-Token", "t")}</wcs-fetch-defaults><wcs-fetch manual url="items"></wcs-fetch>`);
      expect(await sent(el)).toEqual({});
    } finally {
      base.remove();
    }
  });

  it("オリジンの無いページ（\"null\"）では足さない", async () => {
    const el = page(`<wcs-fetch-defaults>${header("X-CSRF-Token", "t")}</wcs-fetch-defaults><wcs-fetch manual url="data:application/json,{}"></wcs-fetch>`);
    vi.spyOn(window.location, "origin", "get").mockReturnValue("null");
    expect(await sent(el)).toEqual({});
  });

  it("要素自身のヘッダーが勝ち、init.headers がさらに勝つ。名前の大文字・小文字は問わない", async () => {
    const el = page(`<wcs-fetch-defaults>${header("Accept", "application/json")}${header("X-A", "default")}${header("X-B", "default")}</wcs-fetch-defaults>
      <wcs-fetch manual url="/api">${header("accept", "text/csv")}${header("X-B", "own")}</wcs-fetch>`);
    expect(await sent(el, "/api", { headers: { "x-b": "init" } })).toEqual({ "X-A": "default", accept: "text/csv", "x-b": "init" });
  });

  it("要求のたびに読む: 値の無いヘッダーは送らず、外した要素の分は送らない。複数あれば後のものが勝つ", async () => {
    const el = page(`<wcs-fetch-defaults><wcs-fetch-header name="X-CSRF-Token"></wcs-fetch-header></wcs-fetch-defaults><wcs-fetch manual url="/api"></wcs-fetch>`);
    expect(await sent(el)).toEqual({});
    const token = document.querySelector("wcs-fetch-header") as any;
    token.value = "t1";
    expect(await sent(el)).toEqual({ "X-CSRF-Token": "t1" });
    const second = document.createElement("wcs-fetch-defaults");
    second.innerHTML = header("x-csrf-token", "t2");
    document.body.appendChild(second);
    expect(await sent(el)).toEqual({ "x-csrf-token": "t2" });
    second.remove();
    expect(await sent(el)).toEqual({ "X-CSRF-Token": "t1" });
    document.querySelector("wcs-fetch-defaults")!.remove();
    expect(await sent(el)).toEqual({});
  });

  it("直下のヘッダーだけ: 中に置いた <wcs-fetch> のヘッダーは、その要素のもの", async () => {
    page(`<wcs-fetch-defaults><wcs-fetch manual id="in">${header("Authorization", "secret")}</wcs-fetch>${header("X-A", "1")}</wcs-fetch-defaults><wcs-fetch manual id="out" url="/api"></wcs-fetch>`);
    expect(await sent(document.querySelector("#out"))).toEqual({ "X-A": "1" });
  });

  it("別の文書の要素の分は足さない", async () => {
    const el = page(`<wcs-fetch manual url="/api"></wcs-fetch>`);
    page(`<wcs-fetch-defaults>${header("X-A", "1")}</wcs-fetch-defaults><wcs-fetch manual url="/api"></wcs-fetch>`);
    const other = document.implementation.createHTMLDocument("");
    vi.spyOn(el, "ownerDocument", "get").mockReturnValue(other);
    expect(await sent(el)).toEqual({});
  });

  it("state に束ねた値が、自動の要求にも入る。見た目は無い", async () => {
    page(`<wcs-fetch-defaults><wcs-fetch-header name="X-CSRF-Token" data-wcs="value: csrf"></wcs-fetch-header></wcs-fetch-defaults>
      <wcs-fetch data-wcs="url: url"></wcs-fetch><wcs-state></wcs-state>`);
    const stateEl = document.querySelector("wcs-state") as any;
    stateEl.setInitialState({ csrf: "t", url: "/api/me" });
    await stateEl.connectedCallbackPromise;
    await getBindingsReady(document);
    await new Promise((r) => setTimeout(r));
    expect((fetchSpy.mock.calls[0]![1] as RequestInit).headers).toEqual({ "X-CSRF-Token": "t" });
    const defaults = document.querySelector("wcs-fetch-defaults") as any;
    expect(defaults.style.display).toBe("none");
    expect(() => defaults.connectedMoveCallback()).not.toThrow();
  });

  it("定義の無いタグは [wcs/fetch-helper-undefined] で言う: 中のヘッダーのタグも、<wcs-fetch-defaults> 自身も", async () => {
    const said = (): string => warn.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    setConfig({ tagNames: { fetchHeader: "x-undefined-header" } });
    const el = page(`<wcs-fetch-defaults><x-undefined-header name="X-A" value="1"></x-undefined-header></wcs-fetch-defaults><wcs-fetch manual url="/api"></wcs-fetch>`);
    expect(await sent(el)).toEqual({});
    expect(said()).toContain("<x-undefined-header> ");
    warn.mockClear();
    setConfig({ tagNames: { fetchHeader: "wcs-fetch-header", fetchDefaults: "x-undefined-defaults" } });
    expect(await sent(page(`<x-undefined-defaults>${header("X-A", "1")}</x-undefined-defaults><wcs-fetch manual url="/api"></wcs-fetch>`))).toEqual({});
    expect(said()).toContain("<x-undefined-defaults> in this page is not defined, so its headers are not sent");
  });

  it("クラスを出し、タグの名前は設定で変えられる", () => {
    expect(new api.WcsFetchDefaults()).toBeInstanceOf(HTMLElement);
    expect(api.getConfig().tagNames.fetchDefaults).toBe("wcs-fetch-defaults");
  });
});
