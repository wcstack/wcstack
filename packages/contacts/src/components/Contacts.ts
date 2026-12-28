import { ContactInfo, ContactProperty, ContactsSelectOptions, IWcBindable } from "../types.js";
import { ContactsCore } from "../core/ContactsCore.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attachCssStates, readDebugStates, wireCssStates } from "../protocol/cssStates.js";

/**
 * `<wcs-contacts>` — declarative Contact Picker API primitive.
 *
 * A thin command-only Shell (mirrors `<wcs-share>`): no attributes at all.
 * `select(properties, options)`'s arguments are per-call, not a declarative
 * setting to park on the element ahead of time.
 *
 * **Android Chrome only.** Desktop browsers entirely lack `navigator.contacts`
 * — treat `unsupported` as the default state, not an edge case, in any
 * example or consuming UI (`supported` says it ahead of time).
 */
export class WcsContacts extends HTMLElement {
  // SSR (§4.4): observe() completes synchronously, but the Shell still exposes
  // connectedCallbackPromise so the state binder can await it uniformly across
  // all IO nodes before snapshotting.
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    ...ContactsCore.wcBindable,
    inputs: [],
    // Core の commands をそのまま継承（単一情報源）。
    commands: ContactsCore.wcBindable.commands,
  };

  private _core: ContactsCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new ContactsCore(this);
    this._internals = attachCssStates(this);
    wireCssStates(this, this._internals, {
      "wcs-contacts:loading-changed":   (d) => ({ loading: d === true }),
      "wcs-contacts:cancelled-changed": (d) => ({ cancelled: d === true }),
      "wcs-contacts:error":             (d) => ({ error: d != null }),
    });
  }

  // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
  // wc-bindable (not a bind target); see README "CSS styling with :state()".
  // MUST NOT return the live CustomStateSet (that would let callers write
  // states from outside, defeating the point of :state() being read-only).
  get debugStates(): string[] {
    return readDebugStates(this._internals);
  }

  // --- Core delegated getters ---

  get value(): ContactInfo[] | null {
    return this._core.value;
  }

  get loading(): boolean {
    return this._core.loading;
  }

  get error(): any {
    return this._core.error;
  }

  get cancelled(): boolean {
    return this._core.cancelled;
  }

  get errorInfo(): WcsIoErrorInfo | null {
    return this._core.errorInfo;
  }

  // Probed at call time by the Core (never cached), so a binding that reads it when
  // it attaches gets the right value without waiting for an event.
  get supported(): boolean {
    return this._core.supported;
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Commands ---

  select(properties: ContactProperty[], options?: ContactsSelectOptions): Promise<ContactInfo[] | null> {
    return this._core.select(properties, options);
  }

  // --- Lifecycle ---

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this.style.display = "none";
    // observe() publishes `supported` (wcs-contacts:supported-changed) when it
    // differs from the last value dispatched.
    this._connectedCallbackPromise = this._core.observe();
  }

  // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
  // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
  // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    this._core.dispose();
  }
}
