import { IWcBindable, OrientationLockType, WcsScreenOrientationSnapshot } from "../types.js";
import { ScreenOrientationCore } from "../core/ScreenOrientationCore.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attachCssStates, readDebugStates, wireCssStates } from "../protocol/cssStates.js";

/**
 * `<wcs-screen-orientation>` — declarative Screen Orientation API monitor +
 * command node.
 *
 * The Shell is as small as `<wcs-network>` (docs/screen-orientation-tag-design.md
 * §3, §10): no attributes at all. `screen.orientation` is a single global with
 * nothing to configure, unlike target-based nodes (`intersection`/`resize`) or
 * descriptor-based ones (`permission`). Unlike `network`, though, this Shell is
 * bidirectional: it also delegates the `lock()`/`unlock()` commands.
 */
export class WcsScreenOrientation extends HTMLElement {
  // SSR (§4.4): observe() completes synchronously, but the Shell still exposes
  // connectedCallbackPromise so the state binder can await it uniformly across
  // all IO nodes before snapshotting.
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    ...ScreenOrientationCore.wcBindable,
    inputs: [],
    // Core の commands をそのまま継承（単一情報源）。network/permission と同型。
    commands: ScreenOrientationCore.wcBindable.commands,
  };

  private _core: ScreenOrientationCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new ScreenOrientationCore(this);
    this._internals = attachCssStates(this);
    wireCssStates(this, this._internals, {
      "wcs-orientation:change": (d) => ({
        portrait: d.type?.startsWith("portrait") ?? false,
        landscape: d.type?.startsWith("landscape") ?? false,
      }),
      "wcs-orientation:error": (d) => ({ error: d != null }),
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

  get type(): WcsScreenOrientationSnapshot["type"] {
    return this._core.type;
  }

  get angle(): number | null {
    return this._core.angle;
  }

  get portrait(): boolean {
    return this._core.portrait;
  }

  get landscape(): boolean {
    return this._core.landscape;
  }

  get error(): any {
    return this._core.error;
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

  // --- Commands (delegated to Core) ---

  lock(orientation: OrientationLockType): Promise<void> {
    return this._core.lock(orientation);
  }

  unlock(): void {
    this._core.unlock();
  }

  // --- Lifecycle ---

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this.style.display = "none";
    // observe() publishes `supported` (wcs-orientation:supported-changed) when it
    // differs from the last value dispatched, then the snapshot.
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
