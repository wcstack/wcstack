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
    readonly clipboard: string;
}
interface IWritableTagNames {
    clipboard?: string;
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
 * Permission state for the Clipboard API, mirroring the Permissions API
 * `PermissionState` plus `"unsupported"` for environments without
 * `navigator.permissions` (or where the `clipboard-read` / `clipboard-write`
 * permissions cannot be queried — e.g. Firefox, which does not expose them).
 */
type ClipboardPermissionState = "prompt" | "granted" | "denied" | "unsupported";
/**
 * Normalized snapshot of a single `ClipboardItem` read via `read()`. Unlike the
 * live `ClipboardItem` (whose `getType()` returns a fresh promise each call),
 * every representation is eagerly resolved to a `Blob` so the data can flow
 * through declarative binding without further async work.
 */
interface WcsClipboardReadItem {
    /** MIME types present in this item (e.g. `["text/plain", "text/html"]`). */
    types: string[];
    /** Resolved blobs keyed by MIME type. */
    data: Record<string, Blob>;
}
/**
 * Payload carried by the `wcs-clipboard:read` event — the result of a
 * `readText()` or `read()` call.
 *
 * - `text` is the `text/plain` content when available (always set by
 *   `readText()`, and extracted from a `text/plain` representation by `read()`),
 *   otherwise `null`.
 * - `items` is the structured snapshot from a rich `read()`, or `null` for a
 *   plain `readText()`.
 */
interface WcsClipboardReadDetail {
    text: string | null;
    items: WcsClipboardReadItem[] | null;
}
/**
 * Normalized Clipboard API failure. `name` mirrors the `DOMException.name`
 * (e.g. `NotAllowedError`, `NotFoundError`); `unsupported` is surfaced as
 * `NotSupportedError` when `navigator.clipboard` is absent (non-secure context
 * or unsupported browser).
 */
interface WcsClipboardErrorDetail {
    name: string;
    message: string;
}
/**
 * Value types for ClipboardCore (headless) — the observable state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 *
 * @example
 * ```typescript
 * const core = new ClipboardCore();
 * bind(core, (name: keyof WcsClipboardCoreValues, value) => { ... });
 * ```
 */
interface WcsClipboardCoreValues {
    text: string | null;
    items: WcsClipboardReadItem[] | null;
    loading: boolean;
    error: WcsClipboardErrorDetail | null;
    /** Last failure's serializable taxonomy (stable code/phase/recoverable), or null. */
    errorInfo: WcsIoErrorInfo | null;
    readPermission: ClipboardPermissionState;
    writePermission: ClipboardPermissionState;
    monitoring: boolean;
    copied: string | null;
    cut: string | null;
    pasted: string | null;
}
/**
 * Value types for the Shell (`<wcs-clipboard>`) — identical observable surface
 * to the Core.
 */
type WcsClipboardValues = WcsClipboardCoreValues;
interface WcsClipboardInputs {
    /**
     * When present, start monitoring document `copy` / `cut` / `paste` events on
     * connect, publishing them as the `copied` / `cut` / `pasted` properties.
     */
    monitor: boolean;
}
interface WcsClipboardCoreCommands {
    writeText(text: string): Promise<void>;
    write(items: ClipboardItem[]): Promise<void>;
    readText(): Promise<void>;
    read(): Promise<void>;
    startMonitor(): void;
    stopMonitor(): void;
}
/** Commands exposed on the Shell — identical surface to the Core. */
type WcsClipboardCommands = WcsClipboardCoreCommands;

declare function bootstrapClipboard(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

/**
 * Headless clipboard primitive. A thin, framework-agnostic wrapper around the
 * Clipboard API exposed through the wc-bindable protocol.
 *
 * It has two surfaces, mirroring the two distinct shapes of clipboard access:
 * - **commands** — `writeText()` / `write()` push to the clipboard;
 *   `readText()` / `read()` pull from it. These are the `state → element`
 *   (command-token) and `element → state` (read result) paths. All four are
 *   async and never reject: failures surface through the `error` property so
 *   they flow into the declarative state, symmetrical with FetchCore /
 *   GeolocationCore.
 * - **monitor** — `startMonitor()` / `stopMonitor()` subscribe to the document's
 *   `copy` / `cut` / `paste` events and republish them as the `copied` / `cut` /
 *   `pasted` properties (like TimerCore's continuous `start()` / `stop()`),
 *   toggling the `monitoring` flag. This is the event-token showcase: a user
 *   paste flows element → state declaratively.
 *
 * Clipboard also has permission gates, like GeolocationCore but doubled: read
 * and write are separate permissions (`clipboard-read` / `clipboard-write`).
 * `readPermission` / `writePermission` reflect `navigator.permissions.query`
 * (`prompt` / `granted` / `denied`, or `unsupported`) and track their live
 * `change` events.
 */
declare class ClipboardCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _text;
    private _items;
    private _loading;
    private _error;
    private _errorInfo;
    private _readPermission;
    private _writePermission;
    private _monitoring;
    private _copied;
    private _cut;
    private _pasted;
    private _readStatus;
    private _writeStatus;
    private _permissionSubscribed;
    private _permGen;
    private _acqGen;
    private _running;
    private _errorSeq;
    private _ready;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    observe(): Promise<void>;
    get text(): string | null;
    get items(): WcsClipboardReadItem[] | null;
    get loading(): boolean;
    get error(): WcsClipboardErrorDetail | null;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Exposed as an additive wc-bindable property (event
     * `wcs-clipboard:error-info-changed`), derived from the normalized `error`; the
     * existing `error` property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    get readPermission(): ClipboardPermissionState;
    get writePermission(): ClipboardPermissionState;
    get monitoring(): boolean;
    get copied(): string | null;
    get cut(): string | null;
    get pasted(): string | null;
    private _setRead;
    private _setLoading;
    private _setError;
    private _commitErrorInfo;
    private _setReadPermission;
    private _setWritePermission;
    private _setMonitoring;
    private _tellMonitoring;
    private _setCopied;
    private _setCut;
    private _setPasted;
    /**
     * Write plain text to the clipboard. Resolves once the write settles or fails
     * — never rejects: failures surface through `error`. Requires transient
     * activation (a user gesture), so call from a click handler / command-token.
     */
    writeText(text: string): Promise<void>;
    /**
     * Write rich `ClipboardItem`s (images, HTML, multiple MIME types) to the
     * clipboard. Resolves once the write settles or fails — never rejects.
     */
    write(items: ClipboardItem[]): Promise<void>;
    /**
     * Read plain text from the clipboard, publishing it via `text` and the
     * `wcs-clipboard:read` event. Resolves once the read settles or fails — never
     * rejects. Requires focus + read permission.
     */
    readText(): Promise<void>;
    /**
     * Read rich `ClipboardItem`s from the clipboard, eagerly resolving every
     * representation to a `Blob`. A `text/plain` representation is also surfaced
     * via `text`. Resolves once the read settles or fails — never rejects.
     */
    read(): Promise<void>;
    /**
     * Begin monitoring document `copy` / `cut` / `paste` events, republishing
     * them as the `copied` / `cut` / `pasted` properties. Idempotent while already
     * monitoring (mirrors GeolocationCore.watch()).
     */
    startMonitor(): void;
    stopMonitor(): void;
    /**
     * Re-establish the permission `change` subscriptions after a dispose() — e.g.
     * the Shell element was disconnected and then reconnected (reparented). No-op
     * while a subscription is already live, so the first connect after
     * construction does not double-subscribe.
     */
    reinitPermission(): void;
    /**
     * Detach the live permission `change` listeners and any monitor listeners, and
     * neutralize in-flight async ops. Call from the Shell's `disconnectedCallback`
     * so a removed element does not leak subscriptions or dispatch on a torn-down
     * element. A later reconnect can re-subscribe via reinitPermission().
     */
    dispose(): void;
    private _runWrite;
    private _runRead;
    /**
     * Shared async-op lifecycle for read/write: capability check, loading toggle,
     * generation guard, never-reject error handling. When `op` returns a read
     * detail it is published; when it returns null (a write) nothing is published.
     * Operations may overlap: `loading` stays true until the last of them has ended,
     * and the outputs are what arrived last.
     */
    private _runOp;
    private _onCopy;
    private _onCut;
    private _onPaste;
    private _removeMonitorListeners;
    private _selectionText;
    private _initPermissions;
    private _queryPermission;
    private _onReadChange;
    private _onWriteChange;
    private _hasClipboard;
    private _normalizeItems;
    private _normalizeError;
    private _unsupportedError;
}

declare class WcsClipboard extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    private _core;
    private _connectedCallbackPromise;
    private _monitorPending;
    private _internals;
    constructor();
    get connectedCallbackPromise(): Promise<void>;
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get monitor(): boolean;
    /**
     * Reflects the `monitor` boolean attribute only — it does NOT start or stop
     * monitoring by itself. The attribute is read at connect time — in the
     * microtask connectedCallback queues, so a write in the same task as the
     * insertion still counts (see _scheduleMonitor); toggling `el.monitor` after
     * that just flips the attribute. To start/stop monitoring imperatively, call
     * `startMonitor()` / `stopMonitor()`.
     *
     * `null` removes the attribute (the default, off); `undefined` restores the
     * attribute the element started with (wc-bindable producer guidance P1;
     * @wcstack/state, React 19 and a direct assignment deliver it).
     */
    set monitor(value: boolean | null | undefined);
    get text(): string | null;
    get items(): WcsClipboardReadItem[] | null;
    get loading(): boolean;
    get error(): WcsClipboardErrorDetail | null;
    get errorInfo(): WcsIoErrorInfo | null;
    get readPermission(): ClipboardPermissionState;
    get writePermission(): ClipboardPermissionState;
    get monitoring(): boolean;
    get copied(): string | null;
    get cut(): string | null;
    get pasted(): string | null;
    writeText(text: string): Promise<void>;
    write(items: ClipboardItem[]): Promise<void>;
    readText(): Promise<void>;
    read(): Promise<void>;
    startMonitor(): void;
    stopMonitor(): void;
    connectedCallback(): void;
    private _scheduleMonitor;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

/**
 * clipboardCapabilities.ts
 *
 * Clipboard node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。clipboard の read/write は concurrent-independent(競合しない)ため lane
 * は持たず、error taxonomy(errorInfo)のみを採用する。
 */

/** 安定した clipboard error code(taxonomy)。値は公開キーとして固定。 */
declare const WCS_CLIPBOARD_ERROR_CODE: {
    readonly CapabilityMissing: "capability-missing";
    readonly NotAllowed: "not-allowed";
    readonly ClipboardError: "clipboard-error";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-clipboard": WcsClipboard;
    }
}

export { ClipboardCore, WCS_CLIPBOARD_ERROR_CODE, WcsClipboard, bootstrapClipboard, getConfig };
export type { ClipboardPermissionState, IWritableConfig, IWritableTagNames, WcsClipboardCommands, WcsClipboardCoreCommands, WcsClipboardCoreValues, WcsClipboardErrorDetail, WcsClipboardInputs, WcsClipboardReadDetail, WcsClipboardReadItem, WcsClipboardValues, WcsIoErrorInfo, WcsIoErrorPhase };
