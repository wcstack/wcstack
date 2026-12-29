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

interface ITagNames {
    readonly ws: string;
}
interface IWritableTagNames {
    ws?: string;
}
interface IConfig {
    readonly autoTrigger: boolean;
    readonly triggerAttribute: string;
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    autoTrigger?: boolean;
    triggerAttribute?: string;
    tagNames?: IWritableTagNames;
}

/**
 * WebSocket error object.
 */
interface WcsWsError {
    code?: number;
    reason?: string;
    message?: string;
}
/**
 * How the last connection ended: a `CloseEvent`'s three members as a plain object. A connection the element closed
 * itself is told too — `close()` as 1000 (or the code it was given), `stale-after` as 4000 `"stale"`.
 */
interface WcsWsCloseInfo {
    code: number;
    reason: string;
    wasClean: boolean;
}
/**
 * Value types for WebSocketCore (headless) — the async state properties.
 */
interface WcsWsCoreValues<T = unknown> {
    message: T;
    connected: boolean;
    loading: boolean;
    error: WcsWsError | Event | null;
    /** Additive failure taxonomy derived from `error` (stable code / phase / recoverable). */
    errorInfo: WcsIoErrorInfo | null;
    /** How the last connection ended, or null before one has. Kept while the next one opens. */
    closeInfo: WcsWsCloseInfo | null;
    readyState: number;
}
/**
 * Value types for the Shell (`<wcs-ws>`) — extends Core with `trigger` and `send`.
 */
interface WcsWsValues<T = unknown> extends WcsWsCoreValues<T> {
    trigger: boolean;
    send: unknown;
}
interface WcsWsInputs {
    url: string;
    protocols: string;
    autoReconnect: boolean;
    reconnectInterval: number;
    reconnectJitter: number;
    reconnectBackoff: number;
    maxReconnectInterval: number;
    reconnectOn: string;
    maxReconnects: number;
    binaryType: BinaryType;
    manual: boolean;
    trigger: boolean;
    send: unknown;
}
interface WcsWsCoreCommands {
    connect(url: string, options?: {
        protocols?: string | string[];
        autoReconnect?: boolean;
        reconnectInterval?: number;
        reconnectJitter?: number;
        reconnectBackoff?: number;
        maxReconnectInterval?: number;
        reconnectOn?: string;
        maxReconnects?: number;
        binaryType?: BinaryType;
        staleAfter?: number;
    }): void;
    send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
    close(code?: number, reason?: string): void;
}
interface WcsWsCommands {
    connect(): void;
    sendMessage(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
    close(code?: number, reason?: string): void;
}

declare function bootstrapWebSocket(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare const getConfig: () => IConfig;

interface WebSocketConnectOptions {
    protocols?: string | string[];
    autoReconnect?: boolean;
    reconnectInterval?: number;
    reconnectJitter?: number;
    reconnectBackoff?: number;
    maxReconnectInterval?: number;
    reconnectOn?: string;
    maxReconnects?: number;
    binaryType?: BinaryType;
    staleAfter?: number;
}
declare class WebSocketCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _ws;
    private _message;
    private _connected;
    private _loading;
    private _error;
    private _errorInfo;
    private _readyState;
    private _closeInfo;
    private _asked;
    private _autoReconnect;
    private _reconnectOn;
    private _maxReconnects;
    private _reconnectCount;
    private _reconnectWait;
    private _url;
    private _protocols;
    private _binaryType;
    private _intentionalClose;
    private _staleAfter;
    private _lastActivity;
    private _staleTimer;
    private _gen;
    private _socketGen;
    private _attempt;
    private _ready;
    /**
     * Whether `[wcs/command-not-ready]` was said in this outage: a `send()` refused because the
     * element is not ready loses what it carried, and `error` alone told only a page that binds it.
     * Said once per outage (docs/v4-direction-2026-10.md, the I/O command policy): the socket opening
     * resets it. Once per element was once per page life — a route puts the same element back on
     * every entry, so the next outage's lost message went unsaid (docs/seam-apps.md, shift-desk).
     */
    private _toldNotReady;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    observe(): Promise<void>;
    dispose(): void;
    /**
     * Closes like dispose() — the end is published at once — and says whether a connection was
     * open, opening or about to reopen (auto-reconnect). The Shell uses it when the page may enter
     * the back/forward cache, and reconnects on the way back.
     */
    suspend(): boolean;
    private _end;
    private _untold;
    private _publishClosed;
    get message(): any;
    get connected(): boolean;
    get loading(): boolean;
    get error(): any;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-ws:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    get readyState(): number;
    /**
     * How the last connection ended (`{ code, reason, wasClean }`), or null before one has. `code` is the close event's:
     * 1006 for a connection that was lost or never opened, the server's own (4000 – 4999) where it says why. A
     * connection the element closed itself is told too: `close()` as 1000 or the code it was given, `staleAfter` as 4000
     * `"stale"`. Kept while the next connection opens.
     */
    get closeInfo(): WcsWsCloseInfo | null;
    private _setMessage;
    private _setConnected;
    private _setLoading;
    private _setError;
    private _commitErrorInfo;
    private _setReadyState;
    private _setCloseInfo;
    connect(url: string, options?: WebSocketConnectOptions): void;
    send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
    private _warnNotReady;
    close(code?: number, reason?: string): void;
    /**
     * Stops the connection: no reconnect, no stale watchdog, the socket closed. An open socket is
     * closed now and its close event publishes the end. A socket still connecting is let go instead
     * (unless `abortConnecting`): closing it before its handshake makes Chromium print "WebSocket is
     * closed before the connection is established." — on every route left right after it was
     * entered (docs/seam-apps.md, homeroom). Returns true when it let one go, or stopped a connect
     * that has no socket yet: no event of a socket will reach the core, so the caller publishes the end.
     */
    private _stop;
    /**
     * Closes a socket the core has let go while it was still connecting, once it opens; a socket
     * that fails to connect is just dropped. Nothing from it reaches the core any more.
     */
    private _closeWhenOpen;
    private _doConnect;
    private _onOpen;
    private _onMessage;
    private _onError;
    private _onClose;
    private _reconnect;
    private _armStale;
    private _checkStale;
    private _clearStaleTimer;
    private _removeListeners;
    private _closeInternal;
}

declare class WcsWebSocket extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _trigger;
    private _connectedCallbackPromise;
    private _internals;
    private _attached;
    private _connectPending;
    private _connectedUrl;
    constructor();
    get connectedCallbackPromise(): Promise<void>;
    get debugStates(): string[];
    get url(): string;
    set url(value: string | null | undefined);
    get protocols(): string;
    set protocols(value: string | null | undefined);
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
    get reconnectOn(): string;
    set reconnectOn(value: string | readonly number[] | null | undefined);
    get maxReconnects(): number;
    set maxReconnects(value: number | null | undefined);
    get binaryType(): BinaryType;
    set binaryType(value: string | null | undefined);
    get staleAfter(): number;
    set staleAfter(value: number | null | undefined);
    get manual(): boolean;
    set manual(value: boolean | null | undefined);
    get message(): any;
    get connected(): boolean;
    get loading(): boolean;
    get error(): any;
    get errorInfo(): WcsIoErrorInfo | null;
    get readyState(): number;
    get closeInfo(): WcsWsCloseInfo | null;
    get trigger(): boolean;
    set trigger(value: boolean);
    get send(): any;
    set send(data: any);
    connect(): void;
    sendMessage(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
    close(code?: unknown, reason?: unknown): void;
    attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void;
    private _scheduleConnect;
    connectedCallback(): void;
    private _reopenOnShow;
    private _onPageHide;
    private _onPageShow;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

/** Stable error codes for `<wcs-ws>`. */
declare const WCS_WEBSOCKET_ERROR_CODE: {
    readonly InvalidArgument: "invalid-argument";
    readonly InvalidState: "invalid-state";
    readonly ConnectionError: "connection-error";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-ws": WcsWebSocket;
    }
}

export { WCS_WEBSOCKET_ERROR_CODE, WcsWebSocket, WebSocketCore, bootstrapWebSocket, getConfig };
export type { IWritableConfig, IWritableTagNames, WcsIoErrorInfo, WcsIoErrorPhase, WcsWsCloseInfo, WcsWsCommands, WcsWsCoreCommands, WcsWsCoreValues, WcsWsError, WcsWsInputs, WcsWsValues, WebSocketConnectOptions };
