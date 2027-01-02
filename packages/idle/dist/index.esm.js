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
    tagNames: {
        idle: "wcs-idle",
    },
}, "[@wcstack/idle] bootstrapIdle");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/idle","version":"5.7.0"};

/** Stable error codes for `<wcs-idle>`. */
const WCS_IDLE_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    NotAllowed: "not-allowed",
    IdleError: "idle-error",
};
/** Map an idle error discriminator (`"unsupported"` or caught `Error.name`) to `WcsIoErrorInfo`. */
function deriveIdleErrorInfo(name, message) {
    if (name === "unsupported") {
        return { code: WCS_IDLE_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (name === "NotAllowedError") {
        return { code: WCS_IDLE_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
    }
    return { code: WCS_IDLE_ERROR_CODE.IdleError, phase: "execute", recoverable: false, message };
}

const MIN_THRESHOLD = 60000;
/**
 * Headless Idle Detection primitive. A thin, framework-agnostic wrapper around
 * `IdleDetector` exposed through the wc-bindable protocol.
 *
 * Reference implementation for batch2's "gesture-gated permission" archetype
 * (docs/idle-detection-tag-design.md). `requestPermission()` wraps the static,
 * user-gesture-gated `IdleDetector.requestPermission()` — this Core never
 * calls it automatically; the caller must invoke it from within a real
 * gesture handler.
 *
 * Deliberately does NOT track the 4-value permission state (prompt/granted/
 * denied/unsupported) itself: `navigator.permissions.query({name:
 * "idle-detection"})` exists, so compose with `<wcs-permission
 * name="idle-detection">` for that instead (§0). This Core only exposes the
 * actual idle state (userState/screenState) plus the one-time
 * requestPermission()/start()/stop() actions.
 */
class IdleCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "userState", event: "wcs-idle:change", semantics: "state", getter: (e) => e.detail.userState },
            { name: "screenState", event: "wcs-idle:change", semantics: "state", getter: (e) => e.detail.screenState },
            {
                name: "active",
                event: "wcs-idle:change",
                semantics: "state",
                getter: (e) => e.detail.userState === "active",
            },
            // never-throw (§3.6): requestPermission()/start() failures land here
            // instead of rejecting/throwing. Mirrors every other bidirectional IO
            // node in this batch (fetch, share, screen-orientation).
            { name: "error", event: "wcs-idle:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error` (capability-missing / not-allowed
            // / idle-error); the existing `error` property/event are unchanged. Fires
            // wcs-idle:error-info-changed. No lane — requestPermission()/start()/stop() form a
            // single command path (a 2nd start() supersedes the 1st), not competing operations.
            { name: "errorInfo", event: "wcs-idle:error-info-changed", semantics: "state" },
        ],
        // No `inputs`: the Core has no settable `threshold` state — `threshold` is a
        // per-call argument to `start(threshold)`, not a property/setter. The DOM-driven
        // `threshold` input surface belongs to the Shell (which declares it and backs it
        // with the `threshold` attribute), mirroring geolocation/intersection where the
        // Core declares no inputs and the Shell adds them.
        commands: [
            { name: "requestPermission", async: true },
            { name: "start", async: true },
            { name: "stop" },
        ],
    };
    _target;
    _userState = null;
    _screenState = null;
    _error = null;
    // Additive failure taxonomy, kept strictly in sync with `_error` (derived on
    // every _setError, cleared to null when error clears). The two transition together.
    _errorInfo = null;
    _detector = null;
    _abortController = null;
    // Generation guard (§3.4): bumped on dispose()/stop() and each start().
    _gen = 0;
    // SSR (§3.8): never auto-starts on connect, so there is no probe to await —
    // readiness is always immediate (docs/idle-detection-tag-design.md §7).
    _ready = Promise.resolve();
    /**
     * Whether `[wcs/command-not-ready]` was said in this outage: a `start()` refused for want of the
     * idle-detection permission detects nothing, and `error` alone told only a page that binds it
     * (as `<wcs-notify>`'s `notify()`, docs/v4-direction-2026-10.md, the I/O command policy). Said
     * once per outage: a `start()` that succeeds resets it. A missing API is not warned about: that
     * is the `unsupported` path (`error`, `capability-missing`), not a command that came too early.
     */
    _toldNotReady = false;
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    get userState() {
        return this._userState;
    }
    get screenState() {
        return this._screenState;
    }
    get active() {
        return this._userState === "active";
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-idle:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    // Lifecycle (§3.5). observe() is a synchronous no-op: unlike most IO nodes,
    // this Core deliberately does NOT auto-start on connect (§6) — permission
    // is gesture-gated, so attempting start() before it is granted is
    // guaranteed to fail.
    observe() {
        return this._ready;
    }
    dispose() {
        this.stop();
    }
    _api() {
        const g = globalThis;
        return typeof g.IdleDetector === "function" ? g.IdleDetector : undefined;
    }
    _setState(userState, screenState) {
        if (this._userState === userState && this._screenState === screenState)
            return;
        this._userState = userState;
        this._screenState = screenState;
        this._target.dispatchEvent(new CustomEvent("wcs-idle:change", {
            detail: { userState, screenState },
            bubbles: true,
        }));
    }
    // `name` is the discriminator for the additive `errorInfo` taxonomy only (it
    // stays out of the public `error` shape): the synthetic unsupported marker has
    // no `.name`, so the unsupported call sites pass an explicit `"unsupported"`
    // hint (storage/screen-orientation-style — avoids coupling to `error.message`),
    // while the caught paths pass the wrapped rejection's `Error.name` (`e?.name`).
    // `null` clears (no name).
    _setError(error, name) {
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // discriminator + extracted message (or null on clear). Fires before the `error`
        // event so an observer binding both sees the classification first, mirroring the
        // io-node family.
        this._commitErrorInfo(error === null ? null : deriveIdleErrorInfo(name, this._errorInfoMessage(error)));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-idle:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Extract a serializable string message for `errorInfo` WITHOUT normalizing the
    // public `error` shape. The public error is either the synthetic `{ message }`
    // (unsupported) or a wrapped `{ error: e }` (a caught rejection). For the wrapped
    // form the meaningful message lives on `e`, so unwrap one level before reading
    // `.message`; a non-conformant / nullish value (e.g. `Promise.reject(undefined)`)
    // falls back to `String(...)` so it still classifies instead of throwing
    // (never-throw §3.6).
    _errorInfoMessage(error) {
        const src = error != null && typeof error === "object" && "error" in error ? error.error : error;
        return typeof src?.message === "string" ? src.message : String(src);
    }
    // Called only from _setError (which already same-value-guards on the error
    // reference), so errorInfo transitions exactly when error does — no separate
    // guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-idle:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    /**
     * Wraps the static, user-gesture-gated `IdleDetector.requestPermission()`.
     * MUST be invoked from within a real user gesture handler by the caller —
     * this Core cannot manufacture one. never-throw: a gesture-context
     * rejection resolves to `"denied"` and lands in `error`. Gesture violation
     * and an actual "denied" outcome are not distinguished — both mean "not
     * usable right now" (§4.1).
     */
    async requestPermission() {
        const Ctor = this._api();
        if (!Ctor) {
            this._setError({ message: "IdleDetector is not supported in this browser" }, "unsupported");
            return "denied";
        }
        try {
            const result = await Ctor.requestPermission();
            // Symmetric with start()'s success path: any settled (non-throwing)
            // outcome — granted or a plain "denied" — supersedes a stale error from
            // an earlier attempt (e.g. a prior gesture-context rejection).
            this._setError(null);
            return result === "granted" ? "granted" : "denied";
        }
        catch (e) {
            this._setError({ error: e }, e?.name);
            return "denied";
        }
    }
    /**
     * Start an idle-detection session. `threshold` (ms) must be >= 60000 per
     * spec — not validated here (§3): an out-of-range value is left to the
     * browser's own TypeError, which never-throw absorbs into `error`.
     */
    async start(threshold = MIN_THRESHOLD) {
        this.stop(); // supersede any in-flight session (mirrors FetchCore's "cancel then start")
        const Ctor = this._api();
        if (!Ctor) {
            this._setError({ message: "IdleDetector is not supported in this browser" }, "unsupported");
            return;
        }
        const ac = new AbortController();
        this._abortController = ac;
        const gen = ++this._gen;
        try {
            const detector = new Ctor();
            detector.addEventListener("change", this._onChange);
            this._detector = detector;
            await detector.start({ threshold, signal: ac.signal });
            if (gen !== this._gen)
                return; // stale (stop()/dispose() ran during the await)
            // ready again: a start refused in the next outage is said again
            this._toldNotReady = false;
            this._setError(null);
            if (gen !== this._gen)
                return; // a listener of that event stopped, or started another session
            this._setState(detector.userState, detector.screenState);
        }
        catch (e) {
            // No separate AbortError check: stop()/dispose() bump `_gen` *before*
            // calling `ac.abort()` (see stop() below), so a stop()-triggered
            // AbortError always has a stale `gen` here and is already caught by
            // the check above. The signal is private and never exposed, so an
            // AbortError from any other source cannot occur.
            if (gen !== this._gen)
                return;
            // Tear down the failed session's listener/controller (mirrors stop()):
            // without this, the failed `_detector` stays wired to `_onChange` and a
            // later `change` on that same (never-truly-started) instance would
            // still write state, contradicting the error just recorded.
            this._detector?.removeEventListener("change", this._onChange);
            this._detector = null;
            this._abortController = null;
            this._setError({ error: e }, e?.name);
            if (e?.name === "NotAllowedError")
                this._warnNotReady();
        }
    }
    _warnNotReady() {
        if (this._toldNotReady)
            return;
        this._toldNotReady = true;
        console.warn("[@wcstack/idle] [wcs/command-not-ready] start() was refused: the idle-detection permission is not granted " +
            "(NotAllowedError), so nothing is detected. It goes to `error` too (`not-allowed`). Ask with " +
            "requestPermission() first (from a user gesture), and start once it is granted. " +
            "(Said once until a start() succeeds again.)", this._target);
    }
    /** Stop the current session (if any) and detach its listener. Safe to call when not started. */
    stop() {
        this._gen++;
        this._abortController?.abort();
        this._abortController = null;
        if (this._detector) {
            this._detector.removeEventListener("change", this._onChange);
            this._detector = null;
        }
    }
    _onChange = (event) => {
        const detector = event.target;
        this._setState(detector.userState, detector.screenState);
    };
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
 * `<wcs-idle>` — declarative Idle Detection API primitive.
 *
 * Does NOT auto-start on connect (docs/idle-detection-tag-design.md §6): the
 * permission gate sits in front of `start()`, so an unconditional
 * connectedCallback start would be guaranteed to fail before permission is
 * granted. Callers drive `requestPermission()` → `start()` explicitly, e.g.
 * from a click handler.
 *
 * Compose with `<wcs-permission name="idle-detection">` for prompt/granted/
 * denied status — this Shell only exposes the actual idle state.
 */
class WcsIdle extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...IdleCore.wcBindable,
        inputs: [
            { name: "threshold", attribute: "threshold" },
        ],
        // Core の commands をそのまま継承（単一情報源）。
        commands: IdleCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new IdleCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-idle:change": (d) => ({ active: d.userState === "active" }),
            "wcs-idle:error": (d) => ({ error: d != null }),
        });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- Attribute accessors ---
    /**
     * Minimum idle time (ms) before `userState` becomes `"idle"`. This value is
     * read only at `start()` time — there is no `attributeChangedCallback`
     * (deliberately not declared in `observedAttributes`, mirroring
     * `<wcs-gyroscope>`'s `frequency`), so mutating the attribute/property on an
     * already-running session has no effect until the caller `stop()`s and
     * `start()`s again.
     */
    get threshold() {
        const attr = this.getAttribute("threshold");
        // An absent, empty, or whitespace-only attribute all mean "no value
        // supplied" and must fall back to the default — without this check,
        // `Number("")`/`Number("  ")` coerce to `0` (finite), which would slip
        // past the `Number.isFinite` fallback below and silently return `0`
        // instead of the documented 60000ms default.
        if (attr === null || attr.trim() === "")
            return 60000;
        const n = Number(attr);
        return Number.isFinite(n) ? n : 60000;
    }
    // Never lets setAttribute stringify null / undefined: `null` removes the
    // attribute (the 60000ms default), `undefined` restores the attribute the
    // element started with (wc-bindable producer guidance P1; @wcstack/state,
    // React 19 and a direct assignment deliver it).
    set threshold(value) {
        reflectAttribute(this, "threshold", value);
    }
    // --- Core delegated getters ---
    get userState() {
        return this._core.userState;
    }
    get screenState() {
        return this._core.screenState;
    }
    get active() {
        return this._core.active;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Commands (delegated to Core) ---
    requestPermission() {
        return this._core.requestPermission();
    }
    // Anything that is not a number in `threshold`'s place — the event an `on…: $command.x` binding emits
    // first — is not a threshold: a "Start" button wired straight to the token starts with the attribute's.
    start(threshold) {
        return this._core.start(typeof threshold === "number" ? threshold : this.threshold);
    }
    stop() {
        this._core.stop();
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        // No auto-start (§6) — observe() is a synchronous no-op, kept only for
        // API uniformity with other IO nodes' lifecycle.
        this._connectedCallbackPromise = this._core.observe();
    }
    // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
    // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
    // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
    connectedMoveCallback() { }
    disconnectedCallback() {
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
        [config.tagNames.idle, WcsIdle],
    ]);
}

function bootstrapIdle(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { IdleCore, WCS_IDLE_ERROR_CODE, WcsIdle, bootstrapIdle, getConfig };
//# sourceMappingURL=index.esm.js.map
