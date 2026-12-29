import type { IWcBindable } from "../types.js";
import { ScrollCore } from "../core/ScrollCore.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { reflectAttribute } from "../protocol/inputAttribute.js";

/**
 * `<wcs-scroll target="#list">`: the scroll position of an element as state, and the commands that move it (issue #946).
 *
 * | `target`           | follows                       | display    |
 * |--------------------|-------------------------------|------------|
 * | omitted            | the first element child       | `contents` |
 * | `"#list"` / a selector | the first match in this root | `none`     |
 * | `"self"`           | the element itself            | `block`    |
 * | `"page"`           | the page                      | `none`     |
 */
export class WcsScroll extends HTMLElement {
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    ...ScrollCore.wcBindable,
    inputs: [{ name: "target", attribute: "target" }],
    // (`observe` finds the target again: it was rendered, or replaced, after this element was connected)
    commands: [...ScrollCore.wcBindable.commands!, { name: "observe" }],
  };

  static get observedAttributes(): string[] { return ["target"]; }

  private _core: ScrollCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _pending = false;

  constructor() {
    super();
    this._core = new ScrollCore(this);
  }

  get target(): string {
    return this.getAttribute("target") ?? "";
  }

  // (`null` removes the attribute, `undefined` restores the one the element started with: protocol/inputAttribute.ts)
  set target(value: string | null | undefined) {
    reflectAttribute(this, "target", value);
  }

  get left(): number {
    return this._core.left;
  }

  get top(): number {
    return this._core.top;
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Commands ---

  moveTo(left?: number | null, top?: number | null): void {
    this._find();
    this._core.moveTo(left, top);
  }

  moveBy(x?: number | null, y?: number | null): void {
    this._find();
    this._core.moveBy(x, y);
  }

  /** Finds the target now, and follows it. */
  observe(): void {
    this._pending = false;
    const [element, source, display] = this._resolve();
    this.style.display = display;
    if (element) this._core.observe(element, source);
    else this._core.dispose();
  }

  // A command finds the target itself when it is not followed yet, has changed, or is not in the page any more.
  private _find(): void {
    if (this.isConnected && (this._pending || !this._core.element?.isConnected)) this.observe();
  }

  private _resolve(): [element: Element | null, source: EventTarget | undefined, display: string] {
    const { target, ownerDocument: doc } = this;
    if (target === "page") return [doc.scrollingElement ?? doc.documentElement, doc, "none"];
    if (target === "self") return [this, undefined, "block"];
    if (target === "") return [this.firstElementChild, undefined, "contents"];
    let element: Element | null = null;
    try {
      element = (this.getRootNode() as Document | ShadowRoot).querySelector(target);
    } catch { /* never-throw: a selector that cannot be read matches nothing */ }
    // (the page's scrolling element sends no scroll event: the document does)
    return [element, element !== null && element === doc.scrollingElement ? doc : undefined, "none"];
  }

  // --- Lifecycle ---

  // Once, in a microtask, with the inputs as they are then (docs/timing-and-firing-contract.md §23).
  private _schedule(): void {
    if (this._pending) return;
    this._pending = true;
    queueMicrotask(() => {
      if (this._pending && this.isConnected) this.observe();
      this._pending = false;
    });
  }

  attributeChangedCallback(_name: string, before: string | null, after: string | null): void {
    if (before !== after && this.isConnected) this._schedule();
  }

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this._schedule();
    this._connectedCallbackPromise = this._core.ready;
  }

  // (moved by moveBefore(): nothing stops and nothing starts again — docs/timing-and-firing-contract.md §25)
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    this._core.dispose();
  }
}
