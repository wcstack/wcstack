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
        pointerLock: "wcs-pointer-lock",
    },
}, "[@wcstack/pointer-lock] bootstrapPointerLock");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/pointer-lock","version":"5.3.0"};

/**
 * pointerLockCapabilities.ts
 *
 * Pointer Lock node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。pointer-lock は referenced element を操作するモニタ的ノードで競合 operation
 * を持たないため lane は無く、error taxonomy(errorInfo)のみを採用する。
 *
 * `_setError` は合成 `{ message }`(target 未解決 / API 非対応)と caught 例外
 * (`NotAllowedError` / `TypeError` = user gesture 外の requestPointerLock 拒否)を混在
 * 受理する。呼出側が明示 `kind` を渡して合成側を曖昧さ無く分類し、caught は `.name` で
 * 分類する(fullscreen と同じ discriminator 方式)。
 */
/** 安定した pointer-lock error code(taxonomy)。値は公開キーとして固定。 */
const WCS_POINTER_LOCK_ERROR_CODE = {
    /** Pointer Lock API 非対応。 */
    CapabilityMissing: "capability-missing",
    /** target selector が要素に解決しない等の入力不備。 */
    InvalidArgument: "invalid-argument",
    /** `NotAllowedError` / `TypeError` — user gesture 外での要求拒否。 */
    NotAllowed: "not-allowed",
    /** その他の caught 例外。 */
    PointerLockError: "pointer-lock-error",
};
function messageOf(error) {
    return typeof error?.message === "string"
        ? error.message
        : String(error);
}
/**
 * pointer-lock の失敗を serializable な error taxonomy に写す。`kind` は合成エラーの
 * 呼出側が渡す明示 discriminator(`capability-missing` / `invalid-argument`)。未指定は
 * caught 例外を意味し、`.name` で分類する。`NotAllowedError` / `TypeError` は user
 * gesture 内で再試行すれば成功しうるため recoverable=true。
 */
function derivePointerLockErrorInfo(error, kind) {
    const message = messageOf(error);
    if (kind === "capability-missing") {
        return { code: WCS_POINTER_LOCK_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (kind === "invalid-argument") {
        return { code: WCS_POINTER_LOCK_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
    }
    const name = error?.name;
    if (name === "NotAllowedError" || name === "TypeError") {
        return { code: WCS_POINTER_LOCK_ERROR_CODE.NotAllowed, phase: "execute", recoverable: true, message };
    }
    return { code: WCS_POINTER_LOCK_ERROR_CODE.PointerLockError, phase: "execute", recoverable: false, message };
}

// What a refusal that arrives as an event is reported as. The event carries no
// reason, so the message says no more than that; `NotAllowedError` puts it in
// the `not-allowed` class (recoverable: a request from a user gesture may pass).
function refusedByEvent() {
    return new DOMException("The browser refused the pointer lock request.", "NotAllowedError");
}
/**
 * Headless Pointer Lock primitive. A thin, framework-agnostic wrapper around
 * the Pointer Lock API (`Element.requestPointerLock()` /
 * `document.exitPointerLock()` / `document.pointerLockElement` / the
 * `document`-scoped `pointerlockchange` event) exposed through the
 * wc-bindable protocol.
 *
 * This Core follows the same basic pattern as `FullscreenCore`
 * (docs/fullscreen-tag-design.md, referenced by docs/pointer-lock-tag-design.md
 * §1): target resolution happens in the Shell, `pointerlockchange` is
 * subscribed on `document` (not on the target element) and each instance
 * self-filters by comparing `document.pointerLockElement` against its own
 * resolved target, API resolution is call-time (never cached) and probes the
 * standard name before the legacy (`webkit`-prefixed) name, and a single
 * Core-level `_gen` generation guard protects the asynchronous
 * `requestPointerLock()` call from stale resolution after dispose().
 *
 * Key difference from Fullscreen (docs/pointer-lock-tag-design.md §2):
 * `exitPointerLock()` is a *synchronous* platform API (it returns `void`, not
 * a `Promise`), so the Core's `exitPointerLock()` command is synchronous too
 * and carries no `_gen` guard of its own — it is wrapped in `try/catch` only
 * as a defensive measure (never-throw), not because it can go stale.
 *
 * Scope note (docs/pointer-lock-tag-design.md §3): `movementX`/`movementY`
 * are intentionally NOT exposed by this Core (v1 scope). They are
 * high-frequency `mousemove` data unsuited to the same-value-guarded
 * declarative `properties` surface; see the design doc for the rationale and
 * the planned `debounce`/`throttle`-based opt-in for a future version.
 */
class PointerLockCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        // `active`'s CustomEvent detail is the bare boolean value itself — no
        // getter needed (docs/pointer-lock-tag-design.md §2). This differs from
        // FullscreenCore's `{ active }`-shaped detail + getter.
        properties: [
            { name: "active", event: "wcs-pointer-lock:change", semantics: "state" },
            // `error` / `errorInfo` are observable failure outputs. Historically `error`
            // was an imperative getter with no event; both are now bindable (event-backed)
            // so `data-wcs` / bind() can observe a request/exit failure. `errorInfo` is the
            // additive serializable taxonomy (stable code / phase / recoverable) derived
            // from `error`; the `error` value shape is unchanged. No lane — pointer-lock
            // drives a referenced element, not a competing operation.
            { name: "error", event: "wcs-pointer-lock:error", semantics: "state" },
            { name: "errorInfo", event: "wcs-pointer-lock:error-info-changed", semantics: "state" },
            // Whether this page has the Pointer Lock API (an element has
            // requestPointerLock() or the prefixed name). Computed at call time; the
            // event carries the boolean and fires from observe() when it differs from
            // the last value dispatched.
            { name: "supported", event: "wcs-pointer-lock:supported-changed", semantics: "state" },
        ],
        commands: [
            { name: "requestPointerLock", async: true },
            // Synchronous platform API (document.exitPointerLock() returns void) —
            // no `async` flag (docs/pointer-lock-tag-design.md §2).
            { name: "exitPointerLock" },
        ],
    };
    _target;
    _active = false;
    _error = null;
    _errorInfo = null;
    // The element this instance last resolved requestPointerLock()/observe()
    // against, kept so the document-scoped `pointerlockchange` handler can
    // self-filter under multiple concurrent instances (docs/fullscreen-tag-design.md
    // §2.1, inherited verbatim by pointer-lock per docs/pointer-lock-tag-design.md §1).
    _resolvedTarget = null;
    // True once observe() has attached the live `document` listener. Guards
    // observe() so a redundant call does not re-subscribe; dispose() resets it
    // so a later observe() resumes cleanly.
    _subscribed = false;
    // Core-level generation guard (§3.4 of the guidelines / §6 of
    // fullscreen-tag-design.md): requestPointerLock() is asynchronous and needs it.
    // exitPointerLock() is synchronous; one that releases a lock bumps it, since it
    // supersedes a request still waiting for its answer.
    _gen = 0;
    // The request this instance made that an event may still answer, or null.
    // Chromium and WebKit answer with the call's promise; Firefox (and the prefixed
    // API) return nothing and answer with pointerlockchange / pointerlockerror on
    // the document. A pointerlockerror is this instance's only while this is set
    // and waiting — the event does not say whose request failed.
    _request = null;
    // The generation in which exitPointerLock() found nothing locked to release. While
    // it is the current one, exitPointerLock() is the last command: a lock the browser
    // grants later is released at once (_leaveIfAsked()).
    _leaveGen = -1;
    // `supported` as last dispatched (never the value itself — the getter probes at
    // call time). Starts at false, so observe() announces a page that has the API.
    _supportedPublished = false;
    // SSR (§3.8): no asynchronous probe to await — observe() completes
    // synchronously, so readiness is immediate.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    get active() {
        return this._active;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-pointer-lock:error-info-changed`), derived from `error`; the existing
     * `error` value shape is unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /**
     * Whether this page has the Pointer Lock API right now: an element has
     * `requestPointerLock()` (or the prefixed `webkitRequestPointerLock()`). Probed
     * at call time, never cached. No Permissions-Policy feature governs pointer
     * lock, so there is no policy to ask. It does not say that a request will
     * succeed (that needs a user gesture, and a sandboxed `<iframe>` needs
     * `allow-pointer-lock`). A wc-bindable output (event
     * `wcs-pointer-lock:supported-changed`).
     */
    get supported() {
        const proto = Element.prototype;
        return typeof proto.requestPointerLock === "function" || typeof proto.webkitRequestPointerLock === "function";
    }
    // Lifecycle (§3.5). Idempotent: a second observe() while already subscribed
    // updates the tracked resolved target without re-subscribing to `document`.
    // Also publishes `supported` when it differs from the last value dispatched.
    observe(target) {
        this._resolvedTarget = target;
        // Subscribed before the event: a listener that disposes there takes these off too.
        if (!this._subscribed) {
            this._subscribed = true;
            document.addEventListener(this._pointerLockChangeEventName(), this._onChange);
            document.addEventListener(this._pointerLockErrorEventName(), this._onLockError);
        }
        this._publishSupported();
        this._applyActive();
        return this._ready;
    }
    dispose() {
        this._gen++; // invalidate any in-flight requestPointerLock() resolution
        this._request = null;
        if (this._subscribed) {
            this._subscribed = false;
            document.removeEventListener(this._pointerLockChangeEventName(), this._onChange);
            document.removeEventListener(this._pointerLockErrorEventName(), this._onLockError);
        }
        this._resolvedTarget = null;
        // A disposed Core hears no pointerlockchange, so it can no longer vouch for
        // `active`: publish false through the normal setter (timing contract §22 — a
        // disconnect publishes what it changes). The lock itself is not released
        // here; observe() re-reads the truth — publishing true again — on the next
        // connect.
        this._setActive(false);
    }
    /**
     * Request pointer lock on `element`. Never-throw: a missing API or a
     * rejected promise (e.g. called outside a user-gesture context —
     * `NotAllowedError`, docs/fullscreen-tag-design.md §3) is captured into
     * `error` rather than propagated. `element` may be `null` when the Shell's
     * `target` selector did not resolve (docs/pointer-lock-tag-design.md §1
     * defers error representation to FullscreenCore verbatim — this null-target
     * case mirrors `FullscreenCore.requestFullscreen(null)`,
     * docs/fullscreen-tag-design.md §6): distinct from "API is not supported"
     * below, so a typo'd selector doesn't masquerade as an unsupported platform.
     */
    async requestPointerLock(element) {
        const gen = ++this._gen;
        this._resolvedTarget = element;
        this._request = null; // this call supersedes the request before it
        if (!element) {
            this._setError({ message: "Pointer Lock target could not be resolved." }, "invalid-argument");
            return;
        }
        const fn = this._requestPointerLockFn(element);
        if (!fn) {
            // Resolved synchronously in the same tick as the call — dispose()
            // cannot have run yet, so no staleness check is needed here (matches
            // the reference `requestFullscreen()` implementation,
            // docs/fullscreen-tag-design.md §6).
            this._setError({ message: "Pointer Lock API is not supported." }, "capability-missing");
            return;
        }
        const request = { waiting: false, refused: false };
        this._request = request;
        try {
            // fn is already bound to `element` by _requestPointerLockFn().
            const result = fn();
            if (typeof result?.then === "function") {
                // Chromium and WebKit: the call's promise answers this request, and it
                // alone. They fire pointerlockerror for the same refusal as well — WebKit
                // before it rejects the promise — and the rejection carries the reason,
                // so the event is not this request's answer.
                this._request = null;
                await result;
                if (gen === this._gen) { // otherwise stale
                    this._setError(null);
                    this._applyActive();
                }
                this._leaveIfAsked();
                return;
            }
            // Firefox (and the prefixed API) return nothing: the answer is a
            // pointerlockchange or a pointerlockerror on the document.
            if (request.refused) {
                // The event fired inside the call itself.
                this._request = null;
                this._setError(refusedByEvent());
                return;
            }
            // The request is made: the failure before it is no longer the latest
            // attempt's. From here the events answer.
            this._setError(null);
            this._applyActive();
            request.waiting = true; // harmless on a request a listener of those events replaced
        }
        catch (e) {
            if (gen !== this._gen)
                return; // stale
            this._request = null;
            this._setError(e);
        }
    }
    /**
     * Exit pointer lock. Synchronous platform API (docs/pointer-lock-tag-design.md
     * §2) — returns `void`, not a `Promise`. Silent no-op when nothing is
     * currently locked or the API is unsupported (mirrors
     * `FullscreenCore.exitFullscreen()`'s no-op contract,
     * docs/fullscreen-tag-design.md §7). Wrapped in try/catch defensively: even
     * though the platform API is synchronous and documented as not throwing in
     * this case, a synchronous throw from a non-conformant/fake implementation
     * must never escape (never-throw).
     *
     * While the browser has not answered a request yet, there is nothing to release
     * either: the request goes on (a refusal still reaches `error`), and the lock is
     * released as soon as it is granted.
     */
    exitPointerLock() {
        try {
            if (this._pointerLockElement() === null) { // already unlocked: silent no-op
                this._leaveGen = this._gen; // but a lock a pending request would take is released
                return;
            }
            const fn = this._exitPointerLockFn();
            if (!fn)
                return; // unsupported: silent no-op (semantically already "not locked")
            this._gen++; // an exit that runs supersedes a request still waiting for its answer
            this._request = null;
            fn();
            this._setError(null);
            this._applyActive();
        }
        catch (e) {
            this._setError(e);
        }
    }
    // A request was granted. If exitPointerLock() was called while the browser had not
    // answered it, and nothing since, release the lock now.
    _leaveIfAsked() {
        if (this._leaveGen === this._gen)
            this.exitPointerLock();
    }
    // --- API resolution (call-time, never cached — §3.7) ---
    // Resolved from `Element.prototype` rather than `el.requestPointerLock`
    // directly: when `target="self"`, `el` is the `<wcs-pointer-lock>` Shell
    // itself, whose own class declares an instance method also named
    // `requestPointerLock()` (the wcBindable command). Reading the property off
    // the instance would pick up that Shell method instead of the native
    // platform API and recurse infinitely (Shell.requestPointerLock() ->
    // Core.requestPointerLock() -> resolves "el.requestPointerLock" -> the same
    // Shell method again). Going through `Element.prototype` sidesteps the name
    // collision — note this does NOT pick up an override on a subclass's own
    // prototype (e.g. `WcsPointerLock.prototype`); it deliberately jumps
    // straight to the platform-defined layer. Both the standard and legacy name
    // are resolved the same way, for symmetry — matching FullscreenCore's
    // `_elementFullscreenFn` (docs/fullscreen-tag-design.md §4) ONLY in that one
    // respect. Unlike that Core, this one does not check `el`'s own properties
    // first: there is no test-stub/per-element monkey-patch path to accommodate
    // here (mocks.ts installs the fakes directly on `Element.prototype`), so it
    // goes straight there for both names.
    _requestPointerLockFn(el) {
        const proto = Element.prototype;
        const standard = proto.requestPointerLock;
        if (typeof standard === "function")
            return standard.bind(el);
        const legacy = proto.webkitRequestPointerLock;
        return typeof legacy === "function" ? legacy.bind(el) : undefined;
    }
    _exitPointerLockFn() {
        const d = document;
        return d.exitPointerLock?.bind(document) ?? d.webkitExitPointerLock?.bind(document);
    }
    _pointerLockElement() {
        const d = document;
        return d.pointerLockElement ?? d.webkitPointerLockElement ?? null;
    }
    _pointerLockChangeEventName() {
        return "onpointerlockchange" in document ? "pointerlockchange" : "webkitpointerlockchange";
    }
    _pointerLockErrorEventName() {
        return "onpointerlockerror" in document ? "pointerlockerror" : "webkitpointerlockerror";
    }
    _onChange = () => {
        // The target is locked: a request that was waiting for its answer has it. Taken
        // off before the event: a listener may make the next request there.
        const granted = this._request !== null && this._isActive();
        if (granted)
            this._request = null;
        this._applyActive();
        if (granted)
            this._leaveIfAsked();
    };
    // A refusal that arrives as an event. Firefox reports a refused
    // requestPointerLock() (no user gesture, say) only here — the call returns no
    // promise to reject. A request whose call returned a promise is not waiting
    // for this event (`_request` is null from the moment the call returned), so a
    // refusal the promise reports is never reported a second time. The event fires
    // on the document without saying whose request failed: with no request waiting
    // here, it is another instance's (or the page's own call) and is ignored.
    _onLockError = () => {
        const request = this._request;
        if (request === null)
            return;
        if (!request.waiting) {
            // Inside the platform call: whether a promise answers is not known yet.
            request.refused = true;
            return;
        }
        this._request = null;
        this._setError(refusedByEvent());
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
        this._target.dispatchEvent(new CustomEvent("wcs-pointer-lock:supported-changed", {
            detail: supported,
            bubbles: true,
        }));
    }
    // Self-filter (docs/fullscreen-tag-design.md §2.1): compares against this
    // instance's own resolved target, not merely "is *something* locked" — so
    // multiple concurrent instances each report the correct `active` value.
    _applyActive() {
        this._setActive(this._isActive());
    }
    _isActive() {
        return this._resolvedTarget !== null && this._pointerLockElement() === this._resolvedTarget;
    }
    // Same-value guard (MUST, §3.3 of the guidelines). detail itself is the
    // bare boolean value (no getter needed) per docs/pointer-lock-tag-design.md
    // §2 — unlike FullscreenCore's `{ active }`-shaped detail + getter.
    _setActive(v) {
        if (this._active === v)
            return;
        this._active = v;
        this._target.dispatchEvent(new CustomEvent("wcs-pointer-lock:change", {
            detail: v,
            bubbles: true,
        }));
    }
    // `kind` is an explicit taxonomy discriminator passed only from the synthetic
    // error sites (unsupported / unresolved target); caught exceptions pass no kind
    // and are classified by their `.name`. Both `error` and the additive `errorInfo`
    // are now event-backed so a request/exit failure is observable via bind().
    _setError(error, kind) {
        // Same-value guard on reference: each failure builds a fresh object and the
        // clear path passes the literal null, so this only suppresses redundant
        // null→null (a successful request/exit clearing an already-null error).
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive errorInfo taxonomy in sync; fire it before the `error`
        // event so an observer of both sees the classification first (io-node family).
        this._commitErrorInfo(error === null ? null : derivePointerLockErrorInfo(error, kind));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-pointer-lock:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (already reference-guarded), so errorInfo
    // transitions exactly when error does — no separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-pointer-lock:error-info-changed", {
            detail: info,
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
 * `<wcs-pointer-lock target="...">` — declarative Pointer Lock API control.
 *
 * Like `<wcs-fullscreen>` (docs/fullscreen-tag-design.md §0), this Shell does
 * not lock itself — it operates on a *referenced* element via the `target`
 * attribute, using the same 3-mode resolution rule as `intersection`
 * (`_resolveTarget()`/`_safeQuery()`, copied verbatim per
 * docs/pointer-lock-tag-design.md §1 / docs/fullscreen-tag-design.md §1):
 *
 * | `target`        | operates on            | display     |
 * |-----------------|-------------------------|-------------|
 * | omitted         | first element child     | `contents`  |
 * | `"#selector"`    | the matched element      | `none`      |
 * | `"self"`         | the element itself       | `block`     |
 *
 * `requestPointerLock()` requires a user-gesture context (docs/fullscreen-tag-design.md
 * §3) — the primary activation path is the command-token protocol
 * (`command.requestPointerLock: $command.<token>` on `<wcs-pointer-lock>`,
 * emitted by a button's `onclick: $command.<token>`), not an
 * autoTrigger attribute (none is provided in v1,
 * docs/pointer-lock-tag-design.md §4).
 *
 * `movementX`/`movementY` are intentionally out of scope for v1
 * (docs/pointer-lock-tag-design.md §3) — do not add them without revisiting
 * the design doc.
 */
class WcsPointerLock extends HTMLElement {
    // SSR (§4.4): the Core subscribes synchronously on connect, but the Shell
    // still exposes connectedCallbackPromise so the state binder can await it
    // uniformly across all IO nodes before snapshotting.
    static hasConnectedCallbackPromise = true;
    static observedAttributes = ["target"];
    static wcBindable = {
        ...PointerLockCore.wcBindable,
        inputs: [{ name: "target", attribute: "target" }],
        // Core の commands をそのまま継承（単一情報源）。network/intersection と同型。
        commands: PointerLockCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new PointerLockCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-pointer-lock:change": (d) => ({ active: d === true }),
        });
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- Attribute accessors ---
    get target() {
        return this.getAttribute("target") ?? "";
    }
    // Never lets setAttribute stringify null / undefined (an "undefined" selector
    // resolves nothing): `null` removes the attribute (the first-child default),
    // `undefined` restores the attribute the element started with (wc-bindable
    // producer guidance P1; @wcstack/state, React 19 and a direct assignment
    // deliver it).
    set target(value) {
        reflectAttribute(this, "target", value);
    }
    // --- Core delegated getters ---
    get active() {
        return this._core.active;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    // Whether this page has the Pointer Lock API — probed at call time by the
    // Core (never cached), so a state binding that reads it when it attaches gets
    // the right value without waiting for `wcs-pointer-lock:supported-changed`.
    get supported() {
        return this._core.supported;
    }
    // --- Commands ---
    /**
     * Resolve `target` and request pointer lock on it. Requires a user-gesture
     * context. never-throw: an unresolvable target or an unsupported/rejected
     * API call are both surfaced via `error`, never thrown (mirrors
     * `<wcs-fullscreen>`'s `requestFullscreen()`, docs/fullscreen-tag-design.md
     * §3/§6 — the Shell passes the (possibly `null`) resolved element straight
     * through and lets the Core set `error`, rather than silently no-op'ing
     * here).
     */
    async requestPointerLock() {
        const { element } = this._resolveTarget();
        await this._core.requestPointerLock(element);
    }
    /** Exit pointer lock. Synchronous command — silent no-op if nothing is locked. */
    exitPointerLock() {
        this._core.exitPointerLock();
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this._applyDisplayAndObserve();
    }
    // dispose() publishes `active: false` when it was true (timing contract §22):
    // out of the document this element hears no pointerlockchange, and the browser
    // releases the lock when the target leaves with it. Nothing is released here;
    // the next connectedCallback re-reads the truth through observe().
    disconnectedCallback() {
        this._core.dispose();
    }
    attributeChangedCallback(name) {
        if (name === "target" && this.isConnected) {
            this._applyDisplayAndObserve();
        }
    }
    // --- Internal ---
    _applyDisplayAndObserve() {
        const { element, display } = this._resolveTarget();
        this.style.display = display;
        this._connectedCallbackPromise = this._core.observe(element);
    }
    // Copied verbatim from packages/intersection/src/components/Intersect.ts
    // (§1 of docs/pointer-lock-tag-design.md / docs/fullscreen-tag-design.md).
    _resolveTarget() {
        const target = this.target;
        if (target === "self") {
            return { element: this, display: "block" };
        }
        if (target !== "") {
            const scope = this.getRootNode();
            return { element: this._safeQuery(scope, target), display: "none" };
        }
        const child = this.firstElementChild;
        if (child) {
            return { element: child, display: "contents" };
        }
        return { element: this, display: "block" };
    }
    // Copied verbatim from packages/intersection/src/components/Intersect.ts.
    _safeQuery(scope, selector) {
        try {
            return scope.querySelector(selector);
        }
        catch {
            return null;
        }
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
        [config.tagNames.pointerLock, WcsPointerLock],
    ]);
}

function bootstrapPointerLock(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { PointerLockCore, WCS_POINTER_LOCK_ERROR_CODE, WcsPointerLock, bootstrapPointerLock, getConfig };
//# sourceMappingURL=index.esm.js.map
