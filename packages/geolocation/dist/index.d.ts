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
    readonly geo: string;
}
interface IWritableTagNames {
    geo?: string;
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
 * Permission state for the Geolocation API, mirroring the Permissions API
 * `PermissionState` plus `"unsupported"` for environments without
 * `navigator.permissions` (or where the `geolocation` permission cannot be
 * queried).
 */
type GeoPermissionState = "prompt" | "granted" | "denied" | "unsupported";
/**
 * Payload carried by the `wcs-geo:position` event — a structured-clone-friendly
 * snapshot of `GeolocationPosition`. Unlike the live `GeolocationCoordinates`
 * object, every field is a plain value so it can flow through data binding and
 * be serialized.
 *
 * The coordinate fields are intentionally exposed twice: flattened at the top
 * level (so `latitude` / `longitude` bind directly) and nested under `coords`
 * (a `GeolocationPosition`-compatible copy, for consumers that expect the
 * native shape). The two views always hold the same values.
 */
interface WcsGeoPositionDetail {
    latitude: number;
    longitude: number;
    accuracy: number;
    altitude: number | null;
    altitudeAccuracy: number | null;
    heading: number | null;
    speed: number | null;
    timestamp: number;
    coords: WcsGeoCoords;
}
interface WcsGeoCoords {
    latitude: number;
    longitude: number;
    accuracy: number;
    altitude: number | null;
    altitudeAccuracy: number | null;
    heading: number | null;
    speed: number | null;
}
/**
 * Normalized `GeolocationPositionError`. `code` mirrors the spec constants
 * (PERMISSION_DENIED=1, POSITION_UNAVAILABLE=2, TIMEOUT=3); `unsupported` is
 * surfaced via code 2 with a descriptive message when `navigator.geolocation`
 * is absent.
 */
interface WcsGeoErrorDetail {
    code: number;
    message: string;
}
/**
 * Options accepted by `getCurrentPosition` / `watch`, mirroring
 * `PositionOptions`.
 */
interface GeoOptions {
    enableHighAccuracy?: boolean;
    timeout?: number;
    maximumAge?: number;
}
/**
 * Value types for GeolocationCore (headless) — the observable state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 *
 * @example
 * ```typescript
 * const core = new GeolocationCore();
 * bind(core, (name: keyof WcsGeoCoreValues, value) => { ... });
 * ```
 */
interface WcsGeoCoreValues {
    position: WcsGeoPositionDetail | null;
    latitude: number | null;
    longitude: number | null;
    accuracy: number | null;
    coords: WcsGeoCoords | null;
    timestamp: number | null;
    watching: boolean;
    loading: boolean;
    error: WcsGeoErrorDetail | null;
    permission: GeoPermissionState;
    /** Last failure's serializable taxonomy (stable code/phase/recoverable), or null. */
    errorInfo: WcsIoErrorInfo | null;
}
/**
 * Value types for the Shell (`<wcs-geo>`) — identical observable surface to the
 * Core, plus the DOM-driven `trigger` command-property.
 */
interface WcsGeoValues extends WcsGeoCoreValues {
    trigger: boolean;
}
interface WcsGeoInputs {
    highAccuracy: boolean;
    timeout: number;
    maximumAge: number;
    watch: boolean;
    manual: boolean;
    /**
     * Momentary command-property (no mirrored attribute): a `false`→`true` write
     * requests a single fix, then the flag immediately resets to `false`. Unlike
     * the other inputs it does not reflect to an HTML attribute.
     */
    trigger: boolean;
}
interface WcsGeoCoreCommands {
    getCurrentPosition(options?: GeoOptions): Promise<void>;
    watch(options?: GeoOptions): void;
    clearWatch(): void;
}
interface WcsGeoCommands {
    getCurrentPosition(): Promise<void>;
    watchPosition(): void;
    clearWatch(): void;
}

declare function bootstrapGeolocation(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

/**
 * Headless geolocation primitive. A thin, framework-agnostic wrapper around the
 * Geolocation API exposed through the wc-bindable protocol.
 *
 * It has two phases, mirroring the two distinct shapes of the underlying API:
 * - **one-shot** — `getCurrentPosition()` resolves a single fix (like FetchCore's
 *   one-shot `fetch()`), toggling `loading` around the async call.
 * - **continuous** — `watch()` / `clearWatch()` stream fixes (like TimerCore's
 *   `start()` / `stop()`), toggling the `watching` flag.
 *
 * Every successful fix is published via the single `wcs-geo:position` event;
 * `latitude` / `longitude` / `accuracy` / `coords` / `timestamp` are read from
 * it through getters (mirroring how TimerCore exposes count/elapsed from one
 * `wcs-timer:tick` event), so an observer that binds any of them is notified on
 * every fix.
 *
 * Geolocation also has a permission gate absent from timer/websocket: the
 * `permission` property reflects `navigator.permissions.query({name:
 * "geolocation"})` (`prompt` / `granted` / `denied`, or `unsupported`) and
 * tracks its live `change` event. It is a read-only sensor — there is no
 * element-bound "send" path; element → state only.
 */
declare class GeolocationCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _watchId;
    private _position;
    private _watching;
    private _loading;
    private _error;
    private _errorInfo;
    private _unsupportedErrors;
    private _permission;
    private _permissionStatus;
    private _permissionSubscribed;
    private _permGen;
    private _acqGen;
    private _running;
    private _errorSeq;
    private _watchGen;
    private _ready;
    constructor(target?: EventTarget);
    get position(): WcsGeoPositionDetail | null;
    get latitude(): number | null;
    get longitude(): number | null;
    get accuracy(): number | null;
    get coords(): WcsGeoCoords | null;
    get timestamp(): number | null;
    get watching(): boolean;
    get loading(): boolean;
    get error(): WcsGeoErrorDetail | null;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Exposed as an additive wc-bindable property (event
     * `wcs-geo:error-info-changed`), derived from the normalized `error`; the
     * existing `error` property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    get permission(): GeoPermissionState;
    /** Resolves once the first (or most recent) permission probe settles (§3.8). */
    get ready(): Promise<void>;
    private _setPosition;
    private _setWatching;
    private _tellWatching;
    private _setLoading;
    private _setError;
    private _commitErrorInfo;
    private _setPermission;
    /**
     * Acquire a single position fix. Resolves once the fix arrives or the request
     * fails — never rejects: failures are surfaced through the `error` property so
     * they flow into the declarative state, symmetrical with FetchCore.
     *
     * Calls may overlap: `loading` stays true until the last of them has ended, and
     * `position` / `error` are what arrived last.
     */
    getCurrentPosition(options?: GeoOptions): Promise<void>;
    /**
     * Begin continuously watching the position. Idempotent while already
     * watching: a redundant watch() must not register a second `watchPosition`
     * (which would leak the handle and double the fix rate). Reconfiguring is done
     * via clearWatch() + watch().
     */
    watch(options?: GeoOptions): void;
    clearWatch(): void;
    private _releaseWatch;
    /**
     * Establish permission monitoring (§3.5). Idempotent: a no-op while a
     * subscription is already live (so the first connect after construction does
     * not double-subscribe), and re-subscribes after a dispose() — e.g. the Shell
     * element was disconnected and then reconnected (reparented). Returns the
     * `ready` promise, which resolves once the (re)established probe settles, so
     * the Shell can expose it as connectedCallbackPromise for SSR. Position
     * acquisition (one-shot / watch) is command-driven and the Shell drives it
     * separately from connectedCallback.
     */
    observe(): Promise<void>;
    /**
     * Re-establish the permission `change` subscription after a dispose() — e.g.
     * the Shell element was disconnected and then reconnected (reparented). No-op
     * while a subscription is already live, so the first connect after
     * construction does not double-subscribe. This keeps permission tracking
     * symmetric with position acquisition, which the Shell also revives on
     * reconnect.
     *
     * Retained as a thin alias of observe() for the Shell's existing reconnect
     * path; observe() is the canonical §3.5 lifecycle entry point.
     */
    reinitPermission(): void;
    /**
     * Detach the live permission `change` listener. Call from the Shell's
     * `disconnectedCallback` so a removed element does not leak the subscription.
     * A later reconnect can re-subscribe via reinitPermission().
     */
    dispose(): void;
    private _hasGeolocation;
    private _initPermission;
    private _onPermissionChange;
    private _normalizePosition;
    private _normalizeError;
    private _unsupportedError;
    private _unexpectedError;
}

declare class WcsGeolocation extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    private _core;
    private _trigger;
    private _connectedCallbackPromise;
    private _connectResolve;
    private _locatePending;
    private _watchCancelled;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get highAccuracy(): boolean;
    set highAccuracy(value: boolean | null | undefined);
    get timeout(): number;
    set timeout(value: number | null | undefined);
    get maximumAge(): number;
    set maximumAge(value: number | null | undefined);
    get watch(): boolean;
    set watch(value: boolean | null | undefined);
    get manual(): boolean;
    set manual(value: boolean | null | undefined);
    get position(): WcsGeoPositionDetail | null;
    get latitude(): number | null;
    get longitude(): number | null;
    get accuracy(): number | null;
    get coords(): WcsGeoCoords | null;
    get timestamp(): number | null;
    get watching(): boolean;
    get loading(): boolean;
    get error(): WcsGeoErrorDetail | null;
    get errorInfo(): WcsIoErrorInfo | null;
    get permission(): GeoPermissionState;
    get connectedCallbackPromise(): Promise<void>;
    get trigger(): boolean;
    set trigger(value: boolean);
    getCurrentPosition(): Promise<void>;
    watchPosition(): void;
    clearWatch(): void;
    private _options;
    private _scheduleLocate;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

/**
 * geolocationCapabilities.ts
 *
 * Geolocation node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。geolocation は concurrent-independent(競合しない)ため lane は持たず、
 * error taxonomy(errorInfo)のみを採用する。
 */

/** 安定した geolocation error code(taxonomy)。値は公開キーとして固定。 */
declare const WCS_GEO_ERROR_CODE: {
    readonly PermissionDenied: "permission-denied";
    readonly PositionUnavailable: "position-unavailable";
    readonly Timeout: "timeout";
    readonly CapabilityMissing: "capability-missing";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-geo": WcsGeolocation;
    }
}

export { GeolocationCore, WCS_GEO_ERROR_CODE, WcsGeolocation, bootstrapGeolocation, getConfig };
export type { GeoOptions, GeoPermissionState, IWritableConfig, IWritableTagNames, WcsGeoCommands, WcsGeoCoords, WcsGeoCoreCommands, WcsGeoCoreValues, WcsGeoErrorDetail, WcsGeoInputs, WcsGeoPositionDetail, WcsGeoValues, WcsIoErrorInfo, WcsIoErrorPhase };
