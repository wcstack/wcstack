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
    readonly cookie: string;
}
interface IWritableTagNames {
    cookie?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

/** Why the cookie could not be given: it could not be read, or `decode` could not decode it. */
interface WcsCookieError {
    readonly message: string;
}
interface WcsCookieObserveOptions {
    /** Give the value through `decodeURIComponent`. */
    decode?: boolean;
}
/** What `wcs-cookie:change` carries. Never changed after it was told. */
interface WcsCookieSnapshot {
    /** The cookie's value; `null` where there is none, or where it could not be given (`error`). */
    readonly value: string | null;
    /** Whether the browser tells a change of the cookie (the Cookie Store API: a secure context). */
    readonly supported: boolean;
    readonly error: WcsCookieError | null;
    readonly errorInfo: WcsIoErrorInfo | null;
}
/** Value types for CookieCore (headless) — the observable state properties. */
type WcsCookieCoreValues = WcsCookieSnapshot;
/** Value types for the Shell (`<wcs-cookie>`): the Core's outputs and the two inputs. */
type WcsCookieValues = WcsCookieCoreValues & {
    name: string;
    decode: boolean;
};

declare function bootstrapCookie(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

/**
 * Headless primitive that follows one cookie, through the wc-bindable protocol.
 *
 * The value is always read from `document.cookie`, at once; the Cookie Store API only says when to read again. Its own
 * `get()` answers later, so a value asked for before a change could arrive after the change's, and it is missing where a
 * CSRF token is needed most: on a page that is not a secure context.
 *
 * It reads when `observe()` is called, when the browser tells a change (`supported`), when the tab is shown again, and
 * when `read()` is called. It never polls.
 */
declare class CookieCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _snapshot;
    private _name;
    private _decode;
    private _listening;
    private _ready;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    get name(): string;
    get value(): string | null;
    get supported(): boolean;
    get error(): WcsCookieError | null;
    get errorInfo(): WcsIoErrorInfo | null;
    /** Follows the cookie `name`, in place of the one it followed. Without arguments: the same one (a reconnect). */
    observe(name?: string, { decode }?: WcsCookieObserveOptions): Promise<void>;
    /** Stops following. The last value stays. */
    dispose(): void;
    /** Reads the cookie now, and answers its value. */
    read(): string | null;
    private _changed;
    private _fail;
    private _tell;
}

/**
 * `<wcs-cookie name="XSRF-TOKEN" decode>`: the value of one cookie as state (issue #831), followed as the server or
 * another tab changes it. It reads only: a cookie the page itself writes is `document.cookie`'s, or the server's.
 */
declare class WcsCookie extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _connectedCallbackPromise;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get name(): string;
    set name(value: string | null | undefined);
    get decode(): boolean;
    set decode(value: boolean | null | undefined);
    get value(): string | null;
    get supported(): boolean;
    get error(): WcsCookieError | null;
    get errorInfo(): WcsIoErrorInfo | null;
    /** Reads the cookie now, and answers its value. */
    read(): string | null;
    get connectedCallbackPromise(): Promise<void>;
    attributeChangedCallback(): void;
    connectedCallback(): void;
    private _observe;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

/** Stable error codes of `errorInfo` (public keys: they do not change). */
declare const WCS_COOKIE_ERROR_CODE: {
    /** The document may not read cookies (`SecurityError`: a sandboxed frame without `allow-same-origin`). */
    readonly NotAllowed: "not-allowed";
    /** `decode` was asked for, and the value is not percent-encoded UTF-8. */
    readonly InvalidData: "invalid-data";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-cookie": WcsCookie;
    }
}

export { CookieCore, WCS_COOKIE_ERROR_CODE, WcsCookie, bootstrapCookie, getConfig };
export type { IWritableConfig, IWritableTagNames, WcsCookieCoreValues, WcsCookieError, WcsCookieObserveOptions, WcsCookieSnapshot, WcsCookieValues, WcsIoErrorInfo };
