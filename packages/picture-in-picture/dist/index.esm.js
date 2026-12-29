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
        pip: "wcs-pip",
    },
}, "[@wcstack/picture-in-picture] bootstrapPip");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/picture-in-picture","version":"5.3.0"};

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
 * pictureInPictureCapabilities.ts
 *
 * Picture-in-Picture node 固有の error code(taxonomy)と derivation。汎用の error
 * info 型は `./platformCapability.js`(/io-core/ から copy-distribution される生成
 * ファイル)から import する。Picture-in-Picture は referenced `<video>` を操作する
 * ノードで競合 operation を持たないため lane は無く、error taxonomy(errorInfo)のみを
 * 採用する(fullscreen と同型)。
 *
 * `_setError` は合成 `{ message }`(target が `<video>` に解決しない / API 非対応)と
 * caught 例外(`NotAllowedError` = user gesture 外の requestPictureInPicture 拒否等)を
 * 混在受理する。呼出側が明示 `kind` を渡して合成側を曖昧さ無く分類し、caught は `.name`
 * で分類する(fullscreen / storage / screen-orientation と同じ discriminator 方式)。
 */
/** 安定した Picture-in-Picture error code(taxonomy)。値は公開キーとして固定。 */
const WCS_PICTURE_IN_PICTURE_ERROR_CODE = {
    /** Picture-in-Picture API 非対応。 */
    CapabilityMissing: "capability-missing",
    /** target が `<video>` に解決しない等の入力不備。 */
    InvalidArgument: "invalid-argument",
    /** `NotAllowedError` / `TypeError` — user gesture 外での要求拒否。 */
    NotAllowed: "not-allowed",
    /** その他の caught 例外。 */
    PipError: "pip-error",
};
function messageOf(error) {
    return typeof error?.message === "string"
        ? error.message
        : String(error);
}
/**
 * Picture-in-Picture の失敗を serializable な error taxonomy に写す。`kind` は合成
 * エラーの呼出側が渡す明示 discriminator(`capability-missing` / `invalid-argument`)。
 * 未指定は caught 例外を意味し、`.name` で分類する。`NotAllowedError` / `TypeError` は
 * user gesture 内で再試行すれば成功しうるため recoverable=true。
 */
function derivePictureInPictureErrorInfo(error, kind) {
    const message = messageOf(error);
    if (kind === "capability-missing") {
        return { code: WCS_PICTURE_IN_PICTURE_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (kind === "invalid-argument") {
        return { code: WCS_PICTURE_IN_PICTURE_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
    }
    const name = error?.name;
    if (name === "NotAllowedError" || name === "TypeError") {
        return { code: WCS_PICTURE_IN_PICTURE_ERROR_CODE.NotAllowed, phase: "execute", recoverable: true, message };
    }
    return { code: WCS_PICTURE_IN_PICTURE_ERROR_CODE.PipError, phase: "execute", recoverable: false, message };
}

/**
 * Headless Picture-in-Picture primitive. A thin, framework-agnostic wrapper
 * around the classic Picture-in-Picture API
 * (`HTMLVideoElement.requestPictureInPicture()` / `document.exitPictureInPicture()` /
 * `document.pictureInPictureElement`) exposed through the wc-bindable protocol.
 *
 * This Core follows the same basic pattern as `@wcstack/fullscreen`'s
 * `FullscreenCore` (docs/fullscreen-tag-design.md): target resolution is done
 * by the Shell (this Core receives the resolved element at call time), API
 * resolution is call-time/non-cached, `_gen` is a single Core-level generation
 * guard, and `error` is a simple single field (no permission-style 4-value
 * state). See docs/picture-in-picture-tag-design.md for the differences from
 * Fullscreen:
 *
 * - **§2 target constraint**: the resolved target MUST be a `<video>` element.
 *   Picture-in-Picture is only defined as an instance method of
 *   `HTMLVideoElement` — unlike Fullscreen, which any `Element` supports. A
 *   non-`<video>` target is a never-throw failure: it is treated the same as
 *   an unresolved target and reported via `error`.
 * - **§3 event subscription target**: `enterpictureinpicture` /
 *   `leavepictureinpicture` fire on the `<video>` element itself, not on
 *   `document` (the reverse of Fullscreen's `document`-level
 *   `fullscreenchange`). The Core attaches/detaches these listeners directly
 *   on the resolved `<video>` element, re-wiring them whenever the target is
 *   re-resolved (e.g. the Shell's `target` attribute changes).
 */
class PipCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "active", event: "wcs-pip:change", semantics: "state", getter: (e) => e.detail.active },
            // `error` / `errorInfo` are observable failure outputs. Historically `error`
            // was an imperative getter with no event; both are now bindable (event-backed)
            // so `data-wcs` / bind() can observe a request/exit failure. `errorInfo` is the
            // additive serializable taxonomy (stable code / phase / recoverable) derived
            // from `error`; the `error` value shape is unchanged. No lane — Picture-in-Picture
            // drives a referenced `<video>`, not a competing operation (fullscreen と同型)。
            { name: "error", event: "wcs-pip:error", semantics: "state" },
            { name: "errorInfo", event: "wcs-pip:error-info-changed", semantics: "state" },
            // Whether this page can use Picture-in-Picture (the API is there and no
            // Permissions-Policy forbids it). Computed at call time; the event carries
            // the boolean and fires from observe() when it differs from the last value
            // dispatched.
            { name: "supported", event: "wcs-pip:supported-changed", semantics: "state" },
        ],
        commands: [
            { name: "requestPictureInPicture", async: true },
            { name: "exitPictureInPicture", async: true },
        ],
    };
    _target;
    _active = false;
    _error = null;
    _errorInfo = null;
    // The <video> element the Core currently subscribes to for
    // enterpictureinpicture/leavepictureinpicture (null when unresolved/torn down).
    _video = null;
    // Generation guard (§3.4 / fullscreen-tag-design.md §6): bumped on dispose()
    // and each async command start. A completion that lands after dispose() (or
    // after a superseding call) is stale and MUST NOT write state.
    _gen = 0;
    // The generation in which exitPictureInPicture() found nothing to leave. While it is
    // the current one, exitPictureInPicture() is the last command: a request the browser
    // grants later is left at once (_leaveIfAsked()).
    _leaveGen = -1;
    // `supported` as last dispatched (never the value itself — the getter probes at
    // call time). Starts at false, so observe() announces a page that can use it.
    _supportedPublished = false;
    // SSR (§3.8): no asynchronous probe to await, so readiness is immediate.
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
     * `wcs-pip:error-info-changed`), derived from `error`; the existing `error`
     * value shape is unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /**
     * Whether this page can use Picture-in-Picture right now: the document says it
     * is enabled, a `<video>` has `requestPictureInPicture()`, and no
     * Permissions-Policy (`picture-in-picture`: the server's header, an `<iframe>`
     * whose `allow` turns it off) forbids it. Probed at call time, never cached.
     * It does not say that a request will succeed (that still needs a user gesture
     * and a video that can be shown, and a `<video disablepictureinpicture>`
     * refuses). Firefox has no Picture-in-Picture API for pages, so this is
     * `false` there. A wc-bindable output (event `wcs-pip:supported-changed`).
     */
    get supported() {
        // The policy is asked first, and `pictureInPictureEnabled` is read only when
        // it did not forbid: Chromium logs a console error for merely reading it in a
        // document the policy forbids. Only "policy-blocked" decides here:
        // Picture-in-Picture does not need a secure context (a plain http: page can
        // use it), so "insecure-context" is not a reason — `pictureInPictureEnabled`,
        // which follows the policy itself, gives the answer there.
        if (featureUnavailable("picture-in-picture") === "policy-blocked")
            return false;
        return document.pictureInPictureEnabled === true
            && typeof HTMLVideoElement.prototype.requestPictureInPicture === "function";
    }
    // --- Lifecycle (§3.5) ---
    /**
     * (Re-)subscribe to `enterpictureinpicture`/`leavepictureinpicture` on
     * `element` (the Shell's resolved `<video>` target). Idempotent when called
     * again with the same element; re-wires the listeners when the element
     * changes (e.g. the `target` attribute was changed), detaching from the
     * previous element first so no stale listener lingers. Also publishes
     * `supported` when it differs from the last value dispatched.
     */
    observe(element) {
        // Wired before the event: a listener that disposes there takes these off too.
        if (this._video !== element) {
            this._detach();
            this._video = element;
            if (element) {
                element.addEventListener("enterpictureinpicture", this._onEnter);
                element.addEventListener("leavepictureinpicture", this._onLeave);
            }
        }
        this._publishSupported();
        this._syncActive();
        return this._ready;
    }
    dispose() {
        this._gen++;
        this._detach();
        this._video = null;
        // A disposed Core hears no leavepictureinpicture, so it can no longer vouch
        // for `active`: publish false through the normal setter (timing contract §22
        // — a disconnect publishes what it changes). The small window is not closed
        // here; observe() re-reads the truth — publishing true again — on the next
        // connect.
        this._setActive(false);
    }
    // --- Commands (§3.6 never-throw) ---
    /**
     * Request Picture-in-Picture for `element`. `element` must be a `<video>`
     * (checked before the gesture-context failure path, since a type mismatch is
     * an environment-independent, permanent error — docs/picture-in-picture-tag-design.md §2).
     * Never throws: all failures (wrong tag, unsupported API, gesture-context
     * rejection) are funneled into `error` and the returned promise resolves.
     */
    async requestPictureInPicture(element) {
        const gen = ++this._gen;
        if (!element || element.tagName !== "VIDEO") {
            // Distinct from "API is not supported" (below): the resolved target did
            // not satisfy the `<video>`-only constraint (wrong tag / unresolved).
            this._setError({ message: "target must be a <video> element." }, "invalid-argument");
            return;
        }
        // Re-wire to `element` before issuing the platform call: a caller may
        // request a <video> different from the one last passed to observe() (e.g.
        // the Shell's target attribute pointed at nothing at connect time and the
        // matching <video> was only inserted later, so no attributeChangedCallback
        // ever re-resolved it). Without this, `_video` stays stale and
        // `_syncActive()` below (and future enter/leave events) would never
        // recognize `element` as this Core's target, leaving `active` permanently
        // wrong even though the request succeeded (mirrors
        // FullscreenCore.requestFullscreen()'s unconditional `this._resolvedTarget
        // = element` assignment — docs/fullscreen-tag-design.md §6).
        this.observe(element);
        if (gen !== this._gen)
            return; // a listener of its events disposed, or issued the next command
        const fn = this._requestPictureInPictureFn(element);
        if (!fn) {
            this._setError({ message: "Picture-in-Picture API is not supported." }, "capability-missing");
            return;
        }
        try {
            await fn.call(element);
            if (gen !== this._gen) { // stale
                this._leaveIfAsked();
                return;
            }
            this._setError(null);
            this._syncActive(); // belt-and-suspenders (mirrors FullscreenCore's _applyActive() on success)
            this._leaveIfAsked();
        }
        catch (e) {
            if (gen !== this._gen)
                return; // stale
            this._setError(e); // e.g. NotAllowedError (gesture-context rejection)
        }
    }
    /**
     * Exit Picture-in-Picture. Mirrors FullscreenCore.exitFullscreen(): a
     * silent no-op (resolve, no error) when nothing is currently in
     * Picture-in-Picture — see fullscreen-tag-design.md §7.
     *
     * While the browser has not answered a request yet, there is nothing to leave
     * either: the request goes on (a refusal still reaches `error`), and
     * Picture-in-Picture is left as soon as it is granted.
     */
    async exitPictureInPicture() {
        // no-op checks come BEFORE the generation bump: a call that does nothing
        // must not supersede an in-flight requestPictureInPicture() — bumping
        // first would make the pending request's settle handling stale and
        // silently swallow its error update (mirrors
        // FullscreenCore.exitFullscreen()).
        if (this._pictureInPictureElement() === null) { // already not in PiP: silent no-op
            this._leaveGen = this._gen; // but one a pending request would enter is left
            return;
        }
        const fn = this._exitPictureInPictureFn();
        if (!fn)
            return; // unsupported: silent no-op (semantically already "not in PiP")
        const gen = ++this._gen;
        try {
            await fn();
            if (gen !== this._gen)
                return;
            this._setError(null);
            this._syncActive(); // belt-and-suspenders (mirrors FullscreenCore.exitFullscreen()'s success-path _applyActive()); covers a delayed/dropped leavepictureinpicture
        }
        catch (e) {
            if (gen !== this._gen)
                return;
            this._setError(e);
        }
    }
    // A request was granted. If exitPictureInPicture() was called while the browser had
    // not answered it, and nothing since, leave now.
    _leaveIfAsked() {
        if (this._leaveGen === this._gen)
            void this.exitPictureInPicture();
    }
    // --- Internal: API resolution (call-time, never cached — §3.7) ---
    // Unlike FullscreenCore's _elementFullscreenFn(), a naive direct property
    // lookup (`e.requestPictureInPicture`, walking the prototype chain) here is
    // safe: it cannot recurse into the Shell's own command method,
    // because the resolved target is validated to be a <video> element (§2)
    // before this is called, and <wcs-pip> (the Shell) is never itself a
    // <video>. Fullscreen's own→Element.prototype two-step resolution guards
    // against `target="self"`/no-target resolving to the Shell element, which
    // cannot happen here.
    _requestPictureInPictureFn(el) {
        const e = el;
        return typeof e.requestPictureInPicture === "function" ? e.requestPictureInPicture : undefined;
    }
    _exitPictureInPictureFn() {
        const d = document;
        return typeof d.exitPictureInPicture === "function" ? d.exitPictureInPicture.bind(document) : undefined;
    }
    _pictureInPictureElement() {
        const d = document;
        return d.pictureInPictureElement ?? null;
    }
    // --- Internal: event wiring ---
    _onEnter = () => {
        this._syncActive();
    };
    _onLeave = () => {
        this._syncActive();
    };
    _syncActive() {
        const isActive = this._video !== null && this._pictureInPictureElement() === this._video;
        this._setActive(isActive);
    }
    _detach() {
        if (this._video) {
            this._video.removeEventListener("enterpictureinpicture", this._onEnter);
            this._video.removeEventListener("leavepictureinpicture", this._onLeave);
        }
    }
    // --- State setters with event dispatch (§3.3 same-value guard) ---
    // `supported` is probed at call time, so there is no stored value to set: this
    // dispatches the current one when it differs from the last one dispatched
    // (same-value guard). A state binding reads the property when it attaches; the
    // event is for every other listener.
    _publishSupported() {
        const supported = this.supported;
        if (this._supportedPublished === supported)
            return;
        this._supportedPublished = supported;
        this._target.dispatchEvent(new CustomEvent("wcs-pip:supported-changed", {
            detail: supported,
            bubbles: true,
        }));
    }
    _setActive(active) {
        if (this._active === active)
            return;
        this._active = active;
        this._target.dispatchEvent(new CustomEvent("wcs-pip:change", {
            detail: { active },
            bubbles: true,
        }));
    }
    // `kind` is an explicit taxonomy discriminator passed only from the synthetic
    // error sites (unsupported / non-<video> target); caught exceptions pass no kind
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
        this._commitErrorInfo(error === null ? null : derivePictureInPictureErrorInfo(error, kind));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-pip:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (already reference-guarded), so errorInfo
    // transitions exactly when error does — no separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-pip:error-info-changed", {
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
 * `<wcs-pip target="...">` — declarative Picture-in-Picture control.
 *
 * Like `<wcs-fullscreen>` (docs/fullscreen-tag-design.md §0/§1), this Shell
 * does not operate on itself: it is a non-visible control tag that resolves a
 * `target` element and invokes Picture-in-Picture commands against it. The
 * `target` attribute resolves in the same 3 modes as `intersection`/`fullscreen`
 * (`self` / a selector / the first element child), reused verbatim from
 * `@wcstack/intersection`'s `_resolveTarget()`/`_safeQuery()`
 * (packages/intersection/src/components/Intersect.ts).
 *
 * Picture-in-Picture-specific difference (docs/picture-in-picture-tag-design.md
 * §2): the resolved target must be a `<video>` element. This Shell resolves the
 * DOM element and hands it to the Core; the Core performs the `tagName ===
 * "VIDEO"` validation (never-throw — a mismatch is treated as an unresolved
 * target and reported via `error`, not thrown).
 */
class WcsPip extends HTMLElement {
    // SSR (§4.4): observe() completes synchronously, but the Shell still exposes
    // connectedCallbackPromise so the state binder can await it uniformly across
    // all IO nodes before snapshotting.
    static hasConnectedCallbackPromise = true;
    static observedAttributes = ["target"];
    static wcBindable = {
        ...PipCore.wcBindable,
        inputs: [{ name: "target", attribute: "target" }],
        // Core の commands をそのまま継承（単一情報源）。fullscreen/intersection と同型。
        commands: PipCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new PipCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-pip:change": (d) => ({ active: d?.active === true }),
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
    // Whether this page can use Picture-in-Picture — probed at call time by the
    // Core (never cached), so a state binding that reads it when it attaches gets
    // the right value without waiting for `wcs-pip:supported-changed`.
    get supported() {
        return this._core.supported;
    }
    // --- Commands ---
    async requestPictureInPicture() {
        const { element } = this._resolveVideoTarget();
        return this._core.requestPictureInPicture(element);
    }
    async exitPictureInPicture() {
        return this._core.exitPictureInPicture();
    }
    // --- Internal ---
    /**
     * `_resolveTarget()`/`_safeQuery()` copied verbatim from `@wcstack/intersection`
     * (packages/intersection/src/components/Intersect.ts:243-267, 281-287) per the
     * fullscreen/picture-in-picture batch's shared target-resolution archetype
     * (docs/fullscreen-tag-design.md §1).
     */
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
    /**
     * Layers the Picture-in-Picture-specific `tagName === "VIDEO"` check on top
     * of `_resolveTarget()` (docs/picture-in-picture-tag-design.md §2). A
     * resolved-but-wrong-tag element is treated as unresolved (`element: null`)
     * so it flows into the same "target not found" failure path as Fullscreen's
     * missing-target case — never-throw, no exception escapes.
     */
    _resolveVideoTarget() {
        const { element, display } = this._resolveTarget();
        if (element !== null && element.tagName !== "VIDEO") {
            return { element: null, display };
        }
        return { element: element, display };
    }
    _observe() {
        const { element, display } = this._resolveVideoTarget();
        this.style.display = display;
        this._connectedCallbackPromise = this._core.observe(element);
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this._observe();
    }
    // dispose() publishes `active: false` when it was true (timing contract §22):
    // out of the document this element hears no leavepictureinpicture. The small
    // window is not closed here; the next connectedCallback re-reads the truth
    // through _observe().
    disconnectedCallback() {
        this._core.dispose();
    }
    attributeChangedCallback(_name, oldValue, newValue) {
        if (oldValue === newValue)
            return;
        if (!this.isConnected)
            return;
        this._observe();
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
        [config.tagNames.pip, WcsPip],
    ]);
}

function bootstrapPip(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { PipCore, WCS_PICTURE_IN_PICTURE_ERROR_CODE, WcsPip, bootstrapPip, getConfig };
//# sourceMappingURL=index.esm.js.map
