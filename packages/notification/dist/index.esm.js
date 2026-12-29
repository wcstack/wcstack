// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/config-store.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * Shared configuration store helpers (`deepFreeze`, `deepClone`, `createConfigStore`)
 * used by @wcstack packages with `config`, `getConfig()`, and `setConfig()`.
 */
function deepFreeze(obj) {
    if (obj === null || typeof obj !== "object")
        return obj;
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
        deepFreeze(obj[key]);
    }
    return obj;
}
function deepClone(obj) {
    if (obj === null || typeof obj !== "object")
        return obj;
    if (Array.isArray(obj))
        return obj.map((item) => deepClone(item));
    const clone = {};
    for (const key of Object.keys(obj)) {
        clone[key] = deepClone(obj[key]);
    }
    return clone;
}
/**
 * Creates a live mutable config store with cached frozen snapshot reads (`getConfig`)
 * and strict runtime option validation (`setConfig`).
 *
 * Undefined entries are ignored. Unknown options, wrong types (including `null` or
 * array/object mismatch), or unknown/non-string `tagNames` entries throw before
 * mutating any option.
 */
function createConfigStore(initial, label) {
    const _config = initial;
    let frozenConfig = null;
    const invalid = (key) => {
        throw new Error(`${label}: "${key}" is not one of its options, or not of the option's type.`);
    };
    return {
        config: _config,
        getConfig() {
            if (!frozenConfig) {
                frozenConfig = deepFreeze(deepClone(_config));
            }
            return frozenConfig;
        },
        setConfig(partialConfig) {
            const options = _config;
            const tags = _config.tagNames;
            const given = Object.entries(partialConfig).filter(([, value]) => value !== undefined);
            const givenTags = Object.entries(partialConfig.tagNames ?? {}).filter(([, tag]) => tag !== undefined);
            for (const [key, value] of given) {
                const current = options[key];
                if (!Object.hasOwn(options, key) || value === null || typeof value !== typeof current || Array.isArray(value) !== Array.isArray(current)) {
                    invalid(key);
                }
            }
            for (const [name, tag] of givenTags) {
                if (!Object.hasOwn(tags, name) || typeof tag !== "string")
                    invalid(`tagNames.${name}`);
            }
            for (const [key, value] of given) {
                if (key !== "tagNames") {
                    options[key] = value;
                }
            }
            for (const [name, tag] of givenTags)
                tags[name] = tag;
            frozenConfig = null;
        },
    };
}

const store = createConfigStore({
    autoTrigger: true,
    triggerAttribute: "data-notifytarget",
    tagNames: {
        notify: "wcs-notify",
    },
}, "[@wcstack/notification] bootstrapNotification");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/notification","version":"5.3.0"};

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /io-core/platform-capability.ts by scripts/sync-io-core.mjs.
// Run `node scripts/sync-io-core.mjs` after editing the source.
// ===========================================================================
/**
 * Permissions-Policy が制御する機能。permission 名と同じ文字列と、permission の無い機能
 * (`fullscreen`・`picture-in-picture`・`web-share`: 要素が「このページで使えるか」を言うために聞く)。
 */
const POLICY_CONTROLLED = new Set([
    "camera", "microphone", "geolocation", "midi", "clipboard-read", "clipboard-write",
    "screen-wake-lock", "idle-detection", "accelerometer", "gyroscope", "magnetometer",
    "ambient-light-sensor", "display-capture", "fullscreen", "picture-in-picture", "web-share",
]);
function featureUnavailable(feature) {
    const g = globalThis;
    if (g.isSecureContext === false)
        return "insecure-context";
    if (!POLICY_CONTROLLED.has(feature))
        return null;
    const policy = g.document?.permissionsPolicy ?? g.document?.featurePolicy;
    if (policy === undefined || typeof policy.allowsFeature !== "function")
        return null;
    try {
        // このブラウザのポリシーが知らない名前は聞かない: Chromium は知らない名前の allowsFeature に
        // false を返したうえでコンソールに「Unrecognized feature」を出す(フラグの無い
        // `ambient-light-sensor`、デスクトップの `web-share`)。知らない機能は切られてもいない。
        if (typeof policy.features === "function" && !policy.features().includes(feature))
            return null;
        return policy.allowsFeature(feature) ? null : "policy-blocked";
    }
    catch {
        return null;
    }
}
/** `featureUnavailable` の理由を、作者が直し方を読める文にする。`what` は文頭(「The camera」など)。 */
function featureUnavailableMessage(what, feature, reason) {
    return reason === "insecure-context"
        ? `${what} needs a secure context (https:, or http://localhost), and this page is not one.`
        : `${what} is turned off for this page by a Permissions-Policy: the server's Permissions-Policy header, ` +
            `or an <iframe> without allow="${feature}". The browser's site settings cannot change that.`;
}

/** Stable error codes for `<wcs-notify>`. */
const WCS_NOTIFY_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    NotAllowed: "not-allowed",
    InvalidArgument: "invalid-argument",
    ShowFailed: "show-failed",
    NoServiceWorker: "no-service-worker",
    NotifyError: "notify-error",
};
/** Map a `NotificationCore` error detail (`{ error, message }`) to `WcsIoErrorInfo`. */
function deriveNotifyErrorInfo(error) {
    const { error: code, message } = error;
    switch (code) {
        case "unsupported":
            return { code: WCS_NOTIFY_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
        case "not-granted":
            return { code: WCS_NOTIFY_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
        case "invalid-title":
            return { code: WCS_NOTIFY_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
        case "show-failed":
            return { code: WCS_NOTIFY_ERROR_CODE.ShowFailed, phase: "execute", recoverable: false, message };
        case "no-service-worker":
            return { code: WCS_NOTIFY_ERROR_CODE.NoServiceWorker, phase: "execute", recoverable: false, message };
        default:
            return { code: WCS_NOTIFY_ERROR_CODE.NotifyError, phase: "execute", recoverable: false, message };
    }
}

/**
 * Headless desktop-notification primitive. A thin, framework-agnostic wrapper
 * around the Notifications API exposed through the wc-bindable protocol.
 *
 * Unlike `@wcstack/permission` (a read-only monitor — the Permissions API has no
 * `request()`), the Notifications API *does* expose `Notification.requestPermission()`,
 * so this node is self-contained: it both **requests/monitors** the permission and
 * **shows** notifications. It is the first @wcstack node where the command-token
 * (show: `notify`) and event-token (`click` / `close` / `show`) directions both
 * live in one tag.
 *
 * - **request()** asks for the `notifications` permission (`Notification.requestPermission`).
 * - **notify(title, options)** shows a notification and returns its identifying tag
 *   (a caller `options.tag`, or a generated `wcs-<n>`). It picks a backend per
 *   `mode`: the `Notification` constructor (desktop) or
 *   `ServiceWorkerRegistration.showNotification()` (mobile). `"auto"` prefers the
 *   constructor and falls back to the SW on a `TypeError`.
 * - **close(tag) / closeAll()** dismiss notifications by tag / all.
 * - Clicks flow back as the `wcs-notify:click` event: directly via the
 *   Notification's `onclick` (constructor), or via the SW helper's
 *   BroadcastChannel/postMessage relay (SW). `permission` mirrors the live grant.
 *
 * Failures never throw: they surface through `error` (and the `unsupported`
 * permission state) so they flow into the declarative state.
 */
class NotificationCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "permission", event: "wcs-notify:permission-change", semantics: "state" },
            { name: "granted", event: "wcs-notify:permission-change", semantics: "state", getter: (e) => e.detail === "granted" },
            { name: "denied", event: "wcs-notify:permission-change", semantics: "state", getter: (e) => e.detail === "denied" },
            { name: "prompt", event: "wcs-notify:permission-change", semantics: "state", getter: (e) => e.detail === "prompt" },
            { name: "unsupported", event: "wcs-notify:permission-change", semantics: "state", getter: (e) => e.detail === "unsupported" },
            { name: "error", event: "wcs-notify:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error.error` (the stable code the
            // Core's `_err()` already produces); the existing `error` property/event are
            // unchanged. Fires wcs-notify:error-info-changed. No lane — show is a
            // momentary, last-value-wins send, not a competing async operation.
            { name: "errorInfo", event: "wcs-notify:error-info-changed", semantics: "state" },
            { name: "clicked", event: "wcs-notify:click", semantics: "event", getter: (e) => e.detail },
            { name: "closed", event: "wcs-notify:close", semantics: "event", getter: (e) => e.detail },
            { name: "shown", event: "wcs-notify:show", semantics: "event", getter: (e) => e.detail },
        ],
        // `requires` (wc-bindable 0.11, a declaration — stable in 1.0): `notify` without the permission is refused
        // (`[wcs/command-not-ready]`). A binder makes the call whatever it names; the hint is for tooling and diagnostics.
        // The element inherits these commands.
        commands: [
            { name: "request", async: true },
            { name: "notify", requires: ["granted"] },
            { name: "close" },
            { name: "closeAll" },
        ],
    };
    _target;
    _mode = "auto";
    _permission = "prompt";
    _error = null;
    _errorInfo = null;
    _lastClick = null;
    _lastClose = null;
    _lastShow = null;
    // Live PermissionStatus (when the Permissions API can query `notifications`),
    // kept so its `change` listener can be removed on dispose().
    _permissionStatus = null;
    // True once a permission subscription has been (or is being) established; reset
    // by dispose(). Guards observe() so a reconnect re-queries while a redundant
    // observe() on a live subscription does not.
    _permissionSubscribed = false;
    // Monotonic id of the current lifecycle. Bumped by every observe() and by
    // dispose(). In-flight async work (permission query, SW show, inbound click)
    // captures it and bails if stale, so a query/click that resolves after a
    // disconnect — or after a rapid disconnect→reconnect — never mutates state or
    // dispatches on a torn-down element.
    _gen = 0;
    // Resolves once the connect-time permission probe settles. The Shell exposes
    // this as connectedCallbackPromise so SSR can await it before snapshotting.
    _ready = Promise.resolve();
    // Counter for auto-assigned tags when the caller omits one.
    _idSeq = 0;
    /** Whether `[wcs/command-not-ready]` was said in this outage (reset when the permission becomes granted). */
    _toldNotReady = false;
    // Notifications created via the constructor backend, by tag, so close()/closeAll()
    // can dismiss them. The SW backend has no handle (showNotification returns void),
    // so its tags are tracked separately and closed via registration.getNotifications().
    _constructed = new Map();
    _swTags = new Set();
    // The last Service Worker call of each tag that has not ended yet. Calls for one tag
    // run in the order they were made: a notification is in getNotifications() only once
    // it is displayed, so a close called before that would find nothing to close.
    _swCalls = new Map();
    // Click subscription handles (SW relay).
    _channel = null;
    _serviceWorker = null;
    _clicksSubscribed = false;
    // Per-click ids already handled, to de-dup the two relay transports. FIFO-capped
    // so a long session does not leak; the two transports always arrive in the same
    // tick, so a small cap is ample.
    _seenIds = [];
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get permission() {
        return this._permission;
    }
    get granted() {
        return this._permission === "granted";
    }
    get denied() {
        return this._permission === "denied";
    }
    get prompt() {
        return this._permission === "prompt";
    }
    get unsupported() {
        return this._permission === "unsupported";
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-notify:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    get clicked() {
        return this._lastClick;
    }
    get closed() {
        return this._lastClose;
    }
    get shown() {
        return this._lastShow;
    }
    /** Resolves once the current (or initial) permission probe settles. */
    get ready() {
        return this._ready;
    }
    // --- State setters with event dispatch ---
    _setPermission(state) {
        if (this._permission === state)
            return;
        this._permission = state;
        // ready again: a notify refused in the next outage is said again
        if (state === "granted")
            this._toldNotReady = false;
        this._target.dispatchEvent(new CustomEvent("wcs-notify:permission-change", {
            detail: state,
            bubbles: true,
        }));
    }
    _setError(error) {
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // stable error code (or null on clear). Fires before the `error` event so an
        // observer binding both sees the classification first, mirroring the io-node
        // family.
        this._commitErrorInfo(error === null ? null : deriveNotifyErrorInfo(error));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-notify:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (which already guards on error identity), so
    // errorInfo transitions exactly when error does — no separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-notify:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    _emit(kind, detail) {
        if (kind === "click")
            this._lastClick = detail;
        else if (kind === "close")
            this._lastClose = detail;
        else
            this._lastShow = detail;
        this._target.dispatchEvent(new CustomEvent(`wcs-notify:${kind}`, {
            detail,
            bubbles: true,
        }));
    }
    // --- Public API ---
    /**
     * Start observing the `notifications` permission and subscribing to Service
     * Worker click relays. `mode` selects the show backend (default `"auto"`).
     * Idempotent while already subscribed: it only updates the stored mode; to
     * restart, dispose() first. Returns a promise that resolves once the first
     * permission probe settles, for SSR.
     *
     * Headless callers must call observe() to begin; the Shell calls it from
     * connectedCallback once the element's attributes resolve.
     */
    observe(mode = "auto") {
        this._mode = mode;
        if (!this._permissionSubscribed) {
            // Subscribed before the permission's event: a listener that disposes there takes
            // these off too.
            this._subscribeClicks();
            this._ready = this._initPermission();
        }
        return this._ready;
    }
    /**
     * Ask the user for the `notifications` permission. Resolves to the resulting
     * (normalized) permission state. Never throws: an unavailable API resolves to
     * `"unsupported"`.
     */
    async request() {
        const api = this._api();
        if (!api || typeof api.requestPermission !== "function") {
            this._setPermission("unsupported");
            return this._permission;
        }
        try {
            const result = await api.requestPermission();
            this._setPermission(this._normalize(result));
        }
        catch {
            // Some legacy engines may reject; keep the current state rather than throw.
        }
        return this._permission;
    }
    /**
     * Show a notification. Returns the identifying tag (the caller's `options.tag`,
     * or a generated `wcs-<n>` when omitted). Never throws: when the API is
     * unavailable or the permission is not granted it surfaces an `error` and
     * returns an empty string.
     */
    notify(title, options = {}) {
        if (!this._api()) {
            const reason = featureUnavailable("notifications");
            this._setError(this._err("unsupported", reason === null
                ? "Notifications API is not available in this environment."
                : featureUnavailableMessage("Notifications", "notifications", reason)));
            return "";
        }
        if (this._permission !== "granted") {
            this._setError(this._err("not-granted", "Notification permission is not granted; call request() first."));
            this._warnNotReady();
            return "";
        }
        if (typeof title !== "string") {
            this._setError(this._err("invalid-title", "notify() requires a string title."));
            return "";
        }
        const tag = (typeof options.tag === "string" && options.tag !== "") ? options.tag : this._nextId();
        const payload = options.data;
        const data = { __wcsId: tag, payload };
        const backendOptions = { ...options, tag, data };
        this._show(title, backendOptions, tag, payload);
        return tag;
    }
    /** Dismiss the notification(s) with `tag` across both backends. */
    close(tag) {
        if (typeof tag !== "string" || tag === "")
            return;
        const n = this._constructed.get(tag);
        if (n) {
            n.close();
            this._constructed.delete(tag);
        }
        if (this._swTags.has(tag)) {
            this._closeSw(tag);
            this._swTags.delete(tag);
        }
    }
    /**
     * Dismiss every notification this instance has shown. Scoped to this instance's
     * own tags on both backends — the SW path closes each tracked tag individually
     * rather than enumerating the whole origin, so it never dismisses notifications
     * shown by another `<wcs-notify>` or by an unrelated code path.
     */
    closeAll() {
        for (const n of this._constructed.values()) {
            n.close();
        }
        this._constructed.clear();
        for (const tag of this._swTags) {
            this._closeSw(tag);
        }
        this._swTags.clear();
    }
    /**
     * Detach permission and click subscriptions. Open notifications are intentionally
     * **left on screen** (a notification outlives the page that posted it — that is
     * the point); use close()/closeAll() to dismiss. Call from the Shell's
     * disconnectedCallback. A later observe() resumes.
     */
    dispose() {
        this._permissionSubscribed = false;
        this._clicksSubscribed = false;
        this._gen++;
        if (this._permissionStatus) {
            this._permissionStatus.removeEventListener("change", this._onPermissionChange);
            this._permissionStatus = null;
        }
        if (this._channel) {
            this._channel.removeEventListener("message", this._onInbound);
            this._channel.close();
            this._channel = null;
        }
        if (this._serviceWorker) {
            this._serviceWorker.removeEventListener("message", this._onInbound);
            this._serviceWorker = null;
        }
    }
    // --- Internal: permission ---
    _initPermission() {
        const api = this._api();
        if (!api) {
            this._setPermission("unsupported");
            // Intentionally does NOT set _permissionSubscribed: there is no permission
            // listener to tear down, so a reconnect simply re-probes (idempotent — the
            // same-value guard suppresses any redundant dispatch and no listener is ever
            // attached). _subscribeClicks() is re-entered too, but its own
            // _clicksSubscribed guard short-circuits the second pass, so no transport is
            // double-subscribed. Mirrors @wcstack/permission's unsupported path.
            return Promise.resolve();
        }
        this._permissionSubscribed = true;
        // Prefer the Permissions API: it provides a live `change` event. Fall back to
        // the static `Notification.permission` when it is absent or rejects the
        // `notifications` descriptor.
        if (typeof navigator !== "undefined" && navigator.permissions && typeof navigator.permissions.query === "function") {
            const gen = ++this._gen;
            return navigator.permissions.query({ name: "notifications" }).then((status) => {
                if (gen !== this._gen)
                    return;
                this._permissionStatus = status;
                // Subscribed before the event: a listener that disposes there takes this off too.
                status.addEventListener("change", this._onPermissionChange);
                this._setPermission(this._normalize(status.state));
            }, () => {
                if (gen !== this._gen)
                    return;
                // Permissions API rejected the `notifications` descriptor — fall back to
                // the static `Notification.permission` (api is in scope and non-null here).
                this._setPermission(this._normalize(api.permission));
            });
        }
        // No Permissions API: read the static permission once (no live change events).
        this._setPermission(this._normalize(api.permission));
        return Promise.resolve();
    }
    _onPermissionChange = (event) => {
        const status = event.target;
        this._setPermission(this._normalize(status.state));
    };
    // Normalize the Notifications API's `"default"` to `"prompt"` so this node shares
    // the four-value surface of @wcstack/permission. The Permissions API already
    // reports `"prompt"`, so it passes through unchanged.
    _normalize(raw) {
        if (raw === "default")
            return "prompt";
        if (raw === "granted" || raw === "denied" || raw === "prompt")
            return raw;
        return "prompt";
    }
    // --- Internal: showing ---
    // The backend that takes the notification clears the failure before it, and only once
    // the notification can be closed: a listener of that event may close it.
    _show(title, options, tag, payload) {
        if (this._mode === "sw") {
            this._showViaSw(title, options, tag, payload);
            return;
        }
        const handled = this._showViaConstructor(title, options, tag, payload);
        if (handled)
            return;
        // Constructor threw TypeError (e.g. mobile, where `new Notification` is illegal).
        if (this._mode === "auto") {
            this._showViaSw(title, options, tag, payload);
        }
        else {
            this._setError(this._err("show-failed", "new Notification() is not usable here and mode=\"constructor\" disallows the Service Worker fallback."));
        }
    }
    // Returns false only when the constructor threw a TypeError (the signal to fall
    // back to the SW backend); true when it showed or surfaced a non-TypeError error.
    _showViaConstructor(title, options, tag, payload) {
        const api = this._api();
        const gen = this._gen;
        let n;
        try {
            n = new api(title, options);
        }
        catch (e) {
            if (e instanceof TypeError)
                return false;
            this._setError(this._err("show-failed", "Failed to create the notification."));
            return true;
        }
        this._constructed.set(tag, n);
        n.onshow = () => {
            if (gen !== this._gen)
                return;
            this._emit("show", { tag, data: payload, action: "" });
        };
        n.onclick = () => {
            if (gen !== this._gen)
                return;
            this._emit("click", { tag, data: payload, action: "" });
        };
        n.onclose = () => {
            // A newer notification with the same tag has replaced this one: it stays tracked.
            if (this._constructed.get(tag) === n)
                this._constructed.delete(tag);
            if (gen !== this._gen)
                return;
            this._emit("close", { tag, data: payload, action: "" });
        };
        n.onerror = () => {
            if (gen !== this._gen)
                return;
            this._setError(this._err("show-failed", "The notification failed to display."));
        };
        this._setError(null);
        return true;
    }
    _showViaSw(title, options, tag, payload) {
        const sw = navigator.serviceWorker;
        if (!sw) {
            this._setError(this._err("no-service-worker", "Service Worker is required to show this notification but is unavailable."));
            return;
        }
        const gen = this._gen;
        this._swTags.add(tag);
        // A notification deliberately outlives the page (see § dispose), so we do NOT
        // bail before showNotification on a stale gen — a notify() issued while
        // connected still shows. The stale-gen guards only suppress dispatching the
        // observable `show` / `error` back onto a torn-down element.
        this._callSw(tag, () => sw.ready
            .then((registration) => registration.showNotification(title, options))
            .then(() => {
            if (gen !== this._gen)
                return;
            this._emit("show", { tag, data: payload, action: "" });
        })
            .catch(() => {
            if (gen !== this._gen)
                return;
            this._setError(this._err("show-failed", "ServiceWorkerRegistration.showNotification() failed."));
        }));
        this._setError(null);
    }
    // Run `call` (which never rejects) after the earlier calls for `tag`.
    _callSw(tag, call) {
        const before = this._swCalls.get(tag);
        const ended = (before ? before.then(call) : call()).then(() => {
            if (this._swCalls.get(tag) === ended)
                this._swCalls.delete(tag);
        });
        this._swCalls.set(tag, ended);
    }
    // Close the SW notification(s) carrying `tag`. Always scoped to a single tag —
    // both callers (close / closeAll) iterate their own tracked tags, so the whole
    // origin is never enumerated.
    _closeSw(tag) {
        const sw = navigator.serviceWorker;
        if (!sw)
            return;
        this._callSw(tag, () => sw.ready.then((registration) => {
            return registration.getNotifications({ tag }).then((list) => {
                for (const n of list)
                    n.close();
            });
        }).catch(() => {
            // Closing is best-effort; a failure to enumerate is not surfaced.
        }));
    }
    // --- Internal: click relay (SW) ---
    _subscribeClicks() {
        if (this._clicksSubscribed)
            return;
        this._clicksSubscribed = true;
        if (typeof BroadcastChannel === "function") {
            this._channel = new BroadcastChannel("wcs-notify");
            this._channel.addEventListener("message", this._onInbound);
        }
        const sw = navigator.serviceWorker;
        if (sw) {
            this._serviceWorker = sw;
            sw.addEventListener("message", this._onInbound);
        }
    }
    _onInbound = (event) => {
        const msg = event.data;
        if (!msg || msg.__wcsNotify !== true)
            return;
        if (this._isDuplicate(msg.id))
            return;
        this._emit("click", { tag: msg.tag, data: this._unwrap(msg.data), action: msg.action });
    };
    _isDuplicate(id) {
        if (this._seenIds.includes(id))
            return true;
        this._seenIds.push(id);
        if (this._seenIds.length > 50)
            this._seenIds.shift();
        return false;
    }
    _unwrap(raw) {
        if (raw !== null && typeof raw === "object" && "__wcsId" in raw) {
            return raw.payload;
        }
        return raw;
    }
    // --- Internal: misc ---
    // Resolve the global `Notification` constructor at call time (not cached) so
    // tests can install/remove it and so unsupported environments report correctly.
    // A page that cannot use notifications (not a secure context) has none: Chromium
    // keeps the constructor there and answers "denied", which reads as the user's refusal.
    _api() {
        const g = globalThis;
        return typeof g.Notification === "function" && featureUnavailable("notifications") === null ? g.Notification : undefined;
    }
    // A notification refused because the permission is not granted was lost, and only a
    // page that binds `error` heard of it. Said once per outage (docs/v4-direction-2026-10.md
    // §5.1, the I/O command policy): the permission becoming granted resets it. Once per element
    // was once per page life — a route puts the same element back on every entry, so the next
    // outage's lost notification went unsaid (docs/seam-apps.md, shift-desk).
    _warnNotReady() {
        if (this._toldNotReady)
            return;
        this._toldNotReady = true;
        console.warn(`[@wcstack/notification] [wcs/command-not-ready] notify() was refused: the permission is "${this._permission}", ` +
            "so nothing is shown. It goes to `error` too. Ask with request() first (from a user gesture), and " +
            "notify once `permission` is \"granted\". (Said once until the permission is granted again.)", this._target);
    }
    _nextId() {
        return `wcs-${++this._idSeq}`;
    }
    _err(error, message) {
        return { error, message };
    }
}

let registered = false;
function handleClick(event) {
    const target = event.target;
    if (!(target instanceof Element))
        return;
    // A misconfigured triggerAttribute (e.g. one with a space) makes the attribute
    // selector invalid and closest() throw SyntaxError; guard so a bad config
    // disables only this shortcut rather than killing every document click handler.
    let triggerElement;
    try {
        triggerElement = target.closest(`[${config.triggerAttribute}]`);
    }
    catch {
        return;
    }
    if (!triggerElement)
        return;
    const notifyId = triggerElement.getAttribute(config.triggerAttribute);
    if (!notifyId)
        return;
    // Resolve the registered constructor at call time instead of importing Notify as
    // a value, avoiding a components/Notify.ts ⇄ autoTrigger.ts cycle
    // (Notify.connectedCallback() calls registerAutoTrigger()). instanceof against
    // the customElements registry keeps the same identity guarantee.
    const NotifyCtor = customElements.get(config.tagNames.notify);
    const notifyElement = document.getElementById(notifyId);
    if (!NotifyCtor || !(notifyElement instanceof NotifyCtor))
        return;
    // The title comes from the trigger element: an explicit `data-notifytitle`
    // attribute wins, otherwise the element's trimmed text content. The body is an
    // optional `data-notifybody`. This keeps the click-driven shortcut declarative
    // without inventing a payload channel.
    const explicit = triggerElement.getAttribute("data-notifytitle");
    // `Element.textContent` is spec-guaranteed non-null (only Document / DocumentType
    // nodes return null, never an Element), so the cast is sound and lets us avoid an
    // unreachable `?? ""` branch. `triggerElement` is always an Element here.
    const title = explicit !== null ? explicit : triggerElement.textContent.trim();
    const body = triggerElement.getAttribute("data-notifybody");
    notifyElement.notify(title, body !== null ? { body } : undefined);
}
function registerAutoTrigger() {
    if (registered)
        return;
    registered = true;
    document.addEventListener("click", handleClick);
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/upgrade-properties.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
function hasAccessorOnPrototype(target, name) {
    let proto = Object.getPrototypeOf(target);
    while (proto !== null) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        if (descriptor !== undefined) {
            return typeof descriptor.get === "function" || typeof descriptor.set === "function";
        }
        proto = Object.getPrototypeOf(proto);
    }
    return false;
}
// 属性になってしまったオブジェクトの入力（`files="[object File]"`）を、要素ごとに 1 回だけ言う。
// React 19 は定義前の要素にプロパティが無いのでオブジェクトを属性に書き、Vue の `.attr` も
// 書く。要素はその入力をプロパティでしか読まないので、何も受け取らず、何も言わなかった
// （docs/seam-apps.md、fw-inventory）。
const toldObjectAttribute = new WeakSet();
function warnObjectAttribute(element, name, value) {
    if (toldObjectAttribute.has(element))
        return;
    toldObjectAttribute.add(element);
    const tag = element.localName ?? "element";
    console.warn(`[wcs/input-as-attribute] <${tag}> has the attribute ${name}="${value}": an object was written as an ` +
        `attribute, so the element did not receive it. A framework does that when the property is set before the ` +
        `element's definition loads (React 19), or when told to (Vue's .attr). Load the definition before rendering, ` +
        `or assign the property through a ref (Vue: .prop). (Said once per element.)`, element);
}
/**
 * `connectedCallback` の先頭で呼ぶ。宣言済み input のうち upgrade 前の代入で
 * accessor をシャドウしている own プロパティを、delete → 再代入で setter に通し直す。
 *
 * - 冪等: 再代入は accessor を通るので own プロパティは残らず、2 回目以降は no-op。
 * - 宣言に `inputs` が無い要素、`wcBindable` を持たない要素では何もしない。
 * - 値の意味は変えない。今まで捨てられていた代入が届くようになる一方向の変化。
 * - 値が `[object …]` の属性（属性に書かれてしまったオブジェクトの入力）は、要素ごとに 1 回警告する。
 */
function upgradeProperties(element) {
    const declaration = element.constructor?.wcBindable;
    const inputs = declaration?.inputs;
    if (inputs === undefined)
        return;
    const getAttribute = element.getAttribute;
    for (const input of inputs) {
        const name = input.name;
        const attribute = typeof getAttribute === "function" ? getAttribute.call(element, name.toLowerCase()) : null;
        if (attribute !== null && attribute.startsWith("[object "))
            warnObjectAttribute(element, name, attribute);
        if (!Object.prototype.hasOwnProperty.call(element, name))
            continue;
        if (!hasAccessorOnPrototype(element, name))
            continue;
        const record = element;
        const value = record[name];
        delete record[name];
        record[name] = value;
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/css-states.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// CSS CustomStateSet (`:state()`) reflection helpers for wcstack I/O node Shells.
//
// Probed once in the constructor with never-throw semantics: `attachInternals`
// is absent in happy-dom / older environments, and pre-125 Chromium rejects
// non-dashed state names from `states.add()`. Either case disables reflection
// silently while keeping the component functional.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/css-states.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/cssStates.ts). Those copies are generated — do not edit them.
/**
 * Attach `ElementInternals` and verify `CustomStateSet` write support.
 * Returns `null` when unavailable or rejected (never throws).
 */
function attachCssStates(element) {
    try {
        if (typeof element.attachInternals !== "function")
            return null;
        const internals = element.attachInternals();
        internals.states.add("wcs-probe");
        internals.states.delete("wcs-probe");
        return internals;
    }
    catch {
        return null;
    }
}
/**
 * Reflect wc-bindable custom events into `ElementInternals.states` (`:state()`)
 * and, when `debug-states` is present, mirror them to `data-wcs-state-*` attributes.
 */
function wireCssStates(element, internals, map) {
    if (internals === null)
        return;
    const states = internals.states;
    for (const [event, toStates] of Object.entries(map)) {
        element.addEventListener(event, (e) => {
            const debug = element.hasAttribute("debug-states");
            for (const [name, on] of Object.entries(toStates(e.detail))) {
                try {
                    if (on) {
                        states.add(name);
                    }
                    else {
                        states.delete(name);
                    }
                }
                catch { /* never-throw */ }
                if (debug)
                    element.toggleAttribute(`data-wcs-state-${name}`, on);
            }
        });
    }
}
/**
 * Return a snapshot array of active CSS custom states (debug-only; never exposes
 * the live `CustomStateSet`).
 */
function readDebugStates(internals) {
    return internals ? [...internals.states] : [];
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/input-attribute.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// 属性へ反映する wc-bindable 入力の producer 側（SPEC-extensions § Producer guidance for inputs の P1〜P3）。
// 入力の setter は属性をこの 2 関数で書く。それで次が揃う:
//   - `undefined` は「値が無い」（P1）: 属性を、この関数で最初に書く前の状態 — マークアップに書かれた値、
//     無ければ属性なし（= その入力の文書化した既定値）— へ戻す。applier プロファイルを宣言する binder は
//     値の後の `undefined` を書き（A2）、React 19 も書き、直接の代入でも届く。
//   - `null` はクリア（P2）: 属性なし、つまり文書化した既定値。
//   - どちらも文字列 "undefined" / "null" として属性に入らない。
//
// 「最初に書く前」は、その最初の書き込みのときに読む（遅延）。upgrade 前に代入されたプロパティは
// connectedCallback の upgradeProperties() が通し直すので、そのときにはパーサが書いた属性が揃っている。
// 要素自身が setter を通さずに書いた属性は、最初の書き込みより前なら「最初の状態」に含まれる。
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/input-attribute.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/inputAttribute.ts). Those copies are generated — do not edit them.
const initialAttributes = new WeakMap();
/** The attribute as it stood before the first write through these helpers. */
function initialAttribute(el, name) {
    let byName = initialAttributes.get(el);
    if (byName === undefined) {
        byName = new Map();
        initialAttributes.set(el, byName);
    }
    if (!byName.has(name))
        byName.set(name, el.getAttribute(name));
    return byName.get(name);
}
function writeAttribute(el, name, value) {
    if (value === null)
        el.removeAttribute(name);
    else
        el.setAttribute(name, value);
}
/**
 * A value attribute. `value` is written as `String(value)`; `null` removes the attribute;
 * `undefined` restores the attribute the element started with.
 */
function reflectAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value === null ? null : String(value));
}
/**
 * A boolean attribute, present while `value` is truthy (`null` and `false` remove it);
 * `undefined` restores the attribute the element started with.
 */
function reflectBooleanAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value ? "" : null);
}

/**
 * `<wcs-notify>` — declarative desktop notifications. Wraps NotificationCore and
 * exposes both directions in one tag:
 *
 * - **`notice`** (reactive input): writing a *changed* value shows a notification,
 *   suppressing same-value writes so it fires only when the bound source actually
 *   changes. The imperative `notify` command instead shows on demand (even the
 *   same text again). See `docs/notification-tag-design.md` § 2.
 * - **`request` / `notify` / `close` / `closeAll`** commands (state → element).
 * - per-notification options (`body` / `icon` / `badge` / `tag` / `lang` / `dir` /
 *   `require-interaction` / `silent` / `renotify`) as mirrored attributes.
 * - `mode` selects the show backend (`auto` / `sw` / `constructor`).
 * - the Core's observable surface (permission / granted / … / error / clicked /
 *   closed / shown) via delegated getters; clicked/closed/shown carry the
 *   `{ tag, data, action }` payload for event-token wiring.
 */
class WcsNotify extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...NotificationCore.wcBindable,
        // Shell-level settable surface. `notice` is a momentary reactive command-property
        // with no mirrored attribute (it carries dynamic text, not declarative config),
        // mirroring <wcs-speak>'s `say`. The rest mirror their HTML attributes idempotently.
        inputs: [
            { name: "notice" },
            { name: "mode", attribute: "mode" },
            { name: "body", attribute: "body" },
            { name: "icon", attribute: "icon" },
            { name: "badge", attribute: "badge" },
            { name: "tag", attribute: "tag" },
            { name: "lang", attribute: "lang" },
            { name: "dir", attribute: "dir" },
            { name: "requireInteraction", attribute: "require-interaction" },
            { name: "silent", attribute: "silent" },
            { name: "renotify", attribute: "renotify" },
            { name: "manual", attribute: "manual" },
        ],
        commands: NotificationCore.wcBindable.commands,
    };
    _core;
    _notice = "";
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new NotificationCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-notify:permission-change": (d) => ({
                granted: d === "granted", denied: d === "denied",
                prompt: d === "prompt", unsupported: d === "unsupported",
            }),
            "wcs-notify:error": (d) => ({ error: d != null }),
        });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- Attribute accessors ---
    // Input setters never let setAttribute stringify null / undefined: `null`
    // removes the attribute (the default — no option, `mode` "auto"), `undefined`
    // restores the attribute the element started with (wc-bindable producer
    // guidance P1; @wcstack/state, React 19 and a direct assignment deliver it).
    get mode() {
        const m = this.getAttribute("mode");
        return (m === "sw" || m === "constructor") ? m : "auto";
    }
    set mode(value) {
        reflectAttribute(this, "mode", value);
    }
    get body() {
        return this.getAttribute("body") ?? "";
    }
    set body(value) {
        reflectAttribute(this, "body", value);
    }
    get icon() {
        return this.getAttribute("icon") ?? "";
    }
    set icon(value) {
        reflectAttribute(this, "icon", value);
    }
    get badge() {
        return this.getAttribute("badge") ?? "";
    }
    set badge(value) {
        reflectAttribute(this, "badge", value);
    }
    get tag() {
        return this.getAttribute("tag") ?? "";
    }
    set tag(value) {
        reflectAttribute(this, "tag", value);
    }
    // NOTE: `lang` and `dir` intentionally repurpose the standard HTMLElement IDL
    // attributes as per-notification options (forwarded to NotificationOptions).
    // This element is always display:none, so overriding their normal rendering
    // semantics has no visual effect — but be aware the values mean "the
    // notification's language/direction", not the host element's.
    get lang() {
        return this.getAttribute("lang") ?? "";
    }
    set lang(value) {
        reflectAttribute(this, "lang", value);
    }
    get dir() {
        return this.getAttribute("dir") ?? "";
    }
    set dir(value) {
        reflectAttribute(this, "dir", value);
    }
    get requireInteraction() {
        return this.hasAttribute("require-interaction");
    }
    set requireInteraction(value) {
        reflectBooleanAttribute(this, "require-interaction", value);
    }
    get silent() {
        return this.hasAttribute("silent");
    }
    set silent(value) {
        reflectBooleanAttribute(this, "silent", value);
    }
    get renotify() {
        return this.hasAttribute("renotify");
    }
    set renotify(value) {
        reflectBooleanAttribute(this, "renotify", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    // --- Reactive command-property ---
    get notice() {
        return this._notice;
    }
    set notice(value) {
        // Reactive: writing a new value shows it. `manual` mutes the path entirely
        // (the imperative `notify` command still works). A wc-bindable applier
        // writes `undefined` after a value (applier profile A2; @wcstack/state and
        // React 19 do), and a direct assignment can: "no value" is not a notice, so
        // null/undefined are a no-op.
        if (value == null)
            return;
        if (this.manual)
            return;
        const v = String(value);
        // Same-value guard: only show when the bound source actually changes. To show
        // the same text again on demand, use the `notify` command instead. (This is
        // the only spam guard the package provides — see docs § 2-c; debounce is the
        // caller's job via a filter, e.g. `notice@x|debounce(1000)`.)
        if (v === this._notice)
            return;
        this._notice = v;
        this.notify(v);
    }
    // --- Core delegated getters ---
    get permission() {
        return this._core.permission;
    }
    get granted() {
        return this._core.granted;
    }
    get denied() {
        return this._core.denied;
    }
    get prompt() {
        return this._core.prompt;
    }
    get unsupported() {
        return this._core.unsupported;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    get clicked() {
        return this._core.clicked;
    }
    get closed() {
        return this._core.closed;
    }
    get shown() {
        return this._core.shown;
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Commands ---
    request() {
        return this._core.request();
    }
    notify(title, options) {
        // Explicit options (from a command-token emit) win per-key over the attribute
        // defaults, so `notify.emit(title, { body })` still picks up the element's icon.
        return this._core.notify(title, { ...this._options(), ...(options ?? {}) });
    }
    close(tag) {
        this._core.close(tag);
    }
    closeAll() {
        this._core.closeAll();
    }
    // --- Internal ---
    _options() {
        const o = {};
        if (this.body !== "")
            o.body = this.body;
        if (this.icon !== "")
            o.icon = this.icon;
        if (this.badge !== "")
            o.badge = this.badge;
        if (this.tag !== "")
            o.tag = this.tag;
        if (this.lang !== "")
            o.lang = this.lang;
        if (this.dir === "auto" || this.dir === "ltr" || this.dir === "rtl")
            o.dir = this.dir;
        if (this.requireInteraction)
            o.requireInteraction = true;
        if (this.silent)
            o.silent = true;
        if (this.renotify)
            o.renotify = true;
        return o;
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        // Begin observing permission and subscribing to SW click relays (or revive
        // after a reconnect). The returned promise is held as connectedCallbackPromise
        // for SSR.
        this._connectedCallbackPromise = this._core.observe(this.mode);
    }
    // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
    // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
    // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
    connectedMoveCallback() { }
    disconnectedCallback() {
        // Detach subscriptions. Open notifications are left on screen (see Core docs);
        // call close()/closeAll() to dismiss.
        this._core.dispose();
    }
}

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/define-element.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
/**
 * One copy of each package on a page (docs/timing-and-firing-contract.md §24). The first copy the
 * page evaluates defines the tags and a second one does nothing, so a copy that finds its tag defined
 * by another copy of the package — not its class, not a subclass of it, not the same version — warns
 * `[wcs/package-twice]` once per registry, naming both versions. The classes it defines carry
 * `"<package>@<version>"` under `Symbol.for("wcstack.package")`; a class without it is named
 * "another copy of <package> that does not name its version" (an older copy, or one loaded through
 * an entry that does not stamp).
 */
/** The static a class defined through this helper carries: `"@wcstack/fetch@<version>"`. */
const PACKAGE_STAMP = Symbol.for("wcstack.package");
/** The registries this copy warned about: one warning per package per registry. */
const warned = new WeakSet();
/**
 * Marks `cls` as defined by `pkg` (`"@wcstack/fetch@<version>"`). A subclass inherits the mark, and
 * `defineProperty` writes it even where a parent's mark is read-only.
 */
function stampPackage(cls, pkg) {
    Object.defineProperty(cls, PACKAGE_STAMP, { value: pkg, configurable: true });
}
/**
 * Warns when `tag` is defined as `existing` by another copy of the package `pkg` names: `existing`
 * is neither `own` nor a subclass of it (omit `own` when the copy has no class to compare with), and
 * carries another version or none. Once per registry.
 */
function warnIfAnotherCopy(registry, tag, existing, own, pkg) {
    if (own !== undefined && (existing === own || existing.prototype instanceof own))
        return;
    const theirs = existing[PACKAGE_STAMP];
    if (theirs === pkg || warned.has(registry))
        return;
    warned.add(registry);
    const name = pkg.slice(0, pkg.lastIndexOf("@"));
    console.warn(`[${name}] [wcs/package-twice] <${tag}> is already defined by ` +
        `${theirs ?? `another copy of ${name} that does not name its version`}; ` +
        `this copy, ${pkg}, does nothing. Load each package once.`);
}
/**
 * Defines each `[tag, class]` in `registry` unless the tag is already defined, stamping the class
 * with `pkg` (`"@wcstack/fetch@<version>"`). A tag another copy of the package defined first is left
 * as it is, with the warning above.
 */
function defineElements(registry, pkg, definitions) {
    for (const [tag, cls] of definitions) {
        const existing = registry.get(tag);
        if (existing === undefined) {
            stampPackage(cls, pkg);
            registry.define(tag, cls);
        }
        else {
            warnIfAnotherCopy(registry, tag, existing, cls, pkg);
        }
    }
}

/**
 * Register this package's tags. Pass a scoped `CustomElementRegistry` to define
 * them for a single shadow tree -- scoped registries do not inherit the global
 * one, so a tree using one needs its own definitions.
 */
function registerComponents(registry = customElements) {
    defineElements(registry, `${pkg.name}@${pkg.version}`, [
        [config.tagNames.notify, WcsNotify],
    ]);
}

function bootstrapNotification(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { NotificationCore, WCS_NOTIFY_ERROR_CODE, WcsNotify, bootstrapNotification, getConfig };
//# sourceMappingURL=index.esm.js.map
