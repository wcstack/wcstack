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
    readonly permission: string;
}
interface IWritableTagNames {
    permission?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

/**
 * Permission state mirroring the Permissions API `PermissionState`
 * (`"prompt"` / `"granted"` / `"denied"`) plus `"unsupported"` for environments
 * without `navigator.permissions`, or where the requested permission name cannot
 * be queried (the browser rejects the descriptor). This is the same four-value
 * surface used by `@wcstack/geolocation` and `@wcstack/clipboard`.
 */
type PermissionStateOrUnsupported = "prompt" | "granted" | "denied" | "unsupported";
/**
 * Why `state` is `"unsupported"` (`null` while it is not):
 * - `"policy-blocked"` — a Permissions-Policy turns the feature off for this page
 *   (the server's header, or an `<iframe>` without `allow`).
 * - `"insecure-context"` — the page is not a secure context.
 * - `"no-permissions-api"` — the browser has no `navigator.permissions.query`.
 * - `"unknown-name"` — the browser rejected the permission name, or `name` is empty.
 *
 * The last two say that the browser cannot tell, not that the feature is absent.
 */
type WcsPermissionUnsupportedReason = "policy-blocked" | "insecure-context" | "no-permissions-api" | "unknown-name";
/**
 * Descriptor passed to `navigator.permissions.query()`. `name` is the permission
 * name (e.g. `"geolocation"`, `"notifications"`, `"camera"`). The optional fields
 * cover the descriptors that take extra members:
 * - `userVisibleOnly` — required by the `"push"` permission.
 * - `sysex` — used by the `"midi"` permission.
 *
 * Other members defined by future descriptors are allowed via the index
 * signature so the Shell can forward unknown attributes without a type change.
 */
interface WcsPermissionDescriptor {
    name: string;
    userVisibleOnly?: boolean;
    sysex?: boolean;
    [key: string]: unknown;
}
/**
 * Value types for PermissionCore (headless) — the observable state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 *
 * @example
 * ```typescript
 * const core = new PermissionCore({ name: "geolocation" });
 * bind(core, (name: keyof WcsPermissionCoreValues, value) => { ... });
 * ```
 */
interface WcsPermissionCoreValues {
    state: PermissionStateOrUnsupported;
    granted: boolean;
    denied: boolean;
    prompt: boolean;
    unsupported: boolean;
    /** Why `state` is `"unsupported"`, or `null` while it is not. */
    unsupportedReason: WcsPermissionUnsupportedReason | null;
}
/**
 * Value types for the Shell (`<wcs-permission>`) — identical observable surface
 * to the Core. The Shell adds no command-property: the Permissions API is
 * read-only, so this element is a pure element → state monitor.
 */
type WcsPermissionValues = WcsPermissionCoreValues;
/**
 * Settable input surface for the Shell (`<wcs-permission>`) — the descriptor
 * members exposed as attributes (`name`, `user-visible-only`, `sysex`). Mirrors
 * the `inputs` entries of the wc-bindable manifest; use it for compile-time typing
 * when a binding system or tooling writes these declaratively.
 */
interface WcsPermissionInputs {
    name: string;
    userVisibleOnly: boolean;
    sysex: boolean;
}

declare function bootstrapPermission(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

/**
 * Headless permission-state primitive. A thin, framework-agnostic wrapper around
 * the Permissions API exposed through the wc-bindable protocol.
 *
 * Unlike the other @wcstack IO nodes (geolocation / clipboard / sse / …), the
 * Permissions API is **read-only**: it has `query()` but no standard `request()`.
 * Asking the user for a grant is the job of the feature node (`<wcs-geo>` etc.);
 * this node only *observes*. It is therefore a pure element → state monitor with
 * **no commands** — command-token does not apply, only event-token.
 *
 * The single observable is `state` (`navigator.permissions.query(descriptor)`'s
 * `PermissionState`, or `"unsupported"`), published via the `wcs-permission:change`
 * event. `granted` / `denied` / `prompt` / `unsupported` are convenience booleans
 * derived from that one event (mirroring how GeolocationCore exposes latitude/…
 * from one `wcs-geo:position` event), so a binding like `hidden@granted` works
 * directly. The live `change` event of the PermissionStatus is tracked so a grant
 * flipping in browser settings flows into the declarative state.
 *
 * `"unsupported"` folds four different things — the page is forbidden (a
 * Permissions-Policy), the context is insecure, the browser has no Permissions API,
 * the browser rejected the name (or the name is empty). `unsupportedReason` says
 * which, through its own event (`wcs-permission:unsupported-reason-changed`),
 * dispatched before the state's event with both values already in place.
 */
declare class PermissionCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _descriptor;
    private _state;
    private _unsupportedReason;
    private _permissionStatus;
    private _permissionSubscribed;
    private _permGen;
    private _ready;
    constructor(descriptor?: WcsPermissionDescriptor | null, target?: EventTarget);
    get state(): PermissionStateOrUnsupported;
    get granted(): boolean;
    get denied(): boolean;
    get prompt(): boolean;
    get unsupported(): boolean;
    /**
     * Why `state` is `"unsupported"`: `"policy-blocked"` (a Permissions-Policy turns
     * the feature off for this page), `"insecure-context"`, `"no-permissions-api"`
     * (no `navigator.permissions.query`) or `"unknown-name"` (the browser rejected the
     * name, or it is empty). `null` while `state` is anything else.
     */
    get unsupportedReason(): WcsPermissionUnsupportedReason | null;
    /** Resolves once the current (or initial) query settles. */
    get ready(): Promise<void>;
    private _setState;
    /**
     * Start observing `descriptor` (e.g. `{ name: "geolocation" }`). Idempotent
     * while already subscribed — calling it again only updates the stored descriptor
     * for a *future* re-subscription; it does **not** re-query, even when called with
     * a different descriptor (the Shell binds at a fixed connect-time descriptor and
     * does not re-query on a `name` change in v1). To switch permission mid-life,
     * dispose() first, then observe() the new descriptor. On the first call, or after
     * a dispose(), it issues the query and subscribes to the live `change` event.
     * Returns a promise that resolves once that query settles, for SSR.
     */
    observe(descriptor: WcsPermissionDescriptor): Promise<void>;
    /**
     * Detach the live permission `change` listener. Call from the Shell's
     * `disconnectedCallback` so a removed element does not leak the subscription.
     * A later reconnect can re-subscribe via observe().
     *
     * Headless callers (using PermissionCore directly, without the Shell) own this
     * lifecycle themselves: call dispose() when the observer is no longer needed,
     * otherwise the live PermissionStatus `change` listener keeps this instance
     * reachable for as long as the status is alive. dispose() is safe to call when
     * never subscribed and may be paired with a later observe() to resume.
     */
    dispose(): void;
    private _initPermission;
    private _onPermissionChange;
}

declare class WcsPermission extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    private _core;
    private _connectedCallbackPromise;
    private _observePending;
    private _connectResolve;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get name(): string;
    set name(value: string | null | undefined);
    get userVisibleOnly(): boolean;
    set userVisibleOnly(value: boolean | null | undefined);
    get sysex(): boolean;
    set sysex(value: boolean | null | undefined);
    get state(): PermissionStateOrUnsupported;
    get granted(): boolean;
    get denied(): boolean;
    get prompt(): boolean;
    get unsupported(): boolean;
    get unsupportedReason(): WcsPermissionUnsupportedReason | null;
    get connectedCallbackPromise(): Promise<void>;
    private _descriptor;
    private _scheduleObserve;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

declare global {
    interface HTMLElementTagNameMap {
        "wcs-permission": WcsPermission;
    }
}

export { PermissionCore, WcsPermission, bootstrapPermission, getConfig };
export type { IWritableConfig, IWritableTagNames, PermissionStateOrUnsupported, WcsPermissionCoreValues, WcsPermissionDescriptor, WcsPermissionInputs, WcsPermissionUnsupportedReason, WcsPermissionValues };
