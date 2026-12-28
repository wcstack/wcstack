import { IWcBindable, WcsEyedropperData } from "../types.js";
import { EyedropperCore } from "../core/EyedropperCore.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attachCssStates, readDebugStates, wireCssStates } from "../protocol/cssStates.js";

/**
 * `<wcs-eyedropper>` — declarative EyeDropper API primitive.
 *
 * The smallest command-only Shell in the batch (docs/eyedropper-tag-design.md
 * §5), mirroring `<wcs-share>`: no attributes at all. `open()` takes no
 * per-call argument — the `{signal}` option is supplied internally by the
 * Core's own AbortController, never via the command-token surface.
 */
export class WcsEyedropper extends HTMLElement {
  // SSR (§4.4): observe() completes synchronously, but the Shell still exposes
  // connectedCallbackPromise so the state binder can await it uniformly across
  // all IO nodes before snapshotting.
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    ...EyedropperCore.wcBindable,
    inputs: [],
    // Core の commands をそのまま継承（単一情報源）。
    commands: EyedropperCore.wcBindable.commands,
  };

  private _core: EyedropperCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new EyedropperCore(this);
    this._internals = attachCssStates(this);
    wireCssStates(this, this._internals, {
      "wcs-eyedropper:loading-changed":   (d) => ({ loading: d === true }),
      "wcs-eyedropper:cancelled-changed": (d) => ({ cancelled: d === true }),
      "wcs-eyedropper:error":             (d) => ({ error: d != null }),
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

  get value(): WcsEyedropperData | null {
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

  open(): Promise<WcsEyedropperData | null> {
    return this._core.open();
  }

  abort(): void {
    this._core.abort();
  }

  // --- Lifecycle ---

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this.style.display = "none";
    // observe() publishes `supported` (wcs-eyedropper:supported-changed) when it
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
