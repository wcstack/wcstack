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
    triggerAttribute: "data-uploadtarget",
    tagNames: {
        upload: "wcs-upload",
        uploadHeader: "wcs-upload-header",
    },
}, "[@wcstack/upload] bootstrapUpload");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/upload","version":"5.7.0"};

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
 * uploadCapabilities.ts
 *
 * Upload node 固有の capability registry と error code。汎用の assess 機構・型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。node 固有の宣言はこのハンドライトファイルに置き、生成コピーとは分離する。
 */
/** 安定した upload error code(taxonomy)。値は公開キーとして固定。 */
const WCS_UPLOAD_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    InvalidArgument: "invalid-argument",
    Network: "network",
    HttpError: "http-error",
};
/**
 * upload node の capability registry。`XMLHttpRequest`(progress 取得のため fetch では
 * なく XHR を用いる)の presence を probe する。
 */
const UPLOAD_CAPABILITIES = new Map([
    ["web.xhr", { probe: () => typeof globalThis.XMLHttpRequest === "function", compatKey: "api.XMLHttpRequest" }],
]);

/** The refusal of `raw` with several files: one URL, one body. */
const RAW_TAKES_ONE_FILE = "A raw upload sends one file: its content is the body.";
class UploadCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "value", event: "wcs-upload:response", semantics: "state", getter: (e) => e.detail.value },
            { name: "loading", event: "wcs-upload:loading-changed", semantics: "state" },
            { name: "progress", event: "wcs-upload:progress", semantics: "state" },
            { name: "error", event: "wcs-upload:error", semantics: "state" },
            { name: "status", event: "wcs-upload:response", semantics: "state", getter: (e) => e.detail.status },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output; the existing `error` property/event are unchanged.
            // Fires its own `wcs-upload:error-info-changed` event; no getter, so the bound
            // value is the event detail (mirrors `error` / `loading`). An abort() is not a
            // failure — it clears loading without setting error/errorInfo.
            { name: "errorInfo", event: "wcs-upload:error-info-changed", semantics: "state" },
        ],
        inputs: [
            { name: "url" },
            { name: "method" },
            { name: "fieldName" },
            { name: "body" },
        ],
        commands: [
            { name: "upload", async: true },
            { name: "abort" },
        ],
    };
    // Required capability (probed at call time, never at module eval).
    static REQUIRED_CAPABILITIES = ["web.xhr"];
    _target;
    _value = null;
    _loading = false;
    _progress = 0;
    _error = null;
    _status = 0;
    _errorInfo = null;
    _xhr = null;
    // The upload being started, until its XHR exists. Its events are synchronous, and a
    // listener may start the next upload, abort or dispose: each takes this away, and the
    // start stops instead of sending files nobody waits for. `ticket` is null until the
    // lane has issued it (while the previous XHR is being aborted).
    _starting = null;
    _promise = Promise.resolve(null);
    // Concurrency lane (io-core). `latest`: a new upload supersedes the in-flight one
    // (switchMap). `withSignal: false`: upload uses XMLHttpRequest.abort() rather than
    // an AbortSignal, so the lane owns epoch / commit-guard while abort() below owns
    // the XHR cancellation. dispose() bumps the owner generation and aborts the XHR.
    _lane = new OperationLane("upload", "latest", { withSignal: false });
    // SSR: no asynchronous probe to await, so readiness is immediate.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). Upload is command-driven with no subscription to establish,
    // so observe() is an idempotent no-op that resolves once ready; dispose() bumps
    // the lane's owner generation (invalidating any in-flight upload) and aborts the
    // XHR.
    observe() {
        return this._ready;
    }
    dispose() {
        this._lane.disposeOwner();
        this.abort();
        // The aborted upload's handler can no longer claim its end (the owner generation
        // moved), so it is published here (timing-and-firing-contract §22): a route the
        // element leaves keeps its nodes — bindings included — for the next entry, and
        // state would keep `loading`. `progress` stays where the transfer stopped, as on
        // any abort. (`loading-changed` is not same-value guarded: only a change is sent.)
        if (this._loading)
            this._setLoading(false);
    }
    get value() {
        return this._value;
    }
    get loading() {
        return this._loading;
    }
    get progress() {
        return this._progress;
    }
    get error() {
        return this._error;
    }
    get status() {
        return this._status;
    }
    get promise() {
        return this._promise;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable` / `capabilityId`), or null. Exposed as an additive wc-bindable
     * property (event `wcs-upload:error-info-changed`); the existing `error`
     * property/event are unchanged. An abort() is not a failure (no errorInfo).
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /**
     * Whether the required platform capability (`web.xhr`) is available right now —
     * decided by call-time feature detection, not User-Agent. Core-only, additive.
     */
    get supported() {
        return requiredCapabilitiesAvailable(this.platformAssessment, UploadCore.REQUIRED_CAPABILITIES);
    }
    /**
     * Full platform assessment (availability / readiness / preconditions), probed at
     * call time. Core-only opt-in dev / sidecar view.
     */
    get platformAssessment() {
        return assessCapabilities(UPLOAD_CAPABILITIES, {
            required: UploadCore.REQUIRED_CAPABILITIES,
            activity: this._loading ? "active" : "inactive",
            lastError: this._errorInfo ?? undefined,
        });
    }
    // CommitGuard (§5.1): external setters / event dispatch only run if the ticket
    // still holds owner generation, is pre-terminal, and is the lane's latest epoch
    // (a superseding upload can invalidate a ticket mid-commit).
    _commitStep(ticket, step) {
        if (this._lane.canCommit(ticket)) {
            step();
        }
    }
    // --- State setters with event dispatch ---
    _setLoading(loading) {
        this._loading = loading;
        this._target.dispatchEvent(new CustomEvent("wcs-upload:loading-changed", {
            detail: loading,
            bubbles: true,
        }));
    }
    _setProgress(progress) {
        this._progress = progress;
        this._target.dispatchEvent(new CustomEvent("wcs-upload:progress", {
            detail: progress,
            bubbles: true,
        }));
    }
    // `error` and `errorInfo` are both written before either event, `errorInfo` is told
    // first, and `error` only while it is still the element's: a listener of the first
    // event may have started the next operation, which cleared both by then
    // (async-io-node-guidelines.md §3.3).
    _setError(error, info) {
        // Same-value guard (async-io-node-guidelines.md §3.3). `error` is state-ish,
        // so suppressing redundant null→null dispatches (every upload start clears a
        // usually-already-null error) avoids a spurious wcs-upload:error per
        // successful upload. Reference identity is sufficient: each failure builds a
        // fresh object, and the clear path always passes null.
        const changed = this._error !== error;
        this._error = error;
        this._commitErrorInfo(info);
        if (!changed || this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-upload:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Surface a Shell-originated error (e.g. maxSize / accept validation, which the
    // Core has no knowledge of) on the shared `error` property so `el.error` stays
    // sticky and consistent with Core-originated errors — same error contract as the
    // rest of the @wcstack IO nodes. A later successful upload() clears it via
    // _setError(null). Dispatches wcs-upload:error like any other error transition.
    setError(error) {
        this._setError(error, this._errorInfo);
    }
    _setResponse(value, status) {
        this._value = value;
        this._status = status;
        this._target.dispatchEvent(new CustomEvent("wcs-upload:response", {
            detail: { value, status },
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
        this._target.dispatchEvent(new CustomEvent("wcs-upload:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    // --- Public API ---
    abort() {
        // Abort the current XHR. Its `abort` event handler claims the `aborted` terminal
        // (while the ticket is still latest — abort() runs before a superseding upload's
        // begin()), unifying the loading-release path with success/error/network. When a
        // superseding upload or dispose() has already advanced the epoch/owner gen, the
        // handler's claim fails and it writes nothing (stale-drop).
        const starting = this._starting;
        this._starting = null;
        this._abortXhr();
        // Not sent yet: there is no XHR whose `abort` event would end it. Settled before the
        // event, so the start that is still on the stack writes nothing more.
        if (starting?.ticket && this._lane.claimTerminal(starting.ticket, "aborted")) {
            this._lane.finalize(starting.ticket);
            this._setLoading(false);
        }
    }
    // Taken off the element before it is aborted: the `abort` event fires inside the call,
    // and a listener may put the next upload's XHR in its place.
    _abortXhr() {
        const xhr = this._xhr;
        this._xhr = null;
        xhr?.abort();
    }
    async upload(url, files, options = {}) {
        // never-throw: 引数バリデーション失敗は例外ではなく error プロパティに流し、
        // サニタイズ値(null)を返す。command-token 経路からの呼び出しが unhandled
        // rejection にならず、「upload() は全終了ケースで resolve」契約とも整合する。
        if (!url) {
            this._fail({ message: "url is required." }, WCS_UPLOAD_ERROR_CODE.InvalidArgument, "start", false, "url is required.");
            return null;
        }
        if (!files || files.length === 0) {
            this._fail({ message: "files are required." }, WCS_UPLOAD_ERROR_CODE.InvalidArgument, "start", false, "files are required.");
            return null;
        }
        if (options.body === "raw" && files.length > 1) {
            this._fail({ message: RAW_TAKES_ONE_FILE }, WCS_UPLOAD_ERROR_CODE.InvalidArgument, "start", false, RAW_TAKES_ONE_FILE);
            return null;
        }
        const p = this._doUpload(url, files, options);
        this._promise = p;
        return p;
    }
    // --- Internal ---
    _doUpload(url, files, options) {
        // Probe the required capability just before starting (SSR / very old runtime).
        const assessment = this.platformAssessment;
        if (!requiredCapabilitiesAvailable(assessment, UploadCore.REQUIRED_CAPABILITIES)) {
            const missing = UploadCore.REQUIRED_CAPABILITIES.find((id) => assessment.availability.get(id) !== "available");
            const message = `Required capability "${missing}" is unavailable.`;
            this._fail({ message }, WCS_UPLOAD_ERROR_CODE.CapabilityMissing, "start", false, message, missing);
            return Promise.resolve(null);
        }
        // Abort the previous XHR BEFORE advancing the epoch, so its `abort` handler
        // claims `aborted` while still latest (preserving the loading true→false→true
        // supersede sequence). Then begin() advances the epoch for THIS upload.
        const starting = { ticket: null };
        this._starting = starting;
        this._abortXhr();
        if (this._starting !== starting)
            return Promise.resolve(null);
        const started = this._lane.begin(); // `latest` begin never returns null
        const { ticket } = started;
        starting.ticket = ticket;
        this._commitStep(ticket, () => this._setLoading(true));
        this._commitStep(ticket, () => this._setProgress(0));
        this._commitStep(ticket, () => this._setError(null, null));
        if (this._starting !== starting) {
            this._lane.finalize(ticket);
            return Promise.resolve(null);
        }
        this._starting = null;
        const { method = "POST", headers = {}, fieldName = "file", } = options;
        const raw = options.body === "raw";
        let body = files[0];
        if (!raw) {
            body = new FormData();
            for (let i = 0; i < files.length; i++) {
                body.append(fieldName, files[i]);
            }
        }
        return new Promise((resolve) => {
            const xhr = new XMLHttpRequest();
            this._xhr = xhr;
            xhr.upload.addEventListener("progress", (event) => {
                // Guarded: a superseded / disposed upload's late progress writes nothing.
                this._commitStep(ticket, () => {
                    if (event.lengthComputable) {
                        this._setProgress(Math.round((event.loaded / event.total) * 100));
                    }
                });
            });
            xhr.addEventListener("load", () => {
                this._xhr = null;
                if (xhr.status >= 200 && xhr.status < 300) {
                    if (!this._lane.claimTerminal(ticket, "success")) {
                        resolve(null);
                        this._lane.finalize(ticket);
                        return;
                    }
                    let value = xhr.responseText;
                    const contentType = xhr.getResponseHeader("Content-Type") || "";
                    if (contentType.includes("application/json")) {
                        try {
                            value = JSON.parse(xhr.responseText);
                        }
                        catch { /* テキストのまま */ }
                    }
                    this._commitStep(ticket, () => this._setProgress(100));
                    this._commitStep(ticket, () => this._setResponse(value, xhr.status));
                    this._commitStep(ticket, () => this._setLoading(false));
                    this._lane.finalize(ticket);
                    resolve(value);
                }
                else {
                    if (!this._lane.claimTerminal(ticket, "error")) {
                        resolve(null);
                        this._lane.finalize(ticket);
                        return;
                    }
                    const error = { status: xhr.status, statusText: xhr.statusText, body: xhr.responseText };
                    this._commitStep(ticket, () => {
                        this._status = xhr.status; // HTTP error keeps status (no wcs-upload:response — value not reset)
                        this._fail(error, WCS_UPLOAD_ERROR_CODE.HttpError, "execute", true, `HTTP ${xhr.status} ${xhr.statusText}`);
                    });
                    this._commitStep(ticket, () => this._setLoading(false));
                    this._lane.finalize(ticket);
                    resolve(null);
                }
            });
            xhr.addEventListener("error", () => {
                this._xhr = null;
                if (!this._lane.claimTerminal(ticket, "error")) {
                    resolve(null);
                    this._lane.finalize(ticket);
                    return;
                }
                const message = "Network error";
                this._commitStep(ticket, () => {
                    this._fail({ message }, WCS_UPLOAD_ERROR_CODE.Network, "execute", true, message);
                });
                this._commitStep(ticket, () => this._setLoading(false));
                this._lane.finalize(ticket);
                resolve(null);
            });
            xhr.addEventListener("abort", () => {
                if (this._xhr === xhr)
                    this._xhr = null;
                // abort is a routine cancellation, not a failure: claim the `aborted`
                // terminal and clear loading only (no error/errorInfo). A superseded /
                // disposed ticket fails the claim and drops.
                if (this._lane.claimTerminal(ticket, "aborted")) {
                    this._commitStep(ticket, () => this._setLoading(false));
                }
                this._lane.finalize(ticket);
                resolve(null);
            });
            // never-throw (§3.6): a method, URL or header the browser refuses is thrown by the
            // call itself, before anything is sent, and no event of the XHR follows.
            try {
                xhr.open(method, url);
                for (const [name, value] of Object.entries(headers)) {
                    xhr.setRequestHeader(name, value);
                }
                if (raw && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
                    xhr.setRequestHeader("Content-Type", files[0].type || "application/octet-stream");
                }
                xhr.send(body);
            }
            catch (e) {
                this._xhr = null;
                this._lane.claimTerminal(ticket, "error");
                const message = String(e?.message ?? e);
                this._commitStep(ticket, () => this._fail({ message }, WCS_UPLOAD_ERROR_CODE.InvalidArgument, "start", false, message));
                this._commitStep(ticket, () => this._setLoading(false));
                this._lane.finalize(ticket);
                resolve(null);
            }
        });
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
    const uploadId = triggerElement.getAttribute(config.triggerAttribute);
    if (!uploadId)
        return;
    // Resolve the registered constructor at call time instead of importing WcsUpload
    // as a value. The value import created a components/Upload.ts ⇄ autoTrigger.ts
    // cycle (WcsUpload.connectedCallback() calls registerAutoTrigger()). instanceof
    // against the customElements registry keeps the exact same identity guarantee
    // — only the registered <wcs-upload> class matches — without the import cycle.
    const UploadCtor = customElements.get(config.tagNames.upload);
    const el = document.getElementById(uploadId);
    if (!UploadCtor || !(el instanceof UploadCtor))
        return;
    const uploadElement = el;
    // ファイルと URL が揃っている場合のみ既定動作を抑止
    if (uploadElement.files && uploadElement.files.length > 0 && uploadElement.url) {
        event.preventDefault();
    }
    uploadElement.upload();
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

class WcsUpload extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...UploadCore.wcBindable,
        properties: [
            ...UploadCore.wcBindable.properties,
            { name: "trigger", event: "wcs-upload:trigger-changed", semantics: "state" },
            { name: "files", event: "wcs-upload:files-changed", semantics: "state" },
        ],
        // Shell-level input surface. The Core declares only the portable `url` / `method` /
        // `fieldName` / `body`; the Shell adds the DOM-driven settable surface. No `attribute` hints
        // are given: the `url` / `method` / `fieldName` / `body` / `multiple` / `maxSize` / `accept` /
        // `manual` setters reflect to their attributes themselves, and a binding system that
        // mirrored inputs[].attribute (@wcstack/state 3.x) would set the attribute twice
        // (`files` / `trigger` are not attribute-backed). `commands` are the Core's upload / abort (below).
        inputs: [
            { name: "url" },
            { name: "method" },
            { name: "fieldName" },
            { name: "body" },
            { name: "multiple" },
            { name: "maxSize" },
            { name: "accept" },
            { name: "manual" },
            { name: "files" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
        ],
        // The element's `upload()` takes no argument: it sends `files` to `url`, and is refused without either
        // (`[wcs/command-not-ready]`) — `requires` (wc-bindable 0.11, a declaration — stable in 1.0) names them. An empty
        // selection is refused too, which a hint about truthy values cannot say. The Core's `upload(url, files)` takes them
        // as arguments and requires nothing. A binder makes the call whatever the hint names.
        commands: [
            { name: "upload", async: true, requires: ["url", "files"] },
            { name: "abort" },
        ],
    };
    // `url` を観測するのは、url の無いうちに自動送信の files を受けたとき、url が来たらその
    // files を送るため（4.5 までは url を待たずに黙って何もしなかった。JSX の props や data-wcs の
    // 束縛は書いた順に当たるので、files を url より前に書くと送られなかった — docs/seam-apps.md、
    // state-field-report と fw-inventory）。それ以外の url の変更では送らない。
    static get observedAttributes() { return ["url"]; }
    _core;
    _files = null;
    _trigger = false;
    // The reasons `[wcs/command-not-ready]` was said for in this outage, once each
    // (docs/v4-direction-2026-10.md §5.1, the I/O command policy); an upload starting clears them.
    _told = null;
    // `[wcs/upload-helper-undefined]` was said for this element (once per element, as fetch's)
    _toldUndefinedHelper = false;
    // automatic-mode files assigned while there was no url: sent when the url arrives
    _waitingForUrl = false;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new UploadCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-upload:loading-changed": (d) => ({ loading: d === true }),
            "wcs-upload:error": (d) => ({ error: d != null }),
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
    //
    // setter は null / undefined を setAttribute に文字列化させない（"undefined" の url へ
    // 送信したり、"null" の method を使ったりしないため）。`null` は属性を外して既定値に戻し、
    // `undefined` は要素が最初に持っていた属性へ戻す（wc-bindable producer guidance P1。
    // @wcstack/state、React 19、直接の代入は undefined を書く）。
    get url() {
        return this.getAttribute("url") || "";
    }
    set url(value) {
        reflectAttribute(this, "url", value);
    }
    get method() {
        return (this.getAttribute("method") || "POST").toUpperCase();
    }
    set method(value) {
        reflectAttribute(this, "method", value);
    }
    get fieldName() {
        return this.getAttribute("field-name") || "file";
    }
    set fieldName(value) {
        reflectAttribute(this, "field-name", value);
    }
    // "raw" は 1 つのファイルの中身をそのまま本文にする（署名付き URL への PUT）。ほかの値は既定の "multipart"
    get body() {
        return this.getAttribute("body")?.trim().toLowerCase() === "raw" ? "raw" : "multipart";
    }
    set body(value) {
        reflectAttribute(this, "body", value);
    }
    get multiple() {
        return this.hasAttribute("multiple");
    }
    set multiple(value) {
        reflectBooleanAttribute(this, "multiple", value);
    }
    get maxSize() {
        const attr = this.getAttribute("max-size");
        if (attr === null) {
            return Infinity;
        }
        // 不正値（NaN になる "abc" など）や負数は「制限なし」(Infinity) として扱う。
        // NaN を返すと `size > NaN` が常に false になりサイズ検証が無言で無効化され、
        // 負数を返すと全ファイルが拒否されるため、いずれも安全側の Infinity に丸める。
        const n = parseInt(attr, 10);
        return Number.isFinite(n) && n >= 0 ? n : Infinity;
    }
    set maxSize(value) {
        reflectAttribute(this, "max-size", value);
    }
    get accept() {
        return this.getAttribute("accept") || "";
    }
    set accept(value) {
        reflectAttribute(this, "accept", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    // --- Core delegated getters ---
    get value() {
        return this._core.value;
    }
    get loading() {
        return this._core.loading;
    }
    get progress() {
        return this._core.progress;
    }
    get error() {
        return this._core.error;
    }
    get status() {
        return this._core.status;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    get promise() {
        return this._core.promise;
    }
    // --- Command properties ---
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        // 進行中に再度 trigger=true が来ても再入ガードはしない（FetchCore シェルと同一）。
        // upload() → _core.upload() が先頭で既存リクエストを abort し新規開始するため、
        // 連続トリガは「前回を中止して新しいアップロードを開始する」挙動になる。
        // 各 upload() の settle ごとに trigger-changed(false) が 1 回発火する。
        const v = !!value;
        if (v) {
            this._trigger = true;
            this.upload().finally(() => {
                this._trigger = false;
                this.dispatchEvent(new CustomEvent("wcs-upload:trigger-changed", {
                    detail: false,
                    bubbles: true,
                }));
            });
        }
    }
    get files() {
        return this._files;
    }
    set files(value) {
        // undefined は「値が無い」= 初期状態（null）。null と同じく files をクリアし、
        // files-changed にも undefined ではなく null を載せる。
        const files = value ?? null;
        this._files = files;
        this.dispatchEvent(new CustomEvent("wcs-upload:files-changed", {
            detail: files,
            bubbles: true,
        }));
        // files that arrive before the url wait for it (automatic mode only)
        this._waitingForUrl = !this.manual && !!files && files.length > 0 && !this.url;
        if (!this.manual && files && files.length > 0 && this.url)
            this.upload();
    }
    // --- Validation ---
    _validate(files) {
        if (this.body === "raw" && files.length > 1)
            return { message: RAW_TAKES_ONE_FILE };
        const maxSize = this.maxSize;
        if (maxSize !== Infinity) {
            for (let i = 0; i < files.length; i++) {
                if (files[i].size > maxSize) {
                    return { message: `File "${files[i].name}" exceeds maximum size of ${maxSize} bytes.` };
                }
            }
        }
        const accept = this.accept;
        if (accept) {
            const acceptList = accept.split(",").map(s => s.trim().toLowerCase());
            for (let i = 0; i < files.length; i++) {
                const file = files[i];
                const fileType = file.type.toLowerCase();
                const fileName = file.name.toLowerCase();
                // file.type が空文字（OS が MIME を判定できないファイル）の場合、MIME 系
                // パターン（`image/*` / 厳密 MIME）は一致しない。その場合でも accept に
                // 拡張子パターン（`.pdf` 等）が含まれ拡張子が一致すれば受理される。
                // accept が MIME 系のみのときは型を確認できないため拒否する（安全側）。
                const matched = acceptList.some(pattern => {
                    if (pattern.startsWith(".")) {
                        return fileName.endsWith(pattern);
                    }
                    if (pattern.endsWith("/*")) {
                        return fileType !== "" && fileType.startsWith(pattern.slice(0, -1));
                    }
                    return fileType !== "" && fileType === pattern;
                });
                if (!matched) {
                    return { message: `File "${file.name}" does not match accepted types: ${accept}` };
                }
            }
        }
        return null;
    }
    // --- Public methods ---
    abort() {
        this._core.abort();
    }
    async upload() {
        const files = this._files;
        // url 未設定は no-op(null)。Core は never-throw（url 空なら error プロパティに
        // 載せて null を返す）だが、Shell は url/files のライフサイクルを所有しており
        // 「送信先が無い」を「ファイル無し」と同じ無操作として扱い、Core を呼ぶ前に return する。
        // これにより set trigger / set files の fire-and-forget 経路で unhandled rejection が
        // 発生せず、README の「upload() は全終了ケースで resolve し never reject」契約とも整合する。
        if (!files || files.length === 0 || !this.url) {
            this._warnNotReady(!this.url ? "there is no url" : "there are no files");
            return null;
        }
        const validationError = this._validate(files);
        if (validationError) {
            // Route through the Core so `el.error` (which reads _core.error) reflects
            // the validation failure and stays sticky until the next successful upload,
            // matching the family-wide error contract. The Core dispatches
            // wcs-upload:error on this element (its _target), so the observable event is
            // unchanged.
            this._core.setError(validationError);
            return null;
        }
        // ready again (an upload starts): a refusal in the next outage is said again
        this._told = null;
        // the <wcs-upload-header> elements inside, read now: a header bound from state goes out with
        // the value it has when the upload starts, not the one it had when the element connected
        const headers = this._collectHeaders();
        // A manual Content-Type on multipart/form-data drops the boundary the browser adds, and the server
        // cannot read the parts. Sent as written (as fetch does), but said. A raw body's Content-Type is the page's to
        // choose: a presigned URL may have it signed.
        const body = this.body;
        if (body !== "raw" && Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
            console.warn("[@wcstack/upload] A Content-Type header was set on an upload. An upload is sent as " +
                "multipart/form-data, and a manual Content-Type drops the boundary the browser adds; " +
                `remove the Content-Type <${config.tagNames.uploadHeader}>.`, this);
        }
        const result = await this._core.upload(this.url, files, {
            method: this.method,
            fieldName: this.fieldName,
            body,
            headers,
        });
        // 自分が開始したアップロードのファイルだけをリセット
        // （途中で新しい files がセットされていたら触らない）
        if (this._files === files) {
            this._files = null;
            this.dispatchEvent(new CustomEvent("wcs-upload:files-changed", {
                detail: null,
                bubbles: true,
            }));
        }
        return result;
    }
    _collectHeaders() {
        const headers = {};
        const headerElements = this.querySelectorAll(config.tagNames.uploadHeader);
        for (const el of headerElements) {
            if (typeof el.hasHeader !== "boolean") {
                this._warnUndefinedHelper(config.tagNames.uploadHeader);
                continue;
            }
            // a header without a value attribute is not sent (WcsUploadHeader)
            if (el.hasHeader) {
                headers[el.name] = el.value;
            }
        }
        return headers;
    }
    /**
     * A `<wcs-upload-header>` whose definition never loaded is a plain element, and its header would
     * be left out of the upload without a word: a page that defines the tags itself (an autoloader's
     * wrapper module, a scoped registry) defined `<wcs-upload>` only — fetch's
     * `[wcs/fetch-helper-undefined]` (docs/seam-apps.md, fw-inventory). Said once per element.
     */
    _warnUndefinedHelper(tag) {
        if (this._toldUndefinedHelper)
            return;
        this._toldUndefinedHelper = true;
        console.warn(`[@wcstack/upload] [wcs/upload-helper-undefined] <${tag}> inside this <${config.tagNames.upload}> is not ` +
            "defined, so its header is not sent. Load @wcstack/upload/auto, or define WcsUploadHeader with WcsUpload " +
            "when the page defines the tags itself. (Said once per element.)", this);
    }
    // A refused upload sent nothing and said nothing (no `error`, by design): a `trigger`
    // written before `url` / `files` (`data-wcs` bindings and a framework's props are applied in
    // the order written), a retry after the files were used up. Said once per reason and outage:
    // once per element was once per page life — a route puts the same element back on every
    // entry, so the next outage went unsaid (docs/seam-apps.md, shift-desk).
    _warnNotReady(reason) {
        if (this._told?.has(reason))
            return;
        (this._told ??= new Set()).add(reason);
        console.warn(`[@wcstack/upload] [wcs/command-not-ready] The upload was refused: ${reason}, so nothing is sent. ` +
            "Write url and files before trigger (data-wcs bindings and a framework's props are applied in the order " +
            "written), and assign files again for each retry: an upload uses them up. " +
            "(Said once per reason until an upload is sent again.)", this);
    }
    // --- Lifecycle ---
    attributeChangedCallback(_name, _oldValue, newValue) {
        // url だけの変更では送らない。url の無いうちに受けた自動送信の files は、url が来たら送る。
        // 接続は問わない: React 19 は要素を文書に入れる前に props を当てる（files の setter も、url が
        // あれば接続の前に送る）。
        if (!this._waitingForUrl || !newValue || this.manual)
            return;
        // (waiting means files were assigned and not replaced since: the setter resets it)
        this._waitingForUrl = false;
        this.upload();
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        this._connectedCallbackPromise = this._core.observe();
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._core.dispose();
    }
}

/**
 * `<wcs-upload-header name value>`: one request header of the `<wcs-upload>` it sits in, read when
 * an upload starts — the same shape as `@wcstack/fetch`'s `<wcs-fetch-header>`. `name` / `value`
 * are properties too, reflected to the attributes (`null` removes one, `undefined` restores the
 * markup's), so a binding — `data-wcs="value: authHeader"` — sets the header. Without a `value`
 * attribute the header is not sent: a token that is not there yet sends no `Authorization` instead
 * of an empty one. Before this, `<wcs-upload>` sent no header at all, and an API that wants
 * `Authorization` on every request could only be reached through `UploadCore` (docs/seam-apps.md,
 * family-ledger).
 *
 * It declares no `wcBindable`: it is part of `<wcs-upload>`'s markup, not an I/O node of its own.
 */
class WcsUploadHeader extends HTMLElement {
    connectedCallback() {
        // A value assigned before the element was upgraded sits on the instance and hides the
        // accessor: pass it through the setter (the upgrade-properties pattern, for two members).
        for (const key of ["name", "value"]) {
            if (Object.prototype.hasOwnProperty.call(this, key)) {
                const value = this[key];
                delete this[key];
                this[key] = value;
            }
        }
        this.style.display = "none";
    }
    get name() {
        return this.getAttribute("name") ?? "";
    }
    set name(value) {
        reflectAttribute(this, "name", value);
    }
    get value() {
        return this.getAttribute("value") ?? "";
    }
    set value(value) {
        reflectAttribute(this, "value", value);
    }
    /** Whether the header is sent: it has a name and a `value` attribute (an empty one included). */
    get hasHeader() {
        return this.name !== "" && this.hasAttribute("value");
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
        [config.tagNames.upload, WcsUpload],
        [config.tagNames.uploadHeader, WcsUploadHeader],
    ]);
}

function bootstrapUpload(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { UploadCore, WCS_UPLOAD_ERROR_CODE, WcsUpload, WcsUploadHeader, bootstrapUpload, getConfig };
//# sourceMappingURL=index.esm.js.map
