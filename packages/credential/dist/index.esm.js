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
        credential: "wcs-credential",
    },
}, "[@wcstack/credential] bootstrapCredential");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/credential","version":"5.4.0"};

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /io-core/operation-lane.ts by scripts/sync-io-core.mjs.
// Run `node scripts/sync-io-core.mjs` after editing the source.
// ===========================================================================
/**
 * 1 レーン = 独立した排他単位。Core が 1 つ以上所有する (module singleton にしない —
 * 複数 <wcs-fetch> 間で漏れるため)。
 */
class OperationLane {
    laneKey;
    policy;
    _ownerGeneration = 0;
    _latestEpoch = 0;
    _nextOperationId = 1;
    // latest / queue / exhaust の単一 active。queue は head を指す。
    _activeOperationId = undefined;
    // overlap の active set (§5: 内部 bookkeeping のみ・observable 公開はしない)。
    _activeOperationIds = new Set();
    // queue policy の FIFO。
    _queue = [];
    // opId → claimTerminal で確定した outcome。存在 = committing (finalize が確定させる)。
    _claimedOutcome = new Map();
    // opId → AbortController (identity は opId が保証。cross-op clobber は構造上起きない)。
    _controllers = new Map();
    // opId → attempt 数。存在 = live (begin 済みで finalize / dispose 前) で、in-flight はこの大きさ。
    // 終わった operation は何も残さない — 終端済みの記録を持つと長く開いたページで際限なく増える
    // (docs/formal-methods-study.md §4.1)。
    _attempts = new Map();
    _withSignal;
    _trace;
    constructor(laneKey, policy, options = {}) {
        this.laneKey = laneKey;
        this.policy = policy;
        this._withSignal = options.withSignal ?? false;
        this._trace = options.trace;
    }
    get ownerGeneration() {
        return this._ownerGeneration;
    }
    get inFlightCount() {
        return this._attempts.size;
    }
    get latestEpoch() {
        return this._latestEpoch;
    }
    get activeOperationId() {
        return this._activeOperationId;
    }
    /**
     * 新しい要求の到着。arrival policy を適用し ticket + 最初の attempt を発行する。
     * exhaust で実行中の場合だけ null を返す (新要求を ticket 化せず拒否 = 冪等 no-op)。
     */
    begin() {
        let supersedeEpoch;
        switch (this.policy) {
            case "latest": {
                // latestEpoch を進め、旧 active を abort (可能なら)。旧 ticket は settle 時に
                // eligibility 不一致で stale となる。
                supersedeEpoch = ++this._latestEpoch;
                if (this._activeOperationId !== undefined) {
                    this._abortController(this._activeOperationId);
                }
                break;
            }
            case "exhaust": {
                // 実行中なら新要求を拒否 (呼び出し側は既存結果へ合流)。
                if (this._activeOperationId !== undefined) {
                    return null;
                }
                break;
            }
        }
        const operationId = this._nextOperationId++;
        const ticket = {
            operationId,
            ownerGeneration: this._ownerGeneration,
            laneKey: this.laneKey,
            policy: this.policy,
            supersedeEpoch,
        };
        switch (this.policy) {
            case "latest":
            case "exhaust":
                this._activeOperationId = operationId;
                break;
            case "queue":
                this._queue.push(ticket);
                // 先頭だけを active にする (先行が完了するまで待つ)。
                if (this._activeOperationId === undefined) {
                    this._activeOperationId = operationId;
                }
                break;
            case "overlap":
                this._activeOperationIds.add(operationId);
                break;
        }
        this._attempts.set(operationId, 1);
        const attempt = this._makeAttempt(operationId, 1);
        if (this._trace !== undefined) {
            this._trace({ type: "io:operation-started", operationId, laneKey: this.laneKey, policy: this.policy });
        }
        return { ticket, attempt };
    }
    /**
     * retry: 同じ operationId に新しい attempt を作る。attempt number と resource signal
     * だけを更新する (§5)。終端した・claim 済みの operation と、もう commit できない operation
     * (supersede された latest / queue の先頭の後ろで待つもの) には作れない (null) — 結果を
     * 捨てるしかない要求に新しい signal を渡さない (docs/formal-methods-study.md §4.1)。
     */
    retry(ticket) {
        if (ticket.ownerGeneration !== this._ownerGeneration)
            return null;
        const previous = this._attempts.get(ticket.operationId);
        if (previous === undefined || this._claimedOutcome.has(ticket.operationId))
            return null;
        if (!this._isEligible(ticket))
            return null;
        const attemptNo = previous + 1;
        this._attempts.set(ticket.operationId, attemptNo);
        // 前の attempt の signal は破棄し、新しい controller を張る。
        this._releaseController(ticket.operationId);
        const attempt = this._makeAttempt(ticket.operationId, attemptNo);
        if (this._trace !== undefined) {
            this._trace({ type: "io:operation-retried", operationId: ticket.operationId, laneKey: this.laneKey, attempt: attemptNo });
        }
        return attempt;
    }
    /**
     * CommitGuard (§5.1)。外部可視の setter / event dispatch の直前に呼ぶ。
     * (1) owner lifecycle generation 一致 (2) terminal settle 前 (3) policy eligibility。
     */
    canCommit(ticket) {
        if (ticket.ownerGeneration !== this._ownerGeneration)
            return false;
        // live でなければ settle 済み。pending と committing (multi-setter commit 中) はどちらも settle 前。
        if (!this._attempts.has(ticket.operationId))
            return false;
        return this._isEligible(ticket);
    }
    /**
     * terminal CAS (§5.1): pending → committing を claim する。勝者だけが true。
     * eligibility / owner gen を満たさない場合も false。claim 後は commit 中となり、
     * canCommit は各 setter の直前で再検査する (setter が同期 supersede しても取りこぼさない)。
     */
    claimTerminal(ticket, outcome) {
        if (ticket.ownerGeneration !== this._ownerGeneration)
            return false;
        // 終端済み (live でない) / 既に committing
        if (!this._attempts.has(ticket.operationId) || this._claimedOutcome.has(ticket.operationId))
            return false;
        if (!this._isEligible(ticket))
            return false;
        this._claimedOutcome.set(ticket.operationId, outcome);
        return true;
    }
    /** claim 済み outcome (timer が claim → catch が読む等)。未 claim なら undefined。 */
    claimedOutcome(ticket) {
        return this._claimedOutcome.get(ticket.operationId);
    }
    /**
     * operation の後始末。claim 済みなら outcome を確定し、未 claim なら stale-drop。
     * controller を解放し in-flight を減らし、policy の bookkeeping を進める。冪等。
     */
    finalize(ticket) {
        const operationId = ticket.operationId;
        // live でなければ確定済み (finalize 済み、または dispose が stale として確定した)。冪等に return —
        // dispose 前の ticket が先へ進むと、新しい owner の in-flight を数え下げてしまう。
        if (!this._attempts.has(operationId))
            return;
        // 一度も claim されなかった (supersede で eligibility を失った) なら stale。
        const outcome = this._claimedOutcome.get(operationId) ?? "stale";
        this._claimedOutcome.delete(operationId);
        this._releaseController(operationId);
        this._attempts.delete(operationId);
        this._advanceBookkeeping(operationId);
        if (this._trace !== undefined) {
            if (outcome === "stale") {
                this._trace({ type: "io:stale-dropped", operationId, laneKey: this.laneKey });
            }
            else {
                this._trace({ type: "io:operation-settled", operationId, laneKey: this.laneKey, outcome });
            }
        }
    }
    /** operation の signal (resource 解放用)。withSignal でなければ undefined。 */
    signalOf(ticket) {
        return this._controllers.get(ticket.operationId)?.signal;
    }
    /** best-effort な resource 中断。正しさは owner gen / eligibility / terminal CAS が担う。 */
    abort(ticket) {
        this._abortController(ticket.operationId);
    }
    /**
     * 現在 active な operation を中断する (利用者による明示キャンセル)。epoch は進めない —
     * 中断された operation は eligibility を保ったまま 'aborted' を claim できる
     * (loading をクリアしつつ in-flight 状態を残す)。
     */
    abortActive() {
        if (this._activeOperationId !== undefined) {
            this._abortController(this._activeOperationId);
        }
        for (const operationId of this._activeOperationIds) {
            this._abortController(operationId);
        }
    }
    /**
     * dispose (§4.1 world generation)。owner generation を bump して全 ticket を無効化し、
     * 生きている controller を全て abort する。dispose 後に settle した operation は
     * owner gen 不一致で外部 commit しない。retention gate (§10.3) のため live な
     * 全 operation を即時に stale として確定し、controller / attempt を解放する。committing 中の
     * operation も同じ — 残りの setter は owner gen で弾かれ、後の finalize は何もしない (終端の
     * 報告は operation ごとに 1 回、docs/io-node-trace-conformance.md §6.3)。
     */
    disposeOwner() {
        this._ownerGeneration += 1;
        for (const operationId of Array.from(this._controllers.keys())) {
            this._abortController(operationId);
            // finalize は dispose 後に early-return するため controller を解放しない。
            // retention gate (§10.3) を満たすためここで明示的に解放する。
            this._releaseController(operationId);
        }
        if (this._trace !== undefined) {
            for (const operationId of this._attempts.keys()) {
                this._trace({ type: "io:stale-dropped", operationId, laneKey: this.laneKey });
            }
        }
        this._attempts.clear();
        this._claimedOutcome.clear();
        this._activeOperationId = undefined;
        this._activeOperationIds.clear();
        this._queue.length = 0;
    }
    // --- internal ---
    _makeAttempt(operationId, attemptNo) {
        let signal;
        // AbortController 不在環境(古い runtime / 一部 SSR)では degraded: signal なしで進む。
        // 正しさは owner generation / eligibility / terminal CAS が担うため、native 中断が
        // 無くても supersede / dispose は機能する(best-effort resource 中断が省かれるだけ)。
        if (this._withSignal && typeof AbortController === "function") {
            const controller = new AbortController();
            this._controllers.set(operationId, controller);
            signal = controller.signal;
        }
        return { operationId, attempt: attemptNo, signal };
    }
    _isEligible(ticket) {
        switch (this.policy) {
            case "latest":
                return ticket.supersedeEpoch === this._latestEpoch;
            case "queue":
            case "exhaust":
                return this._activeOperationId === ticket.operationId;
            case "overlap":
                return this._activeOperationIds.has(ticket.operationId);
        }
    }
    _advanceBookkeeping(operationId) {
        switch (this.policy) {
            case "latest":
            case "exhaust":
                if (this._activeOperationId === operationId) {
                    this._activeOperationId = undefined;
                }
                break;
            case "queue": {
                // 完了した ticket を FIFO から取り除き、次の先頭を active にする。filter で
                // 「先頭 / 非先頭 / 不在」を一様に扱う (finalize は冪等ガードを通った op のみ到達)。
                const remaining = this._queue.filter((t) => t.operationId !== operationId);
                this._queue.length = 0;
                this._queue.push(...remaining);
                this._activeOperationId = this._queue.length > 0 ? this._queue[0].operationId : undefined;
                break;
            }
            case "overlap":
                this._activeOperationIds.delete(operationId);
                break;
        }
    }
    _abortController(operationId) {
        const controller = this._controllers.get(operationId);
        if (controller !== undefined && !controller.signal.aborted) {
            controller.abort();
        }
    }
    _releaseController(operationId) {
        this._controllers.delete(operationId);
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /io-core/platform-capability.ts by scripts/sync-io-core.mjs.
// Run `node scripts/sync-io-core.mjs` after editing the source.
// ===========================================================================
function isSecureContext() {
    return globalThis.isSecureContext === true;
}
/**
 * capability を利用直前に評価して PlatformAssessment を作る。
 * required が 1 つでも欠ければ readiness は "idle"(開始不可)、
 * required 揃い + optional 欠けは "degraded"、全揃いは "ready"。
 */
function assessCapabilities(registry, options) {
    const availability = new Map();
    const evaluate = (id) => {
        const spec = registry.get(id);
        if (spec === undefined)
            return "unknown";
        return spec.probe() ? "available" : "missing";
    };
    let requiredAllAvailable = true;
    for (const id of options.required) {
        const a = evaluate(id);
        availability.set(id, a);
        if (a !== "available")
            requiredAllAvailable = false;
    }
    let optionalAllAvailable = true;
    for (const id of options.optional ?? []) {
        const a = evaluate(id);
        availability.set(id, a);
        if (a !== "available")
            optionalAllAvailable = false;
    }
    const readiness = !requiredAllAvailable ? "idle" : (optionalAllAvailable ? "ready" : "degraded");
    // preconditions: 対象 capability のいずれかが要求する場合だけ評価する。
    const allIds = [...options.required, ...(options.optional ?? [])];
    const needsSecure = allIds.some((id) => registry.get(id)?.requiresSecureContext === true);
    const needsActivation = allIds.some((id) => registry.get(id)?.requiresUserActivation === true);
    const secureContext = needsSecure ? (isSecureContext() ? "satisfied" : "required") : "not-applicable";
    const userActivation = needsActivation ? "required" : "not-applicable";
    return {
        availability,
        permission: options.permission ?? "not-applicable",
        readiness,
        activity: options.activity ?? "inactive",
        preconditions: { secureContext, userActivation },
        epoch: options.epoch ?? 0,
        lastError: options.lastError,
    };
}
/** availability から「required がすべて available か」を判定するヘルパ(supported の最低条件)。 */
function requiredCapabilitiesAvailable(assessment, required) {
    return required.every((id) => assessment.availability.get(id) === "available");
}

/**
 * credentialCapabilities.ts
 *
 * Credential Management node 固有の capability registry と error code。汎用の assess
 * 機構・型は `./platformCapability.js`(/io-core/ から copy-distribution される生成
 * ファイル)から import する。node 固有の宣言はこのハンドライトファイルに置き、生成
 * コピーとは分離する。
 */
/** 安定した credential error code(taxonomy)。値は公開キーとして固定。 */
const WCS_CREDENTIAL_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    /** WebAuthn(publicKey) は v1 スコープ外 — get()/store() 双方で拒否する。 */
    OutOfScope: "out-of-scope",
    /** get()/store() の真のプラットフォーム失敗(NotAllowedError=cancelled は除く)。 */
    CredentialFailed: "credential-failed",
};
/**
 * credential node の capability registry。`navigator.credentials`(CredentialsContainer)
 * と `PasswordCredential` クラスの presence を probe する。文字列 ID を global property
 * path として eval しない。
 *
 * `web.password-credential`: このノードの対象(password / federated の資格情報)は
 * `PasswordCredential` クラスを要る。実装しているのは Chromium だけで、Firefox と Safari は
 * WebAuthn 用の `navigator.credentials` だけを持つ — そこで `get({ password: true })` や
 * `store()` をブラウザに渡すと、非対応が「失敗」(credential-failed)に見えてしまう。
 */
const CREDENTIAL_CAPABILITIES = new Map([
    ["web.credentials", { probe: () => globalThis.navigator?.credentials != null, compatKey: "api.CredentialsContainer" }],
    ["web.password-credential", { probe: () => typeof globalThis.PasswordCredential === "function", compatKey: "api.PasswordCredential" }],
]);

/**
 * Headless Credential Management primitive. A thin, framework-agnostic wrapper
 * around `navigator.credentials.get()`/`.store()` exposed through the wc-bindable
 * protocol.
 *
 * Concurrency is owned by the shared `OperationLane` (io-core) with the `latest`
 * policy — **`get()` and `store()` share one lane**. A later call supersedes the
 * earlier one (the earlier completion fails the terminal CAS), preserving the v1
 * "single generation" behavior (docs/multi-promise-io-node-design.md): these two
 * operations are used sequentially in real auth flows (store after login, get
 * before one), not naturally concurrently on the same instance. If both ARE
 * invoked concurrently, the later call's result wins; use two separate
 * `<wcs-credential>` instances if that bites. The lane runs with
 * `withSignal: false` — the Credential Management API takes no `AbortSignal`;
 * dispose() invalidates any in-flight call via the owner generation.
 *
 * **v1 scope excludes WebAuthn (`publicKey`)** (docs/credential-tag-design.md §0):
 * `get()` validates+strips a `publicKey` option and `store()` rejects a
 * `PublicKeyCredential`, surfacing the attempt as a scope-violation `error`
 * (`errorInfo.code === "out-of-scope"`) rather than a WebAuthn backdoor.
 *
 * Note the cancellation signal is **`NotAllowedError`, NOT `AbortError`**: unlike
 * Web Share / Contact Picker, `credentials.get()/store()` reject with
 * `NotAllowedError` when the user dismisses the native chooser. That maps to
 * `cancelled`; every other name flows to `error`/`errorInfo`.
 *
 * **Password credentials are Chromium only.** Firefox and Safari have
 * `navigator.credentials` (for WebAuthn) and no `PasswordCredential`. A `get()` that
 * asks for `password` / `federated`, and every `store()`, is refused there as
 * `capability-missing` without calling the browser, and `supported` is false.
 * `preventSilentAccess()` (sign-out) is not on the lane and does nothing where the
 * method is missing.
 */
class CredentialCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "value", event: "wcs-credential:complete", semantics: "state", getter: (e) => e.detail.value },
            { name: "loading", event: "wcs-credential:loading-changed", semantics: "state" },
            { name: "error", event: "wcs-credential:error", semantics: "state" },
            { name: "cancelled", event: "wcs-credential:cancelled-changed", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output; the existing `error` property/event are unchanged.
            // Fires its own `wcs-credential:error-info-changed` event; no getter, so the
            // bound value is the event detail (mirrors `error` / `loading` / `cancelled`).
            { name: "errorInfo", event: "wcs-credential:error-info-changed", semantics: "state" },
            // Whether this page can use password credentials (`navigator.credentials` and
            // the `PasswordCredential` class). Computed at call time; the event carries the
            // boolean and fires from observe() when it differs from the last value
            // dispatched.
            { name: "supported", event: "wcs-credential:supported-changed", semantics: "state" },
        ],
        commands: [
            { name: "get", async: true },
            { name: "store", async: true },
            { name: "preventSilentAccess", async: true },
        ],
    };
    // Capabilities (probed at call time, never at module eval). Every command needs
    // the container; password / federated credentials — what this element is for —
    // need the `PasswordCredential` class as well.
    static CONTAINER_CAPABILITY = "web.credentials";
    static PASSWORD_CAPABILITY = "web.password-credential";
    static REQUIRED_CAPABILITIES = [
        CredentialCore.CONTAINER_CAPABILITY, CredentialCore.PASSWORD_CAPABILITY,
    ];
    _target;
    _value = null;
    _loading = false;
    _error = null;
    _cancelled = false;
    _errorInfo = null;
    // `supported` as last dispatched (never the value itself — the getter probes at
    // call time). Starts at false, so observe() announces a page that has them.
    _supportedPublished = false;
    // Concurrency lane (io-core), shared by get() and store(). `latest`: a later
    // call supersedes the earlier. `withSignal: false`: the API takes no AbortSignal.
    _lane = new OperationLane("credential", "latest", { withSignal: false });
    // SSR (§3.8): no asynchronous probe to await, so readiness is immediate.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    get value() {
        return this._value;
    }
    get loading() {
        return this._loading;
    }
    get error() {
        return this._error;
    }
    get cancelled() {
        return this._cancelled;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable` / `capabilityId`), or null. Exposed as an additive wc-bindable
     * property (event `wcs-credential:error-info-changed`); the existing `error`
     * property/event are unchanged. A `NotAllowedError` user cancellation is
     * `cancelled`, not `errorInfo`.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /**
     * Whether this page can use password credentials right now: `navigator.credentials`
     * is there **and** `PasswordCredential` is a class — decided by call-time feature
     * detection, not User-Agent. False in Firefox and Safari, which have the container
     * (for WebAuthn) and no `PasswordCredential`. It does not say a credential is
     * saved, or that the user will choose one. A wc-bindable output (event
     * `wcs-credential:supported-changed`).
     */
    get supported() {
        return requiredCapabilitiesAvailable(this.platformAssessment, CredentialCore.REQUIRED_CAPABILITIES);
    }
    /**
     * Full platform assessment (availability / readiness / preconditions), probed at
     * call time. Core-only opt-in dev / sidecar view. Both capabilities are required:
     * without `PasswordCredential` the readiness is "idle".
     */
    get platformAssessment() {
        return assessCapabilities(CREDENTIAL_CAPABILITIES, {
            required: CredentialCore.REQUIRED_CAPABILITIES,
            activity: this._loading ? "active" : "inactive",
            lastError: this._errorInfo ?? undefined,
        });
    }
    // Lifecycle (§3.5). Command-driven with no subscription to establish, so
    // observe() only publishes `supported` (when it differs from the last value
    // dispatched) and resolves once ready — idempotent; dispose() bumps the
    // lane's owner generation, invalidating any in-flight get()/store().
    observe() {
        this._publishSupported();
        return this._ready;
    }
    dispose() {
        this._lane.disposeOwner();
        // The operation the lane drops settles nothing any more, so its end is published
        // here (timing-and-firing-contract §22): a route the element leaves keeps its
        // nodes — bindings included — for the next entry, and state would keep `loading`.
        this._setLoading(false);
    }
    // CommitGuard (§5.1): external setters / event dispatch only run if the ticket
    // still holds owner generation, is pre-terminal, and is the lane's latest epoch
    // (a superseding get()/store() can invalidate a ticket mid-commit).
    _commitStep(ticket, step) {
        if (this._lane.canCommit(ticket)) {
            step();
        }
    }
    // `supported` is probed at call time, so there is no stored value to set: this
    // dispatches the current one when it differs from the last one dispatched
    // (same-value guard). A state binding reads the property when it attaches; the
    // event is for every other listener.
    _publishSupported() {
        const supported = this.supported;
        if (this._supportedPublished === supported)
            return;
        this._supportedPublished = supported;
        this._target.dispatchEvent(new CustomEvent("wcs-credential:supported-changed", {
            detail: supported,
            bubbles: true,
        }));
    }
    _setLoading(loading) {
        if (this._loading === loading)
            return;
        this._loading = loading;
        this._target.dispatchEvent(new CustomEvent("wcs-credential:loading-changed", {
            detail: loading,
            bubbles: true,
        }));
    }
    // Deliberately NO same-value guard (unlike error/loading/cancelled below).
    // `value` is a success-completion signal, not idempotent state: it is written
    // only on a successful get()/store(), and wcs-credential:complete is the *sole*
    // success notification (store() echoes the caller's credential, so two successful
    // store() calls with the same object reference are two distinct completions). This
    // matches ShareCore `_setValue` / clipboard `_setRead`.
    _setValue(value) {
        this._value = value;
        this._target.dispatchEvent(new CustomEvent("wcs-credential:complete", {
            detail: { value },
            bubbles: true,
        }));
    }
    // `error` and `errorInfo` are both written before either event, `errorInfo` is told
    // first, and `error` only while it is still the element's: a listener of the first
    // event may have started the next operation, which cleared both by then
    // (async-io-node-guidelines.md §3.3).
    _setError(error, info) {
        const changed = this._error !== error;
        this._error = error;
        this._commitErrorInfo(info);
        if (!changed || this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-credential:error", {
            detail: error,
            bubbles: true,
        }));
    }
    _setCancelled(cancelled) {
        if (this._cancelled === cancelled)
            return;
        this._cancelled = cancelled;
        this._target.dispatchEvent(new CustomEvent("wcs-credential:cancelled-changed", {
            detail: cancelled,
            bubbles: true,
        }));
    }
    // A failure: `error` with its taxonomy (stable `code` / `phase` / `recoverable`).
    _fail(error, code, phase, recoverable, message, capabilityId) {
        this._setError(error, { code, phase, recoverable, message, ...(capabilityId === undefined ? {} : { capabilityId }) });
    }
    // Called only from `_setError`, which writes the two together. Each failure builds a
    // fresh object (the reference guard passes); the clear path passes null (suppresses a
    // redundant null→null at every start).
    _commitErrorInfo(info) {
        if (this._errorInfo === info)
            return;
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-credential:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    // Normalizes a rejection reason to a consistent { name, message } shape,
    // mirroring WorkerCore._normalizeError (packages/worker/src/core/WorkerCore.ts).
    _normalizeError(e) {
        if (e instanceof Error) {
            return { name: e.name, message: e.message };
        }
        return { name: "Error", message: String(e) };
    }
    // Classifies a get()/store() rejection as a user cancellation vs a real failure.
    // The Credential Management API rejects with `NotAllowedError` when the user
    // dismisses/declines the native chooser — a routine "the user did not pick"
    // outcome, mapped to `cancelled` and kept out of `error`/`errorInfo`. This is
    // `NotAllowedError`, NOT `AbortError` (unlike Web Share / Contact Picker). Every
    // other name (SecurityError, NetworkError, etc.) flows to `error`.
    _isCancellation(e) {
        return e?.name === "NotAllowedError";
    }
    // Shared lane flow for get()/store() (both `latest` on the same lane). `op`
    // performs the platform call and returns the value to publish on success.
    async _run(op) {
        // `latest`: advance the epoch (supersede any in-flight get()/store()).
        const started = this._lane.begin();
        const { ticket } = started;
        this._commitStep(ticket, () => this._setLoading(true));
        // Reset the previous outcome before starting so a stale cancelled/error/
        // errorInfo does not linger into this call's result.
        this._commitStep(ticket, () => this._setError(null, null));
        this._commitStep(ticket, () => this._setCancelled(false));
        try {
            // A listener of those events started the next get()/store() or disposed of the
            // element: ask the browser nothing. It cannot be asked to forget it (no signal),
            // and its answer could be the next one's refusal.
            if (!this._lane.canCommit(ticket))
                return null;
            const value = await op();
            // Terminal CAS: a stale (superseded / dispose-invalidated) completion loses
            // the claim and is dropped without writing state.
            if (!this._lane.claimTerminal(ticket, "success")) {
                return null;
            }
            // Separate commit steps (like FetchCore): if `_setValue`'s event listener
            // synchronously supersedes this op, the following `_setLoading(false)` is
            // stopped by the commit guard rather than clobbering the newer op.
            this._commitStep(ticket, () => this._setValue(value));
            this._commitStep(ticket, () => this._setLoading(false));
            return value;
        }
        catch (e) {
            const cancelled = this._isCancellation(e);
            if (!this._lane.claimTerminal(ticket, cancelled ? "aborted" : "error")) {
                return null;
            }
            this._commitStep(ticket, () => {
                if (cancelled) {
                    this._setCancelled(true);
                }
                else {
                    const norm = this._normalizeError(e);
                    this._fail(norm, WCS_CREDENTIAL_ERROR_CODE.CredentialFailed, "execute", true, norm.message);
                }
            });
            this._commitStep(ticket, () => this._setLoading(false));
            return null;
        }
        finally {
            // Also when superseded: the lane keeps nothing of an operation that is over.
            this._lane.finalize(ticket);
        }
    }
    // never-throw + unsupported: probe at call time what this call needs, and when
    // something is absent do NOT start — publish a stable `capability-missing`
    // taxonomy and return false. The container is needed by every call; the
    // `PasswordCredential` class only where the call is about password / federated
    // credentials (Firefox and Safari have the container for WebAuthn and no such
    // class: passed on to the browser, that would come back as a failure the page
    // could retry, `credential-failed`, when it is a browser that cannot do it).
    _capabilitiesPresent(needsPasswordCredential) {
        const availability = this.platformAssessment.availability;
        if (availability.get(CredentialCore.CONTAINER_CAPABILITY) !== "available") {
            const message = "Credential Management API is not supported in this browser.";
            this._fail({ message }, WCS_CREDENTIAL_ERROR_CODE.CapabilityMissing, "start", false, message, CredentialCore.CONTAINER_CAPABILITY);
            return false;
        }
        if (needsPasswordCredential && availability.get(CredentialCore.PASSWORD_CAPABILITY) !== "available") {
            const message = "Password credentials are not supported in this browser.";
            this._fail({ name: "NotSupportedError", message }, WCS_CREDENTIAL_ERROR_CODE.CapabilityMissing, "start", false, message, CredentialCore.PASSWORD_CAPABILITY);
            return false;
        }
        return true;
    }
    /**
     * `get(options)` — v1 scope excludes `publicKey` (WebAuthn). If present, it is
     * stripped and the call surfaces a scope-violation `error` instead of forwarding
     * it to the platform API. `navigator.credentials.get()` does not require a user
     * gesture, so this can be invoked automatically on page load for silent sign-in.
     * Options that ask for `password` or `federated` need the `PasswordCredential`
     * class; without it the call ends as `capability-missing` and the browser is not
     * asked. Anything that is not an object (`null`, `undefined`) asks for nothing.
     */
    async get(options) {
        const request = options !== null && typeof options === "object" ? options : {};
        if ("publicKey" in request) {
            const message = "WebAuthn (publicKey) is out of scope for @wcstack/credential v1. Use a dedicated WebAuthn node instead.";
            this._fail({ name: "NotSupportedError", message }, WCS_CREDENTIAL_ERROR_CODE.OutOfScope, "start", false, message);
            return null;
        }
        if (!this._capabilitiesPresent(Boolean(request.password) || request.federated != null)) {
            return null;
        }
        const nav = globalThis.navigator;
        return this._run(() => nav.credentials.get(request));
    }
    /**
     * `store(credential)` — shares the same single lane as `get()`.
     * `navigator.credentials.store()` resolves `Promise<void>`, so `value` is
     * synthesized as an echo of the credential stored. A `PublicKeyCredential`
     * (`type === "public-key"`, WebAuthn) is rejected as a scope violation before
     * touching the platform API. A plain `{ id, password, name?, iconURL? }` is made
     * into a `PasswordCredential` first; a `Credential` instance is stored as it is.
     * Needs the `PasswordCredential` class (`capability-missing` without it).
     */
    async store(credential) {
        if (credential?.type === "public-key") {
            const message = "WebAuthn (publicKey) credentials are out of scope for @wcstack/credential v1. Use a dedicated WebAuthn node instead.";
            this._fail({ name: "NotSupportedError", message }, WCS_CREDENTIAL_ERROR_CODE.OutOfScope, "start", false, message);
            return null;
        }
        if (!this._capabilitiesPresent(true)) {
            return null;
        }
        const nav = globalThis.navigator;
        return this._run(async () => {
            // Built inside the operation: a constructor that throws (an empty id) lands in
            // `error` like any other failure of this store().
            const stored = this._toCredential(credential);
            await nav.credentials.store(stored);
            return stored;
        });
    }
    // A `Credential` instance passes through. Anything else with a string `id` and
    // `password` becomes a `PasswordCredential` with only the members given, so a
    // state method can store `{ id, password }` without reaching for a class that
    // only Chromium has. The rest is handed to the browser as it came (it rejects
    // what it cannot store). `Credential` is guarded: a browser may lack the class.
    _toCredential(credential) {
        const g = globalThis;
        if (typeof g.Credential === "function" && credential instanceof g.Credential) {
            return credential;
        }
        const data = credential;
        if (typeof data?.id !== "string" || typeof data.password !== "string") {
            return credential;
        }
        const init = { id: data.id, password: data.password };
        if (data.name != null)
            init.name = data.name;
        if (data.iconURL != null)
            init.iconURL = data.iconURL;
        // Probed by _capabilitiesPresent(true) just before the operation started.
        return new g.PasswordCredential(init);
    }
    /**
     * `preventSilentAccess()` — sign-out. Asks the browser not to hand this origin's
     * credential over without the user (`navigator.credentials.preventSilentAccess()`):
     * otherwise the next visit's `get({ mediation: "silent" })` signs the user straight
     * back in. Never-throw: success clears `error`, a rejection lands in `error` /
     * `errorInfo` (`credential-failed`). Where `navigator.credentials` or the method is
     * missing it resolves having done nothing — signing out must work everywhere, and
     * there is nothing to switch off. It does not touch `value` or `loading`.
     *
     * Not on the lane: it has no result to race, so a get()/store() in flight neither
     * supersedes it nor is superseded by it. Only a dispose() drops its completion.
     */
    async preventSilentAccess() {
        const credentials = globalThis.navigator?.credentials;
        if (credentials == null || typeof credentials.preventSilentAccess !== "function") {
            return;
        }
        const generation = this._lane.ownerGeneration;
        try {
            await credentials.preventSilentAccess();
            if (generation !== this._lane.ownerGeneration)
                return;
            this._setError(null, null);
        }
        catch (e) {
            if (generation !== this._lane.ownerGeneration)
                return;
            const norm = this._normalizeError(e);
            this._fail(norm, WCS_CREDENTIAL_ERROR_CODE.CredentialFailed, "execute", true, norm.message);
        }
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
 * `<wcs-credential>` — declarative Credential Management API primitive
 * (password/federated only — see docs/credential-tag-design.md §0 for the
 * WebAuthn scope exclusion).
 *
 * A thin command-only Shell (mirrors `<wcs-share>`): no attributes at all.
 * `get(options)`/`store(credential)`'s arguments are per-call;
 * `preventSilentAccess()` (sign-out) takes none.
 */
class WcsCredential extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...CredentialCore.wcBindable,
        inputs: [],
        // Inherit commands from Core (single source of truth).
        commands: CredentialCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new CredentialCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-credential:loading-changed": (d) => ({ loading: d === true }),
            "wcs-credential:cancelled-changed": (d) => ({ cancelled: d === true }),
            "wcs-credential:error": (d) => ({ error: d != null }),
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
    get value() {
        return this._core.value;
    }
    get loading() {
        return this._core.loading;
    }
    get error() {
        return this._core.error;
    }
    get cancelled() {
        return this._core.cancelled;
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
    // --- Commands ---
    get(options) {
        return this._core.get(options);
    }
    store(credential) {
        return this._core.store(credential);
    }
    preventSilentAccess() {
        return this._core.preventSilentAccess();
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        // observe() publishes `supported` (wcs-credential:supported-changed) when it
        // differs from the last value dispatched.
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
        [config.tagNames.credential, WcsCredential],
    ]);
}

function bootstrapCredential(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { CredentialCore, WCS_CREDENTIAL_ERROR_CODE, WcsCredential, bootstrapCredential, getConfig };
//# sourceMappingURL=index.esm.js.map
