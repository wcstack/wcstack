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
    readonly idle: string;
}
interface IWritableTagNames {
    idle?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

type IdleUserState = "active" | "idle";
type IdleScreenState = "locked" | "unlocked";
/**
 * Value types for IdleCore (headless) — the observable state properties.
 * Permission state (granted/denied/prompt) is intentionally NOT included here
 * — compose with `<wcs-permission name="idle-detection">` instead
 * (docs/idle-detection-tag-design.md §0/§2).
 */
interface WcsIdleCoreValues {
    userState: IdleUserState | null;
    screenState: IdleScreenState | null;
    active: boolean;
    error: any;
    /** Additive failure taxonomy derived from `error` (stable code / phase / recoverable). */
    errorInfo: WcsIoErrorInfo | null;
}
/**
 * Value types for the Shell (`<wcs-idle>`) — identical observable surface to
 * the Core.
 */
type WcsIdleValues = WcsIdleCoreValues;

declare function bootstrapIdle(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

/**
 * Headless Idle Detection primitive. A thin, framework-agnostic wrapper around
 * `IdleDetector` exposed through the wc-bindable protocol.
 *
 * Reference implementation for batch2's "gesture-gated permission" archetype
 * (docs/idle-detection-tag-design.md). `requestPermission()` wraps the static,
 * user-gesture-gated `IdleDetector.requestPermission()` — this Core never
 * calls it automatically; the caller must invoke it from within a real
 * gesture handler.
 *
 * Deliberately does NOT track the 4-value permission state (prompt/granted/
 * denied/unsupported) itself: `navigator.permissions.query({name:
 * "idle-detection"})` exists, so compose with `<wcs-permission
 * name="idle-detection">` for that instead (§0). This Core only exposes the
 * actual idle state (userState/screenState) plus the one-time
 * requestPermission()/start()/stop() actions.
 */
declare class IdleCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _userState;
    private _screenState;
    private _error;
    private _errorInfo;
    private _detector;
    private _abortController;
    private _gen;
    private _ready;
    /**
     * Whether `[wcs/command-not-ready]` was said in this outage: a `start()` refused for want of the
     * idle-detection permission detects nothing, and `error` alone told only a page that binds it
     * (as `<wcs-notify>`'s `notify()`, docs/v4-direction-2026-10.md, the I/O command policy). Said
     * once per outage: a `start()` that succeeds resets it. A missing API is not warned about: that
     * is the `unsupported` path (`error`, `capability-missing`), not a command that came too early.
     */
    private _toldNotReady;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    get userState(): IdleUserState | null;
    get screenState(): IdleScreenState | null;
    get active(): boolean;
    get error(): any;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-idle:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    observe(): Promise<void>;
    dispose(): void;
    private _api;
    private _setState;
    private _setError;
    private _errorInfoMessage;
    private _commitErrorInfo;
    /**
     * Wraps the static, user-gesture-gated `IdleDetector.requestPermission()`.
     * MUST be invoked from within a real user gesture handler by the caller —
     * this Core cannot manufacture one. never-throw: a gesture-context
     * rejection resolves to `"denied"` and lands in `error`. Gesture violation
     * and an actual "denied" outcome are not distinguished — both mean "not
     * usable right now" (§4.1).
     */
    requestPermission(): Promise<"granted" | "denied">;
    /**
     * Start an idle-detection session. `threshold` (ms) must be >= 60000 per
     * spec — not validated here (§3): an out-of-range value is left to the
     * browser's own TypeError, which never-throw absorbs into `error`.
     */
    start(threshold?: number): Promise<void>;
    private _warnNotReady;
    /** Stop the current session (if any) and detach its listener. Safe to call when not started. */
    stop(): void;
    private _onChange;
}

/**
 * `<wcs-idle>` — declarative Idle Detection API primitive.
 *
 * Does NOT auto-start on connect (docs/idle-detection-tag-design.md §6): the
 * permission gate sits in front of `start()`, so an unconditional
 * connectedCallback start would be guaranteed to fail before permission is
 * granted. Callers drive `requestPermission()` → `start()` explicitly, e.g.
 * from a click handler.
 *
 * Compose with `<wcs-permission name="idle-detection">` for prompt/granted/
 * denied status — this Shell only exposes the actual idle state.
 */
declare class WcsIdle extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    private _core;
    private _connectedCallbackPromise;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    /**
     * Minimum idle time (ms) before `userState` becomes `"idle"`. This value is
     * read only at `start()` time — there is no `attributeChangedCallback`
     * (deliberately not declared in `observedAttributes`, mirroring
     * `<wcs-gyroscope>`'s `frequency`), so mutating the attribute/property on an
     * already-running session has no effect until the caller `stop()`s and
     * `start()`s again.
     */
    get threshold(): number;
    set threshold(value: number | null | undefined);
    get userState(): IdleUserState | null;
    get screenState(): IdleScreenState | null;
    get active(): boolean;
    get error(): any;
    get errorInfo(): WcsIoErrorInfo | null;
    get connectedCallbackPromise(): Promise<void>;
    requestPermission(): Promise<"granted" | "denied">;
    start(threshold?: unknown): Promise<void>;
    stop(): void;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

/**
 * idleCapabilities.ts
 *
 * Idle Detection node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。idle は requestPermission()/start()/stop() の単一コマンド経路で、競合する
 * operation を持たない(2 回目の start() は前を stop() してから開始する supersede)ため
 * lane は持たず、error taxonomy(errorInfo)のみを採用する。
 *
 * この node の `_setError` は 2 形態の入力を受ける:
 *   1. synthetic な非対応マーカー(`{ message: "IdleDetector is not supported…" }`、
 *      `.name` 無し)— `globalThis.IdleDetector` 不在。
 *   2. caught された rejection を包んだ `{ error: e }`(`e.name` が実 Error.name)。
 * 両者を message coupling 無しに弁別するため、呼び出し側が明示的な `name` ヒントを渡す
 * (storage の `deriveStorageErrorInfo(error, name)` / screen-orientation と同じ
 * discriminator 技法)。非対応経路は `"unsupported"` を、caught 経路は wrap した
 * `e?.name` を渡す。
 *
 * requestPermission()/start() の実 rejection 名は spec のとおり gesture 文脈外 /
 * 権限未許可で `NotAllowedError`。それ以外(生の Error / TypeError(threshold 不正)/
 * `.name` 欠如の nullish reject 等)は一括して `idle-error`。
 */

/** 安定した idle error code(taxonomy)。値は公開キーとして固定。 */
declare const WCS_IDLE_ERROR_CODE: {
    /** Idle Detection API 非対応(`globalThis.IdleDetector` 不在)。 */
    readonly CapabilityMissing: "capability-missing";
    /** `NotAllowedError` — 権限拒否 / user-gesture 文脈外。retry では回復しない。 */
    readonly NotAllowed: "not-allowed";
    /** その他の requestPermission()/start() 失敗(生 throw / TypeError / nullish reject 等)。 */
    readonly IdleError: "idle-error";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-idle": WcsIdle;
    }
}

export { IdleCore, WCS_IDLE_ERROR_CODE, WcsIdle, bootstrapIdle, getConfig };
export type { IWritableConfig, IWritableTagNames, IdleScreenState, IdleUserState, WcsIdleCoreValues, WcsIdleValues, WcsIoErrorInfo, WcsIoErrorPhase };
