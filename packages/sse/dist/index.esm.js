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
        sse: "wcs-sse",
    },
}, "[@wcstack/sse] bootstrapSse");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/sse","version":"5.7.0"};

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /io-core/reconnect-wait.ts by scripts/sync-io-core.mjs.
// Run `node scripts/sync-io-core.mjs` after editing the source.
// ===========================================================================
class ReconnectWait {
    _interval = 3000;
    _jitter = 0.5;
    _backoff = 1;
    _max = Infinity;
    // how many waits there were since the connection last opened (or the page was woken): the power of `backoff`
    _waits = 0;
    _timer = null;
    _run;
    constructor(run) {
        this._run = run;
    }
    get pending() {
        return this._timer !== null;
    }
    configure(options) {
        const { reconnectInterval, reconnectJitter: jitter, reconnectBackoff: backoff, maxReconnectInterval: max } = options;
        this._interval = reconnectInterval ?? 3000;
        // (a value out of range, NaN included, is the default)
        this._jitter = jitter !== undefined && jitter >= 0 ? Math.min(jitter, 1) : 0.5;
        this._backoff = backoff !== undefined && backoff >= 1 ? backoff : 1;
        this._max = max !== undefined && max > 0 ? max : Infinity;
        this._waits = 0;
    }
    /** The connection opened: the next outage starts from `reconnectInterval` again. */
    opened() {
        this._waits = 0;
    }
    start() {
        this.clear();
        const wait = Math.min(this._interval * this._backoff ** this._waits++, this._max);
        this._timer = setTimeout(this._end, wait * (1 + this._jitter * (2 * Math.random() - 1)));
        if (this._backoff > 1)
            this._listen("addEventListener");
    }
    clear() {
        if (this._timer === null)
            return;
        clearTimeout(this._timer);
        this._timer = null;
        if (this._backoff > 1)
            this._listen("removeEventListener");
    }
    _end = () => {
        this.clear();
        this._run();
    };
    _wake = () => {
        // (`online` in a tab in the background too: what it shows should be current when the person returns)
        if (navigator.onLine === false)
            return;
        this._waits = 0;
        this._end();
    };
    _shown = () => {
        if (document.visibilityState === "visible")
            this._wake();
    };
    // (a Core can run where there is no window or no document)
    _listen(method) {
        globalThis[method]?.("online", this._wake);
        globalThis.document?.[method]("visibilitychange", this._shown);
    }
}

/** Stable error codes for `<wcs-sse>`. */
const WCS_SSE_ERROR_CODE = {
    InvalidArgument: "invalid-argument",
    ConnectionError: "connection-error",
};
/** Map an SSE failure discriminator to `WcsIoErrorInfo` (`connection-transient` is recoverable). */
function deriveSseErrorInfo(kind, message) {
    if (kind === "invalid-argument") {
        return { code: WCS_SSE_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
    }
    if (kind === "connection-start") {
        return { code: WCS_SSE_ERROR_CODE.ConnectionError, phase: "start", recoverable: false, message };
    }
    if (kind === "connection-transient") {
        return { code: WCS_SSE_ERROR_CODE.ConnectionError, phase: "execute", recoverable: true, message };
    }
    return { code: WCS_SSE_ERROR_CODE.ConnectionError, phase: "execute", recoverable: false, message };
}

// EventSource readyState values. Hardcoded rather than read from the global
// EventSource so the Core does not require EventSource to exist at module load
// (happy-dom omits it; tests inject a mock).
const SSE_OPEN = 1;
const SSE_CLOSED$1 = 2;
class SseCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "message", event: "wcs-sse:message", semantics: "event" },
            { name: "connected", event: "wcs-sse:connected-changed", semantics: "state" },
            { name: "loading", event: "wcs-sse:loading-changed", semantics: "state" },
            { name: "error", event: "wcs-sse:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error` via an explicit `kind`
            // discriminator (invalid-argument / connection-error, split by phase +
            // recoverable). The existing `error` property/event are unchanged. Fires
            // wcs-sse:error-info-changed. No lane — SSE is a session/streaming monitor.
            { name: "errorInfo", event: "wcs-sse:error-info-changed", semantics: "state" },
            { name: "readyState", event: "wcs-sse:readystate-changed", semantics: "state" },
        ],
        commands: [
            { name: "connect" },
            { name: "close" },
        ],
    };
    _target;
    _es = null;
    _message = null;
    _connected = false;
    _loading = false;
    _error = null;
    _errorInfo = null;
    _readyState = SSE_CLOSED$1;
    _url = "";
    _withCredentials = false;
    _events = [];
    _raw = false;
    // end-data ("" = off): the raw `data` that ends the stream
    _endData = "";
    // stale-after (ms, 0 = off): the time of the last open / event, and the watchdog's timer
    _staleAfter = 0;
    _lastActivity = 0;
    _staleTimer = null;
    // auto-reconnect（<wcs-ws> と同じ名前・同じ意味）: ブラウザが諦めたストリーム（恒久エラー、
    // readyState CLOSED）だけを reconnectInterval ms 後に開き直す。ブラウザが自分で再接続する
    // 一過性の切断（CONNECTING）には手を出さない。回数は開き直しの試行ごとに数え、open で 0 に戻る。
    _autoReconnect = false;
    _maxReconnects = Infinity;
    _reconnectCount = 0;
    // 開き直しの url を試行のときに返す（null: connect() に渡された url）。Shell はそのときの url を渡す。
    _reconnectUrl = null;
    // Generation guard (§3.4): bumped by whatever ends the stream at hand — connect(), close(),
    // suspend(), dispose(), a stale stream reopened (all through _closeInternal). It tells a
    // step whether it is still the current one after each event it dispatches: a listener may
    // issue the next command there (async-io-node-guidelines.md §3.3, #953).
    // The shared arrow-function listeners (_onOpen/_onMessage/_onError)
    // capture the generation of the connection they belong to in _connGen; once
    // dispose() (or a superseding connect()) advances _gen, a still-attached
    // listener from a torn-down stream sees a stale _connGen and writes nothing.
    // A boolean flag is insufficient (dispose→observe would let stale work slip
    // through). Listeners are normally removed on close()/permanent-error, so this
    // guard backstops the dispose() path where teardown and a late native event
    // could otherwise race.
    _gen = 0;
    _connGen = 0;
    // SSR (§3.8): SSE has no synchronous probe to await — readiness is immediate.
    // The stream itself is opened on demand via connect(), not at observe() time.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). SSE is command-driven: the stream is opened by connect(),
    // not by observe(). observe() is therefore an idempotent no-op that resolves
    // once ready; dispose() invalidates in-flight listeners (_gen++) and tears the
    // stream down via close() — a pending auto-reconnect included.
    observe() {
        return this._ready;
    }
    dispose() {
        this._closeInternal();
    }
    get message() {
        return this._message;
    }
    get connected() {
        return this._connected;
    }
    get loading() {
        return this._loading;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-sse:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged. `recoverable=true` only for a transient
     * CONNECTING drop (the browser auto-reconnects).
     */
    get errorInfo() {
        return this._errorInfo;
    }
    get readyState() {
        return this._readyState;
    }
    // --- State setters with event dispatch ---
    _setMessage(message) {
        this._message = message;
        this._target.dispatchEvent(new CustomEvent("wcs-sse:message", {
            detail: message,
            bubbles: true,
        }));
    }
    // connected/loading/error/readyState are idempotent *status* (not events), so
    // they carry a same-value guard: native reconnection re-fires `error` while the
    // stream sits in CONNECTING, and without the guard each retry would re-emit an
    // unchanged connected=false / loading=true / readyState=CONNECTING. `message`
    // is deliberately NOT guarded (a received event is a distinct occurrence each
    // time). `error` uses reference identity — every real failure is a fresh Event,
    // so it still re-fires; only redundant null→null clears are suppressed.
    _setConnected(connected) {
        if (this._connected === connected)
            return;
        this._connected = connected;
        this._target.dispatchEvent(new CustomEvent("wcs-sse:connected-changed", {
            detail: connected,
            bubbles: true,
        }));
    }
    _setLoading(loading) {
        if (this._loading === loading)
            return;
        this._loading = loading;
        this._target.dispatchEvent(new CustomEvent("wcs-sse:loading-changed", {
            detail: loading,
            bubbles: true,
        }));
    }
    // `kind` is an explicit discriminator (passed only from the non-null call
    // sites) that classifies the failure into the errorInfo taxonomy without
    // reverse-engineering the mixed `Event | Error` shape — raw EventSource error
    // Events cannot be told apart from a fatal (CLOSED) vs transient (CONNECTING)
    // drop, so the caller supplies it. The clear path (`_setError(null)`) passes no
    // kind; errorInfo is cleared to null in lockstep.
    _setError(error, kind) {
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // kind discriminator (or null on clear). Fires before the `error` event so an
        // observer binding both sees the classification first, mirroring the io-node
        // family. Non-null errors always carry a kind (kind! is a type assertion, not
        // a runtime branch).
        this._commitErrorInfo(error === null ? null : deriveSseErrorInfo(kind, this._errorMessage(error)));
        // A listener of that event may have started the next run, which cleared both: `error` is told only while it
        // is still the element's, so a binding never keeps a failure the element no longer has
        // (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-sse:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (which already same-value-guards on the error
    // reference), so errorInfo transitions exactly when error does — no separate
    // guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-sse:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    // Extract a message for the errorInfo taxonomy. EventSource `error` Events carry
    // no message field, so they fall back to a stable literal; validation and
    // construction failures are Error/DOMException-like and expose `.message`.
    _errorMessage(error) {
        if (error instanceof Event)
            return "SSE connection error";
        return error.message;
    }
    _setReadyState(readyState) {
        if (this._readyState === readyState)
            return;
        this._readyState = readyState;
        this._target.dispatchEvent(new CustomEvent("wcs-sse:readystate-changed", {
            detail: readyState,
            bubbles: true,
        }));
    }
    // --- Public API ---
    /**
     * Open an SSE connection. Required `url`; `options` are evaluated once at the
     * time the EventSource is created.
     *
     * Idempotency / headless note: if already connected (CONNECTING/OPEN) to the
     * *same* url, a re-`connect()` is a no-op — including when `options`
     * (events/raw/withCredentials) differ. The guard keys on url only (see the
     * inline comment below), so to apply new options to a live stream a headless
     * caller must `close()` first, then `connect()` with the new options. After a
     * permanent failure (readyState CLOSED) the guard is bypassed and `connect()`
     * reconnects with the supplied options — a pending auto-reconnect is dropped and
     * its count starts again.
     */
    connect(url, options = {}) {
        // never-throw (§3.6): 引数バリデーション失敗は例外でなく error プロパティに流し、
        // no-op で戻る。command-token 経路からの呼び出しが例外で更新サイクルを壊さず、
        // 「公開メソッドは throw しない」契約に揃える。
        if (!url) {
            this._setError(new Error("url is required."), "invalid-argument");
            return;
        }
        // 同一 url で接続中(CONNECTING/OPEN)なら no-op。同じストリームへの再接続は churn
        // でしかなく（EventSource は再接続をネイティブに行う）、custom element の *upgrade*
        // 経路を吸収する：autoloader がマークアップ存在後にタグを定義すると、仕様により
        // 接続済み要素で attributeChangedCallback(isConnected===true) と connectedCallback
        // が両方発火し Shell が connect() を2回呼ぶ。このガードが無いと接続を1本開いて即破棄
        // する。CLOSED（恒久エラー後）は guard を外れて再接続できる。
        // ※ events/raw/withCredentials は observedAttributes 外で宣言的には変更できないため
        //   url 一致のみで判定する（broadcast の open() が name 一致で冪等化するのと同型）。
        // ※ 見るのは EventSource 自身の readyState: ブラウザが諦めた知らせ（error）の中では、この要素の
        //   readyState はまだ前の値で、そこからの再試行が no-op になっていた（#953）。
        if (this._es && this._url === url && this._es.readyState !== SSE_CLOSED$1) {
            return;
        }
        // 既存の接続をクローズ。その知らせを受けた側が次の connect() か close() を呼んだら、ここで終わる
        if (!this._closeInternal())
            return;
        this._url = url;
        this._withCredentials = options.withCredentials ?? false;
        this._events = options.events ?? [];
        this._raw = options.raw ?? false;
        this._endData = options.endData ?? "";
        this._staleAfter = options.staleAfter !== undefined && options.staleAfter > 0 ? options.staleAfter : 0;
        this._autoReconnect = options.autoReconnect ?? false;
        this._reconnectWait.configure(options);
        this._maxReconnects = options.maxReconnects ?? Infinity;
        this._reconnectUrl = options.reconnectUrl ?? null;
        this._reconnectCount = 0;
        this._doConnect();
    }
    close() {
        this._closeInternal();
    }
    /**
     * Closes like close() — `connected` / `loading` / `readyState` are published at once — and says
     * whether a stream was open, opening or about to reopen (auto-reconnect). The Shell uses it when
     * the page unloads or may enter the back/forward cache, and opens the stream again when the
     * document stays or comes back (<wcs-ws>'s core has the same method).
     */
    suspend() {
        const live = this._es !== null || this._reconnectWait.pending;
        this._closeInternal();
        return live;
    }
    // --- Internal ---
    _doConnect() {
        // 状態通知（_setLoading/_setError）は同期 dispatch するため、リスナが再入的に
        // connect(別url)/close() を呼ぶと this._es を差し替え得る。(1) EventSource 生成・リスナ登録を
        // *先に* 済ませて this._es を確定させ、(2) 確定後に状態通知を出す、という順序にする。通知の中で
        // 再入が起きても、その時点で外側は自分の es を確定済みなので、再入側の _closeInternal がそれを
        // 閉じ、外側は世代が進んだのを見て残りの通知を放棄する。
        const gen = this._gen;
        let es;
        try {
            es = this._withCredentials
                ? new EventSource(this._url, { withCredentials: true })
                : new EventSource(this._url);
        }
        catch (e) {
            // 生成失敗：dispatch はまだしていないので this._es 上書き競合は無い。前の接続は片付け済みで、
            // connected / loading / readyState はもう閉じた値になっている。
            // stream 未確立の構築失敗 → connection-error / start / recoverable=false
            // (EventSource が無いためブラウザの自動再接続は起きない)。
            this._setError(e, "connection-start");
            return;
        }
        this._es = es;
        // この接続の世代を確定（§3.4）。以降この es のリスナはこの世代に属する。close()/dispose()
        // などで _gen が進むと、この es のリスナは stale 判定になり状態を書かなくなる。
        this._connGen = gen;
        es.addEventListener("open", this._onOpen);
        es.addEventListener("message", this._onMessage);
        es.addEventListener("error", this._onError);
        // 名前付きイベント（`event:` フィールド）を購読し、すべて message に集約する。
        // SSE 仕様上、名前付きイベントも message と同じく MessageEvent として配送される
        // （data/lastEventId を持つ）ため _onMessage(event: MessageEvent) で受けて問題ない。
        // addEventListener のシグネチャ上 EventListener へのキャストが要るだけで実害はない。
        for (const name of this._events) {
            es.addEventListener(name, this._onMessage);
        }
        // ここから状態通知。各 dispatch のリスナが次の connect()/close() を呼んだら、以降の通知を
        // 放棄する（この es は、再入側の _closeInternal がリスナごと片付けている）。
        this._setLoading(true);
        if (gen !== this._gen)
            return;
        this._setError(null);
        if (gen !== this._gen)
            return;
        this._setReadyState(es.readyState);
    }
    _onOpen = () => {
        // §3.4: dispose() で世代が進んだ後に届いた stale イベントは無視する（torn-down
        // 要素への書き込み防止）。
        if (this._connGen !== this._gen)
            return;
        // 開いた: auto-reconnect の回数は数え直す（<wcs-ws> と同じ）
        this._reconnectCount = 0;
        this._reconnectWait.opened();
        this._lastActivity = Date.now();
        this._armStale();
        // 知らせを受けた側が閉じた・つなぎ直したら、残りはもうこの接続のことではない（続けると、
        // 閉じた後に connected=true を書いてしまう）。
        const gen = this._gen;
        this._setLoading(false);
        if (gen !== this._gen)
            return;
        this._setConnected(true);
        if (gen !== this._gen)
            return;
        this._setReadyState(SSE_OPEN);
        if (gen !== this._gen)
            return;
        // 接続確立時に error をクリアする。ネイティブ再接続（トランジェントエラー後）は
        // _doConnect を経由せず open が直接発火するため、ここでクリアしないと
        // connected=true のまま古い error Event が残り state に不整合が露出する。
        // same-value ガードにより、error が元々 null なら冗長な dispatch は起きない。
        this._setError(null);
    };
    _onMessage = (event) => {
        // §3.4: dispose() 後に届いた stale メッセージは破棄する。
        if (this._connGen !== this._gen)
            return;
        // 終端（end-data）: close() と同じに閉じ、message には流さない。閉じないと、送り終えて切れた接続を
        // ブラウザがつなぎ直し、サーバーは同じものを最初から送る（#833）
        if (this._endData !== "" && event.data === this._endData) {
            this._closeInternal();
            return;
        }
        this._lastActivity = Date.now();
        let data = event.data;
        // JSONの自動パース（raw 指定時はテキストのまま）
        if (!this._raw && typeof data === "string") {
            try {
                data = JSON.parse(data);
            }
            catch {
                // テキストのまま
            }
        }
        this._setMessage({
            event: event.type,
            data,
            // WcsSseMessage.lastEventId は非 null string 契約。実 MessageEvent では常に
            // string（無指定時は ""）だが、named-event 購読の `as EventListener` キャストで
            // 型保証を握り潰しているため、念のため ?? "" でフォールバックし契約を守る。
            lastEventId: event.lastEventId ?? "",
        });
    };
    _onError = (event) => {
        // §3.4: dispose() 後に届いた stale エラーは破棄する。
        if (this._connGen !== this._gen)
            return;
        // 発火元の EventSource をローカル退避してから dispatch する。_setError は
        // wcs-sse:error を同期 dispatch するため、リスナが再入的に close()/connect() を
        // 呼ぶと _closeInternal が this._es を null（または新インスタンス）に差し替え得る。
        // 退避しないと dispatch 後の readyState 参照が null 参照でクラッシュし、再入が
        // 確定させた状態を後続の setter が上書き・巻き戻す不整合も生む。
        const es = this._es;
        const state = es.readyState;
        // errorInfo の分類は先読みした state で決める。CLOSED＝恒久エラー
        // (connection-fatal / recoverable=false)、それ以外(CONNECTING)＝ブラウザが
        // 自動再接続中(connection-transient / recoverable=true)。this._setReadyState
        // より前に確定させるのは、_setError が同期 dispatch する error-info-changed が
        // 正しい recoverable を載せて流れるようにするため。
        this._setError(event, state === SSE_CLOSED$1 ? "connection-fatal" : "connection-transient");
        // 再入した close()/connect() で自分が無効化されたら、以降の状態更新は放棄する
        // （再入側が確定させた状態が正。broadcast の _onMessage が dispatch 後に
        // ライフサイクル参照を deref しないのと同等の堅牢性に揃える）。
        if (this._es !== es)
            return;
        // EventSource は CloseEvent を持たず、error が切断も兼ねる。
        // readyState で「再接続中(CONNECTING)」と「死亡(CLOSED)」を判別する。
        // 以下の setter も同期 dispatch する。そのリスナが close()/connect() を呼んだら、同じく
        // 以降を放棄する: 再入側の _closeInternal が片付け済みで、続けると再入した接続の状態を
        // 巻き戻し（loading など）、死んだ es と取り違えて新しい es の参照を捨て、close() の後に
        // auto-reconnect を予約してしまう。
        this._setReadyState(state);
        if (this._es !== es)
            return;
        this._setConnected(false);
        if (this._es !== es)
            return;
        // CLOSED ＝ ネイティブ再接続は行われない（恒久エラー）。
        // それ以外（CONNECTING）＝ ブラウザが自動再接続中なので loading を維持。
        this._setLoading(state !== SSE_CLOSED$1);
        if (this._es !== es)
            return;
        // 恒久エラー時は死んだ EventSource をリスナごと即時破棄する。次の connect()/close()
        // まで放置すると死んだインスタンスとリスナを保持し続けるため。状態は上で CLOSED に
        // 揃え済みなので _closeInternal は使わず（再 dispatch 不要）、参照だけ解放する。
        if (state === SSE_CLOSED$1) {
            // ここでは所有権ガードを通過済みのため this._es === es。
            this._removeListeners(es);
            this._es = null;
            // 見張るものは次の open まで無い
            this._clearStaleTimer();
            // ブラウザが諦めたストリーム: auto-reconnect なら開き直しを予約する。回数が尽きたら
            // 予約せず、最後の error が残る（<wcs-ws> と同じ）。
            if (this._autoReconnect && this._reconnectCount < this._maxReconnects) {
                this._reconnectWait.start();
            }
        }
    };
    // 開き直しは 1 本だけ、試行のときの url で（Shell はそのときの要素の url を渡す — state の getter が url を
    // 作るなら、更新したトークンはもう入っている）。url が空の試行は何もしない（数えず、次も予約しない）。
    // 世代を進めるもの（connect / close / dispose）は _closeInternal で待ちを外す。
    _reconnectWait = new ReconnectWait(() => {
        const url = this._reconnectUrl !== null ? this._reconnectUrl() : this._url;
        if (!url)
            return;
        this._reconnectCount++;
        this._url = url;
        this._doConnect();
    });
    // this._events は、次の connect() が今の接続を片付けた後にだけ差し替わるので、いつも es の登録時のもの。
    _removeListeners(es) {
        es.removeEventListener("open", this._onOpen);
        es.removeEventListener("message", this._onMessage);
        es.removeEventListener("error", this._onError);
        for (const name of this._events) {
            es.removeEventListener(name, this._onMessage);
        }
    }
    // stale-after の見張り。開いている間、最後の open / イベントから staleAfter ms 何も届かなければ、
    // 接続は失われたとみなして開き直す（docs/seam-apps.md、shift-desk: 閉じられずに死んだ接続 —
    // スリープ・NAT・proxy — に EventSource は気づかず OPEN のまま、ページは "Live" と言い続けた）。
    // タイマーは 1 本だけ持ち、満了のたびに最後の活動からの残りで張り直す（イベントごとに張り直さない）。
    _armStale() {
        if (this._staleAfter === 0 || this._staleTimer !== null)
            return;
        this._staleTimer = setTimeout(this._checkStale, this._staleAfter);
    }
    _checkStale = () => {
        this._staleTimer = null;
        // 開いていない（ネイティブの再接続中・閉じた）間は見張らない — 次の open が張り直す
        if (this._es === null || this._readyState !== SSE_OPEN)
            return;
        const idle = Date.now() - this._lastActivity;
        if (idle < this._staleAfter) {
            this._staleTimer = setTimeout(this._checkStale, this._staleAfter - idle);
            return;
        }
        // 失われたとみなす: 閉じて（connected / readyState を知らせる）同じ url で開き直し、理由を
        // error に残す（回復できるもの。次の open が消す）。位置は url（`since=`）か、サーバーが最初に
        // 送る `id:` で伝える — 新しい EventSource は Last-Event-ID を送らない。
        const lost = new Error(`No event for ${this._staleAfter} ms: the stream is treated as lost and reopened.`);
        if (!this._closeInternal())
            return;
        const gen = this._gen;
        this._doConnect();
        if (gen === this._gen && this._es !== null)
            this._setError(lost, "connection-transient");
    };
    _clearStaleTimer() {
        if (this._staleTimer !== null) {
            clearTimeout(this._staleTimer);
            this._staleTimer = null;
        }
    }
    // Ends the stream at hand and publishes the end. Returns false when a listener of one of the
    // events issued the next command: that one has published the rest, and the caller stops.
    _closeInternal() {
        const gen = ++this._gen;
        this._clearStaleTimer();
        this._reconnectWait.clear();
        if (this._es) {
            this._removeListeners(this._es);
            this._es.close();
            this._es = null;
        }
        // EventSource.close() はイベントを発火しないため状態を手動でリセット。
        // 各 setter が same-value ガードを持つので、冗長な dispatch は起きない。
        this._setConnected(false);
        if (gen !== this._gen)
            return false;
        this._setLoading(false);
        if (gen !== this._gen)
            return false;
        this._setReadyState(SSE_CLOSED$1);
        return gen === this._gen;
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
 * A boolean attribute, present while `value` is truthy (`null` and `false` remove it);
 * `undefined` restores the attribute the element started with.
 */
function reflectBooleanAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value ? "" : null);
}

// beforeunload で閉じた後、pagehide が来ないままこれだけ経ったら、文書は残ったとみなして開き直す
// （離脱の確認で「留まる」、ダウンロードだったリンク、mailto: のリンク）。
const UNLOAD_REOPEN_DELAY = 1000;
// beforeunload の後、これだけの間に navigate が来たら「beforeunload が先に来るブラウザ」とみなす（WebKit では
// 同じタスクの中で続く。規格どおりのブラウザでは navigate が先で、beforeunload の後には来ない）
const EARLY_UNLOAD_WINDOW = 50;
const pageOrders = new WeakMap();
const pageNavigation = () => globalThis.navigation;
const pageOrder = () => {
    const n = pageNavigation();
    if (n === undefined)
        return undefined;
    let o = pageOrders.get(n);
    if (o === undefined)
        pageOrders.set(n, o = { early: false, before: -Infinity, navigate: -Infinity });
    return o;
};
// WebKit（Safari、iOS のブラウザ）か。beforeunload が navigate より先に来るのは WebKit だけで、それは最初の
// beforeunload の時点では観察できない（navigate がまだ来ていない）ので、ここだけは名前で見分ける。待つのは WebKit
// だけでよい: Firefox は待つと、まれにメッセージを出す（_onBeforeUnload）
const isWebKit = () => /^Apple/.test(navigator.vendor);
// EventSource.CLOSED（Core と同じく、モジュールの読み込み時に EventSource を要らない）
const SSE_CLOSED = 2;
class WcsSse extends HTMLElement {
    // SSR (§4.1/§4.4): wc-bindable アダプタはこのフラグを見て connectedCallbackPromise を
    // 待ってからスナップショットを取る。SSE には同期接続しか無いが、骨格を全 IO ノードで
    // 揃えるため observe() の戻り（即解決）を connectedCallbackPromise として公開する。
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...SseCore.wcBindable,
        properties: [
            ...SseCore.wcBindable.properties,
            { name: "trigger", event: "wcs-sse:trigger-changed", semantics: "state" },
        ],
        inputs: [
            { name: "url", attribute: "url" },
            { name: "withCredentials", attribute: "with-credentials" },
            { name: "events", attribute: "events" },
            { name: "raw", attribute: "raw" },
            { name: "endData", attribute: "end-data" },
            { name: "autoReconnect", attribute: "auto-reconnect" },
            { name: "reconnectInterval", attribute: "reconnect-interval" },
            { name: "reconnectJitter", attribute: "reconnect-jitter" },
            { name: "reconnectBackoff", attribute: "reconnect-backoff" },
            { name: "maxReconnectInterval", attribute: "max-reconnect-interval" },
            { name: "maxReconnects", attribute: "max-reconnects" },
            { name: "staleAfter", attribute: "stale-after" },
            { name: "manual", attribute: "manual" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
        ],
        // Core の commands をそのまま継承（単一情報源）。<wcs-broadcast>/<wcs-worker> と
        // 同型。spread でも継承されるが、Core に command 追加時の追従漏れを防ぐため明示参照する。
        commands: SseCore.wcBindable.commands,
    };
    // 接続を張り直す価値があるのは url 変更のみ。with-credentials/events/raw/end-data/manual と
    // auto-reconnect/reconnect-interval/max-reconnects/stale-after は
    // 「初回接続時に評価される接続オプション」であり、observedAttributes に含めない＝
    // 後から属性を変えても既存接続には反映されない（再接続したい場合は close()→connect()）。
    static get observedAttributes() { return ["url"]; }
    _core;
    _trigger = false;
    _connectedCallbackPromise = Promise.resolve();
    // _scheduleConnect のマイクロタスクが待っている間 true
    _connectPending = false;
    _internals = null;
    // ページが離れるとき（_onBeforeUnload ほか）: beforeunload で閉じたストリームを、文書が残れば開き直す
    // 間 true。その期限のタイマー。pagehide で閉じ、persisted の pageshow で開き直す間 true
    _closedForUnload = false;
    _reopenTimer = null;
    // a beforeunload in a document whose order is not known yet: the close waits for the next task (_onBeforeUnload)
    _closeTimer = null;
    _reopenOnShow = false;
    // beforeunload を聞いている間 true（_syncUnloadListener）
    _unloadListening = false;
    constructor() {
        super();
        this._core = new SseCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-sse:connected-changed": (d) => ({ connected: d === true }),
            "wcs-sse:loading-changed": (d) => ({ loading: d === true }),
            "wcs-sse:error": (d) => ({ error: d != null }),
        });
        // ストリームが開く・閉じるたびに、beforeunload を聞くかどうかを合わせる
        this.addEventListener("wcs-sse:readystate-changed", this._syncUnloadListener);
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
    // setter は null / undefined を setAttribute に文字列化させない（"undefined" の url は
    // attributeChangedCallback が EventSource を /undefined へ張ってしまう）。`null` は属性を
    // 外して既定値へ、`undefined` は要素が最初に持っていた属性へ戻す（wc-bindable producer
    // guidance P1。@wcstack/state、React 19、直接の代入は undefined を書く）。
    get url() {
        return this.getAttribute("url") || "";
    }
    set url(value) {
        reflectAttribute(this, "url", value);
    }
    get withCredentials() {
        return this.hasAttribute("with-credentials");
    }
    set withCredentials(value) {
        reflectBooleanAttribute(this, "with-credentials", value);
    }
    // Shell の events は CSV 文字列（DOM 属性そのまま）。connect() で split して
    // SseCore.connect の string[] options.events に変換する（Core 側は配列）。
    get events() {
        return this.getAttribute("events") || "";
    }
    set events(value) {
        reflectAttribute(this, "events", value);
    }
    get raw() {
        return this.hasAttribute("raw");
    }
    set raw(value) {
        reflectBooleanAttribute(this, "raw", value);
    }
    // この文字列を data に持つイベントが来たら、ストリームは終わり: close() と同じに閉じる（空・未指定は見ない）。
    // JSON として読む前の、届いたままの文字列と比べる。接続オプションの 1 つで、接続するときに読む。
    get endData() {
        return this.getAttribute("end-data") || "";
    }
    set endData(value) {
        reflectAttribute(this, "end-data", value);
    }
    // auto-reconnect / reconnect-interval / max-reconnects は <wcs-ws> と同じ名前・同じ解釈
    // （既定 false / 3000 / Infinity、数でない値は既定）。接続オプションで、接続するときに読む。
    // 開き直すのはブラウザが諦めたストリーム（恒久エラー）だけ。
    get autoReconnect() {
        return this.hasAttribute("auto-reconnect");
    }
    set autoReconnect(value) {
        reflectBooleanAttribute(this, "auto-reconnect", value);
    }
    get reconnectInterval() {
        const attr = this.getAttribute("reconnect-interval");
        const parsed = attr ? parseInt(attr, 10) : 3000;
        return Number.isNaN(parsed) ? 3000 : parsed;
    }
    set reconnectInterval(value) {
        reflectAttribute(this, "reconnect-interval", value);
    }
    // reconnect-jitter: the share of reconnect-interval the wait varies by (0 – 1, default 0.5; 0 for an exact wait)
    get reconnectJitter() {
        const attr = this.getAttribute("reconnect-jitter");
        const parsed = attr ? Number(attr) : 0.5;
        return Number.isNaN(parsed) ? 0.5 : parsed;
    }
    set reconnectJitter(value) {
        reflectAttribute(this, "reconnect-jitter", value);
    }
    // reconnect-backoff: what each further wait is multiplied by (1 or more, default 1: a fixed interval), up to
    // max-reconnect-interval ms (default: none)
    get reconnectBackoff() {
        const parsed = Number(this.getAttribute("reconnect-backoff"));
        return parsed >= 1 ? parsed : 1;
    }
    set reconnectBackoff(value) {
        reflectAttribute(this, "reconnect-backoff", value);
    }
    get maxReconnectInterval() {
        const parsed = Number(this.getAttribute("max-reconnect-interval"));
        return parsed > 0 ? parsed : Infinity;
    }
    set maxReconnectInterval(value) {
        reflectAttribute(this, "max-reconnect-interval", value);
    }
    get maxReconnects() {
        const attr = this.getAttribute("max-reconnects");
        const parsed = attr ? parseInt(attr, 10) : Infinity;
        return Number.isNaN(parsed) ? Infinity : parsed;
    }
    set maxReconnects(value) {
        reflectAttribute(this, "max-reconnects", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    // 何も届かない時間（ms）がこれを超えた開いているストリームを、失われたとみなして開き直す
    // （0・未指定・数でない値は見張らない）。接続オプションの 1 つで、接続するときに読む。
    get staleAfter() {
        const parsed = Number(this.getAttribute("stale-after"));
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    set staleAfter(value) {
        reflectAttribute(this, "stale-after", value);
    }
    // --- Core delegated getters ---
    get message() {
        return this._core.message;
    }
    get connected() {
        return this._core.connected;
    }
    get loading() {
        return this._core.loading;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    get readyState() {
        return this._core.readyState;
    }
    // --- Command properties ---
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        const v = !!value;
        if (v) {
            this._trigger = true;
            // try/finally で connect() が将来例外を投げても _trigger 固着を防ぎ、
            // auto-reset と完了通知（wcs-sse:trigger-changed）を必ず実行する。
            try {
                this.connect();
            }
            finally {
                this._trigger = false;
                this.dispatchEvent(new CustomEvent("wcs-sse:trigger-changed", {
                    detail: false,
                    bubbles: true,
                }));
            }
        }
    }
    // --- Public methods ---
    connect() {
        // 明示の connect（trigger も）と close は、待っている接続時の判断を引き取る
        this._connectPending = false;
        // ページが離れるときに閉じた後の開き直しも引き取る
        this._cancelReopen();
        // Shell は宣言的サーフェス：url 未設定での connect()/trigger は静かに no-op する
        // （SseCore.connect("") は programmatic 誤用向けに throw するが、state 配線で trigger
        // が url より先に立っただけで例外が更新サイクルを壊すのは避ける。broadcast の
        // Broadcast.open() が `if (this.name)` でガードするのと同型）。
        if (!this.url) {
            return;
        }
        const events = this.events
            ? this.events.split(",").map(e => e.trim()).filter(Boolean)
            : undefined;
        this._core.connect(this.url, {
            withCredentials: this.withCredentials,
            events,
            raw: this.raw,
            endData: this.endData,
            staleAfter: this.staleAfter,
            autoReconnect: this.autoReconnect,
            reconnectInterval: this.reconnectInterval,
            reconnectJitter: this.reconnectJitter,
            reconnectBackoff: this.reconnectBackoff,
            maxReconnectInterval: this.maxReconnectInterval,
            maxReconnects: this.maxReconnects,
            // 開き直しは試行のときの url で（state の getter が url を作るなら、更新したトークンが入っている）。
            // 空なら何もしない。
            reconnectUrl: this._currentUrl,
        });
    }
    _currentUrl = () => this.url;
    close() {
        this._connectPending = false;
        // ページが閉じたものは、ページが開くまで閉じたまま（離れるときの開き直しも、bfcache からの復元でも開かない）
        this._cancelReopen();
        this._reopenOnShow = false;
        this._core.close();
    }
    // --- Lifecycle ---
    attributeChangedCallback(name, _oldValue, _newValue) {
        // url の変化は、空になる（null・""・属性の除去）のも含めてマイクロタスクで判断する。空の url は
        // ストリームを閉じる — 4.25 までは何もせず、サインアウトしたタブが前の利用者のイベントを受け続けた
        // （docs/seam-apps.md、lending-desk）。manual でも閉じる: 閉じることは接続ではない。
        if (name === "url" && this.isConnected) {
            this._scheduleConnect();
        }
    }
    // 接続の判断はマイクロタスクで、そのときの url / manual で 1 回だけ行う
    // （timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、新しいルートの
    // params から state が url を書くのはマイクロタスク — その場で接続すると前の url を使う
    // （docs/seam-apps.md、shift-desk）。間の url の変化もここへまとまる: 空にして同じタスクで
    // 書き戻した url は、閉じも開き直しもしない（同じ url の開いているストリームへの connect() は何もしない）。
    _scheduleConnect() {
        if (this._connectPending)
            return;
        this._connectPending = true;
        queueMicrotask(() => {
            if (!this._connectPending)
                return; // an explicit command took the decision meanwhile
            this._connectPending = false;
            if (!this.isConnected)
                return;
            if (!this.url)
                this.close();
            else if (!this.manual)
                this.connect();
        });
    }
    // --- The page leaving (timing-and-firing-contract §30) ---
    //
    // Firefox は、全体の遷移が始まるときに開いている EventSource ごとに「<url> への接続は、ページの読み込み中に
    // 中断されました。」をコンソールに出す。pagehide では遅く、beforeunload で閉じれば出ない。けれども WebKit は
    // Navigation API で横取りされた同じ文書の中の遷移（@wcstack/router の <wcs-link>、ガードのリダイレクト、
    // navigateUrl）でも beforeunload を出し、そこで閉じたストリームは閉じたままになった — ライブの更新が止まる
    // （docs/seam-apps.md、lending-desk）。だから要素が自分で: beforeunload で閉じ（connected は false になる）、
    // 文書が残れば開き直す — 同じ文書の遷移が確定した（navigation の currententrychange）か、pagehide が来ないまま
    // UNLOAD_REOPEN_DELAY ms 経った（「留まる」と答えた確認、ダウンロードだったリンク）。pagehide では閉じたまま、
    // persisted の pageshow（bfcache からの復元）で、閉じる前に開いていたなら開き直す（<wcs-ws> と同じ）。
    // 開き直すのは、要素がこうして自分で閉じたものだけ。そのときの url で（空なら開かない）。ページの close()、
    // connect() / trigger、url の変化がこの開き直しを引き取る。リスナは接続している間だけ、beforeunload は
    // さらに閉じるもの（開いている・開こうとしているストリーム）か開き直すものがある間だけ — リスナがあるだけで
    // ページを back/forward cache から外すブラウザがある（router の leaveConfirm と同じ）。auto-reconnect を待つ
    // 間は閉じるものが無い: 待っている開き直しはそのまま（同じ文書の遷移で WebKit が出しても、それで足りる）。
    //
    // 4.30 から: WebKit は beforeunload を navigate より先に出す（規格の順は navigate が先）。その順を一度見た文書
    // では、beforeunload で閉じるのをやめる — リンクの遷移のたびに閉じて開き直し、その間にサーバが送ったものを
    // 落としていた（docs/seam-apps.md、street-reports）。そこで閉じるのは pagehide（WebKit は Firefox の
    // メッセージを出さない）。
    //
    // 4.32 から: 順がまだ分からない文書で、直前に navigate の無い beforeunload は、閉じるのを次のタスクまで待つ。
    // WebKit の navigate は同じタスクの中で続くので、最初のリンクでも閉じない（4.31 までは閉じて開き直し、その
    // 間にサーバが送ったものを落としていた — v4-direction §5.28）。直前に navigate があれば規格の順（ページが
    // 離れる）なのですぐ閉じる。
    //
    // 5.0 から: 待つのは WebKit だけ（isWebKit）。ほかのブラウザの beforeunload は、navigate が無くても（アドレスバー、
    // タブを閉じる）ページが離れる知らせなので、すぐ閉じる。次のタスクまで待つと、Firefox が先に接続を中断して
    // メッセージを出すことがまれにあった（CI の lending-desk、2026-12-24）。
    _onBeforeUnload = () => {
        // (a document where beforeunload comes before navigate: it does not mean the page goes — pagehide closes)
        const order = pageOrder();
        if (order !== undefined && isWebKit()) {
            if (order.early)
                return;
            const now = performance.now();
            if (now - order.navigate >= EARLY_UNLOAD_WINDOW) {
                // (no navigate just before: the order is not known yet. The browser sends its navigate in this same task, and
                // then the document may stay — so the close waits for the next task, and does not happen if it came)
                order.before = now;
                if (this._closeTimer === null)
                    this._closeTimer = setTimeout(this._closeAfterBeforeUnload, 0);
                return;
            }
            order.before = -Infinity;
        }
        this._closeForUnload();
    };
    _closeAfterBeforeUnload = () => {
        this._closeTimer = null;
        if (pageOrder()?.early !== true)
            this._closeForUnload();
    };
    _closeForUnload() {
        // (it listens only while there is a stream to close or one it closed: a second beforeunload while it is
        // closed — a guard's redirect in WebKit — keeps it closed and waits again)
        this._closedForUnload = true;
        this._core.suspend();
        this._clearReopenTimer();
        this._reopenTimer = setTimeout(this._reopenAfterUnload, UNLOAD_REOPEN_DELAY);
    }
    _syncUnloadListener = () => {
        const want = this.isConnected && pageOrder()?.early !== true && (this._core.readyState !== SSE_CLOSED || this._closedForUnload);
        if (want === this._unloadListening)
            return;
        this._unloadListening = want;
        if (want)
            window.addEventListener("beforeunload", this._onBeforeUnload);
        else
            window.removeEventListener("beforeunload", this._onBeforeUnload);
    };
    // A same-document navigation committed: the document stays. Opened in a microtask, so a url the
    // navigation makes the page write (a route's params) is the one opened.
    _onSameDocumentNavigation = () => {
        if (this._closedForUnload)
            queueMicrotask(this._reopenAfterUnload);
    };
    // A navigate event right after a beforeunload: this browser asks before it knows whether the document stays.
    _onNavigate = () => {
        const order = pageOrder();
        order.navigate = performance.now();
        if (order.navigate - order.before < EARLY_UNLOAD_WINDOW)
            order.early = true;
    };
    _reopenAfterUnload = () => {
        // (connect() clears the flag and the timer; nothing to do when something took the reopen meanwhile)
        if (this._closedForUnload)
            this.connect();
    };
    _onPageHide = (event) => {
        const live = this._core.suspend() || this._closedForUnload;
        this._cancelReopen();
        // the document goes away (or into the back/forward cache): it stays closed until it comes back
        this._reopenOnShow = live && event.persisted;
    };
    _onPageShow = (event) => {
        if (!event.persisted || !this._reopenOnShow)
            return;
        this._reopenOnShow = false;
        // (with no url now, connect() does nothing)
        this.connect();
    };
    _cancelReopen() {
        this._closedForUnload = false;
        this._clearReopenTimer();
        if (this._closeTimer !== null) {
            clearTimeout(this._closeTimer);
            this._closeTimer = null;
        }
        this._syncUnloadListener();
    }
    _clearReopenTimer() {
        if (this._reopenTimer !== null) {
            clearTimeout(this._reopenTimer);
            this._reopenTimer = null;
        }
    }
    _listenToPage(on) {
        const method = on ? "addEventListener" : "removeEventListener";
        window[method]("pagehide", this._onPageHide);
        window[method]("pageshow", this._onPageShow);
        // the Navigation API, where the browser has it
        const navigation = pageNavigation();
        navigation?.[method]("currententrychange", this._onSameDocumentNavigation);
        navigation?.[method]("navigate", this._onNavigate);
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        // §4.4: observe() の戻り（即解決の ready）を connectedCallbackPromise として保持。
        // SSE は command-driven なので observe() 自体は監視を張らず、実際の接続は
        // _scheduleConnect が行う（観測 surface の確立だけを SSR 契約として公開する）。
        this._connectedCallbackPromise = this._core.observe();
        this._listenToPage(true);
        this._scheduleConnect();
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._listenToPage(false);
        // (isConnected is false now: this stops listening to beforeunload too)
        this._cancelReopen();
        this._reopenOnShow = false;
        // §3.5/§4.4: dispose() は _gen を進めて進行中リスナを無効化しつつ接続を閉じる
        // （待っている auto-reconnect のタイマーも外す）。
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
        [config.tagNames.sse, WcsSse],
    ]);
}

function bootstrapSse(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { SseCore, WCS_SSE_ERROR_CODE, WcsSse, bootstrapSse, getConfig };
//# sourceMappingURL=index.esm.js.map
