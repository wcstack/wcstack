// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/string-elements.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * HTMLElement for an element that shows nothing itself (`<wcs-fetch>`): attributes, events, and the elements it holds. A
 * selector is one tag name. What is not here throws, and so is seen.
 *
 * It is no EventTarget: Node's takes only its own events, and while @wcstack/server renders in the same process the
 * global `CustomEvent` is its window's.
 */
class StringElement {
    localName = "";
    isConnected = false;
    parentNode = null;
    childNodes = [];
    ownerDocument = null;
    customElementRegistry = {
        get: () => this.constructor,
        upgrade: () => { },
        whenDefined: () => Promise.resolve(this.constructor),
    };
    #attributes = new Map();
    #listeners = new Map();
    addEventListener(type, call, options = false) {
        const { capture = false, once = false } = typeof options === "boolean" ? { capture: options } : options;
        const list = this.#listeners.get(type) ?? [];
        if (call === null || list.some((l) => l.call === call && l.capture === capture))
            return;
        this.#listeners.set(type, [...list, { call, capture, once }]);
    }
    removeEventListener(type, call, options = false) {
        const capture = typeof options === "boolean" ? options : options.capture ?? false;
        this.#listeners.set(type, (this.#listeners.get(type) ?? []).filter((l) => l.call !== call || l.capture !== capture));
    }
    /** At the element itself: no event of these elements is listened to further up. A listener that throws stops no other. */
    dispatchEvent(event) {
        for (const key of ["target", "currentTarget"])
            Object.defineProperty(event, key, { value: this, configurable: true });
        const list = this.#listeners.get(event.type) ?? [];
        for (const { call, capture, once } of [...list.filter((l) => l.capture), ...list.filter((l) => !l.capture)]) {
            if (once)
                this.removeEventListener(event.type, call, capture);
            try {
                if (typeof call === "function")
                    call.call(this, event);
                else
                    call.handleEvent(event);
            }
            catch (error) {
                console.error(error);
            }
        }
        return !event.defaultPrevented;
    }
    /** Puts the element in its page, not connected yet. */
    $place(localName, attributes, parent, document) {
        this.localName = localName;
        for (const [name, value] of attributes)
            this.#attributes.set(name, value);
        this.parentNode = parent;
        this.ownerDocument = document;
    }
    /** As the upgrade of an element of the page does. */
    $connect() {
        this.isConnected = true;
        for (const [name, value] of [...this.#attributes])
            this.#changed(name, null, value);
        this.connectedCallback?.();
    }
    $disconnect() {
        this.isConnected = false;
        this.disconnectedCallback?.();
    }
    #changed(name, before, value) {
        if (!this.constructor.observedAttributes?.includes(name))
            return;
        this.attributeChangedCallback?.(name, before, value);
    }
    get attributes() {
        return Array.from(this.#attributes, ([name, value]) => ({ name, value }));
    }
    getAttribute(name) {
        return this.#attributes.get(name.toLowerCase()) ?? null;
    }
    hasAttribute(name) {
        return this.#attributes.has(name.toLowerCase());
    }
    setAttribute(name, value) {
        const key = name.toLowerCase();
        const before = this.getAttribute(key);
        this.#attributes.set(key, String(value));
        this.#changed(key, before, String(value));
    }
    removeAttribute(name) {
        const key = name.toLowerCase();
        const before = this.getAttribute(key);
        if (this.#attributes.delete(key))
            this.#changed(key, before, null);
    }
    /** `style.display`, which is all these elements write. */
    get style() {
        const el = this;
        return {
            get display() {
                return /(?:^|;)\s*display\s*:\s*([^;]*)/.exec(el.getAttribute("style") ?? "")?.[1].trim() ?? "";
            },
            set display(value) {
                const rest = (el.getAttribute("style") ?? "").split(";").map((d) => d.trim()).filter((d) => d !== "" && !/^display\s*:/.test(d));
                el.setAttribute("style", [...rest, `display: ${value}`].map((d) => `${d};`).join(" "));
            },
        };
    }
    get classList() {
        return {
            toggle: (name, on) => {
                const names = new Set((this.getAttribute("class") ?? "").split(/\s+/).filter(Boolean));
                if (names.has(name) === on)
                    return;
                if (on)
                    names.add(name);
                else
                    names.delete(name);
                this.setAttribute("class", [...names].join(" "));
            },
        };
    }
    get children() {
        return this.childNodes.filter((n) => typeof n !== "string");
    }
    get textContent() {
        return this.childNodes.map((n) => (typeof n === "string" ? n : n.textContent)).join("");
    }
    querySelectorAll(tag) {
        return this.children.flatMap((el) => [...(el.localName === tag ? [el] : []), ...el.querySelectorAll(tag)]);
    }
    querySelector(tag) {
        return this.querySelectorAll(tag)[0] ?? null;
    }
    contains(node) {
        return node === this || this.children.some((el) => el.contains(node));
    }
    attachShadow() { }
    /** What a console shows of it. */
    [Symbol.for("nodejs.util.inspect.custom")]() {
        return `<${this.localName}${this.attributes.map((a) => ` ${a.name}="${a.value}"`).join("")}>`;
    }
}

/**
 * The elements' classes extend HTMLElement where they are evaluated: for them, here, that is StringElement. `restore()`
 * puts back what was there (nothing, in Node), and server-lite.ts calls it through `restored.ts` in the same evaluation of
 * modules, so no other code ever sees it.
 */
const before = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
Object.defineProperty(globalThis, "HTMLElement", { value: StringElement, configurable: true, writable: true });
function restore() {
    if (before)
        Object.defineProperty(globalThis, "HTMLElement", before);
    else
        delete globalThis.HTMLElement;
}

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
    triggerAttribute: "data-fetchtarget",
    tagNames: {
        fetch: "wcs-fetch",
        fetchHeader: "wcs-fetch-header",
        fetchBody: "wcs-fetch-body",
        fetchDefaults: "wcs-fetch-defaults",
        infiniteScroll: "wcs-infinite-scroll",
    },
}, "[@wcstack/fetch] bootstrapFetch");
const config = store.config;
const setConfig = store.setConfig;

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
 * fetchCapabilities.ts
 *
 * fetch node 固有の capability registry と error code。汎用の assess 機構・型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。node 固有の宣言はこのハンドライトファイルに置き、生成コピーとは分離する。
 */
/** 安定した fetch error code(taxonomy)。値は公開キーとして固定。 */
const WCS_FETCH_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    InvalidArgument: "invalid-argument",
    Network: "network",
    HttpError: "http-error",
    Timeout: "timeout",
    Aborted: "aborted",
};
/** fetch node の capability registry。文字列 ID を eval せず明示 probe を持つ。 */
const FETCH_CAPABILITIES = new Map([
    ["web.fetch", { probe: () => typeof globalThis.fetch === "function", compatKey: "api.fetch" }],
    ["web.abort-controller", { probe: () => typeof globalThis.AbortController === "function", compatKey: "api.AbortController" }],
]);

/** Methods that read only: superseding one loses nothing (RFC 9110 §9.2.1). */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
class FetchCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "value", event: "wcs-fetch:response", semantics: "state", getter: (e) => e.detail.value },
            { name: "loading", event: "wcs-fetch:loading-changed", semantics: "state" },
            { name: "error", event: "wcs-fetch:error", semantics: "state" },
            { name: "status", event: "wcs-fetch:response", semantics: "state", getter: (e) => e.detail.status },
            // Managed object URL for a `responseType: "blob"` response (null otherwise).
            // The Core revokes the previous URL on each new response and on dispose, so
            // a consumer can bind it straight into <img src> without lifecycle glue.
            { name: "objectURL", event: "wcs-fetch:response", semantics: "state", getter: (e) => e.detail.objectURL },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output — the existing `error` property/event are unchanged.
            // Fires on its own `wcs-fetch:error-info-changed` event; no getter, so the
            // bound value is the event detail (mirrors `error` / `loading`).
            { name: "errorInfo", event: "wcs-fetch:error-info-changed", semantics: "state" },
        ],
        inputs: [
            { name: "url" },
            { name: "method" },
        ],
        commands: [
            { name: "fetch", async: true },
            { name: "abort" },
        ],
    };
    _target;
    _value = null;
    _loading = false;
    _error = null;
    _status = 0;
    _objectURL = null;
    _promise = Promise.resolve(null);
    // Phase 4 (09-remediation-design.md §5): the request lane. `latest` policy —
    // a new fetch supersedes the in-flight one (switchMap). The lane owns the
    // per-operation AbortController, the owner generation (dispose lifecycle) and
    // the terminal CAS / CommitGuard that decide which completion may write state.
    // This replaces the ad-hoc `_gen` counter + single `_abortController`: a
    // superseded operation now fails the CommitGuard's epoch check instead of
    // relying on a coarse generation recheck, closing the "completion racing an
    // abort commits stale state" gap during body reads.
    _lane = new OperationLane("fetch", "latest", { withSignal: true });
    // The request in flight (method and url), to name a change a new request supersedes.
    _inFlight = null;
    // SSR (§3.8): no asynchronous probe to await, so readiness is immediate.
    _ready = Promise.resolve();
    // Phase 6 (§7.2): error taxonomy. The existing `error` property/event shape is
    // unchanged; `errorInfo` projects the serializable WcsIoErrorInfo as an additive
    // wc-bindable output (event `wcs-fetch:error-info-changed`) so DevTools / adopters
    // can classify failures without a breaking change.
    _errorInfo = null;
    // Capability IDs (probed at call time, never at module eval / never eval'd as a
    // global path). `web.fetch` required; `web.abort-controller` optional (its
    // absence degrades to a fetch without an abort signal).
    static REQUIRED_CAPABILITIES = ["web.fetch"];
    static OPTIONAL_CAPABILITIES = ["web.abort-controller"];
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). Fetch is command-driven with no subscription to
    // establish, so observe() is an idempotent no-op that resolves once ready;
    // dispose() invalidates any in-flight request and aborts it.
    observe() {
        return this._ready;
    }
    dispose() {
        // world generation bump (§4.1): invalidates + aborts every in-flight request.
        this._lane.disposeOwner();
        // Release any outstanding blob object URL on teardown (the other revoke point
        // is _setResponse, which drops the previous URL when a new response arrives).
        if (this._objectURL !== null) {
            this._revokeObjectURL(this._objectURL);
            this._objectURL = null;
        }
        // The aborted request can no longer claim its end (the owner generation moved), so it
        // is published here (timing-and-firing-contract §22.2): state would keep `loading`.
        if (this._loading)
            this._setLoading(false);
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
    get status() {
        return this._status;
    }
    get objectURL() {
        return this._objectURL;
    }
    get promise() {
        return this._promise;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable` / `capabilityId`), or null. Exposed as an additive wc-bindable
     * property (event `wcs-fetch:error-info-changed`); the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /**
     * Whether the required platform capabilities (`web.fetch`) are available right
     * now — the minimal "supported" signal, decided by call-time feature detection,
     * not User-Agent. Additive.
     */
    get supported() {
        return requiredCapabilitiesAvailable(this.platformAssessment, FetchCore.REQUIRED_CAPABILITIES);
    }
    /**
     * Full platform assessment (availability / readiness / preconditions), probed
     * at call time. `readiness` is `degraded` when only the optional
     * `web.abort-controller` is missing. Dev / sidecar view.
     */
    get platformAssessment() {
        return assessCapabilities(FETCH_CAPABILITIES, {
            required: FetchCore.REQUIRED_CAPABILITIES,
            optional: FetchCore.OPTIONAL_CAPABILITIES,
            activity: this._loading ? "active" : "inactive",
            lastError: this._errorInfo ?? undefined,
        });
    }
    // A failure: `error` with its classification.
    _fail(error, code, phase, recoverable, message, capabilityId) {
        this._setError(error, { code, phase, recoverable, message, ...(capabilityId === undefined ? {} : { capabilityId }) });
    }
    // Called only from `_setError`, which writes the two together. Each failure builds a
    // fresh object (the reference guard passes); the clear path passes null (suppresses a
    // redundant null→null per successful fetch).
    _commitErrorInfo(info) {
        if (this._errorInfo === info)
            return;
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-fetch:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    _setLoading(loading) {
        this._loading = loading;
        this._target.dispatchEvent(new CustomEvent("wcs-fetch:loading-changed", {
            detail: loading,
            bubbles: true,
        }));
    }
    _setError(error, info) {
        // Same-value guard (async-io-node-guidelines.md §3.3). `error` is state-ish,
        // so suppressing redundant null→null dispatches (every fetch start clears a
        // usually-already-null error) avoids a spurious wcs-fetch:error per successful
        // request. Reference identity is sufficient: each failure builds a fresh
        // object, and the clear path always passes null.
        const changed = this._error !== error;
        // Both values are written before either event, `errorInfo` is told first, and
        // `error` only while it is still the element's: a listener of the first event may
        // have started the next request (a retry on `errorInfo.recoverable`), which has
        // cleared both by then. Telling this failure after that left it on the page beside
        // the retry's success (#952, async-io-node-guidelines.md §3.3).
        this._error = error;
        this._commitErrorInfo(info);
        if (!changed || this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-fetch:error", {
            detail: error,
            bubbles: true,
        }));
    }
    _setResponse(value, status, objectURL = null) {
        // Revoke the previous blob object URL before replacing it. Any new response
        // (success, HTTP error, or network error all funnel through here) supersedes
        // the prior one, so the old URL is no longer needed; this plus dispose()
        // revocation keeps blob downloads leak-free.
        if (this._objectURL !== null) {
            this._revokeObjectURL(this._objectURL);
        }
        this._objectURL = objectURL;
        this._value = value;
        this._status = status;
        this._target.dispatchEvent(new CustomEvent("wcs-fetch:response", {
            detail: { value, status, objectURL },
            bubbles: true,
        }));
    }
    // Object URL lifecycle for responseType: "blob". The Core owns the blob's
    // object URL (mirrors RecorderCore) so a consumer can bind `objectURL` straight
    // into <img src>/<a href> without managing createObjectURL/revokeObjectURL. Both
    // helpers tolerate environments without URL.createObjectURL (SSR / headless).
    _createObjectURL(blob) {
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
            return URL.createObjectURL(blob);
        }
        return null;
    }
    _revokeObjectURL(url) {
        if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(url);
        }
    }
    abort() {
        // Explicit user cancel: abort the active operation WITHOUT advancing the lane
        // epoch, so the aborted operation stays eligible and its AbortError branch may
        // commit loading=false (leaving the in-flight value/status). A superseding
        // fetch() instead advances the epoch (via the lane's begin()), which makes the
        // predecessor ineligible so its abort commits nothing (loading does not flicker).
        this._lane.abortActive();
    }
    // Run one guarded commit step (§5.1). The CommitGuard is re-checked before every
    // setter because a setter that synchronously dispatches an event can supersede
    // the same lane; an invalidation between setters stops the remaining commits
    // without rolling back what already fired.
    _commitStep(ticket, step) {
        if (this._lane.canCommit(ticket)) {
            step();
        }
    }
    async fetch(url, options = {}) {
        // never-throw (§3.6): 引数バリデーション失敗は例外ではなく error プロパティに
        // 流し、サニタイズ値(null)を返す。command-token 経路からの呼び出しが unhandled
        // rejection にならず、「fetch() は全終了ケースで resolve」契約とも整合する。
        if (!url) {
            // Existing `error` shape is unchanged (§7.2 / 07 §互換性); the taxonomy is
            // projected only through the additive `errorInfo`.
            const message = "url attribute is required.";
            this._fail({ message }, WCS_FETCH_ERROR_CODE.InvalidArgument, "start", false, message);
            return null;
        }
        // Phase 6 (§7.2): probe required capabilities just before starting. If the
        // `web.fetch` API is absent (SSR / headless / very old runtime), do NOT start
        // the operation — surface a stable `capability-missing` taxonomy without
        // attempting the call (and without the generic network-error path).
        const assessment = this.platformAssessment;
        if (!requiredCapabilitiesAvailable(assessment, FetchCore.REQUIRED_CAPABILITIES)) {
            const missing = FetchCore.REQUIRED_CAPABILITIES.find((id) => assessment.availability.get(id) !== "available");
            const message = `Required capability "${missing}" is unavailable.`;
            this._fail({ message }, WCS_FETCH_ERROR_CODE.CapabilityMissing, "start", false, message, missing);
            return null;
        }
        const p = this._doFetch(url, options);
        this._promise = p;
        return p;
    }
    async _doFetch(url, options) {
        // Issue a lane ticket. For the `latest` policy this advances the epoch and
        // aborts the previous in-flight request (supersede), returning a ticket +
        // attempt whose `signal` is the lane-owned AbortController for this operation.
        // `attempt.signal` is undefined when `web.abort-controller` is missing
        // (degraded): the request runs without a native abort signal.
        //
        // Superseding is by design, and a superseded read loses nothing. A superseded
        // change does: it is aborted on the client (the server may or may not have
        // applied it) and its response is dropped, without a word. Say so, naming it
        // (docs/mistake-catalogue.md, "fetch-superseded-mutation").
        const previous = this._inFlight;
        if (previous !== null && !SAFE_METHODS.has(previous.method)) {
            console.warn(`[@wcstack/fetch] [wcs/fetch-request-superseded] A ${previous.method} request to "${previous.url}" ` +
                `was still in flight when another request started on the same element: it was aborted and its ` +
                `response dropped (the server may have applied it). Give each change its own <wcs-fetch>, or wait ` +
                `for loading to end before starting the next request.`);
        }
        const started = this._lane.begin();
        // `latest` begin never returns null (exhaust is the only rejecting policy).
        const { ticket, attempt } = started;
        const signal = attempt.signal;
        const current = { method: String(options.method ?? "GET").toUpperCase(), url };
        this._inFlight = current;
        this._commitStep(ticket, () => this._setLoading(true));
        this._commitStep(ticket, () => this._setError(null, null));
        const { method = "GET", body = null, contentType = null, forceText = false, responseType = "auto", timeout = 0, } = options;
        // Timeout terminal (§5.1 / §7): a timer claims the `timeout` outcome via the
        // same terminal CAS as success/error, commits a guarded TimeoutError, THEN
        // aborts the native request and releases the lane — never "invalidate first".
        // A completion that arrives after the timer loses the CAS and writes nothing.
        let timeoutTimer = null;
        if (timeout > 0) {
            timeoutTimer = setTimeout(() => {
                if (!this._lane.claimTerminal(ticket, "timeout"))
                    return;
                const message = `Request timed out after ${timeout}ms.`;
                this._commitStep(ticket, () => this._fail({ name: "TimeoutError", message }, WCS_FETCH_ERROR_CODE.Timeout, "execute", true, message));
                this._commitStep(ticket, () => this._setResponse(null, 0));
                this._commitStep(ticket, () => this._setLoading(false));
                this._lane.abort(ticket);
                this._lane.finalize(ticket);
            }, timeout);
        }
        // Copy the caller's headers so the contentType injection below never mutates
        // the object passed in by a headless consumer (the Shell already builds a
        // fresh object, but direct FetchCore users may reuse theirs).
        const headers = { ...(options.headers ?? {}) };
        try {
            if (contentType && !headers["Content-Type"]) {
                headers["Content-Type"] = contentType;
            }
            const requestInit = {
                method,
                headers,
                signal,
            };
            if (method !== "GET" && method !== "HEAD" && body !== null) {
                requestInit.body = body;
            }
            const response = await globalThis.fetch(url, requestInit);
            // Read the body first, then atomically claim the terminal at the commit
            // point. Claiming AFTER the body read closes the stale-write race: a fetch
            // that was superseded (or timed out) during the body read fails the
            // CommitGuard's epoch/CAS check and writes nothing, even if the body still
            // resolved. HEAD carries no body by spec.
            let value = null;
            if (method === "HEAD" || response.status === 204 || response.status === 205) {
                // HEAD responses, 204 No Content and 205 Reset Content carry no body: reading one as JSON would throw,
                // and a success was reported as a network failure (status 0) — a server that labels its empty 204
                // `Content-Type: application/json`, under the default "auto" (docs/seam-apps.md, stamp-rally).
            }
            else if (!response.ok) {
                // HTTP error: read the body text for the error envelope. Handled below.
            }
            else if (forceText) {
                // HTML-replace mode (the Shell sets forceText when `target` is present)
                // always reads text and takes priority over responseType.
                value = await response.text();
            }
            else if (responseType === "blob") {
                // Only buffer the Blob here; the managed object URL is created AFTER the
                // terminal claim wins (below). Creating it before the claim would leak a
                // blob: URL when this operation loses the claim (supersede / timeout /
                // dispose during the body read) — it would never reach _setResponse and
                // never be revoked.
                value = await response.blob();
            }
            else if (responseType === "arrayBuffer") {
                value = await response.arrayBuffer();
            }
            else if (responseType === "text") {
                value = await response.text();
            }
            else if (responseType === "json") {
                value = await response.json();
            }
            else {
                // "auto" (default): sniff Content-Type — JSON when it says so, else text.
                const responseContentType = response.headers.get("Content-Type") || "";
                if (responseContentType.includes("application/json")) {
                    value = await response.json();
                }
                else {
                    value = await response.text();
                }
            }
            if (!response.ok) {
                const errorBody = await response.text().catch(() => "");
                const error = { status: response.status, statusText: response.statusText, body: errorBody };
                if (!this._lane.claimTerminal(ticket, "error")) {
                    return null;
                }
                this._commitStep(ticket, () => this._fail(error, WCS_FETCH_ERROR_CODE.HttpError, "execute", true, `HTTP ${response.status} ${response.statusText}`));
                // Notify `status` observers on HTTP errors too. The `status` property is
                // surfaced via the `wcs-fetch:response` event (getter reads detail.status),
                // so without dispatching it here a bind() subscriber would never see the
                // error status (404, 500, ...). `value` is reset to null on error.
                this._commitStep(ticket, () => this._setResponse(null, response.status));
                this._commitStep(ticket, () => this._setLoading(false));
                return null;
            }
            if (!this._lane.claimTerminal(ticket, "success")) {
                return null;
            }
            // Create the blob object URL only now that this operation owns the terminal,
            // so a dropped operation never allocates one (leak-free). HEAD/non-blob keep
            // value non-Blob → objectURL stays null.
            const objectURL = value instanceof Blob ? this._createObjectURL(value) : null;
            this._commitStep(ticket, () => this._setResponse(value, response.status, objectURL));
            this._commitStep(ticket, () => this._setLoading(false));
            return this._value;
        }
        catch (e) {
            if (e && e.name === "AbortError") {
                // AbortError with a still-eligible ticket is an explicit user abort() of
                // the current request: claim the `aborted` terminal and clear loading,
                // leaving the in-flight value/status untouched. A superseding fetch or
                // dispose() advanced the epoch / owner generation, so their predecessors
                // fail the claim (return without writing = stale-drop). A timeout already
                // claimed the terminal in its timer, so this branch also no-ops there.
                if (this._lane.claimTerminal(ticket, "aborted")) {
                    this._commitStep(ticket, () => this._setLoading(false));
                }
                return null;
            }
            // Network error. A superseded/disposed request fails the claim and drops.
            if (!this._lane.claimTerminal(ticket, "error")) {
                return null;
            }
            this._commitStep(ticket, () => {
                const message = String(e?.message ?? "Network request failed.");
                // Coalesce a falsy rejection (Promise.reject(null)/throw null) to a non-null
                // envelope so the `error` same-value guard (cleared to null at start) cannot
                // suppress a genuine terminal error — keeping `error`/`wcs-fetch:error` in sync
                // with `errorInfo`. Truthy errors (real TypeErrors) pass through unchanged.
                this._fail(e ?? { message }, WCS_FETCH_ERROR_CODE.Network, "execute", true, message);
            });
            // Reset value/status on network errors too, mirroring the HTTP-error path.
            // Without this, a prior successful request's value/status would linger while
            // `error` is non-null. status=0 is the web-platform convention for "no HTTP
            // response" (matches XMLHttpRequest.status on network failure).
            this._commitStep(ticket, () => this._setResponse(null, 0));
            this._commitStep(ticket, () => this._setLoading(false));
            return null;
        }
        finally {
            if (this._inFlight === current)
                this._inFlight = null;
            if (timeoutTimer !== null) {
                clearTimeout(timeoutTimer);
            }
            // Release the operation (identity-safe: keyed by operationId, so a
            // late-settling superseded request never disarms the successor). Idempotent
            // with the timeout timer's own finalize().
            this._lane.finalize(ticket);
        }
    }
}

// The elements in a document, in the order they were connected.
const connected = new Set();
/** The same origin as the page's. An opaque origin ("null": a sandboxed frame, a data: page) equals none. */
function isSameOrigin(url, doc) {
    const own = doc.defaultView?.location.origin;
    if (own === undefined || own === "null")
        return false;
    try {
        return new URL(url, doc.baseURI).origin === own;
    }
    catch {
        return false; // the request itself says what is wrong with the url
    }
}
/** Sets `name`, in place of the same name in any case. */
function setHeader(headers, name, value) {
    const lower = name.toLowerCase();
    for (const key of Object.keys(headers))
        if (key.toLowerCase() === lower)
            delete headers[key];
    headers[name] = value;
}
/** What the document's `<wcs-fetch-defaults>` add to a request to `url`: nothing where it goes to another origin. */
function defaultHeaders(url, doc, onUndefined) {
    const headers = {};
    if (connected.size === 0 || !isSameOrigin(url, doc))
        return headers;
    for (const el of connected)
        if (el.ownerDocument === doc)
            el.addTo(headers, onUndefined);
    return headers;
}
/**
 * `<wcs-fetch-defaults>`: the `<wcs-fetch-header>`s directly in it go with every `<wcs-fetch>` request of the document to
 * the page's own origin (issue #832) — an `Accept` a server decides its answer by, a CSRF token. Read when a request
 * starts, so a bound `value:` is the one of that moment. A `<wcs-fetch>`'s own header, and a command's `init.headers`,
 * replace one of the same name.
 *
 * Another origin gets none: a CSRF token or a session's header must not reach a third party because a url changed. Give
 * such a request its headers in its own `<wcs-fetch>`.
 *
 * It declares no `wcBindable`, as `<wcs-fetch-header>` does not.
 */
class FetchDefaults extends HTMLElement {
    connectedCallback() {
        this.style.display = "none";
        connected.add(this);
    }
    // (moved by moveBefore(): still in the document, and nothing starts again — docs/timing-and-firing-contract.md §25)
    connectedMoveCallback() { }
    disconnectedCallback() {
        connected.delete(this);
    }
    addTo(headers, onUndefined) {
        // children only: the headers of a <wcs-fetch> someone put in here are that element's
        for (const el of this.children) {
            if (el.localName !== config.tagNames.fetchHeader)
                continue;
            const header = el;
            if (typeof header.hasHeader !== "boolean")
                onUndefined();
            else if (header.hasHeader)
                setHeader(headers, header.headerName, header.headerValue);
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
    const fetchId = triggerElement.getAttribute(config.triggerAttribute);
    if (!fetchId)
        return;
    // Resolve the registered constructor at call time instead of importing Fetch
    // as a value. The value import created a components/Fetch.ts ⇄ autoTrigger.ts
    // cycle (Fetch.connectedCallback() calls registerAutoTrigger()). instanceof
    // against the customElements registry keeps the exact same identity guarantee
    // — only the registered <wcs-fetch> class matches — without the import cycle.
    const FetchCtor = customElements.get(config.tagNames.fetch);
    const el = document.getElementById(fetchId);
    if (!FetchCtor || !(el instanceof FetchCtor))
        return;
    const fetchElement = el;
    // Skip when the target has no url. fetch() is fire-and-forget here (its returned
    // promise is intentionally not awaited), and FetchCore.fetch() rejects synchronously
    // on an empty url. Without this guard that rejection would surface as an unhandled
    // promise rejection. Treat a url-less target as "nothing to do", consistent with the
    // other early returns above.
    if (!fetchElement.url)
        return;
    // Suppress the element's default action so a fetch can fire without navigating.
    // Intentional: do not attach data-fetchtarget to an element whose default action
    // you also want (real <a href> link, form-submit button) — it will be cancelled.
    // See README "Optional DOM Triggering".
    event.preventDefault();
    fetchElement.fetch();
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

/**
 * Trusted Types (`require-trusted-types-for 'script'`) 対応。正本は docs/csp.md §7。
 *
 * `<wcs-fetch target="...">` の HTML 置換モードが innerHTML に流すのは **レスポンス**
 * ＝ TT がまさに止めたい値そのもの。ここに identity policy を噛ませて通すのは
 * 「TT 対応」ではなく「TT の無効化」なので、fetch は自前の policy を作らない。
 * Angular が DomSanitizer を必須にしているのと同じ立て付けで、利用側が sanitizer を
 * 持つ policy を注入したときだけ通す。
 *
 * 注入口は全 @wcstack パッケージ共通のグローバルスロット。buildless（CDN 一発）でも
 * inline script 1 本で差し込める:
 *
 * ```js
 * globalThis[Symbol.for("wcstack.trustedTypes.policy")] =
 *   trustedTypes.createPolicy("my-app", { createHTML: (s) => DOMPurify.sanitize(s) });
 * ```
 *
 * policy があるときは TT 非対応ブラウザでも通す。sanitizer が Chromium でだけ効いて
 * Firefox では素通し、という差が出るほうが危ないため。
 */
/** 利用側が policy を差し込むグローバルスロット（全 @wcstack パッケージ共通）。 */
const TRUSTED_TYPES_POLICY_SLOT = Symbol.for("wcstack.trustedTypes.policy");
/** 利用側が注入した policy。fetch は identity policy にフォールバックしない。 */
function getTrustedTypesPolicy() {
    const value = globalThis[TRUSTED_TYPES_POLICY_SLOT];
    if (value === null || typeof value !== "object")
        return null;
    return value;
}
/**
 * レスポンスを利用側 policy に通す。policy が無ければ素通し＝ TT 有効下では
 * ブラウザが弾く（意図どおり）。
 */
function trustHtmlValue(value) {
    if (typeof value !== "string")
        return value;
    const policy = getTrustedTypesPolicy();
    const createHTML = policy?.createHTML;
    if (typeof createHTML !== "function")
        return value;
    return createHTML.call(policy, value);
}
let _enforced = undefined;
let _reported = false;
/**
 * TT が実際に強制されているかを実測する。エラーメッセージの文言に依存しないよう、
 * 使い捨ての要素へ実際に書いて確かめる。`default` policy がある場合は書き込みが
 * 通る＝我々の書き込みも通るので、正しく false になる。
 */
function isTrustedTypesEnforced() {
    if (_enforced !== undefined)
        return _enforced;
    if (!("trustedTypes" in globalThis)) {
        _enforced = false;
        return _enforced;
    }
    try {
        document.createElement("div").innerHTML = "<i></i>";
        _enforced = false;
    }
    catch {
        _enforced = true;
    }
    return _enforced;
}
// 呼び出し元（writeTargetHTML）が isTrustedTypesEnforced() を確認してから呼ぶ。
function reportTrustedTypesBlock() {
    if (_reported)
        return;
    _reported = true;
    const hasPolicy = typeof getTrustedTypesPolicy()?.createHTML === "function";
    const cause = hasPolicy
        ? "The injected policy's createHTML() did not return a TrustedHTML."
        : "No sanitizing policy is installed, and @wcstack/fetch deliberately does not pass "
            + "responses through an identity policy — that would defeat the CSP.";
    console.error(`[@wcstack/fetch] The "target" HTML replace mode was blocked by Trusted Types `
        + `(require-trusted-types-for 'script'). ${cause}\n`
        + `Install a sanitizing policy before the first fetch:\n`
        + `  globalThis[Symbol.for("wcstack.trustedTypes.policy")] =\n`
        + `    trustedTypes.createPolicy("my-app", { createHTML: (s) => DOMPurify.sanitize(s) });\n`
        + `Or drop "target" and bind the response through @wcstack/state. See docs/csp.md section 7.`);
}
/**
 * HTML 置換モードの書き込み。
 *
 * TT に弾かれたときは直し方を 1 度だけ報告して**投げ返さない**（never-throw §3.6）。
 * 自動 fetch 経路（connect / url 変更 / trigger）は `fetch()` の rejection を受け取る先が
 * 無く、投げ返すと未処理 rejection として page error になる — 実 Chromium の e2e で
 * 確認した。報告が信号であり、黙って握り潰すのとは違う。TT 以外の失敗（innerHTML の
 * setter が別の理由で throw した等）は従来どおり呼び出し元へ投げ返す。
 */
function writeTargetHTML(element, html) {
    try {
        element.innerHTML = trustHtmlValue(html);
    }
    catch (error) {
        if (isTrustedTypesEnforced()) {
            reportTrustedTypesBlock();
            return;
        }
        throw error;
    }
}

class Fetch extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    /** It reports the request it has in flight (pendingPromise): a server render waits for it. */
    static hasPendingPromise = true;
    static wcBindable = {
        ...FetchCore.wcBindable,
        properties: [
            ...FetchCore.wcBindable.properties,
            { name: "trigger", event: "wcs-fetch:trigger-changed", semantics: "state" },
        ],
        // Shell-level input surface. The Core declares only the portable `url` / `method`;
        // the Shell adds the DOM-driven settable surface. No `attribute` hints are given:
        // these setters reflect to their attributes themselves, and a binding system that
        // mirrored inputs[].attribute (@wcstack/state 3.x) would set the attribute twice. `commands`
        // (fetch / abort) are inherited unchanged from the Core via the spread above.
        inputs: [
            { name: "url" },
            { name: "method" },
            { name: "target" },
            { name: "manual" },
            { name: "body" },
            { name: "responseType" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
        ],
    };
    static get observedAttributes() { return ["url"]; }
    _core;
    _body = null;
    _trigger = false;
    _connectedCallbackPromise = Promise.resolve();
    // Auto-fetch coalescing state (see _scheduleAutoFetch).
    _autoPending = false;
    _connectResolve = null;
    _lastFetchedUrl = null;
    _toldTriggerWithoutUrl = false;
    _toldUndefinedHelper = false;
    // fetch() の url の位置に来た値のうち、言った種類（"number"・"object" など。要素ごと・種類ごとに 1 回）
    _toldUrlArgument = null;
    // 本文を運んだ要求を出したことがある（body の入力か <wcs-fetch-body> から）
    _sentBody = false;
    _toldBodyGone = false;
    // 次に始まる要求は url が始めるもの（auto-fetch）で、コマンドや trigger のものではない
    _auto = false;
    _internals = null;
    constructor() {
        super();
        // State reflection is wired BEFORE the Core is constructed (canonical
        // order): a Core that dispatches synchronously from its constructor
        // (e.g. speech's unsupported-changed) would otherwise fire before the
        // listeners exist. FetchCore doesn't do that, so this is equivalent here,
        // but every Shell keeps the same order.
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-fetch:loading-changed": (d) => ({ loading: d === true }),
            "wcs-fetch:error": (d) => ({ error: d != null }),
        });
        this._core = new FetchCore(this);
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // Input setters never let setAttribute stringify null / undefined ("undefined"
    // url would auto-fetch /undefined, "undefined" method is an invalid HTTP
    // method): `null` removes the attribute (the default), `undefined` restores
    // the attribute the element started with (wc-bindable producer guidance P1;
    // @wcstack/state, React 19 and a direct assignment deliver it).
    get url() {
        return this.getAttribute("url") || "";
    }
    set url(value) {
        reflectAttribute(this, "url", value);
    }
    get method() {
        return (this.getAttribute("method") || "GET").toUpperCase();
    }
    set method(value) {
        reflectAttribute(this, "method", value);
    }
    get target() {
        return this.getAttribute("target");
    }
    set target(value) {
        reflectAttribute(this, "target", value);
    }
    // Response body interpretation. Backed by the `response-type` attribute so it is
    // settable from HTML, JS, or a binding. An unknown value falls through to the
    // Core's "auto" branch. `target` (HTML-replace mode) overrides this.
    get responseType() {
        return this.getAttribute("response-type") || "auto";
    }
    set responseType(value) {
        reflectAttribute(this, "response-type", value);
    }
    get value() {
        return this._core.value;
    }
    get loading() {
        return this._core.loading;
    }
    get error() {
        return this._core.error;
    }
    get status() {
        return this._core.status;
    }
    get objectURL() {
        return this._core.objectURL;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    get promise() {
        return this._core.promise;
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    /**
     * The readiness protocol's pending work (`static hasPendingPromise`): the request this element
     * has in flight, or is about to start (an auto-fetch waits a microtask), settled either way; null
     * when there is none. A server render waits for it, so a request a binding started — a `url`
     * written from state after the element connected — is in the page it serializes
     * (@wcstack/server; docs/v4-direction-2026-10.md §5.1).
     */
    get pendingPromise() {
        if (this._autoPending && !this.manual && this.url)
            return Promise.resolve().then(() => this.pendingPromise ?? undefined);
        // (FetchCore settles a failed request too: it rejects only on an empty url)
        return this.loading ? this._core.promise.then(() => undefined) : null;
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    get body() {
        return this._body;
    }
    set body(value) {
        // Normalize undefined to null: _collectBody treats "!== null" as "body was
        // provided", so a raw undefined would serialize as a JSON request body.
        this._body = value ?? null;
    }
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        const v = !!value;
        if (v) {
            // Skip when url is empty: FetchCore.fetch() surfaces an error and resolves
            // to null without issuing a request, and we must not flip `_trigger` or emit
            // `wcs-fetch:trigger-changed` when nothing ran. Mirrors the url-less guard in
            // autoTrigger; keeping the flag false also avoids stalling — once url is
            // provided, writing `true` again is a real false→true transition.
            if (!this.url) {
                this._warnTriggerWithoutUrl();
                return;
            }
            this._trigger = true;
            this.fetch().finally(() => {
                this._trigger = false;
                this.dispatchEvent(new CustomEvent("wcs-fetch:trigger-changed", {
                    detail: false,
                    bubbles: true,
                }));
            });
        }
    }
    // The document's <wcs-fetch-defaults> (a request to the page's own origin), then this element's, then the command's:
    // the later one replaces the same name.
    _collectHeaders(url, extra) {
        const undefinedHeader = () => this._warnUndefinedHelper(config.tagNames.fetchHeader, "header");
        const headers = defaultHeaders(url, this.ownerDocument, undefinedHeader);
        const defaults = this.ownerDocument.querySelector(config.tagNames.fetchDefaults);
        if (defaults !== null && !("addTo" in defaults))
            this._warnUndefinedHelper(config.tagNames.fetchDefaults, "headers", "in this page");
        const headerElements = this.querySelectorAll(config.tagNames.fetchHeader);
        for (const el of headerElements) {
            if (typeof el.hasHeader !== "boolean") {
                undefinedHeader();
                continue;
            }
            // a header without a value attribute is not sent (FetchHeader)
            if (el.hasHeader) {
                setHeader(headers, el.headerName, el.headerValue);
            }
        }
        if (typeof extra === "object" && extra !== null) {
            for (const [name, value] of Object.entries(extra))
                setHeader(headers, name, value);
        }
        return headers;
    }
    // fetch がネイティブに扱える BodyInit か判定する。これらは JSON.stringify せず
    // 素通しし、Content-Type をブラウザに委ねる (FormData の multipart boundary、
    // Blob の type、URLSearchParams の application/x-www-form-urlencoded を自動付与
    // させるため、_collectBody は contentType に null を返す)。ReadableStream は
    // RequestInit.duplex: 'half' を要するため初版では対象外とし、従来どおり扱う。
    _isNativeBodyInit(value) {
        return value instanceof Blob // File は Blob のサブクラス
            || value instanceof FormData
            || value instanceof URLSearchParams
            || value instanceof ArrayBuffer
            || ArrayBuffer.isView(value); // TypedArray / DataView
    }
    _collectBody(bodySnapshot) {
        // JS API経由のbodyが優先
        if (bodySnapshot !== null) {
            // 文字列はそのまま。Content-Type はユーザーのヘッダ指定に委ねる。
            if (typeof bodySnapshot === "string") {
                return { body: bodySnapshot, contentType: null };
            }
            // ネイティブ BodyInit (Blob/File/FormData/URLSearchParams/ArrayBuffer/TypedArray)
            // は素通し。Content-Type はブラウザに委ねるため null を返す。
            if (this._isNativeBodyInit(bodySnapshot)) {
                return { body: bodySnapshot, contentType: null };
            }
            // それ以外のオブジェクトは JSON 化する。
            return { body: JSON.stringify(bodySnapshot), contentType: "application/json" };
        }
        // サブタグからbodyを取得
        const bodyElement = this.querySelector(config.tagNames.fetchBody);
        if (bodyElement && typeof bodyElement.bodyContent !== "string") {
            this._warnUndefinedHelper(config.tagNames.fetchBody, "body");
        }
        else if (bodyElement) {
            return {
                body: bodyElement.bodyContent || null,
                contentType: bodyElement.contentType,
            };
        }
        return { body: null, contentType: null };
    }
    abort() {
        this._core.abort();
    }
    /**
     * Coalesce auto-fetch requests in the current task into a single microtask.
     *
     * Multiple synchronous input writes in the same tick — e.g. a `...` spread
     * writing `url` before `manual` — collapse into one decision made against the
     * FINAL element state, so the spread application order can no longer trigger a
     * stray fetch. The microtask re-reads `isConnected` / `manual` / `url` at fire
     * time; whatever was written last wins.
     *
     * Only the implicit auto-fetch (url attribute change, connect-time) is routed
     * here. Explicit triggers — the `trigger` setter, the `fetch` command, and
     * autoTrigger (data-fetchtarget clicks) — must fire immediately and stay on
     * their own synchronous paths.
     *
     * The connect-time promise (connectedCallbackPromise) is resolved here in
     * EVERY exit path, including the no-fetch branch, so awaiting it never hangs
     * when the final state turns out to be manual / url-less / disconnected.
     */
    _scheduleAutoFetch() {
        if (this._autoPending) {
            return;
        }
        this._autoPending = true;
        queueMicrotask(() => {
            this._autoPending = false;
            const resolveConnect = this._connectResolve;
            this._connectResolve = null;
            const url = this.url;
            // Same-value guard (Phase 4): skip a redundant auto-fetch for the url we
            // last fetched. A spread re-evaluation rewrites every input each cycle, so
            // the `url` setter calls setAttribute with an unchanged value and fires
            // attributeChangedCallback again; without this guard an unrelated state
            // change would refetch. Auto-path only — explicit fetch()/trigger/command
            // stay unconditional (a manual refresh of the same url must work), and
            // `_lastFetchedUrl` is reset on disconnect so a remount refetches.
            if (!url) {
                // The url went empty (a route left, a getter returning null): the next url
                // is a change, even back to the one fetched last. Without this, A → null → A
                // sent nothing the second time — after a failed request too, so a page
                // left and opened again never retried (docs/seam-apps.md, ssr-news).
                this._lastFetchedUrl = null;
            }
            if (this.isConnected && !this.manual && url && url !== this._lastFetchedUrl) {
                // (not the request the element starts as it connects with a url: a POST that is meant)
                if (resolveConnect === null)
                    this._warnUnsafeAutoFetch();
                this._auto = true;
                // FetchCore.fetch() is never-throw and always resolves.
                this.fetch().finally(() => resolveConnect?.());
            }
            else {
                resolveConnect?.();
            }
        });
    }
    /**
     * A `trigger` written while `url` is empty does nothing (timing-and-firing-contract §1.5),
     * and said nothing: a `trigger` before `url` in one `data-wcs` (bindings apply in the
     * order written), a url that state has not computed yet. Said once per outage
     * (docs/v4-direction-2026-10.md §5.1, the I/O command policy): a request starting resets it.
     * Once per element was once per page life — a route puts the same element back on every
     * entry, so the next outage went unsaid (docs/seam-apps.md, shift-desk).
     */
    _warnTriggerWithoutUrl() {
        if (this._toldTriggerWithoutUrl)
            return;
        this._toldTriggerWithoutUrl = true;
        console.warn("[@wcstack/fetch] [wcs/command-not-ready] trigger was refused: there is no url, so nothing is fetched. " +
            "Write url before trigger (bindings apply in the order written), and write trigger again once there is one. " +
            "(Said once until a request is sent again.)", this);
    }
    /**
     * A `<wcs-fetch-header>` / `<wcs-fetch-body>` whose definition never loaded is a plain element, and its
     * header or body was left out of the request without a word: a page that defines the tags itself (an
     * autoloader's wrapper module, a scoped registry) defined `<wcs-fetch>` only (docs/seam-apps.md,
     * fw-inventory). Said once per element.
     */
    _warnUndefinedHelper(tag, what, where = `inside this <${config.tagNames.fetch}>`) {
        if (this._toldUndefinedHelper)
            return;
        this._toldUndefinedHelper = true;
        console.warn(`[@wcstack/fetch] [wcs/fetch-helper-undefined] <${tag}> ${where} is not defined, so its ` +
            `${what} ${what === "headers" ? "are" : "is"} not sent. Load @wcstack/fetch/auto, or define WcsFetchHeader, ` +
            "WcsFetchBody and WcsFetchDefaults with WcsFetch when the page defines the tags itself. (Said once per element.)", this);
    }
    /**
     * The url changed and the request it starts is a change (POST, PUT, …) with no
     * body: the method stays, and the body was sent once with the previous request.
     * One element that both loads (by url) and posts (by method + body + trigger)
     * sent an empty POST on every navigation after the first post, without a word
     * (docs/seam-apps.md, ssr-news; docs/mistake-catalogue.md).
     */
    _warnUnsafeAutoFetch() {
        const method = this.method;
        if (method === "GET" || method === "HEAD" || method === "OPTIONS")
            return;
        if (this._body !== null || this.querySelector(config.tagNames.fetchBody) !== null)
            return;
        console.warn(`[@wcstack/fetch] [wcs/fetch-auto-unsafe] The url changed to "${this.url}", so this <wcs-fetch> sent a ` +
            `${method} with no body (its method stays ${method}; a body is sent once). Give loading and each change ` +
            `its own <wcs-fetch>, or set \`manual\` on the one that changes data.`);
    }
    /**
     * `body` is a one-shot input: sent with one request, then gone. A request that changes data (POST, PUT,
     * PATCH) going out with no body after one that carried a body is a second send whose body was not written
     * again: a binding does not write a value equal to the one it wrote last, so the same JSON string on a
     * retry never reaches the element, and the server got an empty request without a word
     * (docs/seam-apps.md, ekiden-entry). Said once until a body is sent again. Not for the request a url
     * change starts, which `[wcs/fetch-auto-unsafe]` reports.
     */
    _warnBodyGone() {
        const method = this.method;
        if (!this._sentBody || this._toldBodyGone || (method !== "POST" && method !== "PUT" && method !== "PATCH"))
            return;
        this._toldBodyGone = true;
        console.warn(`[@wcstack/fetch] [wcs/fetch-body-gone] This <${config.tagNames.fetch}> sent a ${method} with no body: a body is ` +
            "sent once, and none was written since the last request. A binding does not write a value equal to the one " +
            "it wrote last, so the same string on a retry never arrives: write a new object each time " +
            "(this.payload = { ...entry }), or null between two sends. (Said once until a body is sent again.)", this);
    }
    /**
     * A value in `fetch()`'s `url` place that is neither a url nor one of the values it ignores on purpose (none, an
     * empty string, the event an `on…: $command.x` binding emits first): a number, a plain object. The element fetched
     * its own url instead — with no url, nothing — and said nothing: a page emitted the id of the row to cancel
     * (`this.$command.cancelReq.emit(id)`) where the command takes a url (docs/seam-apps.md, lending-desk). Said once
     * per element for each kind of value.
     */
    _warnUrlArgument(url) {
        if (url === undefined || url === null || url === "" || url instanceof Event)
            return;
        const kind = Array.isArray(url) ? "array" : typeof url;
        const told = (this._toldUrlArgument ??= new Set());
        if (told.has(kind))
            return;
        told.add(kind);
        let given;
        if (kind === "object") {
            const tag = Object.prototype.toString.call(url).slice(8, -1);
            given = tag === "Object" ? "an object" : `a ${tag} object`;
        }
        else if (kind === "array")
            given = "an array";
        else if (kind === "symbol" || kind === "function")
            given = `a ${kind}`;
        else
            given = `${String(url)} (a ${kind})`;
        console.warn(`[@wcstack/fetch] [wcs/fetch-url-argument] fetch() was given ${given} in the url's place, which takes a url ` +
            `(a string or a URL), so this <${config.tagNames.fetch}> fetched its own url instead${this.url ? "" : " — it has none, so nothing"}. ` +
            "A command token passes what emit() was given: emit the url (this.$command.load.emit(\"/api/items/\" + id)), " +
            "or nothing for the element's own request. (Said once per element for each kind of value.)", this);
    }
    /**
     * Runs a request. With no argument it is the element's: its `url`, `method`, headers and `body`.
     *
     * `url` and `init` are for this request only — the element's attributes do not change. They are what a command
     * token carries (`this.$command.load.emit("/api/users", { method: "GET" })` with `command.fetch: $command.load`):
     * up to @wcstack/state 4.x a command ran before the bindings of its update, so a `url` written in the same handler had
     * not reached the element yet, and the request went to the one before (docs/seam-apps.md, town-archive; 5.0 applies
     * the element's inputs written before the emit first). `init` takes `method`,
     * `headers` (added to the `<wcs-fetch-header>` ones, replacing a same name) and `body` (in place of the
     * element's, which is then kept for the next request). `url` is a non-empty string or a `URL`. Anything else in
     * its place is not this request's url, and `init` is ignored with it: the event an `on…: $command.x` binding
     * emits first (and none, an empty string) silently, any other value with `[wcs/fetch-url-argument]`.
     */
    async fetch(url, init) {
        const given = typeof url === "string" ? url !== "" : url instanceof URL;
        if (!given)
            this._warnUrlArgument(url);
        const requestUrl = given ? String(url) : this.url;
        const options = (given && init !== null && typeof init === "object" ? init : {});
        // Record the url for the auto-fetch same-value guard. Every fetch (explicit
        // included) updates it so a later auto-write of the same url is treated as a
        // no-op rather than a duplicate request.
        this._lastFetchedUrl = requestUrl;
        // ready again (a request starts): a trigger refused in the next outage is said again
        if (requestUrl)
            this._toldTriggerWithoutUrl = false;
        const headers = this._collectHeaders(requestUrl, options.headers);
        // Snapshot and reset `body` synchronously, before any await. The body is a
        // one-shot input; resetting it after the await (when another caller may have
        // already set a new body for the next request) would silently drop that value.
        // (A body the command brought is this request's: the element's waits for the next.)
        let bodySnapshot = options.body ?? null;
        if (bodySnapshot === null) {
            bodySnapshot = this._body;
            this._body = null;
        }
        const { body, contentType } = this._collectBody(bodySnapshot);
        const auto = this._auto;
        this._auto = false;
        if (body !== null) {
            this._sentBody = true;
            this._toldBodyGone = false;
        }
        else if (!auto) {
            this._warnBodyGone();
        }
        // FormData に手動で Content-Type を付けると、ブラウザが付与するはずの multipart
        // boundary が失われてサーバー側でパースできなくなる。ヘッダはユーザー指定を
        // 尊重して素通しするが、この典型的な誤設定は警告する。
        if (body instanceof FormData &&
            Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
            console.warn("[@wcstack/fetch] A manual Content-Type header was set alongside a FormData body. " +
                "This drops the multipart boundary the browser adds automatically; remove the " +
                "Content-Type header (e.g. the <wcs-fetch-header>) to fix multipart uploads.");
        }
        const result = await this._core.fetch(requestUrl, {
            method: typeof options.method === "string" && options.method ? options.method.toUpperCase() : this.method,
            headers,
            body,
            contentType,
            forceText: !!this.target,
            responseType: this.responseType,
        });
        // HTML置換モード
        // Security: the response is injected as raw innerHTML without sanitization.
        // This is an opt-in convenience for trusted fragments only; the primary,
        // recommended path is state-driven binding via @wcstack/state. Do not point
        // `target` at an untrusted endpoint (XSS risk). See README "HTML Replace Mode".
        //
        // Under Trusted Types this is the one sink in wcstack whose input is remote
        // data, so it is routed through an *adopter-supplied* sanitizing policy only —
        // fetch never signs the response with an identity policy (docs/csp.md §7).
        if (this.target && result !== null) {
            const targetElement = document.getElementById(this.target);
            if (targetElement) {
                writeTargetHTML(targetElement, result);
            }
        }
        return result;
    }
    attributeChangedCallback(name, _oldValue, _newValue) {
        // Re-fetch on url changes, but intentionally do NOT update
        // `_connectedCallbackPromise`. Per the wc-bindable connectedCallbackPromise
        // protocol that promise represents the one-shot "connect-time initialization
        // is done" signal; it resolves once and is not re-armed for later url-driven
        // requests. Await `promise` if you need to track a specific re-fetch.
        //
        // Defer the decision to a microtask (see _scheduleAutoFetch) instead of
        // fetching synchronously here: a `...` spread writes `url` before `manual`,
        // so a synchronous fetch would fire before `manual` is applied. The final
        // state (isConnected / manual / url) is re-read at microtask time.
        if (name === "url") {
            this._scheduleAutoFetch();
        }
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        // Only the initial connect-time fetch is tracked by connectedCallbackPromise.
        // Arm a deferred here when an auto-fetch looks likely; the scheduled
        // microtask resolves it (in every exit path, so awaiting never hangs). The
        // actual fetch decision is re-evaluated at microtask time against the final
        // state, so a spread that sets `manual` after `url` still suppresses it.
        if (!this.manual && this.url) {
            this._connectedCallbackPromise = new Promise((resolve) => {
                this._connectResolve = resolve;
            });
        }
        this._scheduleAutoFetch();
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._core.dispose();
        // Reset the same-value guard so a remount (reconnect with the same url)
        // refetches rather than being skipped as a duplicate.
        this._lastFetchedUrl = null;
        // Resolve any armed connect-time deferred before detaching. A synchronous
        // remove()→append() before the scheduled microtask fires would otherwise let
        // the second connectedCallback overwrite _connectResolve, orphaning the first
        // deferred and hanging any caller that already awaited connectedCallbackPromise.
        // Disconnection makes connect-time init moot, so resolving (never hanging) is
        // correct; the pending microtask then sees _connectResolve === null and no-ops.
        this._connectResolve?.();
        this._connectResolve = null;
    }
}

class FetchBody extends HTMLElement {
    constructor() {
        super();
        // スロットなしのShadow DOMでlight DOM（bodyテキスト）の描画を抑制
        this.attachShadow({ mode: "open" });
    }
    get contentType() {
        return this.getAttribute("type") || "application/json";
    }
    get bodyContent() {
        return this.textContent?.trim() || "";
    }
}

/**
 * `<wcs-fetch-header name value>`: one request header of the `<wcs-fetch>` it sits in, read when a
 * request starts. `name` / `value` are properties too, reflected to the attributes (`null` removes
 * one, `undefined` restores the markup's), so a binding — `data-wcs="value: authHeader"` — sets the
 * header. Without a `value` attribute the header is not sent: a token that is not there yet sends
 * no `Authorization` instead of an empty one. Before this, `value:` wrote an expando the element
 * never read, and the request went out with an empty header (docs/seam-apps.md, router-auth).
 *
 * It declares no `wcBindable`: it is part of `<wcs-fetch>`'s markup, not an I/O node of its own.
 */
class FetchHeader extends HTMLElement {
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
    get headerName() {
        return this.name;
    }
    get headerValue() {
        return this.value;
    }
    /** Whether the header is sent: it has a name and a `value` attribute (an empty one included). */
    get hasHeader() {
        return this.name !== "" && this.hasAttribute("value");
    }
}

/** Frames the page gets after a response to add its rows and move its url on, before the sentinel is looked at again. */
const SETTLE_FRAMES = 3;
/**
 * Runs a `<wcs-fetch>` when this element — a sentinel after a list — comes on screen.
 *
 * An IntersectionObserver reports a change of visibility and nothing else, and an element that only acted on that
 * report did not load in three cases (docs/seam-apps.md, town-archive):
 * - the sentinel reported before the page had written the target's `url` (state binds a moment after the elements
 *   are defined): the request was refused, and the sentinel, still on screen, never reported again;
 * - a page arrived and did not push the sentinel out — a tall window, a zoomed-out page, a short page;
 * - the `url` changed with the sentinel on screen — a filter, with the list emptied — at rest or while a request
 *   was in flight.
 *
 * So, with the sentinel on screen, the element also runs the target's request
 * - when its `url` is written or changed while no request is in flight (the first page; a filter);
 * - when a request ends and the `url` changed while it was in flight (a filter typed meanwhile);
 * - when a request ends without an answer — aborted — and the `url` is another one (a page that aborts the request
 *   on its way when the filter changes);
 * - when a request ends, the page has added rows (the sentinel moved) and moved the `url` on.
 *
 * It never runs a `url` again from there: a failed request waits for the user to scroll away and back, or for the
 * page's retry. And a response that added nothing ends it, whatever the page does to the `url`: a page that counts
 * its page number up on an empty answer does not ask for ever.
 */
class InfiniteScroll extends HTMLElement {
    static get observedAttributes() {
        return ["target", "root", "root-margin", "threshold", "disabled"];
    }
    _observer = null;
    _done = false;
    // the target last warned about (once per value)
    _warnedTarget = null;
    // the root and the margin last warned about (once per value)
    _warnedRoot = null;
    _warnedMargin = null;
    // the scroll container in use (null: the viewport)
    _rootElement = null;
    // the sentinel's last report
    _inView = false;
    // the target whose url and requests it follows
    _fetch = null;
    _urlObserver = null;
    // the url of the request last started on the target (by this element or by the page)
    _asked = null;
    // where the sentinel was when that request started
    _startedAt = 0;
    // the url changed while that request was in flight
    _changedInFlight = false;
    // that request was answered (a response arrived, an HTTP error too): not aborted, not a network failure
    _answered = false;
    // a request has ended and the page is adding its rows (SETTLE_FRAMES)
    _settling = false;
    _onResponse = () => {
        this._answered = true;
    };
    _onLoadingChanged = (event) => {
        if (event.detail) {
            this._started();
        }
        else {
            this._ended();
        }
    };
    get target() {
        return this.getAttribute("target") || "";
    }
    set target(value) {
        this.setAttribute("target", value);
    }
    get root() {
        return this.getAttribute("root");
    }
    set root(value) {
        if (value === null) {
            this.removeAttribute("root");
        }
        else {
            this.setAttribute("root", value);
        }
    }
    get rootMargin() {
        return this.getAttribute("root-margin") || "0px";
    }
    set rootMargin(value) {
        this.setAttribute("root-margin", value);
    }
    get threshold() {
        const value = Number(this.getAttribute("threshold") ?? "0");
        return Number.isFinite(value) ? value : 0;
    }
    set threshold(value) {
        this.setAttribute("threshold", String(value));
    }
    get disabled() {
        return this.hasAttribute("disabled");
    }
    set disabled(value) {
        if (value) {
            this.setAttribute("disabled", "");
        }
        else {
            this.removeAttribute("disabled");
        }
    }
    get once() {
        return this.hasAttribute("once");
    }
    set once(value) {
        if (value) {
            this.setAttribute("once", "");
        }
        else {
            this.removeAttribute("once");
        }
    }
    connectedCallback() {
        this._observe();
    }
    disconnectedCallback() {
        this._disconnectObserver();
        this._follow(null);
    }
    attributeChangedCallback() {
        if (this.isConnected) {
            this._observe();
        }
    }
    _observe() {
        this._disconnectObserver();
        if (this._done || this.disabled || !this.target || typeof IntersectionObserver === "undefined") {
            return;
        }
        this._rootElement = this._resolveRoot();
        try {
            this._observer = new IntersectionObserver((entries) => this._report(entries), {
                root: this._rootElement,
                rootMargin: this.rootMargin,
                // (out of 0..1 the browser throws: only the margin is left to refuse)
                threshold: Math.min(1, Math.max(0, this.threshold)),
            });
        }
        catch (error) {
            // A margin with no unit ("200", "0 0 900 0"): the browser's own exception came out of this callback,
            // uncaught, and no page was loaded (docs/mistake-catalogue.md, "root-margin-unit").
            const margin = this.rootMargin;
            if (this._warnedMargin !== margin) {
                this._warnedMargin = margin;
                console.warn(`[@wcstack/fetch] [wcs/root-margin-unit] <${config.tagNames.infiniteScroll} root-margin="${margin}"> is not a margin ` +
                    `the browser takes (${error.message}): write each length with px or %, as "240px 0px". ` +
                    `Nothing is observed, so no page is loaded.`);
            }
            return;
        }
        this._observer.observe(this);
    }
    _disconnectObserver() {
        if (this._observer) {
            this._observer.disconnect();
            this._observer = null;
        }
        this._inView = false;
    }
    /** The observer's report: the last entry is the sentinel's state now, and coming on screen runs the request. */
    _report(entries) {
        this._inView = entries[entries.length - 1].isIntersecting;
        if (this._inView) {
            this._run(true);
        }
    }
    /**
     * Takes the reports the browser has made and not delivered yet, before the sentinel's state is read outside a
     * report. While the user scrolls, the report that a page pushed the sentinel out arrives a frame later than
     * otherwise — after the frames the end of a request waits (Chromium, Firefox): the sentinel read as still on
     * screen, and a page the window did not need was asked for (docs/seam-apps.md, landing town-archive).
     */
    _sync() {
        const pending = this._observer ? this._observer.takeRecords() : [];
        if (pending.length > 0) {
            this._report(pending);
        }
    }
    /**
     * The scroll container: the element with that id, or — as `<wcs-intersect root>` spells it — the first one the
     * value matches as a selector. A root that is given and not found, or that does not scroll, is said once per
     * value: the viewport took its place without a word, and a root that does not clip its content counts
     * everything in it as on screen (`root="main"` loaded page after page).
     */
    _resolveRoot() {
        const name = this.root;
        if (!name)
            return null;
        let found = document.getElementById(name);
        if (!found) {
            try {
                found = document.querySelector(name);
            }
            catch {
                // not a selector either
            }
        }
        if (this._warnedRoot !== name) {
            const tag = `<${config.tagNames.infiniteScroll} root="${name}">`;
            if (!found) {
                this._warnedRoot = name;
                console.warn(`[@wcstack/fetch] [wcs/infinite-scroll-root] ${tag}: no element has that id, and none matches it as a ` +
                    `selector, so the viewport is the scroll root.`);
            }
            else if (doesNotScroll(found)) {
                this._warnedRoot = name;
                console.warn(`[@wcstack/fetch] [wcs/infinite-scroll-root] ${tag} is <${found.localName}>, which does not scroll ` +
                    `(overflow: visible): everything inside it counts as on screen, so page after page is loaded. Name the ` +
                    `element that scrolls, or leave root out for the viewport.`);
            }
        }
        return found;
    }
    _resolveTarget() {
        const target = document.getElementById(this.target);
        if (!(target instanceof Fetch)) {
            // Nothing to load from: say so once per target, instead of loading no more pages without a word
            // (docs/mistake-catalogue.md, "infinite-scroll-target").
            if (this._warnedTarget !== this.target) {
                this._warnedTarget = this.target;
                console.warn(`[@wcstack/fetch] [wcs/infinite-scroll-target] <${config.tagNames.infiniteScroll} target="${this.target}"> ` +
                    `came into view, but no <${config.tagNames.fetch}> has that id, so no page was loaded.`);
            }
            this._follow(null);
            return null;
        }
        this._follow(target);
        return target;
    }
    /** Follows `target`'s url and requests (or stops following, with null). */
    _follow(target) {
        if (this._fetch === target)
            return;
        this._fetch?.removeEventListener("wcs-fetch:loading-changed", this._onLoadingChanged);
        this._fetch?.removeEventListener("wcs-fetch:response", this._onResponse);
        this._urlObserver?.disconnect();
        this._urlObserver = null;
        this._fetch = target;
        this._settling = false;
        this._changedInFlight = false;
        if (!target)
            return;
        target.addEventListener("wcs-fetch:loading-changed", this._onLoadingChanged);
        target.addEventListener("wcs-fetch:response", this._onResponse);
        this._urlObserver = new MutationObserver(() => this._urlChanged());
        this._urlObserver.observe(target, { attributes: true, attributeFilter: ["url"] });
    }
    /** Where the sentinel is in what scrolls: rows added before it move it, scrolling does not. */
    _position() {
        return this.getBoundingClientRect().top + (this._rootElement ? this._rootElement.scrollTop : window.scrollY);
    }
    /** A request started on the target (this element's, or the page's own). */
    _started() {
        this._asked = this._fetch.url;
        this._startedAt = this._position();
        this._changedInFlight = false;
        this._answered = false;
        this._settling = false;
    }
    /**
     * The request ended: once the page has had its frames to add rows and move the url on, the sentinel — if it is
     * still on screen — runs the next request when the url changed while this one was in flight, when this one had no
     * answer (aborted: a url written right after it is the page's own change, not its reaction to a response), or
     * when this one added rows. A response that added nothing ends it there.
     */
    _ended() {
        this._settling = true;
        afterFrames(SETTLE_FRAMES, () => {
            if (!this._settling)
                return;
            this._settling = false;
            this._sync();
            if (this._inView && (this._changedInFlight || !this._answered || this._position() !== this._startedAt)) {
                this._run(false);
            }
        });
    }
    /**
     * The target's url was written. In flight, and while the page settles after a response, the end of that request
     * decides (_ended). At rest it is the page's own change — the first url, a filter: with the sentinel on screen
     * it is asked for, at once when nothing was asked yet, otherwise once the emptied list is laid out.
     */
    _urlChanged() {
        const target = this._fetch;
        if (target.loading) {
            this._changedInFlight = true;
            return;
        }
        if (this._settling || !this._inView)
            return;
        if (this._asked === null) {
            this._run(false);
            return;
        }
        afterFrames(2, () => {
            this._sync();
            if (this._inView)
                this._run(false);
        });
    }
    /**
     * Runs the target's request. `edge`: the sentinel came on screen (a user who scrolls away and back asks again,
     * also for the same url — the way a failed request is tried again); otherwise only a url not asked yet.
     */
    _run(edge) {
        const target = this._resolveTarget();
        if (!target) {
            return;
        }
        // a request in flight, or no url yet: its end, or the url when it is written, comes back here
        if (target.loading || !target.url) {
            return;
        }
        if (!edge && target.url === this._asked) {
            return;
        }
        this._asked = target.url;
        target.trigger = true;
        if (this.once) {
            this._done = true;
            this._disconnectObserver();
            this._follow(null);
        }
    }
}
/** Calls `fn` after `n` animation frames. */
function afterFrames(n, fn) {
    requestAnimationFrame(() => (n > 1 ? afterFrames(n - 1, fn) : fn()));
}
/** Whether `element` clips nothing of what is in it: a scroll root must (`overflow` other than `visible`). */
function doesNotScroll(element) {
    const style = getComputedStyle(element);
    return style.overflowX === "visible" && style.overflowY === "visible";
}

restore();

var pkg = {"version":"5.7.0"};

/**
 * `@wcstack/fetch/server-lite` — `<wcs-fetch>` and its tags in a page @wcstack/server-lite draws without a DOM:
 *
 *   renderToString(html, { url, elements: [fetchElements] })
 *
 * The elements' own classes run, on StringElement in place of HTMLElement. What they are given (`StringElements`) is
 * between wcstack's packages of one version, and is not a public API.
 */
// (in this order: the classes are evaluated between the two)
// (a click on the page starts nothing here; this module's config is its own)
setConfig({ autoTrigger: false });
const NEEDS_DOM = `<${config.tagNames.fetch} target> writes into an element of the page, which needs a DOM: render the page with @wcstack/server and renderer: "dom"`;
class LiteFetch extends Fetch {
    render;
    constructor(render) {
        super();
        this.render = render;
    }
    get target() {
        return super.target;
    }
    set target(value) {
        // (a spread gives it too, with a value only the state knows)
        if (value != null)
            this.render.refuse(new Error(`[@wcstack/fetch] ${NEEDS_DOM}.`));
    }
}
const make = (create) => create;
const header = make(() => new FetchHeader());
const MAKERS = {
    [config.tagNames.fetch]: make((render) => new LiteFetch(render)),
    [config.tagNames.fetchDefaults]: make(() => new FetchDefaults()),
    [config.tagNames.fetchHeader]: header,
    [config.tagNames.fetchBody]: make(() => new FetchBody()),
    [config.tagNames.infiniteScroll]: make(() => new InfiniteScroll()),
};
/** What an element may hold that is one of these. */
const PARTS = {
    [config.tagNames.fetch]: { [config.tagNames.fetchHeader]: header, [config.tagNames.fetchBody]: MAKERS[config.tagNames.fetchBody] },
    [config.tagNames.fetchDefaults]: { [config.tagNames.fetchHeader]: header },
};
const hasBinding = (n) => n.childNodes.some((c) => (c.value ?? c.data ?? "").includes("{{") || (c.data ?? "").includes("@@"));
/** The elements of @wcstack/fetch, for `renderToString({ elements })` of @wcstack/server-lite and @wcstack/server. */
const fetchElements = {
    protocol: "wcstack-string-elements",
    package: "@wcstack/fetch",
    release: pkg.version,
    tagNames: Object.keys(MAKERS),
    draw(n, drawing) {
        const tag = n.tagName;
        if (tag === config.tagNames.fetch) {
            if (n.attrs.some((a) => a.name === "target"))
                drawing.refuse(NEEDS_DOM);
            if (n.childNodes.some((c) => c.tagName === config.tagNames.fetchBody && hasBinding(c))) {
                drawing.refuse(`a binding in a <${config.tagNames.fetchBody}>`);
            }
        }
        drawing.live(n, MAKERS[tag], tag === config.tagNames.infiniteScroll ? { content: () => drawing.contents(n) } : { parts: PARTS[tag] });
    },
    // (dist/index.esm.js, whose classes extend the page's HTMLElement: not the ones above, which are bundled here)
    async bootstrap() {
        (await import('./index.esm.js')).bootstrapFetch();
    },
};

export { fetchElements };
//# sourceMappingURL=server-lite.js.map
