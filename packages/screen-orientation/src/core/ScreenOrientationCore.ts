import { IWcBindable, OrientationLockType, WcsScreenOrientationSnapshot } from "../types.js";
import { WcsIoErrorInfo } from "./platformCapability.js";
import { deriveScreenOrientationErrorInfo } from "./screenOrientationCapabilities.js";

const UNSUPPORTED_SNAPSHOT: WcsScreenOrientationSnapshot = Object.freeze({
  type: null,
  angle: null,
});

// Shared reference so the same-value guard in `_setError` (§3.3 MUST) actually
// suppresses a redundant redispatch across repeated unsupported lock()/unlock()
// calls. A freshly-allocated `{ message: "unsupported" }` literal at each call
// site would compare unequal to itself by reference and defeat the guard.
const UNSUPPORTED_ERROR: Readonly<{ message: string }> = Object.freeze({ message: "unsupported" });

/**
 * Headless Screen Orientation primitive. A thin, framework-agnostic wrapper
 * around `screen.orientation` exposed through the wc-bindable protocol.
 *
 * Like `@wcstack/network`, monitoring needs no `_gen` generation guard (§6.1):
 * subscribing/unsubscribing to `screen.orientation`'s `change` event is fully
 * synchronous, so there is no asynchronous probe whose stale resolution could
 * race a dispose() (docs/screen-orientation-tag-design.md §6.1).
 *
 * Unlike `network`, this Core is **bidirectional**: it also exposes `lock()`/
 * `unlock()` commands. `lock()` is asynchronous and in-flight, so it needs its
 * own single `_gen` generation guard — independent from (and unrelated to) the
 * synchronous monitoring path (docs/screen-orientation-tag-design.md §6.2).
 * This asymmetry (monitor: no `_gen`; command: `_gen` required) is the
 * defining trait of this node within the IO-node batch.
 */
export class ScreenOrientationCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "type", event: "wcs-orientation:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.type },
      { name: "angle", event: "wcs-orientation:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.angle },
      {
        name: "portrait",
        event: "wcs-orientation:change",
        semantics: "state",
        getter: (e: Event) => (e as CustomEvent).detail.type?.startsWith("portrait") ?? false,
      },
      {
        name: "landscape",
        event: "wcs-orientation:change",
        semantics: "state",
        getter: (e: Event) => (e as CustomEvent).detail.type?.startsWith("landscape") ?? false,
      },
      // never-throw (§3.6, async-io-node-guidelines): lock()/unlock() failures
      // land here instead of rejecting/throwing. Mirrors the `error` property
      // every other bidirectional IO node exposes (FetchCore, GeolocationCore,
      // NotificationCore) so `hidden@error`-style bindings work uniformly.
      { name: "error", event: "wcs-orientation:error", semantics: "state" },
      // Serializable failure taxonomy (stable code / phase / recoverable), or null.
      // Additive bindable output derived from `error` (capability-missing / not-allowed
      // / aborted / orientation-error); the existing `error` property/event are
      // unchanged. Fires wcs-orientation:error-info-changed. No lane — monitoring is a
      // synchronous subscribe and lock()/unlock() are a single command path, not
      // competing operations.
      { name: "errorInfo", event: "wcs-orientation:error-info-changed", semantics: "state" },
      // Whether this page has `screen.orientation` to monitor. It says nothing about
      // `lock()` (which is known only by trying it). Computed at call time; the event
      // carries the boolean and fires from observe() when it differs from the last
      // value dispatched.
      { name: "supported", event: "wcs-orientation:supported-changed", semantics: "state" },
    ],
    commands: [
      { name: "lock", async: true },
      { name: "unlock" },
    ],
  };

  private _target: EventTarget;
  private _snapshot: WcsScreenOrientationSnapshot = UNSUPPORTED_SNAPSHOT;

  // Sticky by design: unlike `_snapshot` (re-read from the live platform
  // object on every observe()), `_error` is never reset by dispose() or a
  // later observe() — it holds the most recent lock()/unlock() failure across
  // a disconnect/reconnect cycle and is only replaced by the next lock()/
  // unlock() call (success clears it via `_setError(null)`; a new failure
  // overwrites it). There is no "current value" to re-read for a command
  // outcome the way there is for the platform's live type/angle, so nothing
  // to resync on reconnect. This asymmetry with `_snapshot` is intentional
  // and matches the dominant IO-node pattern: GeolocationCore, WakeLockCore,
  // FullscreenCore, ClipboardCore, and NotificationCore all leave their error
  // field untouched in dispose() too.
  private _error: any = null;

  // Additive failure taxonomy, kept strictly in sync with `_error` (derived on
  // every _setError, cleared to null when error clears). Sticky across
  // dispose()/observe() exactly like `_error` — the two transition together.
  private _errorInfo: WcsIoErrorInfo | null = null;

  // `supported` as last dispatched (never the value itself — the getter probes at
  // call time). Starts at false, so observe() announces a page that has the API.
  private _supportedPublished = false;

  // The live ScreenOrientation object the `change` listener is attached to
  // (kept so dispose() can remove it precisely; not read for anything else).
  private _orientation: EventTarget | null = null;

  // True once observe() has attached the live listener (or determined there is
  // nothing to attach to). Guards observe() so a redundant call does not
  // re-subscribe; dispose() resets it so a later observe() resumes cleanly.
  private _subscribed = false;

  // Generation guard for the `lock()`/`unlock()` COMMAND path only (§6.2). This
  // is entirely independent of monitoring (§6.1, which needs no `_gen` at all
  // because subscribing to `change` is fully synchronous). `lock()` is
  // asynchronous and in-flight: an old `lock()` call resolving after a newer
  // `lock()`/`unlock()` call (or a dispose()) must not clobber the state that
  // call already established. Bumped by every lock() start, by unlock(), and
  // by dispose().
  private _gen = 0;

  // SSR (§3.8): no asynchronous probe to await for monitoring — observe()
  // completes synchronously, so readiness is immediate.
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  get type(): WcsScreenOrientationSnapshot["type"] {
    return this._snapshot.type;
  }

  get angle(): number | null {
    return this._snapshot.angle;
  }

  get portrait(): boolean {
    return this._snapshot.type?.startsWith("portrait") ?? false;
  }

  get landscape(): boolean {
    return this._snapshot.type?.startsWith("landscape") ?? false;
  }

  get error(): any {
    return this._error;
  }

  /**
   * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
   * `recoverable`), or null. Additive wc-bindable property (event
   * `wcs-orientation:error-info-changed`), derived from `error`; the existing
   * `error` property/event are unchanged.
   */
  get errorInfo(): WcsIoErrorInfo | null {
    return this._errorInfo;
  }

  /**
   * Whether this page has `screen.orientation` — that is, whether `type` / `angle`
   * can be monitored. Probed at call time (never cached). It does NOT say `lock()`
   * will hold: Safari has no `lock()`, a desktop refuses it, and elsewhere it needs
   * fullscreen — that is known only by trying it (`error` / `errorInfo`). A
   * wc-bindable output (event `wcs-orientation:supported-changed`).
   */
  get supported(): boolean {
    return this._api() !== undefined;
  }

  // Lifecycle (§3.5). Idempotent: a second observe() while already subscribed
  // is a no-op (no double listener, no redundant dispatch). Synchronous overall
  // (no probe to await), so the returned promise is only for API uniformity
  // with other IO nodes.
  observe(): Promise<void> {
    // Subscribed before the events: a listener that disposes there takes this off too.
    if (!this._subscribed) {
      this._subscribed = true;
      const api = this._api();
      if (api) {
        this._orientation = api;
        api.addEventListener("change", this._onChange);
      }
    }
    // `supported` first, so a listener of the snapshot's event below reads it right.
    this._publishSupported();
    if (this._subscribed) this._apply(this._read());
    return this._ready;
  }

  dispose(): void {
    this._subscribed = false;
    if (this._orientation) {
      this._orientation.removeEventListener("change", this._onChange);
      this._orientation = null;
    }
    // Invalidate any in-flight lock() so its resolution bails instead of
    // writing to a torn-down instance (§6.2).
    this._gen++;
  }

  /**
   * Request a specific orientation lock. Best-effort (§5): most desktop
   * browsers reject with `NotSupportedError` outside a mobile / fullscreen
   * context. never-throw (§3.6) — failures land in `error`, never as a
   * rejected promise from the caller's perspective (the returned promise
   * always resolves). Validation is intentionally NOT performed (§4): the
   * value is passed through verbatim and an unrecognized string is left to
   * the browser to reject.
   */
  async lock(orientation: OrientationLockType): Promise<void> {
    const gen = ++this._gen;
    const api = this._api();
    if (!api || typeof api.lock !== "function") {
      // No stale-generation check here: nothing asynchronous has happened yet
      // since `gen` was captured immediately above, so `_gen` cannot have
      // changed underneath this synchronous branch.
      this._setError(UNSUPPORTED_ERROR, "unsupported");
      return;
    }
    try {
      await api.lock(orientation);
      if (gen !== this._gen) return;
      this._setError(null);
    } catch (e: any) {
      if (gen !== this._gen) return;
      this._setError(e, e?.name);
    }
  }

  /**
   * Release a previously requested orientation lock. Synchronous (mirrors the
   * platform API) — no promise to await, no rejection to absorb. Bumps `_gen`
   * so an in-flight `lock()` cannot resolve after this call and overwrite the
   * state unlock() just established (§6.2).
   */
  unlock(): void {
    this._gen++;
    const api = this._api();
    if (!api || typeof api.unlock !== "function") {
      this._setError(UNSUPPORTED_ERROR, "unsupported");
      return;
    }
    try {
      api.unlock();
      this._setError(null);
    } catch (e: any) {
      this._setError(e, e?.name);
    }
  }

  // API resolution is call-time, never cached (§3.7, §7): lets tests
  // install/remove screen.orientation freely and lets an unsupported
  // environment be detected correctly on every observe()/command call.
  private _api(): (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined {
    return typeof screen !== "undefined" && screen.orientation ? screen.orientation : undefined;
  }

  private _read(): WcsScreenOrientationSnapshot {
    const o = this._api();
    if (!o) {
      return UNSUPPORTED_SNAPSHOT;
    }
    return {
      type: typeof o.type === "string" ? o.type : null,
      angle: typeof o.angle === "number" ? o.angle : null,
    };
  }

  private _onChange = (): void => {
    this._apply(this._read());
  };

  // `supported` is probed at call time, so there is no stored value to set: this
  // dispatches the current one when it differs from the last one dispatched
  // (same-value guard). A state binding reads the property when it attaches; the
  // event is for every other listener.
  private _publishSupported(): void {
    const supported = this.supported;
    if (this._supportedPublished === supported) return;
    this._supportedPublished = supported;
    this._target.dispatchEvent(new CustomEvent("wcs-orientation:supported-changed", {
      detail: supported,
      bubbles: true,
    }));
  }

  // Same-value guard (§3.3 MUST) on `error` itself, mirroring FetchCore's
  // `_setError`-adjacent state fields: a repeated `null` (e.g. a second
  // successful lock()) must not redispatch. `unsupported` (§7) is reported the
  // same way as any other lock()/unlock() failure — there is no dedicated
  // unsupported state, only `error`. This guard is a `===` reference check, so
  // repeated unsupported calls only stay deduped because both call sites pass
  // the shared `UNSUPPORTED_ERROR` constant rather than a fresh object literal.
  //
  // `name` is the discriminator for the additive `errorInfo` taxonomy only (it
  // stays out of the public `error` shape): the synthetic UNSUPPORTED_ERROR has
  // no `.name`, so the unsupported call sites pass an explicit `"unsupported"`
  // hint (storage-style — avoids coupling to `error.message`), while the caught
  // paths pass `Error.name`. `null` clears (no name).
  private _setError(error: any, name?: string): void {
    if (this._error === error) return;
    this._error = error;
    // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
    // discriminator (or null on clear). Fires before the `error` event so an
    // observer binding both sees the classification first, mirroring the io-node
    // family.
    this._commitErrorInfo(error === null ? null : deriveScreenOrientationErrorInfo(name, this._errorInfoMessage(error)));
    // A listener of that event may have issued the next command: `error` is told only
    // while it is still the element's (async-io-node-guidelines.md §3.3).
    if (this._error !== error) return;
    this._target.dispatchEvent(new CustomEvent("wcs-orientation:error", {
      detail: error,
      bubbles: true,
    }));
  }

  // Extract a serializable string message for `errorInfo` WITHOUT normalizing the
  // public `error` shape (which keeps the raw rejection value verbatim). A caught
  // value with a non-string `.message` — or a non-conformant nullish/non-object
  // rejection such as `Promise.reject(undefined)` — falls back to `String(error)`
  // so it still classifies instead of throwing out of lock()/unlock()
  // (never-throw §3.6). UNSUPPORTED_ERROR and real DOMException rejections already
  // carry a string message and take the fast path.
  private _errorInfoMessage(error: any): string {
    return typeof error?.message === "string" ? error.message : String(error);
  }

  // Called only from _setError (which already same-value-guards on the error
  // reference), so errorInfo transitions exactly when error does — no separate
  // guard needed here.
  private _commitErrorInfo(info: WcsIoErrorInfo | null): void {
    this._errorInfo = info;
    this._target.dispatchEvent(new CustomEvent("wcs-orientation:error-info-changed", {
      detail: info,
      bubbles: true,
    }));
  }

  // Same-value guard (§3.3 MUST): the native `change` event already fires only
  // on a real change, but this Core still verifies field-by-field before
  // dispatching — defense in depth against a browser quirk double-firing
  // `change` with identical values.
  private _apply(next: WcsScreenOrientationSnapshot): void {
    const prev = this._snapshot;
    if (prev.type === next.type && prev.angle === next.angle) {
      return;
    }
    this._snapshot = next;
    this._target.dispatchEvent(new CustomEvent("wcs-orientation:change", {
      detail: next,
      bubbles: true,
    }));
  }
}
