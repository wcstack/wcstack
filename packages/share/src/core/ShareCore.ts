import { IWcBindable, WcsShareData } from "../types.js";
import { OperationLane, OperationTicket } from "./operationLane.js";
import {
  PlatformAssessment,
  WcsIoErrorInfo,
  WcsIoErrorPhase,
  assessCapabilities,
  featureUnavailable,
  requiredCapabilitiesAvailable,
} from "./platformCapability.js";
import { SHARE_CAPABILITIES, WCS_SHARE_ERROR_CODE } from "./shareCapabilities.js";

/**
 * Headless Web Share primitive. A thin, framework-agnostic wrapper around
 * `navigator.share(data)` exposed through the wc-bindable protocol.
 *
 * Concurrency is owned by the shared `OperationLane` (io-core) with the `exhaust`
 * policy: a share dialog is a single system-modal surface, so while one share() is
 * in flight a new call is rejected as an idempotent no-op instead of starting a
 * second `navigator.share()`. This replaces the earlier dispose-only `_gen` guard,
 * which relied on the platform rejecting the second call with `InvalidStateError`
 * — but that let the rejected second call reset/overwrite the still-pending first
 * call's `error`/`loading` state. The lane's owner generation still invalidates any
 * in-flight share() on dispose() (a late resolve fails the commit guard).
 *
 * `navigator.share()` accepts no `AbortSignal` and there is no platform mechanism
 * to cancel an in-flight share dialog, so the lane runs with `withSignal: false`.
 */
export class ShareCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "wcs-share:complete", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.value },
      { name: "loading", event: "wcs-share:loading-changed", semantics: "state" },
      { name: "error", event: "wcs-share:error", semantics: "state" },
      { name: "cancelled", event: "wcs-share:cancelled-changed", semantics: "state" },
      // Serializable failure taxonomy (stable code / phase / recoverable), or null.
      // Additive bindable output; the existing `error` property/event are unchanged.
      // Fires its own `wcs-share:error-info-changed` event; no getter, so the bound
      // value is the event detail (mirrors `error` / `loading` / `cancelled`).
      { name: "errorInfo", event: "wcs-share:error-info-changed", semantics: "state" },
      // Whether this page can use the Web Share API (the API is there and no
      // Permissions-Policy / insecure context forbids it). Computed at call time;
      // the event carries the boolean and fires from observe() when it differs from
      // the last value dispatched.
      { name: "supported", event: "wcs-share:supported-changed", semantics: "state" },
    ],
    commands: [
      { name: "share", async: true },
    ],
  };

  // Required capability (probed at call time, never at module eval). `web.share`
  // is the only required API; there is no optional/degraded surface for share.
  private static readonly REQUIRED_CAPABILITIES = ["web.share"] as const;

  private _target: EventTarget;
  private _value: WcsShareData | null = null;
  private _loading: boolean = false;
  private _error: any = null;
  private _cancelled: boolean = false;
  private _errorInfo: WcsIoErrorInfo | null = null;
  // `supported` as last dispatched (never the value itself — the getter probes at
  // call time). Starts at false, so observe() announces a page that can share.
  private _supportedPublished: boolean = false;
  // Concurrency lane (io-core). `exhaust`: only one share dialog at a time — a new
  // begin() while active returns null (idempotent no-op). `withSignal: false`:
  // navigator.share() has no AbortSignal. dispose() bumps the owner generation.
  private _lane = new OperationLane("share", "exhaust", { withSignal: false });
  // SSR (§3.8): no asynchronous probe to await, so readiness is immediate.
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  get value(): WcsShareData | null {
    return this._value;
  }

  get loading(): boolean {
    return this._loading;
  }

  get error(): any {
    return this._error;
  }

  get cancelled(): boolean {
    return this._cancelled;
  }

  /**
   * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
   * `recoverable` / `capabilityId`), or null. Exposed as an additive wc-bindable
   * property (event `wcs-share:error-info-changed`); the existing `error`
   * property/event are unchanged.
   */
  get errorInfo(): WcsIoErrorInfo | null {
    return this._errorInfo;
  }

  /**
   * Whether this page can use the Web Share API right now: `navigator.share` is a
   * function (call-time feature detection, not User-Agent) and neither a
   * Permissions-Policy (`web-share`: the server's header, an `<iframe>` without
   * `allow="web-share"`) nor an insecure context forbids it. It does not say that
   * *this* data can be shared (files: `canShare(data)`), nor that the user will
   * pick a target. A wc-bindable output (event `wcs-share:supported-changed`).
   */
  get supported(): boolean {
    return requiredCapabilitiesAvailable(this.platformAssessment, ShareCore.REQUIRED_CAPABILITIES)
      && featureUnavailable("web-share") === null;
  }

  /**
   * Full platform assessment (availability / readiness / preconditions), probed at
   * call time. Core-only opt-in dev / sidecar view.
   */
  get platformAssessment(): PlatformAssessment {
    return assessCapabilities(SHARE_CAPABILITIES, {
      required: ShareCore.REQUIRED_CAPABILITIES,
      activity: this._loading ? "active" : "inactive",
      lastError: this._errorInfo ?? undefined,
    });
  }

  // Lifecycle (§3.5). Share is command-driven with no subscription to establish,
  // so observe() only publishes `supported` (when it differs from the last value
  // dispatched) and resolves once ready — idempotent; dispose() bumps
  // the lane's owner generation, invalidating any in-flight share() (a late resolve
  // then fails the commit guard). There is nothing to abort or unsubscribe.
  observe(): Promise<void> {
    this._publishSupported();
    return this._ready;
  }

  dispose(): void {
    this._lane.disposeOwner();
    // The operation the lane drops settles nothing any more, so its end is published
    // here (timing-and-firing-contract §22): a route the element leaves keeps its
    // nodes — bindings included — for the next entry, and state would keep `loading`.
    this._setLoading(false);
  }

  // `supported` is probed at call time, so there is no stored value to set: this
  // dispatches the current one when it differs from the last one dispatched
  // (same-value guard). A state binding reads the property when it attaches; the
  // event is for every other listener.
  private _publishSupported(): void {
    const supported = this.supported;
    if (this._supportedPublished === supported) return;
    this._supportedPublished = supported;
    this._target.dispatchEvent(new CustomEvent("wcs-share:supported-changed", {
      detail: supported,
      bubbles: true,
    }));
  }

  // CommitGuard (§5.1): a setter runs only while the ticket is still this element's
  // operation. An event is synchronous, so a listener of the one before may have
  // disposed of the element (async-io-node-guidelines.md §3.3).
  private _commitStep(ticket: OperationTicket, step: () => void): void {
    if (this._lane.canCommit(ticket)) {
      step();
    }
  }

  // The lane is released before the event that says so: a listener of `loading-changed`
  // (false) that calls share() starts it, as it would right after. Released later, the
  // call was refused by an operation the element had just said was over.
  private _end(ticket: OperationTicket): void {
    this._commitStep(ticket, () => {
      this._lane.finalize(ticket);
      this._setLoading(false);
    });
  }

  private _setLoading(loading: boolean): void {
    if (this._loading === loading) return;
    this._loading = loading;
    this._target.dispatchEvent(new CustomEvent("wcs-share:loading-changed", {
      detail: loading,
      bubbles: true,
    }));
  }

  // Deliberately NO same-value guard (unlike error/loading/cancelled below).
  // `value` is a success-completion signal, not idempotent state: it is written
  // only on a successful share(), and wcs-share:complete is the *sole* success
  // notification. Two consecutive successful shares — even with the same `data`
  // object reference, or a data-less share echoing null when value is already
  // null — are two distinct completions and must each re-fire wcs-share:complete
  // so an `$on`/eventToken consumer (and a `value:` binding) sees every success.
  // This matches clipboard `_setRead` / broadcast `_setMessage`, which carve
  // result/event values out of the §3.3 guard for the same reason.
  private _setValue(value: WcsShareData | null): void {
    this._value = value;
    this._target.dispatchEvent(new CustomEvent("wcs-share:complete", {
      detail: { value },
      bubbles: true,
    }));
  }

  // `error` and `errorInfo` are both written before either event, `errorInfo` is told
  // first, and `error` only while it is still the element's: a listener of the first
  // event may have started the next operation, which cleared both by then
  // (async-io-node-guidelines.md §3.3).
  private _setError(error: any, info: WcsIoErrorInfo | null): void {
    const changed = this._error !== error;
    this._error = error;
    this._commitErrorInfo(info);
    if (!changed || this._error !== error) return;
    this._target.dispatchEvent(new CustomEvent("wcs-share:error", {
      detail: error,
      bubbles: true,
    }));
  }

  private _setCancelled(cancelled: boolean): void {
    if (this._cancelled === cancelled) return;
    this._cancelled = cancelled;
    this._target.dispatchEvent(new CustomEvent("wcs-share:cancelled-changed", {
      detail: cancelled,
      bubbles: true,
    }));
  }

  // A failure: `error` with its taxonomy (stable `code` / `phase` / `recoverable`).
  private _fail(error: any, code: string, phase: WcsIoErrorPhase, recoverable: boolean, message: string, capabilityId?: string): void {
    this._setError(error, { code, phase, recoverable, message, ...(capabilityId === undefined ? {} : { capabilityId }) });
  }

  // Called only from `_setError`, which writes the two together. Each failure builds a
  // fresh object (the reference guard passes); the clear path passes null (suppresses a
  // redundant null→null at every start).
  private _commitErrorInfo(info: WcsIoErrorInfo | null): void {
    if (this._errorInfo === info) return;
    this._errorInfo = info;
    this._target.dispatchEvent(new CustomEvent("wcs-share:error-info-changed", {
      detail: info,
      bubbles: true,
    }));
  }

  async share(data?: WcsShareData): Promise<WcsShareData | null> {
    // never-throw + unsupported (§8 / §7.2): probe the required capability at call
    // time. If `web.share` is absent, do NOT start — surface a stable
    // `capability-missing` taxonomy and the existing error message shape.
    const assessment = this.platformAssessment;
    if (!requiredCapabilitiesAvailable(assessment, ShareCore.REQUIRED_CAPABILITIES)) {
      const missing = ShareCore.REQUIRED_CAPABILITIES.find((id) => assessment.availability.get(id) !== "available");
      const message = "Web Share API is not supported in this browser.";
      this._fail({ message }, WCS_SHARE_ERROR_CODE.CapabilityMissing, "start", false, message, missing);
      return null;
    }

    // exhaust: a share dialog is already open → reject this call as an idempotent
    // no-op instead of racing a second navigator.share() (which would reject and
    // corrupt the in-flight call's result). begin() returns null when active.
    const started = this._lane.begin();
    if (started === null) {
      return null;
    }
    const { ticket } = started;

    // Capability probed above → navigator.share is present. Resolve + bind at call
    // time (never cached, §3.7) so tests can install/remove it freely.
    const nav = (globalThis as { navigator?: { share?: (data?: WcsShareData) => Promise<void> } }).navigator!;
    const shareFn = nav.share!.bind(nav);

    // The previous outcome is reset before starting, so a stale cancelled/error/errorInfo
    // does not linger into this call's result (§3).
    this._commitStep(ticket, () => this._setLoading(true));
    this._commitStep(ticket, () => this._setError(null, null));
    this._commitStep(ticket, () => this._setCancelled(false));
    // A listener of those events disposed of the element: open no share dialog for it.
    if (!this._lane.canCommit(ticket)) return null;

    try {
      await shareFn(data);
      // Terminal CAS: a stale (dispose-invalidated) completion loses the claim.
      if (!this._lane.claimTerminal(ticket, "success")) {
        return null;
      }
      // navigator.share() resolves `Promise<void>` — there is no payload to read
      // off the API, so `value` is synthesized as an echo of the caller's `data`,
      // signalling "this share completed successfully" (§4).
      this._setValue(data ?? null);
      this._end(ticket);
      return data ?? null;
    } catch (e: any) {
      const cancelled = e?.name === "AbortError";
      if (!this._lane.claimTerminal(ticket, cancelled ? "aborted" : "error")) {
        return null;
      }
      if (cancelled) {
        // The user dismissed the share sheet — a routine cancellation, not a
        // platform failure. Kept out of `error`/`errorInfo` (§3).
        this._setCancelled(true);
      } else {
        const message = String(e?.message ?? "Share failed.");
        this._fail(e ?? { message }, WCS_SHARE_ERROR_CODE.ShareFailed, "execute", true, message);
      }
      this._end(ticket);
      return null;
    }
  }
}
