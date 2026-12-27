import type { IWcBindable, WcsScrollPosition } from "../types.js";

/** What the sum of fractions may lack of a whole pixel (0.1 ten times is 0.9999999999999999). */
const ROUNDING = 1e-6;

/**
 * Headless primitive that reads and moves the scroll position of one element, through the wc-bindable protocol.
 *
 * The position is an output and a pair of commands, not a two-way value: a person's scrolling and a write of the state
 * would each rewrite the other's.
 *
 * It is told on the `scroll` event, which the browser sends once a frame, and at once after a command: the event of the
 * command's own move comes a frame later.
 */
export class ScrollCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "left", event: "wcs-scroll:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.left },
      { name: "top", event: "wcs-scroll:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.top },
    ],
    commands: [{ name: "moveTo" }, { name: "moveBy" }],
  };

  private _target: EventTarget;
  private _element: Element | null = null;
  private _source: EventTarget | null = null;
  private _at: WcsScrollPosition = Object.freeze({ left: 0, top: 0 });
  // What moveBy() was asked for and has not moved yet: less than a pixel each way.
  private _restX = 0;
  private _restY = 0;
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  /** The element followed now. */
  get element(): Element | null {
    return this._element;
  }

  get left(): number {
    return this._at.left;
  }

  get top(): number {
    return this._at.top;
  }

  /**
   * Follows `element`, in place of the one it followed, and tells where it is. `source` is what sends its `scroll`
   * events: the document for the page's own scrolling element. Without arguments it does nothing.
   */
  observe(element?: Element, source: EventTarget = element as Element): Promise<void> {
    if (element !== undefined) {
      if (element !== this._element) {
        this.dispose();
        this._element = element;
        this._source = source;
        source.addEventListener("scroll", this._read, { passive: true });
      }
      this._read();
    }
    return this._ready;
  }

  /** Stops following. The last position stays. */
  dispose(): void {
    this._source?.removeEventListener("scroll", this._read);
    this._source = this._element = null;
    this._restX = this._restY = 0;
  }

  /** Moves to a position. A direction given `null` (or no number) stays where it is. */
  moveTo(left?: number | null, top?: number | null): void {
    this._restX = this._restY = 0;
    this._scroll("scrollTo", { left: finite(left), top: finite(top) });
  }

  /**
   * Moves by a distance. Less than a pixel is kept for the next call: given to `scrollBy()`, some browsers drop it and
   * some round it up, so a speed times a frame's time moved by nothing, or by too much, on a fast display.
   */
  moveBy(x?: number | null, y?: number | null): void {
    this._restX += finite(x) ?? 0;
    this._restY += finite(y) ?? 0;
    const left = whole(this._restX);
    const top = whole(this._restY);
    this._restX -= left;
    this._restY -= top;
    if (left !== 0 || top !== 0) this._scroll("scrollBy", { left, top });
  }

  // (`instant`: a page's `scroll-behavior: smooth` would start an animation with every call)
  private _scroll(method: "scrollTo" | "scrollBy", to: ScrollToOptions): void {
    this._element?.[method]({ ...to, behavior: "instant" });
    this._read();
  }

  private _read = (): void => {
    if (this._element === null) return;
    const { scrollLeft: left, scrollTop: top } = this._element;
    if (left === this._at.left && top === this._at.top) return;
    this._at = { left, top };
    this._target.dispatchEvent(new CustomEvent("wcs-scroll:change", { detail: this._at, bubbles: true }));
  };
}

const finite = (n: number | null | undefined): number | undefined => (Number.isFinite(n) ? (n as number) : undefined);

const whole = (n: number): number => Math.trunc(n + Math.sign(n) * ROUNDING);
