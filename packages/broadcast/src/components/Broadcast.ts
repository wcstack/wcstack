import { config } from "../config.js";
import { IWcBindable, WcsBroadcastErrorDetail } from "../types.js";
import { BroadcastCore } from "../core/BroadcastCore.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { registerAutoTrigger } from "../autoTrigger.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attachCssStates, readDebugStates, wireCssStates } from "../protocol/cssStates.js";
import { reflectAttribute, reflectBooleanAttribute } from "../protocol/inputAttribute.js";

// Named WcsBroadcast (not `Broadcast`) to match the <wcs-clipboard> WcsClipboard
// / <wcs-ws> WcsWebSocket convention and avoid shadowing any global.
export class WcsBroadcast extends HTMLElement {
  // SSR (§4.4): the channel opens synchronously in connectedCallback, so the
  // Core's observe() resolves immediately; we still expose connectedCallbackPromise
  // so a state binder can uniformly await readiness before snapshotting.
  static hasConnectedCallbackPromise = true;
  static wcBindable: IWcBindable = {
    ...BroadcastCore.wcBindable,
    // Shell-level settable surface. `name` selects the channel; `manual`
    // suppresses auto-open on connect. There is no momentary `post` property:
    // posting needs an argument (the payload), so element actions run via
    // command-token (`command.post: $command.ping`) or the DOM autoTrigger, not
    // a value-derived setter — keeping `post` a plain command keeps the
    // command-token wiring (`command.post:`) readable.
    inputs: [
      { name: "name", attribute: "name" },
      { name: "manual", attribute: "manual" },
    ],
    // Commands are the Core's — no rename needed since the `name` / `manual` attribute
    // accessors do not collide with open/post/close. `post` requires a `name` (`requires`,
    // wc-bindable 0.11 — a declaration, stable in 1.0): the element opens a channel only
    // with one, and a post with no channel open is refused (`[wcs/command-not-ready]`). A
    // name is not all it takes — a `manual` element posts once `open()` has run — but the
    // hint names what must be truthy. The Core's `open(name)` takes the name as an argument,
    // so the Core's `post` requires nothing it declares.
    commands: [
      { name: "open" },
      { name: "post", requires: ["name"] },
      { name: "close" },
    ],
  };
  static get observedAttributes(): string[] { return ["name"]; }

  private _core: BroadcastCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  // connectedCallback ran before (a reconnect defers its open: _scheduleOpen)
  private _everConnected = false;
  // _scheduleOpen's microtask is waiting
  private _openPending = false;
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new BroadcastCore(this);
    this._internals = attachCssStates(this);
    wireCssStates(this, this._internals, {
      "wcs-broadcast:error": (d) => ({ error: d != null }),
    });
  }

  // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
  // wc-bindable (not a bind target); see README "CSS styling with :state()".
  // MUST NOT return the live CustomStateSet (that would let callers write
  // states from outside, defeating the point of :state() being read-only).
  get debugStates(): string[] {
    return readDebugStates(this._internals);
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Attribute accessors ---
  //
  // Input setters never let setAttribute stringify null / undefined (a "null" /
  // "undefined" name would open a channel by that literal name): `null` removes
  // the attribute (the default), `undefined` restores the attribute the element
  // started with (wc-bindable producer guidance P1; @wcstack/state, React 19
  // and a direct assignment deliver it).

  get name(): string {
    return this.getAttribute("name") || "";
  }

  set name(value: string | null | undefined) {
    reflectAttribute(this, "name", value);
  }

  get manual(): boolean {
    return this.hasAttribute("manual");
  }

  set manual(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "manual", value);
  }

  // --- Core delegated getters ---

  get message(): any {
    return this._core.message;
  }

  get error(): WcsBroadcastErrorDetail | null {
    return this._core.error;
  }

  get errorInfo(): WcsIoErrorInfo | null {
    return this._core.errorInfo;
  }

  // --- Commands ---

  open(): void {
    // an explicit open or close takes a reconnect's pending decision
    this._openPending = false;
    if (this.name) {
      this._core.open(this.name);
    }
  }

  post(data: any): void {
    this._core.post(data);
  }

  close(): void {
    this._openPending = false;
    this._core.close();
  }

  // --- Lifecycle ---

  attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void {
    // (a reconnect's open is waiting for its microtask: it opens the name in effect then)
    if (name === "name" && this.isConnected && !this.manual && newValue && !this._openPending) {
      this._core.open(newValue);
    }
  }

  private _scheduleOpen(): void {
    if (this._openPending) return;
    this._openPending = true;
    queueMicrotask(() => {
      if (!this._openPending) return; // an explicit command took the decision meanwhile
      this._openPending = false;
      if (this.isConnected && !this.manual && this.name) {
        this._core.open(this.name);
      }
    });
  }

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this.style.display = "none";
    if (config.autoTrigger) {
      registerAutoTrigger();
    }
    if (!this._everConnected) {
      // The first connect opens at once, so a post in the same task (an announce on mount) is sent.
      this._everConnected = true;
      if (!this.manual && this.name) {
        this._core.open(this.name);
      }
    } else {
      // A reconnect decides in a microtask, with the name then (timing-and-firing-contract §23).
      // @wcstack/router puts the same nodes back on a parameter-only navigation, and the state
      // writes the new route's name in a microtask: opening at once joined the previous channel
      // (docs/seam-apps.md, shift-desk).
      this._scheduleOpen();
    }
    // SSR (§4.4): expose the Core's readiness as connectedCallbackPromise. The
    // channel opens synchronously (or, on a reconnect, in a microtask — command-driven
    // either way), so observe() resolves immediately.
    this._connectedCallbackPromise = this._core.observe();
  }

  // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
  // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
  // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    // Deliberately does NOT call unregisterAutoTrigger(). The autoTrigger click
    // listener is a single process-wide document listener (registerAutoTrigger
    // is idempotent), shared by every <wcs-broadcast> on the page — not owned by
    // this element. Tearing it down when the last element disconnects would
    // break a later-inserted trigger, so it is intentionally left installed for
    // the document's lifetime (one passive listener, negligible cost). This
    // mirrors <wcs-clipboard>, which registers but never unregisters either.
    // unregisterAutoTrigger stays exported purely as a symmetric teardown hook
    // for tests / advanced manual control; the production lifecycle never calls
    // it.
    this._core.dispose();
  }
}
