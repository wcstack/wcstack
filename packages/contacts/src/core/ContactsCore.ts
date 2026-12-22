import { ContactInfo, ContactProperty, ContactsSelectOptions, IWcBindable } from "../types.js";
import { OperationLane, OperationTicket } from "./operationLane.js";
import {
  PlatformAssessment,
  WcsIoErrorInfo,
  WcsIoErrorPhase,
  assessCapabilities,
  requiredCapabilitiesAvailable,
} from "./platformCapability.js";
import { CONTACTS_CAPABILITIES, WCS_CONTACTS_ERROR_CODE } from "./contactsCapabilities.js";

// The Contact Picker specification refuses every document that is not top-level
// (`select()` rejects with `InvalidStateError` inside an <iframe>), so a framed page
// cannot use the picker even where `navigator.contacts` exists. Read at call time.
// A throw (a cross-origin parent on some accesses) counts as "not top-level".
function isTopLevelPage(): boolean {
  try {
    const w = (globalThis as { window?: { top?: unknown } }).window;
    return w !== undefined && w.top === w;
  } catch {
    return false;
  }
}

/**
 * Headless Contact Picker primitive. A thin, framework-agnostic wrapper around
 * `navigator.contacts.select(properties, options)` exposed through the
 * wc-bindable protocol.
 *
 * Concurrency is owned by the shared `OperationLane` (io-core) with the `exhaust`
 * policy: the contact picker is a single system-modal surface, so while one
 * select() is in flight a new call is rejected as an idempotent no-op instead of
 * starting a second `navigator.contacts.select()`. This replaces the earlier
 * dispose-only `_gen` guard, which relied on the platform rejecting the second call
 * with `InvalidStateError` — but that let the rejected second call reset/overwrite
 * the still-pending first call's `error`/`loading` state. The lane's owner
 * generation still invalidates any in-flight select() on dispose().
 *
 * The Contact Picker API accepts no `AbortSignal`, so the lane runs with
 * `withSignal: false`. `select()` takes **two** positional arguments
 * (`properties`, `options`) rather than one — the command-token argument
 * pass-through does not special-case argument count, so this requires no protocol
 * change.
 *
 * A picker closed without a choice **resolves with an empty list** — the
 * specification has no `AbortError` for it ("return an empty list"); `select()`
 * rejects only with `InvalidStateError` (not a top-level page, a picker already
 * showing, the picker failed), `SecurityError` (no user activation) and `TypeError`
 * (empty or unsupported properties). So an empty result is the cancellation: it
 * sets `cancelled`, leaves `value` as it was and fires no `wcs-contacts:complete`.
 */
export class ContactsCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "wcs-contacts:complete", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.value },
      { name: "loading", event: "wcs-contacts:loading-changed", semantics: "state" },
      { name: "error", event: "wcs-contacts:error", semantics: "state" },
      { name: "cancelled", event: "wcs-contacts:cancelled-changed", semantics: "state" },
      // Serializable failure taxonomy (stable code / phase / recoverable), or null.
      // Additive bindable output; the existing `error` property/event are unchanged.
      // Fires its own `wcs-contacts:error-info-changed` event; no getter, so the
      // bound value is the event detail (mirrors `error` / `loading` / `cancelled`).
      { name: "errorInfo", event: "wcs-contacts:error-info-changed", semantics: "state" },
      // Whether this page can use the Contact Picker (the API is there and the page
      // is top-level). Computed at call time; the event carries the boolean and
      // fires from observe() when it differs from the last value dispatched.
      { name: "supported", event: "wcs-contacts:supported-changed", semantics: "state" },
    ],
    commands: [
      { name: "select", async: true },
    ],
  };

  // Required capability (probed at call time, never at module eval).
  private static readonly REQUIRED_CAPABILITIES = ["web.contacts"] as const;

  private _target: EventTarget;
  private _value: ContactInfo[] | null = null;
  private _loading: boolean = false;
  private _error: any = null;
  private _cancelled: boolean = false;
  private _errorInfo: WcsIoErrorInfo | null = null;
  // `supported` as last dispatched (never the value itself — the getter probes at
  // call time). Starts at false, so observe() announces a page that can pick.
  private _supportedPublished: boolean = false;
  // Concurrency lane (io-core). `exhaust`: only one picker at a time — a new begin()
  // while active returns null (idempotent no-op). `withSignal: false`:
  // navigator.contacts.select() has no AbortSignal. dispose() bumps the owner gen.
  private _lane = new OperationLane("contacts", "exhaust", { withSignal: false });
  // SSR (§3.8): no asynchronous probe to await, so readiness is immediate.
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  get value(): ContactInfo[] | null {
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
   * property (event `wcs-contacts:error-info-changed`); the existing `error`
   * property/event are unchanged.
   */
  get errorInfo(): WcsIoErrorInfo | null {
    return this._errorInfo;
  }

  /**
   * Whether this page can use the Contact Picker right now:
   * `navigator.contacts.select` is a function (call-time feature detection, not
   * User-Agent) **and** the page is top-level — the specification refuses frames, so
   * inside an `<iframe>` this is false although the API is there (`select()` itself
   * still asks the browser, which answers `InvalidStateError`). It does not say the
   * user will pick anyone. A wc-bindable output (event
   * `wcs-contacts:supported-changed`).
   */
  get supported(): boolean {
    return requiredCapabilitiesAvailable(this.platformAssessment, ContactsCore.REQUIRED_CAPABILITIES)
      && isTopLevelPage();
  }

  /**
   * Full platform assessment (availability / readiness / preconditions), probed at
   * call time. Core-only opt-in dev / sidecar view.
   */
  get platformAssessment(): PlatformAssessment {
    return assessCapabilities(CONTACTS_CAPABILITIES, {
      required: ContactsCore.REQUIRED_CAPABILITIES,
      activity: this._loading ? "active" : "inactive",
      lastError: this._errorInfo ?? undefined,
    });
  }

  // Lifecycle (§3.5). Select is command-driven with no subscription to establish,
  // so observe() only publishes `supported` (when it differs from the last value
  // dispatched) and resolves once ready — idempotent; dispose() bumps
  // the lane's owner generation, invalidating any in-flight select() (a late
  // resolve then fails the terminal CAS). There is nothing to abort or unsubscribe.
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
    this._target.dispatchEvent(new CustomEvent("wcs-contacts:supported-changed", {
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
  // (false) that calls select() starts it, as it would right after. Released later, the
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
    this._target.dispatchEvent(new CustomEvent("wcs-contacts:loading-changed", {
      detail: loading,
      bubbles: true,
    }));
  }

  private _setValue(value: ContactInfo[] | null): void {
    if (this._value === value) return;
    this._value = value;
    this._target.dispatchEvent(new CustomEvent("wcs-contacts:complete", {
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
    this._target.dispatchEvent(new CustomEvent("wcs-contacts:error", {
      detail: error,
      bubbles: true,
    }));
  }

  private _setCancelled(cancelled: boolean): void {
    if (this._cancelled === cancelled) return;
    this._cancelled = cancelled;
    this._target.dispatchEvent(new CustomEvent("wcs-contacts:cancelled-changed", {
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
    this._target.dispatchEvent(new CustomEvent("wcs-contacts:error-info-changed", {
      detail: info,
      bubbles: true,
    }));
  }

  async select(properties: ContactProperty[], options?: ContactsSelectOptions): Promise<ContactInfo[] | null> {
    // never-throw + unsupported (§7.2): probe the required capability at call time.
    // Desktop browsers entirely lack this API, so this is the common case. If
    // `web.contacts` is absent, do NOT start — surface a stable `capability-missing`
    // taxonomy and the existing error message shape.
    const assessment = this.platformAssessment;
    if (!requiredCapabilitiesAvailable(assessment, ContactsCore.REQUIRED_CAPABILITIES)) {
      const missing = ContactsCore.REQUIRED_CAPABILITIES.find((id) => assessment.availability.get(id) !== "available");
      const message = "Contact Picker API is not supported in this browser.";
      this._fail({ message }, WCS_CONTACTS_ERROR_CODE.CapabilityMissing, "start", false, message, missing);
      return null;
    }

    // exhaust: a picker is already open → reject this call as an idempotent no-op
    // instead of racing a second select() (which would reject and corrupt the
    // in-flight call's result). begin() returns null when active.
    const started = this._lane.begin();
    if (started === null) {
      return null;
    }
    const { ticket } = started;

    // Capability probed above → navigator.contacts.select is present. Resolve + bind
    // at call time (never cached, §3.7) so tests can install/remove it freely.
    const nav = (globalThis as { navigator?: { contacts?: { select?: (properties: ContactProperty[], options?: ContactsSelectOptions) => Promise<ContactInfo[]> } } }).navigator!;
    const selectFn = nav.contacts!.select!.bind(nav.contacts);

    // The previous outcome is reset before starting, so a stale cancelled/error/errorInfo
    // does not linger into this call's result (§3).
    this._commitStep(ticket, () => this._setLoading(true));
    this._commitStep(ticket, () => this._setError(null, null));
    this._commitStep(ticket, () => this._setCancelled(false));
    // A listener of those events disposed of the element: open no picker for it.
    if (!this._lane.canCommit(ticket)) return null;

    try {
      const contacts = await selectFn(properties, options);
      // A picker closed without a choice resolves with an empty list (the
      // specification's cancel: "remove the UI and return an empty list") — there is
      // no rejection to catch for it.
      const closed = Array.isArray(contacts) && contacts.length === 0;
      // Terminal CAS: a stale (dispose-invalidated) completion loses the claim.
      if (!this._lane.claimTerminal(ticket, closed ? "aborted" : "success")) {
        return null;
      }
      if (closed) {
        // A routine cancellation, not a result: `value` keeps what the last pick
        // gave it and no wcs-contacts:complete fires, as on the AbortError path.
        this._setCancelled(true);
        this._end(ticket);
        return null;
      }
      // `multiple` does not change the result shape — even a single selection
      // resolves to a one-element array (docs/contact-picker-tag-design.md §3).
      this._setValue(contacts);
      this._end(ticket);
      return contacts;
    } catch (e: any) {
      const cancelled = e?.name === "AbortError";
      if (!this._lane.claimTerminal(ticket, cancelled ? "aborted" : "error")) {
        return null;
      }
      if (cancelled) {
        // An AbortError rejection is treated as a dismissed picker too — kept from
        // before the empty-list rule above; the specification names no such
        // rejection, so this is for an implementation that has one. A routine
        // cancellation, not a platform failure. Kept out of `error`/`errorInfo`.
        this._setCancelled(true);
      } else {
        const message = String(e?.message ?? "Contact selection failed.");
        this._fail(e ?? { message }, WCS_CONTACTS_ERROR_CODE.SelectFailed, "execute", true, message);
      }
      this._end(ticket);
      return null;
    }
  }
}
