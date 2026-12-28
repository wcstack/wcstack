import { describe, expect, it, vi } from "vitest";

// @wcstack/server-lite が描く <wcs-fetch>。DOM の描画との比べは packages/server/__tests__/string.elements.*
const page = HTMLElement;
const { fetchElements } = await import("../src/server-lite");
const { StringElement } = await import("../src/protocol/stringElements");

type Any = any;
const node = (tagName: string, attrs: Record<string, string> = {}, childNodes: Any[] = []): Any =>
  ({ nodeName: tagName, tagName, attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })), childNodes });
const document: Any = { baseURI: "http://h/", defaultView: { location: new URL("http://h/") }, querySelector: () => null };

/** 描き方の呼び出しを受け取る */
function draw(n: Any): Any {
  const got: Any = { contents: [] };
  fetchElements.draw(n, {
    refuse: (what: string) => { throw new Error(what); },
    contents: (x: Any) => got.contents.push(x),
    live: (_n: Any, make: Any, options: Any) => Object.assign(got, { make, options }),
  } as Any, undefined);
  return got;
}

describe("@wcstack/fetch/server-lite", () => {
  it("読み込んだ後、グローバルの HTMLElement は元のもの", () => {
    expect(HTMLElement).toBe(page);
  });

  it("HTMLElement の無い所で読み込めば、無いままにする", async () => {
    vi.resetModules();
    vi.stubGlobal("HTMLElement", undefined);
    delete (globalThis as Any).HTMLElement;
    const again = await import("../src/server-lite");
    expect("HTMLElement" in globalThis).toBe(false);
    expect(again.fetchElements.tagNames).toContain("wcs-fetch");
    vi.unstubAllGlobals();
  });

  it("要素の class を StringElement の上で動かし、要求を出す", async () => {
    const { make, options } = draw(node("wcs-fetch"));
    const el = make({ refuse: vi.fn() });
    expect(el).toBeInstanceOf(StringElement);
    const header = options.parts["wcs-fetch-header"]({});
    const body = options.parts["wcs-fetch-body"]({});
    el.$place("wcs-fetch", [["url", "/a"], ["method", "post"]], null, document);
    header.$place("wcs-fetch-header", [["name", "x-a"], ["value", "1"]], el, document);
    body.$place("wcs-fetch-body", [["type", "text/plain"]], el, document);
    body.childNodes = ["hi"];
    el.childNodes = [header, body];
    const fetch = vi.fn(async (_url: string, _init: Any) => new Response("{\"n\":1}", { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    for (const x of [el, header, body]) x.$connect();
    await el.pendingPromise;
    expect(el.value).toEqual({ n: 1 });
    expect(fetch.mock.calls[0][0]).toBe("/a");
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: "POST", body: "hi" });
    el.$disconnect();
    vi.unstubAllGlobals();
  });

  it("target: 書いてあれば描く前に断り、値が来たら描画を失敗させる", () => {
    expect(() => draw(node("wcs-fetch", { target: "main" }))).toThrow("<wcs-fetch target> writes into an element of the page");
    const refuse = vi.fn();
    const el = draw(node("wcs-fetch")).make({ refuse });
    el.target = null;
    el.target = undefined;
    expect([el.target, refuse.mock.calls.length]).toEqual([null, 0]);
    el.target = "main";
    expect(refuse.mock.calls[0][0].message).toContain("@wcstack/server");
  });

  it("本文のタグの束縛は断る", () => {
    const body = (child: Any): Any => node("wcs-fetch", {}, [node("wcs-fetch-body", {}, [child])]);
    expect(() => draw(body({ nodeName: "#text", value: "{{ a }}" }))).toThrow("a binding in a <wcs-fetch-body>");
    expect(() => draw(body({ nodeName: "#comment", data: "@@: a" }))).toThrow("a binding in a <wcs-fetch-body>");
    expect(() => draw(body({ nodeName: "#comment", data: "c" }))).not.toThrow();
    expect(() => draw(body(node("p")))).not.toThrow();
  });

  it("無限スクロールは、中身をページとして書く。ほかの要素も動く", () => {
    const n = node("wcs-infinite-scroll");
    const got = draw(n);
    got.options.content();
    expect(got.contents).toEqual([n]);
    for (const tag of fetchElements.tagNames) expect(draw(node(tag)).make({})).toBeInstanceOf(StringElement);
  });

  it("bootstrap() は、パッケージ本体の bootstrap を呼ぶ（DOM で描くとき）", async () => {
    vi.resetModules();
    const bootstrapFetch = vi.fn();
    vi.doMock("../src/exports", () => ({ bootstrapFetch }));
    await fetchElements.bootstrap();
    expect(bootstrapFetch).toHaveBeenCalledExactlyOnceWith();
    vi.doUnmock("../src/exports");
  });
});
