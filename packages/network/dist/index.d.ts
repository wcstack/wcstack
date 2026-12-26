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
    readonly network: string;
}
interface IWritableTagNames {
    network?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

/**
 * A single snapshot of `navigator.connection` (Network Information API), or the
 * unsupported default. `effectiveType`/`downlink`/`rtt`/`saveData` are `null`
 * when the API is absent (`supported === false`) — and each also normalizes to
 * `null` individually, even while `supported` is `true`, when the browser
 * reports that field as missing or with an unexpected type; `downlinkMax` and
 * `type` are intentionally not surfaced (see docs/network-tag-design.md §2).
 */
interface WcsNetworkSnapshot {
    effectiveType: string | null;
    downlink: number | null;
    rtt: number | null;
    saveData: boolean | null;
    supported: boolean;
    /**
     * `!navigator.onLine`, followed through the window's `online` / `offline` events. Every browser
     * has it, so it does not depend on `supported` (Network Information). `null` where there is no
     * navigator (SSR). Named `offline`, not `online`: a `data-wcs` name starting with `on` is an
     * event binding (`online:` would listen for a "line" event).
     */
    offline: boolean | null;
}
/**
 * Value types for NetworkCore (headless) — the observable state properties.
 * Use with `bind()` from a wc-bindable binding core for compile-time type checking.
 *
 * @example
 * ```typescript
 * const core = new NetworkCore();
 * bind(core, (name: keyof WcsNetworkCoreValues, value) => { ... });
 * ```
 */
type WcsNetworkCoreValues = WcsNetworkSnapshot;
/**
 * Value types for the Shell (`<wcs-network>`) — identical observable surface to
 * the Core. The Shell adds no inputs and no commands: `navigator.connection` is a
 * single global with nothing to configure and no request()-style action.
 */
type WcsNetworkValues = WcsNetworkCoreValues;

declare function bootstrapNetwork(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

/**
 * Headless Network Information primitive. A thin, framework-agnostic wrapper
 * around `navigator.connection` exposed through the wc-bindable protocol.
 *
 * Unlike most wcstack IO nodes, this Core needs no `_gen` generation guard
 * (§3.4): subscribing/unsubscribing to `navigator.connection`'s `change` event
 * is fully synchronous, so there is no asynchronous probe whose stale
 * resolution could race a dispose() (docs/network-tag-design.md §5).
 *
 * `navigator.connection` is unimplemented in Firefox/Safari — unsupported is
 * the common case here, not an edge case (docs/network-tag-design.md §0). All
 * four data fields collapse to `null` and `supported` to `false` in that case.
 */
declare class NetworkCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _snapshot;
    private _connection;
    private _subscribed;
    private _ready;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    get effectiveType(): string | null;
    get downlink(): number | null;
    get rtt(): number | null;
    get saveData(): boolean | null;
    get supported(): boolean;
    get offline(): boolean | null;
    observe(): Promise<void>;
    dispose(): void;
    /** The window the online / offline events fire on (none under SSR). Call-time, as _api(). */
    private _window;
    private _api;
    private _read;
    private _onChange;
    private _apply;
}

/**
 * `<wcs-network>` — declarative Network Information API monitor.
 *
 * The smallest Shell in the batch (docs/network-tag-design.md §9): no
 * attributes at all. `navigator.connection` is a single global with nothing to
 * configure, unlike target-based nodes (`intersection`/`resize`) or
 * descriptor-based ones (`permission`).
 */
declare class WcsNetwork extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    private _core;
    private _connectedCallbackPromise;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get effectiveType(): string | null;
    get downlink(): number | null;
    get rtt(): number | null;
    get saveData(): boolean | null;
    get supported(): boolean;
    get offline(): boolean | null;
    get connectedCallbackPromise(): Promise<void>;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

declare global {
    interface HTMLElementTagNameMap {
        "wcs-network": WcsNetwork;
    }
}

export { NetworkCore, WcsNetwork, bootstrapNetwork, getConfig };
export type { IWritableConfig, IWritableTagNames, WcsNetworkCoreValues, WcsNetworkSnapshot, WcsNetworkValues };
