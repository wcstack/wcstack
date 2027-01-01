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
    triggerAttribute: "data-debouncetarget",
    tagNames: {
        debounce: "wcs-debounce",
        throttle: "wcs-throttle",
    },
}, "[@wcstack/debounce] bootstrapDebounce");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/debounce","version":"5.6.0"};

/**
 * Build the wc-bindable `properties` list for a debounce/throttle element, with
 * every event name derived from a single `prefix`. `<wcs-debounce>` uses
 * `"wcs-debounce"`, `<wcs-throttle>` uses `"wcs-throttle"`, so the two tags share
 * one engine (DebounceCore) yet advertise distinct event namespaces from one
 * source of truth — no hand-duplicated property tables (cf. the geolocation Shell
 * which overrode its wcBindable by hand).
 *
 * - `value`   — the debounced value of the latest `source` write (value surface),
 *               read from the `<prefix>:settled` event.
 * - `fired`   — the coalesced args of the latest `trigger()` pulse (signal
 *               surface), read from the `<prefix>:fired` event. Declared as a
 *               property (not just an event) so state can subscribe via the
 *               event-token protocol (`eventToken.fired: <name>`).
 * - `pending` — whether a debounce is currently in flight.
 */
function makeDebounceProperties(prefix) {
    return [
        { name: "value", event: `${prefix}:settled`, semantics: "state", getter: (e) => e.detail.value },
        { name: "fired", event: `${prefix}:fired`, semantics: "event", getter: (e) => e.detail.args },
        { name: "pending", event: `${prefix}:pending-changed`, semantics: "state" },
    ];
}

/**
 * Headless debounce/throttle primitive. A framework-agnostic port of lodash's
 * `debounce` algorithm (`shouldInvoke` / `leadingEdge` / `trailingEdge` /
 * `remainingWait`, timed via `Date.now()`), exposed through the wc-bindable
 * protocol.
 *
 * It coalesces a stream of *signals* and emits at most one per quiet period.
 * Two surfaces share the single timer:
 *
 * - **value** — writing {@link setSource} schedules a settle; on fire the
 *   debounced value is published via the `<prefix>:settled` event and the
 *   `value` getter. Wire it as `source: src; value: debounced`.
 * - **signal** — calling {@link trigger}`(...args)` coalesces a burst of pulses;
 *   on fire one `<prefix>:fired` event carries the latest args (relayed by state
 *   through the command-token / event-token protocols).
 *
 * A given instance is meant to be used for one surface at a time. Because each
 * surface keeps its own field (`_value` vs `_lastArgs`), the getters never
 * pollute each other; if both are driven on one instance the *last* scheduled
 * signal wins (lodash's last-args semantics).
 *
 * Throttle is the same engine with `maxWait === wait` (and `leading` on by
 * default), so `<wcs-throttle>` reuses this class with a different `eventPrefix`.
 */
class DebounceCore extends EventTarget {
    // The static contract advertises the *default* `wcs-debounce:*` event names. A
    // headless Core constructed with a non-default `eventPrefix` (e.g.
    // `"wcs-throttle"`) dispatches under that prefix, so its events won't match
    // this metadata — rebuild the property table with `makeDebounceProperties(prefix)`
    // for that case. (The `<wcs-throttle>` Shell already overrides its own
    // `wcBindable` this way, so binding through an element is always consistent.)
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: makeDebounceProperties("wcs-debounce"),
        commands: [
            { name: "trigger" },
            { name: "cancel" },
            { name: "flush" },
        ],
    };
    _prefix;
    _target;
    // Tuning (lodash knobs).
    _wait = 0;
    _leading = false;
    _trailing = true;
    _maxWait = 0;
    _hasMaxWait = false;
    // Timing bookkeeping.
    _lastCallTime = undefined;
    _lastInvokeTime = 0;
    _timerId = null;
    // Generation stamped onto the live timer at arm time, compared in
    // `_timerExpired` against `_gen` to drop callbacks that outlived a dispose().
    _timerGen = 0;
    // Bumped by every schedule: one that sees another number after its event was replaced.
    _calls = 0;
    // Last-wins pending payload. `_pendingKind === null` doubles as the "consumed /
    // empty" sentinel (lodash clears `lastArgs` in invokeFunc): a trailing edge with
    // no fresh call since the last fire sees `null` and does not re-fire, which is
    // what stops a single leading pulse from also firing on the trailing edge.
    _pendingKind = null;
    _pendingValue = undefined;
    _pendingArgs = undefined;
    // Observable state (getter backing). `value` is `null` until the first settle ("nothing settled
    // yet"), never `undefined`: an output-only binding seeds state from the element when it attaches,
    // and `undefined` replaced the page's `null` there — a `$watch` then ran with `undefined`
    // (docs/seam-apps.md, lending-desk). cancel() / flush() / dispose() keep the last settled value;
    // only a settle changes it (a `source` of `undefined` settles as `undefined`: it carries what it is given).
    _value = null;
    _lastArgs = [];
    _pending = false;
    // Generation guard (§3.4): bumped on dispose() so a timer that survives a
    // tear-down can no longer settle into a detached element. A pending timer is
    // also cleared by dispose() → cancel(), so the guard is defensive: it stops
    // any callback that has already been dequeued by the host event loop from
    // writing state after dispose().
    _gen = 0;
    // SSR (§3.8): the debounce engine is purely timer-driven with no asynchronous
    // probe to await, so readiness is immediate.
    _ready = Promise.resolve();
    constructor(prefix = "wcs-debounce", target, options) {
        super();
        this._prefix = prefix;
        this._target = target ?? this;
        if (options) {
            this.configure(options);
        }
    }
    // --- Lifecycle (§3.5 / §3.8) ---
    get ready() {
        return this._ready;
    }
    // Debounce is command-driven (setSource / trigger schedule work on demand)
    // with no subscription to establish, so observe() is an idempotent no-op that
    // resolves once ready.
    observe() {
        return this._ready;
    }
    // Tear down the pending timer and invalidate the generation so a stale timer
    // callback cannot fire after the element is detached.
    dispose() {
        this._gen++;
        this.cancel();
    }
    // --- Configuration ---
    /**
     * Update the tuning knobs. The Shell calls this with the element's current
     * attributes before each schedule, so live attribute edits take effect on the
     * next signal. `maxWait` is clamped to at least `wait` (lodash semantics); an
     * absent / invalid `maxWait` disables maxWait entirely.
     */
    configure(options = {}) {
        if (typeof options.wait === "number" && Number.isFinite(options.wait) && options.wait >= 0) {
            this._wait = options.wait;
        }
        if (typeof options.leading === "boolean") {
            this._leading = options.leading;
        }
        if (typeof options.trailing === "boolean") {
            this._trailing = options.trailing;
        }
        const mw = options.maxWait;
        if (typeof mw === "number" && Number.isFinite(mw) && mw >= 0) {
            this._maxWait = Math.max(mw, this._wait);
            this._hasMaxWait = true;
        }
        else {
            this._maxWait = 0;
            this._hasMaxWait = false;
        }
    }
    // --- Observable getters ---
    get value() {
        return this._value;
    }
    get fired() {
        return this._lastArgs;
    }
    get pending() {
        return this._pending;
    }
    // --- Public entry points ---
    /** Value surface: schedule a settle carrying `value` (last write wins). */
    setSource(value) {
        this._schedule("value", value, undefined);
    }
    /** Signal surface: coalesce a pulse carrying `args` (last call wins). */
    trigger(...args) {
        this._schedule("signal", undefined, args);
    }
    /** Drop any pending fire without emitting. Getters keep their last values. */
    cancel() {
        this._clearTimer();
        this._lastInvokeTime = 0;
        this._lastCallTime = undefined;
        this._dropPayload();
        this._setPending(false);
    }
    /**
     * Emit any buffered payload immediately, then clear pending. Unlike lodash's
     * `flush` (which honours `trailing`), this fires whatever is buffered — the
     * command's intent is "publish now" — but is a no-op when nothing is pending.
     */
    flush() {
        if (this._timerId === null && this._pendingKind === null)
            return;
        const now = Date.now();
        this._clearTimer();
        if (this._pendingKind !== null) {
            this._invoke(now);
        }
        this._closeWindow();
    }
    // --- Engine (lodash port) ---
    _schedule(kind, value, args) {
        const now = Date.now();
        const isInvoking = this._shouldInvoke(now);
        this._pendingKind = kind;
        if (kind === "value") {
            this._pendingValue = value;
        }
        else {
            this._pendingArgs = args;
        }
        this._lastCallTime = now;
        const call = ++this._calls;
        this._setPending(true);
        // A listener of that event scheduled a later payload, which replaced this one and
        // has its own timer, or it published (flush) or dropped (cancel) this one.
        if (call !== this._calls || this._pendingKind === null)
            return;
        if (isInvoking) {
            if (this._timerId === null) {
                this._leadingEdge(now);
                return;
            }
            if (this._hasMaxWait) {
                // Continuous input that has reached maxWait: restart the steady timer and
                // invoke now so a fire happens at least every maxWait ms (throttle path).
                // Clear the pending handle first (lodash's "tight loop" branch does the
                // same) — overwriting `_timerId` without clearing would orphan the old
                // timer and let it fire spuriously later.
                this._clearTimer();
                this._armTimer(this._wait);
                this._invoke(now);
                return;
            }
        }
        if (this._timerId === null) {
            this._armTimer(this._wait);
        }
    }
    _shouldInvoke(now) {
        if (this._lastCallTime === undefined)
            return true;
        const timeSinceLastCall = now - this._lastCallTime;
        const timeSinceLastInvoke = now - this._lastInvokeTime;
        return (timeSinceLastCall >= this._wait ||
            timeSinceLastCall < 0 ||
            (this._hasMaxWait && timeSinceLastInvoke >= this._maxWait));
    }
    _remainingWait(now) {
        const timeSinceLastCall = now - this._lastCallTime;
        const timeSinceLastInvoke = now - this._lastInvokeTime;
        const timeWaiting = this._wait - timeSinceLastCall;
        return this._hasMaxWait
            ? Math.min(timeWaiting, this._maxWait - timeSinceLastInvoke)
            : timeWaiting;
    }
    _timerExpired = () => {
        // §3.4 generation guard: a timer dequeued by the host before dispose() could
        // clear it must not settle into a torn-down element. Capture the generation
        // when the timer is scheduled (via `_armTimer`) and bail if it is stale.
        if (this._timerGen !== this._gen)
            return;
        const now = Date.now();
        if (this._shouldInvoke(now)) {
            this._trailingEdge(now);
            return;
        }
        // Fired before the quiet period elapsed (a later call moved the deadline) —
        // re-arm for the remaining time instead of settling now.
        this._armTimer(this._remainingWait(now));
    };
    _leadingEdge(now) {
        this._lastInvokeTime = now;
        this._armTimer(this._wait);
        if (this._leading) {
            this._invoke(now);
        }
    }
    _trailingEdge(now) {
        this._timerId = null;
        // Only fire when there is an unconsumed payload (a call arrived since the last
        // invoke). After a lone leading fire `_pendingKind` is null, so a single pulse
        // does not double-fire on its trailing edge.
        if (this._trailing && this._pendingKind !== null) {
            this._invoke(now);
        }
        this._closeWindow();
    }
    // The window is over: drop what it did not publish. A listener of the event it did
    // publish may have scheduled the next one, whose window is open (its timer runs).
    _closeWindow() {
        if (this._timerId !== null)
            return;
        this._dropPayload();
        this._setPending(false);
    }
    _dropPayload() {
        this._pendingKind = null;
        this._pendingValue = undefined;
        this._pendingArgs = undefined;
    }
    _invoke(now) {
        this._lastInvokeTime = now;
        const kind = this._pendingKind, value = this._pendingValue, args = this._pendingArgs;
        // Mark consumed (mirrors lodash clearing `lastArgs`), before the event: what a
        // listener schedules there is the next payload.
        this._dropPayload();
        if (kind === "value") {
            this._value = value;
            this._dispatch(`${this._prefix}:settled`, { value });
        }
        else if (kind === "signal") {
            this._lastArgs = args ?? [];
            this._dispatch(`${this._prefix}:fired`, { args: this._lastArgs });
        }
    }
    _setPending(pending) {
        if (this._pending === pending)
            return;
        this._pending = pending;
        this._dispatch(`${this._prefix}:pending-changed`, pending);
    }
    _dispatch(type, detail) {
        this._target.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
    }
    // Arm the settle timer, stamping the current generation so a callback that the
    // host dequeues after a dispose() can detect it is stale (§3.4).
    _armTimer(delay) {
        this._timerGen = this._gen;
        this._timerId = setTimeout(this._timerExpired, delay);
    }
    _clearTimer() {
        if (this._timerId !== null) {
            clearTimeout(this._timerId);
            this._timerId = null;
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
    const id = triggerElement.getAttribute(config.triggerAttribute);
    if (!id)
        return;
    // Resolve the registered constructors at call time (avoids a components ⇄
    // autoTrigger import cycle, mirroring <wcs-timer>). The DOM trigger fires a
    // single coalesced pulse on the referenced <wcs-debounce> / <wcs-throttle>.
    const DebounceCtor = customElements.get(config.tagNames.debounce);
    const ThrottleCtor = customElements.get(config.tagNames.throttle);
    const el = document.getElementById(id);
    if (!el)
        return;
    const isDebounce = DebounceCtor && el instanceof DebounceCtor;
    const isThrottle = ThrottleCtor && el instanceof ThrottleCtor;
    if (!isDebounce && !isThrottle)
        return;
    // Suppress the element's default action so a debounce can fire without
    // navigating. See README "Optional DOM Triggering".
    event.preventDefault();
    el.trigger();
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

const DEFAULT_WAIT = 250;
/**
 * `<wcs-debounce>` — declarative debounce. See {@link DebounceCore} for the
 * engine. The `eventPrefix` defaults to `"wcs-debounce"`; `<wcs-throttle>`
 * subclasses this with `"wcs-throttle"` and throttle defaults.
 */
class Debounce extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static eventPrefix = "wcs-debounce";
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: makeDebounceProperties("wcs-debounce"),
        // `source` is the value-surface input (its debounced echo comes back on the
        // `value` property). `trigger` / `cancel` / `flush` are commands from the
        // Core. No momentary boolean `trigger` property exists — the signal surface
        // is driven by the `trigger` command (command-token) or a DOM click
        // (autoTrigger), which sidesteps the attribute/method name clash that forced
        // <wcs-geo>'s watch → watchPosition rename.
        inputs: [
            { name: "source" },
            { name: "wait", attribute: "wait" },
            // No `attribute` hint on leading / trailing: their setters already reflect
            // to the backing attribute themselves (the fetch-Shell idiom), and — more
            // importantly — the backing attribute is NOT the input name. `trailing`
            // reflects to the inverted `no-trailing` (default true; a bare `trailing`
            // attribute can't express false), and the `<wcs-throttle>` subclass reads
            // `leading` from the inverted `no-leading` (default on). A single
            // input-name→attribute hint can't be correct for both polarities/subclasses,
            // so binders drive these through the property setter instead.
            { name: "leading" },
            { name: "trailing" },
            { name: "maxWait", attribute: "max-wait" },
        ],
        commands: [
            { name: "trigger" },
            { name: "cancel" },
            { name: "flush" },
        ],
    };
    _core;
    _source = undefined;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new DebounceCore(this.constructor.eventPrefix, this);
        this._internals = attachCssStates(this);
        // `<wcs-throttle>` extends this class without overriding the constructor, so
        // `this.constructor` resolves to the actual subclass here too — the map key
        // tracks whichever `eventPrefix` the instance dispatches under
        // (docs/custom-state-reflection-design.md §3.4).
        const prefix = this.constructor.eventPrefix;
        wireCssStates(this, this._internals, { [`${prefix}:pending-changed`]: (d) => ({ pending: d === true }) });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Attribute accessors ---
    //
    // The setters never let setAttribute stringify null / undefined: `null`
    // removes the attribute (the default — for `trailing`, which `no-trailing`
    // carries inverted, that means on), `undefined` restores the attribute the
    // element started with (wc-bindable producer guidance P1; @wcstack/state,
    // React 19 and a direct assignment deliver it).
    get wait() {
        const attr = this.getAttribute("wait");
        if (attr === null || attr.trim() === "")
            return this._defaultWait();
        // Strict parse via Number() ("100px" -> NaN, not 100). Fall back to the
        // default for any non-finite or negative value.
        const parsed = Number(attr);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : this._defaultWait();
    }
    set wait(value) {
        reflectAttribute(this, "wait", value);
    }
    get leading() {
        return this.hasAttribute("leading");
    }
    set leading(value) {
        reflectBooleanAttribute(this, "leading", value);
    }
    // `trailing` defaults to true; the boolean `no-trailing` attribute opts out (a
    // bare `trailing` attribute can't express "false", so the negative flag carries
    // the override).
    get trailing() {
        return !this.hasAttribute("no-trailing");
    }
    set trailing(value) {
        reflectBooleanAttribute(this, "no-trailing", value == null ? value : !value);
    }
    get maxWait() {
        const attr = this.getAttribute("max-wait");
        if (attr === null || attr.trim() === "")
            return this._defaultMaxWait();
        const parsed = Number(attr);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : this._defaultMaxWait();
    }
    set maxWait(value) {
        reflectAttribute(this, "max-wait", value);
    }
    // --- Value-surface input ---
    get source() {
        return this._source;
    }
    // Not attribute-backed, and every write — `undefined` and `null` included — is
    // a value to debounce: a debouncer carries whatever its source produces.
    set source(value) {
        this._source = value;
        this._core.configure(this._options());
        this._core.setSource(value);
    }
    // --- Core delegated getters ---
    get value() {
        return this._core.value;
    }
    get fired() {
        return this._core.fired;
    }
    get pending() {
        return this._core.pending;
    }
    // --- Commands ---
    trigger(...args) {
        this._core.configure(this._options());
        this._core.trigger(...args);
    }
    cancel() {
        this._core.cancel();
    }
    flush() {
        this._core.flush();
    }
    // --- Internal ---
    // Overridden by <wcs-throttle> to bias the defaults toward throttle (leading
    // on, maxWait pinned to wait).
    _defaultWait() {
        return DEFAULT_WAIT;
    }
    // The effective `leading` value. <wcs-throttle> overrides the `leading` accessors
    // (default on, opt out via `no-leading`), so this reads whichever applies.
    _resolveLeading() {
        return this.leading;
    }
    _defaultMaxWait() {
        return undefined;
    }
    _options() {
        return {
            wait: this.wait,
            leading: this._resolveLeading(),
            trailing: this.trailing,
            maxWait: this.maxWait,
        };
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        // §4.1/§4.4 Shell SSR: expose connectedCallbackPromise backed by observe().
        // observe() is a no-op resolving once ready (the engine is command-driven).
        this._connectedCallbackPromise = this._core.observe();
    }
    // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
    // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
    // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
    connectedMoveCallback() { }
    disconnectedCallback() {
        // Drop any in-flight timer so a detached element leaks nothing, and bump the
        // Core generation so a surviving timer callback cannot settle (§3.5).
        this._core.dispose();
    }
}

/**
 * `<wcs-throttle>` — the same {@link DebounceCore} engine biased to throttle:
 * `maxWait === wait` (a fire happens at least every `wait` ms under continuous
 * input) and `leading` on by default. It advertises its own `wcs-throttle:*`
 * event namespace (via `makeDebounceProperties("wcs-throttle")`), and the Core
 * dispatches under that prefix because the constructor passes it through.
 */
class Throttle extends Debounce {
    static eventPrefix = "wcs-throttle";
    static wcBindable = {
        ...Debounce.wcBindable,
        properties: makeDebounceProperties("wcs-throttle"),
    };
    // leading defaults on for throttle; `no-leading` opts out (symmetric with the
    // inherited `no-trailing`). Both accessors are overridden: the inherited ones
    // read and write `leading`, which a throttle does not read, so `leading = false`
    // through the property (a binding) did nothing and the getter answered false
    // while leading was on. `null` removes `no-leading` (on, the default) and
    // `undefined` restores the attribute the element started with.
    get leading() {
        return !this.hasAttribute("no-leading");
    }
    set leading(value) {
        reflectBooleanAttribute(this, "no-leading", value == null ? value : !value);
    }
    // Pin maxWait to wait so throttle fires on a steady cadence; an explicit
    // `max-wait` attribute still overrides via the inherited getter.
    _defaultMaxWait() {
        return this.wait;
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
        [config.tagNames.debounce, Debounce],
        [config.tagNames.throttle, Throttle],
    ]);
}

function bootstrapDebounce(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { DebounceCore, Debounce as WcsDebounce, Throttle as WcsThrottle, bootstrapDebounce, getConfig, makeDebounceProperties };
//# sourceMappingURL=index.esm.js.map
