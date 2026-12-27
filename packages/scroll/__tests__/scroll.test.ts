import { afterEach, describe, expect, it, vi } from "vitest";
import { bootstrapScroll } from "../src/bootstrapScroll";
import { WcsScroll } from "../src/components/Scroll";
import { scroller } from "./scroller";

bootstrapScroll();
const tick = (): Promise<void> => Promise.resolve();
const $ = (selector: string): any => document.querySelector(selector);
async function page(html: string): Promise<WcsScroll> {
  document.body.innerHTML = html;
  await tick();
  return $("wcs-scroll");
}
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("<wcs-scroll>", () => {
  it("wcBindable: Core の出力とコマンドに、target と observe を足す", () => {
    expect(WcsScroll.wcBindable.properties.map(({ name }) => name)).toEqual(["left", "top"]);
    expect(WcsScroll.wcBindable.inputs).toEqual([{ name: "target", attribute: "target" }]);
    expect(WcsScroll.wcBindable.commands).toEqual([{ name: "moveTo" }, { name: "moveBy" }, { name: "observe" }]);
    expect(WcsScroll.hasConnectedCallbackPromise).toBe(true);
  });

  it("target のセレクタの要素を追い、自分は表示されない", async () => {
    const el = await page(`<div id="a"></div><wcs-scroll target="#a"></wcs-scroll>`);
    const a = scroller($("#a"));
    expect(el.style.display).toBe("none");
    a.user(3, 4);
    a.frame();
    expect([el.left, el.top]).toEqual([3, 4]);
    el.moveTo(10, null);
    el.moveBy(0, 1);
    expect([el.left, el.top]).toEqual([10, 5]);
    await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
  });

  it("省けば最初の子で、自分の箱は作らない。self は自分", async () => {
    const el = await page(`<wcs-scroll><div id="a"></div></wcs-scroll>`);
    const a = scroller($("#a"));
    el.moveTo(1, 2);
    expect([el.style.display, a.scrollLeft, a.scrollTop]).toEqual(["contents", 1, 2]);
    scroller(el);
    el.target = "self";
    el.moveTo(3, 4);
    expect([el.style.display, el.scrollLeft, el.scrollTop]).toEqual(["block", 3, 4]);
  });

  describe("ページのスクロール", () => {
    const root = document.documentElement;
    const clean = (): void => { for (const key of ["scrollLeft", "scrollTop", "scrollTo", "scrollBy", "calls", "user", "frame"]) delete (root as any)[key]; };
    afterEach(clean);

    it.each(["page", "html"])("target=\"%s\" は、document の scroll を聞く", async (target) => {
      vi.spyOn(document, "scrollingElement", "get").mockReturnValue(root);
      const html = scroller(root);
      const el = await page(`<wcs-scroll target="${target}"></wcs-scroll>`);
      html.user(0, 9);
      html.frame(document);
      expect([el.top, el.style.display]).toEqual([9, "none"]);
    });

    it("scrollingElement の無い文書では documentElement", async () => {
      vi.spyOn(document, "scrollingElement", "get").mockReturnValue(null);
      const html = scroller(root);
      const el = await page(`<wcs-scroll target="page"></wcs-scroll>`);
      el.moveTo(0, 7);
      expect(html.scrollTop).toBe(7);
    });
  });

  it("shadow root の中のセレクタは、その中で探す", async () => {
    const host = document.createElement("div");
    host.attachShadow({ mode: "open" }).innerHTML = `<div id="a"></div><wcs-scroll target="#a"></wcs-scroll>`;
    document.body.append(host);
    await tick();
    const a = scroller(host.shadowRoot!.querySelector<HTMLElement>("#a")!);
    (host.shadowRoot!.querySelector("wcs-scroll") as WcsScroll).moveTo(0, 5);
    expect(a.scrollTop).toBe(5);
  });

  it("相手が無い・セレクタが読めないときは、投げず、コマンドは何もしない", async () => {
    for (const target of ["#none", ":::"]) {
      const el = await page(`<wcs-scroll target="${target}"></wcs-scroll>`);
      el.moveTo(1, 1);
      el.moveBy(1, 1);
      expect([el.left, el.top]).toEqual([0, 0]);
    }
  });

  it("後から描かれた相手は、コマンドか observe() が見つける。描き直された相手も", async () => {
    const el = await page(`<div id="host"></div><wcs-scroll target="#a"></wcs-scroll>`);
    $("#host").innerHTML = `<div id="a"></div>`;
    scroller($("#a")).user(0, 8);
    el.observe();
    expect(el.top).toBe(8);
    $("#host").innerHTML = `<div id="a"></div>`;
    const second = scroller($("#a"));
    el.moveBy(0, 3);
    expect([second.scrollTop, el.top]).toEqual([3, 3]);
  });

  it("target を変えたら、マイクロタスクで移る。その前のコマンドは、新しい相手に効く", async () => {
    const el = await page(`<div id="a"></div><div id="b"></div><wcs-scroll target="#a"></wcs-scroll>`);
    const [a, b] = [scroller($("#a")), scroller($("#b"))];
    b.user(0, 6);
    el.target = "#b";
    el.setAttribute("target", "#b");
    expect(el.top).toBe(0);
    await tick();
    expect(el.top).toBe(6);
    el.target = "#a";
    el.moveTo(0, 2);
    expect([a.scrollTop, b.scrollTop]).toEqual([2, 6]);
    await tick();
    expect(el.top).toBe(2);
  });

  it("null は target を外し、undefined は書かれていた target に戻す", async () => {
    const el = await page(`<wcs-scroll target="#a"></wcs-scroll>`);
    el.target = null;
    expect([el.target, el.hasAttribute("target")]).toEqual(["", false]);
    el.target = undefined;
    expect(el.target).toBe("#a");
  });

  it("外したら追わず、コマンドも効かない。戻したら追い直す", async () => {
    const el = await page(`<div id="a"></div><wcs-scroll target="#a"></wcs-scroll>`);
    const a = scroller($("#a"));
    el.remove();
    el.moveTo(1, 1);
    el.target = "#a";
    a.user(0, 5);
    a.frame();
    expect([a.scrollLeft, el.top]).toEqual([0, 0]);
    document.body.append(el);
    await tick();
    expect(el.top).toBe(5);
  });

  it("相手が見つからない target に変えたら、前の相手はもう追わない", async () => {
    const el = await page(`<div id="a"></div><wcs-scroll target="#a"></wcs-scroll>`);
    const a = scroller($("#a"));
    el.target = "#none";
    await tick();
    a.user(0, 5);
    a.frame();
    expect(el.top).toBe(0);
  });

  it("接続してすぐ外した要素は、何も追わない", async () => {
    const el = document.createElement("wcs-scroll") as WcsScroll;
    el.target = "#a";
    document.body.innerHTML = `<div id="a"></div>`;
    const a = scroller($("#a"));
    const add = vi.spyOn(a, "addEventListener");
    document.body.append(el);
    el.remove();
    await tick();
    expect(add).not.toHaveBeenCalled();
  });
});
