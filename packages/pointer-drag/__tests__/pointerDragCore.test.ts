import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PointerDragCore } from "../src/core/PointerDragCore";
import { fire, layout, record, under } from "./pointer";

const $ = (selector: string): any => document.querySelector(selector);
let core: PointerDragCore;
let told: [string, any][];
let chart: any;
const names = (): string[] => told.map(([name]) => name);
const last = (): any => told.at(-1)![1];

beforeEach(() => {
  document.body.innerHTML = `<div id="chart"><p id="a" class="bar" data-id="a"><b>a</b><input></p><p id="b" class="bar" data-id="b"></p></div><i id="bin" data-id="bin"></i>`;
  chart = $("#chart");
  layout(chart, { left: 100, top: 50, width: 304, height: 204 }, 2);
  under(document, []);
  core = new PointerDragCore();
  core.handle = ".bar";
  told = record(core);
  void core.observe(chart);
});
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve)); // (ドラッグの後の click を待つのは、このタスクまで)
  core.dispose();
  delete (document as any).elementsFromPoint;
  vi.restoreAllMocks();
});

describe("PointerDragCore", () => {
  it("閾値だけ動くと始まり、写しだけを運ぶ", () => {
    fire($("#a b"), "pointerdown", 150, 80);
    fire(document, "pointermove", 153, 80);
    expect([told, core.dragging]).toEqual([[], false]);
    fire(document, "pointermove", 160, 81, { shiftKey: true, pointerType: "pen" });
    expect(names()).toEqual(["dragging-changed", "start", "move"]);
    expect(core.dragging).toBe(true);
    const keys = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: true, pointerType: "pen" };
    expect(told[1]![1]).toEqual({ data: { id: "a" }, x: 48, y: 28, dx: 0, dy: 0, over: null, inset: { left: 58, top: 29, right: 242, bottom: 171 }, ...keys });
    expect(last()).toEqual({ data: { id: "a" }, x: 58, y: 29, dx: 10, dy: 1, over: null, inset: { left: 58, top: 29, right: 242, bottom: 171 }, ...keys });
    fire(document, "pointerup", 170, 80);
    expect(names().slice(3)).toEqual(["dragging-changed", "end"]);
    expect([last().dx, core.dragging]).toEqual([20, false]);
    fire(document, "pointermove", 180, 80);
    expect(told.length).toBe(5);
  });

  it("動かさずに離せば、何も言わず、click はそのまま届く", () => {
    const click = vi.fn();
    $("#a").addEventListener("click", click);
    fire($("#a"), "pointerdown");
    fire(document, "pointerup", 2, 0);
    $("#a").click();
    expect([told, click.mock.calls.length]).toEqual([[], 1]);
  });

  it("ドラッグの後の click は届かない。その次からは届く", async () => {
    const click = vi.fn();
    $("#a").addEventListener("click", click);
    fire($("#a"), "pointerdown");
    fire(document, "pointermove", 9);
    fire(document, "pointerup", 9);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    $("#a").dispatchEvent(event);
    expect([click.mock.calls.length, event.defaultPrevented]).toEqual([0, true]);
    await new Promise((resolve) => setTimeout(resolve));
    $("#a").click();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("右ボタン、2 本目の指、handle の外、入力欄からは始まらない", () => {
    fire($("#a"), "pointerdown", 0, 0, { button: 2 });
    fire($("#a"), "pointerdown", 0, 0, { isPrimary: false });
    fire(chart, "pointerdown");
    fire($("#a input"), "pointerdown");
    fire(document, "pointermove", 50);
    core.handle = "[";
    fire($("#a"), "pointerdown");
    fire(document, "pointermove", 50);
    expect(told).toEqual([]);
  });

  it("入力欄そのものを handle にすれば、つかめる", () => {
    core.handle = "input";
    fire($("#a input"), "pointerdown");
    fire(document, "pointermove", 50);
    expect(names()).toContain("start");
  });

  it("handle の中の shadow tree からもつかめる。その中の入力欄からは始まらない", () => {
    const root = $("#a b").attachShadow({ mode: "open" }) as ShadowRoot;
    root.innerHTML = `<u></u><input>`;
    fire(root.querySelector("input")!, "pointerdown");
    fire(document, "pointermove", 50);
    expect(told).toEqual([]);
    fire(root.querySelector("u")!, "pointerdown");
    fire(document, "pointermove", 50);
    expect(last().data).toEqual({ id: "a" });
  });

  it("ドラッグ中は、ほかのポインタを聞かない", () => {
    fire($("#a"), "pointerdown");
    fire($("#b"), "pointerdown", 0, 0, { pointerId: 2 });
    for (const type of ["pointermove", "pointerup", "pointercancel"]) fire(document, type, 50, 0, { pointerId: 2 });
    expect(told).toEqual([]);
    fire(document, "pointermove", 50);
    expect(told[1]![1].data).toEqual({ id: "a" });
  });

  it("handle を省けば全体がつかめる", () => {
    core.handle = "";
    chart.dataset.name = "all";
    fire($("#b"), "pointerdown");
    fire(document, "pointermove", 50);
    expect(last().data).toEqual({ name: "all" });
  });

  it("捕まえるのは target。始まるまでは捕まえない", () => {
    chart.setPointerCapture = vi.fn();
    fire($("#a"), "pointerdown");
    expect(chart.setPointerCapture).not.toHaveBeenCalled();
    fire(document, "pointermove", 50);
    expect(chart.setPointerCapture.mock.calls).toEqual([[1]]);
    chart.setPointerCapture = () => { throw new Error("NotFoundError"); };
    fire(document, "pointerup");
    fire($("#a"), "pointerdown");
    expect(() => fire(document, "pointermove", 50)).not.toThrow();
  });

  it("ポインタが止まっていても、スクロールした分だけ動く", () => {
    fire($("#a"), "pointerdown", 150, 80);
    chart.dispatchEvent(new Event("scroll"));
    expect(told).toEqual([]);
    fire(document, "pointermove", 160, 80);
    chart.scrollLeft = 30;
    chart.dispatchEvent(new Event("scroll"));
    expect([last().dx, last().inset.left]).toEqual([40, 58]);
  });

  describe("取り消し", () => {
    const drag = (): void => {
      fire($("#a"), "pointerdown");
      fire(document, "pointermove", 50);
      told.length = 0;
    };

    it("cancel() は、最後に言った位置を運ぶ。離しても何も起きず、click も届かない", () => {
      const click = vi.fn();
      document.addEventListener("click", click);
      drag();
      core.cancel();
      core.cancel();
      expect(names()).toEqual(["dragging-changed", "cancelled"]);
      expect([last().dx, core.dragging]).toEqual([50, false]);
      fire(document, "pointermove", 90);
      chart.dispatchEvent(new Event("scroll"));
      fire(document, "pointerup", 90);
      $("#a").click();
      expect([told.length, click.mock.calls.length]).toEqual([2, 0]);
      document.removeEventListener("click", click);
    });

    it("始まる前の cancel() は、押したことだけを忘れる。押していなければ何もしない", () => {
      core.cancel();
      fire($("#a"), "pointerdown");
      core.cancel();
      fire(document, "pointermove", 50);
      expect(told).toEqual([]);
    });

    it("Escape で取り消し、外のダイアログは閉じない。ほかのキーと、始まる前は触らない", () => {
      const press = (key: string): boolean => {
        const event = new KeyboardEvent("keydown", { key, cancelable: true, bubbles: true });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      };
      fire($("#a"), "pointerdown");
      expect(press("Escape")).toBe(false);
      fire(document, "pointermove", 50);
      expect(press("a")).toBe(false);
      expect(core.dragging).toBe(true);
      expect(press("Escape")).toBe(true);
      expect(names().at(-1)).toBe("cancelled");
    });

    it.each<[string, () => void]>([
      ["pointercancel", () => fire(document, "pointercancel")],
      ["捕まえたポインタを失う", () => fire(chart, "lostpointercapture")],
      ["target がページから消える", () => { chart.remove(); fire(document, "lostpointercapture"); }],
      ["離したことが伝わらなかった", () => fire(document, "pointermove", 60, 0, { buttons: 0 })],
      ["dispose()", () => core.dispose()],
      ["別の要素を追う", () => void core.observe($("#bin"))],
    ])("%s で取り消す", (_, act) => {
      drag();
      act();
      expect(names()).toEqual(["dragging-changed", "cancelled"]);
      fire(document, "pointermove", 90);
      fire(document, "pointerup", 90);
      expect(told.length).toBe(2);
    });

    it("始まる前と、handle が捕まえていた分を失っても、取り消さない", () => {
      fire($("#a"), "pointerdown");
      fire(chart, "lostpointercapture");
      fire(document, "pointermove", 50);
      fire($("#a"), "lostpointercapture");
      expect(core.dragging).toBe(true);
    });

    it("始まる前の pointercancel は、何も言わない", () => {
      fire($("#a"), "pointerdown");
      fire(document, "pointercancel");
      fire(document, "pointermove", 50);
      expect(told).toEqual([]);
    });

    it("取り消した後に離したことが伝わらなくても、次をつかめる", () => {
      drag();
      core.cancel();
      told.length = 0;
      fire($("#b"), "pointerdown");
      fire(document, "pointermove", 50);
      expect(last().data).toEqual({ id: "b" });
    });

    it("dragging を聞いた側が取り消せば、start も cancelled も言わない。start を聞いた側なら、move は言わない", () => {
      core.addEventListener("wcs-pointer-drag:dragging-changed", () => core.cancel(), { once: true });
      fire($("#a"), "pointerdown");
      fire(document, "pointermove", 50);
      expect(told.map(([name, detail]) => [name, name === "dragging-changed" && detail])).toEqual([["dragging-changed", true], ["dragging-changed", false]]);
      fire(document, "pointerup");
      told.length = 0;
      core.addEventListener("wcs-pointer-drag:start", () => core.cancel(), { once: true });
      fire($("#a"), "pointerdown");
      fire(document, "pointermove", 50);
      expect(names()).toEqual(["dragging-changed", "start", "dragging-changed", "cancelled"]);
    });
  });

  describe("over", () => {
    const over = (elements: Element[], drop: string): unknown => {
      core.drop = drop;
      under(document, elements);
      fire($("#a"), "pointerdown");
      fire(document, "pointermove", 50);
      const { over } = last();
      fire(document, "pointerup");
      return over;
    };

    it("つかんだ要素を透かして、いちばん上の drop を言う", () => {
      expect(over([$("#a b"), $("#a"), $("#b"), chart], ".bar")).toEqual({ id: "b" });
      expect(over([$("#bin")], "#bin")).toEqual({ id: "bin" });
    });

    it("上に別のものがあるとき、drop が無いとき、読めないセレクタのときは null", () => {
      expect(over([$("#bin"), $("#b")], ".bar")).toBeNull();
      expect(over([], ".bar")).toBeNull();
      expect(over([$("#b")], "")).toBeNull();
      expect(over([$("#b")], "[")).toBeNull();
      core.handle = "";
      expect(over([$("#b")], ".bar")).toEqual({ id: "b" });
    });
  });

  describe("タッチ", () => {
    const touch = (el: EventTarget, cancelable = true): boolean => {
      const event = new Event("touchmove", { bubbles: true, cancelable });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    };

    it("つかんでいる間だけ、スクロールを始めさせない。触った要素がページから消えても同じ", () => {
      const a = $("#a");
      expect(touch(a)).toBe(false);
      fire(a, "pointerdown");
      expect([touch(a), touch(a, false)]).toEqual([true, false]);
      a.remove();
      expect(touch(a)).toBe(true);
      fire(document, "pointerup");
      expect(touch(a)).toBe(false);
    });

    it.each([["pan-y", false], ["manipulation", true], ["", true]])("handle の touch-action が %j なら %s", (touchAction, prevented) => {
      vi.stubGlobal("getComputedStyle", () => ({ touchAction }));
      fire($("#a"), "pointerdown");
      expect(touch($("#a"))).toBe(prevented);
      vi.unstubAllGlobals();
    });
  });

  it("つかんでいる間は、文字の選択とブラウザのドラッグを始めさせない", () => {
    const starts = (type: string): boolean => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      $("#a").dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(starts("selectstart")).toBe(false);
    fire($("#a"), "pointerdown");
    expect([starts("selectstart"), starts("dragstart")]).toEqual([true, true]);
  });

  it("shadow root の中でも、スクロールと over を見る。大きさの無い要素は箱から測る", () => {
    const root = $("#bin").attachShadow({ mode: "open" }) as ShadowRoot;
    root.innerHTML = `<div data-id="in"><u></u></div>`;
    const inner = root.querySelector("div")!;
    layout(inner, { left: 0, top: 0, width: 80, height: 40 });
    Object.assign(inner, { clientWidth: 0, clientHeight: 0 });
    under(root, [inner]);
    core.handle = "";
    core.drop = "div";
    void core.observe(inner);
    fire(root.querySelector("u")!, "pointerdown");
    fire(document, "pointermove", 50);
    expect(last().inset).toEqual({ left: 50, top: 0, right: 30, bottom: 40 });
    expect(last().over).toEqual({ id: "in" });
    inner.scrollLeft = 5;
    inner.dispatchEvent(new Event("scroll"));
    expect(last().dx).toBe(55);
    // (elementsFromPoint の無い環境)
    Object.defineProperty(root, "elementsFromPoint", { configurable: true, value: undefined });
    fire(document, "pointermove", 51);
    expect(last().over).toBeNull();
  });

  it("ページを追うときは、窓から測る", () => {
    const html: any = document.documentElement;
    layout(html, { left: -7, top: -500, width: 800, height: 3000 });
    html.clientHeight = 600;
    html.scrollTop = 500;
    vi.spyOn(document, "scrollingElement", "get").mockReturnValue(html);
    void core.observe(html);
    fire($("#a"), "pointerdown", 10, 10);
    fire(document, "pointermove", 10, 30);
    expect([last().x, last().y, last().dy, last().inset]).toEqual([10, 530, 20, { left: 10, top: 30, right: 790, bottom: 570 }]);
    for (const key of ["getBoundingClientRect", "clientLeft", "clientTop", "clientWidth", "clientHeight", "scrollLeft", "scrollTop"]) delete html[key];
  });

  it("observe: 同じ要素と、引数なしは何もしない。ready を返す", async () => {
    expect(core.element).toBe(chart);
    fire($("#a"), "pointerdown");
    await expect(core.observe(chart)).resolves.toBeUndefined();
    await core.observe();
    fire(document, "pointermove", 50);
    expect(core.dragging).toBe(true);
    await expect(core.ready).resolves.toBeUndefined();
    core.dispose();
    core.dispose();
    expect(core.element).toBeNull();
  });
});
