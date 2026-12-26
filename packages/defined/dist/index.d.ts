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
    readonly defined: string;
}
interface IWritableTagNames {
    defined?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

/**
 * Aggregation mode across the watched tags:
 * - `"all"` — `defined` is true only once every tag has been registered.
 * - `"any"` — `defined` is true as soon as the first tag is registered.
 */
type DefinedMode = "all" | "any";
/**
 * The state snapshot carried in every `wcs-defined:change` event `detail`. The
 * wc-bindable getters read each field from this object, so all six observable
 * properties are derived from a single event (mirroring how PermissionCore
 * exposes granted/denied/… from one `change` event).
 *
 * Invariant: `total === count + pending.length + missing.length` holds at every
 * dispatch. `pending` and `missing` partition the not-yet-defined tags, split by
 * the timeout: pending = still waiting (pre-timeout), missing = given up
 * (post-timeout) or undefinable (invalid name).
 */
interface DefinedSnapshot {
    defined: boolean;
    pending: string[];
    missing: string[];
    count: number;
    total: number;
    error: string | null;
}
/**
 * Value types for DefinedCore (headless) — the observable state properties. Use
 * with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 *
 * @example
 * ```typescript
 * const core = new DefinedCore(["my-chart", "my-grid"], "all", 3000);
 * bind(core, (name: keyof WcsDefinedCoreValues, value) => { ... });
 * ```
 */
interface WcsDefinedCoreValues {
    defined: boolean;
    pending: string[];
    missing: string[];
    count: number;
    total: number;
    error: string | null;
}
/**
 * Value types for the Shell (`<wcs-defined>`) — identical observable surface to
 * the Core. The Shell adds no command-property: `whenDefined` is a pure observer,
 * so this element is a one-way element → state monitor (event-token only).
 */
type WcsDefinedValues = WcsDefinedCoreValues;
/**
 * Settable input surface for the Shell (`<wcs-defined>`) — the attributes that
 * configure what is watched. Mirrors the `inputs` entries of the wc-bindable
 * manifest; use it for compile-time typing when a binding system or tooling
 * writes these declaratively.
 */
interface WcsDefinedInputs {
    tags: string;
    mode: DefinedMode;
    timeout: number;
}

declare function bootstrapDefined(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

interface ICustomElementRegistryAdapter {
    get(name: string): CustomElementConstructor | undefined;
    whenDefined(name: string): Promise<CustomElementConstructor>;
}

/**
 * Headless custom-element readiness primitive. A thin, framework-agnostic wrapper
 * around `customElements.whenDefined()` exposed through the wc-bindable protocol.
 *
 * Like `@wcstack/permission`, this is a **one-way element → state monitor** with
 * **no commands** (event-token only): there is no imperative action to "define" a
 * tag, only observation of when registration completes. Unlike permission, the
 * underlying signal is **monotonic** — once a tag is defined it never reverts — so
 * the state machine is terminal: it settles once every tag resolves, or once the
 * optional `timeout` elapses.
 *
 * The differentiator from CSS `:not(:defined)` is **timeout-based failure
 * detection**. An autoloader-imported component whose module fails to load leaves
 * `whenDefined` pending forever; CSS can only keep hiding it. Here, the `timeout`
 * moves still-pending tags into `missing`, so a load failure becomes observable
 * state (`missing.length > 0`) that can drive a fallback UI.
 *
 * Six observable properties are all derived from a single `wcs-defined:change`
 * event whose `detail` is the full {@link DefinedSnapshot} (mirroring how
 * PermissionCore exposes granted/denied/… from one event). At every dispatch the
 * invariant `total === count + pending.length + missing.length` holds; `pending`
 * and `missing` partition the not-yet-defined tags, split by the timeout.
 */
declare class DefinedCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _defined;
    private _pending;
    private _missing;
    private _count;
    private _total;
    private _error;
    private _mode;
    private _timeoutId;
    private _subscribed;
    private _gen;
    private _publishedKey;
    private _ready;
    private _resolveReady;
    /**
     * @param tags     Tag names to watch. If supplied, the watch starts immediately
     *                 (headless ergonomics); omit it and drive the first watch via
     *                 {@link observe} (the Shell does this from connectedCallback).
     * @param mode     Aggregation mode: `"all"` (default) or `"any"`.
     * @param timeoutMs Milliseconds before still-pending tags move to `missing`.
     *                 `0` (default) waits forever. Negative/non-finite are not
     *                 normalized here — pass a sane value (the Shell normalizes).
     * @param target   Optional EventTarget that `wcs-defined:change` is dispatched
     *                 on. Defaults to the Core itself. The Shell passes the custom
     *                 element so events bubble from the DOM node; direct (headless)
     *                 users normally leave it undefined and listen on the Core.
     * @param registry Registry to watch. Omit for the global one; the Shell passes
     *                 the registry its own subtree resolves against, so a scoped
     *                 registry gates on the definitions that tree can actually see.
     *                 An explicit `null` means no registry governs the tags.
     */
    constructor(tags?: string[], mode?: DefinedMode, timeoutMs?: number, target?: EventTarget, registry?: ICustomElementRegistryAdapter | null);
    get defined(): boolean;
    get pending(): string[];
    get missing(): string[];
    get count(): number;
    get total(): number;
    get error(): string | null;
    /** Resolves once the current (or initial) watch settles. */
    get ready(): Promise<void>;
    /**
     * Start watching `tags` under `mode` with an optional `timeoutMs`. Idempotent
     * while already subscribed — a second call is a no-op that just returns the live
     * `ready`. To switch config mid-life, dispose() first, then observe() again (the
     * Shell does so when tags / mode / timeout change on a connected element). Returns a promise that resolves once the watch settles, for SSR.
     */
    observe(tags: string[], mode: DefinedMode, timeoutMs: number, registry?: ICustomElementRegistryAdapter | null): Promise<void>;
    /**
     * Stop the current watch: clear the timeout and invalidate any in-flight
     * whenDefined()/timeout callbacks (via the generation counter) so they no longer
     * mutate state. Call from the Shell's `disconnectedCallback`. A later observe()
     * can re-establish the watch. Safe to call when never subscribed.
     */
    dispose(): void;
    private _init;
    private _recompute;
    private _markInvalid;
    private _appendError;
    private _snapshot;
    private _publish;
    private _finishIfDone;
}

declare class WcsDefined extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    private _core;
    private _connectedCallbackPromise;
    private _internals;
    private _watching;
    private _observePending;
    private _resolveWatch;
    static get observedAttributes(): string[];
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get tags(): string;
    set tags(value: string | null | undefined);
    get mode(): DefinedMode;
    set mode(value: DefinedMode | null | undefined);
    get timeout(): number;
    set timeout(value: number | null | undefined);
    get defined(): boolean;
    get pending(): string[];
    get missing(): string[];
    get count(): number;
    get total(): number;
    get error(): string | null;
    get connectedCallbackPromise(): Promise<void>;
    private _parseTags;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
    attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void;
    private _scheduleObserve;
}

declare global {
    interface HTMLElementTagNameMap {
        "wcs-defined": WcsDefined;
    }
}

export { DefinedCore, WcsDefined, bootstrapDefined, getConfig };
export type { DefinedMode, DefinedSnapshot, IWritableConfig, IWritableTagNames, WcsDefinedCoreValues, WcsDefinedInputs, WcsDefinedValues };
