import { DefinedMode, DefinedSnapshot, IWcBindable } from "../types.js";
import {
  ICustomElementRegistryAdapter,
  getCustomElementRegistry,
} from "../platform/customElementRegistry.js";

/**
 * Headless custom-element readiness primitive. A thin, framework-agnostic wrapper
 * around `customElements.whenDefined()` exposed through the wc-bindable protocol.
 *
 * Like `@wcstack/permission`, this is a **one-way element → state monitor** with
 * **no commands** (event-token only): there is no imperative action to "define" a
 * tag, only observation of when registration completes. Unlike permission, the
 * underlying signal is **monotonic** — once a tag is defined it never reverts — so
 * the state machine is terminal: it settles once every tag resolves, or once the
 * optional `timeout` elapses.
 *
 * The differentiator from CSS `:not(:defined)` is **timeout-based failure
 * detection**. An autoloader-imported component whose module fails to load leaves
 * `whenDefined` pending forever; CSS can only keep hiding it. Here, the `timeout`
 * moves still-pending tags into `missing`, so a load failure becomes observable
 * state (`missing.length > 0`) that can drive a fallback UI.
 *
 * Six observable properties are all derived from a single `wcs-defined:change`
 * event whose `detail` is the full {@link DefinedSnapshot} (mirroring how
 * PermissionCore exposes granted/denied/… from one event). At every dispatch the
 * invariant `total === count + pending.length + missing.length` holds; `pending`
 * and `missing` partition the not-yet-defined tags, split by the timeout.
 */
export class DefinedCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "defined", event: "wcs-defined:change", semantics: "state", getter: (e: Event) => (e as CustomEvent<DefinedSnapshot>).detail.defined },
      { name: "pending", event: "wcs-defined:change", semantics: "state", getter: (e: Event) => (e as CustomEvent<DefinedSnapshot>).detail.pending },
      { name: "missing", event: "wcs-defined:change", semantics: "state", getter: (e: Event) => (e as CustomEvent<DefinedSnapshot>).detail.missing },
      { name: "count", event: "wcs-defined:change", semantics: "state", getter: (e: Event) => (e as CustomEvent<DefinedSnapshot>).detail.count },
      { name: "total", event: "wcs-defined:change", semantics: "state", getter: (e: Event) => (e as CustomEvent<DefinedSnapshot>).detail.total },
      { name: "error", event: "wcs-defined:change", semantics: "state", getter: (e: Event) => (e as CustomEvent<DefinedSnapshot>).detail.error },
    ],
    // No commands: whenDefined is a pure observer (read-only). See class docs.
    commands: [],
  };

  private _target: EventTarget;

  private _defined: boolean = false;
  private _pending: string[] = [];
  private _missing: string[] = [];
  private _count: number = 0;
  private _total: number = 0;
  private _error: string | null = null;
  private _mode: DefinedMode = "all";

  // Active timeout handle (when `timeout > 0`), kept so dispose() can clear it.
  private _timeoutId: ReturnType<typeof setTimeout> | null = null;

  // True once a watch has been established, reset by dispose(). Guards observe()
  // so a reconnect re-inits while a redundant observe() on a live watch does not.
  private _subscribed: boolean = false;

  // Monotonic id of the current watch. Bumped by every _init() and by dispose().
  // Each in-flight whenDefined()/timeout callback captures the id and bails unless
  // it is still current — so a callback that settles after a dispose(), or after a
  // rapid disconnect→reconnect, never mutates the live state.
  private _gen: number = 0;

  // JSON of the last snapshot actually dispatched, for the same-value guard.
  // Deliberately NOT reset by _init(), so a dispose()→observe() that reproduces an
  // identical state suppresses a redundant re-dispatch.
  private _publishedKey: string | null = null;

  // Resolves once the current watch settles (every tag resolved, or the timeout
  // fired, or the config was empty/invalid). The Shell exposes this as
  // connectedCallbackPromise so SSR can await readiness before snapshotting.
  private _ready: Promise<void> = Promise.resolve();
  private _resolveReady: (() => void) | null = null;

  /**
   * @param tags     Tag names to watch. If supplied, the watch starts immediately
   *                 (headless ergonomics); omit it and drive the first watch via
   *                 {@link observe} (the Shell does this from connectedCallback).
   * @param mode     Aggregation mode: `"all"` (default) or `"any"`.
   * @param timeoutMs Milliseconds before still-pending tags move to `missing`.
   *                 `0` (default) waits forever. Negative/non-finite are not
   *                 normalized here — pass a sane value (the Shell normalizes).
   * @param target   Optional EventTarget that `wcs-defined:change` is dispatched
   *                 on. Defaults to the Core itself. The Shell passes the custom
   *                 element so events bubble from the DOM node; direct (headless)
   *                 users normally leave it undefined and listen on the Core.
   * @param registry Registry to watch. Omit for the global one; the Shell passes
   *                 the registry its own subtree resolves against, so a scoped
   *                 registry gates on the definitions that tree can actually see.
   *                 An explicit `null` means no registry governs the tags.
   */
  constructor(
    tags?: string[],
    mode: DefinedMode = "all",
    timeoutMs: number = 0,
    target?: EventTarget,
    registry?: ICustomElementRegistryAdapter | null,
  ) {
    super();
    this._target = target ?? this;
    // Headless ergonomics: when tags are supplied up front, start watching
    // immediately so observers see real state before the first read. The Shell
    // passes nothing and drives the first watch from connectedCallback via
    // observe(), once the element's attributes resolve.
    if (tags) {
      this._init(tags, mode, timeoutMs, registry);
    }
  }

  get defined(): boolean {
    return this._defined;
  }

  // Arrays are returned as copies so external reads cannot mutate internal state.
  get pending(): string[] {
    return [...this._pending];
  }

  get missing(): string[] {
    return [...this._missing];
  }

  get count(): number {
    return this._count;
  }

  get total(): number {
    return this._total;
  }

  get error(): string | null {
    return this._error;
  }

  /** Resolves once the current (or initial) watch settles. */
  get ready(): Promise<void> {
    return this._ready;
  }

  // --- Public API ---

  /**
   * Start watching `tags` under `mode` with an optional `timeoutMs`. Idempotent
   * while already subscribed — a second call is a no-op that just returns the live
   * `ready`. To switch config mid-life, dispose() first, then observe() again (the
   * Shell does so when tags / mode / timeout change on a connected element). Returns a promise that resolves once the watch settles, for SSR.
   */
  observe(
    tags: string[],
    mode: DefinedMode,
    timeoutMs: number,
    registry?: ICustomElementRegistryAdapter | null,
  ): Promise<void> {
    if (!this._subscribed) {
      this._init(tags, mode, timeoutMs, registry);
    }
    return this._ready;
  }

  /**
   * Stop the current watch: clear the timeout and invalidate any in-flight
   * whenDefined()/timeout callbacks (via the generation counter) so they no longer
   * mutate state. Call from the Shell's `disconnectedCallback`. A later observe()
   * can re-establish the watch. Safe to call when never subscribed.
   */
  dispose(): void {
    this._subscribed = false;
    this._gen++;
    if (this._timeoutId !== null) {
      clearTimeout(this._timeoutId);
      this._timeoutId = null;
    }
    // Settle a still-pending watch as cancelled, so a consumer awaiting `ready`
    // (or the Shell's connectedCallbackPromise) does not hang forever when the
    // element is disposed before every tag resolved. Resolving an already-settled
    // promise is a no-op; null'ing the resolver makes a later dispose() a safe
    // no-op until the next observe() installs a fresh one.
    this._resolveReady?.();
    this._resolveReady = null;
  }

  // --- Internal ---

  private _init(
    tags: string[],
    mode: DefinedMode,
    timeoutMs: number,
    registryArg?: ICustomElementRegistryAdapter | null,
  ): void {
    const registry = typeof registryArg === "undefined"
      ? getCustomElementRegistry()
      : registryArg;
    this._mode = mode;
    this._pending = [];
    this._missing = [];
    this._count = 0;
    this._error = null;
    this._total = tags.length;
    this._subscribed = true;
    const gen = ++this._gen;

    this._ready = new Promise<void>((resolve) => {
      this._resolveReady = resolve;
    });

    // Empty config: surface the misconfiguration deterministically and keep
    // `defined` false (do NOT let count===total === 0===0 read as defined).
    if (tags.length === 0) {
      this._error = "no tags specified";
      this._recompute();
      this._publish();
      this._finishIfDone();
      return;
    }

    // No registry governs these tags (a null-registry subtree that was never
    // handed to registry.initialize()). Nothing there can ever be defined, so
    // report them as `missing` right away rather than leaving them pending: with
    // the default `timeout` of 0 nothing would ever move them, and the gate would
    // wedge instead of failing. Terminal from the start, like an empty config.
    if (registry === null) {
      this._appendError("custom element registry unavailable");
      this._missing.push(...tags);
      this._recompute();
      this._publish();
      this._finishIfDone();
      return;
    }

    for (const tag of tags) {
      // Already registered (e.g. the autoloader defined it before connect): count
      // it synchronously, no listener needed.
      if (registry.get(tag)) {
        this._count++;
        continue;
      }
      this._pending.push(tag);
      // Duplicate tags (e.g. ["x-a", "x-a"]) are intentionally NOT de-duplicated:
      // each occurrence gets its own `pending` entry AND its own whenDefined().then,
      // so a single registration fires the handler once per occurrence and each call
      // splices exactly one entry (indexOf finds the first, leaving the rest) and
      // bumps `count` once. total/count/pending therefore stay consistent and the
      // invariant holds for duplicates. (Tested in "重複タグ名".)
      // whenDefined() resolves when the tag is registered. An invalid name is
      // reported as a rejected promise on current (WHATWG) implementations, but as
      // a *synchronous throw* on some legacy/polyfill implementations. Handle both
      // so the class's never-throw guarantee holds regardless of environment — the
      // bad tag surfaces as `error` + `missing` either way.
      try {
        registry.whenDefined(tag).then(
          () => {
            if (gen !== this._gen) return;
            const pi = this._pending.indexOf(tag);
            if (pi !== -1) {
              this._pending.splice(pi, 1);
            } else {
              // The timeout already moved this tag to `missing`; a late registration
              // promotes it back into the defined count (decision: missing→count).
              // Reaching this branch guarantees the tag is in `missing` today (the
              // timeout is the ONLY path that removes a tag from `pending` without
              // counting it, and it puts the tag in `missing` — mirror of
              // _markInvalid's "always in pending" invariant), so indexOf never
              // returns -1. The `mi !== -1` guard is defensive: a future `tags`
              // mutation that drains `pending` by another route would otherwise make
              // splice(-1, 1) silently delete the LAST element of `missing`. The
              // `mi === -1` (false) branch is unreachable today, hence c8-ignored.
              const mi = this._missing.indexOf(tag);
              /* c8 ignore next */
              if (mi !== -1) {
                this._missing.splice(mi, 1);
              }
            }
            this._count++;
            this._recompute();
            this._publish();
            this._finishIfDone();
          },
          () => {
            if (gen !== this._gen) return;
            // Invalid name (async reject path). The rejection runs as a microtask
            // before any timeout, so the tag is still in `pending` here.
            this._markInvalid(tag);
            this._recompute();
            this._publish();
            this._finishIfDone();
          },
        );
      } catch {
        // Invalid name (synchronous-throw environment). The tag was just pushed to
        // `pending` above; route it through the same missing+error handling. The
        // end-of-loop publish below reflects it, so no per-tag publish is needed.
        this._markInvalid(tag);
      }
    }

    // Armed before the event: a listener that disposes there, or changes what is
    // watched, clears it too (async-io-node-guidelines.md §3.3).
    if (timeoutMs > 0) {
      // No generation guard here: dispose() (the only thing that invalidates this
      // watch) clears this timeout, so a stale-gen callback can never fire. The
      // resolve/reject handlers above DO need the guard — pending promises cannot
      // be cancelled the way a timer can.
      this._timeoutId = setTimeout(() => {
        if (this._pending.length === 0) return;
        this._missing.push(...this._pending);
        this._pending = [];
        this._recompute();
        this._publish();
        this._finishIfDone();
      }, timeoutMs);
    }

    this._recompute();
    this._publish();
    this._finishIfDone();
  }

  // `defined` is the aggregation of `count` against `total` per mode. For `all`,
  // `total > 0` guards the empty config (decision: empty → not defined).
  private _recompute(): void {
    this._defined = this._mode === "any"
      ? this._count >= 1
      : this._total > 0 && this._count === this._total;
  }

  // Record `tag` as undefinable: drop it from `pending` and add it to `missing`
  // with a reason. Shared by the async reject path and the sync-throw fallback.
  // The tag is guaranteed to be in `pending` when this runs — the reject fires
  // before any timeout, and the sync path runs in the same iteration that pushed
  // it — so indexOf never returns -1. The `pi !== -1` guard is defensive against a
  // future code path that could drain `pending` first: splice(-1, 1) would
  // otherwise delete the wrong (last) element rather than no-op. The `pi === -1`
  // (false) branch is unreachable today, hence c8-ignored.
  private _markInvalid(tag: string): void {
    const pi = this._pending.indexOf(tag);
    /* c8 ignore next */
    if (pi !== -1) {
      this._pending.splice(pi, 1);
    }
    this._missing.push(tag);
    this._appendError(`invalid custom element name: ${tag}`);
  }

  private _appendError(message: string): void {
    this._error = this._error ? `${this._error}; ${message}` : message;
  }

  private _snapshot(): DefinedSnapshot {
    return {
      defined: this._defined,
      pending: [...this._pending],
      missing: [...this._missing],
      count: this._count,
      total: this._total,
      error: this._error,
    };
  }

  private _publish(): void {
    const snap = this._snapshot();
    // Same-value guard: suppress a dispatch identical to the last published one.
    // The snapshot has a fixed key order, so its JSON is a stable identity key.
    const key = JSON.stringify(snap);
    if (this._publishedKey === key) return;
    this._publishedKey = key;
    this._target.dispatchEvent(new CustomEvent<DefinedSnapshot>("wcs-defined:change", {
      detail: snap,
      bubbles: true,
    }));
  }

  // Terminal once nothing is pending (all resolved, or the timeout drained them,
  // or the config was empty). Resolving an already-resolved promise is a no-op, so
  // a late promotion after the timeout does not need to re-resolve.
  private _finishIfDone(): void {
    if (this._pending.length === 0) {
      this._resolveReady?.();
    }
  }
}
