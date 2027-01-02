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
    triggerAttribute: "data-wstarget",
    tagNames: {
        ws: "wcs-ws",
    },
}, "[@wcstack/websocket] bootstrapWebSocket");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/websocket","version":"5.7.0"};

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

/** Stable error codes for `<wcs-ws>`. */
const WCS_WEBSOCKET_ERROR_CODE = {
    InvalidArgument: "invalid-argument",
    InvalidState: "invalid-state",
    ConnectionError: "connection-error",
};
/** Map a WebSocket error and caller-supplied code discriminator to `WcsIoErrorInfo`. */
function deriveWebSocketErrorInfo(error, code) {
    const raw = error.message;
    const message = typeof raw === "string" ? raw : "WebSocket connection error";
    if (code === WCS_WEBSOCKET_ERROR_CODE.InvalidArgument) {
        return { code: WCS_WEBSOCKET_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
    }
    if (code === WCS_WEBSOCKET_ERROR_CODE.InvalidState) {
        return { code: WCS_WEBSOCKET_ERROR_CODE.InvalidState, phase: "execute", recoverable: false, message };
    }
    return { code: WCS_WEBSOCKET_ERROR_CODE.ConnectionError, phase: "execute", recoverable: true, message };
}

// WebSocket readyState values. Hardcoded rather than read from the global
// WebSocket so the Core does not require WebSocket to exist at module load
// (referencing `WebSocket.CLOSED` in a field initializer evaluates at class
// definition time; tests inject a mock). Mirrors SseCore's SSE_CLOSED.
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const WS_CLOSED$1 = 3;
// A connection the element closed itself, as `closeInfo` tells it: 1000 unless close() was given a code.
const ownClose = (code = 1000, reason = "") => ({ code, reason, wasClean: true });
// `reconnectOn` as [from, to] ranges; null (every code but 1000) when it names none.
const closeCodes = (list = "") => {
    const ranges = [...list.matchAll(/(?<![^\s,])(\d{4})(?:-(\d{4}))?(?![^\s,])/g)].map(([, from, to]) => [Number(from), Number(to ?? from)]);
    return ranges.length > 0 ? ranges : null;
};
class WebSocketCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "message", event: "wcs-ws:message", semantics: "event" },
            { name: "connected", event: "wcs-ws:connected-changed", semantics: "state" },
            { name: "loading", event: "wcs-ws:loading-changed", semantics: "state" },
            { name: "error", event: "wcs-ws:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error` (invalid-argument / invalid-state
            // / connection-error); the existing `error` property/event are unchanged. Fires
            // wcs-ws:error-info-changed. No lane — WebSocket is a persistent session/monitor
            // node, not a competing operation.
            { name: "errorInfo", event: "wcs-ws:error-info-changed", semantics: "state" },
            { name: "readyState", event: "wcs-ws:readystate-changed", semantics: "state" },
            // How the last connection ended ({ code, reason, wasClean }), or null before one has (#855). Told before
            // `connected` turns false, and kept while the next connection opens.
            { name: "closeInfo", event: "wcs-ws:close-info-changed", semantics: "state" },
        ],
        // `requires` (wc-bindable 0.11, a declaration — stable in 1.0): the members whose value must be truthy for the command
        // to be carried out. `send` while not connected is refused (`[wcs/command-not-ready]`: the message is lost). A binder
        // makes the call whatever it names (@wcstack/state does); the hint is for tooling and diagnostics.
        commands: [
            { name: "connect" },
            { name: "send", requires: ["connected"] },
            { name: "close" },
        ],
    };
    _target;
    _ws = null;
    _message = null;
    _connected = false;
    _loading = false;
    _error = null;
    _errorInfo = null;
    _readyState = WS_CLOSED$1;
    _closeInfo = null;
    // What close() asked of the socket at hand, whose close event is still to come
    _asked = null;
    // 自動再接続
    _autoReconnect = false;
    _reconnectOn = null;
    _maxReconnects = Infinity;
    _reconnectCount = 0;
    // start() はいつも今の世代の接続から呼ばれ、世代を進めるもの（connect・close・dispose）は待ちを外す
    _reconnectWait = new ReconnectWait(() => {
        this._reconnectCount++;
        this._doConnect((this._attempt = {}));
    });
    _url = "";
    _protocols = undefined;
    _binaryType = "blob";
    _intentionalClose = false;
    // stale-after (ms, 0 = off): the time of the last open / message, and the watchdog's timer
    _staleAfter = 0;
    _lastActivity = 0;
    _staleTimer = null;
    // Generation guard (§3.4): bumped on dispose() and at every connect(). A socket
    // event (open/message/error/close) or a scheduled reconnect that fires after
    // dispose / a superseding connect() carries a stale `gen` and MUST NOT write
    // state onto a torn-down element. A boolean flag is insufficient (dispose→observe
    // would let stale work slip through).
    _gen = 0;
    // Generation captured when the current socket was opened. The shared socket
    // event handlers compare it against _gen to drop events from a superseded /
    // disposed connection.
    _socketGen = 0;
    // The connect in progress, from its first event until its socket exists. Its events are
    // synchronous: a listener that calls connect() replaces it, one that calls close() or
    // dispose() clears it, and the connect stops there instead of opening a socket nobody
    // asked for any more (#952).
    _attempt = null;
    // SSR (§3.8): WebSocket is command-driven with no asynchronous probe to await,
    // so readiness is immediate.
    _ready = Promise.resolve();
    /**
     * Whether `[wcs/command-not-ready]` was said in this outage: a `send()` refused because the
     * element is not ready loses what it carried, and `error` alone told only a page that binds it.
     * Said once per outage (docs/v4-direction-2026-10.md, the I/O command policy): the socket opening
     * resets it. Once per element was once per page life — a route puts the same element back on
     * every entry, so the next outage's lost message went unsaid (docs/seam-apps.md, shift-desk).
     */
    _toldNotReady = false;
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). WebSocket connections are command-driven (connect()), so
    // observe() is an idempotent no-op that resolves once ready; the Shell's
    // connectedCallback does not auto-establish a subscription here. dispose()
    // invalidates any in-flight socket / pending reconnect and closes the socket.
    observe() {
        return this._ready;
    }
    dispose() {
        this._end(false);
    }
    /**
     * Closes like dispose() — the end is published at once — and says whether a connection was
     * open, opening or about to reopen (auto-reconnect). The Shell uses it when the page may enter
     * the back/forward cache, and reconnects on the way back.
     */
    suspend() {
        const live = this._ws !== null || this._reconnectWait.pending;
        // A socket still connecting is closed at once here, not when it opens (see _stop): a page
        // with a WebSocket in use is not put in the back/forward cache, and a page about to be
        // frozen runs no listener that would close it later. Chromium's warning is the price.
        this._end(true);
        return live;
    }
    _end(abortConnecting) {
        const closed = this._untold();
        this._gen++;
        this._stop(undefined, undefined, abortConnecting);
        // The socket's close event is dropped as stale (the generation moved) or, for a socket
        // still connecting, never reaches the core (it is let go), so the
        // connection's end is published here (timing-and-firing-contract §22): a route the
        // element leaves keeps its nodes — bindings included — for the next entry, and
        // state would keep showing a connection that is gone.
        this._publishClosed(closed);
    }
    // The end of the socket at hand, when the element ends it without waiting for its close event: null when there is
    // none, or when it was told already (a disposed socket stays here until its event comes).
    _untold() {
        return this._ws !== null && this._socketGen === this._gen ? this._asked ?? ownClose() : null;
    }
    // Stops when a listener of one of the events connects again: the rest would write the old
    // connection's end over the new one's state (#952). Returns whether it told all of them.
    _publishClosed(closed) {
        const gen = this._gen;
        if (closed !== null)
            this._setCloseInfo(closed);
        if (gen !== this._gen)
            return false;
        this._setConnected(false);
        if (gen !== this._gen)
            return false;
        this._setLoading(false);
        if (gen !== this._gen)
            return false;
        this._setReadyState(WS_CLOSED$1);
        return gen === this._gen;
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
     * `wcs-ws:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    get readyState() {
        return this._readyState;
    }
    /**
     * How the last connection ended (`{ code, reason, wasClean }`), or null before one has. `code` is the close event's:
     * 1006 for a connection that was lost or never opened, the server's own (4000 – 4999) where it says why. A
     * connection the element closed itself is told too: `close()` as 1000 or the code it was given, `staleAfter` as 4000
     * `"stale"`. Kept while the next connection opens.
     */
    get closeInfo() {
        return this._closeInfo;
    }
    // --- State setters with event dispatch ---
    _setMessage(message) {
        this._message = message;
        this._target.dispatchEvent(new CustomEvent("wcs-ws:message", {
            detail: message,
            bubbles: true,
        }));
    }
    _setConnected(connected) {
        this._connected = connected;
        this._target.dispatchEvent(new CustomEvent("wcs-ws:connected-changed", {
            detail: connected,
            bubbles: true,
        }));
    }
    _setLoading(loading) {
        this._loading = loading;
        this._target.dispatchEvent(new CustomEvent("wcs-ws:loading-changed", {
            detail: loading,
            bubbles: true,
        }));
    }
    // `code` is an explicit taxonomy discriminator (WCS_WEBSOCKET_ERROR_CODE), passed
    // only from the non-null failure call sites. It stays out of the public `error`
    // shape and is used solely to classify errorInfo without reverse-engineering the
    // heterogeneous `error` values (synthetic {message} / caught Error / raw Event).
    // The clear path passes null and no code.
    _setError(error, code) {
        // Same-value guard (async-io-node-guidelines.md §3.3). `error` is state-ish,
        // so suppressing redundant null→null dispatches (every connect/send start
        // clears a usually-already-null error) avoids a spurious wcs-ws:error per
        // successful operation. Reference identity is sufficient: each failure builds
        // a fresh object (or the platform's own error Event), and the clear path
        // always passes null.
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // explicit `code` (or null on clear). Fires before the `error` event so an
        // observer binding both sees the classification first, mirroring the io-node
        // family. Every non-null error carries a code (the clear path is the only
        // caller without one, and it is short-circuited here), so `code!` holds.
        this._commitErrorInfo(error === null ? null : deriveWebSocketErrorInfo(error, code));
        // A listener of that event may have moved on (a `connect()` on `errorInfo.recoverable` clears both):
        // `error` is told only while it is still the element's, so a binding never keeps a failure the element
        // no longer has (#952, async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-ws:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (which already same-value-guards on the error
    // reference), so errorInfo transitions exactly when error does — no separate
    // guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-ws:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    _setReadyState(readyState) {
        this._readyState = readyState;
        this._target.dispatchEvent(new CustomEvent("wcs-ws:readystate-changed", {
            detail: readyState,
            bubbles: true,
        }));
    }
    // Not same-value guarded: each close is an occurrence of its own, with an object of its own.
    _setCloseInfo(info) {
        this._closeInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-ws:close-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    // --- Public API ---
    connect(url, options = {}) {
        // never-throw (§3.6): 引数バリデーション失敗は例外ではなく error プロパティに
        // 流し、サニタイズ値(なにもしない)を返す。command-token 経路（set trigger →
        // connect()）からの呼び出しが state 更新サイクルを壊さないようにする。
        if (!url) {
            this._setError({ message: "url is required." }, WCS_WEBSOCKET_ERROR_CODE.InvalidArgument);
            return;
        }
        // 新しい接続を開始するため世代を更新し、進行中のソケット/再接続を無効化する。
        const closed = this._untold();
        this._gen++;
        const attempt = (this._attempt = {});
        // 既存の接続をクローズ
        this._intentionalClose = true;
        this._closeInternal(closed);
        // 旧接続の終わりを受けた側が、次の connect() か close() を先に呼んだ
        if (this._attempt !== attempt)
            return;
        this._url = url;
        this._protocols = options.protocols;
        this._autoReconnect = options.autoReconnect ?? false;
        this._reconnectWait.configure(options);
        this._reconnectOn = closeCodes(options.reconnectOn);
        this._maxReconnects = options.maxReconnects ?? Infinity;
        this._binaryType = options.binaryType ?? "blob";
        this._staleAfter = options.staleAfter !== undefined && options.staleAfter > 0 ? options.staleAfter : 0;
        this._reconnectCount = 0;
        this._intentionalClose = false;
        this._doConnect(attempt);
    }
    send(data) {
        // never-throw (§3.6): 未接続での送信は例外ではなく error に流す。set send の
        // fire-and-forget 経路で例外が伝播するのを防ぐ。
        if (!this._ws || this._ws.readyState !== WS_OPEN) {
            this._setError({ message: "WebSocket is not connected." }, WCS_WEBSOCKET_ERROR_CODE.InvalidState);
            this._warnNotReady();
            return;
        }
        // The DOM lib of TypeScript 6 and later refuses a view over a SharedArrayBuffer here; the browser decides, as before.
        this._ws.send(data);
    }
    _warnNotReady() {
        if (this._toldNotReady)
            return;
        this._toldNotReady = true;
        console.warn("[@wcstack/websocket] [wcs/command-not-ready] send() was refused: the WebSocket is not connected, so the message is lost. " +
            "It goes to `error` too. Send once `connected` is true. (Said once until the WebSocket connects again.)", this._target);
    }
    close(code, reason) {
        const live = this._ws !== null;
        if (this._stop(code, reason, false)) {
            // The socket was still connecting and is let go: its close event will not reach the core,
            // so the end is published now (timing-and-firing-contract §22).
            this._publishClosed(live ? ownClose(code, reason) : null);
        }
    }
    /**
     * Stops the connection: no reconnect, no stale watchdog, the socket closed. An open socket is
     * closed now and its close event publishes the end. A socket still connecting is let go instead
     * (unless `abortConnecting`): closing it before its handshake makes Chromium print "WebSocket is
     * closed before the connection is established." — on every route left right after it was
     * entered (docs/seam-apps.md, homeroom). Returns true when it let one go, or stopped a connect
     * that has no socket yet: no event of a socket will reach the core, so the caller publishes the end.
     */
    _stop(code, reason, abortConnecting) {
        this._intentionalClose = true;
        this._reconnectWait.clear();
        this._clearStaleTimer();
        const starting = this._attempt !== null;
        this._attempt = null;
        const ws = this._ws;
        if (ws === null)
            return starting;
        if (abortConnecting || ws.readyState !== WS_CONNECTING) {
            ws.close(code, reason);
            this._asked ??= ownClose(code, reason);
            return false;
        }
        this._removeListeners();
        this._ws = null;
        this._closeWhenOpen(ws, code, reason);
        return true;
    }
    /**
     * Closes a socket the core has let go while it was still connecting, once it opens; a socket
     * that fails to connect is just dropped. Nothing from it reaches the core any more.
     */
    _closeWhenOpen(ws, code, reason) {
        const drop = () => {
            ws.removeEventListener("open", open);
            ws.removeEventListener("error", drop);
            ws.removeEventListener("close", drop);
        };
        const open = () => {
            drop();
            try {
                ws.close(code, reason);
            }
            catch {
                // a code or reason the platform refuses must not leave the socket open
                ws.close();
            }
        };
        ws.addEventListener("open", open);
        ws.addEventListener("error", drop);
        ws.addEventListener("close", drop);
    }
    // --- Internal ---
    _doConnect(attempt) {
        this._setLoading(true);
        if (this._attempt !== attempt)
            return;
        this._setError(null);
        if (this._attempt !== attempt)
            return;
        // ここから先は、ソケットが接続を表す
        this._attempt = null;
        // 接続開始時点の世代を捕捉。dispose()/再 connect() 後に発火した古いソケット
        // イベントはこの gen が stale になり、状態を書き換えない（_onOpen ほかが
        // _socketGen と this._gen を突き合わせて判定する）。
        const gen = this._gen;
        this._socketGen = gen;
        this._asked = null;
        try {
            this._ws = this._protocols
                ? new WebSocket(this._url, this._protocols)
                : new WebSocket(this._url);
        }
        catch (e) {
            this._setLoading(false);
            // (a listener that connected again has cleared the error this would write)
            if (gen === this._gen)
                this._setError(e, WCS_WEBSOCKET_ERROR_CODE.ConnectionError);
            return;
        }
        // Binary frames default to Blob; opt into ArrayBuffer for direct byte access.
        this._ws.binaryType = this._binaryType;
        this._ws.addEventListener("open", this._onOpen);
        this._ws.addEventListener("message", this._onMessage);
        this._ws.addEventListener("error", this._onError);
        this._ws.addEventListener("close", this._onClose);
        // last: a listener that closes here takes the socket away
        this._setReadyState(WS_CONNECTING);
    }
    _onOpen = () => {
        if (this._socketGen !== this._gen)
            return;
        this._reconnectCount = 0;
        this._reconnectWait.opened();
        // ready again: a send refused in the next outage is said again
        this._toldNotReady = false;
        this._lastActivity = Date.now();
        this._armStale();
        // A listener that connects again or disposes ends this connection, and one that closes before it
        // was announced leaves nothing to announce: the new connect, or the close event, tells the rest (#952).
        // (`_socketGen` does not tell: a connect() from a listener has moved it along with `_gen`)
        const gen = this._gen;
        this._setLoading(false);
        if (gen !== this._gen || this._intentionalClose)
            return;
        this._setConnected(true);
        if (gen !== this._gen)
            return;
        this._setReadyState(WS_OPEN);
    };
    _onMessage = (event) => {
        if (this._socketGen !== this._gen)
            return;
        this._lastActivity = Date.now();
        let data = event.data;
        // JSONの自動パース
        if (typeof data === "string") {
            try {
                data = JSON.parse(data);
            }
            catch {
                // テキストのまま
            }
        }
        this._setMessage(data);
    };
    _onError = (event) => {
        if (this._socketGen !== this._gen)
            return;
        this._setError(event, WCS_WEBSOCKET_ERROR_CODE.ConnectionError);
    };
    _onClose = (event) => {
        this._removeListeners();
        this._ws = null;
        if (this._socketGen !== this._gen)
            return;
        // close() にコードを渡さなければ、ブラウザは 1005（コード無し）と言う: 要素が自分で閉じたことは 1000 と知らせる
        const { code, reason, wasClean } = event;
        const closed = { code: this._intentionalClose && code === 1005 ? 1000 : code, reason, wasClean };
        // 受けた側がつなぎ直したら、残りの知らせと再接続の予約は新しい接続のものに触れない
        if (!this._publishClosed(closed))
            return;
        // 自動再接続。reconnectOn が無ければ異常クローズ（正常終了 1000 以外）のすべて
        const lost = this._reconnectOn?.some(([from, to]) => from <= code && code <= to) ?? code !== 1000;
        if (lost)
            this._reconnect();
    };
    _reconnect() {
        if (!this._intentionalClose && this._autoReconnect && this._reconnectCount < this._maxReconnects)
            this._reconnectWait.start();
    }
    // stale-after の見張り。開いている間、最後の open / メッセージから staleAfter ms 何も届かなければ、
    // 接続は失われたとみなす（docs/seam-apps.md、shift-desk: 閉じられずに死んだ接続 — スリープ・NAT・
    // proxy — に WebSocket は気づかず OPEN のまま、ページは "connected" と言い続けた）。タイマーは 1 本
    // だけ持ち、満了のたびに最後の活動からの残りで張り直す（メッセージごとに張り直さない）。
    _armStale() {
        if (this._staleAfter === 0 || this._staleTimer !== null)
            return;
        this._staleTimer = setTimeout(this._checkStale, this._staleAfter);
    }
    _checkStale = () => {
        this._staleTimer = null;
        const ws = this._ws;
        if (ws === null || this._readyState !== WS_OPEN)
            return;
        const idle = Date.now() - this._lastActivity;
        if (idle < this._staleAfter) {
            this._staleTimer = setTimeout(this._checkStale, this._staleAfter - idle);
            return;
        }
        // 失われたとみなし、異常なクローズと同じに扱う。半開きの TCP では閉じる手順が終わらないので、
        // ソケットはその場で手放し（イベントは外す）、終わりと理由を知らせ、auto-reconnect の規則で
        // つなぎ直す。
        this._removeListeners();
        this._ws = null;
        try {
            ws.close(4000, "stale");
        }
        catch {
            // a socket that cannot be closed any more is gone anyway
        }
        const gen = this._gen;
        if (!this._publishClosed({ code: 4000, reason: "stale", wasClean: false }))
            return;
        this._setError({ message: `No message for ${this._staleAfter} ms: the connection is treated as lost.` }, WCS_WEBSOCKET_ERROR_CODE.ConnectionError);
        if (gen === this._gen)
            this._reconnect();
    };
    _clearStaleTimer() {
        if (this._staleTimer !== null) {
            clearTimeout(this._staleTimer);
            this._staleTimer = null;
        }
    }
    _removeListeners() {
        if (!this._ws) {
            return;
        }
        this._ws.removeEventListener("open", this._onOpen);
        this._ws.removeEventListener("message", this._onMessage);
        this._ws.removeEventListener("error", this._onError);
        this._ws.removeEventListener("close", this._onClose);
    }
    _closeInternal(closed) {
        this._reconnectWait.clear();
        this._clearStaleTimer();
        const ws = this._ws;
        if (ws) {
            this._removeListeners();
            this._ws = null;
            if (ws.readyState === WS_OPEN) {
                ws.close();
            }
            else if (ws.readyState === WS_CONNECTING) {
                // a connect() replacing a socket still connecting (a url changed right after it was
                // set) lets it go: closing it now would make Chromium warn (see _stop)
                this._closeWhenOpen(ws);
            }
        }
        // 旧接続の状態をリセット（コンストラクタ例外時に stale 状態が残るのを防止）
        const gen = this._gen;
        if (closed !== null)
            this._setCloseInfo(closed);
        if (gen === this._gen && this._connected) {
            this._setConnected(false);
        }
        if (gen === this._gen && this._readyState !== WS_CLOSED$1) {
            this._setReadyState(WS_CLOSED$1);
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
    const wsId = triggerElement.getAttribute(config.triggerAttribute);
    if (!wsId)
        return;
    // Resolve the registered constructor at call time instead of importing
    // WcsWebSocket as a value. The value import created a components/WebSocket.ts ⇄
    // autoTrigger.ts cycle (WcsWebSocket.connectedCallback() calls
    // registerAutoTrigger()). instanceof against the customElements registry keeps
    // the exact same identity guarantee — only the registered <wcs-ws> class
    // matches — without the import cycle.
    const WsCtor = customElements.get(config.tagNames.ws);
    const wsElement = document.getElementById(wsId);
    if (!WsCtor || !(wsElement instanceof WsCtor))
        return;
    event.preventDefault();
    wsElement.connect();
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

// WebSocket.CLOSED（Core と同じく、モジュールの読み込み時に WebSocket を要らない）
const WS_CLOSED = 3;
class WcsWebSocket extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...WebSocketCore.wcBindable,
        properties: [
            ...WebSocketCore.wcBindable.properties,
            { name: "trigger", event: "wcs-ws:trigger-changed", semantics: "state" },
            { name: "send", event: "wcs-ws:send-changed", semantics: "state" },
        ],
        inputs: [
            { name: "url", attribute: "url" },
            { name: "protocols", attribute: "protocols" },
            { name: "autoReconnect", attribute: "auto-reconnect" },
            { name: "reconnectInterval", attribute: "reconnect-interval" },
            { name: "reconnectJitter", attribute: "reconnect-jitter" },
            { name: "reconnectBackoff", attribute: "reconnect-backoff" },
            { name: "maxReconnectInterval", attribute: "max-reconnect-interval" },
            { name: "reconnectOn", attribute: "reconnect-on" },
            { name: "maxReconnects", attribute: "max-reconnects" },
            { name: "binaryType", attribute: "binary-type" },
            { name: "staleAfter", attribute: "stale-after" },
            { name: "manual", attribute: "manual" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
            { name: "send" },
        ],
        commands: [
            { name: "connect" },
            // the Core's `send`, which requires `connected` (see WebSocketCore)
            { name: "sendMessage", requires: ["connected"] },
            { name: "close" },
        ],
    };
    static get observedAttributes() { return ["url"]; }
    _core;
    _trigger = false;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    // connectedCallback が接続の判断を終えてから disconnectedCallback までの間だけ true。
    // url 属性の変化による再接続はこの間に限る — upgrade 時は attributeChangedCallback が
    // connectedCallback より先に（isConnected のまま）呼ばれるので、そこで接続すると
    // connectedCallback の接続と合わせて 2 本になる。初回の接続は connectedCallback が持つ。
    _attached = false;
    // _scheduleConnect のマイクロタスクが待っている間 true
    _connectPending = false;
    // 最後に connect() した url（close() と切断で空に戻す）。空にして同じタスクで書き戻した url を、
    // 開いている（開こうとしている）接続のまま残すのに使う
    _connectedUrl = "";
    constructor() {
        super();
        this._core = new WebSocketCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-ws:connected-changed": (d) => ({ connected: d === true }),
            "wcs-ws:loading-changed": (d) => ({ loading: d === true }),
            "wcs-ws:error": (d) => ({ error: d != null }),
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
    // "undefined" url would reconnect to "undefined"): `null` removes the
    // attribute (the documented default; an empty url does not connect),
    // `undefined` restores the attribute the element started with (wc-bindable
    // producer guidance P1; @wcstack/state, React 19 and a direct assignment
    // deliver it).
    get url() {
        return this.getAttribute("url") || "";
    }
    set url(value) {
        reflectAttribute(this, "url", value);
    }
    get protocols() {
        return this.getAttribute("protocols") || "";
    }
    set protocols(value) {
        reflectAttribute(this, "protocols", value);
    }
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
    // reconnect-on: the close codes that reconnect (`1006, 1012, 4000-4099`; default: every code but 1000)
    get reconnectOn() {
        return this.getAttribute("reconnect-on") || "";
    }
    // (an array of codes is written as "1006,1012")
    set reconnectOn(value) {
        reflectAttribute(this, "reconnect-on", value);
    }
    get maxReconnects() {
        const attr = this.getAttribute("max-reconnects");
        const parsed = attr ? parseInt(attr, 10) : Infinity;
        return Number.isNaN(parsed) ? Infinity : parsed;
    }
    set maxReconnects(value) {
        reflectAttribute(this, "max-reconnects", value);
    }
    // Incoming binary frame representation. Backed by the `binary-type` attribute;
    // any value other than "arraybuffer" normalizes to the platform default "blob".
    get binaryType() {
        return this.getAttribute("binary-type") === "arraybuffer" ? "arraybuffer" : "blob";
    }
    set binaryType(value) {
        reflectAttribute(this, "binary-type", value);
    }
    // 何も届かない時間（ms）がこれを超えた開いている接続を、失われたとみなす（0・未指定・数でない
    // 値は見張らない）。接続オプションの 1 つで、接続するときに読む。
    get staleAfter() {
        const parsed = Number(this.getAttribute("stale-after"));
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    set staleAfter(value) {
        reflectAttribute(this, "stale-after", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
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
    get closeInfo() {
        return this._core.closeInfo;
    }
    // --- Command properties ---
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        const v = !!value;
        if (v) {
            this._trigger = true;
            this.connect();
            this._trigger = false;
            this.dispatchEvent(new CustomEvent("wcs-ws:trigger-changed", {
                detail: false,
                bubbles: true,
            }));
        }
    }
    // `send` is a write-only command surface: assigning transmits immediately.
    // Reading always returns null (no payload is retained) — consistent with the
    // null carried by wcs-ws:send-changed and the documented "resets to null".
    get send() {
        return null;
    }
    set send(data) {
        if (data === null || data === undefined)
            return;
        const payload = typeof data === "string" ? data : JSON.stringify(data);
        this._core.send(payload);
        this.dispatchEvent(new CustomEvent("wcs-ws:send-changed", {
            detail: null,
            bubbles: true,
        }));
    }
    // --- Public methods ---
    connect() {
        // an explicit connect (trigger included) or close takes the pending connect-time decision
        this._connectPending = false;
        const protocols = this.protocols
            ? this.protocols.split(",").map(p => p.trim()).filter(Boolean)
            : undefined;
        this._connectedUrl = this.url;
        this._core.connect(this.url, {
            protocols: protocols && protocols.length === 1 ? protocols[0] : protocols,
            autoReconnect: this.autoReconnect,
            reconnectInterval: this.reconnectInterval,
            reconnectJitter: this.reconnectJitter,
            reconnectBackoff: this.reconnectBackoff,
            maxReconnectInterval: this.maxReconnectInterval,
            reconnectOn: this.reconnectOn,
            maxReconnects: this.maxReconnects,
            binaryType: this.binaryType,
            staleAfter: this.staleAfter,
        });
    }
    sendMessage(data) {
        this._core.send(data);
    }
    // Anything that is not a number in `code`'s place — the event an `on…: $command.x` binding emits first — is
    // not a close code, and `reason` with it: a "Disconnect" button wired straight to the token closes the
    // connection. WebSocket.close(event) throws InvalidAccessError, and the socket stayed open.
    close(code, reason) {
        this._connectPending = false;
        this._connectedUrl = "";
        const given = typeof code === "number";
        this._core.close(given ? code : undefined, given && typeof reason === "string" ? reason : undefined);
    }
    // --- Lifecycle ---
    attributeChangedCallback(name, oldValue, newValue) {
        // 判断し直すのは url が「変わった」ときだけ。同じ値の書き込み（url の setter 自身の
        // setAttribute の後に、属性も書く binder — @wcstack/state 3.x の inputs[].attribute ミラー —
        // が同じ値を書く、など）
        // は何もしない。connectedCallback より前（upgrade 中・DOM の外）の変化は、
        // connectedCallback がそのときの url で 1 回だけ接続する。空になる url（null・""・属性の除去）も
        // 変化: 接続を閉じる — 4.25 までは何もせず、サインアウトしたタブが前の利用者のメッセージを受け続けた
        // （docs/seam-apps.md、lending-desk）。manual でも閉じる: 閉じることは接続ではない。
        if (name === "url" && oldValue !== newValue && this._attached) {
            this._scheduleConnect();
        }
    }
    // 接続の判断はマイクロタスクで、そのときの url / manual で 1 回だけ行う
    // （timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、新しいルートの
    // params から state が url を書くのはマイクロタスク — その場で接続すると、前の url へ
    // つないでから閉じていた（docs/seam-apps.md、shift-desk）。間の url の変化もここへまとまる:
    // 空の url は閉じ、開いている（開こうとしている）接続と同じ url は何もしない — 空にして同じタスクで
    // 書き戻した url は、閉じも開き直しもしない。
    _scheduleConnect() {
        if (this._connectPending)
            return;
        this._connectPending = true;
        queueMicrotask(() => {
            if (!this._connectPending)
                return; // an explicit command took the decision meanwhile
            this._connectPending = false;
            if (!this._attached)
                return;
            const url = this.url;
            if (!url)
                this.close();
            else if (!this.manual && (url !== this._connectedUrl || this._core.readyState === WS_CLOSED))
                this.connect();
        });
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        // ここで url の setter が走っても _attached はまだ false なので接続しない —
        // 接続は下で、取り込み後の url / manual を見て 1 回だけ行う。
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        // observe() は command-driven node では ready を返す no-op（§3.5）。SSR は
        // connectedCallbackPromise を await して初期スナップショットを取れる。
        this._connectedCallbackPromise = this._core.observe();
        this._attached = true;
        window.addEventListener("pagehide", this._onPageHide);
        window.addEventListener("pageshow", this._onPageShow);
        this._scheduleConnect();
    }
    // back/forward cache（docs/seam-apps.md、shift-desk）: 開いた WebSocket はページを cache から外す
    // （Chromium は復元しない — 理由 "websocket"）。ページが cache に入りうるとき（pagehide の persisted）
    // 閉じて終わりをその場で知らせ、戻ったとき（pageshow の persisted）、閉じる前に接続していたなら
    // つなぎ直す。ページが自分で閉じると、閉じた知らせは復元の後に届き、pageshow の時点の state は
    // まだ接続中だった。
    _reopenOnShow = false;
    _onPageHide = (event) => {
        if (!event.persisted)
            return;
        if (this._core.suspend())
            this._reopenOnShow = true;
    };
    _onPageShow = (event) => {
        if (!event.persisted || !this._reopenOnShow)
            return;
        this._reopenOnShow = false;
        // (the listeners live only while the element is connected)
        if (this.url)
            this.connect();
    };
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._attached = false;
        this._reopenOnShow = false;
        this._connectedUrl = "";
        window.removeEventListener("pagehide", this._onPageHide);
        window.removeEventListener("pageshow", this._onPageShow);
        // dispose() が _gen を bump して進行中のソケット/再接続を無効化し、close() する。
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
        [config.tagNames.ws, WcsWebSocket],
    ]);
}

function bootstrapWebSocket(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { WCS_WEBSOCKET_ERROR_CODE, WcsWebSocket, WebSocketCore, bootstrapWebSocket, getConfig };
//# sourceMappingURL=index.esm.js.map
