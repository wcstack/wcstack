import { beforeEach, describe, expect, it, vi } from "vitest";
import { ScrollCore } from "../src/core/ScrollCore";
import type { WcsScrollPosition } from "../src/types";
import { scroller, type Scroller } from "./scroller";

let core: ScrollCore;
let el: Scroller;
let told: WcsScrollPosition[];
beforeEach(() => {
  told = [];
  el = scroller();
  core = new ScrollCore();
  core.addEventListener("wcs-scroll:change", (e) => told.push((e as CustomEvent).detail));
});

describe("ScrollCore", () => {
  it("wcBindable: left と top は 1 つのイベントから。コマンドは moveTo と moveBy", () => {
    const event = new CustomEvent("wcs-scroll:change", { detail: { left: 1, top: 2 } });
    expect(ScrollCore.wcBindable.properties.map(({ name, event: type, getter }) => [name, type, getter!(event)]))
      .toEqual([["left", "wcs-scroll:change", 1], ["top", "wcs-scroll:change", 2]]);
    expect(ScrollCore.wcBindable.commands).toEqual([{ name: "moveTo" }, { name: "moveBy" }]);
  });

  it("observe() が戻ったときには、今の位置がある。始めが 0 なら何も知らせない", async () => {
    await core.observe(el);
    expect([core.left, core.top, core.element, told]).toEqual([0, 0, el, []]);
    const other = scroller();
    other.user(30, 40);
    await core.observe(other);
    expect(told).toEqual([{ left: 30, top: 40 }]);
    expect([core.left, core.top]).toEqual([30, 40]);
    await expect(core.ready).resolves.toBeUndefined();
  });

  it("引数なしの observe() は何もしない", async () => {
    await core.observe();
    expect(core.element).toBe(null);
    core.observe(el);
    core.observe();
    expect(core.element).toBe(el);
  });

  it("人のスクロールを、scroll イベントで知らせる。位置が同じなら知らせない", () => {
    core.observe(el);
    el.user(0, 120);
    expect(told).toEqual([]);
    el.frame();
    el.dispatchEvent(new Event("scroll"));
    expect(told).toEqual([{ left: 0, top: 120 }]);
  });

  it("scroll を送るものを別に渡せる（ページのスクロールは document が送る）", () => {
    const source = new EventTarget();
    core.observe(el, source);
    el.user(0, 5);
    el.frame();
    expect(told).toEqual([]);
    el.user(0, 6);
    el.frame(source);
    expect(core.top).toBe(6);
  });

  it("moveTo はすぐに知らせ、null・undefined・数でないものの向きは動かさない。滑らかには動かさない", () => {
    core.observe(el);
    core.moveTo(400, 30);
    expect(told).toEqual([{ left: 400, top: 30 }]);
    core.moveTo(null, 50);
    core.moveTo(10);
    core.moveTo(Number.NaN, "7" as any);
    expect([core.left, core.top]).toEqual([10, 50]);
    el.frame();
    expect(told).toHaveLength(3);
    expect(el.calls[0]).toEqual(["scrollTo", { left: 400, top: 30, behavior: "instant" }]);
  });

  it("moveBy は 1px 未満を持ち越す: 0.4 を 100 回で 40、0.1 を 10 回で 1。戻る向きも", () => {
    core.observe(el);
    for (let i = 0; i < 100; i++) core.moveBy(0.4, 0.7);
    expect([core.left, core.top]).toEqual([40, 70]);
    for (let i = 0; i < 100; i++) core.moveBy(-0.4);
    for (let i = 0; i < 10; i++) core.moveBy(null, 0.1);
    expect([core.left, core.top]).toEqual([0, 71]);
    core.moveBy(Number.NaN, Infinity);
    expect([core.left, core.top]).toEqual([0, 71]);
    expect(el.calls.every(([, { left, top }]) => Number.isInteger(left) && Number.isInteger(top))).toBe(true);
  });

  it("動く分が無ければ、要素に触らない。どちらかの向きだけでも動く", () => {
    core.observe(el);
    core.moveBy(0.3, 0.3);
    core.moveBy();
    expect(el.calls).toEqual([]);
    core.moveBy(0, 2);
    expect(el.calls).toEqual([["scrollBy", { left: 0, top: 2, behavior: "instant" }]]);
  });

  it("持ち越しは、moveTo と相手の変更で消える", () => {
    core.observe(el);
    core.moveBy(0.9, 0.9);
    core.moveTo(0, 0);
    core.moveBy(0.9, 0.9);
    const other = scroller();
    core.observe(other);
    core.moveBy(0.9, 0.9);
    expect([core.left, core.top, el.calls.length, other.calls.length]).toEqual([0, 0, 1, 0]);
  });

  it("端で止まったら、止まった位置を知らせる", () => {
    core.observe(el);
    core.moveBy(5000, 0);
    expect(core.left).toBe(1000);
  });

  it("dispose() の後は追わず、コマンドは何もしない。位置は残る", () => {
    core.observe(el);
    core.moveTo(5, 5);
    core.dispose();
    core.dispose();
    core.moveTo(9, 9);
    core.moveBy(9, 9);
    el.user(7, 7);
    el.frame();
    expect([core.left, core.top, core.element, told.length]).toEqual([5, 5, null, 1]);
  });

  it("同じ要素を observe() し直しても、聞くのは 1 回だけ。位置は読み直す", () => {
    const add = vi.spyOn(el, "addEventListener");
    core.observe(el);
    el.user(1, 1);
    core.observe(el);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith("scroll", expect.any(Function), { passive: true });
    expect(core.left).toBe(1);
  });

  it("target を渡すと、そこへ知らせる（bubbles）", () => {
    const target = new EventTarget();
    const seen: boolean[] = [];
    target.addEventListener("wcs-scroll:change", (e) => seen.push(e.bubbles));
    const other = new ScrollCore(target);
    other.observe(el);
    other.moveTo(1, 1);
    expect(seen).toEqual([true]);
  });
});
