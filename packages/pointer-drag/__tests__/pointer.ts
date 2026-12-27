/** 配置の代役（happy-dom に配置は無い）。箱と、スクロールした分と、ポインタの下にあるもの。 */
export function layout(el: Element, box: { left: number; top: number; width: number; height: number }, border = 0): void {
  const define = (name: string, value: unknown): void => void Object.defineProperty(el, name, { configurable: true, writable: true, value });
  define("getBoundingClientRect", () => box);
  define("clientLeft", border);
  define("clientTop", border);
  define("clientWidth", box.width - border * 2);
  define("clientHeight", box.height - border * 2);
  define("scrollLeft", 0);
  define("scrollTop", 0);
}
export function under(root: Document | ShadowRoot, elements: Element[]): void {
  Object.defineProperty(root, "elementsFromPoint", { configurable: true, value: () => elements });
}
type Init = PointerEventInit;
export function fire(el: EventTarget, type: string, clientX = 0, clientY = 0, init: Init = {}): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true, button: 0, buttons: type === "pointerup" ? 0 : 1, isPrimary: true,
    pointerId: 1, pointerType: "mouse", clientX, clientY, ...init,
  });
  el.dispatchEvent(event);
  return event;
}
/** 送られたイベントの記録。 */
export function record(target: EventTarget): [name: string, detail: any][] {
  const told: [string, any][] = [];
  for (const name of ["dragging-changed", "start", "move", "end", "cancelled"]) {
    target.addEventListener(`wcs-pointer-drag:${name}`, (e) => told.push([name, (e as CustomEvent).detail]));
  }
  return told;
}
