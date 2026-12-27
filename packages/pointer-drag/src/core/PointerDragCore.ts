import type { IWcBindable, WcsPointerDragDetail } from "../types.js";

/** How far a pointer moves before it drags, in px: a click whose hand shook stays a click. */
export const DEFAULT_THRESHOLD = 4;

/** Where a press edits, or picks, and does not drag. */
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

interface Press {
  readonly id: number;
  readonly handle: Element;
  readonly data: Record<string, string>;
  /** Where it was grabbed: on the screen, and in the target's content. */
  readonly clientX: number;
  readonly clientY: number;
  readonly x: number;
  readonly y: number;
  last: PointerEvent;
  /** What was told last: `cancelled` carries it (the target may be gone by then). */
  told: WcsPointerDragDetail | null;
  /** `over`: cancelled, and the pointer is still down. Only the click of its release is waited for. */
  phase: "pressed" | "dragging" | "over";
  /** Stops listening. */
  readonly listening: AbortController;
}

/**
 * Headless primitive that follows the drags of one pointer in one element, through the wc-bindable protocol.
 *
 * It tells what was grabbed and how far it went, never an element: `start`, `move`, `end` and `cancelled` carry copies
 * of the `data-*` attributes and positions, so what handles them needs no DOM.
 *
 * - A press becomes a drag once it has moved by `threshold`. Until then nothing is told and the page's `click` arrives.
 *   A drag is not followed by a `click`.
 * - The element captures the pointer, not the handle: a handle rendered again during the drag does not end it.
 * - What scrolls under a pointer that stays moves the drag too: `move` is told on `scroll`.
 */
export class PointerDragCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "dragging", event: "wcs-pointer-drag:dragging-changed", semantics: "state" },
      { name: "start", event: "wcs-pointer-drag:start", semantics: "event" },
      { name: "move", event: "wcs-pointer-drag:move", semantics: "event" },
      { name: "end", event: "wcs-pointer-drag:end", semantics: "event" },
      { name: "cancelled", event: "wcs-pointer-drag:cancelled", semantics: "event" },
    ],
    inputs: [{ name: "handle" }, { name: "drop" }, { name: "threshold" }],
    commands: [{ name: "cancel" }],
  };

  /** A selector of what can be grabbed. Empty: the whole element. */
  handle = "";
  /** A selector of what `over` looks for under the pointer. */
  drop = "";
  threshold = DEFAULT_THRESHOLD;

  private _target: EventTarget;
  private _element: Element | null = null;
  private _press: Press | null = null;
  private _dragging = false;
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  /** The element whose drags are followed now. */
  get element(): Element | null {
    return this._element;
  }

  get dragging(): boolean {
    return this._dragging;
  }

  /** Follows the drags in `element`, in place of the one it followed. Without arguments it does nothing. */
  observe(element?: Element): Promise<void> {
    if (element !== undefined && element !== this._element) {
      this.dispose();
      this._element = element;
      element.addEventListener("pointerdown", this._down as EventListener);
      // (listened for before a finger is down: a browser may decide by then whether it can scroll without asking)
      element.addEventListener("touchmove", this._touch, { passive: false });
    }
    return this._ready;
  }

  /** Stops following. A drag is cancelled. */
  dispose(): void {
    this.cancel();
    this._release();
    this._element?.removeEventListener("pointerdown", this._down as EventListener);
    this._element?.removeEventListener("touchmove", this._touch);
    this._element = null;
  }

  /** Gives the drag up: `cancelled` is told, and nothing more of it. */
  cancel(): void {
    const press = this._press;
    if (press === null || press.phase === "over") return;
    if (press.phase === "pressed") {
      this._release();
      return;
    }
    press.phase = "over";
    this._drag(false);
    if (press.told !== null) this._tell("cancelled", press.told);
  }

  private _release(): void {
    this._press?.listening.abort();
    this._press = null;
  }

  private _drag(dragging: boolean): void {
    this._dragging = dragging;
    this._tell("dragging-changed", dragging);
  }

  private _tell(name: string, detail: unknown): void {
    this._target.dispatchEvent(new CustomEvent(`wcs-pointer-drag:${name}`, { detail, bubbles: true }));
  }

  // --- The pointer ---

  private _down = (event: PointerEvent): void => {
    const element = this._element!;
    if (event.button !== 0 || !event.isPrimary || (this._press !== null && this._press.phase !== "over")) return;
    const path = event.composedPath() as Element[];
    const inside = path.slice(0, path.indexOf(element) + 1);
    const handle = this.handle === "" ? element : inside.find((node) => matches(node, this.handle));
    if (handle === undefined || inside.slice(0, inside.indexOf(handle)).some((node) => matches(node, EDITABLE))) return;

    this._release();
    const listening = new AbortController();
    const { clientX, clientY } = event;
    const { x, y } = this._place(event);
    this._press = {
      id: event.pointerId, handle, data: data(handle)!, clientX, clientY, x, y, last: event, told: null, phase: "pressed", listening,
    };
    const on = (target: EventTarget, type: string, listener: (event: any) => void, passive = false): void =>
      target.addEventListener(type, listener, { capture: true, passive, signal: listening.signal });
    const doc = element.ownerDocument;
    on(doc, "pointermove", this._move);
    on(doc, "pointerup", this._up);
    on(doc, "pointercancel", this._lost);
    on(doc, "lostpointercapture", this._lostCapture);
    on(doc, "keydown", this._key);
    // The press neither selects text nor starts the browser's own drag (of an image, a link or a selection).
    on(doc, "selectstart", prevent);
    on(doc, "dragstart", prevent);
    // What a finger touched keeps its touch events also when it is not in the page any more.
    on(inside[0]!, "touchmove", this._touch);
    on(doc, "scroll", this._scrolled, true);
    // (an element's scroll event does not leave a shadow tree)
    const root = element.getRootNode();
    if (root !== doc) on(root, "scroll", this._scrolled, true);
  };

  private _move = (event: PointerEvent): void => {
    const press = this._press!;
    if (event.pointerId !== press.id) return;
    // (no button is down any more: the release happened where the page was not told)
    if (event.buttons === 0) {
      this._lost(event);
      return;
    }
    press.last = event;
    if (press.phase === "pressed") {
      if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < this.threshold) return;
      this._begin(press, event);
    }
    this._say("move", press);
  };

  private _begin(press: Press, event: PointerEvent): void {
    press.phase = "dragging";
    try {
      this._element!.setPointerCapture(press.id);
    } catch { /* never-throw: a pointer made by a script cannot be captured */ }
    this._drag(true);
    if (press.phase !== "dragging") return; // (cancelled by who was told)
    press.told = { ...this._detail(press, event), over: this._over(press, press), x: press.x, y: press.y, dx: 0, dy: 0 };
    this._tell("start", press.told);
  }

  // Tells where the drag is now, unless it was cancelled meanwhile.
  private _say(name: string, press: Press): void {
    if (press.phase !== "dragging") return;
    press.told = this._detail(press, press.last);
    this._tell(name, press.told);
  }

  private _up = (event: PointerEvent): void => {
    const press = this._press!;
    if (event.pointerId !== press.id) return;
    const { phase } = press;
    this._release();
    if (phase === "pressed") return;
    this._swallowClick();
    if (phase === "over") return;
    press.told = this._detail(press, event);
    this._drag(false);
    this._tell("end", press.told);
  };

  // The `click` of a drag's release comes in the same task as the release, if it comes.
  private _swallowClick(): void {
    const view = this._element!.ownerDocument.defaultView!;
    const swallow = (event: Event): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    view.addEventListener("click", swallow, true);
    setTimeout(() => view.removeEventListener("click", swallow, true));
  }

  private _lost = (event: PointerEvent): void => {
    if (event.pointerId !== this._press!.id) return;
    this.cancel();
    this._release();
  };

  // (a finger's pointer is captured by what it touched at first: that loss is the drag's own capture)
  private _lostCapture = (event: PointerEvent): void => {
    if (this._press!.phase === "dragging" && (event.target === this._element || !this._element!.isConnected)) this._lost(event);
  };

  private _key = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !this._dragging) return;
    event.preventDefault(); // (the dialog around it stays open)
    this.cancel();
  };

  private _scrolled = (): void => this._say("move", this._press!);

  // Keeps a finger's drag from scrolling, which would end it with `pointercancel`. A `touch-action` the page gave the
  // handle says what the browser may do, and is followed instead.
  private _touch = (event: Event): void => {
    const press = this._press;
    if (press === null || !event.cancelable) return;
    const { touchAction } = getComputedStyle(press.handle);
    if (!touchAction || touchAction === "auto" || touchAction === "manipulation") event.preventDefault();
  };

  // --- Where it is ---

  private _place({ clientX, clientY }: { clientX: number; clientY: number }): Pick<WcsPointerDragDetail, "x" | "y" | "inset"> {
    const element = this._element!;
    // The page's scrolling element is seen through the window: its own box scrolls away.
    const page = element === element.ownerDocument.scrollingElement;
    const box = page ? { left: 0, top: 0, width: 0, height: 0 } : element.getBoundingClientRect();
    const left = clientX - box.left - element.clientLeft;
    const top = clientY - box.top - element.clientTop;
    return {
      x: left + element.scrollLeft,
      y: top + element.scrollTop,
      // (an SVG shape and an inline element have no client size)
      inset: { left, top, right: (element.clientWidth || box.width) - left, bottom: (element.clientHeight || box.height) - top },
    };
  }

  private _detail(press: Press, event: PointerEvent): WcsPointerDragDetail {
    const { x, y, inset } = this._place(event);
    const { pointerType, altKey, ctrlKey, metaKey, shiftKey } = event;
    return {
      data: press.data, x, y, dx: x - press.x, dy: y - press.y, over: this._over(press, event), inset,
      pointerType, altKey, ctrlKey, metaKey, shiftKey,
    };
  }

  // What is under the pointer, looking through the handle: it often moves with the pointer.
  private _over({ handle }: Press, { clientX, clientY }: { clientX: number; clientY: number }): Record<string, string> | null {
    if (this.drop === "") return null;
    const root = this._element!.getRootNode() as Document | ShadowRoot;
    const under = root.elementsFromPoint?.(clientX, clientY).find((node) => handle === this._element || !handle.contains(node));
    try {
      return data(under?.closest(this.drop));
    } catch {
      return null; // never-throw: a selector that cannot be read matches nothing
    }
  }
}

const prevent = (event: Event): void => event.preventDefault();

const data = (element: Element | null | undefined): Record<string, string> | null =>
  element ? { ...((element as Element & HTMLOrSVGElement).dataset as Record<string, string>) } : null;

// (what an event passes through is not only elements)
const matches = (node: Element, selector: string): boolean => {
  try {
    return node.matches?.(selector) ?? false;
  } catch {
    return false; // never-throw: a selector that cannot be read matches nothing
  }
};
