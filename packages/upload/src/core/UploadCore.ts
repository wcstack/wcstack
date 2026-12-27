import { IWcBindable } from "../types.js";
import { OperationLane, OperationTicket } from "./operationLane.js";
import {
  PlatformAssessment,
  WcsIoErrorInfo,
  WcsIoErrorPhase,
  assessCapabilities,
  requiredCapabilitiesAvailable,
} from "./platformCapability.js";
import { UPLOAD_CAPABILITIES, WCS_UPLOAD_ERROR_CODE } from "./uploadCapabilities.js";

export interface UploadRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  fieldName?: string;
  /**
   * What is sent: `"multipart"` (default), a `multipart/form-data` form with every file; `"raw"`, the one file itself
   * as the body, which is what a presigned URL takes (S3's PutObject, Active Storage's direct upload — #857). `raw`
   * sends the file's `type` as `Content-Type` (`application/octet-stream` when it has none) unless `headers` has one,
   * and refuses more than one file.
   */
  body?: "multipart" | "raw";
}

/** The refusal of `raw` with several files: one URL, one body. */
export const RAW_TAKES_ONE_FILE = "A raw upload sends one file: its content is the body.";

export class UploadCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "value", event: "wcs-upload:response", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.value },
      { name: "loading", event: "wcs-upload:loading-changed", semantics: "state" },
      { name: "progress", event: "wcs-upload:progress", semantics: "state" },
      { name: "error", event: "wcs-upload:error", semantics: "state" },
      { name: "status", event: "wcs-upload:response", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.status },
      // Serializable failure taxonomy (stable code / phase / recoverable), or null.
      // Additive bindable output; the existing `error` property/event are unchanged.
      // Fires its own `wcs-upload:error-info-changed` event; no getter, so the bound
      // value is the event detail (mirrors `error` / `loading`). An abort() is not a
      // failure — it clears loading without setting error/errorInfo.
      { name: "errorInfo", event: "wcs-upload:error-info-changed", semantics: "state" },
    ],
    inputs: [
      { name: "url" },
      { name: "method" },
      { name: "fieldName" },
      { name: "body" },
    ],
    commands: [
      { name: "upload", async: true },
      { name: "abort" },
    ],
  };

  // Required capability (probed at call time, never at module eval).
  private static readonly REQUIRED_CAPABILITIES = ["web.xhr"] as const;

  private _target: EventTarget;
  private _value: any = null;
  private _loading: boolean = false;
  private _progress: number = 0;
  private _error: any = null;
  private _status: number = 0;
  private _errorInfo: WcsIoErrorInfo | null = null;
  private _xhr: XMLHttpRequest | null = null;
  // The upload being started, until its XHR exists. Its events are synchronous, and a
  // listener may start the next upload, abort or dispose: each takes this away, and the
  // start stops instead of sending files nobody waits for. `ticket` is null until the
  // lane has issued it (while the previous XHR is being aborted).
  private _starting: { ticket: OperationTicket | null } | null = null;
  private _promise: Promise<any> = Promise.resolve(null);
  // Concurrency lane (io-core). `latest`: a new upload supersedes the in-flight one
  // (switchMap). `withSignal: false`: upload uses XMLHttpRequest.abort() rather than
  // an AbortSignal, so the lane owns epoch / commit-guard while abort() below owns
  // the XHR cancellation. dispose() bumps the owner generation and aborts the XHR.
  private _lane = new OperationLane("upload", "latest", { withSignal: false });
  // SSR: no asynchronous probe to await, so readiness is immediate.
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  // Lifecycle (§3.5). Upload is command-driven with no subscription to establish,
  // so observe() is an idempotent no-op that resolves once ready; dispose() bumps
  // the lane's owner generation (invalidating any in-flight upload) and aborts the
  // XHR.
  observe(): Promise<void> {
    return this._ready;
  }

  dispose(): void {
    this._lane.disposeOwner();
    this.abort();
    // The aborted upload's handler can no longer claim its end (the owner generation
    // moved), so it is published here (timing-and-firing-contract §22): a route the
    // element leaves keeps its nodes — bindings included — for the next entry, and
    // state would keep `loading`. `progress` stays where the transfer stopped, as on
    // any abort. (`loading-changed` is not same-value guarded: only a change is sent.)
    if (this._loading) this._setLoading(false);
  }

  get value(): any {
    return this._value;
  }

  get loading(): boolean {
    return this._loading;
  }

  get progress(): number {
    return this._progress;
  }

  get error(): any {
    return this._error;
  }

  get status(): number {
    return this._status;
  }

  get promise(): Promise<any> {
    return this._promise;
  }

  /**
   * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
   * `recoverable` / `capabilityId`), or null. Exposed as an additive wc-bindable
   * property (event `wcs-upload:error-info-changed`); the existing `error`
   * property/event are unchanged. An abort() is not a failure (no errorInfo).
   */
  get errorInfo(): WcsIoErrorInfo | null {
    return this._errorInfo;
  }

  /**
   * Whether the required platform capability (`web.xhr`) is available right now —
   * decided by call-time feature detection, not User-Agent. Core-only, additive.
   */
  get supported(): boolean {
    return requiredCapabilitiesAvailable(this.platformAssessment, UploadCore.REQUIRED_CAPABILITIES);
  }

  /**
   * Full platform assessment (availability / readiness / preconditions), probed at
   * call time. Core-only opt-in dev / sidecar view.
   */
  get platformAssessment(): PlatformAssessment {
    return assessCapabilities(UPLOAD_CAPABILITIES, {
      required: UploadCore.REQUIRED_CAPABILITIES,
      activity: this._loading ? "active" : "inactive",
      lastError: this._errorInfo ?? undefined,
    });
  }

  // CommitGuard (§5.1): external setters / event dispatch only run if the ticket
  // still holds owner generation, is pre-terminal, and is the lane's latest epoch
  // (a superseding upload can invalidate a ticket mid-commit).
  private _commitStep(ticket: OperationTicket, step: () => void): void {
    if (this._lane.canCommit(ticket)) {
      step();
    }
  }

  // --- State setters with event dispatch ---

  private _setLoading(loading: boolean): void {
    this._loading = loading;
    this._target.dispatchEvent(new CustomEvent("wcs-upload:loading-changed", {
      detail: loading,
      bubbles: true,
    }));
  }

  private _setProgress(progress: number): void {
    this._progress = progress;
    this._target.dispatchEvent(new CustomEvent("wcs-upload:progress", {
      detail: progress,
      bubbles: true,
    }));
  }

  // `error` and `errorInfo` are both written before either event, `errorInfo` is told
  // first, and `error` only while it is still the element's: a listener of the first
  // event may have started the next operation, which cleared both by then
  // (async-io-node-guidelines.md §3.3).
  private _setError(error: any, info: WcsIoErrorInfo | null): void {
    // Same-value guard (async-io-node-guidelines.md §3.3). `error` is state-ish,
    // so suppressing redundant null→null dispatches (every upload start clears a
    // usually-already-null error) avoids a spurious wcs-upload:error per
    // successful upload. Reference identity is sufficient: each failure builds a
    // fresh object, and the clear path always passes null.
    const changed = this._error !== error;
    this._error = error;
    this._commitErrorInfo(info);
    if (!changed || this._error !== error) return;
    this._target.dispatchEvent(new CustomEvent("wcs-upload:error", {
      detail: error,
      bubbles: true,
    }));
  }

  // Surface a Shell-originated error (e.g. maxSize / accept validation, which the
  // Core has no knowledge of) on the shared `error` property so `el.error` stays
  // sticky and consistent with Core-originated errors — same error contract as the
  // rest of the @wcstack IO nodes. A later successful upload() clears it via
  // _setError(null). Dispatches wcs-upload:error like any other error transition.
  setError(error: any): void {
    this._setError(error, this._errorInfo);
  }

  private _setResponse(value: any, status: number): void {
    this._value = value;
    this._status = status;
    this._target.dispatchEvent(new CustomEvent("wcs-upload:response", {
      detail: { value, status },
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
    this._target.dispatchEvent(new CustomEvent("wcs-upload:error-info-changed", {
      detail: info,
      bubbles: true,
    }));
  }

  // --- Public API ---

  abort(): void {
    // Abort the current XHR. Its `abort` event handler claims the `aborted` terminal
    // (while the ticket is still latest — abort() runs before a superseding upload's
    // begin()), unifying the loading-release path with success/error/network. When a
    // superseding upload or dispose() has already advanced the epoch/owner gen, the
    // handler's claim fails and it writes nothing (stale-drop).
    const starting = this._starting;
    this._starting = null;
    this._abortXhr();
    // Not sent yet: there is no XHR whose `abort` event would end it. Settled before the
    // event, so the start that is still on the stack writes nothing more.
    if (starting?.ticket && this._lane.claimTerminal(starting.ticket, "aborted")) {
      this._lane.finalize(starting.ticket);
      this._setLoading(false);
    }
  }

  // Taken off the element before it is aborted: the `abort` event fires inside the call,
  // and a listener may put the next upload's XHR in its place.
  private _abortXhr(): void {
    const xhr = this._xhr;
    this._xhr = null;
    xhr?.abort();
  }

  async upload(url: string, files: FileList | File[], options: UploadRequestOptions = {}): Promise<any> {
    // never-throw: 引数バリデーション失敗は例外ではなく error プロパティに流し、
    // サニタイズ値(null)を返す。command-token 経路からの呼び出しが unhandled
    // rejection にならず、「upload() は全終了ケースで resolve」契約とも整合する。
    if (!url) {
      this._fail({ message: "url is required." }, WCS_UPLOAD_ERROR_CODE.InvalidArgument, "start", false, "url is required.");
      return null;
    }
    if (!files || files.length === 0) {
      this._fail({ message: "files are required." }, WCS_UPLOAD_ERROR_CODE.InvalidArgument, "start", false, "files are required.");
      return null;
    }

    if (options.body === "raw" && files.length > 1) {
      this._fail({ message: RAW_TAKES_ONE_FILE }, WCS_UPLOAD_ERROR_CODE.InvalidArgument, "start", false, RAW_TAKES_ONE_FILE);
      return null;
    }

    const p = this._doUpload(url, files, options);
    this._promise = p;
    return p;
  }

  // --- Internal ---

  private _doUpload(url: string, files: FileList | File[], options: UploadRequestOptions): Promise<any> {
    // Probe the required capability just before starting (SSR / very old runtime).
    const assessment = this.platformAssessment;
    if (!requiredCapabilitiesAvailable(assessment, UploadCore.REQUIRED_CAPABILITIES)) {
      const missing = UploadCore.REQUIRED_CAPABILITIES.find((id) => assessment.availability.get(id) !== "available");
      const message = `Required capability "${missing}" is unavailable.`;
      this._fail({ message }, WCS_UPLOAD_ERROR_CODE.CapabilityMissing, "start", false, message, missing);
      return Promise.resolve(null);
    }

    // Abort the previous XHR BEFORE advancing the epoch, so its `abort` handler
    // claims `aborted` while still latest (preserving the loading true→false→true
    // supersede sequence). Then begin() advances the epoch for THIS upload.
    const starting: { ticket: OperationTicket | null } = { ticket: null };
    this._starting = starting;
    this._abortXhr();
    if (this._starting !== starting) return Promise.resolve(null);
    const started = this._lane.begin()!; // `latest` begin never returns null
    const { ticket } = started;
    starting.ticket = ticket;

    this._commitStep(ticket, () => this._setLoading(true));
    this._commitStep(ticket, () => this._setProgress(0));
    this._commitStep(ticket, () => this._setError(null, null));
    if (this._starting !== starting) {
      this._lane.finalize(ticket);
      return Promise.resolve(null);
    }
    this._starting = null;

    const {
      method = "POST",
      headers = {},
      fieldName = "file",
    } = options;

    const raw = options.body === "raw";
    let body: File | FormData = files[0];
    if (!raw) {
      body = new FormData();
      for (let i = 0; i < files.length; i++) {
        body.append(fieldName, files[i]);
      }
    }

    return new Promise<any>((resolve) => {
      const xhr = new XMLHttpRequest();
      this._xhr = xhr;

      xhr.upload.addEventListener("progress", (event: ProgressEvent) => {
        // Guarded: a superseded / disposed upload's late progress writes nothing.
        this._commitStep(ticket, () => {
          if (event.lengthComputable) {
            this._setProgress(Math.round((event.loaded / event.total) * 100));
          }
        });
      });

      xhr.addEventListener("load", () => {
        this._xhr = null;
        if (xhr.status >= 200 && xhr.status < 300) {
          if (!this._lane.claimTerminal(ticket, "success")) { resolve(null); this._lane.finalize(ticket); return; }
          let value: any = xhr.responseText;
          const contentType = xhr.getResponseHeader("Content-Type") || "";
          if (contentType.includes("application/json")) {
            try { value = JSON.parse(xhr.responseText); } catch { /* テキストのまま */ }
          }
          this._commitStep(ticket, () => this._setProgress(100));
          this._commitStep(ticket, () => this._setResponse(value, xhr.status));
          this._commitStep(ticket, () => this._setLoading(false));
          this._lane.finalize(ticket);
          resolve(value);
        } else {
          if (!this._lane.claimTerminal(ticket, "error")) { resolve(null); this._lane.finalize(ticket); return; }
          const error = { status: xhr.status, statusText: xhr.statusText, body: xhr.responseText };
          this._commitStep(ticket, () => {
            this._status = xhr.status; // HTTP error keeps status (no wcs-upload:response — value not reset)
            this._fail(error, WCS_UPLOAD_ERROR_CODE.HttpError, "execute", true, `HTTP ${xhr.status} ${xhr.statusText}`);
          });
          this._commitStep(ticket, () => this._setLoading(false));
          this._lane.finalize(ticket);
          resolve(null);
        }
      });

      xhr.addEventListener("error", () => {
        this._xhr = null;
        if (!this._lane.claimTerminal(ticket, "error")) { resolve(null); this._lane.finalize(ticket); return; }
        const message = "Network error";
        this._commitStep(ticket, () => {
          this._fail({ message }, WCS_UPLOAD_ERROR_CODE.Network, "execute", true, message);
        });
        this._commitStep(ticket, () => this._setLoading(false));
        this._lane.finalize(ticket);
        resolve(null);
      });

      xhr.addEventListener("abort", () => {
        if (this._xhr === xhr) this._xhr = null;
        // abort is a routine cancellation, not a failure: claim the `aborted`
        // terminal and clear loading only (no error/errorInfo). A superseded /
        // disposed ticket fails the claim and drops.
        if (this._lane.claimTerminal(ticket, "aborted")) {
          this._commitStep(ticket, () => this._setLoading(false));
        }
        this._lane.finalize(ticket);
        resolve(null);
      });

      // never-throw (§3.6): a method, URL or header the browser refuses is thrown by the
      // call itself, before anything is sent, and no event of the XHR follows.
      try {
        xhr.open(method, url);

        for (const [name, value] of Object.entries(headers)) {
          xhr.setRequestHeader(name, value);
        }
        if (raw && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
          xhr.setRequestHeader("Content-Type", files[0].type || "application/octet-stream");
        }

        xhr.send(body);
      } catch (e: any) {
        this._xhr = null;
        this._lane.claimTerminal(ticket, "error");
        const message = String(e?.message ?? e);
        this._commitStep(ticket, () => this._fail({ message }, WCS_UPLOAD_ERROR_CODE.InvalidArgument, "start", false, message));
        this._commitStep(ticket, () => this._setLoading(false));
        this._lane.finalize(ticket);
        resolve(null);
      }
    });
  }
}
