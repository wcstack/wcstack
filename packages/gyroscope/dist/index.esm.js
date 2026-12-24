const _config = {
    tagNames: {
        gyroscope: "wcs-gyroscope",
    },
};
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
    const clone = {};
    for (const key of Object.keys(obj)) {
        clone[key] = deepClone(obj[key]);
    }
    return clone;
}
let frozenConfig = null;
const config = _config;
function getConfig() {
    if (!frozenConfig) {
        frozenConfig = deepFreeze(deepClone(_config));
    }
    return frozenConfig;
}
/** A misspelt option would otherwise do nothing: `bootstrapGyroscope` refuses it. */
function invalid(key) {
    throw new Error(`[@wcstack/gyroscope] bootstrapGyroscope: "${key}" is not one of its options, or not of the option's type.`);
}
/**
 * Applies the options given; an undefined value is left out. An option this package does not
 * have, a value of another type than its default (null, or an array for an object, included) or
 * a tag name it does not define throws, and then nothing is applied.
 */
function setConfig(partialConfig) {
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
    for (const [name, tag] of givenTags)
        tags[name] = tag;
    frozenConfig = null;
}

var pkg = {"name":"@wcstack/gyroscope","version":"4.37.0"};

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

/**
 * gyroscopeCapabilities.ts
 *
 * Gyroscope node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。sensor は監視系(継続 subscribe/unsubscribe)で競合する operation を持た
 * ないため lane は持たず、error taxonomy(errorInfo)のみを採用する。
 *
 * sensor family(accelerometer / gyroscope / magnetometer / ambient-light-sensor)は
 * error 面が構造同一(`{ error: <name>, message }`、`.error` が Error.name / "unsupported"
 * / "error" fallback)なので、taxonomy も 4 兄弟で一致させる。
 */
/** 安定した gyroscope error code(taxonomy)。値は公開キーとして固定。 */
const WCS_GYROSCOPE_ERROR_CODE = {
    /** Sensor API 非対応(`globalThis.Gyroscope` も `DeviceMotionEvent` も不在)。 */
    CapabilityMissing: "capability-missing",
    /** `SecurityError` / `NotAllowedError` — 権限拒否・feature-policy ブロック、または質問を出せなかった `requestPermission()`。 */
    NotAllowed: "not-allowed",
    /** `NotReadableError` — センサーハードウェアを読めない。 */
    NotReadable: "not-readable",
    /** その他の SensorErrorEvent / 想定外の失敗。 */
    SensorError: "sensor-error",
};
/**
 * sensor の失敗を serializable な error taxonomy に写す。`name` は error detail の
 * `.error`(`Error.name` / "unsupported" / "error" fallback)。
 *
 * - "unsupported" は開始前の能力欠如 → phase="probe" / capability-missing。
 * - `SecurityError` / `NotAllowedError` は sensor 構築時の権限拒否 → phase="start" /
 *   not-allowed。retry で回復しない(recoverable=false)。
 *   ただし `askRefused`(`requestPermission()` の reject)のときは recoverable=true:
 *   iOS はタップの外から呼ばれると質問を出さずに `NotAllowedError` で reject する。
 *   利用者の拒否ではなく、タップから呼び直せば質問が出る。
 * - `NotReadableError` は稼働中のハードウェア読取失敗 → phase="execute" / not-readable。
 * - それ以外(SensorErrorEvent の他 name / "error" fallback)は phase="execute" /
 *   sensor-error。
 */
function deriveGyroscopeErrorInfo(name, message, askRefused = false) {
    if (name === "unsupported") {
        return { code: WCS_GYROSCOPE_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (name === "SecurityError" || name === "NotAllowedError") {
        return { code: WCS_GYROSCOPE_ERROR_CODE.NotAllowed, phase: "start", recoverable: askRefused, message };
    }
    if (name === "NotReadableError") {
        return { code: WCS_GYROSCOPE_ERROR_CODE.NotReadable, phase: "execute", recoverable: false, message };
    }
    return { code: WCS_GYROSCOPE_ERROR_CODE.SensorError, phase: "execute", recoverable: false, message };
}

const NULL_READING = Object.freeze({ x: null, y: null, z: null });
// `devicemotion`'s `rotationRate` is in degrees per second; `Gyroscope` reports radians per second.
const RAD_PER_DEG = Math.PI / 180;
/**
 * Headless Gyroscope primitive. A thin, framework-agnostic wrapper around
 * the Generic Sensor API's `Gyroscope` class exposed through the
 * wc-bindable protocol — and, where the browser has no such class (iPhone and
 * iPad Safari, Firefox on Android), around `window`'s `devicemotion` event,
 * whose `rotationRate` is the same quantity in degrees per second.
 *
 * The platform `Sensor` base class (shared by `Accelerometer` / `Gyroscope` /
 * `Magnetometer` / `AmbientLightSensor`) reports failure through an `'error'`
 * event rather than a rejected promise, so this Core can satisfy never-throw
 * (docs/async-io-node-guidelines.md §3.6) by simply forwarding that event —
 * see docs/sensor-tag-design.md §0. The one place a synchronous
 * exception *can* still escape the platform API is the `Gyroscope`
 * constructor itself (e.g. `SecurityError` on permission denial or a
 * feature-policy block); `_createSensor()` wraps that single call in
 * try/catch, mirroring FetchCore's `_doFetch` try/catch around
 * `globalThis.fetch` (packages/fetch/src/core/FetchCore.ts).
 *
 * `x`/`y`/`z` are three getters derived from the single `wcs-gyroscope:reading`
 * event (mirroring how NetworkCore exposes effectiveType/downlink/… from one
 * `wcs-network:change` event): the native `reading` event already reports all
 * three axes together, so they are not split into independent events. `reading`
 * is an event-like signal (a fresh sample every time, not a settled state) and
 * is therefore deliberately NOT same-value guarded — every sample dispatches.
 * `error` is state-like (denial / unsupported does not change from tick to
 * tick) and IS same-value guarded, and is published on its own
 * `wcs-gyroscope:error` event, independent of `reading`.
 *
 * No `_gen` generation guard: start()/stop() are a synchronous
 * subscribe/unsubscribe toggle with no asynchronous probe whose stale
 * resolution could race a dispose() — see docs/sensor-tag-design.md §1.5
 * (the same reasoning as NetworkCore, docs/network-tag-design.md §5).
 * `requestPermission()` does await the browser's answer, but what it writes
 * afterwards is a plain `permissionState` / `error` value with no subscription
 * or resource to race — the same benign shape as `<wcs-tilt>`'s
 * (docs/timing-and-firing-contract.md §8.2).
 *
 * Permissions: this Core does not query `navigator.permissions` itself.
 * Compose with `<wcs-permission name="gyroscope">` for the Generic Sensor's
 * own permission — see docs/sensor-tag-design.md §"2番目の決定: Permissions APIとの合成".
 * `permissionState` here is only the answer to iOS's `DeviceMotionEvent.requestPermission()`,
 * which no Permissions API entry reports.
 */
class GyroscopeCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "x", event: "wcs-gyroscope:reading", semantics: "state", getter: (e) => e.detail.x },
            { name: "y", event: "wcs-gyroscope:reading", semantics: "state", getter: (e) => e.detail.y },
            { name: "z", event: "wcs-gyroscope:reading", semantics: "state", getter: (e) => e.detail.z },
            // What the browser answered to requestPermission(): "unknown" until it answers.
            { name: "permissionState", event: "wcs-gyroscope:permission-changed", semantics: "state" },
            { name: "error", event: "wcs-gyroscope:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error.error` (the Error.name /
            // "unsupported"); the existing `error` property/event are unchanged. Fires
            // wcs-gyroscope:error-info-changed. No lane — the sensor is a monitor.
            { name: "errorInfo", event: "wcs-gyroscope:error-info-changed", semantics: "state" },
            // This page can use the sensor: an API is there (the class, or `devicemotion`)
            // and neither a Permissions-Policy nor an insecure context forbids it. Not
            // whether the device has a sensor, and not whether the user will allow it.
            { name: "supported", event: "wcs-gyroscope:supported-changed", semantics: "state" },
        ],
        commands: [{ name: "requestPermission", async: true }, { name: "start" }, { name: "stop" }],
    };
    _target;
    _reading = NULL_READING;
    _permissionState = "unknown";
    _error = null;
    _errorInfo = null;
    // The value the last wcs-gyroscope:supported-changed carried (none yet: false).
    _supportedPublished = false;
    // The live sensor instance while started (null otherwise), kept so stop()
    // can remove its listeners precisely and so start() can detect "already
    // started" without a separate boolean (docs/async-io-node-guidelines.md
    // §3.5 idempotency).
    _sensor = null;
    // The `devicemotion` fallback: true while subscribed. `_motionGap` is the
    // shortest time in ms between two published readings (0: every event), and
    // `_motionLast` the `timeStamp` of the event last published.
    _motion = false;
    _motionGap = 0;
    _motionLast = -Infinity;
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get x() {
        return this._reading.x;
    }
    get y() {
        return this._reading.y;
    }
    get z() {
        return this._reading.z;
    }
    get permissionState() {
        return this._permissionState;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-gyroscope:error-info-changed`), derived from `error`; the existing
     * `error` property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    /**
     * Whether this page can use the sensor: the `Gyroscope` class or
     * `DeviceMotionEvent` is there, and neither an insecure context nor a
     * Permissions-Policy that forbids `gyroscope` is in the way. Read at call
     * time, never cached. It cannot say whether the device has a sensor.
     */
    get supported() {
        return this._api() !== null && featureUnavailable("gyroscope") === null;
    }
    /** No asynchronous probe to await: start()/stop() are synchronous
     *  (docs/async-io-node-guidelines.md §3.8 is satisfied trivially, mirroring
     *  NetworkCore). */
    get ready() {
        return Promise.resolve();
    }
    // --- State setters ---
    // Deliberately NOT same-value guarded: a `reading` is a fresh sample, not a
    // settled state, so it must dispatch every time even when the values happen
    // to repeat (docs/sensor-tag-design.md §1.1).
    _setReading(reading) {
        this._reading = reading;
        this._target.dispatchEvent(new CustomEvent("wcs-gyroscope:reading", {
            detail: reading,
            bubbles: true,
        }));
    }
    _setPermissionState(state) {
        if (this._permissionState === state)
            return;
        this._permissionState = state;
        this._target.dispatchEvent(new CustomEvent("wcs-gyroscope:permission-changed", {
            detail: state,
            bubbles: true,
        }));
    }
    // `askRefused`: the failure is the browser refusing to ask (a rejected
    // requestPermission()), which a call from a tap can still turn around.
    _setError(error, askRefused = false) {
        // Same-value guard (by error name + message): error is state-like, unlike
        // reading — a repeated identical error (same name and message) must not
        // redispatch. Note `error` is also STICKY: only an answered
        // requestPermission() calls _setError(null), so a successful (re)start does
        // not clear a prior failure — the monitoring sensor family deliberately keeps
        // the last observed error (docs/sensor-tag-design.md §1.5).
        if (this._error?.error === error?.error && this._error?.message === error?.message)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // error name (or null on clear). Fires before the `error` event so an observer
        // binding both sees the classification first, mirroring the io-node family.
        this._commitErrorInfo(error === null ? null : deriveGyroscopeErrorInfo(error.error, error.message, askRefused));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-gyroscope:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (which already same-value-guards on the error name
    // + message), so errorInfo transitions exactly when error does — no separate
    // guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-gyroscope:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    // --- Public API ---
    /**
     * Dispatch `wcs-gyroscope:supported-changed` when `supported` differs
     * from the value last dispatched (false before the first). The Shell calls it
     * on connect, so a listener other than a binding — which reads the property
     * when it binds — learns the value too.
     */
    publishSupported() {
        const supported = this.supported;
        if (this._supportedPublished === supported)
            return;
        this._supportedPublished = supported;
        this._target.dispatchEvent(new CustomEvent("wcs-gyroscope:supported-changed", {
            detail: supported,
            bubbles: true,
        }));
    }
    /**
     * Ask for what start() needs, where there is a question to ask. Only iOS
     * Safari has one, and only on the `devicemotion` fallback: the static,
     * tap-gated `DeviceMotionEvent.requestPermission()`. Everywhere else the
     * sensor can be started (the Generic Sensor class, or `devicemotion` without
     * the gate) this resolves to `"granted"` at once without asking anything, so
     * a page writes one `requestPermission()` → `start()` flow for every browser.
     * The Generic Sensor's own permission is not asked here: `start()` reports a
     * refusal through `error`, and `<wcs-permission name="gyroscope">` watches it.
     *
     * `permissionState` changes only when the browser answers. A rejection is
     * not an answer: iOS rejects (`NotAllowedError`) when the call does not come
     * from a tap, without showing the question. It leaves `permissionState` as it
     * was, lands in `error` (never-throw, §3.6) and resolves to the unchanged
     * state — as does a browser with neither API (`unsupported`). An answer
     * clears an `error` left by an earlier attempt, as in `<wcs-tilt>`.
     */
    async requestPermission() {
        const api = this._api();
        if (api === null) {
            this._setError({ error: "unsupported", message: "Gyroscope is not supported" });
            return this._permissionState;
        }
        const Ctor = api === "motion" ? globalThis.DeviceMotionEvent : undefined;
        if (typeof Ctor?.requestPermission !== "function") {
            this._setError(null);
            this._setPermissionState("granted");
            return "granted";
        }
        try {
            const result = await Ctor.requestPermission();
            const state = result === "granted" ? "granted" : "denied";
            this._setError(null);
            this._setPermissionState(state);
            return state;
        }
        catch (e) {
            // never-throw. The browser refused to ask: the user was not asked, so
            // nothing is known about the permission that was not known before.
            this._setError({ error: e?.name ?? "error", message: e?.message ?? String(e) }, true);
            return this._permissionState;
        }
    }
    /**
     * Start the sensor at the given `frequency` (Hz), or the platform default
     * when omitted. Idempotent while already started: a redundant start() does
     * not construct a second sensor instance (which would leak the first).
     * Restart with a different frequency via stop() + start().
     *
     * Where the browser has no `Gyroscope` class but has `devicemotion`, it
     * subscribes to that instead; which of the two is decided at each start().
     * `devicemotion` has its own rate, so there `frequency` only thins: a reading
     * arriving sooner than `1000 / frequency` ms after the last published one is
     * dropped.
     *
     * Synchronous, mirroring the native `Sensor.start()` — never throws
     * (docs/async-io-node-guidelines.md §3.6): both "unsupported" and a
     * synchronous constructor exception (permission denial, feature-policy
     * block) are converted to the `error` property instead of propagating.
     */
    start(frequency) {
        if (this._sensor || this._motion)
            return;
        if (this._api() === "motion") {
            this._motionGap = frequency !== undefined && frequency > 0 ? 1000 / frequency : 0;
            this._motionLast = -Infinity;
            this._motion = true;
            globalThis.window?.addEventListener("devicemotion", this._onMotion);
            return;
        }
        const sensor = this._createSensor(frequency);
        if (!sensor)
            return;
        sensor.addEventListener("reading", this._onReading);
        sensor.addEventListener("error", this._onError);
        this._sensor = sensor;
        try {
            sensor.start();
        }
        catch (e) {
            // Defensive: the platform contract says start()/stop() do not throw
            // (failures surface via the 'error' event), but never-throw is a hard
            // requirement here, so guard against a non-conformant implementation
            // too.
            this._teardownSensor(sensor);
            this._setError({ error: e?.name ?? "error", message: e?.message ?? String(e) });
        }
    }
    /** Stop the sensor and detach its listeners. Safe to call when not started. */
    stop() {
        if (this._motion) {
            this._motion = false;
            globalThis.window?.removeEventListener("devicemotion", this._onMotion);
            return;
        }
        if (!this._sensor)
            return;
        const sensor = this._sensor;
        try {
            sensor.stop();
        }
        catch {
            // Never-throw defensive guard, symmetric with start(). Teardown below
            // still runs so listeners are detached regardless.
        }
        this._teardownSensor(sensor);
    }
    /** Lifecycle alias for start(), so the Shell's connectedCallback can drive
     *  this Core the same way as other IO nodes' observe()/dispose() pair. No
     *  asynchronous probe, so the returned promise always resolves immediately. */
    observe(frequency) {
        this.start(frequency);
        return this.ready;
    }
    /** Lifecycle alias for stop(), invoked from the Shell's disconnectedCallback. */
    dispose() {
        this.stop();
    }
    // --- Internal ---
    // Which API a start() uses, decided at each call (docs/async-io-node-guidelines.md
    // §3.7): the Generic Sensor class where the browser has it, `devicemotion`
    // where it has only that, null where it has neither.
    _api() {
        const g = globalThis;
        if (typeof g.Gyroscope === "function")
            return "sensor";
        if (typeof g.DeviceMotionEvent === "function")
            return "motion";
        return null;
    }
    // Detach a sensor that is finished: stopped, failed in start(), or reported
    // an `error` event. A sensor whose `error` event arrives while its start()
    // is still running, and whose start() then throws, is torn down twice: the
    // second time its listeners are already off, which removeEventListener
    // takes — and a start() from an `error` listener may have put a newer
    // sensor in its place by then, which stays.
    _teardownSensor(sensor) {
        sensor?.removeEventListener("reading", this._onReading);
        sensor?.removeEventListener("error", this._onError);
        if (this._sensor === sensor)
            this._sensor = null;
    }
    /**
     * Construct the platform `Gyroscope`, guarding both non-support and a
     * synchronous constructor exception. Never calls the raw `new Gyroscope(...)`
     * anywhere else in this class — see docs/sensor-tag-design.md §1.5.
     *
     * API resolution is call-time (docs/async-io-node-guidelines.md §3.7):
     * re-checked on every start(), never cached, so tests can install/remove
     * the global freely and an unsupported environment is always reported
     * correctly.
     */
    _createSensor(frequency) {
        const Ctor = globalThis.Gyroscope;
        if (typeof Ctor !== "function") {
            this._setError({ error: "unsupported", message: "Gyroscope is not supported" });
            return null;
        }
        try {
            return new Ctor(frequency !== undefined ? { frequency } : undefined);
        }
        catch (e) {
            // SecurityError (permission denial, feature-policy block) or any other
            // synchronous construction failure. Mirrors the FetchCore._doFetch
            // try/catch structure (packages/fetch/src/core/FetchCore.ts) — a
            // synchronous constructor call here instead of an awaited fetch().
            this._setError({ error: e?.name ?? "error", message: e?.message ?? String(e) });
            return null;
        }
    }
    _onReading = (event) => {
        const sensor = event.target;
        this._setReading({ x: sensor.x, y: sensor.y, z: sensor.z });
    };
    // The `devicemotion` fallback. `rotationRate` is in degrees per second:
    // `beta` around the device's x axis, `gamma` around y, `alpha` around z.
    // `Gyroscope` reports radians per second around x / y / z.
    _onMotion = (event) => {
        const r = event.rotationRate;
        // A device without the sensor (a PC) still fires the event, with null in every field.
        if (!r || !Number.isFinite(r.alpha) || !Number.isFinite(r.beta) || !Number.isFinite(r.gamma))
            return;
        if (event.timeStamp - this._motionLast < this._motionGap)
            return;
        this._motionLast = event.timeStamp;
        this._setReading({ x: r.beta * RAD_PER_DEG, y: r.gamma * RAD_PER_DEG, z: r.alpha * RAD_PER_DEG });
    };
    _onError = (event) => {
        const err = event.error;
        // The sensor that reported the error is finished (the platform deactivates
        // it): detach it before publishing, so the next start() builds a fresh one
        // instead of taking this one for "already started". It is `_sensor`: this
        // listener is on a sensor only while that sensor is the current one.
        this._teardownSensor(this._sensor);
        // Fallback is a meaningful constant, NOT String(err): a SensorErrorEvent
        // without an `error` field would otherwise stringify `undefined` into the
        // literal message "undefined" (aligned across the sensor family).
        this._setError({ error: err?.name ?? "error", message: err?.message ?? "Sensor error" });
    };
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
 * `<wcs-gyroscope>` — declarative Generic Sensor API (`Gyroscope`)
 * monitor + start/stop control, on `devicemotion` where the browser has no
 * such class (iPhone and iPad Safari, Firefox on Android).
 *
 * Unlike `<wcs-network>` / `<wcs-permission>` (pure monitors), this Shell is a
 * bidirectional node: `start`/`stop` commands (command-token: state → element)
 * alongside the `x`/`y`/`z`/`error` observable surface (event-token: element →
 * state). The `frequency` attribute is the sole configuration input, forwarded
 * to the platform `Gyroscope` constructor's `{ frequency }` option
 * (docs/sensor-tag-design.md §1.2). The getter normalizes it: a non-finite or
 * non-positive value (NaN, 0, negative) reads back as `null` — meaning "no
 * frequency specified" — so start() falls back to the platform default rather
 * than forwarding a value the sensor would reject, and says so once
 * (`[wcs/frequency-invalid]`). Any positive finite value is passed through
 * verbatim (no upper-bound clamping — the browser caps a rate above what it
 * allows).
 *
 * The Generic Sensor's permission is intentionally NOT tracked here. Compose
 * with `<wcs-permission name="gyroscope">` instead (see the README's
 * permission example, "Gate on permission, then start", and
 * docs/sensor-tag-design.md). `requestPermission` / `permissionState` are for
 * the one question no Permissions API entry reports: iOS's
 * `DeviceMotionEvent.requestPermission()`.
 */
class WcsGyroscope extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...GyroscopeCore.wcBindable,
        inputs: [{ name: "frequency" }],
        // Core の commands をそのまま継承（単一情報源）。
        commands: GyroscopeCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    _frequencyWarned = false;
    constructor() {
        super();
        this._core = new GyroscopeCore(this);
        this._internals = this._initInternals();
        this._wireStates({
            "wcs-gyroscope:error": (d) => ({ error: d != null }),
        });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return this._internals ? [...this._internals.states] : [];
    }
    _initInternals() {
        // never-throw (async-io-node-guidelines.md §3.6): attachInternals is absent
        // in happy-dom / older environments, and pre-125 Chromium rejects
        // non-dashed state names from states.add() (probed and discarded here).
        // Either case silently disables reflection — the component still works,
        // it just doesn't expose :state() selectors.
        try {
            if (typeof this.attachInternals !== "function")
                return null;
            const internals = this.attachInternals();
            internals.states.add("wcs-probe");
            internals.states.delete("wcs-probe");
            return internals;
        }
        catch {
            return null;
        }
    }
    _wireStates(map) {
        if (this._internals === null)
            return;
        const states = this._internals.states;
        for (const [event, toStates] of Object.entries(map)) {
            this.addEventListener(event, (e) => {
                const debug = this.hasAttribute("debug-states");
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
                        this.toggleAttribute(`data-wcs-state-${name}`, on);
                }
            });
        }
    }
    // --- Attribute accessors ---
    /**
     * Sampling frequency in Hz. Reads back `null` when unset, blank, or when the
     * attribute does not parse to a positive finite number (NaN, `"0"`, negative)
     * — in every such "no usable value" case the platform default applies.
     *
     * Note the deliberate set/get asymmetry: `set frequency(0)` (or any
     * non-positive/non-finite value) still writes the attribute verbatim for
     * transparency/inspectability, but the getter normalizes it back to `null`.
     * A round-trip through a non-positive value therefore does NOT preserve it —
     * that value carries no valid sampling meaning, so it is treated as "unset"
     * on read. Only positive finite frequencies survive a set→get round-trip.
     *
     * This value is read only at `start()` time. There is no
     * `attributeChangedCallback`, and `GyroscopeCore.start()` is idempotent
     * while already started (a redundant call is a no-op), so setting
     * `frequency` (attribute or property) on an already-running sensor has no
     * effect until the caller `stop()`s and `start()`s again (see the README's
     * "Notes & limitations").
     */
    get frequency() {
        const attr = this.getAttribute("frequency");
        if (attr === null || attr.trim() === "")
            return null;
        const parsed = Number(attr);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
    set frequency(value) {
        // `null` removes the attribute (the platform default); `undefined` restores
        // the attribute the element started with — the authored frequency, or none
        // (wc-bindable producer guidance P1; React 19 and a direct assignment
        // deliver it, @wcstack/state does not).
        reflectAttribute(this, "frequency", value);
    }
    // --- Core delegated getters ---
    get x() {
        return this._core.x;
    }
    get y() {
        return this._core.y;
    }
    get z() {
        return this._core.z;
    }
    get permissionState() {
        return this._core.permissionState;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    // Computed at call time: a binding reads it when it binds, with no event.
    get supported() {
        return this._core.supported;
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Commands ---
    requestPermission() {
        return this._core.requestPermission();
    }
    start() {
        this._warnUnusableFrequency();
        this._core.start(this.frequency ?? undefined);
    }
    stop() {
        this._core.stop();
    }
    // A `frequency` that is written but is not a positive number ("60hz", "0")
    // reads back as null, and the sensor then runs at the browser's default rate
    // with nothing else saying so. Said once per element.
    _warnUnusableFrequency() {
        if (this._frequencyWarned)
            return;
        const attr = this.getAttribute("frequency");
        if (attr === null || attr.trim() === "" || this.frequency !== null)
            return;
        this._frequencyWarned = true;
        console.warn(`[@wcstack/gyroscope] [wcs/frequency-invalid] <${this.localName}> frequency="${attr}" is not a ` +
            `positive number of Hz: the sensor runs at the browser's default rate. Write a number, e.g. frequency="30".`, this);
    }
    // --- Lifecycle ---
    // Deliberately does NOT auto-start the sensor on connect. Unlike
    // Geolocation (whose default phase acquires a fix immediately unless
    // `manual` is set), Gyroscope has no such "connect implies observing"
    // precedent in the design doc (docs/sensor-tag-design.md §1.3):
    // start/stop are the only commands, so connecting the element merely makes
    // it inert until a command-token `start` (or the `start()` method) is
    // invoked. This also keeps behavior predictable when composed with
    // `<wcs-permission name="gyroscope">`: the caller decides when to start,
    // typically gated on `granted`.
    connectedCallback() {
        // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
        upgradeProperties(this);
        this.style.display = "none";
        // No asynchronous probe to await (docs/async-io-node-guidelines.md §3.8);
        // kept for SSR uniformity with other IO nodes.
        this._connectedCallbackPromise = this._core.ready;
        // Starts nothing: publishes `supported` when it differs from the value last dispatched.
        this._core.publishSupported();
    }
    // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
    // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
    // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
    connectedMoveCallback() { }
    disconnectedCallback() {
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
        [config.tagNames.gyroscope, WcsGyroscope],
    ]);
}

function bootstrapGyroscope(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { GyroscopeCore, WCS_GYROSCOPE_ERROR_CODE, WcsGyroscope, bootstrapGyroscope, getConfig };
//# sourceMappingURL=index.esm.js.map
