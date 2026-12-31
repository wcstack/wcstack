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
    triggerAttribute: "data-timertarget",
    tagNames: {
        timer: "wcs-timer",
    },
}, "[@wcstack/timer] bootstrapTimer");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/timer","version":"5.5.0"};

/**
 * Headless timer primitive. A thin, framework-agnostic wrapper around
 * `setInterval` exposed through the wc-bindable protocol: it streams `tick`
 * (a monotonically increasing counter), `elapsed` (running time in ms) and a
 * `running` flag, and is driven by the `start` / `stop` / `reset` / `pause` /
 * `resume` commands.
 *
 * `tick` and `elapsed` are both surfaced via the single `wcs-timer:tick` event
 * (read through getters, mirroring how FetchCore exposes value/status from one
 * `wcs-fetch:response` event), so an observer that binds either property is
 * notified on every fire.
 */
class TimerCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "tick", event: "wcs-timer:tick", semantics: "state", getter: (e) => e.detail.count },
            { name: "elapsed", event: "wcs-timer:tick", semantics: "state", getter: (e) => e.detail.elapsed },
            { name: "running", event: "wcs-timer:running-changed", semantics: "state" },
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
    _timerId = null;
    // Generation guard (§3.4): bumped on dispose() and at every async start
    // (start()/resume()). A scheduled callback (setInterval/setTimeout) captures the
    // generation live via `_gen`; a fire that was already queued when the timer was
    // torn down — or superseded by a new run — has a stale gen and MUST NOT mutate
    // state or dispatch on a disposed element. _clearTimer() removes the handle, but
    // the guard is the belt-and-braces defense for a callback already in the queue.
    _gen = 0;
    // Generation captured for the currently scheduled run, set at each async start
    // (start()/resume()). A scheduled callback compares it against the live `_gen`;
    // a stale callback (dispose() bumped `_gen` after this run was armed) bails.
    _runGen = 0;
    // SSR (§3.8): the timer does no asynchronous probe, so readiness is immediate.
    _ready = Promise.resolve();
    _tick = 0;
    _running = false;
    _paused = false;
    // `_tick` value captured at the start of the current run. `repeat` counts ticks
    // *per run*, so the stop condition compares against this baseline rather than the
    // cumulative `_tick` (which only resets on reset()). Without it, re-starting a
    // completed bounded timer would stop after a single tick.
    _runStartTick = 0;
    // Timer configuration (captured on start, reused by pause/resume).
    // `_immediate` is intentionally NOT a field: it is per-run intent consumed
    // entirely within start() (fire once, then schedule), so it lives as a local
    // there rather than lingering as instance state no other method reads.
    _interval = 1000;
    _repeat = 0; // 0 = unlimited
    // Elapsed-time bookkeeping. `_accumulatedElapsed` holds the time folded from
    // already-finished running segments; `_segmentStart` is the timestamp the
    // current running segment began (null when not running). The live elapsed is
    // the sum of the two — see _currentElapsed().
    _accumulatedElapsed = 0;
    _segmentStart = null;
    // When the current period began (the last tick, or when the timer was armed), and what
    // pause() left of it for resume(). Kept apart from the elapsed time, which goes on over
    // the runs and over a changeInterval(), so it says nothing about where a period stands.
    _periodStart = 0;
    _remaining = 0;
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get tick() {
        return this._tick;
    }
    get elapsed() {
        return this._currentElapsed();
    }
    get running() {
        return this._running;
    }
    // SSR readiness (§3.8): resolves after the first probe. The timer is
    // command-driven with nothing to probe, so this is an already-resolved promise.
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). The timer is command-driven (start/stop/...) with no
    // ambient subscription to establish, so observe() is an idempotent no-op that
    // resolves once ready (mirroring UploadCore). dispose() tears the timer down —
    // it stops any running interval and bumps the generation so a callback already
    // queued cannot fire onto a torn-down element.
    observe() {
        return this._ready;
    }
    dispose() {
        this._gen++;
        this.stop();
    }
    // --- State setters with event dispatch ---
    _dispatchTick() {
        this._target.dispatchEvent(new CustomEvent("wcs-timer:tick", {
            detail: { count: this._tick, elapsed: this._currentElapsed() },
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
        this._target.dispatchEvent(new CustomEvent("wcs-timer:running-changed", {
            detail: running,
            bubbles: true,
        }));
    }
    // --- Public API ---
    start(options = {}) {
        // Idempotent while running: a redundant start() must not stack a second
        // setInterval (which would leak and double the tick rate). Reconfiguring an
        // active timer is done via stop() + start().
        if (this._running)
            return;
        // start() begins a fresh running segment, so clear any lingering pause from a
        // prior pause()-without-resume(). Without this, the timer would run while
        // _paused stayed true, leaving pause() a no-op and letting resume() overwrite
        // the live timer handle (leak + double fire).
        this._paused = false;
        // `interval` is persistent configuration: a non-positive / non-finite value
        // (or an omitted option) keeps the previous interval (default 1000ms). The
        // guard rejects values that would turn setInterval into a hot loop and make
        // resume()'s `accumulated % interval` arithmetic produce NaN. The Shell already
        // falls back to 1000 for invalid attributes; this is the backstop for direct
        // Core API callers.
        if (typeof options.interval === "number" && Number.isFinite(options.interval) && options.interval > 0) {
            this._interval = options.interval;
        }
        // `repeat` / `immediate` are per-run intent, NOT persistent configuration:
        // every start() re-establishes them from the options, defaulting to
        // "unlimited" / "no immediate fire" when omitted. This keeps a bare start()
        // after a bounded or one-shot run from silently inheriting the old bounds.
        // `repeat` is a field (pause/resume/_fire read it across the run); `immediate`
        // is consumed here and now, so it stays a local.
        this._repeat = (typeof options.repeat === "number" && options.repeat > 0) ? options.repeat : 0;
        const immediate = options.immediate === true;
        // The whole run is written before its first event: a listener may stop, pause or
        // re-time the run there (async-io-node-guidelines.md §3.3).
        this._segmentStart = this._periodStart = Date.now();
        // Baseline this run's per-run repeat counting, so a re-start of a completed
        // bounded timer fires the full N ticks again.
        this._runStartTick = this._tick;
        // Capture this run's generation (§3.4): a scheduled fire that outlives a
        // dispose() (which bumps `_gen`) is then recognised as stale and ignored.
        const gen = this._runGen = ++this._gen;
        this._setRunning(true);
        // Fire immediately on start when requested. _fire() may stop the timer (when
        // repeat is reached), and so may a listener of either event.
        if (immediate && this._isRun(gen)) {
            this._fire();
        }
        this._armInterval(gen);
    }
    // Swap the tick period of a live timer in place, WITHOUT re-running start().
    // Unlike stop() + start(), this leaves the per-run repeat progress in flight
    // (`_repeat` and its `_runStartTick` baseline) untouched, so a bounded
    // `repeat="N"` run is not re-baselined to fire N more times. It also never goes
    // through start()'s `immediate` path, so an `immediate` timer does not fire an
    // extra tick. Only re-arms the steady interval; pause()/resume() and reset() are
    // unaffected. No-op when not running (interval is then plain config, captured on
    // the next start) or when the new period is non-positive / non-finite (which
    // would turn setInterval into a hot loop and break resume()'s modulo arithmetic).
    changeInterval(interval) {
        if (!this._running)
            return;
        if (!(typeof interval === "number" && Number.isFinite(interval) && interval > 0))
            return;
        if (interval === this._interval)
            return;
        this._interval = interval;
        // Re-arm the steady ticking at the new period. The current period's progress
        // is intentionally discarded (the next tick is a full new interval away),
        // matching the boundary reset of the previous stop()+start() behaviour.
        this._clearTimer();
        this._armInterval(this._gen);
    }
    stop() {
        this._clearTimer();
        this._foldElapsed();
        this._paused = false;
        this._setRunning(false);
    }
    reset() {
        this._clearTimer();
        this._paused = false;
        this._tick = 0;
        this._accumulatedElapsed = 0;
        this._segmentStart = null;
        this._setRunning(false);
        // Notify observers that the counter/elapsed have returned to zero.
        this._dispatchTick();
    }
    pause() {
        // Pause only a live timer; a no-op otherwise so it composes safely with the
        // declarative lifecycle. Unlike stop(), it records `_paused` so resume() can
        // tell an intentional pause from a full stop.
        if (!this._running || this._paused)
            return;
        this._clearTimer();
        this._foldElapsed();
        this._remaining = Math.max(0, this._interval - (Date.now() - this._periodStart));
        this._paused = true;
        this._setRunning(false);
    }
    resume() {
        if (!this._paused)
            return;
        this._paused = false;
        // Written before the event, as in start().
        this._segmentStart = Date.now();
        // Resume seamlessly: a tick fires every `interval` ms of *running* time, so
        // honour the partial period consumed before the pause.
        this._periodStart = this._segmentStart - (this._interval - this._remaining);
        // New scheduled run after a pause: capture its generation (§3.4) so a
        // post-dispose() boundary/interval callback is recognised as stale.
        const gen = this._runGen = ++this._gen;
        this._setRunning(true);
        // A listener of that event stopped the timer, or armed it by changing the interval.
        if (!this._isRun(gen) || this._timerId !== null)
            return;
        // Invariant: `_interval` is fixed at start() and stays constant for the whole
        // pause/resume cycle — changeInterval() only mutates it while *running* (never
        // while paused), so the remainder arithmetic below can safely assume the same
        // period was in effect across the paused segment. Consequence for the Shell:
        // because the live interval-attribute path (attributeChangedCallback ->
        // changeInterval) is gated on `running`, an `interval` change made *while
        // paused* is silently not applied here; it is picked up only on the next
        // start() as plain config. This is by design — see README "Commands".
        // Wait only the remainder to the next boundary, then fall back to the steady
        // interval. (Paused right after a tick, that is a full interval.)
        this._timerId = setTimeout(this._onResumeBoundary, this._remaining);
    }
    // --- Internal ---
    // Whether the run captured as `gen` still goes on: a listener of an event told since
    // may have ended it, or begun another.
    _isRun(gen) {
        return this._running && gen === this._gen;
    }
    // Start the steady ticking of the run `gen`, unless a listener ended it, or armed it
    // already by changing the interval.
    _armInterval(gen) {
        if (!this._isRun(gen) || this._timerId !== null)
            return;
        this._periodStart = Date.now();
        this._timerId = setInterval(this._fire, this._interval);
    }
    _onResumeBoundary = () => {
        // Stale-run guard (§3.4): a resume-boundary timeout that fires after dispose()
        // belongs to a torn-down run — drop it without re-arming the interval.
        if (this._runGen !== this._gen)
            return;
        const gen = this._gen;
        this._timerId = null;
        this._fire();
        // _fire() may have auto-stopped the timer (repeat reached), and so may a listener
        // of its tick; only re-arm the steady interval while this run goes on.
        this._armInterval(gen);
    };
    _fire = () => {
        // Stale-run guard (§3.4): an interval callback queued before dispose() (which
        // bumps `_gen`) must not tick or dispatch onto a torn-down element.
        if (this._runGen !== this._gen)
            return;
        this._tick++;
        this._periodStart = Date.now();
        // Auto-stop once this run has fired the requested number of ticks (repeat=0
        // runs forever). Counted per-run via `_runStartTick`, so a re-start after a
        // completed bounded run fires N ticks again. `once` is expressed by the Shell
        // as repeat=1.
        const last = this._repeat > 0 && (this._tick - this._runStartTick) >= this._repeat;
        // The run is over with its last tick, and written so before the tick is told: a
        // start() called there begins the next run instead of being refused as redundant.
        if (last) {
            this._clearTimer();
            this._foldElapsed();
            this._running = false;
        }
        this._dispatchTick();
        if (last && !this._running)
            this._tellRunning(false);
    };
    _clearTimer() {
        if (this._timerId !== null) {
            // `_timerId` may hold a setInterval handle (steady ticking) or a setTimeout
            // handle (the resume remainder). Clear both — per the HTML spec timers
            // share one list and clearTimeout/clearInterval each remove the entry
            // regardless of which call created it.
            clearTimeout(this._timerId);
            clearInterval(this._timerId);
            this._timerId = null;
        }
    }
    _foldElapsed() {
        if (this._segmentStart !== null) {
            this._accumulatedElapsed += Date.now() - this._segmentStart;
            this._segmentStart = null;
        }
    }
    _currentElapsed() {
        return this._accumulatedElapsed +
            (this._segmentStart !== null ? Date.now() - this._segmentStart : 0);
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
    const timerId = triggerElement.getAttribute(config.triggerAttribute);
    if (!timerId)
        return;
    // Resolve the registered constructor at call time instead of importing Timer
    // as a value. The value import created a components/Timer.ts ⇄ autoTrigger.ts
    // cycle (Timer.connectedCallback() calls registerAutoTrigger()). instanceof
    // against the customElements registry keeps the exact same identity guarantee
    // — only the registered <wcs-timer> class matches — without the import cycle.
    const TimerCtor = customElements.get(config.tagNames.timer);
    const timerElement = document.getElementById(timerId);
    if (!TimerCtor || !(timerElement instanceof TimerCtor))
        return;
    // Suppress the element's default action so a timer can start without
    // navigating. Intentional: do not attach data-timertarget to an element whose
    // default action you also want (real <a href> link, form-submit button) — it
    // will be cancelled. See README "Optional DOM Triggering".
    event.preventDefault();
    timerElement.start();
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

class Timer extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...TimerCore.wcBindable,
        properties: [
            ...TimerCore.wcBindable.properties,
            { name: "trigger", event: "wcs-timer:trigger-changed", semantics: "state" },
        ],
        // Shell-level settable surface. `attribute` is a purely descriptive hint
        // (per SPEC-extensions.md the binding core does not act on it) naming the
        // mirrored HTML attribute, matching <wcs-geo> / <wcs-debounce>. `trigger` is a
        // momentary command-property with no backing attribute, so it carries no hint
        // (same as those packages). `start` / `stop` / `reset` / `pause` / `resume`
        // commands are inherited from the Core above.
        inputs: [
            { name: "interval", attribute: "interval" },
            { name: "once", attribute: "once" },
            { name: "repeat", attribute: "repeat" },
            { name: "immediate", attribute: "immediate" },
            { name: "manual", attribute: "manual" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
        ],
    };
    static get observedAttributes() { return ["interval"]; }
    _core;
    _trigger = false;
    _connectedCallbackPromise = Promise.resolve();
    // _scheduleStart のマイクロタスクが待っている間 true
    _startPending = false;
    _internals = null;
    constructor() {
        super();
        this._core = new TimerCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-timer:running-changed": (d) => ({ running: d === true }),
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
    // renderer can await the connect-time probe before snapshotting. The timer has
    // no async probe (observe() resolves immediately), but the contract is uniform
    // across IO nodes.
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Attribute accessors ---
    //
    // Input setters never let setAttribute stringify null / undefined: `null`
    // removes the attribute (the documented default), `undefined` restores the
    // attribute the element started with (wc-bindable producer guidance P1;
    // @wcstack/state, React 19 and a direct assignment deliver it). An `interval`
    // write still goes through attributeChangedCallback, so a running timer swaps
    // to the restored / default period in place.
    get interval() {
        const attr = this.getAttribute("interval");
        if (attr === null || attr.trim() === "")
            return 1000;
        // Strict parse via Number() (unlike parseInt, "100px" -> NaN, not 100),
        // matching <wcs-geo> / <wcs-debounce>. Fall back to the 1000ms default for any
        // invalid period — not only NaN but also 0 / negative values, which would
        // otherwise reach setInterval as a hot loop and break resume()'s modulo
        // arithmetic in the Core.
        const parsed = Number(attr);
        return (Number.isFinite(parsed) && parsed > 0) ? parsed : 1000;
    }
    set interval(value) {
        reflectAttribute(this, "interval", value);
    }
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
        // Strict parse via Number() ("3px" -> NaN, not 3), matching <wcs-geo> /
        // <wcs-debounce>. Normalise any non-positive / non-numeric value to 0
        // (= unlimited), mirroring the `interval` getter. Without this a negative
        // `repeat="-3"` would leak through to start(); harmless today (Core treats
        // `_repeat <= 0` as unlimited) but the asymmetry is a trap.
        const parsed = Number(attr);
        return (Number.isFinite(parsed) && parsed > 0) ? parsed : 0;
    }
    set repeat(value) {
        reflectAttribute(this, "repeat", value);
    }
    get immediate() {
        return this.hasAttribute("immediate");
    }
    set immediate(value) {
        reflectBooleanAttribute(this, "immediate", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    // --- Core delegated getters ---
    get tick() {
        return this._core.tick;
    }
    get elapsed() {
        return this._core.elapsed;
    }
    get running() {
        return this._core.running;
    }
    // --- Command property ---
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        // Momentary command-property: a false→true write starts the timer. Mirrors
        // the trigger flag on <wcs-fetch> / <wcs-ws>. Prefer the command-token
        // protocol (`command.start: $command.tick`) for state-driven starts; this
        // exists mainly for the DOM click trigger and simple boolean bindings.
        const v = !!value;
        if (v) {
            this._trigger = true;
            this.start();
            this._trigger = false;
            // The `trigger-changed` event reports the momentary flag returning to
            // false, i.e. that the trigger property *changed* — it is deliberately not
            // gated on whether start() actually began a new run. This keeps the
            // wcBindable `trigger` property's change-notification semantics consistent
            // (every false→true write produces exactly one change-back event), even
            // when start() was a no-op because the timer was already running.
            this.dispatchEvent(new CustomEvent("wcs-timer:trigger-changed", {
                detail: false,
                bubbles: true,
            }));
        }
    }
    // --- Commands ---
    start() {
        // `once` is sugar for "fire exactly one tick": map it to repeat=1, but let an
        // explicit repeat attribute win when both are present.
        const repeat = this.repeat > 0 ? this.repeat : (this.once ? 1 : 0);
        this._core.start({
            interval: this.interval,
            repeat,
            immediate: this.immediate,
        });
    }
    stop() {
        // 同じタスクで接続の後に止められたら、待っている自動開始も取り消す
        // （同期で start していた頃は、start → stop で止まったままだった）
        this._startPending = false;
        this._core.stop();
    }
    reset() {
        // reset も止める命令: 待っている自動開始を取り消す（stop と同じ）
        this._startPending = false;
        this._core.reset();
    }
    pause() {
        // 接続時の自動開始が待っているなら、ここでそのときの入力で判断してから止める。
        // 同期で start していた頃と同じく、append → pause() は resume() できる一時停止になる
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
    attributeChangedCallback(name, oldValue, newValue) {
        // Live interval changes swap the underlying setInterval period in place.
        // `tick` / `elapsed` and the per-run `repeat` progress are preserved — we
        // deliberately do NOT stop()+start(), which would re-run start() and
        // re-evaluate per-run options (re-firing `immediate` and re-baselining
        // `repeat`). `running` alone gates this: swapping the period is orthogonal to
        // *how* the timer was started, so a `manual` timer the user has explicitly
        // started gets live period changes too. A non-running timer needs no swap —
        // its next start() picks up the new attribute as plain config.
        if (name === "interval" && oldValue !== newValue && this.isConnected && this.running) {
            this._core.changeInterval(this.interval);
        }
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        // Establish monitoring (§3.5). observe() is a no-op that resolves once ready;
        // expose it as connectedCallbackPromise for SSR. (The auto-start below runs in a
        // microtask queued before any caller can await this promise, so it still
        // precedes the awaiter.)
        this._connectedCallbackPromise = this._core.observe();
        this._scheduleStart();
    }
    // 自動開始の判断はマイクロタスクで、そのときの manual / interval / repeat / once /
    // immediate で 1 回だけ行う（timing-and-firing-contract §23）。router は遷移で同じノードを
    // 入れ直し、新しいルートの params から state が入力を書くのはマイクロタスク — その場で
    // start すると、前の入力で動き出し（immediate なら前の入力で 1 tick 発火し）、manual も
    // 前のままで判断していた（docs/seam-apps.md、shift-desk）。その時点で外れていれば何もしない。
    _scheduleStart() {
        if (this._startPending)
            return;
        this._startPending = true;
        queueMicrotask(() => {
            // stop() / reset() が取り消した（そのあと同じタスクで積み直されたら、それが判断する）
            if (!this._startPending)
                return;
            this._startPending = false;
            if (this.isConnected && !this.manual) {
                this.start();
            }
        });
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        // dispose() stops the timer and bumps the generation so a callback already
        // queued cannot fire onto a disconnected element (§3.5 / §4.4).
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
        [config.tagNames.timer, Timer],
    ]);
}

function bootstrapTimer(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { TimerCore, Timer as WcsTimer, bootstrapTimer, getConfig };
//# sourceMappingURL=index.esm.js.map
