/**
 * Observation semantics of a `properties` entry.
 *
 *   "state"  — current value. A snapshot may cache it, and equality-based dedupe is safe.
 *   "event"  — occurrence. Repeated identical payloads are distinct occurrences; never dedupe.
 *   "handle" — live / opaque resource with its own lifecycle (e.g. MediaStream). Not
 *              snapshot-safe and not necessarily serializable; consumers need an explicit
 *              ref / callback surface rather than a value slot.
 */
type WcBindableSemantics = "state" | "event" | "handle";
interface IWcBindableProperty {
    readonly name: string;
    readonly event: string;
    readonly getter?: (event: Event) => any;
    /**
     * Optional, additive, forward-compatible. An absent value means **unspecified**, NOT
     * "state": a reader that finds no `semantics` MUST keep the behavior it had before this
     * field existed (deliver the update as-is; do not start deduping, caching or serializing
     * on assumption). Only an explicit value licenses a reader to change its handling.
     */
    readonly semantics?: WcBindableSemantics;
}
interface IWcBindableInput {
    readonly name: string;
    readonly attribute?: string;
    /**
     * Which side holds the input's value when a binding to it is established — meaningful only for an input also
     * declared in `properties` (a two-way member). `"source"` (the meaning of an absent field): the binding's source.
     * `"target"`: the element — it may already hold a value an application must not overwrite (one it loaded,
     * restored, or is producing). A binding applier that honors it does not apply the first evaluation while the
     * element's value is not `undefined`, and takes the element's value as the previous evaluation (writing it to the
     * source of a two-way binding); while it is `undefined`, it applies the first evaluation as for `"source"`.
     * Later evaluations are applied as usual. Proposed upstream as wc-bindable-protocol#67 (not part of the
     * specification yet: a reader that does not know it skips it).
     */
    readonly initial?: "target" | "source";
}
interface IWcBindableCommand {
    readonly name: string;
    readonly async?: boolean;
    /**
     * The declared members — entries of `properties` or of `inputs` — whose current value must be
     * truthy for the command to be carried out (wc-bindable 0.11, SPEC-extensions § The `requires`
     * hint). A declaration for tooling, documentation and diagnostics: the element still settles a
     * call made anyway as it documents, and an applier must not skip or drop a call because of it.
     * Do not list a member whose legitimate values include a falsy one (`0`, `""`, `false`), and
     * keep an input listed here readable.
     */
    readonly requires?: readonly string[];
}
interface IWcBindable {
    readonly protocol: "wc-bindable";
    /** Integer protocol version. All versions >= 1 are core-compatible. */
    readonly version: number;
    readonly properties: readonly IWcBindableProperty[];
    readonly inputs?: readonly IWcBindableInput[];
    readonly commands?: readonly IWcBindableCommand[];
}

/** operation error の phase(taxonomy)。 */
type WcsIoErrorPhase = "probe" | "start" | "execute" | "decode" | "commit" | "dispose";
/** serializable な error info(non-cloneable な cause とは分離。DevTools / remote へは info のみ)。 */
interface WcsIoErrorInfo {
    readonly code: string;
    readonly phase: WcsIoErrorPhase;
    readonly recoverable: boolean;
    readonly capabilityId?: string;
    readonly message: string;
}

interface ITagNames {
    readonly sse: string;
}
interface IWritableTagNames {
    sse?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

/**
 * Options for `SseCore.connect()` / the headless `connect` command.
 * Single source of truth — referenced by both `SseCore.connect` and
 * `WcsSseCoreCommands.connect`.
 */
interface SseConnectOptions {
    withCredentials?: boolean;
    /** Named SSE events (`event:` field) to subscribe to, besides the unnamed `message`. */
    events?: string[];
    /** When true, skip JSON auto-parsing and keep `data` as the raw string. */
    raw?: boolean;
    /**
     * The `data` that ends the stream, compared with an event's text before it is parsed (default: none). A server
     * that has sent everything closes the connection, and an EventSource answers a close by connecting again: a server
     * that marks its end instead — Laravel's `</stream>`, `[DONE]` — is closed here for good, as `close()` does
     * (no `autoReconnect`, no `staleAfter`). The marker itself is not delivered as `message` (#833).
     */
    endData?: string;
    /**
     * Milliseconds without an event after which an open stream is treated as lost and reopened
     * (0 or absent: never). An EventSource does not notice a connection that died without being
     * closed — a laptop's sleep, a NAT that forgot it, a proxy — and stays OPEN; the server must send
     * an event the element listens to (unnamed, or a name in `events`) more often than this.
     */
    staleAfter?: number;
    /**
     * Reopen a stream the browser gave up on — a permanent close (`readyState` CLOSED, an HTTP
     * error), which an `EventSource` never retries — after `reconnectInterval` ms (default false).
     * A transient drop the browser reconnects itself (CONNECTING) is left to the browser.
     */
    autoReconnect?: boolean;
    /** Milliseconds to wait before each reopen (default 3000). */
    reconnectInterval?: number;
    /**
     * The wait before a reopen varies at random within `reconnectInterval` × (1 ± `reconnectJitter`), from 0 to 1
     * (default 0.5, since 5.0): streams a restart or a maintenance closed together do not all reopen in the same
     * instant (#856). 0 waits exactly `reconnectInterval`, as up to 4.x. The same as `<wcs-ws>`.
     */
    reconnectJitter?: number;
    /**
     * What each further wait is multiplied by while the stream stays closed, 1 or more (default 1: a fixed interval).
     * While it backs off, the network coming back and the tab being shown again end the wait at once. Since 5.1 (#856).
     */
    reconnectBackoff?: number;
    /** The longest wait in ms, before the jitter (default: none). Since 5.1 (#856). */
    maxReconnectInterval?: number;
    /** Most reopens in a row (default Infinity); the count starts again when the stream opens. */
    maxReconnects?: number;
    /**
     * The url a reopen opens, read at each attempt (default: the `url` given to `connect()`). An
     * attempt it returns an empty string for does nothing. `<wcs-sse>` passes its `url` as it is
     * then, so a token refreshed into the url is used.
     */
    reconnectUrl?: () => string;
}
/**
 * Detail payload of the `message` property.
 *
 * SSE streams can carry named events (`event: foo\ndata: ...`). All subscribed
 * events — the unnamed `message` plus any names listed in the `events` input —
 * are funneled into the single `message` property; the `event` field tells which
 * one fired. State-side code branches on `event`.
 */
interface WcsSseMessage<T = unknown> {
    /** The event type that fired (`"message"` for unnamed events). */
    event: string;
    /** The parsed (or raw, when `raw` is set) payload. */
    data: T;
    /** The `id:` field of the SSE event, if any. */
    lastEventId: string;
}
/**
 * Value types for SseCore (headless) — the async state properties.
 *
 * `error` is the raw failure: the `error` Event dispatched by EventSource on
 * connection loss, or the Error thrown by the `EventSource` constructor (e.g. an
 * invalid URL). SSE error events carry no structured fields (unlike WebSocket's
 * CloseEvent), so there is nothing to normalize — the raw value is surfaced.
 */
interface WcsSseCoreValues<T = unknown> {
    message: WcsSseMessage<T> | null;
    connected: boolean;
    loading: boolean;
    error: Event | Error | null;
    /** Additive failure taxonomy derived from `error` (stable code / phase / recoverable). */
    errorInfo: WcsIoErrorInfo | null;
    readyState: number;
}
/**
 * Value types for the Shell (`<wcs-sse>`) — extends Core with `trigger`.
 */
interface WcsSseValues<T = unknown> extends WcsSseCoreValues<T> {
    trigger: boolean;
}
interface WcsSseInputs {
    url: string;
    withCredentials: boolean;
    events: string;
    raw: boolean;
    endData: string;
    autoReconnect: boolean;
    reconnectInterval: number;
    reconnectJitter: number;
    reconnectBackoff: number;
    maxReconnectInterval: number;
    maxReconnects: number;
    staleAfter: number;
    manual: boolean;
    trigger: boolean;
}
interface WcsSseCoreCommands {
    connect(url: string, options?: SseConnectOptions): void;
    close(): void;
}
interface WcsSseCommands {
    connect(): void;
    close(): void;
}

declare function bootstrapSse(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

declare class SseCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _es;
    private _message;
    private _connected;
    private _loading;
    private _error;
    private _errorInfo;
    private _readyState;
    private _url;
    private _withCredentials;
    private _events;
    private _raw;
    private _endData;
    private _staleAfter;
    private _lastActivity;
    private _staleTimer;
    private _autoReconnect;
    private _maxReconnects;
    private _reconnectCount;
    private _reconnectUrl;
    private _gen;
    private _connGen;
    private _ready;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    observe(): Promise<void>;
    dispose(): void;
    get message(): WcsSseMessage | null;
    get connected(): boolean;
    get loading(): boolean;
    get error(): Event | Error | null;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-sse:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged. `recoverable=true` only for a transient
     * CONNECTING drop (the browser auto-reconnects).
     */
    get errorInfo(): WcsIoErrorInfo | null;
    get readyState(): number;
    private _setMessage;
    private _setConnected;
    private _setLoading;
    private _setError;
    private _commitErrorInfo;
    private _errorMessage;
    private _setReadyState;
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
    connect(url: string, options?: SseConnectOptions): void;
    close(): void;
    /**
     * Closes like close() — `connected` / `loading` / `readyState` are published at once — and says
     * whether a stream was open, opening or about to reopen (auto-reconnect). The Shell uses it when
     * the page unloads or may enter the back/forward cache, and opens the stream again when the
     * document stays or comes back (<wcs-ws>'s core has the same method).
     */
    suspend(): boolean;
    private _doConnect;
    private _onOpen;
    private _onMessage;
    private _onError;
    private _reconnectWait;
    private _removeListeners;
    private _armStale;
    private _checkStale;
    private _clearStaleTimer;
    private _closeInternal;
}

declare class WcsSse extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _trigger;
    private _connectedCallbackPromise;
    private _connectPending;
    private _internals;
    private _closedForUnload;
    private _reopenTimer;
    private _closeTimer;
    private _reopenOnShow;
    private _unloadListening;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get connectedCallbackPromise(): Promise<void>;
    get url(): string;
    set url(value: string | null | undefined);
    get withCredentials(): boolean;
    set withCredentials(value: boolean | null | undefined);
    get events(): string;
    set events(value: string | null | undefined);
    get raw(): boolean;
    set raw(value: boolean | null | undefined);
    get endData(): string;
    set endData(value: string | null | undefined);
    get autoReconnect(): boolean;
    set autoReconnect(value: boolean | null | undefined);
    get reconnectInterval(): number;
    set reconnectInterval(value: number | null | undefined);
    get reconnectJitter(): number;
    set reconnectJitter(value: number | null | undefined);
    get reconnectBackoff(): number;
    set reconnectBackoff(value: number | null | undefined);
    get maxReconnectInterval(): number;
    set maxReconnectInterval(value: number | null | undefined);
    get maxReconnects(): number;
    set maxReconnects(value: number | null | undefined);
    get manual(): boolean;
    set manual(value: boolean | null | undefined);
    get staleAfter(): number;
    set staleAfter(value: number | null | undefined);
    get message(): WcsSseMessage | null;
    get connected(): boolean;
    get loading(): boolean;
    get error(): Event | Error | null;
    get errorInfo(): WcsIoErrorInfo | null;
    get readyState(): number;
    get trigger(): boolean;
    set trigger(value: boolean);
    connect(): void;
    private _currentUrl;
    close(): void;
    attributeChangedCallback(name: string, _oldValue: string | null, _newValue: string | null): void;
    private _scheduleConnect;
    private _onBeforeUnload;
    private _closeAfterBeforeUnload;
    private _closeForUnload;
    private _syncUnloadListener;
    private _onSameDocumentNavigation;
    private _onNavigate;
    private _reopenAfterUnload;
    private _onPageHide;
    private _onPageShow;
    private _cancelReopen;
    private _clearReopenTimer;
    private _listenToPage;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

/**
 * sseCapabilities.ts
 *
 * SSE node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。SSE は session/streaming の監視系(持続接続、競合する operation を持たない)
 * なので lane は持たず、error taxonomy(errorInfo)のみを採用する。
 *
 * `SseCore._setError(error, kind?)` は 3 形態の入力を受ける:
 *   1. synthetic な validation `Error`(`new Error("url is required.")`) — 入力不備。
 *   2. caught された EventSource 構築失敗(`new EventSource()` の throw、Error/DOMException)。
 *   3. EventSource が切断/再接続時に発火する生の `error` **Event**(message を持たない)。
 * 生の Event と Error を message coupling 無しに弁別し、さらに EventSource の
 * `error` Event が「恒久エラー(readyState CLOSED)」か「トランジェント再接続中
 * (readyState CONNECTING、ブラウザが自動再接続)」かは *raw な値では判別できない* ため、
 * 呼び出し側が明示的な `kind` discriminator を渡す(storage の
 * `deriveStorageErrorInfo(error, name)` / screen-orientation の
 * `deriveScreenOrientationErrorInfo(name, message)` と同じ discriminator 技法)。
 * derive 側は mixed shape を reverse-engineer しない。
 */

/** 安定した SSE error code(taxonomy)。値は公開キーとして固定。 */
declare const WCS_SSE_ERROR_CODE: {
    /** `url` 未指定などの入力不備。retry では回復しない。 */
    readonly InvalidArgument: "invalid-argument";
    /**
     * EventSource の生成失敗、または稼働中ストリームの切断。EventSource は
     * CloseEvent を持たず error が切断も兼ねるため、生成失敗・恒久切断・トランジェント
     * 再接続を 1 つの code に畳み、`phase` / `recoverable` で区別する。
     */
    readonly ConnectionError: "connection-error";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-sse": WcsSse;
    }
}

export { SseCore, WCS_SSE_ERROR_CODE, WcsSse, bootstrapSse, getConfig };
export type { IWritableConfig, IWritableTagNames, SseConnectOptions, WcsIoErrorInfo, WcsIoErrorPhase, WcsSseCommands, WcsSseCoreCommands, WcsSseCoreValues, WcsSseInputs, WcsSseMessage, WcsSseValues };
