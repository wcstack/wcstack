import { STORAGE_EVENTS } from "../events.js";
import { IWcBindable, StorageType, WcsStorageError } from "../types.js";
import { WcsIoErrorInfo } from "./platformCapability.js";
import { deriveStorageErrorInfo, WCS_STORAGE_ERROR_CODE } from "./storageCapabilities.js";

/** What JSON cannot keep, named for the warning; `null` for a value it keeps. */
function unkept(v: unknown): string | null {
  if (v === null || typeof v !== "object") return null;
  if (typeof File !== "undefined" && v instanceof File) return "a File";
  if (typeof Blob !== "undefined" && v instanceof Blob) return "a Blob";
  if (v instanceof Map) return "a Map";
  if (v instanceof Set) return "a Set";
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return "binary data";
  return null;
}

/** Answers in a row (see `_isEndless`) after which the element stops saving them. */
const MAX_ANSWERS = 100;
/** The longest pause (ms) inside one exchange of answers. */
const ROUND = 250;

/** What another tab saved. */
interface Received {
  text: string | null;
  at: number;
  /** Still in the task that brought it. */
  now: boolean;
  answered: boolean;
}

export class StorageCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: STORAGE_EVENTS.valueChanged, semantics: "state", getter: (e: Event) => (e as CustomEvent).detail },
      { name: "loading", event: STORAGE_EVENTS.loadingChanged, semantics: "state" },
      { name: "error", event: STORAGE_EVENTS.error, semantics: "state" },
      // Serializable failure taxonomy (stable code / phase / recoverable), or null.
      // Additive bindable output derived from `error` (invalid-argument / quota-exceeded
      // / not-allowed / storage-error); the existing `error` property/event are unchanged.
      // Fires wcs-storage:error-info-changed. No lane — load/save/remove don't compete.
      { name: "errorInfo", event: STORAGE_EVENTS.errorInfoChanged, semantics: "state" },
    ],
    inputs: [
      { name: "key" },
      { name: "type" },
    ],
    // load / save / remove are synchronous, so none carry the `async` hint. Each requires a `key` (`requires`,
    // wc-bindable 0.11 — a declaration, stable in 1.0): without one it is refused (`[wcs/command-not-ready]`). A binder
    // makes the call whatever it names; the hint is for tooling and diagnostics.
    commands: [
      { name: "load", requires: ["key"] },
      { name: "save", requires: ["key"] },
      { name: "remove", requires: ["key"] },
    ],
  };

  private _target: EventTarget;
  // What the key holds: `undefined` while it holds nothing (5.0 — up to 4.x `null`), `null` once `null` was saved
  // (cleared), until the next load. `undefined` is "no value", so a binder's first sync keeps its seed
  // (wc-bindable producer guidance P1; the `initial: "target"` hint the Shell declares).
  private _value: any = undefined;
  private _loading: boolean = false;
  private _error: any = null;
  private _errorInfo: WcsIoErrorInfo | null = null;
  private _key: string = "";
  /** Whether `[wcs/storage-unserializable]` was said for this element. */
  private _toldUnkept = false;
  /** Whether `[wcs/command-not-ready]` was said in this outage (an operation without a key; a key resets it). */
  private _toldNoKey = false;
  private _type: StorageType = "local";
  /** What another tab saved last. */
  private _received: Received | null = null;
  /** The text of the last answer, its time, and how many came in a row. */
  private _answer: string | null | undefined = undefined;
  private _answeredAt = 0;
  private _answers = 0;
  /** This key's exchange did not end: its answers are no longer saved. */
  private _endless = false;
  private _storageListener: ((e: StorageEvent) => void) | null = null;
  // Generation guard: bumped on dispose(). The cross-tab `storage` listener
  // captures the generation active when startSync() ran; a callback that fires
  // after dispose() (or a teardown→re-setup) has a stale gen and MUST NOT write
  // state to a torn-down element. A boolean flag is insufficient (dispose→observe
  // would let a stale listener slip through).
  private _gen = 0;
  // SSR: storage access is synchronous, so there is no asynchronous probe to
  // await — readiness is immediate.
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  // Lifecycle (§3.5). Storage sync is command-driven (the Shell calls startSync()
  // from connectedCallback), so observe() is an idempotent no-op that resolves
  // once ready; dispose() tears down the cross-tab listener and invalidates any
  // in-flight listener callback.
  observe(): Promise<void> {
    return this._ready;
  }

  dispose(): void {
    this._gen++;
    this.stopSync();
  }

  get value(): any {
    return this._value;
  }

  // Set the current value *without* persisting it. Persistence happens only via
  // save() / remove() / a cross-tab storage event. This setter exists so the
  // Shell (manual mode) can stage a value handed in via a `value` binding and
  // then commit it later with save()/trigger. It mirrors the value to observers
  // through the same `value-changed` event load()/save() use (CSBC: a Core value
  // change is observable), but it deliberately does not touch storage.
  //
  // Same-value writes are skipped to break a potential feedback loop:
  // value-changed → state binding → value setter → value-changed → …
  set value(v: any) {
    if (Object.is(v, this._value)) return;
    this._setValue(v);
  }

  get loading(): boolean {
    return this._loading;
  }

  get error(): any {
    return this._error;
  }

  /**
   * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
   * `recoverable`), or null. Additive wc-bindable property (event
   * `wcs-storage:error-info-changed`), derived from `error`; the existing `error`
   * property/event are unchanged.
   */
  get errorInfo(): WcsIoErrorInfo | null {
    return this._errorInfo;
  }

  get key(): string {
    return this._key;
  }

  set key(value: string) {
    // Defensive normalization for direct Core use (the Shell already passes a
    // string via `getAttribute("storage-key") ?? ""`). Coercing to String keeps a
    // non-string assignment from poisoning the cross-tab `e.key !== _key`
    // comparison; empty keys are still rejected at operation time.
    const key = String(value);
    if (key !== this._key) {
      this._received = null;
      this._answers = 0;
      this._endless = false;
    }
    this._key = key;
    // ready again: an operation refused in the next outage is said again
    if (this._key) this._toldNoKey = false;
  }

  get type(): StorageType {
    return this._type;
  }

  set type(value: StorageType) {
    if (value !== "local" && value !== "session") {
      // never-throw: an invalid type is routed to the error property and the
      // current type is kept (the safe default), rather than throwing out of the
      // setter / setAttribute / connectedCallback.
      this._setError({ operation: "type", message: `Invalid storage type: "${value}". Must be "local" or "session".` });
      return;
    }
    this._type = value;
  }

  private _getStorage(): globalThis.Storage {
    return this._type === "session" ? sessionStorage : localStorage;
  }

  private _setLoading(loading: boolean): void {
    this._loading = loading;
    this._target.dispatchEvent(new CustomEvent(STORAGE_EVENTS.loadingChanged, {
      detail: loading,
      bubbles: true,
    }));
  }

  // `name` is the caught exception's `Error.name` (passed only from the
  // load/save/remove catch blocks); it stays out of the public `error` shape and
  // is used solely to classify errorInfo (quota vs security vs generic). Inline
  // validation errors (invalid type / missing key) pass no name → invalid-argument.
  private _setError(error: any, name?: string): void {
    // Same-value guard (async-io-node-guidelines.md §3.3). `error` is state-ish,
    // so suppressing redundant null→null dispatches (every load/save/remove start
    // clears a usually-already-null error) avoids a spurious error event per
    // successful operation. Reference identity is sufficient: each failure builds
    // a fresh object, and the clear path always passes null.
    if (this._error === error) return;
    this._error = error;
    // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
    // error (or null on clear). Fires before the `error` event so an observer
    // binding both sees the classification first, mirroring the io-node family.
    this._commitErrorInfo(error === null ? null : deriveStorageErrorInfo(error, name));
    this._target.dispatchEvent(new CustomEvent(STORAGE_EVENTS.error, {
      detail: error,
      bubbles: true,
    }));
  }

  // Called only from _setError (which already same-value-guards on the error
  // reference), so errorInfo transitions exactly when error does — no separate
  // guard needed here.
  private _commitErrorInfo(info: WcsIoErrorInfo | null): void {
    this._errorInfo = info;
    this._target.dispatchEvent(new CustomEvent(STORAGE_EVENTS.errorInfoChanged, {
      detail: info,
      bubbles: true,
    }));
  }

  // Wrap a caught storage exception into the documented WcsStorageError shape,
  // tagging it with the failing operation so consumers know which call failed.
  private _toStorageError(operation: WcsStorageError["operation"], e: unknown): WcsStorageError {
    return {
      operation,
      message: e instanceof Error ? e.message : String(e),
    };
  }

  // The caught exception's `Error.name` for errorInfo classification (quota vs
  // security vs generic), or "" for a non-Error throw (→ storage-error). Returning
  // a string (never undefined) keeps a caught exception in the execute phase; only
  // inline validation errors, which pass no name to _setError, become start-phase
  // invalid-argument. Single chokepoint so the ternary is covered in one place.
  private _errName(e: unknown): string {
    return e instanceof Error ? e.name : "";
  }

  private _setValue(value: any): void {
    this._value = value;
    this._target.dispatchEvent(new CustomEvent(STORAGE_EVENTS.valueChanged, {
      detail: value,
      bubbles: true,
    }));
  }

  load(): any {
    if (!this._key) {
      // never-throw: a missing key is routed to the error property and a
      // sanitized null is returned, rather than throwing.
      this._setError({ operation: "load", message: "key is required." });
      this._warnNoKey("load");
      return null;
    }

    this._setLoading(true);
    this._setError(null);

    try {
      const storage = this._getStorage();
      const raw = storage.getItem(this._key);

      if (raw === null) {
        // a key that is not stored: no value (5.0; up to 4.x null, which a binder's first sync wrote over its seed)
        this._setValue(undefined);
      } else {
        try {
          this._setValue(JSON.parse(raw));
        } catch {
          this._setValue(raw);
        }
      }

      this._setLoading(false);
      return this._value;
    } catch (e: any) {
      this._setError(this._toStorageError("load", e), this._errName(e));
      this._setLoading(false);
      return null;
    }
  }

  save(value: any): void {
    if (!this._key) {
      // never-throw: a missing key is routed to the error property instead of
      // throwing. No return value to sanitize (save returns void).
      this._setError({ operation: "save", message: "key is required." });
      this._warnNoKey("save");
      return;
    }

    this._setLoading(true);
    this._setError(null);

    try {
      const storage = this._getStorage();

      if (value === null || value === undefined) {
        if (this._isEndless(null)) return this._refuseAnswer();
        storage.removeItem(this._key);
        // The key holds nothing now. Saving `null` (clearing) keeps `null` as the value, as written; saving
        // `undefined` leaves no value, as a load of the key would (5.0 — up to 4.x both read back null).
        this._setValue(value);
      } else if (typeof value === "string") {
        if (this._isEndless(value)) return this._refuseAnswer();
        storage.setItem(this._key, value);
        this._setValue(value);
      } else {
        let lost: string | null = null;
        const json = JSON.stringify(value, (key, v) => {
          if (lost === null) {
            const what = unkept(v);
            if (what !== null) lost = key === "" ? what : `${what} at "${key}"`;
          }
          return v;
        });
        if (this._isEndless(json)) return this._refuseAnswer();
        storage.setItem(this._key, json);
        this._setValue(value);
        if (lost !== null) this._warnUnkept(lost);
      }

      this._setLoading(false);
    } catch (e: any) {
      this._setError(this._toStorageError("save", e), this._errName(e));
      this._setLoading(false);
    }
  }

  // Two tabs whose pages make different texts of one value answer each other without end: what one saves arrives in
  // the other, whose state takes it in and saves its own, and so on, thousands of times a second (issue #963). Two
  // versions of an app under one key do it, and so does a getter with something new in each text (a random id; a time
  // stamp, until both tabs write the same millisecond) or with merged keys in another order.
  // An *answer* is a save of another text than the one received, made in the task that brought it — or later, the
  // text of the last answer again: a page that updates in a frame or in a task of its own. A page that saves on a
  // timer in both tabs answers nothing. Merging tabs do answer, and end after a few.
  private _isEndless(text: string | null): boolean {
    const received = this._received;
    if (received === null || text === received.text) return false;
    const at = performance.now();
    const again = text === this._answer && at - received.at < ROUND;
    this._answer = text;
    if (!received.now && !again) return false;
    if (!received.answered) {
      received.answered = true;
      this._answers = received.at - this._answeredAt < ROUND ? this._answers + 1 : 1;
    }
    this._answeredAt = at;
    if (this._answers > MAX_ANSWERS && !this._endless) {
      this._endless = true;
      this._warnEndless();
    }
    return this._endless;
  }

  // Not saved: storage keeps what the other tab saved, and the two are quiet. What the page changes after that is
  // saved as before.
  private _refuseAnswer(): void {
    this._setError({
      operation: "save",
      message: `Not saved: another tab keeps replacing what this one saves under "${this._key}".`,
    }, WCS_STORAGE_ERROR_CODE.SaveLoop);
    this._setLoading(false);
  }

  private _warnEndless(): void {
    console.warn(
      `[@wcstack/storage] [wcs/storage-save-loop] Another tab and this one kept replacing what the other saved under ` +
        `"${this._key}", ${MAX_ANSWERS} times in a row. This element no longer saves in answer to another tab (each goes ` +
        "to `error`); what this page changes is still saved. The two pages make different texts of one value: two versions " +
        "of the app under one key (change the key with the shape), or a getter whose text is new each time — a random id, a " +
        "time stamp, merged keys in another order. See \"Persisting a form as one object\" in the README. (Said once per key.)",
      this._target,
    );
  }

  // An operation without a key does nothing, and only a page that binds `error` heard of it. In React and
  // Vue the usual cause is a `key` in the template: both keep it and never hand it to the element
  // (docs/seam-apps.md, fw-inventory). Said once per outage (the I/O command policy,
  // docs/v4-direction-2026-10.md): a key resets it. Once per element was once per page life — a
  // route puts the same element back on every entry, so the next outage went unsaid
  // (docs/seam-apps.md, shift-desk).
  private _warnNoKey(operation: string): void {
    if (this._toldNoKey) return;
    this._toldNoKey = true;
    console.warn(
      `[@wcstack/storage] [wcs/command-not-ready] ${operation}() was refused: there is no key, so nothing is ` +
        "loaded or stored. It goes to `error` too. Give the element a `storage-key` (its property is `storageKey`; a " +
        "StorageCore takes `key`). (Said once until there is a key again.)",
      this._target,
    );
  }

  // JSON keeps none of these: a Blob or File is stored as {}, a Map or Set as {}, binary
  // data as an object of its bytes. Saved without a word, they came back empty after a
  // reload (docs/seam-apps.md, state-field-report: a recorded clip kept in a draft was
  // uploaded as a 15-byte "video"). Said once per element.
  private _warnUnkept(what: string): void {
    if (this._toldUnkept) return;
    this._toldUnkept = true;
    console.warn(
      `[@wcstack/storage] [wcs/storage-unserializable] The value saved under "${this._key}" holds ${what}, ` +
        "which JSON cannot keep: it is stored as {} and comes back empty after a reload. Keep it out of the " +
        "stored value (Blobs and files belong in IndexedDB or on a server). (Said once per element.)",
      this._target,
    );
  }

  remove(): void {
    if (!this._key) {
      // never-throw: a missing key is routed to the error property instead of
      // throwing. No return value to sanitize (remove returns void).
      this._setError({ operation: "remove", message: "key is required." });
      this._warnNoKey("remove");
      return;
    }

    this._setLoading(true);
    this._setError(null);

    try {
      const storage = this._getStorage();
      storage.removeItem(this._key);
      // (no value, as a load of the key would read — 5.0; up to 4.x null)
      this._setValue(undefined);
      this._setLoading(false);
    } catch (e: any) {
      this._setError(this._toStorageError("remove", e), this._errName(e));
      this._setLoading(false);
    }
  }

  startSync(): void {
    if (this._storageListener) return;

    // Capture the generation active when sync starts. A `storage` event that
    // fires after dispose() (which bumps _gen and removes the listener) carries a
    // stale gen and must not write state to a torn-down element. stopSync()
    // already detaches the listener, but the gen guard also covers a queued event
    // delivered between dispose()'s bump and the actual removeEventListener.
    const gen = ++this._gen;

    this._storageListener = (e: StorageEvent) => {
      if (gen !== this._gen) return;
      if (e.key !== this._key) return;
      if (this._type === "session") return;

      // A fresh value arriving from another tab supersedes any stale error from
      // a prior failed load/save/remove. Clearing it here keeps the sync path
      // consistent with load()/save()/remove(), which all reset error to null at
      // the start of a successful operation — otherwise an "error present + fresh
      // value" inconsistency could persist after a cross-tab update.
      this._setError(null);

      const received: Received = { text: e.newValue, at: performance.now(), now: true, answered: false };
      this._received = received;
      if (e.newValue === null) {
        // removed in another tab: no value (5.0; up to 4.x null)
        this._setValue(undefined);
      } else {
        try {
          this._setValue(JSON.parse(e.newValue));
        } catch {
          this._setValue(e.newValue);
        }
      }
      // The end of this task and its microtasks. (Not a timer: a hidden page's run once a second. Posted after the
      // event, so a framework that renders in a message of its own, as React does, comes before it.)
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        received.now = false;
        port1.close();
      };
      port2.postMessage(null);
    };

    globalThis.addEventListener("storage", this._storageListener);
  }

  stopSync(): void {
    if (!this._storageListener) return;
    globalThis.removeEventListener("storage", this._storageListener);
    this._storageListener = null;
  }
}
