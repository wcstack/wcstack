const _config = {
    tagNames: {
        wakelock: "wcs-wakelock",
    },
};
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
    const clone = {};
    for (const key of Object.keys(obj)) {
        clone[key] = deepClone(obj[key]);
    }
    return clone;
}
let frozenConfig = null;
// Note: this is the live, mutable internal config. It is not part of the public
// package exports (see exports.ts) — only `getConfig()` (a frozen snapshot) is
// surfaced. `setConfig()` is applied internally via `bootstrapWakeLock()` and
// is not re-exported from the package root, though a deep path import
// (`.../src/config.js`) can still reach and mutate it. Accepted as-is for
// cross-package consistency: every @wcstack package follows this same shape.
// Use `getConfig()` for a frozen, safe read.
const config = _config;
function getConfig() {
    if (!frozenConfig) {
        frozenConfig = deepFreeze(deepClone(_config));
    }
    return frozenConfig;
}
/** A misspelt option would otherwise do nothing: `bootstrapWakeLock` refuses it. */
function invalid(key) {
    throw new Error(`[@wcstack/wakelock] bootstrapWakeLock: "${key}" is not one of its options, or not of the option's type.`);
}
/**
 * Applies the options given; an undefined value is left out. An option this package does not
 * have, a value of another type than its default (null, or an array for an object, included) or
 * a tag name it does not define throws, and then nothing is applied.
 */
function setConfig(partialConfig) {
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
    for (const [name, tag] of givenTags)
        tags[name] = tag;
    frozenConfig = null;
}

var pkg = {"name":"@wcstack/wakelock","version":"4.37.1"};

/**
 * wakelockCapabilities.ts
 *
 * Wake Lock node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。wake lock は request / release の pure sink で競合する operation を持た
 * ないため lane は持たず、error taxonomy(errorInfo)のみを採用する。
 *
 * error 面は sensor family(`{ error: <name>, message }`)とは異なり、`WakeLockCore._setError`
 * は生の `Error`(または clear の null)を受け取る。分類は `Error.name` で行う。
 *
 * NOTE(未対応環境について): Screen Wake Lock API は "unsupported" を error として通知しない。
 * `navigator.wakeLock` 不在時、Core の `_acquire()` は silent no-op(`held` は false のまま・
 * error 未設定)で戻る。よって sensor family のような `capability-missing` / phase="probe" の
 * 分岐は wake lock には存在しない(到達不能なので実装しない)。error が出るのは
 * `navigator.wakeLock.request()` の reject を `_normalizeError` で正規化した場合のみ。
 */
/** 安定した wake lock error code(taxonomy)。値は公開キーとして固定。 */
const WCS_WAKELOCK_ERROR_CODE = {
    /** `NotAllowedError` — ページ非可視/非アクティブ、または permission / feature-policy による拒否。 */
    NotAllowed: "not-allowed",
    /** その他の `request()` 失敗(非 Error reject の正規化など)。 */
    WakeLockError: "wakelock-error",
};
/**
 * wake lock の失敗を serializable な error taxonomy に写す。`error` は
 * `WakeLockCore._setError` に渡る生の `Error`(`navigator.wakeLock.request()` の reject を
 * `_normalizeError` で正規化したもの)。
 *
 * - `NotAllowedError` は取得(request/acquire)時の拒否 — ページ非可視・permission /
 *   feature-policy ブロック → phase="start" / not-allowed。
 * - それ以外(非 Error reject を正規化した `Error` name="Error" など)は phase="execute" /
 *   wakelock-error。
 *
 * いずれも retry で確実には回復しないため recoverable=false(可視復帰時の再取得は Core が
 * 内部で担うが、taxonomy 上の分類としては false)。"unsupported" は error にならない
 * (silent no-op)ため capability-missing の分岐は無い(ファイル冒頭 NOTE 参照)。
 */
function deriveWakeLockErrorInfo(error) {
    if (error.name === "NotAllowedError") {
        return { code: WCS_WAKELOCK_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message: error.message };
    }
    return { code: WCS_WAKELOCK_ERROR_CODE.WakeLockError, phase: "execute", recoverable: false, message: error.message };
}

/**
 * Headless screen-wake-lock primitive — a thin, framework-agnostic wrapper around
 * the Screen Wake Lock API exposed through the wc-bindable protocol.
 *
 * Unlike the other @wcstack sensors (geolocation / intersection), the wake lock is
 * a pure *sink*: nothing is read from the device. A bound state drives the desired
 * intent (`request()` / `release()`), and the only observable outputs are `held`
 * (whether a sentinel is actually held) and `error`.
 *
 * The OS releases the lock whenever the page stops being visible (tab hidden,
 * window minimized). To honor the declarative intent ("keep awake *while* active"),
 * the Core keeps the desired flag (`_active`) and re-acquires the lock on the next
 * `visibilitychange` back to visible. So `_active` (desired) and `held` (actual)
 * diverge across an auto-release — and only `held` is published, because desired
 * does not change when the OS drops the lock.
 *
 * Never-throw: `request()` never rejects (a failure surfaces via `error`), and an
 * unsupported environment is a silent no-op (`held` stays false), consistent with
 * the other @wcstack sensors.
 */
class WakeLockCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "held", event: "wcs-wakelock:held-changed", semantics: "state" },
            { name: "error", event: "wcs-wakelock:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from the raw `error` (not-allowed / wakelock-error);
            // the existing `error` property/event are unchanged. Fires
            // wcs-wakelock:error-info-changed. No lane — the wake lock is a pure sink (request /
            // release do not compete).
            { name: "errorInfo", event: "wcs-wakelock:error-info-changed", semantics: "state" },
        ],
        commands: [
            { name: "request", async: true },
            { name: "release" },
        ],
    };
    _target;
    _type;
    // `_active` is the desired intent (input); `_held` is whether a sentinel is
    // actually held right now (output). They diverge across an OS auto-release.
    _active = false;
    _held = false;
    _error = null;
    _errorInfo = null;
    _sentinel = null;
    // Bumped on every release()/new acquire so an in-flight async request() that
    // resolves late can detect it was superseded and drop its sentinel (mirrors the
    // generation guards in GeolocationCore).
    _gen = 0;
    // True while an `_acquire()` is awaiting `navigator.wakeLock.request()`. The
    // `_held` flag is only set *after* that await resolves, so it cannot guard
    // against concurrent entry: two rapid visibilitychange events (or a Shell toggle
    // overlapping an in-flight request) would both pass `!this._held` and each call
    // `request()`. This in-flight flag closes that window — a re-entrant acquire is a
    // no-op. The `_gen` guard still ensures the *final* state is correct; this just
    // avoids the redundant `request()` call (and its duplicate error path on a denied
    // environment).
    _acquiring = false;
    _visibilityBound = false;
    // SSR (§3.8): a pure sink has no asynchronous probe to await — `request()` is
    // fire-and-forget and meaningless server-side — so readiness is immediate.
    _ready = Promise.resolve();
    constructor(target, type = "screen") {
        super();
        this._target = target ?? this;
        this._type = type;
    }
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). The wake lock is command-driven (request / release) with no
    // ambient subscription to establish on connect, so observe() is an idempotent
    // no-op that resolves once ready; dispose() (below) tears down the visibility
    // listener, releases any held sentinel, and bumps _gen via release().
    observe() {
        return this._ready;
    }
    get held() {
        return this._held;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-wakelock:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /** The desired intent. Read-only reflection; not a wc-bindable property (it does
     * not change on an OS auto-release, so there is nothing to observe). */
    get active() {
        return this._active;
    }
    get type() {
        return this._type;
    }
    set type(value) {
        // Currently effectively a no-op: "screen" is the only standardized lock type,
        // so `WakeLockKind` is a single value and this setter never observes a real
        // change. Kept as a forward-compatible seam for when the spec adds lock types.
        //
        // Takes effect on the next acquire. Changing the type mid-hold deliberately does
        // NOT re-acquire — the live sentinel is left as is, so a type change applies only
        // from the following acquire. If multiple lock types are ever added this becomes
        // an observable behavior gap (a held lock keeps its old type until release/re-
        // acquire) and must be re-examined — likely re-acquire here when held.
        this._type = value;
    }
    // --- State setters with event dispatch ---
    _setHeld(held) {
        if (this._held === held)
            return;
        this._held = held;
        this._target.dispatchEvent(new CustomEvent("wcs-wakelock:held-changed", {
            detail: held,
            bubbles: true,
        }));
    }
    _setError(error) {
        // Value guard, not just reference: a denied request rejects with a *fresh*
        // Error on every visibility-driven retry, so a reference compare would let a
        // permanently-denied environment re-dispatch the same failure on each
        // hidden→visible toggle. Compare name+message too. Transitions through null (a
        // success clears the error) always re-fire, so a genuinely new failure is seen.
        if (this._sameError(this._error, error))
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the raw
        // Error (or null on clear). Fires before the `error` event so an observer binding
        // both sees the classification first, mirroring the io-node family.
        this._commitErrorInfo(error === null ? null : deriveWakeLockErrorInfo(error));
        this._target.dispatchEvent(new CustomEvent("wcs-wakelock:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (which already same-value-guards on the error name +
    // message via _sameError), so errorInfo transitions exactly when error does — no
    // separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-wakelock:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    _sameError(a, b) {
        if (a === b)
            return true;
        if (a !== null && b !== null)
            return a.name === b.name && a.message === b.message;
        return false;
    }
    // --- Public API ---
    /**
     * Mark the lock as desired and acquire it. Idempotent while already held. If the
     * API is unavailable or the page is currently hidden, the desired flag is still
     * set (so the lock is acquired on the next return to visibility) but nothing is
     * acquired now. Never rejects — a request failure surfaces via `error`.
     */
    async request() {
        this._active = true;
        this._ensureVisibilityListener();
        await this._acquire();
    }
    /** Mark the lock as no longer desired and release any held sentinel. */
    release() {
        this._active = false;
        // Invalidate any in-flight acquire so a late-resolving request() drops its
        // sentinel instead of leaving a lock held after release.
        this._gen++;
        const sentinel = this._sentinel;
        if (sentinel) {
            this._sentinel = null;
            sentinel.removeEventListener("release", this._onRelease);
            void sentinel.release().catch(() => { });
        }
        this._setHeld(false);
    }
    /**
     * Full teardown: remove the visibility listener and release any held sentinel.
     * Call from the Shell's `disconnectedCallback`.
     *
     * Semantics: this is a terminal teardown, not a pause. After `dispose()` the Core
     * is meant to be discarded — there is no re-arm step, and the visibility listener
     * is gone, so an OS auto-release will no longer be followed by a re-acquire. A
     * later `request()` would still work in isolation (it re-attaches the listener via
     * `_ensureVisibilityListener`), but reusing a disposed Core is not an intended path;
     * the Shell always constructs a fresh Core per element instead.
     */
    dispose() {
        if (this._visibilityBound) {
            // §4 deviation: document-scoped Web API; no element-free alternative — the
            // Page Visibility `visibilitychange` event is only dispatched on `document`.
            document.removeEventListener("visibilitychange", this._onVisibilityChange);
            this._visibilityBound = false;
        }
        this.release();
    }
    // --- Internal ---
    async _acquire() {
        // idempotent: already holding a sentinel. The sentinel and not `_held`: between the two, the
        // events of the cleared error are fired, and a request() from one of them took a second lock,
        // which no release() let go (#952)
        if (this._sentinel)
            return;
        if (this._acquiring)
            return; // an acquire is already in flight — don't double-request
        const wakeLock = this._wakeLock();
        if (!wakeLock)
            return; // unsupported — stay active, never acquire (silent no-op)
        if (!this._isVisible())
            return; // hidden — defer to the next visibilitychange
        const gen = ++this._gen;
        this._acquiring = true;
        // Flag management is centralized in `finally` and the coalesced retry is invoked
        // exactly once, AFTER the try/catch/finally settles. This keeps the reject and
        // resolve paths symmetric: neither calls `_retryIfStillDesired()` from inside the
        // try/catch (which would let `finally` re-clear the `_acquiring=true` the retry's
        // synchronous re-entry just set, reopening the double-request window). `superseded`
        // records that a newer release()/request() bumped `_gen` mid-flight so its still-
        // live intent — blocked by the in-flight guard at the time — gets one retry here.
        // NOTE: no early `return` inside the try/catch below — every branch must fall
        // through to the post-`finally` retry. A `return` from inside the try would run
        // `finally` and then exit the function, skipping the `if (superseded)` retry.
        let superseded = false;
        let sentinel = null;
        let failed = null;
        try {
            sentinel = await wakeLock.request(this._type);
        }
        catch (e) {
            if (gen !== this._gen) {
                // Superseded while awaiting — drop this stale failure (do not clobber the
                // newer state) and let the post-finally retry honor the live intent.
                superseded = true;
            }
            else {
                failed = this._normalizeError(e);
            }
        }
        finally {
            // The sole owner of the flag clears it here — on every exit path. A concurrent
            // re-entrant `_acquire()` was a no-op at the `_acquiring` guard, so it never owns
            // the flag; a superseding release()/acquire only bumps `_gen` and does not start
            // its own in-flight cycle until this clears the flag. Because this runs before
            // the retry below, the retry's `_acquiring=true` is never clobbered.
            this._acquiring = false;
        }
        if (sentinel !== null && gen !== this._gen) {
            // release() (or a newer acquire) ran while we awaited — this sentinel is
            // unwanted; drop it so no lock lingers, and retry the newer intent below.
            void sentinel.release().catch(() => { });
            superseded = true;
        }
        else if (sentinel !== null) {
            this._sentinel = sentinel;
            sentinel.addEventListener("release", this._onRelease);
            this._setError(null);
            // (a listener of the cleared error may have released it: nothing is held then, #952)
            if (this._sentinel === sentinel)
                this._setHeld(true);
        }
        else if (failed !== null) {
            // A live (non-superseded) failure: surface it. Never retried — the intent is
            // honored but the environment denied it, so looping would spin.
            this._setError(failed);
            this._setHeld(false);
        }
        // Coalesced retry: at most one re-attempt per supersession, after the flag is
        // clear. The `_acquiring` guard inside still protects any concurrent re-entry that
        // overlaps THIS retry's own in-flight window (reject- and resolve-retry alike).
        if (superseded)
            this._retryIfStillDesired();
    }
    /**
     * Re-attempt an acquire after an in-flight one was *superseded* (its generation no
     * longer matches), but only if the lock is still desired, not already held, and the
     * page is visible. This recovers a request() that was coalesced away by the
     * in-flight `_acquiring` guard: during a release()→request() overlap, the second
     * request() bumps `_gen` and is a no-op at the guard, so without this retry its
     * still-live intent would be lost until the next visibilitychange or manual call.
     *
     * Bounded — cannot loop forever: a retry runs ONLY on supersession, and a
     * supersession requires an external release()/request() to bump `_gen` mid-flight.
     * A retry's own `_acquire()`, if it is itself not superseded, terminates by either
     * acquiring (held=true) or recording the live failure (held=false, error set) —
     * neither path retries. So a denied environment that keeps rejecting does not
     * recurse; the retry chain length is bounded by the number of external overlaps.
     */
    _retryIfStillDesired() {
        if (this._active && !this._held && this._isVisible()) {
            void this._acquire();
        }
    }
    // Fired for an OS release of a held sentinel — which the spec allows for several
    // reasons, NOT only a visibility change: tab hidden / window minimized, but also
    // battery-low, power-saver mode, etc. while the page stays visible. We reflect
    // held=false, then (lease renewal) re-acquire immediately IF the page is still
    // visible and the lock is still desired — because a visible-context release emits no
    // `visibilitychange`, so the visibilitychange listener (②) would never fire and the
    // lock would stay stuck at desired=true / held=false. The hidden case is the no-op
    // here: re-acquire is gated on `_isVisible()`, so a hide-driven release defers to ②
    // (re-acquire on the return to visibility), avoiding a release→acquire loop while
    // hidden.
    _onRelease = () => {
        // The `if (this._sentinel)` false branch is defensive and unreachable in practice:
        // this listener is only ever attached to the live `_sentinel`, and the only paths
        // that null `_sentinel` (this handler itself, and release()) remove this listener
        // in the same step — so the listener and a non-null `_sentinel` are coupled and
        // this never fires with `_sentinel === null`. Guarded anyway in case a host
        // dispatches a spurious second "release". (c8 ignore the unhittable else.)
        /* c8 ignore next */
        if (this._sentinel) {
            this._sentinel.removeEventListener("release", this._onRelease);
            this._sentinel = null;
        }
        this._setHeld(false);
        this._reacquireAfterRelease();
    };
    /**
     * Lease renewal after an OS release while the page is still visible. Honors the
     * "keep awake *while* active" promise for releases that do NOT coincide with a
     * visibility change (battery-low / power-saver), which otherwise leave the lock
     * stuck at desired=true / held=false until the next hide→show cycle.
     *
     * Bounded on failure: this only runs from `_onRelease`, which only fires when a
     * sentinel was genuinely acquired and then released. A re-acquire that FAILS takes
     * `_acquire()`'s live-failure path (error recorded, held=false) and attaches no
     * listener, so it cannot re-enter `_onRelease` — a denied environment records the
     * error once and stops. This is the dominant real path: per the Wake Lock spec a
     * re-request under battery-low / power-saver is rejected (`NotAllowedError`), so the
     * renewal terminates there.
     *
     * The one path NOT bounded by a counter is a pathological host that keeps GRANTING
     * the re-request and then immediately auto-releasing it (grant→release reflux). Each
     * iteration yields to the event loop and consumes a real OS grant, so it is not a
     * tight/synchronous loop, but it would churn request() calls. We deliberately do NOT
     * add a debounce or renewal cap: that reflux is not documented browser behavior
     * (real browsers reject, not grant-then-revoke), and the extra timing state would
     * complicate the pure-sink design to defend a case that does not occur in practice.
     *
     * The `_isVisible()` / `!_acquiring` guards (doubled by `_acquire()`'s own in-flight
     * and held guards) prevent re-entry during an in-flight acquire and while hidden.
     */
    _reacquireAfterRelease() {
        if (this._active && this._isVisible() && !this._acquiring) {
            void this._acquire();
        }
    }
    // ② Re-acquire when the page becomes visible again while the lock is still
    // desired but was auto-released. This is what makes `active` a durable intent.
    _onVisibilityChange = () => {
        if (this._isVisible() && this._active && !this._held) {
            void this._acquire();
        }
    };
    _ensureVisibilityListener() {
        if (this._visibilityBound)
            return;
        // §4 deviation: document-scoped Web API; no element-free alternative — the
        // Page Visibility `visibilitychange` event is only dispatched on `document`.
        document.addEventListener("visibilitychange", this._onVisibilityChange);
        this._visibilityBound = true;
    }
    _wakeLock() {
        return navigator.wakeLock ?? null;
    }
    _isVisible() {
        // §4 deviation: document-scoped Web API; no element-free alternative —
        // `visibilityState` lives on `document`, not on any element.
        return document.visibilityState === "visible";
    }
    _normalizeError(e) {
        return e instanceof Error ? e : new Error(String(e));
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

/**
 * `<wcs-wakelock>` — declarative Screen Wake Lock.
 *
 * The first @wcstack tag that is a pure *sink*: every other sensor is an
 * element→state producer, but the wake lock is state→element. The headline
 * binding is `active@isPlaying` — hold the screen awake while a bound boolean is
 * true. `active` is the single input knob (a mirrored attribute); `held` and
 * `error` are the observable outputs.
 *
 * The OS auto-releases the lock when the page is hidden; the Core re-acquires it
 * on the next return to visibility while `active` is still set, so the binding
 * means "keep awake *while* active", not just "acquire once".
 */
class WcsWakeLock extends HTMLElement {
    // SSR contract (§4.1/@wcstack/server): the renderer awaits elements declaring
    // `hasConnectedCallbackPromise = true` before snapshotting. The wake lock has no
    // connect-time async probe to await (acquire is fire-and-forget and meaningless
    // server-side), so `connectedCallbackPromise` is backed by the Core's no-op
    // `observe()`, which resolves immediately. The flag is still declared `true` so
    // the renderer reads it via `ctor.hasConnectedCallbackPromise` and the Shell
    // participates uniformly in the SSR await protocol.
    static hasConnectedCallbackPromise = true;
    // `active` drives request/release; `type` propagates to the Core's next acquire.
    // `manual` is intentionally excluded: it is a connect-time policy ("don't auto-
    // acquire on connect"), not a live switch.
    static observedAttributes = ["active", "type"];
    static wcBindable = {
        ...WakeLockCore.wcBindable,
        // Settable surface. `active` is the declarative intent; `type` selects the lock
        // kind; `manual` opts out of auto-acquire on connect. The request / release
        // commands are inherited from the Core via the spread above.
        inputs: [
            { name: "active", attribute: "active" },
            { name: "type", attribute: "type" },
            { name: "manual", attribute: "manual" },
        ],
        // Core の commands をそのまま継承（単一情報源）。<wcs-intersect>/<wcs-sse> と同型。
        // spread でも継承されるが、Core に command 追加時の追従漏れを防ぐため明示参照する。
        commands: WakeLockCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    // True from the end of connectedCallback until disconnectedCallback. On upgrade,
    // attributeChangedCallback runs for the markup's attributes before
    // connectedCallback (with isConnected already true), and connectedCallback's
    // upgradeProperties() replays early inputs in declaration order, so gating on
    // isConnected started work before `manual` was applied. connectedCallback
    // schedules the first run itself (_scheduleAcquire), which reads the values after
    // the replay — and after anything written in the same task (as <wcs-ws> does).
    _attached = false;
    // _scheduleAcquire のマイクロタスクが待っている間 true
    _acquirePending = false;
    _internals = null;
    constructor() {
        super();
        this._core = new WakeLockCore(this);
        this._internals = this._initInternals();
        this._wireStates({
            "wcs-wakelock:held-changed": (d) => ({ held: d === true }),
            "wcs-wakelock:error": (d) => ({ error: d != null }),
        });
    }
    // SSR (§4.1): the renderer awaits this before snapshotting. Backed by the Core's
    // observe() (a no-op resolving immediately for this command-driven sink).
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return this._internals ? [...this._internals.states] : [];
    }
    _initInternals() {
        // never-throw (async-io-node-guidelines.md §3.6): attachInternals is absent
        // in happy-dom / older environments, and pre-125 Chromium rejects
        // non-dashed state names from states.add() (probed and discarded here).
        // Either case silently disables reflection — the component still works,
        // it just doesn't expose :state() selectors.
        try {
            if (typeof this.attachInternals !== "function")
                return null;
            const internals = this.attachInternals();
            internals.states.add("wcs-probe");
            internals.states.delete("wcs-probe");
            return internals;
        }
        catch {
            return null;
        }
    }
    _wireStates(map) {
        if (this._internals === null)
            return;
        const states = this._internals.states;
        for (const [event, toStates] of Object.entries(map)) {
            this.addEventListener(event, (e) => {
                const debug = this.hasAttribute("debug-states");
                for (const [name, on] of Object.entries(toStates(e.detail))) {
                    try {
                        // The ternary expression-statement form trips ESLint no-unused-expressions.
                        if (on) {
                            states.add(name);
                        }
                        else {
                            states.delete(name);
                        }
                    }
                    catch { /* never-throw */ }
                    if (debug)
                        this.toggleAttribute(`data-wcs-state-${name}`, on);
                }
            });
        }
    }
    // --- Attribute accessors ---
    //
    // Input setters never let setAttribute stringify null / undefined (an
    // "undefined" `type` would reach the Core and make the next request reject):
    // `null` removes the attribute (the documented default), `undefined` restores
    // the attribute the element started with (wc-bindable producer guidance P1;
    // React 19 and a direct assignment deliver it, @wcstack/state does not).
    get active() {
        // Reflects the *attribute*, not the Core's desired intent (`_core.active`). These
        // can diverge: invoking the `request` / `release` commands directly (e.g. via a
        // command-token binding) flips the Core's desired flag without touching the
        // attribute, so `el.active` may read false while `el.held` is true (or vice
        // versa). The attribute is the declarative input surface; the commands are an
        // imperative side door. Bind via `active@...` for a single source of truth.
        return this.hasAttribute("active");
    }
    set active(value) {
        reflectBooleanAttribute(this, "active", value);
    }
    get type() {
        // Only "screen" is standardized; an absent/empty attribute defaults to it.
        return this.getAttribute("type") || "screen";
    }
    set type(value) {
        reflectAttribute(this, "type", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    // --- Core delegated getters ---
    get held() {
        return this._core.held;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    // --- Commands ---
    /** Acquire (and keep) the wake lock. Never rejects — see the `error` property. */
    request() {
        return this._core.request();
    }
    /** Release the wake lock and stop re-acquiring it. */
    release() {
        // 同じタスクで接続の後に release されたら、待っている自動取得も取り消す
        // （同期で取りに行っていた頃は、request → release で離したままだった）
        this._acquirePending = false;
        this._core.release();
    }
    // --- Lifecycle ---
    connectedCallback() {
        // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
        upgradeProperties(this);
        // Headless resource: no layout box (mirrors the @wcstack sensor convention).
        this.style.display = "none";
        // Propagate the requested lock type to the Core. Currently a no-op in effect:
        // "screen" is the only standardized type, so `type` is always "screen". Wired
        // up as a forward-compatible seam (observedAttributes + setter + this line) for
        // when the spec adds lock types; until then it carries a constant.
        this._core.type = this.type;
        // Establish monitoring (§3.5) and expose readiness for SSR (§4.1). observe()
        // is a no-op that resolves immediately for this command-driven sink.
        this._connectedCallbackPromise = this._core.observe();
        this._attached = true;
        this._scheduleAcquire();
    }
    // 接続時の自動取得の判断はマイクロタスクで、そのときの manual / active で 1 回だけ行う
    // （timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、新しいルートの
    // params から state が入力を書くのはマイクロタスク — その場で判断すると、前の active /
    // manual でロックを取りに行っていた（docs/seam-apps.md、shift-desk）。その時点で外れて
    // いれば何もしない。間に来た active の変化は従来どおりその場で request / release する
    // （manual に関わらない live toggle）— request は Core で冪等なので、ここと重なっても
    // 取りに行くのは 1 回。
    _scheduleAcquire() {
        if (this._acquirePending)
            return;
        this._acquirePending = true;
        queueMicrotask(() => {
            // release() が取り消した（そのあと同じタスクで積み直されたら、それが判断する）
            if (!this._acquirePending)
                return;
            this._acquirePending = false;
            if (this._attached && !this.manual && this.active) {
                void this._core.request();
            }
        });
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._attached = false;
        this._core.dispose();
    }
    attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue)
            return;
        // Ignore changes applied before connectedCallback has run (createElement +
        // setAttribute, the markup attributes on upgrade, upgradeProperties replaying an
        // early `active` before `manual`): connectedCallback applies the initial state.
        // Acquiring a lock for a detached element would be wrong.
        if (!this._attached)
            return;
        if (name === "type") {
            this._core.type = this.type;
            return;
        }
        // name === "active": a live toggle always drives request/release. `manual` only
        // gates the connect-time auto-acquire, not an explicit author toggle.
        if (this.active) {
            void this._core.request();
        }
        else {
            this._core.release();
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
        [config.tagNames.wakelock, WcsWakeLock],
    ]);
}

function bootstrapWakeLock(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { WCS_WAKELOCK_ERROR_CODE, WakeLockCore, WcsWakeLock, bootstrapWakeLock, getConfig };
//# sourceMappingURL=index.esm.js.map
