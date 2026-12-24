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
    readonly worker: string;
}
interface IWritableTagNames {
    worker?: string;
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
 * Normalized Worker failure. `name` mirrors the underlying `DOMException.name`
 * or `Error.name`: `DataCloneError` when a posted value (or a value the worker
 * posted back) is not structured-cloneable, `InvalidStateError` when `post()` is
 * called with no running worker, and a script `Error` for an uncaught error
 * inside the worker. For a script error the optional `filename` / `lineno` /
 * `colno` carry the `ErrorEvent` location; they are absent for the other kinds.
 */
interface WcsWorkerErrorDetail {
    name: string;
    message: string;
    filename?: string;
    lineno?: number;
    colno?: number;
}
/**
 * Options for `WorkerCore.start()`.
 */
interface WcsWorkerStartOptions {
    /** Module ("module", default) or classic ("classic") worker. */
    type?: WorkerType;
    /** Optional worker name, passed to the `Worker` constructor `name` option. */
    name?: string;
    /** Re-spawn the worker after an uncaught error fires (default `false`). */
    restartOnError?: boolean;
    /** Maximum number of automatic restarts (default `Infinity`). */
    maxRestarts?: number;
    /** Delay in ms before an automatic restart (default `0`). */
    restartInterval?: number;
}
/**
 * Value types for WorkerCore (headless) — the observable state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 */
interface WcsWorkerCoreValues {
    /**
     * The most recent message posted back by the worker, reconstructed via
     * structured clone (no JSON round-trip). Re-fires on every incoming message,
     * even when the value is identical to the previous one.
     */
    message: any;
    /** The last failure (post / spawn / script error / messageerror), or `null`. */
    error: WcsWorkerErrorDetail | null;
    /** Additive failure taxonomy derived from `error` (stable code / phase / recoverable). */
    errorInfo: WcsIoErrorInfo | null;
    /** `true` while a worker is spawned and not yet terminated. */
    running: boolean;
}
/**
 * Value types for the Shell (`<wcs-worker>`) — identical observable surface to
 * the Core.
 */
type WcsWorkerValues = WcsWorkerCoreValues;
interface WcsWorkerInputs {
    /** The worker script URL. Changing it re-spawns on the new script. */
    src: string;
    /** Module ("module", default) or classic ("classic") worker. */
    type: WorkerType;
    /** Optional worker name (passed to the `Worker` constructor `name` option). */
    name: string;
    /**
     * When present, do NOT spawn the worker automatically on connect (or when the
     * `src` attribute changes). Spawn imperatively via `start()` instead.
     */
    manual: boolean;
    /**
     * When present, the worker is NOT terminated on disconnect — it outlives the
     * element. Ownership transfers to the caller, who must call `terminate()`.
     */
    keepAlive: boolean;
    /** When present, re-spawn the worker after an uncaught error. */
    restartOnError: boolean;
    /** Maximum number of automatic restarts (default `Infinity`). */
    maxRestarts: number;
    /** Delay in ms before an automatic restart (default `0`). */
    restartInterval: number;
}
interface WcsWorkerCoreCommands {
    start(src: string, options?: WcsWorkerStartOptions): void;
    post(data: any, transfer?: Transferable[]): void;
    terminate(): void;
}
/** Commands exposed on the Shell — `start()` reads the `src` / `type` attributes. */
interface WcsWorkerCommands {
    start(): void;
    post(data: any, transfer?: Transferable[]): void;
    terminate(): void;
}

declare function bootstrapWorker(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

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
interface IWcsTrustedTypesPolicy {
    createHTML?(input: string): unknown;
    createScriptURL?(input: string): unknown;
}
/** 利用側が policy を差し込むグローバルスロット（全 @wcstack パッケージ共通）。 */
declare const TRUSTED_TYPES_POLICY_SLOT: unique symbol;
/** 利用側が注入した policy。 */
declare function getTrustedTypesPolicy(): IWcsTrustedTypesPolicy | null;
/** 利用側 policy を設定する（`null` で解除）。 */
declare function setTrustedTypesPolicy(policy: IWcsTrustedTypesPolicy | null): void;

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
declare class WorkerCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _worker;
    private _message;
    private _error;
    private _errorInfo;
    private _running;
    private _src;
    private _type;
    private _name;
    private _restartOnError;
    private _maxRestarts;
    private _restartInterval;
    private _restartCount;
    private _restartTimer;
    private _gen;
    private _starting;
    private _ready;
    /**
     * Whether `[wcs/command-not-ready]` was said in this outage: a `post()` refused because the
     * element is not ready loses what it carried, and `error` alone told only a page that binds it.
     * Said once per outage (docs/v4-direction-2026-10.md, the I/O command policy): a worker starting
     * resets it. Once per element was once per page life — a route puts the same element back on
     * every entry, so the next outage's lost message went unsaid (docs/seam-apps.md, shift-desk).
     */
    private _toldNotReady;
    /** Whether `[wcs/post-uncloneable]` was said for this element. */
    private _toldUncloneable;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    observe(): Promise<void>;
    get message(): any;
    get error(): WcsWorkerErrorDetail | null;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-worker:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    get running(): boolean;
    private _setMessage;
    private _setError;
    private _commitErrorInfo;
    private _setRunning;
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
    start(src: string, options?: WcsWorkerStartOptions): void;
    /**
     * Post a structured-cloneable value to the worker. The optional `transfer`
     * list moves ownership of `Transferable`s (ArrayBuffer, MessagePort, ...) — the
     * escape hatch the declarative layer cannot express. Never throws: a
     * non-cloneable value surfaces as `DataCloneError` and posting with no running
     * worker surfaces an `InvalidStateError`, both through `error`.
     */
    post(data: any, transfer?: Transferable[]): void;
    private _warnUncloneable;
    private _warnNotReady;
    /** Terminate the worker. Idempotent — a no-op when none is running. */
    terminate(): void;
    /**
     * Tear the Core down for a disconnected Shell: terminate the worker and reset
     * the error shadow (both `error` and its derived `errorInfo`). Only that
     * error/errorInfo clear is silent — it mutates the shadows without dispatching.
     * Terminating a *running* worker still dispatches
     * `wcs-worker:running-changed` (true→false) via `_terminateWorker`, so a
     * dispose on a worker that was live does emit one event on the (now
     * disconnected) element; only a no-op dispose (no worker running) is fully
     * silent.
     *
     * Asymmetry by design: `_message` is deliberately NOT reset. `error` is
     * transient state — a stale error from a previous worker would mislead after a
     * reconnect, so it is cleared. `message` is the last value received (an event
     * payload); it is retained as the Core's last-known datum and is naturally
     * overwritten by the next incoming message.
     */
    dispose(): void;
    private _spawn;
    private _onMessage;
    private _onMessageError;
    private _onError;
    private _scheduleRestart;
    private _clearRestartTimer;
    private _terminateWorker;
    private _normalizeError;
}

declare class WcsWorker extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _connectedCallbackPromise;
    private _everConnected;
    private _startPending;
    private _internals;
    constructor();
    get connectedCallbackPromise(): Promise<void>;
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get src(): string;
    set src(value: string | null | undefined);
    get type(): WorkerType;
    set type(value: WorkerType | null | undefined);
    get name(): string;
    set name(value: string | null | undefined);
    get manual(): boolean;
    set manual(value: boolean | null | undefined);
    get keepAlive(): boolean;
    set keepAlive(value: boolean | null | undefined);
    get restartOnError(): boolean;
    set restartOnError(value: boolean | null | undefined);
    get maxRestarts(): number;
    set maxRestarts(value: number | null | undefined);
    get restartInterval(): number;
    set restartInterval(value: number | null | undefined);
    get message(): any;
    get error(): WcsWorkerErrorDetail | null;
    get errorInfo(): WcsIoErrorInfo | null;
    get running(): boolean;
    start(): void;
    post(data: any, transfer?: Transferable[]): void;
    terminate(): void;
    attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void;
    private _scheduleStart;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

/**
 * workerCapabilities.ts
 *
 * Worker node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。worker は所有する子スレッドに対する command 駆動(start / post / terminate)
 * であり、競合する複数 operation を lane 管理する必要が無い(post は fire-and-forget、
 * start は張り替えを冪等ガード)ため lane は持たず、error taxonomy(errorInfo)のみを採用する。
 */

/** 安定した worker error code(taxonomy)。値は公開キーとして固定。 */
declare const WCS_WORKER_ERROR_CODE: {
    /** `Worker` コンストラクタ不在(SSR / 非対応環境で構築が投げる)。 */
    readonly CapabilityMissing: "capability-missing";
    /** `start(src)` の `src` 未指定(TypeError "src is required.")。 */
    readonly InvalidArgument: "invalid-argument";
    /** worker スクリプトの uncaught error / messageerror / post 失敗 / 構築失敗など。 */
    readonly WorkerError: "worker-error";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-worker": WcsWorker;
    }
}

export { TRUSTED_TYPES_POLICY_SLOT, WCS_WORKER_ERROR_CODE, WcsWorker, WorkerCore, bootstrapWorker, getConfig, getTrustedTypesPolicy, setTrustedTypesPolicy };
export type { IWcsTrustedTypesPolicy, IWritableConfig, IWritableTagNames, WcsIoErrorInfo, WcsIoErrorPhase, WcsWorkerCommands, WcsWorkerCoreCommands, WcsWorkerCoreValues, WcsWorkerErrorDetail, WcsWorkerInputs, WcsWorkerStartOptions, WcsWorkerValues };
