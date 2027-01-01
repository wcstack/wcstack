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
        screenOrientation: "wcs-screen-orientation",
    },
}, "[@wcstack/screen-orientation] bootstrapScreenOrientation");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/screen-orientation","version":"5.6.0"};

/** Stable error codes for `<wcs-screen-orientation>`. */
const WCS_SCREEN_ORIENTATION_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    NotAllowed: "not-allowed",
    Aborted: "aborted",
    OrientationError: "orientation-error",
};
/** Map a screen-orientation error discriminator (`"unsupported"` or `Error.name`) to `WcsIoErrorInfo`. */
function deriveScreenOrientationErrorInfo(name, message) {
    if (name === "unsupported") {
        return { code: WCS_SCREEN_ORIENTATION_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (name === "NotAllowedError" || name === "NotSupportedError" || name === "SecurityError") {
        return { code: WCS_SCREEN_ORIENTATION_ERROR_CODE.NotAllowed, phase: "execute", recoverable: false, message };
    }
    if (name === "AbortError") {
        return { code: WCS_SCREEN_ORIENTATION_ERROR_CODE.Aborted, phase: "execute", recoverable: true, message };
    }
    return { code: WCS_SCREEN_ORIENTATION_ERROR_CODE.OrientationError, phase: "execute", recoverable: false, message };
}

const UNSUPPORTED_SNAPSHOT = Object.freeze({
    type: null,
    angle: null,
});
// Shared reference so the same-value guard in `_setError` (§3.3 MUST) actually
// suppresses a redundant redispatch across repeated unsupported lock()/unlock()
// calls. A freshly-allocated `{ message: "unsupported" }` literal at each call
// site would compare unequal to itself by reference and defeat the guard.
const UNSUPPORTED_ERROR = Object.freeze({ message: "unsupported" });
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
class ScreenOrientationCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "type", event: "wcs-orientation:change", semantics: "state", getter: (e) => e.detail.type },
            { name: "angle", event: "wcs-orientation:change", semantics: "state", getter: (e) => e.detail.angle },
            {
                name: "portrait",
                event: "wcs-orientation:change",
                semantics: "state",
                getter: (e) => e.detail.type?.startsWith("portrait") ?? false,
            },
            {
                name: "landscape",
                event: "wcs-orientation:change",
                semantics: "state",
                getter: (e) => e.detail.type?.startsWith("landscape") ?? false,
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
    _target;
    _snapshot = UNSUPPORTED_SNAPSHOT;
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
    _error = null;
    // Additive failure taxonomy, kept strictly in sync with `_error` (derived on
    // every _setError, cleared to null when error clears). Sticky across
    // dispose()/observe() exactly like `_error` — the two transition together.
    _errorInfo = null;
    // `supported` as last dispatched (never the value itself — the getter probes at
    // call time). Starts at false, so observe() announces a page that has the API.
    _supportedPublished = false;
    // The live ScreenOrientation object the `change` listener is attached to
    // (kept so dispose() can remove it precisely; not read for anything else).
    _orientation = null;
    // True once observe() has attached the live listener (or determined there is
    // nothing to attach to). Guards observe() so a redundant call does not
    // re-subscribe; dispose() resets it so a later observe() resumes cleanly.
    _subscribed = false;
    // Generation guard for the `lock()`/`unlock()` COMMAND path only (§6.2). This
    // is entirely independent of monitoring (§6.1, which needs no `_gen` at all
    // because subscribing to `change` is fully synchronous). `lock()` is
    // asynchronous and in-flight: an old `lock()` call resolving after a newer
    // `lock()`/`unlock()` call (or a dispose()) must not clobber the state that
    // call already established. Bumped by every lock() start, by unlock(), and
    // by dispose().
    _gen = 0;
    // SSR (§3.8): no asynchronous probe to await for monitoring — observe()
    // completes synchronously, so readiness is immediate.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    get type() {
        return this._snapshot.type;
    }
    get angle() {
        return this._snapshot.angle;
    }
    get portrait() {
        return this._snapshot.type?.startsWith("portrait") ?? false;
    }
    get landscape() {
        return this._snapshot.type?.startsWith("landscape") ?? false;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-orientation:error-info-changed`), derived from `error`; the existing
     * `error` property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /**
     * Whether this page has `screen.orientation` — that is, whether `type` / `angle`
     * can be monitored. Probed at call time (never cached). It does NOT say `lock()`
     * will hold: Safari has no `lock()`, a desktop refuses it, and elsewhere it needs
     * fullscreen — that is known only by trying it (`error` / `errorInfo`). A
     * wc-bindable output (event `wcs-orientation:supported-changed`).
     */
    get supported() {
        return this._api() !== undefined;
    }
    // Lifecycle (§3.5). Idempotent: a second observe() while already subscribed
    // is a no-op (no double listener, no redundant dispatch). Synchronous overall
    // (no probe to await), so the returned promise is only for API uniformity
    // with other IO nodes.
    observe() {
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
        if (this._subscribed)
            this._apply(this._read());
        return this._ready;
    }
    dispose() {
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
    async lock(orientation) {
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
            if (gen !== this._gen)
                return;
            this._setError(null);
        }
        catch (e) {
            if (gen !== this._gen)
                return;
            this._setError(e, e?.name);
        }
    }
    /**
     * Release a previously requested orientation lock. Synchronous (mirrors the
     * platform API) — no promise to await, no rejection to absorb. Bumps `_gen`
     * so an in-flight `lock()` cannot resolve after this call and overwrite the
     * state unlock() just established (§6.2).
     */
    unlock() {
        this._gen++;
        const api = this._api();
        if (!api || typeof api.unlock !== "function") {
            this._setError(UNSUPPORTED_ERROR, "unsupported");
            return;
        }
        try {
            api.unlock();
            this._setError(null);
        }
        catch (e) {
            this._setError(e, e?.name);
        }
    }
    // API resolution is call-time, never cached (§3.7, §7): lets tests
    // install/remove screen.orientation freely and lets an unsupported
    // environment be detected correctly on every observe()/command call.
    _api() {
        return typeof screen !== "undefined" && screen.orientation ? screen.orientation : undefined;
    }
    _read() {
        const o = this._api();
        if (!o) {
            return UNSUPPORTED_SNAPSHOT;
        }
        return {
            type: typeof o.type === "string" ? o.type : null,
            angle: typeof o.angle === "number" ? o.angle : null,
        };
    }
    _onChange = () => {
        this._apply(this._read());
    };
    // `supported` is probed at call time, so there is no stored value to set: this
    // dispatches the current one when it differs from the last one dispatched
    // (same-value guard). A state binding reads the property when it attaches; the
    // event is for every other listener.
    _publishSupported() {
        const supported = this.supported;
        if (this._supportedPublished === supported)
            return;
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
    _setError(error, name) {
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // discriminator (or null on clear). Fires before the `error` event so an
        // observer binding both sees the classification first, mirroring the io-node
        // family.
        this._commitErrorInfo(error === null ? null : deriveScreenOrientationErrorInfo(name, this._errorInfoMessage(error)));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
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
    _errorInfoMessage(error) {
        return typeof error?.message === "string" ? error.message : String(error);
    }
    // Called only from _setError (which already same-value-guards on the error
    // reference), so errorInfo transitions exactly when error does — no separate
    // guard needed here.
    _commitErrorInfo(info) {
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
    _apply(next) {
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

/**
 * `<wcs-screen-orientation>` — declarative Screen Orientation API monitor +
 * command node.
 *
 * The Shell is as small as `<wcs-network>` (docs/screen-orientation-tag-design.md
 * §3, §10): no attributes at all. `screen.orientation` is a single global with
 * nothing to configure, unlike target-based nodes (`intersection`/`resize`) or
 * descriptor-based ones (`permission`). Unlike `network`, though, this Shell is
 * bidirectional: it also delegates the `lock()`/`unlock()` commands.
 */
class WcsScreenOrientation extends HTMLElement {
    // SSR (§4.4): observe() completes synchronously, but the Shell still exposes
    // connectedCallbackPromise so the state binder can await it uniformly across
    // all IO nodes before snapshotting.
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...ScreenOrientationCore.wcBindable,
        inputs: [],
        // Core の commands をそのまま継承（単一情報源）。network/permission と同型。
        commands: ScreenOrientationCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new ScreenOrientationCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-orientation:change": (d) => ({
                portrait: d.type?.startsWith("portrait") ?? false,
                landscape: d.type?.startsWith("landscape") ?? false,
            }),
            "wcs-orientation:error": (d) => ({ error: d != null }),
        });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- Core delegated getters ---
    get type() {
        return this._core.type;
    }
    get angle() {
        return this._core.angle;
    }
    get portrait() {
        return this._core.portrait;
    }
    get landscape() {
        return this._core.landscape;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    // Probed at call time by the Core (never cached), so a binding that reads it when
    // it attaches gets the right value without waiting for an event.
    get supported() {
        return this._core.supported;
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Commands (delegated to Core) ---
    lock(orientation) {
        return this._core.lock(orientation);
    }
    unlock() {
        this._core.unlock();
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        // observe() publishes `supported` (wcs-orientation:supported-changed) when it
        // differs from the last value dispatched, then the snapshot.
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
        [config.tagNames.screenOrientation, WcsScreenOrientation],
    ]);
}

function bootstrapScreenOrientation(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { ScreenOrientationCore, WCS_SCREEN_ORIENTATION_ERROR_CODE, WcsScreenOrientation, bootstrapScreenOrientation, getConfig };
//# sourceMappingURL=index.esm.js.map
