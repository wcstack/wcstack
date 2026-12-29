import type { IWcBindable, WcsCookieError, WcsIoErrorInfo } from "../types.js";
import { CookieCore } from "../core/CookieCore.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attachCssStates, readDebugStates, wireCssStates } from "../protocol/cssStates.js";
import { reflectAttribute, reflectBooleanAttribute } from "../protocol/inputAttribute.js";

/**
 * `<wcs-cookie name="XSRF-TOKEN" decode>`: the value of one cookie as state (issue #831), followed as the server or
 * another tab changes it. It reads only: a cookie the page itself writes is `document.cookie`'s, or the server's.
 */
export class WcsCookie extends HTMLElement {
  // SSR (§4.4): observe() completes synchronously, but the Shell still exposes
  // connectedCallbackPromise so SSR (@wcstack/server render.ts) can await it
  // uniformly across all IO nodes before snapshotting the HTML.
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    ...CookieCore.wcBindable,
    inputs: [
      { name: "name", attribute: "name" },
      { name: "decode", attribute: "decode" },
    ],
    commands: CookieCore.wcBindable.commands,
  };

  static get observedAttributes(): string[] { return ["name", "decode"]; }

  private _core: CookieCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new CookieCore(this);
    this._internals = attachCssStates(this);
    wireCssStates(this, this._internals, {
      "wcs-cookie:change": (d) => ({
        supported: d.supported,
        error: d.error !== null,
      }),
    });
  }

  // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
  // wc-bindable (not a bind target); see README "CSS styling with :state()".
  // MUST NOT return the live CustomStateSet (that would let callers write
  // states from outside, defeating the point of :state() being read-only).
  get debugStates(): string[] {
    return readDebugStates(this._internals);
  }

  // --- Attribute accessors ---

  get name(): string {
    return this.getAttribute("name") ?? "";
  }

  // (`null` removes the attribute, `undefined` restores the one the element started with: protocol/inputAttribute.ts)
  set name(value: string | null | undefined) {
    reflectAttribute(this, "name", value);
  }

  get decode(): boolean {
    return this.hasAttribute("decode");
  }

  set decode(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "decode", value);
  }

  // --- Core delegated getters and command ---

  get value(): string | null {
    return this._core.value;
  }

  get supported(): boolean {
    return this._core.supported;
  }

  get error(): WcsCookieError | null {
    return this._core.error;
  }

  get errorInfo(): WcsIoErrorInfo | null {
    return this._core.errorInfo;
  }

  /** Reads the cookie now, and answers its value. */
  read(): string | null {
    return this._core.read();
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Lifecycle ---

  attributeChangedCallback(): void {
    if (this.isConnected) this._observe();
  }

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this.style.display = "none";
    this._observe();
  }

  private _observe(): void {
    this._connectedCallbackPromise = this._core.observe(this.name, { decode: this.decode });
  }

  // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
  // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
  // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    this._core.dispose();
  }
}
