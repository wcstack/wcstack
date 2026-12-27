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
    readonly storage: string;
}
interface IWritableTagNames {
    storage?: string;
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

type StorageType = "local" | "session";
/**
 * Error returned when a storage operation fails. `operation` names the failing
 * call: `load` / `save` / `remove`, or `type` for an invalid `type` assignment
 * (a value other than `"local"` / `"session"`).
 */
interface WcsStorageError {
    operation: "load" | "save" | "remove" | "type";
    message: string;
}
/**
 * Value types for StorageCore (headless) — the async state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 */
interface WcsStorageCoreValues<T = unknown> {
    value: T;
    loading: boolean;
    error: WcsStorageError | Error | null;
    /** Additive failure taxonomy derived from `error` (stable code / phase / recoverable). */
    errorInfo: WcsIoErrorInfo | null;
    /** The stored text that `json` or `validate` refused, until a load reads one it takes. */
    rejected: string | null;
}
/**
 * Value types for the Shell (`<wcs-storage>`) — extends Core with `trigger`.
 * Use with framework adapters for compile-time type checking.
 */
interface WcsStorageValues<T = unknown> extends WcsStorageCoreValues<T> {
    trigger: boolean;
}

declare function bootstrapStorage(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

declare class StorageCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _value;
    private _loading;
    private _error;
    private _errorInfo;
    private _key;
    /** Whether `[wcs/storage-unserializable]` was said for this element. */
    private _toldUnkept;
    /** Whether `[wcs/command-not-ready]` was said in this outage (an operation without a key; a key resets it). */
    private _toldNoKey;
    private _type;
    /** What another tab saved last. */
    private _received;
    /** The text of the last answer, its time, and how many came in a row. */
    private _answer;
    private _answeredAt;
    private _answers;
    /** This key's exchange did not end: its answers are no longer saved. */
    private _endless;
    private _json;
    private _validate;
    /** The text `_value` was read from (or that was refused), to judge again; null once the page saved or staged another. */
    private _raw;
    private _rejected;
    private _storageListener;
    private _gen;
    private _op;
    private _ready;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    observe(): Promise<void>;
    dispose(): void;
    get value(): any;
    set value(v: any);
    get loading(): boolean;
    get error(): any;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-storage:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    get key(): string;
    set key(value: string);
    get type(): StorageType;
    set type(value: StorageType);
    /** Whether what is stored has to be JSON: a text that is not is refused, and a string is saved as JSON too. */
    get json(): boolean;
    set json(value: boolean);
    /** `(value) => boolean`, at once: what is stored becomes `value` only where it answers true. */
    get validate(): ((value: any) => unknown) | null;
    set validate(fn: ((value: any) => unknown) | null | undefined);
    get rejected(): string | null;
    private _judgeAgain;
    private _getStorage;
    private _setLoading;
    private _setError;
    private _commitErrorInfo;
    private _toStorageError;
    private _errName;
    private _setRejected;
    private _tellRejected;
    private _setValue;
    private _tellValue;
    private _tell;
    load(): any;
    private _tellRead;
    private _read;
    save(value: any): void;
    private _isEndless;
    private _warnEndless;
    private _warnNoKey;
    private _warnUnkept;
    remove(): void;
    startSync(): void;
    stopSync(): void;
}

declare class Storage extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _trigger;
    private _connectedCallbackPromise;
    private _internals;
    private _everConnected;
    private _loadPending;
    private _toldKey;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    private _syncCore;
    get storageKey(): string;
    set storageKey(value: string | null | undefined);
    /**
     * @deprecated Removed in 5.0: the key is `storageKey` (docs/migration-v5.md#storage-key). Reading it gives
     * `undefined`; an assignment sets nothing and is told.
     */
    get key(): undefined;
    set key(value: unknown);
    private _refuseKey;
    get type(): StorageType;
    set type(value: StorageType | null | undefined);
    private _warnedType;
    private _checkType;
    /** Whether what is stored has to be JSON (attribute `json`): a text that is not JSON is refused. Since 5.1 (#945). */
    get json(): boolean;
    set json(value: boolean | null | undefined);
    /**
     * `(value) => boolean`: what is stored becomes `value` only where it answers true. Since 5.1 (#945). Bind it before
     * `value:` — the element has loaded by then, and judges what it holds again, before `value:` hands it over.
     */
    get validate(): ((value: any) => unknown) | null;
    set validate(fn: ((value: any) => unknown) | null | undefined);
    /** The stored text that was refused, until a load reads one it takes. Since 5.1 (#945). */
    get rejected(): string | null;
    get value(): any;
    set value(v: any);
    get loading(): boolean;
    get error(): any;
    get errorInfo(): WcsIoErrorInfo | null;
    get connectedCallbackPromise(): Promise<void>;
    get manual(): boolean;
    set manual(value: boolean | null | undefined);
    get trigger(): boolean;
    set trigger(value: boolean);
    load(): any;
    save(): void;
    remove(): void;
    attributeChangedCallback(name: string, _oldValue: string | null, _newValue: string | null): void;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
    private _scheduleLoad;
}

/**
 * storageCapabilities.ts
 *
 * Storage node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。storage の load / save / remove は同期で互いに競合しないため lane は
 * 持たず、error taxonomy(errorInfo)のみを採用する。
 */

/** 安定した storage error code(taxonomy)。値は公開キーとして固定。 */
declare const WCS_STORAGE_ERROR_CODE: {
    /** `key` 未設定 / 不正な `type` などの入力不備。retry では回復しない。 */
    readonly InvalidArgument: "invalid-argument";
    /** `QuotaExceededError` — 容量超過。空きを作れば回復しうる(環境要因)。 */
    readonly QuotaExceeded: "quota-exceeded";
    /** `SecurityError` — storage アクセス拒否(cookie 無効 / third-party context 等)。retry では回復しない。 */
    readonly NotAllowed: "not-allowed";
    /** 他のタブと互いの保存を上書きし合って止まらないため、応えの保存をやめた(#963)。retry では回復しない。 */
    readonly SaveLoop: "save-loop";
    /** 保存されていた文字列を受け取らなかった(`json` で JSON でない / `validate` が拒んだ。#945)。retry では回復しない。 */
    readonly InvalidData: "invalid-data";
    /** その他の caught 例外。 */
    readonly StorageError: "storage-error";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-storage": Storage;
    }
}

export { StorageCore, WCS_STORAGE_ERROR_CODE, Storage as WcsStorage, bootstrapStorage, getConfig };
export type { IWritableConfig, IWritableTagNames, StorageType, WcsIoErrorInfo, WcsIoErrorPhase, WcsStorageCoreValues, WcsStorageError, WcsStorageValues };
