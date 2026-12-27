import type { IWcBindable } from "../types.js";
import { DEFAULT_THRESHOLD, PointerDragCore } from "../core/PointerDragCore.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { reflectAttribute } from "../protocol/inputAttribute.js";

/**
 * `<wcs-pointer-drag target="#chart" handle=".bar">`: what a pointer drags, and how far, as events (issue #947).
 *
 * | `target`            | drags in                         | display    |
 * |---------------------|----------------------------------|------------|
 * | omitted             | the first element child          | `contents` |
 * | `"#chart"` / a selector | the first match in this root | `none`     |
 * | `"self"`            | the element itself               | `block`    |
 * | `"page"`            | the page                         | `none`     |
 */
export class WcsPointerDrag extends HTMLElement {
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    ...PointerDragCore.wcBindable,
    inputs: [
      { name: "target", attribute: "target" },
      { name: "handle", attribute: "handle" },
      { name: "drop", attribute: "drop" },
      { name: "threshold", attribute: "threshold" },
    ],
  };

  static get observedAttributes(): string[] { return ["target", "handle", "drop", "threshold"]; }

  private _core: PointerDragCore;
  private _internals: ElementInternals | null;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _pending = false;
  private _root: Node | null = null;

  constructor() {
    super();
    this._core = new PointerDragCore(this);
    this._internals = this._initInternals();
    this._wireStates({ "wcs-pointer-drag:dragging-changed": (dragging) => ({ dragging }) });
  }

  // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of wc-bindable (not a bind target); see
  // README "CSS styling with :state()". MUST NOT return the live CustomStateSet.
  get debugStates(): string[] {
    return this._internals ? [...this._internals.states] : [];
  }

  private _initInternals(): ElementInternals | null {
    // never-throw (async-io-node-guidelines.md §3.6): attachInternals is absent in happy-dom / older environments, and
    // pre-125 Chromium rejects non-dashed state names (probed here). Either way only the reflection is off.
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

  // --- Inputs ---
  // (`null` removes the attribute, `undefined` restores the one the element started with: protocol/inputAttribute.ts)

  get target(): string {
    return this.getAttribute("target") ?? "";
  }

  set target(value: string | null | undefined) {
    reflectAttribute(this, "target", value);
  }

  get handle(): string {
    return this.getAttribute("handle") ?? "";
  }

  set handle(value: string | null | undefined) {
    reflectAttribute(this, "handle", value);
  }

  get drop(): string {
    return this.getAttribute("drop") ?? "";
  }

  set drop(value: string | null | undefined) {
    reflectAttribute(this, "drop", value);
  }

  get threshold(): number {
    const value = this.getAttribute("threshold")?.trim() || NaN;
    return Number(value) >= 0 ? Number(value) : DEFAULT_THRESHOLD;
  }

  set threshold(value: number | null | undefined) {
    reflectAttribute(this, "threshold", value);
  }

  // --- Output ---

  get dragging(): boolean {
    return this._core.dragging;
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Command ---

  cancel(): void {
    this._core.cancel();
  }

  // --- The target ---

  private _observe = (): void => {
    this._pending = false;
    const [element, display] = this._resolve();
    this.style.display = display;
    if (element) void this._core.observe(element);
    else this._core.dispose();
  };

  private _resolve(): [element: Element | null, display: string] {
    const { target, ownerDocument: doc } = this;
    if (target === "page") return [doc.scrollingElement ?? doc.documentElement, "none"];
    if (target === "self") return [this, "block"];
    if (target === "") return [this.firstElementChild, "contents"];
    try {
      return [(this.getRootNode() as Document | ShadowRoot).querySelector(target), "none"];
    } catch {
      return [null, "none"]; // never-throw: a selector that cannot be read matches nothing
    }
  }

  // Once, in a microtask, with the inputs as they are then (docs/timing-and-firing-contract.md §23).
  private _schedule(): void {
    if (this._pending) return;
    this._pending = true;
    queueMicrotask(() => {
      if (this._pending && this.isConnected) this._observe();
      this._pending = false;
    });
  }

  // --- Lifecycle ---

  attributeChangedCallback(name: string, before: string | null, after: string | null): void {
    if (before === after) return;
    if (name === "target") {
      if (this.isConnected) this._schedule();
    } else {
      (this._core as unknown as Record<string, unknown>)[name] = this[name as "handle" | "drop" | "threshold"];
    }
  }

  connectedCallback(): void {
    // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
    upgradeProperties(this);
    this._schedule();
    // Every press finds the target again, before it reaches it: it may have been rendered, or replaced, since.
    this._root = this.getRootNode();
    this._root.addEventListener("pointerdown", this._observe, true);
    this._connectedCallbackPromise = this._core.ready;
  }

  // (moved by moveBefore(): nothing stops and nothing starts again — docs/timing-and-firing-contract.md §25)
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    this._root?.removeEventListener("pointerdown", this._observe, true);
    this._root = null;
    this._core.dispose();
  }
}
