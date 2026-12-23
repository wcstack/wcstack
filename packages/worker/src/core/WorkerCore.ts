import { IWcBindable, WcsWorkerErrorDetail, WcsWorkerStartOptions } from "../types.js";
import { WcsIoErrorInfo } from "./platformCapability.js";
import { deriveWorkerErrorInfo } from "./workerCapabilities.js";
import { trustAuthoredScriptURL } from "../trustedTypes.js";

/**
 * Headless Dedicated Worker primitive. A thin, framework-agnostic wrapper around
 * the `Worker` API exposed through the wc-bindable protocol.
 *
 * A Worker is a "headless async message-passing resource that owns a child
 * thread" — structurally identical to BroadcastCore (structured-clone payloads,
 * no wire encoding, `post` is a `state → element` command-token and an incoming
 * `message` is an `element → state` event-token) with one extra axis: this Core
 * *owns* the underlying resource, so `start()` / `terminate()` spawn and tear
 * down the thread, mirroring how WebSocketCore owns its socket.
 *
 * Message model is bus-style (fire-and-forget `post`, observe `message`), not
 * RPC: there is no request/response correlation. Payloads ride structured clone
 * with NO JSON round-trip (symmetrical with BroadcastCore, deliberately unlike
 * WebSocketCore). The Core never throws — a spawn failure (bad URL, CSP block,
 * absent `Worker`), a non-cloneable `post` (`DataCloneError`), a `post` with no
 * running worker (`InvalidStateError`), an uncaught worker error, and a
 * `messageerror` all flow through the `error` property.
 */
export class WorkerCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "message", event: "wcs-worker:message", semantics: "event" },
      { name: "error", event: "wcs-worker:error", semantics: "state" },
      // Serializable failure taxonomy (stable code / phase / recoverable), or null.
      // Additive bindable output derived from `error` (name + message); the existing
      // `error` property/event are unchanged. Fires wcs-worker:error-info-changed. No
      // lane — the worker is a command-driven owner, not a concurrent-operation node.
      { name: "errorInfo", event: "wcs-worker:error-info-changed", semantics: "state" },
      { name: "running", event: "wcs-worker:running-changed", semantics: "state" },
    ],
    // `requires` (wc-bindable 0.11, a declaration — stable in 1.0): `post` with no worker running is refused
    // (`[wcs/command-not-ready]`: the message is lost). A binder makes the call whatever it names; the hint is for
    // tooling and diagnostics. The element inherits these commands.
    commands: [
      { name: "start" },
      { name: "post", requires: ["running"] },
      { name: "terminate" },
    ],
  };

  private _target: EventTarget;
  private _worker: Worker | null = null;
  private _message: any = null;
  private _error: WcsWorkerErrorDetail | null = null;
  private _errorInfo: WcsIoErrorInfo | null = null;
  private _running: boolean = false;

  // Spawn configuration, retained so an automatic restart can re-spawn the same
  // script with the same options.
  private _src: string = "";
  private _type: WorkerType = "module";
  private _name: string = "";

  // Restart-on-error bookkeeping (opt-in; bounded like WebSocketCore reconnect).
  // `_restartCount` is CUMULATIVE over the worker's lifetime: it counts every
  // restart since the last start() and is NOT reset by a period of stable
  // operation, so `_maxRestarts` bounds total restarts, not consecutive crashes.
  // It is reset to 0 only by start() (a fresh spawn / src switch).
  private _restartOnError: boolean = false;
  private _maxRestarts: number = Infinity;
  private _restartInterval: number = 0;
  private _restartCount: number = 0;
  private _restartTimer: ReturnType<typeof setTimeout> | null = null;

  // Generation guard (§3.4): bumped on dispose() and captured at restart-timer
  // schedule time. A restart deferred via setTimeout is the Core's only async
  // work; if dispose() runs while it is pending, the stale timer MUST NOT
  // re-spawn a worker on a torn-down element. _clearRestartTimer() already
  // cancels the pending timer from inside the Core, so this guard is
  // defense-in-depth for any path that fires the callback after invalidation.
  private _gen = 0;
  // The spawn in progress (start(), or a restart), from its first event until its worker
  // exists. Events are synchronous: a listener that calls start() replaces it, one that calls
  // terminate() or dispose() clears it, and the spawn stops there instead of leaving a worker
  // nobody holds (async-io-node-guidelines.md §3.3, #953).
  private _starting: object | null = null;
  // SSR (§3.8): a worker is command-driven (spawned on start()), so there is no
  // asynchronous probe to await — readiness is immediate.
  private _ready: Promise<void> = Promise.resolve();

  /**
   * Whether `[wcs/command-not-ready]` was said in this outage: a `post()` refused because the
   * element is not ready loses what it carried, and `error` alone told only a page that binds it.
   * Said once per outage (docs/v4-direction-2026-10.md, the I/O command policy): a worker starting
   * resets it. Once per element was once per page life — a route puts the same element back on
   * every entry, so the next outage's lost message went unsaid (docs/seam-apps.md, shift-desk).
   */
  private _toldNotReady = false;
  /** Whether `[wcs/post-uncloneable]` was said for this element. */
  private _toldUncloneable = false;

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  get ready(): Promise<void> {
    return this._ready;
  }

  // Lifecycle (§3.5). The worker is command-driven (start/post/terminate), so
  // there is no subscription to establish up front: observe() is an idempotent
  // no-op that resolves once ready. dispose() (below) tears down the worker,
  // cancels any pending restart and invalidates in-flight async via _gen.
  observe(): Promise<void> {
    return this._ready;
  }

  get message(): any {
    return this._message;
  }

  get error(): WcsWorkerErrorDetail | null {
    return this._error;
  }

  /**
   * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
   * `recoverable`), or null. Additive wc-bindable property (event
   * `wcs-worker:error-info-changed`), derived from `error`; the existing `error`
   * property/event are unchanged.
   */
  get errorInfo(): WcsIoErrorInfo | null {
    return this._errorInfo;
  }

  get running(): boolean {
    return this._running;
  }

  // --- State setters with event dispatch ---

  // Deliberately NO same-value guard. An incoming message is an event, not
  // idempotent state: the worker posting the same value twice is two distinct
  // occurrences and must re-fire wcs-worker:message each time so a `message:`
  // binding and any `eventToken.message:` subscriber see both.
  private _setMessage(message: any): void {
    this._message = message;
    this._target.dispatchEvent(new CustomEvent("wcs-worker:message", {
      detail: message,
      bubbles: true,
    }));
  }

  // Same-value guard. `error` has no derived state, so suppressing redundant
  // null→null dispatches (e.g. a successful spawn clearing an already-null error)
  // avoids spurious events. Reference identity suffices: each failure builds a
  // fresh object and the clear path always passes null.
  private _setError(error: WcsWorkerErrorDetail | null): void {
    if (this._error === error) return;
    this._error = error;
    // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
    // normalized error (name + message), or null on clear. Fires before the `error`
    // event so an observer binding both sees the classification first, mirroring the
    // io-node family.
    this._commitErrorInfo(error === null ? null : deriveWorkerErrorInfo(error));
    // A listener of that event may have started the next run, which cleared both: `error` is told only while it
    // is still the element's, so a binding never keeps a failure the element no longer has
    // (async-io-node-guidelines.md §3.3).
    if (this._error !== error) return;
    this._target.dispatchEvent(new CustomEvent("wcs-worker:error", {
      detail: error,
      bubbles: true,
    }));
  }

  // Called only from _setError (which already same-value-guards on the error
  // reference), so errorInfo transitions exactly when error does — no separate
  // guard needed here.
  private _commitErrorInfo(info: WcsIoErrorInfo | null): void {
    this._errorInfo = info;
    this._target.dispatchEvent(new CustomEvent("wcs-worker:error-info-changed", {
      detail: info,
      bubbles: true,
    }));
  }

  // No same-value guard needed: every spawn (`start`, restart) goes through
  // `_spawn` (false→true) only after `_terminateWorker` (true→false, guarded by
  // `_worker`), so `running` only ever moves on a real transition.
  private _setRunning(running: boolean): void {
    this._running = running;
    this._target.dispatchEvent(new CustomEvent("wcs-worker:running-changed", {
      detail: running,
      bubbles: true,
    }));
  }

  // --- Public API ---

  /**
   * Spawn the worker from `src`. Any previously-spawned worker is terminated
   * first, so calling `start()` again with a different `src` switches scripts.
   * Idempotent on the same `src` (re-spawning the script we are already running
   * is pure churn) — this also absorbs the custom-element upgrade path where a
   * connected element with a `src` attribute triggers both
   * attributeChangedCallback and connectedCallback, calling start() twice. A
   * consequence of this guard: changing only the options (`type`, `name`,
   * restart-*) while running the same `src` is ignored — call `terminate()`
   * then `start()` to re-spawn with new options. Never throws: a spawn failure
   * surfaces through `error`.
   */
  start(src: string, options: WcsWorkerStartOptions = {}): void {
    if (!src) {
      this._setError({ name: "TypeError", message: "src is required." });
      return;
    }
    if (this._worker && this._src === src) return;

    this._clearRestartTimer();
    const starting = (this._starting = {});
    this._terminateWorker();
    // a listener of `running` going false started another worker, or stopped this start
    if (this._starting !== starting) return;

    this._src = src;
    this._type = options.type ?? "module";
    this._name = options.name ?? "";
    this._restartOnError = options.restartOnError ?? false;
    this._maxRestarts = options.maxRestarts ?? Infinity;
    this._restartInterval = options.restartInterval ?? 0;
    this._restartCount = 0;

    this._setError(null);
    if (this._starting !== starting) return;
    this._spawn();
  }

  /**
   * Post a structured-cloneable value to the worker. The optional `transfer`
   * list moves ownership of `Transferable`s (ArrayBuffer, MessagePort, ...) — the
   * escape hatch the declarative layer cannot express. Never throws: a
   * non-cloneable value surfaces as `DataCloneError` and posting with no running
   * worker surfaces an `InvalidStateError`, both through `error`.
   */
  post(data: any, transfer?: Transferable[]): void {
    if (!this._worker) {
      this._setError({
        name: "InvalidStateError",
        message: "Worker is not running. Call start(src) before post().",
      });
      this._warnNotReady();
      return;
    }
    try {
      if (transfer && transfer.length > 0) {
        this._worker.postMessage(data, transfer);
      } else {
        this._worker.postMessage(data);
      }
    } catch (err) {
      this._setError(this._normalizeError(err));
      this._warnUncloneable(err);
    }
  }

  // A message that cannot be structured-cloned is lost, and only a page that binds `error` heard
  // of it. A framework's reactive proxy is the usual one: Vue's `toRaw()` unwraps one level, so a
  // list of rows rebuilt with `filter` or a spread still holds proxies (docs/seam-apps.md,
  // fw-inventory). Said once per element.
  private _warnUncloneable(err: unknown): void {
    if (this._toldUncloneable || (err as { name?: unknown } | null)?.name !== "DataCloneError") return;
    this._toldUncloneable = true;
    console.warn(
      "[@wcstack/worker] [wcs/post-uncloneable] post() was refused: the message cannot be structured-cloned " +
        "(DataCloneError), so it is lost. It goes to `error` too. A framework's reactive proxy is the usual cause — " +
        "Vue's toRaw() unwraps one level only: pass a deep plain copy (JSON.parse(JSON.stringify(value)), or toRaw " +
        "on each level). (Said once per element.)",
      this._target,
    );
  }

  private _warnNotReady(): void {
    if (this._toldNotReady) return;
    this._toldNotReady = true;
    console.warn(
      "[@wcstack/worker] [wcs/command-not-ready] post() was refused: no worker is running, so the message is lost. " +
        "It goes to `error` too. Give the element a `src` (or call start(src)) first. " +
        "(Said once until a worker starts again.)",
      this._target,
    );
  }

  /** Terminate the worker. Idempotent — a no-op when none is running. */
  terminate(): void {
    this._starting = null;
    this._clearRestartTimer();
    this._terminateWorker();
  }

  /**
   * Tear the Core down for a disconnected Shell: terminate the worker and reset
   * the error shadow (both `error` and its derived `errorInfo`). Only that
   * error/errorInfo clear is silent — it mutates the shadows without dispatching.
   * Terminating a *running* worker still dispatches
   * `wcs-worker:running-changed` (true→false) via `_terminateWorker`, so a
   * dispose on a worker that was live does emit one event on the (now
   * disconnected) element; only a no-op dispose (no worker running) is fully
   * silent.
   *
   * Asymmetry by design: `_message` is deliberately NOT reset. `error` is
   * transient state — a stale error from a previous worker would mislead after a
   * reconnect, so it is cleared. `message` is the last value received (an event
   * payload); it is retained as the Core's last-known datum and is naturally
   * overwritten by the next incoming message.
   */
  dispose(): void {
    // §3.4: invalidate any in-flight async (a pending restart timer) before
    // tearing down, so a stale timer that somehow fires cannot re-spawn.
    this._gen++;
    this._starting = null;
    this._clearRestartTimer();
    const error = this._error;
    this._terminateWorker();
    // Clear the error, with its event (timing-and-firing-contract §22): a route the
    // element leaves keeps its nodes — bindings included — for the next entry, and a
    // reset nobody heard left the old error in state (the respawn's own clear then
    // hit the same-value guard). errorInfo follows `error` through _setError. (Not the error
    // of a start() a listener of the event above made.)
    if (this._error === error) this._setError(null);
  }

  // --- Internal ---

  private _spawn(): void {
    this._starting = null;
    try {
      // `new Worker(url)` は TrustedScriptURL sink。src は作者が書いた属性値なので
      // 共有 identity policy で署名してよい層（docs/csp.md §7）。TT 非対応ブラウザでは
      // 生文字列がそのまま返る。policy 生成に失敗した場合もここは従来どおり進み、
      // 実際の失敗は既存の catch が error / errorInfo に落とす。
      this._worker = new Worker(trustAuthoredScriptURL(this._src), { type: this._type, name: this._name || undefined });
    } catch (err) {
      this._setError(this._normalizeError(err));
      return;
    }
    this._worker.addEventListener("message", this._onMessage);
    this._worker.addEventListener("messageerror", this._onMessageError);
    this._worker.addEventListener("error", this._onError);
    // ready again: a post refused in the next outage is said again
    this._toldNotReady = false;
    this._setRunning(true);
  }

  private _onMessage = (event: MessageEvent): void => {
    this._setMessage(event.data);
  };

  // Fired when the worker posted a value this context cannot deserialize. The
  // event carries no usable payload, so report a synthetic DataError.
  private _onMessageError = (): void => {
    this._setError({
      name: "DataError",
      message: "Failed to deserialize a message received from the worker.",
    });
  };

  // An uncaught error inside the worker script. The worker itself stays alive
  // (the platform does not auto-terminate it), so restart-on-error explicitly
  // re-spawns a fresh worker when enabled and the bound is not exhausted.
  private _onError = (event: ErrorEvent): void => {
    const worker = this._worker;
    this._setError({
      name: "Error",
      message: event.message || "Worker script error.",
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
    // A listener terminated the worker, or started another: there is nothing to restart. (Scheduled
    // anyway, the restart brought back a worker the page had just stopped.)
    if (this._worker !== worker) return;
    if (this._restartOnError && this._restartCount < this._maxRestarts) {
      this._scheduleRestart();
    }
  };

  private _scheduleRestart(): void {
    this._clearRestartTimer();
    const gen = this._gen;
    this._restartTimer = setTimeout(() => {
      // §3.4: a dispose() between scheduling and firing bumps _gen; skip the
      // re-spawn so a torn-down Core does not resurrect a worker.
      if (gen !== this._gen) return;
      this._restartTimer = null;
      this._restartCount++;
      const starting = (this._starting = {});
      this._terminateWorker();
      if (this._starting !== starting) return;
      // Clear the crash error BEFORE re-spawning so a successful restart leaves a
      // consistent running=true / error=null state (an `error` binding must not
      // keep showing the previous script's failure once the fresh worker is live).
      // Order matters: _spawn() re-sets `error` if the new spawn itself fails, so
      // a failed restart still surfaces its own error rather than null.
      this._setError(null);
      if (this._starting !== starting) return;
      this._spawn();
    }, this._restartInterval);
  }

  private _clearRestartTimer(): void {
    if (this._restartTimer !== null) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
  }

  private _terminateWorker(): void {
    if (!this._worker) return;
    this._worker.removeEventListener("message", this._onMessage);
    this._worker.removeEventListener("messageerror", this._onMessageError);
    this._worker.removeEventListener("error", this._onError);
    this._worker.terminate();
    this._worker = null;
    this._setRunning(false);
  }

  private _normalizeError(err: unknown): WcsWorkerErrorDetail {
    if (err instanceof Error) {
      // DOMException is an Error subclass; its `name` (DataCloneError, etc.) is
      // the meaningful discriminator for consumers switching on failure kind.
      return { name: err.name, message: err.message };
    }
    return { name: "Error", message: String(err) };
  }
}
