/**
 * スクロールする要素の代役（happy-dom に配置は無い）。範囲で止まり、小数は捨てる（WebKit の scrollBy のように）。
 * `scroll` イベントは、ブラウザと同じく後から来る: `frame()` が送る。
 */
export interface Scroller extends HTMLElement {
  /** 人が動かす。 */
  user(left: number, top: number): void;
  /** 次のフレーム: 動いていれば `scroll` が届く。 */
  frame(source?: EventTarget): void;
  readonly calls: [method: string, options: ScrollToOptions][];
}
export function scroller(el: HTMLElement = document.createElement("div"), max = 1000): Scroller {
  let at = { left: 0, top: 0 };
  let moved = false;
  const go = (left: number, top: number): void => {
    const clamp = (n: number): number => Math.min(Math.max(Math.trunc(n), 0), max);
    const next = { left: clamp(left), top: clamp(top) };
    moved ||= next.left !== at.left || next.top !== at.top;
    at = next;
  };
  const calls: Scroller["calls"] = [];
  const define = (name: string, descriptor: PropertyDescriptor): void => void Object.defineProperty(el, name, { configurable: true, ...descriptor });
  define("scrollLeft", { get: () => at.left });
  define("scrollTop", { get: () => at.top });
  define("scrollTo", { value: (o: ScrollToOptions) => { calls.push(["scrollTo", o]); go(o.left ?? at.left, o.top ?? at.top); } });
  define("scrollBy", { value: (o: ScrollToOptions) => { calls.push(["scrollBy", o]); go(at.left + (o.left ?? 0), at.top + (o.top ?? 0)); } });
  return Object.assign(el, {
    calls,
    user: go,
    frame(source: EventTarget = el) { if (moved) source.dispatchEvent(new Event("scroll")); moved = false; },
  });
}
