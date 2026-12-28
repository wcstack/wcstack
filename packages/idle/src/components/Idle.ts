import { IdleScreenState, IdleUserState, IWcBindable } from "../types.js";
import { IdleCore } from "../core/IdleCore.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attachCssStates, readDebugStates, wireCssStates } from "../protocol/cssStates.js";
import { reflectAttribute } from "../protocol/inputAttribute.js";

/**
 * `<wcs-idle>` — declarative Idle Detection API primitive.
 *
 * Does NOT auto-start on connect (docs/idle-detection-tag-design.md §6): the
 * permission gate sits in front of `start()`, so an unconditional
 * connectedCallback start would be guaranteed to fail before permission is
 * granted. Callers drive `requestPermission()` → `start()` explicitly, e.g.
 * from a click handler.
 *
 * Compose with `<wcs-permission name="idle-detection">` for prompt/granted/
 * denied status — this Shell only exposes the actual idle state.
 */
export class WcsIdle extends HTMLElement {
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    ...IdleCore.wcBindable,
    inputs: [
      { name: "threshold", attribute: "threshold" },
    ],
    // Core の commands をそのまま継承（単一情報源）。
    commands: IdleCore.wcBindable.commands,
  };

  private _core: IdleCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new IdleCore(this);
    this._internals = attachCssStates(this);
    wireCssStates(this, this._internals, {
      "wcs-idle:change": (d) => ({ active: d.userState === "active" }),
      "wcs-idle:error":  (d) => ({ error: d != null }),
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

  /**
   * Minimum idle time (ms) before `userState` becomes `"idle"`. This value is
   * read only at `start()` time — there is no `attributeChangedCallback`
   * (deliberately not declared in `observedAttributes`, mirroring
   * `<wcs-gyroscope>`'s `frequency`), so mutating the attribute/property on an
   * already-running session has no effect until the caller `stop()`s and
   * `start()`s again.
   */
  get threshold(): number {
    const attr = this.getAttribute("threshold");
    // An absent, empty, or whitespace-only attribute all mean "no value
    // supplied" and must fall back to the default — without this check,
    // `Number("")`/`Number("  ")` coerce to `0` (finite), which would slip
    // past the `Number.isFinite` fallback below and silently return `0`
    // instead of the documented 60000ms default.
    if (attr === null || attr.trim() === "") return 60000;
    const n = Number(attr);
    return Number.isFinite(n) ? n : 60000;
  }

  // Never lets setAttribute stringify null / undefined: `null` removes the
  // attribute (the 60000ms default), `undefined` restores the attribute the
  // element started with (wc-bindable producer guidance P1; @wcstack/state,
  // React 19 and a direct assignment deliver it).
  set threshold(value: number | null | undefined) {
    reflectAttribute(this, "threshold", value);
  }

  // --- Core delegated getters ---

  get userState(): IdleUserState | null {
    return this._core.userState;
  }

  get screenState(): IdleScreenState | null {
    return this._core.screenState;
  }

  get active(): boolean {
    return this._core.active;
  }

  get error(): any {
    return this._core.error;
  }

  get errorInfo(): WcsIoErrorInfo | null {
    return this._core.errorInfo;
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Commands (delegated to Core) ---

  requestPermission(): Promise<"granted" | "denied"> {
    return this._core.requestPermission();
  }

  // Anything that is not a number in `threshold`'s place — the event an `on…: $command.x` binding emits
  // first — is not a threshold: a "Start" button wired straight to the token starts with the attribute's.
  start(threshold?: unknown): Promise<void> {
    return this._core.start(typeof threshold === "number" ? threshold : this.threshold);
  }

  stop(): void {
    this._core.stop();
  }

  // --- Lifecycle ---

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this.style.display = "none";
    // No auto-start (§6) — observe() is a synchronous no-op, kept only for
    // API uniformity with other IO nodes' lifecycle.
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
