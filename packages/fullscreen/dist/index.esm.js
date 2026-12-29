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
        fullscreen: "wcs-fullscreen",
    },
}, "[@wcstack/fullscreen] bootstrapFullscreen");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/fullscreen","version":"5.3.0"};

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /io-core/platform-capability.ts by scripts/sync-io-core.mjs.
// Run `node scripts/sync-io-core.mjs` after editing the source.
// ===========================================================================
/**
 * Permissions-Policy が制御する機能。permission 名と同じ文字列と、permission の無い機能
 * (`fullscreen`・`picture-in-picture`・`web-share`: 要素が「このページで使えるか」を言うために聞く)。
 */
const POLICY_CONTROLLED = new Set([
    "camera", "microphone", "geolocation", "midi", "clipboard-read", "clipboard-write",
    "screen-wake-lock", "idle-detection", "accelerometer", "gyroscope", "magnetometer",
    "ambient-light-sensor", "display-capture", "fullscreen", "picture-in-picture", "web-share",
]);
function featureUnavailable(feature) {
    const g = globalThis;
    if (g.isSecureContext === false)
        return "insecure-context";
    if (!POLICY_CONTROLLED.has(feature))
        return null;
    const policy = g.document?.permissionsPolicy ?? g.document?.featurePolicy;
    if (policy === undefined || typeof policy.allowsFeature !== "function")
        return null;
    try {
        // このブラウザのポリシーが知らない名前は聞かない: Chromium は知らない名前の allowsFeature に
        // false を返したうえでコンソールに「Unrecognized feature」を出す(フラグの無い
        // `ambient-light-sensor`、デスクトップの `web-share`)。知らない機能は切られてもいない。
        if (typeof policy.features === "function" && !policy.features().includes(feature))
            return null;
        return policy.allowsFeature(feature) ? null : "policy-blocked";
    }
    catch {
        return null;
    }
}

/**
 * fullscreenCapabilities.ts
 *
 * Fullscreen node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。fullscreen は referenced element を操作するモニタ的ノードで競合 operation
 * を持たないため lane は無く、error taxonomy(errorInfo)のみを採用する。
 *
 * `_setError` は合成 `{ message }`(target 未解決 / API 非対応)と caught 例外
 * (`NotAllowedError` / `TypeError` = user gesture 外の requestFullscreen 拒否)を混在
 * 受理する。呼出側が明示 `code` を渡して合成側を曖昧さ無く分類し、caught は `.name` で
 * 分類する(storage / screen-orientation と同じ discriminator 方式)。
 */
/** 安定した fullscreen error code(taxonomy)。値は公開キーとして固定。 */
const WCS_FULLSCREEN_ERROR_CODE = {
    /** Fullscreen API 非対応。 */
    CapabilityMissing: "capability-missing",
    /** target selector が要素に解決しない等の入力不備。 */
    InvalidArgument: "invalid-argument",
    /** `NotAllowedError` / `TypeError` — user gesture 外での要求拒否。 */
    NotAllowed: "not-allowed",
    /** その他の caught 例外。 */
    FullscreenError: "fullscreen-error",
};
function messageOf(error) {
    return typeof error?.message === "string"
        ? error.message
        : String(error);
}
/**
 * fullscreen の失敗を serializable な error taxonomy に写す。`kind` は合成エラーの
 * 呼出側が渡す明示 discriminator(`capability-missing` / `invalid-argument`)。未指定は
 * caught 例外を意味し、`.name` で分類する。`NotAllowedError` / `TypeError` は user
 * gesture 内で再試行すれば成功しうるため recoverable=true。
 */
function deriveFullscreenErrorInfo(error, kind) {
    const message = messageOf(error);
    if (kind === "capability-missing") {
        return { code: WCS_FULLSCREEN_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (kind === "invalid-argument") {
        return { code: WCS_FULLSCREEN_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
    }
    const name = error?.name;
    if (name === "NotAllowedError" || name === "TypeError") {
        return { code: WCS_FULLSCREEN_ERROR_CODE.NotAllowed, phase: "execute", recoverable: true, message };
    }
    return { code: WCS_FULLSCREEN_ERROR_CODE.FullscreenError, phase: "execute", recoverable: false, message };
}

// What a refusal that arrives as an event is reported as. The event carries no
// reason, so the message says no more than that; `NotAllowedError` puts it in
// the `not-allowed` class (recoverable: a request from a user gesture may pass).
function refusedByEvent() {
    return new DOMException("The browser refused the fullscreen request.", "NotAllowedError");
}
/**
 * Headless Fullscreen API primitive. Unlike most wcstack IO nodes, this Core
 * does not operate on itself: it drives `requestFullscreen()` /
 * `exitFullscreen()` on a *referenced* Element that the Shell resolves via its
 * `target` attribute (docs/fullscreen-tag-design.md §0). The Core only ever
 * receives already-resolved `Element`s from its callers — it has no opinion on
 * how `target` selectors are parsed.
 *
 * `document.fullscreenElement` is a single document-wide value, so this Core
 * always compares against the *last element it resolved* (via
 * `requestFullscreen()`/`setTarget()`), never against "is the document
 * fullscreen at all" — that comparison is what keeps multiple concurrent
 * `<wcs-fullscreen>` instances from all reporting the same `active` value
 * (docs/fullscreen-tag-design.md §2.1, MUST).
 */
class FullscreenCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "active", event: "wcs-fullscreen:change", semantics: "state", getter: (e) => e.detail.active },
            // `error` / `errorInfo` are observable failure outputs. Historically `error`
            // was an imperative getter with no event; both are now bindable (event-backed)
            // so `data-wcs` / bind() can observe a request/exit failure. `errorInfo` is the
            // additive serializable taxonomy (stable code / phase / recoverable) derived
            // from `error`; the `error` value shape is unchanged. No lane — fullscreen
            // drives a referenced element, not a competing operation.
            { name: "error", event: "wcs-fullscreen:error", semantics: "state" },
            { name: "errorInfo", event: "wcs-fullscreen:error-info-changed", semantics: "state" },
            // Whether this page can use element fullscreen (the API is there and no
            // Permissions-Policy forbids it). Computed at call time; the event carries
            // the boolean and fires from observe() when it differs from the last value
            // dispatched.
            { name: "supported", event: "wcs-fullscreen:supported-changed", semantics: "state" },
        ],
        commands: [
            { name: "requestFullscreen", async: true },
            { name: "exitFullscreen", async: true },
        ],
    };
    _target;
    _active = false;
    // Single error slot (§8): null means "no recent failure". Fullscreen's
    // gesture-rejection failure is a one-shot event, not a persistent state
    // machine like permission's 4-value surface — active/error are two
    // orthogonal, independently-observable axes.
    _error = null;
    _errorInfo = null;
    // The last Element this Core resolved via requestFullscreen()/setTarget().
    // Compared against document.fullscreenElement on every fullscreenchange so
    // each instance judges only its own target (§2.1). null means "no target
    // resolved yet" — active must stay false in that case.
    _resolvedTarget = null;
    // Generation guard (§6): Core-scoped (one per Core, not per-target),
    // mirroring fetch/upload. document.fullscreenElement is a single
    // document-wide slot, so at most one in-flight request/exit is meaningful
    // per Core at a time.
    _gen = 0;
    // The request this instance made that an event may still answer, or null. The
    // standard API answers with its promise; the prefixed one returns nothing and
    // answers with fullscreenchange / fullscreenerror on the document. A
    // fullscreenerror is this instance's only while this is set and waiting — the
    // event does not say whose request failed.
    _request = null;
    // The generation in which exitFullscreen() found nothing fullscreen to leave. While
    // it is the current one, exitFullscreen() is the last command: a request the browser
    // grants later is left at once (_leaveIfAsked()).
    _leaveGen = -1;
    // `supported` as last dispatched (never the value itself — the getter probes at
    // call time). Starts at false, so observe() announces a page that can use it.
    _supportedPublished = false;
    // True once observe() has attached the document-level fullscreenchange /
    // fullscreenerror listeners. Guards observe() so a redundant call does not
    // double-subscribe; dispose() resets it so a later observe() resumes cleanly.
    _subscribed = false;
    // SSR (§10): no asynchronous probe to await — observe() completes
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
     * `wcs-fullscreen:error-info-changed`), derived from `error`; the existing
     * `error` value shape is unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /**
     * Whether this page can use element fullscreen right now: the document says
     * fullscreen is enabled, an element has `requestFullscreen()` (or the prefixed
     * `webkitRequestFullscreen()`), and no Permissions-Policy (`fullscreen`: the
     * server's header, an `<iframe>` without `allow="fullscreen"`) forbids it.
     * Probed at call time, never cached. It does not say that a request will
     * succeed (that still needs a user gesture). An iPhone has no element
     * fullscreen, so this is `false` there. A wc-bindable output (event
     * `wcs-fullscreen:supported-changed`).
     */
    get supported() {
        // The policy is asked first, and `fullscreenEnabled` is read only when it did
        // not forbid: a browser may report reading it in a forbidding frame as an
        // error. Only "policy-blocked" decides here: fullscreen does not need a
        // secure context (a plain http: page can use it), so "insecure-context" is
        // not a reason, and `fullscreenEnabled` — which follows the policy itself —
        // gives the answer there and where the policy cannot be asked (WebKit and
        // Firefox expose no policy object).
        if (featureUnavailable("fullscreen") === "policy-blocked")
            return false;
        const d = document;
        if ((d.fullscreenEnabled ?? d.webkitFullscreenEnabled ?? false) !== true)
            return false;
        const proto = Element.prototype;
        return typeof proto.requestFullscreen === "function" || typeof proto.webkitRequestFullscreen === "function";
    }
    /**
     * Update the resolved target without issuing a fullscreen request (e.g. the
     * Shell re-resolves `target` on attribute change / connect). Re-evaluates
     * `active` against the current `document.fullscreenElement` so the state
     * stays correct even if the target changed while already fullscreen.
     */
    setTarget(element) {
        this._resolvedTarget = element;
        this._applyActive();
    }
    // Lifecycle (§10/§3.5). Idempotent: a second observe() while already
    // subscribed is a no-op (no double listener). Synchronous overall (no probe
    // to await), so the returned promise is only for API uniformity with other
    // IO nodes. Also publishes `supported` when it differs from the last value
    // dispatched.
    observe() {
        // Subscribed before the event: a listener that disposes there takes these off too.
        if (!this._subscribed) {
            this._subscribed = true;
            document.addEventListener(this._fullscreenChangeEventName(), this._onFullscreenChange);
            document.addEventListener(this._fullscreenErrorEventName(), this._onFullscreenError);
        }
        this._publishSupported();
        return this._ready;
    }
    dispose() {
        this._gen++;
        this._request = null;
        if (this._subscribed) {
            this._subscribed = false;
            document.removeEventListener(this._fullscreenChangeEventName(), this._onFullscreenChange);
            document.removeEventListener(this._fullscreenErrorEventName(), this._onFullscreenError);
        }
        // A disposed Core hears no fullscreenchange, so it can no longer vouch for
        // `active`: publish false through the normal setter (timing contract §22 — a
        // disconnect publishes what it changes). Nothing is exited: the target stays
        // fullscreen for as long as the browser keeps it, and setTarget() re-reads the
        // truth — publishing true again — on the next connect.
        this._setActive(false);
    }
    /**
     * Request fullscreen on `element`. never-throw (§3/§6): a missing API or a
     * rejected promise (e.g. a `TypeError` from a call outside a user
     * gesture, per the WHATWG Fullscreen spec's transient-activation check) is
     * caught and surfaced via `error`, never thrown. The caller
     * (Shell) is responsible for resolving `target` and for ensuring this is
     * invoked from within an actual user gesture — this Core cannot manufacture
     * one (docs/fullscreen-tag-design.md §3).
     */
    async requestFullscreen(element) {
        const gen = ++this._gen;
        this._resolvedTarget = element;
        this._request = null; // this call supersedes the request before it
        if (!element) {
            // Distinct from "API is not supported" (below): the Shell's `target`
            // selector did not resolve to any element (missing/typo'd selector).
            // Conflating the two previously misled users into thinking Fullscreen
            // itself was unsupported when only their selector was wrong.
            this._setError({ message: "Fullscreen target could not be resolved." }, "invalid-argument");
            return;
        }
        const fn = this._requestFullscreenFn(element);
        if (!fn) {
            this._setError({ message: "Fullscreen API is not supported." }, "capability-missing");
            return;
        }
        const request = { waiting: false, refused: false };
        this._request = request;
        try {
            const result = fn.call(element);
            if (typeof result?.then === "function") {
                // The standard API: the call's promise answers this request, and it
                // alone. The browser fires fullscreenerror for the same refusal as well,
                // and the rejection carries the reason, so the event is not this
                // request's answer.
                this._request = null;
                await result;
                if (gen === this._gen) { // otherwise stale: dispose()/superseding call ran
                    this._setError(null);
                    // A listener of that event may have issued the next command (§3.3).
                    if (gen === this._gen)
                        this._applyActive();
                }
                this._leaveIfAsked();
                return;
            }
            // The prefixed API returns nothing: the answer is a fullscreenchange or a
            // fullscreenerror on the document.
            if (request.refused) {
                // The event fired inside the call itself.
                this._request = null;
                this._setError(refusedByEvent());
                return;
            }
            // The request is made: the failure before it is no longer the latest
            // attempt's. From here the events answer.
            this._setError(null);
            if (gen !== this._gen)
                return; // a listener of that event issued the next command
            this._applyActive();
            request.waiting = true;
        }
        catch (e) {
            if (gen !== this._gen)
                return; // stale
            this._request = null;
            this._setError(e);
        }
    }
    /**
     * Exit fullscreen. Silent no-op (§7) when nothing is currently fullscreen or
     * the API is unsupported — both are treated as "already achieved the exit
     * intent", not as errors, keeping repeated calls safe and never-throw.
     *
     * While the browser has not answered a request yet, there is nothing to leave
     * either: the request goes on (a refusal still reaches `error`), and fullscreen
     * is left as soon as it is granted.
     */
    async exitFullscreen() {
        // no-op checks come BEFORE the generation bump: a call that does nothing
        // must not supersede an in-flight requestFullscreen() — bumping first
        // would make the pending request's settle handling stale and silently
        // swallow its error/active updates.
        if (this._fullscreenElement() === null) { // already not fullscreen: silent no-op
            this._leaveGen = this._gen; // but one a pending request would enter is left
            return;
        }
        const fn = this._exitFullscreenFn();
        if (!fn)
            return; // unsupported: silent no-op (semantically already "not fullscreen")
        const gen = ++this._gen;
        this._request = null; // an exit that runs supersedes a request still waiting for its answer
        try {
            await fn();
            if (gen !== this._gen)
                return; // stale
            this._setError(null);
            if (gen !== this._gen)
                return; // a listener of that event issued the next command
            this._applyActive();
        }
        catch (e) {
            if (gen !== this._gen)
                return; // stale
            this._setError(e);
        }
    }
    // A request was granted. If exitFullscreen() was called while the browser had not
    // answered it, and nothing since, leave now.
    _leaveIfAsked() {
        if (this._leaveGen === this._gen)
            void this.exitFullscreen();
    }
    // --- API resolution layer (§4): call-time, never cached. Lets tests
    // install/remove the standard/legacy APIs freely and lets an unsupported
    // environment be detected correctly on every call. ---
    _requestFullscreenFn(el) {
        return this._elementFullscreenFn(el, "requestFullscreen")
            ?? this._elementFullscreenFn(el, "webkitRequestFullscreen");
    }
    // Resolve a fullscreen method for `el` WITHOUT a naive `el[name]` lookup.
    // A plain lookup walks the whole prototype chain — and <wcs-fullscreen>
    // itself declares a `requestFullscreen()` *command* method, so when the
    // resolved target is the Shell element (target="self", or target omitted
    // with no children), the naive lookup would find the Shell's own command
    // instead of the platform API and recurse infinitely (stack overflow).
    // Instead: check the element's own properties (how tests install stubs —
    // happy-dom has no Fullscreen API — and how a deliberate per-element
    // monkey-patch would appear), then jump straight to Element.prototype,
    // where the platform defines the real methods. Both the standard and the
    // legacy webkit name go through this same resolution for symmetry.
    _elementFullscreenFn(el, name) {
        if (Object.prototype.hasOwnProperty.call(el, name)) {
            return el[name];
        }
        return Element.prototype[name];
    }
    _exitFullscreenFn() {
        const d = document;
        return d.exitFullscreen?.bind(document) ?? d.webkitExitFullscreen?.bind(document);
    }
    _fullscreenElement() {
        const d = document;
        return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
    }
    _fullscreenChangeEventName() {
        return "onfullscreenchange" in document ? "fullscreenchange" : "webkitfullscreenchange";
    }
    _fullscreenErrorEventName() {
        return "onfullscreenerror" in document ? "fullscreenerror" : "webkitfullscreenerror";
    }
    // --- Internal ---
    _onFullscreenChange = () => {
        // The target is fullscreen: a request that was waiting for its answer has it.
        // Taken off before the event: a listener may make the next request there.
        const granted = this._request !== null && this._isActive();
        if (granted)
            this._request = null;
        this._applyActive();
        if (granted)
            this._leaveIfAsked();
    };
    // A refusal that arrives as an event. The prefixed API returns no promise, so
    // this is the only place its refusal shows. A request whose call returned a
    // promise is not waiting for this event (`_request` is null from the moment
    // the call returned), so a refusal the promise reports is never reported a
    // second time. The event reaches the document without saying whose request
    // failed: with no request waiting here, it is another instance's (or the
    // page's own call) and is ignored.
    _onFullscreenError = () => {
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
        this._target.dispatchEvent(new CustomEvent("wcs-fullscreen:supported-changed", {
            detail: supported,
            bubbles: true,
        }));
    }
    // Re-derive `active` by comparing document.fullscreenElement (incl. legacy
    // fallback) against *this instance's* resolved target (§2/§2.1/§5). A null
    // resolved target always yields active=false — there is nothing for this
    // instance to claim as "mine".
    _applyActive() {
        this._setActive(this._isActive());
    }
    _isActive() {
        return this._resolvedTarget !== null && this._fullscreenElement() === this._resolvedTarget;
    }
    _setActive(v) {
        if (this._active === v)
            return; // same-value guard (§3.3 MUST)
        this._active = v;
        this._target.dispatchEvent(new CustomEvent("wcs-fullscreen:change", {
            detail: { active: v },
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
        this._commitErrorInfo(error === null ? null : deriveFullscreenErrorInfo(error, kind));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-fullscreen:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (already reference-guarded), so errorInfo
    // transitions exactly when error does — no separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-fullscreen:error-info-changed", {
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
 * `<wcs-fullscreen target="...">` — declarative Fullscreen API control.
 *
 * Like `intersection`/`resize`, this Shell operates on a *referenced* element,
 * not itself (docs/fullscreen-tag-design.md §0): `target` resolves which
 * element `requestFullscreen()`/`exitFullscreen()` are invoked on, using the
 * exact same 3-mode resolution as `<wcs-intersect>`
 * (docs/fullscreen-tag-design.md §1):
 *
 * | `target`        | operates on            | display     | use case                |
 * |-----------------|-------------------------|-------------|--------------------------|
 * | omitted         | first element child     | `contents`  | wrap a gallery image/video |
 * | `"#hero"` / sel | the matched element      | `none`      | point at a distant node  |
 * | `"self"`        | the element itself       | `block`     | fullscreen the wrapper   |
 *
 * `requestFullscreen()` requires an active user gesture — this element cannot
 * manufacture one. Invoke the command from within a real click handler
 * (typically via the command-token protocol: this element subscribes with
 * `command.requestFullscreen: $command.<token>`, and a button emits the
 * token from its own click handler, e.g. `onclick: $command.<token>`).
 */
class WcsFullscreen extends HTMLElement {
    // SSR (§10): the fullscreenchange subscription is established synchronously
    // on connect, but the Shell still exposes connectedCallbackPromise so the
    // state binder can await it uniformly across all IO nodes before
    // snapshotting.
    static hasConnectedCallbackPromise = true;
    static observedAttributes = ["target"];
    static wcBindable = {
        ...FullscreenCore.wcBindable,
        inputs: [{ name: "target", attribute: "target" }],
        // Core の commands をそのまま継承（単一情報源）。network/intersection と同型。
        commands: FullscreenCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new FullscreenCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-fullscreen:change": (d) => ({ active: d?.active === true }),
        });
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
    // Whether this page can use element fullscreen — probed at call time by the
    // Core (never cached), so a state binding that reads it when it attaches gets
    // the right value without waiting for `wcs-fullscreen:supported-changed`.
    get supported() {
        return this._core.supported;
    }
    // --- Commands ---
    /**
     * Resolve `target` and request fullscreen on it. never-throw: an
     * unresolvable target or an unsupported/rejected API call are both
     * surfaced via `error`, never thrown (docs/fullscreen-tag-design.md §3/§6).
     */
    async requestFullscreen() {
        const { element } = this._resolveTarget();
        await this._core.requestFullscreen(element);
    }
    async exitFullscreen() {
        await this._core.exitFullscreen();
    }
    // --- Internal ---
    // Copied verbatim from <wcs-intersect> (Intersect.ts _resolveTarget/_safeQuery,
    // docs/fullscreen-tag-design.md §1): identical 3-mode resolution, only the
    // "what to do with the resolved element" step differs.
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
    _safeQuery(scope, selector) {
        try {
            return scope.querySelector(selector);
        }
        catch {
            return null;
        }
    }
    _reresolve() {
        const { element, display } = this._resolveTarget();
        this.style.display = display;
        this._core.setTarget(element);
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this._reresolve();
        // A target that is fullscreen already was announced there, and a listener may have
        // taken this element out: it stays disposed.
        if (!this.isConnected)
            return;
        this._connectedCallbackPromise = this._core.observe();
    }
    // dispose() publishes `active: false` when it was true (timing contract §22):
    // out of the document this element hears no fullscreenchange, and the browser
    // ends the fullscreen when the target leaves with it. Nothing is exited here;
    // the next connectedCallback re-reads the truth through _reresolve().
    disconnectedCallback() {
        this._core.dispose();
    }
    attributeChangedCallback(_name, oldValue, newValue) {
        if (oldValue === newValue)
            return;
        if (!this.isConnected)
            return;
        this._reresolve();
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
        [config.tagNames.fullscreen, WcsFullscreen],
    ]);
}

function bootstrapFullscreen(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { FullscreenCore, WCS_FULLSCREEN_ERROR_CODE, WcsFullscreen, bootstrapFullscreen, getConfig };
//# sourceMappingURL=index.esm.js.map
