import { afterEach, describe, expect, it, vi } from "vitest";
import { bootstrapPointerDrag } from "../src/bootstrapPointerDrag";
import { WcsPointerDrag } from "../src/components/PointerDrag";
import { PointerDragCore } from "../src/core/PointerDragCore";
import { fire, record } from "./pointer";

bootstrapPointerDrag();
const $ = (selector: string): any => document.querySelector(selector);
async function page(html: string): Promise<WcsPointerDrag> {
  document.body.innerHTML = html;
  await Promise.resolve();
  return $("wcs-pointer-drag");
}
/** つかんで動かし、離す。始まったか。 */
function drags(el: WcsPointerDrag, from: Element, by = 50): boolean {
  const told = record(el);
  fire(from, "pointerdown");
  fire(document, "pointermove", by);
  fire(document, "pointerup", by);
  return told.length > 0;
}
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("<wcs-pointer-drag>", () => {
  it("wcBindable: Core の出力とコマンドに、属性のある入力を足す", () => {
    expect(WcsPointerDrag.wcBindable.properties).toEqual([
      { name: "dragging", event: "wcs-pointer-drag:dragging-changed", semantics: "state" },
      ...["start", "move", "end", "cancelled"].map((name) => ({ name, event: `wcs-pointer-drag:${name}`, semantics: "event" })),
    ]);
    expect(WcsPointerDrag.wcBindable.inputs).toEqual(["target", "handle", "drop", "threshold"].map((name) => ({ name, attribute: name })));
    expect(WcsPointerDrag.wcBindable.commands).toEqual([{ name: "cancel" }]);
    expect(WcsPointerDrag.hasConnectedCallbackPromise).toBe(true);
  });

  it("target のセレクタの中の handle をつかむ", async () => {
    const el = await page(`<div id="a"><p class="bar" data-id="1"></p></div><wcs-pointer-drag target="#a" handle=".bar"></wcs-pointer-drag>`);
    expect(el.style.display).toBe("none");
    expect([drags(el, $("#a")), drags(el, $(".bar"))]).toEqual([false, true]);
    await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
  });

  it("省けば最初の子、self は自分、page はページ", async () => {
    const el = await page(`<wcs-pointer-drag><div id="a"></div><i></i></wcs-pointer-drag><b></b>`);
    expect([el.style.display, drags(el, $("#a")), drags(el, $("i"))]).toEqual(["contents", true, false]);
    el.target = "self";
    await Promise.resolve();
    expect([el.style.display, drags(el, $("i")), drags(el, $("b"))]).toEqual(["block", true, false]);
    el.target = "page";
    expect([drags(el, $("b")), el.style.display]).toEqual([true, "none"]);
    vi.spyOn(document, "scrollingElement", "get").mockReturnValue(null);
    expect(drags(el, $("b"))).toBe(true);
  });

  it("相手が後から現れても、入れ替わっても、つかめる。見つからないときと、読めないセレクタのときは何もしない", async () => {
    const el = await page(`<main></main><wcs-pointer-drag target="#a"></wcs-pointer-drag>`);
    expect(drags(el, $("main"))).toBe(false);
    $("main").innerHTML = `<div id="a"></div>`;
    expect(drags(el, $("#a"))).toBe(true);
    $("main").innerHTML = `<div id="a"></div>`;
    expect(drags(el, $("#a"))).toBe(true);
    el.target = "[";
    expect(drags(el, $("#a"))).toBe(false);
  });

  it("threshold: 既定は 4。0 以上の数でなければ既定", async () => {
    const el = await page(`<div id="a"></div><wcs-pointer-drag target="#a"></wcs-pointer-drag>`);
    expect(el.threshold).toBe(4);
    for (const bad of ["-1", "x", " "]) {
      el.setAttribute("threshold", bad);
      expect(el.threshold).toBe(4);
    }
    el.threshold = 20;
    expect([drags(el, $("#a"), 19), drags(el, $("#a"), 20)]).toEqual([false, true]);
    el.threshold = 0;
    expect(drags(el, $("#a"), 0)).toBe(true);
    el.threshold = null;
    expect(el.threshold).toBe(4);
  });

  it("入力は属性に映し、null で外す。同じ値の書き込みは何もしない", async () => {
    const el = await page(`<wcs-pointer-drag handle=".a"></wcs-pointer-drag>`);
    el.drop = ".b";
    el.handle = ".a";
    expect([el.handle, el.drop, el.target]).toEqual([".a", ".b", ""]);
    el.handle = el.drop = el.target = null;
    expect([el.handle, el.drop, el.hasAttribute("handle")]).toEqual(["", "", false]);
  });

  it("dragging を言い、cancel() で取り消す。ページから外れても取り消す", async () => {
    const el = await page(`<div id="a"></div><wcs-pointer-drag target="#a"></wcs-pointer-drag>`);
    const told = record(el);
    fire($("#a"), "pointerdown");
    fire(document, "pointermove", 50);
    expect(el.dragging).toBe(true);
    el.cancel();
    expect([el.dragging, told.at(-1)![0]]).toEqual([false, "cancelled"]);
    fire(document, "pointerup");
    fire($("#a"), "pointerdown");
    fire(document, "pointermove", 50);
    el.remove();
    expect(told.at(-1)![0]).toBe("cancelled");
    told.length = 0;
    drags(el, $("#a"));
    expect(told).toEqual([]);
    el.disconnectedCallback();
  });

  it("接続する前の属性の変更では何もしない。すぐ外せば、相手を探さない", () => {
    const el = document.createElement("wcs-pointer-drag") as WcsPointerDrag;
    el.target = "self";
    document.body.append(el);
    el.target = "page";
    el.remove();
    return Promise.resolve().then(() => expect(el.style.display).toBe(""));
  });

  describe(":state(dragging)", () => {
    const withInternals = (attachInternals: unknown): WcsPointerDrag => {
      (HTMLElement.prototype as any).attachInternals = attachInternals;
      try {
        return document.createElement("wcs-pointer-drag") as WcsPointerDrag;
      } finally {
        delete (HTMLElement.prototype as any).attachInternals;
      }
    };
    const start = (el: WcsPointerDrag): void => {
      el.innerHTML = `<p></p>`;
      document.body.append(el);
      fire(el.firstElementChild!, "pointerdown");
      fire(document, "pointermove", 50);
    };

    it("ドラッグの間だけ立つ。debug-states なら属性にも映す", () => {
      const el = withInternals(() => ({ states: new Set() }));
      start(el);
      expect([el.debugStates, el.hasAttribute("data-wcs-state-dragging")]).toEqual([["dragging"], false]);
      el.setAttribute("debug-states", "");
      el.cancel();
      expect(el.debugStates).toEqual([]);
      start(el);
      expect(el.hasAttribute("data-wcs-state-dragging")).toBe(true);
    });

    it("使えない環境では、映さないだけ", () => {
      const old = withInternals(() => ({ states: { add() { throw new SyntaxError(); } } }));
      start(old);
      expect([old.dragging, old.debugStates]).toEqual([true, []]);
      let probed = false;
      const later = withInternals(() => ({ states: { add() { if (probed) throw new Error(); probed = true; }, delete() {}, *[Symbol.iterator]() {} } }));
      start(later);
      expect(later.dragging).toBe(true);
      expect((document.createElement("wcs-pointer-drag") as WcsPointerDrag).debugStates).toEqual([]);
    });
  });
});
