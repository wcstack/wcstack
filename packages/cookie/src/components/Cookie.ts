import type { IWcBindable, WcsCookieError, WcsIoErrorInfo } from "../types.js";
import { CookieCore } from "../core/CookieCore.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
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
    this._internals = this._initInternals();
    this._wireStates({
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
    return this._internals ? [...this._internals.states] : [];
  }

  private _initInternals(): ElementInternals | null {
    // never-throw (async-io-node-guidelines.md §3.6): attachInternals is absent
    // in happy-dom / older environments, and pre-125 Chromium rejects
    // non-dashed state names from states.add() (probed and discarded here).
    // Either case silently disables reflection — the component still works,
    // it just doesn't expose :state() selectors.
    try {
      if (typeof this.attachInternals !== "function") return null;
      const internals = this.attachInternals();
      internals.states.add("wcs-probe");
      internals.states.delete("wcs-probe");
      return internals;
    } catch {
      return null;
    }
  }

  private _wireStates(map: Record<string, (detail: any) => Record<string, boolean>>): void {
    if (this._internals === null) return;
    const states = this._internals.states;
    for (const [event, toStates] of Object.entries(map)) {
      this.addEventListener(event, (e) => {
        const debug = this.hasAttribute("debug-states");
        for (const [name, on] of Object.entries(toStates((e as CustomEvent).detail))) {
          try {
            if (on) { states.add(name); } else { states.delete(name); }
          } catch { /* never-throw */ }
          if (debug) this.toggleAttribute(`data-wcs-state-${name}`, on);
        }
      });
    }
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
    // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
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
