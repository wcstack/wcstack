/**
 * platform-capability.ts
 *
 * Phase 6(docs/architecture-hardening/09-remediation-design.md §7.2 /
 * 07-browser-capability-variance.md)の browser capability 判定と error taxonomy の
 * 汎用プリミティブ。node 固有の capability registry / error code は各パッケージが
 * 別ファイルで宣言し、この汎用層(型 + assess 機構)を import する。
 *
 * 原則:
 * - feature detection は境界(利用直前)で行う。module 評価時に browser global を
 *   参照しない(SSR / worker で import が失敗しない)。
 * - capability ID(`web.fetch` 等)は文字列を global property path として eval せず、
 *   registry が ID ごとに副作用のない presence probe を対応付ける。
 * - availability / permission / readiness / activity / operation error を 1 つの
 *   `ready / unsupported / error` enum に畳まない。required 欠如は開始しない、
 *   optional 欠如は宣言済み fallback で readiness を `degraded` にする。
 *
 * 配置: 本ファイルは /io-core/ の単一正典であり、scripts/sync-io-core.mjs が
 * 各 IO ノードの src/core/ へ生成コピー (AUTO-GENERATED, 編集禁止) を配布する。
 * `protocol/wcBindable.ts` と同じ copy-distribution 方式で、ランタイム依存を導入せず
 * 各パッケージのバンドルへ inline される (zero-runtime-dep / 自己完結 CDN を維持)。
 * 編集はこの正典に対して行い、`node scripts/sync-io-core.mjs` で再配布する。
 *
 * pure(module 評価時に browser global 非参照)。
 */
type Availability = "available" | "missing" | "unknown";
type PermissionState = "granted" | "denied" | "prompt" | "not-applicable" | "unknown";
type Readiness = "idle" | "ready" | "degraded";
type Activity = "inactive" | "active";
type PreconditionState = "satisfied" | "required" | "not-applicable";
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
interface PlatformAssessment {
    readonly availability: ReadonlyMap<string, Availability>;
    readonly permission: PermissionState;
    readonly readiness: Readiness;
    readonly activity: Activity;
    readonly preconditions: {
        readonly secureContext: PreconditionState;
        readonly userActivation: PreconditionState;
    };
    readonly epoch: number;
    readonly lastError?: WcsIoErrorInfo;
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
    readonly fetch: string;
    readonly fetchHeader: string;
    readonly fetchBody: string;
    readonly fetchDefaults: string;
    readonly infiniteScroll: string;
}
interface IWritableTagNames {
    fetch?: string;
    fetchHeader?: string;
    fetchBody?: string;
    fetchDefaults?: string;
    infiniteScroll?: string;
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
 * HTTP error returned when the server responds with a non-ok status (>= 400).
 */
interface WcsFetchHttpError {
    status: number;
    statusText: string;
    body: string;
}
/**
 * Value types for FetchCore (headless) — the 6 async state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 *
 * @example
 * ```typescript
 * interface User { id: number; name: string; }
 * const core = new FetchCore();
 * bind(core, (name: keyof WcsFetchCoreValues<User>, value) => { ... });
 * ```
 */
interface WcsFetchCoreValues<T = unknown> {
    value: T;
    loading: boolean;
    error: WcsFetchHttpError | Error | null;
    status: number;
    /** Managed object URL for a `responseType: "blob"` response; null otherwise. */
    objectURL: string | null;
    /** Last failure's serializable taxonomy (stable code/phase/recoverable), or null. */
    errorInfo: WcsIoErrorInfo | null;
}
/**
 * Value types for the Shell (`<wcs-fetch>`) — extends Core with `trigger`.
 * Use with framework adapters for compile-time type checking.
 *
 * @example
 * ```tsx
 * // React
 * interface User { id: number; name: string; }
 * const [ref, values] = useWcBindable<HTMLElement, WcsFetchValues<User>>();
 * values.value   // User
 * values.loading // boolean
 * ```
 */
interface WcsFetchValues<T = unknown> extends WcsFetchCoreValues<T> {
    trigger: boolean;
}
/**
 * What `<wcs-fetch>`'s `fetch(url, init)` takes beside the url, for that request only — a command token carries
 * it: `this.$command.load.emit("/api/users", { method: "POST", body: user })`.
 */
interface WcsFetchCommandInit {
    /** The method, in place of the element's `method`. */
    method?: string;
    /** Headers added to the `<wcs-fetch-header>` ones (a same name replaces it). */
    headers?: Record<string, string>;
    /** The body, in place of the element's `body` — which is then kept for the next request. */
    body?: unknown;
}

declare function bootstrapFetch(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

/**
 * Trusted Types (`require-trusted-types-for 'script'`) 対応。正本は docs/csp.md §7。
 *
 * `<wcs-fetch target="...">` の HTML 置換モードが innerHTML に流すのは **レスポンス**
 * ＝ TT がまさに止めたい値そのもの。ここに identity policy を噛ませて通すのは
 * 「TT 対応」ではなく「TT の無効化」なので、fetch は自前の policy を作らない。
 * Angular が DomSanitizer を必須にしているのと同じ立て付けで、利用側が sanitizer を
 * 持つ policy を注入したときだけ通す。
 *
 * 注入口は全 @wcstack パッケージ共通のグローバルスロット。buildless（CDN 一発）でも
 * inline script 1 本で差し込める:
 *
 * ```js
 * globalThis[Symbol.for("wcstack.trustedTypes.policy")] =
 *   trustedTypes.createPolicy("my-app", { createHTML: (s) => DOMPurify.sanitize(s) });
 * ```
 *
 * policy があるときは TT 非対応ブラウザでも通す。sanitizer が Chromium でだけ効いて
 * Firefox では素通し、という差が出るほうが危ないため。
 */
interface IWcsTrustedTypesPolicy {
    createHTML?(input: string): unknown;
    createScriptURL?(input: string): unknown;
}
/** 利用側が policy を差し込むグローバルスロット（全 @wcstack パッケージ共通）。 */
declare const TRUSTED_TYPES_POLICY_SLOT: unique symbol;
/** 利用側が注入した policy。fetch は identity policy にフォールバックしない。 */
declare function getTrustedTypesPolicy(): IWcsTrustedTypesPolicy | null;
/** 利用側 policy を設定する（`null` で解除）。 */
declare function setTrustedTypesPolicy(policy: IWcsTrustedTypesPolicy | null): void;

type FetchResponseType = "auto" | "json" | "text" | "blob" | "arrayBuffer";
interface FetchRequestOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: BodyInit | null;
    contentType?: string | null;
    forceText?: boolean;
    responseType?: FetchResponseType;
    timeout?: number;
}
declare class FetchCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _value;
    private _loading;
    private _error;
    private _status;
    private _objectURL;
    private _promise;
    private _lane;
    private _inFlight;
    private _ready;
    private _errorInfo;
    private static readonly REQUIRED_CAPABILITIES;
    private static readonly OPTIONAL_CAPABILITIES;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    observe(): Promise<void>;
    dispose(): void;
    get value(): any;
    get loading(): boolean;
    get error(): any;
    get status(): number;
    get objectURL(): string | null;
    get promise(): Promise<any>;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable` / `capabilityId`), or null. Exposed as an additive wc-bindable
     * property (event `wcs-fetch:error-info-changed`); the existing `error`
     * property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    /**
     * Whether the required platform capabilities (`web.fetch`) are available right
     * now — the minimal "supported" signal, decided by call-time feature detection,
     * not User-Agent. Additive.
     */
    get supported(): boolean;
    /**
     * Full platform assessment (availability / readiness / preconditions), probed
     * at call time. `readiness` is `degraded` when only the optional
     * `web.abort-controller` is missing. Dev / sidecar view.
     */
    get platformAssessment(): PlatformAssessment;
    private _fail;
    private _commitErrorInfo;
    private _setLoading;
    private _setError;
    private _setResponse;
    private _createObjectURL;
    private _revokeObjectURL;
    abort(): void;
    private _commitStep;
    fetch(url: string, options?: FetchRequestOptions): Promise<any>;
    private _doFetch;
}

declare class Fetch extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    /** It reports the request it has in flight (pendingPromise): a server render waits for it. */
    static hasPendingPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _body;
    private _trigger;
    private _connectedCallbackPromise;
    private _autoPending;
    private _connectResolve;
    private _lastFetchedUrl;
    private _toldTriggerWithoutUrl;
    private _toldUndefinedHelper;
    private _toldUrlArgument;
    private _sentBody;
    private _toldBodyGone;
    private _auto;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get url(): string;
    set url(value: string | null | undefined);
    get method(): string;
    set method(value: string | null | undefined);
    get target(): string | null;
    set target(value: string | null | undefined);
    get responseType(): FetchResponseType;
    set responseType(value: string | null | undefined);
    get value(): any;
    get loading(): boolean;
    get error(): any;
    get status(): number;
    get objectURL(): string | null;
    get errorInfo(): WcsIoErrorInfo | null;
    get promise(): Promise<any>;
    get connectedCallbackPromise(): Promise<void>;
    /**
     * The readiness protocol's pending work (`static hasPendingPromise`): the request this element
     * has in flight, or is about to start (an auto-fetch waits a microtask), settled either way; null
     * when there is none. A server render waits for it, so a request a binding started — a `url`
     * written from state after the element connected — is in the page it serializes
     * (@wcstack/server; docs/v4-direction-2026-10.md §5.1).
     */
    get pendingPromise(): Promise<void> | null;
    get manual(): boolean;
    set manual(value: boolean | null | undefined);
    get body(): any;
    set body(value: any);
    get trigger(): boolean;
    set trigger(value: boolean);
    private _collectHeaders;
    private _isNativeBodyInit;
    private _collectBody;
    abort(): void;
    /**
     * Coalesce auto-fetch requests in the current task into a single microtask.
     *
     * Multiple synchronous input writes in the same tick — e.g. a `...` spread
     * writing `url` before `manual` — collapse into one decision made against the
     * FINAL element state, so the spread application order can no longer trigger a
     * stray fetch. The microtask re-reads `isConnected` / `manual` / `url` at fire
     * time; whatever was written last wins.
     *
     * Only the implicit auto-fetch (url attribute change, connect-time) is routed
     * here. Explicit triggers — the `trigger` setter, the `fetch` command, and
     * autoTrigger (data-fetchtarget clicks) — must fire immediately and stay on
     * their own synchronous paths.
     *
     * The connect-time promise (connectedCallbackPromise) is resolved here in
     * EVERY exit path, including the no-fetch branch, so awaiting it never hangs
     * when the final state turns out to be manual / url-less / disconnected.
     */
    private _scheduleAutoFetch;
    /**
     * The url changed and the request it starts is a change (POST, PUT, …) with no
     * body: the method stays, and the body was sent once with the previous request.
     * One element that both loads (by url) and posts (by method + body + trigger)
     * sent an empty POST on every navigation after the first post, without a word
     * (docs/seam-apps.md, ssr-news; docs/mistake-catalogue.md).
     */
    /**
     * A `trigger` written while `url` is empty does nothing (timing-and-firing-contract §1.5),
     * and said nothing: a `trigger` before `url` in one `data-wcs` (bindings apply in the
     * order written), a url that state has not computed yet. Said once per outage
     * (docs/v4-direction-2026-10.md §5.1, the I/O command policy): a request starting resets it.
     * Once per element was once per page life — a route puts the same element back on every
     * entry, so the next outage went unsaid (docs/seam-apps.md, shift-desk).
     */
    private _warnTriggerWithoutUrl;
    /**
     * A `<wcs-fetch-header>` / `<wcs-fetch-body>` whose definition never loaded is a plain element, and its
     * header or body was left out of the request without a word: a page that defines the tags itself (an
     * autoloader's wrapper module, a scoped registry) defined `<wcs-fetch>` only (docs/seam-apps.md,
     * fw-inventory). Said once per element.
     */
    private _warnUndefinedHelper;
    private _warnUnsafeAutoFetch;
    /**
     * `body` is a one-shot input: sent with one request, then gone. A request that changes data (POST, PUT,
     * PATCH) going out with no body after one that carried a body is a second send whose body was not written
     * again: a binding does not write a value equal to the one it wrote last, so the same JSON string on a
     * retry never reaches the element, and the server got an empty request without a word
     * (docs/seam-apps.md, ekiden-entry). Said once until a body is sent again. Not for the request a url
     * change starts, which `[wcs/fetch-auto-unsafe]` reports.
     */
    private _warnBodyGone;
    /**
     * A value in `fetch()`'s `url` place that is neither a url nor one of the values it ignores on purpose (none, an
     * empty string, the event an `on…: $command.x` binding emits first): a number, a plain object. The element fetched
     * its own url instead — with no url, nothing — and said nothing: a page emitted the id of the row to cancel
     * (`this.$command.cancelReq.emit(id)`) where the command takes a url (docs/seam-apps.md, lending-desk). Said once
     * per element for each kind of value.
     */
    private _warnUrlArgument;
    /**
     * Runs a request. With no argument it is the element's: its `url`, `method`, headers and `body`.
     *
     * `url` and `init` are for this request only — the element's attributes do not change. They are what a command
     * token carries (`this.$command.load.emit("/api/users", { method: "GET" })` with `command.fetch: $command.load`):
     * up to @wcstack/state 4.x a command ran before the bindings of its update, so a `url` written in the same handler had
     * not reached the element yet, and the request went to the one before (docs/seam-apps.md, town-archive; 5.0 applies
     * the element's inputs written before the emit first). `init` takes `method`,
     * `headers` (added to the `<wcs-fetch-header>` ones, replacing a same name) and `body` (in place of the
     * element's, which is then kept for the next request). `url` is a non-empty string or a `URL`. Anything else in
     * its place is not this request's url, and `init` is ignored with it: the event an `on…: $command.x` binding
     * emits first (and none, an empty string) silently, any other value with `[wcs/fetch-url-argument]`.
     */
    fetch(url?: unknown, init?: unknown): Promise<any>;
    attributeChangedCallback(name: string, _oldValue: string | null, _newValue: string | null): void;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

/**
 * Runs a `<wcs-fetch>` when this element — a sentinel after a list — comes on screen.
 *
 * An IntersectionObserver reports a change of visibility and nothing else, and an element that only acted on that
 * report did not load in three cases (docs/seam-apps.md, town-archive):
 * - the sentinel reported before the page had written the target's `url` (state binds a moment after the elements
 *   are defined): the request was refused, and the sentinel, still on screen, never reported again;
 * - a page arrived and did not push the sentinel out — a tall window, a zoomed-out page, a short page;
 * - the `url` changed with the sentinel on screen — a filter, with the list emptied — at rest or while a request
 *   was in flight.
 *
 * So, with the sentinel on screen, the element also runs the target's request
 * - when its `url` is written or changed while no request is in flight (the first page; a filter);
 * - when a request ends and the `url` changed while it was in flight (a filter typed meanwhile);
 * - when a request ends without an answer — aborted — and the `url` is another one (a page that aborts the request
 *   on its way when the filter changes);
 * - when a request ends, the page has added rows (the sentinel moved) and moved the `url` on.
 *
 * It never runs a `url` again from there: a failed request waits for the user to scroll away and back, or for the
 * page's retry. And a response that added nothing ends it, whatever the page does to the `url`: a page that counts
 * its page number up on an empty answer does not ask for ever.
 */
declare class InfiniteScroll extends HTMLElement {
    static get observedAttributes(): string[];
    private _observer;
    private _done;
    private _warnedTarget;
    private _warnedRoot;
    private _warnedMargin;
    private _rootElement;
    private _inView;
    private _fetch;
    private _urlObserver;
    private _asked;
    private _startedAt;
    private _changedInFlight;
    private _answered;
    private _settling;
    private _onResponse;
    private _onLoadingChanged;
    get target(): string;
    set target(value: string);
    get root(): string | null;
    set root(value: string | null);
    get rootMargin(): string;
    set rootMargin(value: string);
    get threshold(): number;
    set threshold(value: number);
    get disabled(): boolean;
    set disabled(value: boolean);
    get once(): boolean;
    set once(value: boolean);
    connectedCallback(): void;
    disconnectedCallback(): void;
    attributeChangedCallback(): void;
    private _observe;
    private _disconnectObserver;
    /** The observer's report: the last entry is the sentinel's state now, and coming on screen runs the request. */
    private _report;
    /**
     * Takes the reports the browser has made and not delivered yet, before the sentinel's state is read outside a
     * report. While the user scrolls, the report that a page pushed the sentinel out arrives a frame later than
     * otherwise — after the frames the end of a request waits (Chromium, Firefox): the sentinel read as still on
     * screen, and a page the window did not need was asked for (docs/seam-apps.md, landing town-archive).
     */
    private _sync;
    /**
     * The scroll container: the element with that id, or — as `<wcs-intersect root>` spells it — the first one the
     * value matches as a selector. A root that is given and not found, or that does not scroll, is said once per
     * value: the viewport took its place without a word, and a root that does not clip its content counts
     * everything in it as on screen (`root="main"` loaded page after page).
     */
    private _resolveRoot;
    private _resolveTarget;
    /** Follows `target`'s url and requests (or stops following, with null). */
    private _follow;
    /** Where the sentinel is in what scrolls: rows added before it move it, scrolling does not. */
    private _position;
    /** A request started on the target (this element's, or the page's own). */
    private _started;
    /**
     * The request ended: once the page has had its frames to add rows and move the url on, the sentinel — if it is
     * still on screen — runs the next request when the url changed while this one was in flight, when this one had no
     * answer (aborted: a url written right after it is the page's own change, not its reaction to a response), or
     * when this one added rows. A response that added nothing ends it there.
     */
    private _ended;
    /**
     * The target's url was written. In flight, and while the page settles after a response, the end of that request
     * decides (_ended). At rest it is the page's own change — the first url, a filter: with the sentinel on screen
     * it is asked for, at once when nothing was asked yet, otherwise once the emptied list is laid out.
     */
    private _urlChanged;
    /**
     * Runs the target's request. `edge`: the sentinel came on screen (a user who scrolls away and back asks again,
     * also for the same url — the way a failed request is tried again); otherwise only a url not asked yet.
     */
    private _run;
}

/**
 * `<wcs-fetch-header name value>`: one request header of the `<wcs-fetch>` it sits in, read when a
 * request starts. `name` / `value` are properties too, reflected to the attributes (`null` removes
 * one, `undefined` restores the markup's), so a binding — `data-wcs="value: authHeader"` — sets the
 * header. Without a `value` attribute the header is not sent: a token that is not there yet sends
 * no `Authorization` instead of an empty one. Before this, `value:` wrote an expando the element
 * never read, and the request went out with an empty header (docs/seam-apps.md, router-auth).
 *
 * It declares no `wcBindable`: it is part of `<wcs-fetch>`'s markup, not an I/O node of its own.
 */
declare class FetchHeader extends HTMLElement {
    connectedCallback(): void;
    get name(): string;
    set name(value: unknown);
    get value(): string;
    set value(value: unknown);
    get headerName(): string;
    get headerValue(): string;
    /** Whether the header is sent: it has a name and a `value` attribute (an empty one included). */
    get hasHeader(): boolean;
}

declare class FetchBody extends HTMLElement {
    constructor();
    get contentType(): string;
    get bodyContent(): string;
}

/**
 * `<wcs-fetch-defaults>`: the `<wcs-fetch-header>`s directly in it go with every `<wcs-fetch>` request of the document to
 * the page's own origin (issue #832) — an `Accept` a server decides its answer by, a CSRF token. Read when a request
 * starts, so a bound `value:` is the one of that moment. A `<wcs-fetch>`'s own header, and a command's `init.headers`,
 * replace one of the same name.
 *
 * Another origin gets none: a CSRF token or a session's header must not reach a third party because a url changed. Give
 * such a request its headers in its own `<wcs-fetch>`.
 *
 * It declares no `wcBindable`, as `<wcs-fetch-header>` does not.
 */
declare class FetchDefaults extends HTMLElement {
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
    addTo(headers: Record<string, string>, onUndefined: () => void): void;
}

/**
 * fetchCapabilities.ts
 *
 * fetch node 固有の capability registry と error code。汎用の assess 機構・型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。node 固有の宣言はこのハンドライトファイルに置き、生成コピーとは分離する。
 */

/** 安定した fetch error code(taxonomy)。値は公開キーとして固定。 */
declare const WCS_FETCH_ERROR_CODE: {
    readonly CapabilityMissing: "capability-missing";
    readonly InvalidArgument: "invalid-argument";
    readonly Network: "network";
    readonly HttpError: "http-error";
    readonly Timeout: "timeout";
    readonly Aborted: "aborted";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-fetch": Fetch;
        "wcs-fetch-header": FetchHeader;
        "wcs-fetch-body": FetchBody;
        "wcs-fetch-defaults": FetchDefaults;
        "wcs-infinite-scroll": InfiniteScroll;
    }
}

export { FetchCore, TRUSTED_TYPES_POLICY_SLOT, WCS_FETCH_ERROR_CODE, Fetch as WcsFetch, FetchBody as WcsFetchBody, FetchDefaults as WcsFetchDefaults, FetchHeader as WcsFetchHeader, InfiniteScroll as WcsInfiniteScroll, bootstrapFetch, getConfig, getTrustedTypesPolicy, setTrustedTypesPolicy };
export type { FetchRequestOptions, IWcsTrustedTypesPolicy, IWritableConfig, IWritableTagNames, WcsFetchCommandInit, WcsFetchCoreValues, WcsFetchHttpError, WcsFetchValues, WcsIoErrorInfo, WcsIoErrorPhase };
