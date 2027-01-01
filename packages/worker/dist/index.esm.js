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
    triggerAttribute: "data-worker-target",
    tagNames: {
        worker: "wcs-worker",
    },
}, "[@wcstack/worker] bootstrapWorker");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/worker","version":"5.6.0"};

/** Stable error codes for `<wcs-worker>`. */
const WCS_WORKER_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    InvalidArgument: "invalid-argument",
    WorkerError: "worker-error",
};
/** Map a normalized `WcsWorkerErrorDetail` to `WcsIoErrorInfo`. */
function deriveWorkerErrorInfo(error) {
    const { name, message } = error;
    if (name === "TypeError" && message === "src is required.") {
        return { code: WCS_WORKER_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
    }
    if (name === "TypeError" || name === "ReferenceError") {
        return { code: WCS_WORKER_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    return { code: WCS_WORKER_ERROR_CODE.WorkerError, phase: "execute", recoverable: false, message };
}

/**
 * Trusted Types (`require-trusted-types-for 'script'`) 対応。正本は docs/csp.md §7。
 *
 * `new Worker(url)` は TrustedScriptURL sink なので、TT 強制下では素の文字列を渡すと
 * 落ちる。ただしここに来る URL は `<wcs-worker src="...">`＝**作者が書いた属性値**で
 * あって、ユーザー入力でもレスポンスでもない。加えて worker のスクリプト取得元は
 * `worker-src` で別途縛られている。よってここは identity policy で署名してよい層。
 *
 * policy 名は全 @wcstack パッケージで単一の `wcstack` に固定し、生成結果をグローバル
 * スロットで共有する（`trusted-types` ディレクティブがある場合、`'allow-duplicates'`
 * 無しの重複生成は例外になるため）。
 *
 * **利用側が注入した policy はここでは優先しない。** 注入口は「信頼できない値に対する
 * sanitizer」として使われる想定なので、作者が書いた `src` をそこに通す理由が無い。
 * identity policy を作れなかったときだけフォールバックし、その場合は 1 度警告する。
 */
/** 利用側が policy を差し込むグローバルスロット（全 @wcstack パッケージ共通）。 */
const TRUSTED_TYPES_POLICY_SLOT = Symbol.for("wcstack.trustedTypes.policy");
/** wcstack が生成した identity policy を共有するスロット（内部用）。 */
const INTERNAL_POLICY_SLOT = Symbol.for("wcstack.trustedTypes.internal");
const POLICY_NAME = "wcstack";
/** 利用側が注入した policy。 */
function getTrustedTypesPolicy() {
    const value = globalThis[TRUSTED_TYPES_POLICY_SLOT];
    if (value === null || typeof value !== "object")
        return null;
    return value;
}
/** 利用側 policy を設定する（`null` で解除）。 */
function setTrustedTypesPolicy(policy) {
    globalThis[TRUSTED_TYPES_POLICY_SLOT] = policy;
}
/**
 * 作者制御の文字列に署名するための共有 identity policy。TT 非対応ブラウザでは
 * null（呼び出し側は生文字列のまま進む）。生成失敗も null をキャッシュして、
 * 診断は 1 度だけ出す。
 */
function getInternalPolicy() {
    const holder = globalThis;
    const cached = holder[INTERNAL_POLICY_SLOT];
    if (cached !== undefined)
        return cached;
    const factory = globalThis.trustedTypes;
    let policy = null;
    if (factory && typeof factory.createPolicy === "function") {
        try {
            policy = factory.createPolicy(POLICY_NAME, {
                createHTML: (input) => input,
                createScriptURL: (input) => input,
            });
        }
        catch (error) {
            // 利用側 policy に落ちられるなら、報告は初回使用時の 1 回の warn（trustAuthoredScriptURL）
            // に任せる — docs/csp.md §7。落ちる先が無いときだけ、直し方付きで error にする
            if (typeof getTrustedTypesPolicy()?.createScriptURL !== "function") {
                console.error(`[@wcstack/worker] Could not create the Trusted Types policy "${POLICY_NAME}". `
                    + `Allow it in the CSP (\`trusted-types ${POLICY_NAME};\`), or inject your own policy `
                    + `at globalThis[Symbol.for("wcstack.trustedTypes.policy")]. See docs/csp.md section 7.`, error);
            }
        }
    }
    holder[INTERNAL_POLICY_SLOT] = policy;
    return policy;
}
let _fallbackWarned = false;
/**
 * 作者が書いたスクリプト URL を TrustedScriptURL に変換する。
 *
 * 解決順は 共有 identity policy > （TT はあるが identity policy を作れなかった場合のみ）
 * 利用側 policy > 生文字列。TT 非対応ブラウザでは署名自体が不要なので素通しする。
 */
function trustAuthoredScriptURL(url) {
    const internal = getInternalPolicy();
    const internalCreate = internal?.createScriptURL;
    if (typeof internalCreate === "function") {
        return internalCreate.call(internal, url);
    }
    if (!("trustedTypes" in globalThis))
        return url;
    const adopted = getTrustedTypesPolicy();
    const adoptedCreate = adopted?.createScriptURL;
    if (typeof adoptedCreate === "function") {
        if (!_fallbackWarned) {
            _fallbackWarned = true;
            console.warn(`[@wcstack/worker] Falling back to the injected Trusted Types policy to sign the worker `
                + `URL, because the "${POLICY_NAME}" policy could not be created. `
                + `Allow \`trusted-types ${POLICY_NAME};\` in the CSP to avoid this. See docs/csp.md section 7.`);
        }
        return adoptedCreate.call(adopted, url);
    }
    return url;
}

/**
 * Headless Dedicated Worker primitive. A thin, framework-agnostic wrapper around
 * the `Worker` API exposed through the wc-bindable protocol.
 *
 * A Worker is a "headless async message-passing resource that owns a child
 * thread" — structurally identical to BroadcastCore (structured-clone payloads,
 * no wire encoding, `post` is a `state → element` command-token and an incoming
 * `message` is an `element → state` event-token) with one extra axis: this Core
 * *owns* the underlying resource, so `start()` / `terminate()` spawn and tear
 * down the thread, mirroring how WebSocketCore owns its socket.
 *
 * Message model is bus-style (fire-and-forget `post`, observe `message`), not
 * RPC: there is no request/response correlation. Payloads ride structured clone
 * with NO JSON round-trip (symmetrical with BroadcastCore, deliberately unlike
 * WebSocketCore). The Core never throws — a spawn failure (bad URL, CSP block,
 * absent `Worker`), a non-cloneable `post` (`DataCloneError`), a `post` with no
 * running worker (`InvalidStateError`), an uncaught worker error, and a
 * `messageerror` all flow through the `error` property.
 */
class WorkerCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "message", event: "wcs-worker:message", semantics: "event" },
            { name: "error", event: "wcs-worker:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error` (name + message); the existing
            // `error` property/event are unchanged. Fires wcs-worker:error-info-changed. No
            // lane — the worker is a command-driven owner, not a concurrent-operation node.
            { name: "errorInfo", event: "wcs-worker:error-info-changed", semantics: "state" },
            { name: "running", event: "wcs-worker:running-changed", semantics: "state" },
        ],
        // `requires` (wc-bindable 0.11, a declaration — stable in 1.0): `post` with no worker running is refused
        // (`[wcs/command-not-ready]`: the message is lost). A binder makes the call whatever it names; the hint is for
        // tooling and diagnostics. The element inherits these commands.
        commands: [
            { name: "start" },
            { name: "post", requires: ["running"] },
            { name: "terminate" },
        ],
    };
    _target;
    _worker = null;
    _message = null;
    _error = null;
    _errorInfo = null;
    _running = false;
    // Spawn configuration, retained so an automatic restart can re-spawn the same
    // script with the same options.
    _src = "";
    _type = "module";
    _name = "";
    // Restart-on-error bookkeeping (opt-in; bounded like WebSocketCore reconnect).
    // `_restartCount` is CUMULATIVE over the worker's lifetime: it counts every
    // restart since the last start() and is NOT reset by a period of stable
    // operation, so `_maxRestarts` bounds total restarts, not consecutive crashes.
    // It is reset to 0 only by start() (a fresh spawn / src switch).
    _restartOnError = false;
    _maxRestarts = Infinity;
    _restartInterval = 0;
    _restartCount = 0;
    _restartTimer = null;
    // Generation guard (§3.4): bumped on dispose() and captured at restart-timer
    // schedule time. A restart deferred via setTimeout is the Core's only async
    // work; if dispose() runs while it is pending, the stale timer MUST NOT
    // re-spawn a worker on a torn-down element. _clearRestartTimer() already
    // cancels the pending timer from inside the Core, so this guard is
    // defense-in-depth for any path that fires the callback after invalidation.
    _gen = 0;
    // The spawn in progress (start(), or a restart), from its first event until its worker
    // exists. Events are synchronous: a listener that calls start() replaces it, one that calls
    // terminate() or dispose() clears it, and the spawn stops there instead of leaving a worker
    // nobody holds (async-io-node-guidelines.md §3.3, #953).
    _starting = null;
    // SSR (§3.8): a worker is command-driven (spawned on start()), so there is no
    // asynchronous probe to await — readiness is immediate.
    _ready = Promise.resolve();
    /**
     * Whether `[wcs/command-not-ready]` was said in this outage: a `post()` refused because the
     * element is not ready loses what it carried, and `error` alone told only a page that binds it.
     * Said once per outage (docs/v4-direction-2026-10.md, the I/O command policy): a worker starting
     * resets it. Once per element was once per page life — a route puts the same element back on
     * every entry, so the next outage's lost message went unsaid (docs/seam-apps.md, shift-desk).
     */
    _toldNotReady = false;
    /** Whether `[wcs/post-uncloneable]` was said for this element. */
    _toldUncloneable = false;
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). The worker is command-driven (start/post/terminate), so
    // there is no subscription to establish up front: observe() is an idempotent
    // no-op that resolves once ready. dispose() (below) tears down the worker,
    // cancels any pending restart and invalidates in-flight async via _gen.
    observe() {
        return this._ready;
    }
    get message() {
        return this._message;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-worker:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    get running() {
        return this._running;
    }
    // --- State setters with event dispatch ---
    // Deliberately NO same-value guard. An incoming message is an event, not
    // idempotent state: the worker posting the same value twice is two distinct
    // occurrences and must re-fire wcs-worker:message each time so a `message:`
    // binding and any `eventToken.message:` subscriber see both.
    _setMessage(message) {
        this._message = message;
        this._target.dispatchEvent(new CustomEvent("wcs-worker:message", {
            detail: message,
            bubbles: true,
        }));
    }
    // Same-value guard. `error` has no derived state, so suppressing redundant
    // null→null dispatches (e.g. a successful spawn clearing an already-null error)
    // avoids spurious events. Reference identity suffices: each failure builds a
    // fresh object and the clear path always passes null.
    _setError(error) {
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // normalized error (name + message), or null on clear. Fires before the `error`
        // event so an observer binding both sees the classification first, mirroring the
        // io-node family.
        this._commitErrorInfo(error === null ? null : deriveWorkerErrorInfo(error));
        // A listener of that event may have started the next run, which cleared both: `error` is told only while it
        // is still the element's, so a binding never keeps a failure the element no longer has
        // (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-worker:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (which already same-value-guards on the error
    // reference), so errorInfo transitions exactly when error does — no separate
    // guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-worker:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    // No same-value guard needed: every spawn (`start`, restart) goes through
    // `_spawn` (false→true) only after `_terminateWorker` (true→false, guarded by
    // `_worker`), so `running` only ever moves on a real transition.
    _setRunning(running) {
        this._running = running;
        this._target.dispatchEvent(new CustomEvent("wcs-worker:running-changed", {
            detail: running,
            bubbles: true,
        }));
    }
    // --- Public API ---
    /**
     * Spawn the worker from `src`. Any previously-spawned worker is terminated
     * first, so calling `start()` again with a different `src` switches scripts.
     * Idempotent on the same `src` (re-spawning the script we are already running
     * is pure churn) — this also absorbs the custom-element upgrade path where a
     * connected element with a `src` attribute triggers both
     * attributeChangedCallback and connectedCallback, calling start() twice. A
     * consequence of this guard: changing only the options (`type`, `name`,
     * restart-*) while running the same `src` is ignored — call `terminate()`
     * then `start()` to re-spawn with new options. Never throws: a spawn failure
     * surfaces through `error`.
     */
    start(src, options = {}) {
        if (!src) {
            this._setError({ name: "TypeError", message: "src is required." });
            return;
        }
        if (this._worker && this._src === src)
            return;
        this._clearRestartTimer();
        const starting = (this._starting = {});
        this._terminateWorker();
        // a listener of `running` going false started another worker, or stopped this start
        if (this._starting !== starting)
            return;
        this._src = src;
        this._type = options.type ?? "module";
        this._name = options.name ?? "";
        this._restartOnError = options.restartOnError ?? false;
        this._maxRestarts = options.maxRestarts ?? Infinity;
        this._restartInterval = options.restartInterval ?? 0;
        this._restartCount = 0;
        this._setError(null);
        if (this._starting !== starting)
            return;
        this._spawn();
    }
    /**
     * Post a structured-cloneable value to the worker. The optional `transfer`
     * list moves ownership of `Transferable`s (ArrayBuffer, MessagePort, ...) — the
     * escape hatch the declarative layer cannot express. Never throws: a
     * non-cloneable value surfaces as `DataCloneError` and posting with no running
     * worker surfaces an `InvalidStateError`, both through `error`.
     */
    post(data, transfer) {
        if (!this._worker) {
            this._setError({
                name: "InvalidStateError",
                message: "Worker is not running. Call start(src) before post().",
            });
            this._warnNotReady();
            return;
        }
        try {
            if (transfer && transfer.length > 0) {
                this._worker.postMessage(data, transfer);
            }
            else {
                this._worker.postMessage(data);
            }
        }
        catch (err) {
            this._setError(this._normalizeError(err));
            this._warnUncloneable(err);
        }
    }
    // A message that cannot be structured-cloned is lost, and only a page that binds `error` heard
    // of it. A framework's reactive proxy is the usual one: Vue's `toRaw()` unwraps one level, so a
    // list of rows rebuilt with `filter` or a spread still holds proxies (docs/seam-apps.md,
    // fw-inventory). Said once per element.
    _warnUncloneable(err) {
        if (this._toldUncloneable || err?.name !== "DataCloneError")
            return;
        this._toldUncloneable = true;
        console.warn("[@wcstack/worker] [wcs/post-uncloneable] post() was refused: the message cannot be structured-cloned " +
            "(DataCloneError), so it is lost. It goes to `error` too. A framework's reactive proxy is the usual cause — " +
            "Vue's toRaw() unwraps one level only: pass a deep plain copy (JSON.parse(JSON.stringify(value)), or toRaw " +
            "on each level). (Said once per element.)", this._target);
    }
    _warnNotReady() {
        if (this._toldNotReady)
            return;
        this._toldNotReady = true;
        console.warn("[@wcstack/worker] [wcs/command-not-ready] post() was refused: no worker is running, so the message is lost. " +
            "It goes to `error` too. Give the element a `src` (or call start(src)) first. " +
            "(Said once until a worker starts again.)", this._target);
    }
    /** Terminate the worker. Idempotent — a no-op when none is running. */
    terminate() {
        this._starting = null;
        this._clearRestartTimer();
        this._terminateWorker();
    }
    /**
     * Tear the Core down for a disconnected Shell: terminate the worker and clear
     * `error` / `errorInfo` (dispatching their change events when an error was
     * set, per timing-and-firing-contract §22). Terminating a running worker also
     * dispatches `wcs-worker:running-changed` (true→false) via `_terminateWorker`.
     *
     * Asymmetry by design: `_message` is deliberately NOT reset. `error` is
     * transient state — a stale error from a previous worker would mislead after a
     * reconnect, so it is cleared. `message` is the last value received (an event
     * payload); it is retained as the Core's last-known datum and is naturally
     * overwritten by the next incoming message.
     */
    dispose() {
        // §3.4: invalidate any in-flight async (a pending restart timer) before
        // tearing down, so a stale timer that somehow fires cannot re-spawn.
        this._gen++;
        this._starting = null;
        this._clearRestartTimer();
        const error = this._error;
        this._terminateWorker();
        // Clear the error, with its event (timing-and-firing-contract §22): a route the
        // element leaves keeps its nodes — bindings included — for the next entry, and a
        // reset nobody heard left the old error in state (the respawn's own clear then
        // hit the same-value guard). errorInfo follows `error` through _setError. (Not the error
        // of a start() a listener of the event above made.)
        if (this._error === error)
            this._setError(null);
    }
    // --- Internal ---
    _spawn() {
        this._starting = null;
        try {
            // `new Worker(url)` は TrustedScriptURL sink。src は作者が書いた属性値なので
            // 共有 identity policy で署名してよい層（docs/csp.md §7）。TT 非対応ブラウザでは
            // 生文字列がそのまま返る。policy 生成に失敗した場合もここは従来どおり進み、
            // 実際の失敗は既存の catch が error / errorInfo に落とす。
            this._worker = new Worker(trustAuthoredScriptURL(this._src), { type: this._type, name: this._name || undefined });
        }
        catch (err) {
            this._setError(this._normalizeError(err));
            return;
        }
        this._worker.addEventListener("message", this._onMessage);
        this._worker.addEventListener("messageerror", this._onMessageError);
        this._worker.addEventListener("error", this._onError);
        // ready again: a post refused in the next outage is said again
        this._toldNotReady = false;
        this._setRunning(true);
    }
    _onMessage = (event) => {
        this._setMessage(event.data);
    };
    // Fired when the worker posted a value this context cannot deserialize. The
    // event carries no usable payload, so report a synthetic DataError.
    _onMessageError = () => {
        this._setError({
            name: "DataError",
            message: "Failed to deserialize a message received from the worker.",
        });
    };
    // An uncaught error inside the worker script. The worker itself stays alive
    // (the platform does not auto-terminate it), so restart-on-error explicitly
    // re-spawns a fresh worker when enabled and the bound is not exhausted.
    _onError = (event) => {
        const worker = this._worker;
        this._setError({
            name: "Error",
            message: event.message || "Worker script error.",
            filename: event.filename,
            lineno: event.lineno,
            colno: event.colno,
        });
        // A listener terminated the worker, or started another: there is nothing to restart. (Scheduled
        // anyway, the restart brought back a worker the page had just stopped.)
        if (this._worker !== worker)
            return;
        if (this._restartOnError && this._restartCount < this._maxRestarts) {
            this._scheduleRestart();
        }
    };
    _scheduleRestart() {
        this._clearRestartTimer();
        const gen = this._gen;
        this._restartTimer = setTimeout(() => {
            // §3.4: a dispose() between scheduling and firing bumps _gen; skip the
            // re-spawn so a torn-down Core does not resurrect a worker.
            if (gen !== this._gen)
                return;
            this._restartTimer = null;
            this._restartCount++;
            const starting = (this._starting = {});
            this._terminateWorker();
            if (this._starting !== starting)
                return;
            // Clear the crash error BEFORE re-spawning so a successful restart leaves a
            // consistent running=true / error=null state (an `error` binding must not
            // keep showing the previous script's failure once the fresh worker is live).
            // Order matters: _spawn() re-sets `error` if the new spawn itself fails, so
            // a failed restart still surfaces its own error rather than null.
            this._setError(null);
            if (this._starting !== starting)
                return;
            this._spawn();
        }, this._restartInterval);
    }
    _clearRestartTimer() {
        if (this._restartTimer !== null) {
            clearTimeout(this._restartTimer);
            this._restartTimer = null;
        }
    }
    _terminateWorker() {
        if (!this._worker)
            return;
        this._worker.removeEventListener("message", this._onMessage);
        this._worker.removeEventListener("messageerror", this._onMessageError);
        this._worker.removeEventListener("error", this._onError);
        this._worker.terminate();
        this._worker = null;
        this._setRunning(false);
    }
    _normalizeError(err) {
        if (err instanceof Error) {
            // DOMException is an Error subclass; its `name` (DataCloneError, etc.) is
            // the meaningful discriminator for consumers switching on failure kind.
            return { name: err.name, message: err.message };
        }
        return { name: "Error", message: String(err) };
    }
}

let registered = false;
// Attribute names for the optional post-on-click DOM trigger (clipboard.js-style
// DX). The element carrying `data-worker-target` points at a <wcs-worker> by id;
// the payload to post comes from either a literal `data-worker-text` or a
// `data-worker-from` CSS selector resolving to a source element.
const TEXT_ATTRIBUTE = "data-worker-text";
const FROM_ATTRIBUTE = "data-worker-from";
function resolveText(triggerElement) {
    // Literal text wins when present (including an empty string — posting "" is a
    // legitimate request). The `?? ""` right-hand side is defensive and
    // unreachable: hasAttribute() just returned true, so getAttribute() cannot be
    // null here. It exists only to satisfy the `string | null` return type — do
    // not chase coverage on it (the DOM contract makes the null branch impossible).
    if (triggerElement.hasAttribute(TEXT_ATTRIBUTE)) {
        return triggerElement.getAttribute(TEXT_ATTRIBUTE) ?? "";
    }
    const selector = triggerElement.getAttribute(FROM_ATTRIBUTE);
    if (!selector)
        return null;
    // A user-authored selector can be syntactically invalid (e.g. `[data-*` or a
    // bare `:not()`), which makes querySelector throw a SyntaxError. Swallow it and
    // treat the source as unresolvable — the same "nothing to post" path as a
    // selector that matches no element — so one bad attribute never crashes the
    // document-level click handler and kills autoTrigger for the whole tab.
    let source;
    try {
        source = document.querySelector(selector);
    }
    catch {
        return null;
    }
    if (!source)
        return null;
    // Read a form control's `value`; fall back to text content. A bare
    // `"value" in source` check is too broad — it also matches <button>,
    // <li value>, <progress>, etc. (which carry an unrelated `value`), posting the
    // wrong thing. Narrow to the text-bearing controls a user actually points
    // `data-worker-from` at; everything else falls through to textContent.
    if (source instanceof HTMLInputElement ||
        source instanceof HTMLTextAreaElement ||
        source instanceof HTMLSelectElement) {
        return source.value;
    }
    // `?? ""` is defensive: per the DOM spec only Document / DocumentType /
    // Notation nodes have a null `textContent`, and querySelector only ever returns
    // an Element (whose textContent is always a string). The branch is therefore
    // unreachable in practice and kept solely for the `string | null` type — not
    // worth a contrived test.
    return source.textContent ?? "";
}
function handleClick(event) {
    const target = event.target;
    if (!(target instanceof Element))
        return;
    const triggerElement = target.closest(`[${config.triggerAttribute}]`);
    if (!triggerElement)
        return;
    const workerId = triggerElement.getAttribute(config.triggerAttribute);
    if (!workerId)
        return;
    // Resolve the registered constructor at call time instead of importing
    // WcsWorker as a value (avoids a components ⇄ autoTrigger import cycle:
    // Worker.connectedCallback() calls registerAutoTrigger()). instanceof against
    // the customElements registry keeps the same identity guarantee.
    const WorkerCtor = customElements.get(config.tagNames.worker);
    const workerElement = document.getElementById(workerId);
    if (!WorkerCtor || !(workerElement instanceof WorkerCtor))
        return;
    const text = resolveText(triggerElement);
    // No resolvable source: leave the click alone (do not preventDefault) so the
    // element's default action is unaffected.
    if (text === null)
        return;
    // Suppress the default action so a post can run without navigating. Intentional:
    // do not attach data-worker-target to an element whose default action you also
    // want (a real <a href> link). See README "Optional DOM Triggering".
    event.preventDefault();
    workerElement.post(text);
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

// Named WcsWorker (not `Worker`) to avoid shadowing the global `Worker`
// constructor and to match the <wcs-broadcast> WcsBroadcast / <wcs-ws>
// WcsWebSocket convention.
class WcsWorker extends HTMLElement {
    // SSR (§4.1/§4.4): expose connectedCallbackPromise backed by _core.observe()
    // so a shell renderer can await first-connect readiness uniformly across all
    // IO nodes. The worker still spawns synchronously in connectedCallback; the
    // Core's observe() resolves immediately (command-driven, no async probe), so
    // the promise is effectively already-resolved but the contract is honored.
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...WorkerCore.wcBindable,
        // Shell-level settable surface. `src` selects the script; `manual` suppresses
        // auto-spawn; `keep-alive` keeps the worker past disconnect; the restart-*
        // inputs configure opt-in restart-on-error. There is no momentary `post`
        // property: posting needs an argument (the payload), so element actions run
        // via command-token (`command.post: $command.ping`) or the DOM autoTrigger,
        // keeping `post` a plain command and the `command.post:` wiring readable.
        inputs: [
            { name: "src", attribute: "src" },
            { name: "type", attribute: "type" },
            { name: "name", attribute: "name" },
            { name: "manual", attribute: "manual" },
            { name: "keepAlive", attribute: "keep-alive" },
            { name: "restartOnError", attribute: "restart-on-error" },
            { name: "maxRestarts", attribute: "max-restarts" },
            { name: "restartInterval", attribute: "restart-interval" },
        ],
        // Commands are identical to the Core's — the attribute accessors (src, type,
        // name, ...) do not collide with start/post/terminate.
        commands: WorkerCore.wcBindable.commands,
    };
    static get observedAttributes() { return ["src"]; }
    _core;
    _connectedCallbackPromise = Promise.resolve();
    // connectedCallback ran before (a reconnect defers its start: _scheduleStart)
    _everConnected = false;
    // _scheduleStart's microtask is waiting
    _startPending = false;
    _internals = null;
    constructor() {
        super();
        this._core = new WorkerCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-worker:running-changed": (d) => ({ running: d === true }),
            "wcs-worker:error": (d) => ({ error: d != null }),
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
    //
    // Input setters never let setAttribute stringify null / undefined (an
    // "undefined" src would spawn a Worker from "undefined"): `null` removes the
    // attribute (the documented default; an empty src does not spawn),
    // `undefined` restores the attribute the element started with (wc-bindable
    // producer guidance P1; @wcstack/state, React 19 and a direct assignment
    // deliver it).
    get src() {
        return this.getAttribute("src") || "";
    }
    set src(value) {
        reflectAttribute(this, "src", value);
    }
    get type() {
        return this.getAttribute("type") === "classic" ? "classic" : "module";
    }
    set type(value) {
        reflectAttribute(this, "type", value);
    }
    get name() {
        return this.getAttribute("name") || "";
    }
    set name(value) {
        reflectAttribute(this, "name", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    get keepAlive() {
        return this.hasAttribute("keep-alive");
    }
    set keepAlive(value) {
        reflectBooleanAttribute(this, "keep-alive", value);
    }
    get restartOnError() {
        return this.hasAttribute("restart-on-error");
    }
    set restartOnError(value) {
        reflectBooleanAttribute(this, "restart-on-error", value);
    }
    get maxRestarts() {
        const attr = this.getAttribute("max-restarts");
        // `max-restarts="Infinity"` is the documented default-equivalent for an
        // unbounded restart budget. parseInt("Infinity", 10) is NaN, so match it
        // explicitly rather than leaning on the NaN fallback (which would silently
        // break if that fallback ever changed). Any other non-numeric value still
        // falls back to Infinity via the NaN guard.
        if (attr === "Infinity")
            return Infinity;
        const parsed = attr ? parseInt(attr, 10) : Infinity;
        return Number.isNaN(parsed) ? Infinity : parsed;
    }
    set maxRestarts(value) {
        reflectAttribute(this, "max-restarts", value);
    }
    get restartInterval() {
        const attr = this.getAttribute("restart-interval");
        const parsed = attr ? parseInt(attr, 10) : 0;
        return Number.isNaN(parsed) ? 0 : parsed;
    }
    set restartInterval(value) {
        reflectAttribute(this, "restart-interval", value);
    }
    // --- Core delegated getters ---
    get message() {
        return this._core.message;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    get running() {
        return this._core.running;
    }
    // --- Commands ---
    start() {
        // an explicit start or terminate takes a reconnect's pending decision
        this._startPending = false;
        // Delegate unconditionally — including the empty-`src` case — so the Core's
        // never-throw contract holds at the Shell boundary too: start("") raises a
        // TypeError through `error` rather than failing silently. The auto-spawn
        // paths (connectedCallback / attributeChangedCallback) already gate on a
        // non-empty `src`, so this only affects an explicit `el.start()` call.
        this._core.start(this.src, {
            type: this.type,
            name: this.name,
            restartOnError: this.restartOnError,
            maxRestarts: this.maxRestarts,
            restartInterval: this.restartInterval,
        });
    }
    post(data, transfer) {
        this._core.post(data, transfer);
    }
    terminate() {
        this._startPending = false;
        this._core.terminate();
    }
    // --- Lifecycle ---
    attributeChangedCallback(name, _oldValue, newValue) {
        // (a reconnect's start is waiting for its microtask: it starts the src in effect then)
        if (name === "src" && this.isConnected && !this.manual && newValue && !this._startPending) {
            this.start();
        }
    }
    _scheduleStart() {
        if (this._startPending)
            return;
        this._startPending = true;
        queueMicrotask(() => {
            if (!this._startPending)
                return; // an explicit command took the decision meanwhile
            this._startPending = false;
            if (this.isConnected && !this.manual && this.src) {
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
        // SSR (§4.4): back connectedCallbackPromise with the Core's observe(). It
        // resolves immediately for this command-driven node, but wiring it keeps the
        // readiness contract uniform with the async-init IO nodes.
        this._connectedCallbackPromise = this._core.observe();
        if (!this._everConnected) {
            // The first connect starts at once, so a post in the same task reaches the worker.
            this._everConnected = true;
            if (!this.manual && this.src) {
                this.start();
            }
        }
        else {
            // A reconnect decides in a microtask, with the src then (timing-and-firing-contract §23).
            // @wcstack/router puts the same nodes back on a parameter-only navigation, and the state
            // writes the new route's inputs in a microtask (docs/seam-apps.md, shift-desk).
            this._scheduleStart();
        }
    }
    // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
    // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
    // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
    connectedMoveCallback() { }
    disconnectedCallback() {
        // Deliberately does NOT call unregisterAutoTrigger(). The autoTrigger click
        // listener is a single process-wide document listener (registerAutoTrigger
        // is idempotent), shared by every <wcs-worker> on the page — not owned by
        // this element. Tearing it down when the last element disconnects would
        // break a later-inserted trigger, so it is intentionally left installed for
        // the document's lifetime (one passive listener, negligible cost). This
        // mirrors <wcs-broadcast> / <wcs-clipboard>, which register but never
        // unregister either; unregisterAutoTrigger stays exported purely as a
        // symmetric teardown hook for tests / advanced manual control.
        //
        // keep-alive intentionally leaves the worker running past disconnect: the
        // worker outlives the element and ownership transfers to the caller, who must
        // call terminate() to free the thread. Without keep-alive the worker is torn
        // down like <wcs-ws> / <wcs-broadcast> close on disconnect.
        if (!this.keepAlive) {
            this._core.dispose();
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
        [config.tagNames.worker, WcsWorker],
    ]);
}

function bootstrapWorker(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { TRUSTED_TYPES_POLICY_SLOT, WCS_WORKER_ERROR_CODE, WcsWorker, WorkerCore, bootstrapWorker, getConfig, getTrustedTypesPolicy, setTrustedTypesPolicy };
//# sourceMappingURL=index.esm.js.map
