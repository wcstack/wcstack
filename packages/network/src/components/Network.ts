import { IWcBindable } from "../types.js";
import { NetworkCore } from "../core/NetworkCore.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attachCssStates, readDebugStates, wireCssStates } from "../protocol/cssStates.js";

/**
 * `<wcs-network>` — declarative Network Information API monitor.
 *
 * The smallest Shell in the batch (docs/network-tag-design.md §9): no
 * attributes at all. `navigator.connection` is a single global with nothing to
 * configure, unlike target-based nodes (`intersection`/`resize`) or
 * descriptor-based ones (`permission`).
 */
export class WcsNetwork extends HTMLElement {
  // SSR (§4.4): observe() completes synchronously, but the Shell still exposes
  // connectedCallbackPromise so SSR (@wcstack/server render.ts) can await it
  // uniformly across all IO nodes before snapshotting the HTML. Mirrors
  // WcsPermission.connectedCallbackPromise.
  static hasConnectedCallbackPromise = true;

  static wcBindable: IWcBindable = {
    ...NetworkCore.wcBindable,
    inputs: [],
    // Core の commands をそのまま継承（単一情報源）。permission と同型。
    commands: NetworkCore.wcBindable.commands,
  };

  private _core: NetworkCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new NetworkCore(this);
    this._internals = attachCssStates(this);
    wireCssStates(this, this._internals, {
      "wcs-network:change": (d) => ({
        "save-data": d.saveData === true,
        supported: d.supported === true,
        offline: d.offline === true,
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

  // --- Core delegated getters ---

  get effectiveType(): string | null {
    return this._core.effectiveType;
  }

  get downlink(): number | null {
    return this._core.downlink;
  }

  get rtt(): number | null {
    return this._core.rtt;
  }

  get saveData(): boolean | null {
    return this._core.saveData;
  }

  get supported(): boolean {
    return this._core.supported;
  }

  get offline(): boolean | null {
    return this._core.offline;
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Lifecycle ---

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this.style.display = "none";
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
