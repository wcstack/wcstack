// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/config-store.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * Shared configuration store helpers (`deepFreeze`, `deepClone`, `createConfigStore`)
 * used by @wcstack packages with `config`, `getConfig()`, and `setConfig()`.
 */
function deepFreeze(obj) {
    if (obj === null || typeof obj !== "object")
        return obj;
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
        deepFreeze(obj[key]);
    }
    return obj;
}
function deepClone(obj) {
    if (obj === null || typeof obj !== "object")
        return obj;
    if (Array.isArray(obj))
        return obj.map((item) => deepClone(item));
    const clone = {};
    for (const key of Object.keys(obj)) {
        clone[key] = deepClone(obj[key]);
    }
    return clone;
}
/**
 * Creates a live mutable config store with cached frozen snapshot reads (`getConfig`)
 * and strict runtime option validation (`setConfig`).
 *
 * Undefined entries are ignored. Unknown options, wrong types (including `null` or
 * array/object mismatch), or unknown/non-string `tagNames` entries throw before
 * mutating any option.
 */
function createConfigStore(initial, label) {
    const _config = initial;
    let frozenConfig = null;
    const invalid = (key) => {
        throw new Error(`${label}: "${key}" is not one of its options, or not of the option's type.`);
    };
    return {
        config: _config,
        getConfig() {
            if (!frozenConfig) {
                frozenConfig = deepFreeze(deepClone(_config));
            }
            return frozenConfig;
        },
        setConfig(partialConfig) {
            const options = _config;
            const tags = _config.tagNames;
            const given = Object.entries(partialConfig).filter(([, value]) => value !== undefined);
            const givenTags = Object.entries(partialConfig.tagNames ?? {}).filter(([, tag]) => tag !== undefined);
            for (const [key, value] of given) {
                const current = options[key];
                if (!Object.hasOwn(options, key) || value === null || typeof value !== typeof current || Array.isArray(value) !== Array.isArray(current)) {
                    invalid(key);
                }
            }
            for (const [name, tag] of givenTags) {
                if (!Object.hasOwn(tags, name) || typeof tag !== "string")
                    invalid(`tagNames.${name}`);
            }
            for (const [key, value] of given) {
                if (key !== "tagNames") {
                    options[key] = value;
                }
            }
            for (const [name, tag] of givenTags)
                tags[name] = tag;
            frozenConfig = null;
        },
    };
}

const store = createConfigStore({
    autoTrigger: true,
    triggerAttribute: "data-raftarget",
    tagNames: {
        raf: "wcs-raf",
    },
}, "[@wcstack/raf] bootstrapRaf");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/raf","version":"5.6.0"};

/**
 * Headless requestAnimationFrame primitive — `TimerCore`'s sibling with the
 * time source swapped from `setInterval` (a period) to rAF (the browser's
 * rendering opportunity). Exposed through the wc-bindable protocol: it streams
 * `tick` (frame counter), `elapsed` (accumulated ACTIVE milliseconds), `dt`
 * (delta to the previous frame) and the `running` / `suspended` pair, and is
 * driven by the `start` / `stop` / `reset` / `pause` / `resume` commands.
 *
 * `tick` / `elapsed` / `dt` are all surfaced via the single `wcs-raf:tick`
 * event (read through getters, mirroring how FetchCore exposes value/status
 * from one `wcs-fetch:response` event).
 *
 * Contracts specific to this node (docs/raf-tag-design.md):
 *
 * - **dt describes continuous running only.** The first frame after `start()`,
 *   `resume()`, or a visibility interruption reports `dt = 0` — a value that
 *   spans an interruption never reaches observers. Like `suspended`, the
 *   visibility boundary is only detected once observe() has subscribed to
 *   `visibilitychange`; a headless setup that skips observe() will see the
 *   raw spanning delta on the first frame after a hidden gap. There is
 *   deliberately NO upper clamp: how to treat a slow frame is the consumer's
 *   domain decision.
 * - **elapsed is Σdt (active time).** Because interruption-spanning deltas are
 *   normalized to 0, summing dt yields exactly the time frames were actually
 *   being delivered — no separate segment bookkeeping is needed, and hidden /
 *   paused periods contribute nothing. Granularity is one frame: between
 *   frames the getter returns the value as of the last tick.
 * - **running / suspended are a desired/actual pair** (the wakelock split): in
 *   a hidden tab the browser delivers no frames at all, so `running` (the
 *   started intent) stays true while `suspended` reports that delivery is
 *   actually stopped. `suspended` is only meaningful after `observe()` has
 *   subscribed to `visibilitychange`; without a document it stays false.
 * - **`suspended` has two causes**: `running && (hidden || reducedGate)`.
 *   The second cause is the opt-in `prefers-reduced-motion` gate
 *   (`reducedMotion === "pause"` while the media query matches —
 *   docs/a11y-design.md §6). It is deliberately NOT a `pause()` reuse:
 *   `_paused` is user intent (cleared by `start()`/`stop()`), and mixing an
 *   environment condition into it would let `resume()` override the OS
 *   setting. Unlike visibility — where the browser itself stops delivering
 *   frames — the reduced gate is enforced by this core: gate ON cancels the
 *   armed frame, gate OFF re-arms with a dt=0 boundary (G3, the same shape
 *   as a visibility interruption).
 * - **No `error` surface.** rAF has no persistent failure mode; on a platform
 *   without it, `start()` is a silent no-op (never-throw, resize precedent).
 */
class RafCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "tick", event: "wcs-raf:tick", semantics: "state", getter: (e) => e.detail.count },
            { name: "elapsed", event: "wcs-raf:tick", semantics: "state", getter: (e) => e.detail.elapsed },
            { name: "dt", event: "wcs-raf:tick", semantics: "state", getter: (e) => e.detail.dt },
            { name: "running", event: "wcs-raf:running-changed", semantics: "state" },
            { name: "suspended", event: "wcs-raf:suspended-changed", semantics: "state" },
        ],
        commands: [
            { name: "start" },
            { name: "stop" },
            { name: "reset" },
            { name: "pause" },
            { name: "resume" },
        ],
    };
    _target;
    _injectedScheduler;
    _handle = null;
    // Lazily-created wrapper around the global rAF pair, cached so the hot
    // frame-reschedule path (_frame, once per delivered frame) does not
    // allocate a new object + closures every call. `request`/`cancel` still
    // dereference `globalThis.requestAnimationFrame` / `cancelAnimationFrame`
    // live on every invocation (they are not snapshotted here), so call-time
    // resolution (§3.7) is unchanged — only the wrapper object itself is
    // reused once the global functions are first found present.
    _globalScheduler = null;
    // Generation guard (§3.4): a monotonic arming counter. Bumped when a run is
    // armed (start()/resume()), when an armed handle is cancelled
    // (_clearHandle()) and on dispose(). _requestFrame() captures the value in
    // each request's closure and drops the frame if it no longer matches the
    // live field when it fires. cancel() is best-effort against a non-compliant
    // scheduler; the captured generation is the guarantee — a stale callback can
    // neither mutate state, dispatch on a torn-down element, nor corrupt a
    // newer run's `_handle` bookkeeping. A live-field comparison (the previous
    // `_runGen` scheme) could not survive a dispose() → start() round trip: the
    // new start() re-synced the pair and let the stale callback through,
    // permanently doubling the frame loop.
    _gen = 0;
    // SSR (§3.8): there is no asynchronous probe, so readiness is immediate.
    _ready = Promise.resolve();
    _tick = 0;
    _dt = 0;
    _elapsed = 0;
    _running = false;
    _suspended = false;
    _paused = false;
    // Timestamp of the previous frame within the current continuous run.
    // `null` means "the next frame starts a run segment": its dt is reported as
    // 0 (the G3 normalization). Cleared at start()/resume() and on every
    // visibilitychange (an interruption boundary).
    _lastTs = null;
    // `_tick` value captured at the start of the current run. `repeat` counts
    // frames *per run*, so the stop condition compares against this baseline
    // rather than the cumulative `_tick` (which only resets on reset()).
    _repeat = 0;
    _runStartTick = 0;
    // The document whose visibility drives `suspended`, subscribed in observe()
    // and released in dispose(). Null before observe() or in non-DOM
    // environments — `suspended` then simply stays false.
    _visibilityDoc = null;
    // The reduced-motion policy ("run" = ignore the preference, the default)
    // and the media query subscribed in observe() / released in dispose().
    // The live `change` subscription is MANDATORY, not an optimization: with a
    // start-time check only, a loop started while reduce is active would sit
    // running=true with no armed frame and no way to ever notice the
    // preference clearing — a permanent wedge (docs/a11y-design.md §6-2).
    _reducedMotion = "run";
    _mql = null;
    // The gate as last applied to the run (see _applyReducedGate).
    _gateClosed = false;
    _injectedMatchMedia;
    constructor(target, scheduler, matchMedia) {
        super();
        this._target = target ?? this;
        this._injectedScheduler = scheduler ?? null;
        this._injectedMatchMedia = matchMedia ?? null;
    }
    get tick() {
        return this._tick;
    }
    get elapsed() {
        return this._elapsed;
    }
    get dt() {
        return this._dt;
    }
    get running() {
        return this._running;
    }
    get suspended() {
        return this._suspended;
    }
    get reducedMotion() {
        return this._reducedMotion;
    }
    set reducedMotion(value) {
        // ポリシー変更はゲート入力の変化（MQL change と同じ扱い）。値の正規化
        // （未知 → "run"）は Shell の担当で、Core は正規化済みの 2 値だけを受ける。
        if (this._reducedMotion === value)
            return;
        this._reducedMotion = value;
        this._applyReducedGate();
    }
    // SSR readiness (§3.8): resolves after the first probe. There is nothing to
    // probe, so this is an already-resolved promise.
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). observe() establishes the one ambient subscription this
    // node has — `visibilitychange`, which drives the `suspended` output and the
    // dt=0 normalization across a hidden period. Idempotent; a no-op without a
    // document (SSR pre-pass, worker). dispose() tears everything down and bumps
    // the generation so a frame already queued cannot fire onto a torn-down
    // element.
    observe() {
        if (this._visibilityDoc === null && typeof document !== "undefined") {
            this._visibilityDoc = document;
            document.addEventListener("visibilitychange", this._onVisibilityChange);
        }
        if (this._mql === null) {
            const matchMedia = this._resolveMatchMedia();
            if (matchMedia !== null) {
                // never-throw（view-transition の ViewTransitionCore と同じ先例）:
                // 変な UA の matchMedia 例外で observe() 全体を殺さない。
                try {
                    const mql = matchMedia("(prefers-reduced-motion: reduce)");
                    mql.addEventListener("change", this._onReducedMotionChange);
                    this._mql = mql;
                }
                catch {
                    this._mql = null;
                }
            }
        }
        // Sync `suspended` and the gate to the states at subscription time: with a
        // start()-before-observe() ordering (headless Core usage) the document may
        // already be hidden, or motion reduced, and waiting for the next change
        // would report suspended=false (and keep an armed frame) until then.
        // Same-value guarded, so the common case dispatches nothing. Told once both
        // are subscribed: a listener that disposes there takes them off too.
        this._applyReducedGate();
        return this._ready;
    }
    dispose() {
        this._gen++;
        // The subscriptions go before the events: a listener that observes again there
        // subscribes anew.
        if (this._visibilityDoc !== null) {
            this._visibilityDoc.removeEventListener("visibilitychange", this._onVisibilityChange);
            this._visibilityDoc = null;
        }
        if (this._mql !== null) {
            this._mql.removeEventListener("change", this._onReducedMotionChange);
            this._mql = null;
            this._gateClosed = false;
        }
        this.stop();
    }
    // --- State setters with event dispatch ---
    _dispatchTick(timestamp) {
        this._target.dispatchEvent(new CustomEvent("wcs-raf:tick", {
            detail: { count: this._tick, elapsed: this._elapsed, dt: this._dt, timestamp },
            bubbles: true,
        }));
    }
    _setRunning(running) {
        if (this._running === running)
            return;
        this._running = running;
        this._tellRunning(running);
    }
    _tellRunning(running) {
        this._target.dispatchEvent(new CustomEvent("wcs-raf:running-changed", {
            detail: running,
            bubbles: true,
        }));
        // `suspended` is derived from (running && hidden), so every running
        // transition re-evaluates it: stop/pause drop a suspension, and a start()
        // inside an already-hidden tab reports it immediately (honestly: no frame
        // will arrive until the tab is visible again).
        this._updateSuspended();
    }
    _setSuspended(suspended) {
        if (this._suspended === suspended)
            return;
        this._suspended = suspended;
        this._target.dispatchEvent(new CustomEvent("wcs-raf:suspended-changed", {
            detail: suspended,
            bubbles: true,
        }));
    }
    _updateSuspended() {
        // suspended の 2 原因: visibility と reduced-motion ゲート（クラスコメント参照）
        const hidden = this._visibilityDoc !== null && this._visibilityDoc.visibilityState === "hidden";
        this._setSuspended(this._running && (hidden || this._reducedGate()));
    }
    // The reduced gate is active only when the author opted in ("pause") AND
    // the subscribed media query currently matches. Before observe() — or
    // without matchMedia — there is no subscription and the gate stays open.
    _reducedGate() {
        return this._reducedMotion === "pause" && this._mql !== null && this._mql.matches;
    }
    _onReducedMotionChange = () => {
        this._applyReducedGate();
    };
    // Reflect the current gate value into the run state. Unlike visibility —
    // where the browser itself stops delivering frames and the armed handle can
    // stay put — the reduced gate is enforced here: ON cancels the armed frame
    // (through _clearHandle, so the generation guard also invalidates an
    // in-flight callback), OFF re-arms exactly one loop with a dt=0 interruption
    // boundary (G3). The `_handle === null` check keeps a redundant change event
    // from stacking a second loop; the re-arm is a no-op while paused-by-user
    // (`_running` false) or already armed.
    //
    // Opening is an edge of the gate, not a missing handle: inside a frame the
    // handle is null too, and an observe() called there interrupts nothing.
    _applyReducedGate() {
        const opened = this._gateClosed && !this._reducedGate();
        this._gateClosed = this._reducedGate();
        if (this._running) {
            if (this._gateClosed) {
                this._clearHandle();
            }
            else if (opened && this._handle === null) {
                this._lastTs = null;
                const scheduler = this._resolveScheduler();
                if (scheduler !== null) {
                    this._requestFrame(scheduler);
                }
            }
        }
        this._updateSuspended();
    }
    // --- Public API ---
    start(options = {}) {
        // Idempotent while running: a redundant start() must not stack a second
        // frame loop (which would double the tick rate). Reconfiguring an active
        // run is done via stop() + start().
        if (this._running)
            return;
        // Resolve the platform API at call time (§3.7). Absent rAF (SSR pre-pass,
        // worker) makes start() a silent no-op — never-throw, and this node has no
        // error surface by design.
        const scheduler = this._resolveScheduler();
        if (scheduler === null)
            return;
        // start() begins a fresh run, so clear any lingering pause from a prior
        // pause()-without-resume(). Without this, the loop would run while _paused
        // stayed true, leaving pause() a no-op and letting resume() overwrite the
        // live handle (leak + double fire).
        this._paused = false;
        // `repeat` is per-run intent, NOT persistent configuration: every start()
        // re-establishes it from the options, defaulting to "unlimited" when
        // omitted. This keeps a bare start() after a bounded run from silently
        // inheriting the old bounds.
        this._repeat = (typeof options.repeat === "number" && options.repeat > 0) ? options.repeat : 0;
        // New arming generation (§3.4): invalidates any callback still in flight
        // from a previous run (e.g. one whose cancel() a non-compliant scheduler
        // ignored). Bumped BEFORE the running-changed dispatch below, so that a
        // re-entrant restart from a listener arms with the newest generation —
        // the re-entrancy guard then keeps this outer call from arming (and
        // bumping) on top of it.
        this._gen++;
        this._setRunning(true);
        // Baseline this run's per-run repeat counting (set after _setRunning so a
        // re-start of a completed bounded run fires the full N frames again).
        this._runStartTick = this._tick;
        // G3: the first frame of a run reports dt = 0.
        this._lastTs = null;
        // Re-entrancy guard: _setRunning(true) just dispatched running-changed
        // synchronously, and a listener may have changed the world from inside it.
        // - `!_running`: the listener called stop()/pause()/dispose(). Without
        //   this check a "ghost" frame would still be scheduled for an
        //   already-stopped run — it would either tick once while running stays
        //   false, or leave an uncancellable handle behind.
        // - `_handle !== null`: the listener restarted the loop itself
        //   (stop()→start()); the inner start() already armed the new run, and
        //   requesting again here would overwrite `_handle` (losing the inner
        //   handle, never cancelled) and stack a permanent second frame loop.
        //   On the normal path `_handle` is always null here — every transition
        //   to `_running === false` clears it — so non-null can only mean a
        //   re-entrant listener already scheduled the run for us.
        if (!this._running || this._handle !== null)
            return;
        // reduce ゲート中の start(): running=true / suspended=true のまま非アーム。
        // ゲート解除は MQL change → _applyReducedGate() が再アームする（§6-2）。
        if (this._reducedGate())
            return;
        this._requestFrame(scheduler);
    }
    stop() {
        this._clearHandle();
        this._paused = false;
        this._setRunning(false);
    }
    reset() {
        this._clearHandle();
        this._paused = false;
        this._tick = 0;
        this._elapsed = 0;
        this._dt = 0;
        this._lastTs = null;
        this._setRunning(false);
        // Notify observers that the counter/elapsed/dt have returned to zero. The
        // notification is not a frame, so `timestamp` is 0 (see WcsRafTickDetail).
        this._dispatchTick(0);
    }
    pause() {
        // Pause only a live loop; a no-op otherwise so it composes safely with the
        // declarative lifecycle. Unlike stop(), it records `_paused` so resume()
        // can tell an intentional pause from a full stop. No elapsed bookkeeping
        // is needed: elapsed is Σdt, and the resume boundary's dt is 0.
        if (!this._running || this._paused)
            return;
        this._clearHandle();
        this._paused = true;
        this._setRunning(false);
    }
    resume() {
        if (!this._paused)
            return;
        const scheduler = this._resolveScheduler();
        if (scheduler === null)
            return;
        this._paused = false;
        // New arming generation (§3.4), bumped before the running-changed
        // dispatch for the same re-entrancy reason as start().
        this._gen++;
        this._setRunning(true);
        // G3: the first frame after a pause reports dt = 0 (elapsed therefore does
        // not count the paused period — the "active time" contract).
        this._lastTs = null;
        // Re-entrancy guard, for the same reasons as start() (see the comment
        // there): a running-changed listener may have synchronously stopped this
        // node — or restarted it, leaving `_handle` already armed — from inside
        // _setRunning(true) above.
        if (!this._running || this._handle !== null)
            return;
        // reduce ゲート中は非アーム（start() と同じ）
        if (this._reducedGate())
            return;
        this._requestFrame(scheduler);
    }
    // --- Internal ---
    _frame = (timestamp) => {
        // Reached only through _requestFrame's generation-checked closure (§3.4):
        // a stale callback — disposed, cancelled by a non-compliant scheduler, or
        // superseded by a newer run — never gets here.
        this._handle = null;
        // dt: delta to the previous frame within this continuous run; 0 when this
        // frame opens a segment (start/resume/visibility boundary — G3).
        const dt = this._lastTs === null ? 0 : timestamp - this._lastTs;
        this._lastTs = timestamp;
        this._tick++;
        this._dt = dt;
        this._elapsed += dt;
        // Auto-stop once this run has fired the requested number of frames
        // (repeat=0 runs forever). Counted per-run via `_runStartTick`, so a
        // re-start after a completed bounded run fires N frames again. `once` is
        // expressed by the Shell as repeat=1.
        //
        // The run is over with its last frame, and written so before the tick is
        // told: a listener that pauses there pauses nothing (a later resume() must
        // be a no-op, not an N+1th frame), and one that calls start() begins the
        // next run instead of being refused as redundant.
        const last = this._repeat > 0 && (this._tick - this._runStartTick) >= this._repeat;
        if (last)
            this._running = false;
        this._dispatchTick(timestamp);
        if (last) {
            if (!this._running)
                this._tellRunning(false);
            return;
        }
        // Re-request the next frame — unless a tick listener stopped the loop
        // synchronously during the dispatch above, or already scheduled a new run
        // itself (a synchronous stop()→start() / pause()→resume() restart leaves
        // _handle non-null; re-requesting on top of it would stack a permanent
        // second frame loop. The generation guard cannot catch this: a tail
        // request here would capture the restart's own — current — generation
        // and produce a second equally-valid loop).
        //
        // The reduced-gate check matters here too: a tick listener may have
        // flipped the policy during the dispatch above. _applyReducedGate() ran
        // then, but inside a frame `_handle` is already null (cleared on entry),
        // so its _clearHandle() was a no-op and did NOT bump the generation —
        // without this check the tail would happily re-arm through the gate.
        if (this._running && this._handle === null && !this._reducedGate()) {
            const scheduler = this._resolveScheduler();
            if (scheduler !== null) {
                this._requestFrame(scheduler);
            }
        }
    };
    _onVisibilityChange = () => {
        // Either direction is an interruption boundary: entering hidden means the
        // browser stops delivering frames, so the NEXT delivered frame must not
        // report a delta spanning the gap (G3). Clearing on the visible edge too
        // is belt-and-braces for a missed hidden event — the worst case is one
        // extra dt=0 frame.
        this._lastTs = null;
        this._updateSuspended();
    };
    _resolveScheduler() {
        if (this._injectedScheduler !== null)
            return this._injectedScheduler;
        const g = globalThis;
        // The availability check itself still runs on every call (§3.7: resolved
        // at call time, not cached across an absence/presence flip).
        if (typeof g.requestAnimationFrame !== "function" || typeof g.cancelAnimationFrame !== "function") {
            return null;
        }
        if (this._globalScheduler === null) {
            // `g` is just a typed alias for `globalThis` (not a snapshot), so these
            // closures keep dereferencing the live global functions even though the
            // wrapper object itself is created only once.
            this._globalScheduler = {
                request: (cb) => g.requestAnimationFrame(cb),
                cancel: (handle) => g.cancelAnimationFrame(handle),
            };
        }
        return this._globalScheduler;
    }
    _resolveMatchMedia() {
        if (this._injectedMatchMedia !== null)
            return this._injectedMatchMedia;
        const g = globalThis;
        // §3.7: availability is checked at call time (observe() may be called in
        // SSR pre-pass or a worker, where matchMedia is absent — the gate then
        // simply never engages).
        if (typeof g.matchMedia !== "function") {
            return null;
        }
        return (query) => g.matchMedia(query);
    }
    // Arm the next frame (§3.4). The callback closes over the generation
    // current at request time and re-checks it against the live `_gen` when the
    // frame arrives; a callback that outlived its run bails here. See the
    // `_gen` field comment for why this must be a per-request capture and not a
    // live-field comparison.
    _requestFrame(scheduler) {
        const gen = this._gen;
        this._handle = scheduler.request((timestamp) => {
            if (gen !== this._gen)
                return;
            this._frame(timestamp);
        });
    }
    _clearHandle() {
        if (this._handle !== null) {
            this._resolveScheduler()?.cancel(this._handle);
            this._handle = null;
            // Invalidate the cancelled callback's captured generation as well:
            // cancel() is best-effort against a non-compliant scheduler, the
            // generation is the guarantee (§3.4).
            this._gen++;
        }
    }
}

let registered = false;
function handleClick(event) {
    const target = event.target;
    if (!(target instanceof Element))
        return;
    const triggerElement = target.closest(`[${config.triggerAttribute}]`);
    if (!triggerElement)
        return;
    const rafId = triggerElement.getAttribute(config.triggerAttribute);
    if (!rafId)
        return;
    // Resolve the registered constructor at call time instead of importing Raf
    // as a value. The value import created a components/Raf.ts ⇄ autoTrigger.ts
    // cycle (Raf.connectedCallback() calls registerAutoTrigger()). instanceof
    // against the customElements registry keeps the exact same identity guarantee
    // — only the registered <wcs-raf> class matches — without the import cycle.
    const RafCtor = customElements.get(config.tagNames.raf);
    const rafElement = document.getElementById(rafId);
    if (!RafCtor || !(rafElement instanceof RafCtor))
        return;
    // Suppress the element's default action so a loop can start without
    // navigating. Intentional: do not attach data-raftarget to an element whose
    // default action you also want (real <a href> link, form-submit button) — it
    // will be cancelled. See README "Optional DOM Triggering".
    event.preventDefault();
    rafElement.start();
}
function registerAutoTrigger() {
    if (registered)
        return;
    registered = true;
    document.addEventListener("click", handleClick);
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/upgrade-properties.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
function hasAccessorOnPrototype(target, name) {
    let proto = Object.getPrototypeOf(target);
    while (proto !== null) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        if (descriptor !== undefined) {
            return typeof descriptor.get === "function" || typeof descriptor.set === "function";
        }
        proto = Object.getPrototypeOf(proto);
    }
    return false;
}
// 属性になってしまったオブジェクトの入力（`files="[object File]"`）を、要素ごとに 1 回だけ言う。
// React 19 は定義前の要素にプロパティが無いのでオブジェクトを属性に書き、Vue の `.attr` も
// 書く。要素はその入力をプロパティでしか読まないので、何も受け取らず、何も言わなかった
// （docs/seam-apps.md、fw-inventory）。
const toldObjectAttribute = new WeakSet();
function warnObjectAttribute(element, name, value) {
    if (toldObjectAttribute.has(element))
        return;
    toldObjectAttribute.add(element);
    const tag = element.localName ?? "element";
    console.warn(`[wcs/input-as-attribute] <${tag}> has the attribute ${name}="${value}": an object was written as an ` +
        `attribute, so the element did not receive it. A framework does that when the property is set before the ` +
        `element's definition loads (React 19), or when told to (Vue's .attr). Load the definition before rendering, ` +
        `or assign the property through a ref (Vue: .prop). (Said once per element.)`, element);
}
/**
 * `connectedCallback` の先頭で呼ぶ。宣言済み input のうち upgrade 前の代入で
 * accessor をシャドウしている own プロパティを、delete → 再代入で setter に通し直す。
 *
 * - 冪等: 再代入は accessor を通るので own プロパティは残らず、2 回目以降は no-op。
 * - 宣言に `inputs` が無い要素、`wcBindable` を持たない要素では何もしない。
 * - 値の意味は変えない。今まで捨てられていた代入が届くようになる一方向の変化。
 * - 値が `[object …]` の属性（属性に書かれてしまったオブジェクトの入力）は、要素ごとに 1 回警告する。
 */
function upgradeProperties(element) {
    const declaration = element.constructor?.wcBindable;
    const inputs = declaration?.inputs;
    if (inputs === undefined)
        return;
    const getAttribute = element.getAttribute;
    for (const input of inputs) {
        const name = input.name;
        const attribute = typeof getAttribute === "function" ? getAttribute.call(element, name.toLowerCase()) : null;
        if (attribute !== null && attribute.startsWith("[object "))
            warnObjectAttribute(element, name, attribute);
        if (!Object.prototype.hasOwnProperty.call(element, name))
            continue;
        if (!hasAccessorOnPrototype(element, name))
            continue;
        const record = element;
        const value = record[name];
        delete record[name];
        record[name] = value;
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/css-states.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// CSS CustomStateSet (`:state()`) reflection helpers for wcstack I/O node Shells.
//
// Probed once in the constructor with never-throw semantics: `attachInternals`
// is absent in happy-dom / older environments, and pre-125 Chromium rejects
// non-dashed state names from `states.add()`. Either case disables reflection
// silently while keeping the component functional.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/css-states.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/cssStates.ts). Those copies are generated — do not edit them.
/**
 * Attach `ElementInternals` and verify `CustomStateSet` write support.
 * Returns `null` when unavailable or rejected (never throws).
 */
function attachCssStates(element) {
    try {
        if (typeof element.attachInternals !== "function")
            return null;
        const internals = element.attachInternals();
        internals.states.add("wcs-probe");
        internals.states.delete("wcs-probe");
        return internals;
    }
    catch {
        return null;
    }
}
/**
 * Reflect wc-bindable custom events into `ElementInternals.states` (`:state()`)
 * and, when `debug-states` is present, mirror them to `data-wcs-state-*` attributes.
 */
function wireCssStates(element, internals, map) {
    if (internals === null)
        return;
    const states = internals.states;
    for (const [event, toStates] of Object.entries(map)) {
        element.addEventListener(event, (e) => {
            const debug = element.hasAttribute("debug-states");
            for (const [name, on] of Object.entries(toStates(e.detail))) {
                try {
                    if (on) {
                        states.add(name);
                    }
                    else {
                        states.delete(name);
                    }
                }
                catch { /* never-throw */ }
                if (debug)
                    element.toggleAttribute(`data-wcs-state-${name}`, on);
            }
        });
    }
}
/**
 * Return a snapshot array of active CSS custom states (debug-only; never exposes
 * the live `CustomStateSet`).
 */
function readDebugStates(internals) {
    return internals ? [...internals.states] : [];
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/input-attribute.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// 属性へ反映する wc-bindable 入力の producer 側（SPEC-extensions § Producer guidance for inputs の P1〜P3）。
// 入力の setter は属性をこの 2 関数で書く。それで次が揃う:
//   - `undefined` は「値が無い」（P1）: 属性を、この関数で最初に書く前の状態 — マークアップに書かれた値、
//     無ければ属性なし（= その入力の文書化した既定値）— へ戻す。applier プロファイルを宣言する binder は
//     値の後の `undefined` を書き（A2）、React 19 も書き、直接の代入でも届く。
//   - `null` はクリア（P2）: 属性なし、つまり文書化した既定値。
//   - どちらも文字列 "undefined" / "null" として属性に入らない。
//
// 「最初に書く前」は、その最初の書き込みのときに読む（遅延）。upgrade 前に代入されたプロパティは
// connectedCallback の upgradeProperties() が通し直すので、そのときにはパーサが書いた属性が揃っている。
// 要素自身が setter を通さずに書いた属性は、最初の書き込みより前なら「最初の状態」に含まれる。
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/input-attribute.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/inputAttribute.ts). Those copies are generated — do not edit them.
const initialAttributes = new WeakMap();
/** The attribute as it stood before the first write through these helpers. */
function initialAttribute(el, name) {
    let byName = initialAttributes.get(el);
    if (byName === undefined) {
        byName = new Map();
        initialAttributes.set(el, byName);
    }
    if (!byName.has(name))
        byName.set(name, el.getAttribute(name));
    return byName.get(name);
}
function writeAttribute(el, name, value) {
    if (value === null)
        el.removeAttribute(name);
    else
        el.setAttribute(name, value);
}
/**
 * A value attribute. `value` is written as `String(value)`; `null` removes the attribute;
 * `undefined` restores the attribute the element started with.
 */
function reflectAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value === null ? null : String(value));
}
/**
 * A boolean attribute, present while `value` is truthy (`null` and `false` remove it);
 * `undefined` restores the attribute the element started with.
 */
function reflectBooleanAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value ? "" : null);
}

class Raf extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...RafCore.wcBindable,
        properties: [
            ...RafCore.wcBindable.properties,
            { name: "trigger", event: "wcs-raf:trigger-changed", semantics: "state" },
        ],
        // Shell-level settable surface. `attribute` is a purely descriptive hint
        // (per SPEC-extensions.md the binding core does not act on it) naming the
        // mirrored HTML attribute, matching <wcs-timer>. `trigger` is a momentary
        // command-property with no backing attribute, so it carries no hint.
        // `start` / `stop` / `reset` / `pause` / `resume` commands are inherited
        // from the Core above. Deliberately absent vs <wcs-timer>: `interval`
        // (rAF has no period) and `immediate` (the first frame already IS the
        // next rendering opportunity — no earlier meaningful moment exists).
        inputs: [
            { name: "once", attribute: "once" },
            { name: "repeat", attribute: "repeat" },
            { name: "manual", attribute: "manual" },
            { name: "reducedMotion", attribute: "reduced-motion" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
        ],
    };
    static get observedAttributes() {
        return ["reduced-motion"];
    }
    _core;
    _trigger = false;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    // _scheduleStart のマイクロタスクが待っている間 true
    _startPending = false;
    constructor() {
        super();
        this._core = new RafCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-raf:running-changed": (d) => ({ running: d === true }),
            "wcs-raf:suspended-changed": (d) => ({ suspended: d === true }),
        });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // SSR (§4.1/§4.4): the Shell exposes the Core's readiness so a server-side
    // renderer can await the connect-time probe before snapshotting. There is no
    // async probe here (observe() resolves immediately), but the contract is
    // uniform across IO nodes.
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Attribute accessors ---
    //
    // Setters never let setAttribute stringify null / undefined: `null` removes
    // the attribute (the default), `undefined` restores the attribute the element
    // started with (wc-bindable producer guidance P1; @wcstack/state, React 19
    // and a direct assignment deliver it).
    get once() {
        return this.hasAttribute("once");
    }
    set once(value) {
        reflectBooleanAttribute(this, "once", value);
    }
    get repeat() {
        const attr = this.getAttribute("repeat");
        if (attr === null || attr.trim() === "")
            return 0;
        // Strict parse via Number() ("3px" -> NaN, not 3), matching <wcs-timer>.
        // Normalise any non-positive / non-numeric value to 0 (= unlimited).
        const parsed = Number(attr);
        return (Number.isFinite(parsed) && parsed > 0) ? parsed : 0;
    }
    set repeat(value) {
        reflectAttribute(this, "repeat", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    get reducedMotion() {
        return this._core.reducedMotion;
    }
    set reducedMotion(value) {
        // 属性へミラーし、attributeChangedCallback が正規化して Core へ届ける
        // （null は属性を外して既定 "run"、undefined はマークアップの値へ戻す）
        reflectAttribute(this, "reduced-motion", value);
    }
    attributeChangedCallback(name, _oldValue, newValue) {
        if (name === "reduced-motion") {
            // 未知値・属性なしは既定 "run" へ正規化（view-transition の setter 慣行）。
            // once/repeat と違い start 時の遅延読みでは足りない — ポリシーは実行中の
            // ループにも効く（reduce 中の付け外しがゲートの付け外し）ため、変更時に
            // Core へ届ける。
            this._core.reducedMotion = newValue === "pause" ? "pause" : "run";
        }
    }
    // --- Core delegated getters ---
    get tick() {
        return this._core.tick;
    }
    get elapsed() {
        return this._core.elapsed;
    }
    get dt() {
        return this._core.dt;
    }
    get running() {
        return this._core.running;
    }
    get suspended() {
        return this._core.suspended;
    }
    // --- Command property ---
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        // Momentary command-property: a false→true write starts the loop. Mirrors
        // <wcs-timer>. Prefer the command-token protocol (`command.start:
        // $command.begin`) for state-driven starts; this exists mainly for the DOM
        // click trigger and simple boolean bindings.
        const v = !!value;
        if (v) {
            this._trigger = true;
            this.start();
            this._trigger = false;
            // The `trigger-changed` event reports the momentary flag returning to
            // false, i.e. that the trigger property *changed* — it is deliberately
            // not gated on whether start() actually began a new run (same contract
            // as <wcs-timer>).
            this.dispatchEvent(new CustomEvent("wcs-raf:trigger-changed", {
                detail: false,
                bubbles: true,
            }));
        }
    }
    // --- Commands ---
    //
    // stop / reset は、接続時の自動 start の予約（_scheduleStart）も取り消す。同じタスクで
    // 接続の後に呼ばれたとき、以前の同期の start を止めたのと同じく何も始めない
    // （timing-and-firing-contract §23）。pause は予約をその場で引き受けてから止める —
    // 以前と同じく、再開（resume）できる一時停止のループが残る。start / resume / trigger は
    // 取り消さない — start は実行中なら no-op（冪等）なので、予約が後から走っても二重に
    // ならない（resume は pause の後でなければ no-op）。
    start() {
        // `once` is sugar for "fire exactly one frame": map it to repeat=1, but
        // let an explicit repeat attribute win when both are present.
        const repeat = this.repeat > 0 ? this.repeat : (this.once ? 1 : 0);
        this._core.start({ repeat });
    }
    stop() {
        this._startPending = false;
        this._core.stop();
    }
    reset() {
        this._startPending = false;
        this._core.reset();
    }
    pause() {
        // 予約中の自動 start は、その場のいまの入力で行ってから止める（マイクロタスクと同じ判断）
        if (this._startPending) {
            this._startPending = false;
            if (this.isConnected && !this.manual) {
                this.start();
            }
        }
        this._core.pause();
    }
    resume() {
        this._core.resume();
    }
    // --- Lifecycle ---
    // 自動 start の判断はマイクロタスクで、そのときの manual / once / repeat で 1 回だけ行う
    // （timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、新しいルートの
    // params から state が入力を書くのはマイクロタスク — その場で start すると、前の入力で
    // ループを始めていた（docs/seam-apps.md、shift-desk）。判断の前に外れた要素は何もしない。
    _scheduleStart() {
        if (this._startPending)
            return;
        this._startPending = true;
        queueMicrotask(() => {
            // stop / reset / pause が予約を取り消していれば何もしない（同じタスクで予約し直して
            // いれば、このマイクロタスクがその判断を受け持ち、後の分は何もしない）
            if (!this._startPending)
                return;
            this._startPending = false;
            if (this.isConnected && !this.manual) {
                this.start();
            }
        });
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        // Establish monitoring (§3.5): observe() subscribes visibilitychange (the
        // `suspended` output) and resolves once ready; expose it as
        // connectedCallbackPromise for SSR. Note for SSR pages: an auto-started
        // frame loop keeps scheduling — prefer `manual` in server-rendered markup
        // (see README).
        // observe() は入力に依らない（reduced-motion は attributeChangedCallback が随時
        // Core へ届ける）ので、ここで同期に張る。
        this._connectedCallbackPromise = this._core.observe();
        this._scheduleStart();
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        // dispose() stops the loop, releases the visibility subscription and bumps
        // the generation so a frame already queued cannot fire onto a disconnected
        // element (§3.5 / §4.4).
        this._core.dispose();
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/define-element.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * One copy of each package on a page (docs/timing-and-firing-contract.md §24). The first copy the
 * page evaluates defines the tags and a second one does nothing, so a copy that finds its tag defined
 * by another copy of the package — not its class, not a subclass of it, not the same version — warns
 * `[wcs/package-twice]` once per registry, naming both versions. The classes it defines carry
 * `"<package>@<version>"` under `Symbol.for("wcstack.package")`; a class without it is named
 * "another copy of <package> that does not name its version" (an older copy, or one loaded through
 * an entry that does not stamp).
 */
/** The static a class defined through this helper carries: `"@wcstack/fetch@<version>"`. */
const PACKAGE_STAMP = Symbol.for("wcstack.package");
/** The registries this copy warned about: one warning per package per registry. */
const warned = new WeakSet();
/**
 * Marks `cls` as defined by `pkg` (`"@wcstack/fetch@<version>"`). A subclass inherits the mark, and
 * `defineProperty` writes it even where a parent's mark is read-only.
 */
function stampPackage(cls, pkg) {
    Object.defineProperty(cls, PACKAGE_STAMP, { value: pkg, configurable: true });
}
/**
 * Warns when `tag` is defined as `existing` by another copy of the package `pkg` names: `existing`
 * is neither `own` nor a subclass of it (omit `own` when the copy has no class to compare with), and
 * carries another version or none. Once per registry.
 */
function warnIfAnotherCopy(registry, tag, existing, own, pkg) {
    if (own !== undefined && (existing === own || existing.prototype instanceof own))
        return;
    const theirs = existing[PACKAGE_STAMP];
    if (theirs === pkg || warned.has(registry))
        return;
    warned.add(registry);
    const name = pkg.slice(0, pkg.lastIndexOf("@"));
    console.warn(`[${name}] [wcs/package-twice] <${tag}> is already defined by ` +
        `${theirs ?? `another copy of ${name} that does not name its version`}; ` +
        `this copy, ${pkg}, does nothing. Load each package once.`);
}
/**
 * Defines each `[tag, class]` in `registry` unless the tag is already defined, stamping the class
 * with `pkg` (`"@wcstack/fetch@<version>"`). A tag another copy of the package defined first is left
 * as it is, with the warning above.
 */
function defineElements(registry, pkg, definitions) {
    for (const [tag, cls] of definitions) {
        const existing = registry.get(tag);
        if (existing === undefined) {
            stampPackage(cls, pkg);
            registry.define(tag, cls);
        }
        else {
            warnIfAnotherCopy(registry, tag, existing, cls, pkg);
        }
    }
}

/**
 * Register this package's tags. Pass a scoped `CustomElementRegistry` to define
 * them for a single shadow tree -- scoped registries do not inherit the global
 * one, so a tree using one needs its own definitions.
 */
function registerComponents(registry = customElements) {
    defineElements(registry, `${pkg.name}@${pkg.version}`, [
        [config.tagNames.raf, Raf],
    ]);
}

function bootstrapRaf(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { RafCore, Raf as WcsRaf, bootstrapRaf, getConfig };
//# sourceMappingURL=index.esm.js.map
