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
    tagNames: {
        camera: "wcs-camera",
        recorder: "wcs-recorder",
    },
}, "[@wcstack/camera] bootstrapCamera");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/camera","version":"5.4.0"};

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

/** True when getUserMedia is reachable (secure context with a media-devices impl). */
function hasMediaDevices() {
    return typeof navigator !== "undefined"
        && !!navigator.mediaDevices
        && typeof navigator.mediaDevices.getUserMedia === "function";
}
/** True when MediaRecorder is available in this environment. */
function hasMediaRecorder() {
    return typeof globalThis !== "undefined"
        && typeof globalThis.MediaRecorder === "function";
}
/**
 * Translate a getUserMedia constraints object from the declarative
 * CameraConstraints surface. Always requests a video track; `audio` opts the
 * microphone in. `deviceId` (exact) takes precedence over `facingMode`.
 */
function buildConstraints(c) {
    const video = {};
    if (c.deviceId) {
        video.deviceId = { exact: c.deviceId };
    }
    else if (c.facingMode) {
        video.facingMode = c.facingMode;
    }
    if (typeof c.width === "number")
        video.width = c.width;
    if (typeof c.height === "number")
        video.height = c.height;
    const hasVideoConstraint = Object.keys(video).length > 0;
    return {
        video: hasVideoConstraint ? video : true,
        audio: c.audio === true,
    };
}
/** Normalize any thrown getUserMedia / MediaRecorder failure into a flat detail. */
function normalizeMediaError(error) {
    if (error && typeof error === "object" && "name" in error) {
        const name = String(error.name) || "Error";
        const message = "message" in error && error.message
            ? String(error.message)
            : `Media request failed: ${name}.`;
        return { name, message };
    }
    return { name: "Error", message: "Media request failed." };
}
// getUserMedia is absent on an insecure origin, and in a browser without it: say which.
function unsupportedError() {
    const reason = featureUnavailable("camera");
    return {
        name: "unsupported",
        message: reason === "insecure-context"
            ? featureUnavailableMessage("getUserMedia", "camera", reason)
            : "getUserMedia is not available in this browser.",
    };
}
/**
 * Why this page cannot use the camera (or, with `audio`, the microphone): not a secure
 * context, or turned off by a Permissions-Policy. `null` when it can, as far as the
 * platform tells. `device` says which one, for the permission output it makes unsupported.
 */
function mediaUnavailable(audio) {
    const camera = featureUnavailable("camera");
    if (camera !== null) {
        return { device: "camera", error: { name: "unsupported", message: featureUnavailableMessage("The camera", "camera", camera) } };
    }
    const microphone = audio ? featureUnavailable("microphone") : null;
    if (microphone !== null) {
        return { device: "microphone", error: { name: "unsupported", message: featureUnavailableMessage("The microphone", "microphone", microphone) } };
    }
    return null;
}
/**
 * Request a media stream. Never throws — resolves with `{ stream }` on success or
 * `{ error }` (normalized) on failure / when the API is unavailable.
 */
async function requestUserMedia(constraints) {
    if (!hasMediaDevices()) {
        return { error: unsupportedError() };
    }
    try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        return { stream };
    }
    catch (error) {
        return { error: normalizeMediaError(error) };
    }
}
/** Stop every track of a stream, releasing the camera/microphone hardware. */
function stopAllTracks(stream) {
    if (!stream)
        return;
    for (const track of stream.getTracks()) {
        track.stop();
    }
}
/**
 * Enumerate video input devices as plain snapshots. Labels are only populated
 * after a grant, so this is refreshed post-acquisition. Never throws.
 */
async function enumerateVideoDevices() {
    if (!hasMediaDevices() || typeof navigator.mediaDevices.enumerateDevices !== "function") {
        return [];
    }
    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        return devices
            .filter((d) => d.kind === "videoinput")
            .map((d) => ({
            deviceId: d.deviceId,
            label: d.label,
            groupId: d.groupId,
            kind: d.kind,
        }));
    }
    catch {
        return [];
    }
}

/**
 * Live monitor for a single media permission (`camera` or `microphone`) via the
 * Permissions API. Mirrors PermissionCore's two-phase pattern: an initial query
 * plus a live `change` subscription, guarded by a monotonic generation so a query
 * superseded by a rapid dispose/observe never attaches a stale listener.
 *
 * When the Permissions API is absent or rejects the descriptor (e.g. Firefox does
 * not accept the `camera` / `microphone` descriptor), the watcher reports
 * `"unsupported"`. The CameraCore then refines the state from the getUserMedia
 * outcome (granted on success, denied on NotAllowedError).
 */
class MediaPermissionWatcher {
    _name;
    _onChange;
    _status = null;
    _gen = 0;
    _subscribed = false;
    constructor(name, onChange) {
        this._name = name;
        this._onChange = onChange;
    }
    /** Issue the initial query and subscribe to live changes. Resolves when settled. */
    observe() {
        if (this._subscribed)
            return Promise.resolve();
        if (typeof navigator === "undefined" || !navigator.permissions
            || typeof navigator.permissions.query !== "function") {
            this._onChange("unsupported");
            return Promise.resolve();
        }
        this._subscribed = true;
        const gen = ++this._gen;
        return navigator.permissions
            .query({ name: this._name })
            .then((status) => {
            if (gen !== this._gen)
                return;
            this._status = status;
            this._onChange(status.state);
            status.addEventListener("change", this._onStatusChange);
        }, () => {
            if (gen !== this._gen)
                return;
            this._onChange("unsupported");
        });
    }
    /** Detach the live listener and invalidate any in-flight query. */
    dispose() {
        this._subscribed = false;
        this._gen++;
        if (this._status) {
            this._status.removeEventListener("change", this._onStatusChange);
            this._status = null;
        }
    }
    _onStatusChange = (event) => {
        const status = event.target;
        this._onChange(status.state);
    };
}

/**
 * Which streams a recorder is recording right now. A recorder borrows its stream and a
 * camera owns it, and neither holds the other; but a camera that stops its stream while
 * it is hidden ends a recording of it, so it asks here first
 * (`[wcs/camera-keep-alive-missing]`). Counted, since two recorders may record one stream.
 */
const recording = new WeakMap();
function beginRecording(stream) {
    recording.set(stream, (recording.get(stream) ?? 0) + 1);
}
function endRecording(stream) {
    const n = (recording.get(stream) ?? 0) - 1;
    if (n > 0)
        recording.set(stream, n);
    else
        recording.delete(stream);
}
function isRecording(stream) {
    return recording.has(stream);
}

/**
 * mediaCapabilities.ts
 *
 * camera / recorder node 固有の error code(taxonomy)と derivation。汎用の error info
 * 型は `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。
 *
 * この 1 ファイルを CameraCore(getUserMedia)と RecorderCore(MediaRecorder)の両方が
 * import する。両 Core は同一の error detail 型(`WcsMediaErrorDetail = { name, message }`、
 * `.name` が DOMException 名 / "unsupported" sentinel / 各 Core 固有の合成名)を共有する
 * ため、derivation も 1 本で両者を賄える。lane は持たず(getUserMedia は acquire を
 * `_gen` で switchMap 済み、録画は command-driven)、error taxonomy(errorInfo)のみを採用する。
 */
/** 安定した media(camera / recorder)error code(taxonomy)。値は公開キーとして固定。 */
const WCS_MEDIA_ERROR_CODE = {
    /** getUserMedia / MediaRecorder API 不在(非セキュアコンテキスト含む) — "unsupported" sentinel。 */
    CapabilityMissing: "capability-missing",
    /** `NotAllowedError` / `SecurityError` — 権限拒否・feature-policy ブロック。 */
    NotAllowed: "not-allowed",
    /** `NotFoundError` — 要求した種類のデバイス(カメラ/マイク)が存在しない。 */
    NotFound: "not-found",
    /** `NotReadableError` — デバイスがハードウェア障害/他アプリ占有で読めない。 */
    NotReadable: "not-readable",
    /** `OverconstrainedError` / `NotSupportedError` — 制約・構成(mimeType 等)が満たせない。 */
    InvalidArgument: "invalid-argument",
    /** `NoStreamError` — stream 未 attach で録画開始(前提状態の不備)。 */
    InvalidState: "invalid-state",
    /** `AbortError` — 実行途中の中断(retry で回復しうる)。 */
    Aborted: "aborted",
    /** その他の実行時失敗(`RecorderError` / 想定外の MediaRecorder エラー等)。 */
    MediaError: "media-error",
};
/**
 * 正規化済み media error(`WcsMediaErrorDetail = { name, message }`)を serializable な
 * error taxonomy に写す。`name` は DOMException 名 / "unsupported" sentinel / Core 固有の
 * 合成名(`NoStreamError` / `RecorderError`)。公開 `error` shape は不変で、これはその
 * 付加的な分類。
 *
 * - "unsupported" は利用直前の能力欠如 → phase="probe" / capability-missing。
 * - `NotAllowedError` / `SecurityError` は取得開始時の権限拒否 → phase="start" /
 *   not-allowed。retry で回復しない。
 * - `NotFoundError` は要求デバイス不在 → phase="start" / not-found。
 * - `NotReadableError` はデバイス占有/ハードウェア障害 → phase="start" / not-readable。
 * - `OverconstrainedError` / `NotSupportedError` は制約・構成が満たせない
 *   → phase="start" / invalid-argument。
 * - `NoStreamError`(stream 未 attach で録画開始)は前提状態の不備 → phase="start" /
 *   invalid-state。
 * - `AbortError` は実行途中の中断 → phase="execute" / aborted(recoverable=true)。
 * - それ以外(`RecorderError` / runtime MediaRecorder エラー / "Error" fallback 等)は
 *   phase="execute" / media-error。
 */
function deriveMediaErrorInfo(error) {
    const { name, message } = error;
    if (name === "unsupported") {
        return { code: WCS_MEDIA_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (name === "NotAllowedError" || name === "SecurityError") {
        return { code: WCS_MEDIA_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
    }
    if (name === "NotFoundError") {
        return { code: WCS_MEDIA_ERROR_CODE.NotFound, phase: "start", recoverable: false, message };
    }
    if (name === "NotReadableError") {
        return { code: WCS_MEDIA_ERROR_CODE.NotReadable, phase: "start", recoverable: false, message };
    }
    if (name === "OverconstrainedError" || name === "NotSupportedError") {
        return { code: WCS_MEDIA_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
    }
    if (name === "NoStreamError") {
        return { code: WCS_MEDIA_ERROR_CODE.InvalidState, phase: "start", recoverable: false, message };
    }
    if (name === "AbortError") {
        return { code: WCS_MEDIA_ERROR_CODE.Aborted, phase: "execute", recoverable: true, message };
    }
    return { code: WCS_MEDIA_ERROR_CODE.MediaError, phase: "execute", recoverable: false, message };
}

/**
 * Headless camera-capture primitive. Wraps getUserMedia + the Permissions API and
 * exposes a `MediaStream` through the wc-bindable protocol — but the live stream is
 * NEVER published as a reactive value. It is a non-serializable live handle: it
 * flows out only via the `wcs-camera:stream-ready` event so a consumer (the preview
 * `<video>`, a `<wcs-recorder>`) can bind it directly to an element property,
 * bypassing serializable state. See docs/camera-recorder-tag-design.md §1/§2.
 *
 * The observable value surface is strictly derived data: `active` (is a stream
 * live — the "actual" half of the desired/actual pair), `permission` /
 * `audioPermission` (two-phase: Permissions API monitor + getUserMedia outcome),
 * `deviceId` / `devices`, and `error`. Failures never throw — they surface through
 * `error`.
 */
class CameraCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "active", event: "wcs-camera:active-changed", semantics: "state" },
            { name: "permission", event: "wcs-camera:permission-changed", semantics: "state" },
            { name: "audioPermission", event: "wcs-camera:audio-permission-changed", semantics: "state" },
            { name: "deviceId", event: "wcs-camera:device-changed", semantics: "state" },
            { name: "devices", event: "wcs-camera:devices-changed", semantics: "state" },
            { name: "error", event: "wcs-camera:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error` (the DOMException name /
            // "unsupported" sentinel); the existing `error` property/event are unchanged.
            // Fires wcs-camera:error-info-changed. No lane — acquisition is switchMap'd by
            // `_gen`, so there is no per-node operation policy to attach here.
            { name: "errorInfo", event: "wcs-camera:error-info-changed", semantics: "state" },
            // Direct-channel handle: event-token only — never bound as a reactive value.
            { name: "streamReady", event: "wcs-camera:stream-ready", semantics: "handle", getter: (e) => e.detail },
            // event-token: a bare signal (detail is always null) — surface detail, not the raw Event.
            { name: "ended", event: "wcs-camera:ended", semantics: "event", getter: (e) => e.detail },
        ],
        commands: [
            { name: "start" },
            { name: "stop" },
            { name: "switchCamera" },
        ],
    };
    _target;
    _active = false;
    _permission = "prompt";
    _audioPermission = null;
    _deviceId = null;
    _devices = [];
    _error = null;
    _errorInfo = null;
    // The live stream — internal only, never a reactive value (see class docs).
    _stream = null;
    // desired/actual split (wakelock-style): `_desired` is whether the user wants the
    // camera on; `_active` is whether a stream is actually live. The OS can revoke a
    // track (device unplugged / taken by another app) — actual drops while desired
    // stays true, so a later resume()/visibility-restore can re-acquire.
    _desired = false;
    _constraints = {};
    // Monotonic id of the current acquisition lifecycle. Bumped by every acquire and
    // by dispose(). Each in-flight getUserMedia captures it and, on resolve, bails
    // (stopping the just-acquired stream) when superseded — so a constraints change
    // mid-acquire (switchMap-style restart) cannot leave an orphaned stream live.
    _gen = 0;
    _subscribed = false;
    _camWatcher = null;
    _micWatcher = null;
    _ready = Promise.resolve();
    /** Whether `[wcs/camera-keep-alive-missing]` was said for this element (once per element). */
    _toldKeepAlive = false;
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get active() { return this._active; }
    get permission() { return this._permission; }
    get audioPermission() { return this._audioPermission; }
    get deviceId() { return this._deviceId; }
    get devices() { return this._devices; }
    get error() { return this._error; }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-camera:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() { return this._errorInfo; }
    get ready() { return this._ready; }
    // --- State setters with event dispatch (same-value guarded) ---
    _setActive(active) {
        if (this._active === active)
            return;
        this._active = active;
        this._dispatch("wcs-camera:active-changed", active);
    }
    _setPermission(state) {
        if (this._permission === state)
            return;
        this._permission = state;
        this._dispatch("wcs-camera:permission-changed", state);
    }
    _setAudioPermission(state) {
        if (this._audioPermission === state)
            return;
        this._audioPermission = state;
        this._dispatch("wcs-camera:audio-permission-changed", state);
    }
    _setDeviceId(id) {
        if (this._deviceId === id)
            return;
        this._deviceId = id;
        this._dispatch("wcs-camera:device-changed", id);
    }
    _setDevices(devices) {
        if (this._devicesEqual(this._devices, devices))
            return;
        this._devices = devices;
        this._dispatch("wcs-camera:devices-changed", devices);
    }
    // Errors are dispatched on EVERY non-null occurrence by design — each failure is a
    // distinct event (e.g. retrying getUserMedia and failing again must re-notify), so
    // unlike the value setters this is not content-deduped. Only the null→null
    // transition is collapsed (clearing an already-clear error stays silent). The guard
    // is written on null explicitly so it does NOT depend on callers passing a fresh
    // object: a reused/cached non-null detail would still re-notify.
    _setError(error) {
        if (error === null && this._error === null)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // error detail (or null on clear). Fires before the `error` event so an observer
        // binding both sees the classification first, mirroring the io-node family.
        this._commitErrorInfo(error === null ? null : deriveMediaErrorInfo(error));
        // A listener of that event may have started the next run, which cleared both: `error` is told only while it
        // is still the element's, so a binding never keeps a failure the element no longer has
        // (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._dispatch("wcs-camera:error", error);
    }
    // Called only from _setError (which already collapses the null→null transition), so
    // errorInfo transitions exactly when error does — no separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._dispatch("wcs-camera:error-info-changed", info);
    }
    _dispatch(type, detail) {
        this._target.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
    }
    _devicesEqual(a, b) {
        if (a.length !== b.length)
            return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i].deviceId !== b[i].deviceId || a[i].label !== b[i].label)
                return false;
        }
        return true;
    }
    // --- Public API ---
    /**
     * Begin observing permissions for the given constraints. Idempotent while
     * already subscribed. The first call (or one after dispose()) starts the
     * camera/microphone permission monitors. Acquisition itself is driven separately
     * by start() / autostart — observing does not prompt.
     */
    observe(constraints) {
        this._constraints = { ...constraints };
        if (!this._subscribed) {
            this._subscribed = true;
            this._ready = this._initPermissions();
        }
        else {
            // Already live: track the latest constraints and fold any newly-started
            // microphone query into `ready` so awaiting observe() guarantees its initial
            // permission state — symmetric with _initPermissions() on the first observe.
            this._ready = this._ready.then(() => this._reconcileAudioWatcher());
        }
        return this._ready;
    }
    /** Acquire the camera (sets desired=true). Prompts on first use. */
    start() {
        this._desired = true;
        this._restart();
    }
    /** Release the camera (sets desired=false), stopping all tracks. */
    stop() {
        this._desired = false;
        this._release();
    }
    /**
     * Toggle facingMode (user ↔ environment) and re-acquire if active. This is the
     * headless, DOM-free path: it flips the Core's internal `_constraints` (the single
     * source of truth for a standalone Core) and re-acquires while desired.
     *
     * Note: the `<wcs-camera>` Shell does NOT delegate to this — it keeps the DOM
     * attributes authoritative and drives its own single re-acquire (see Camera.ts
     * switchCamera). Both reach the same end state; the split exists because the Shell
     * must keep its declared attributes in sync, which a Core has no notion of.
     */
    switchCamera() {
        const next = this._constraints.facingMode === "environment" ? "user" : "environment";
        this._constraints = { ...this._constraints, facingMode: next, deviceId: undefined };
        if (this._desired) {
            this._restart();
        }
    }
    /**
     * Suspend the live stream while keeping `desired` — for page-hidden. Stops tracks
     * (clearing the hardware indicator) but remembers that the camera should resume.
     *
     * Bumps `_gen` to supersede any in-flight acquire: without this, an acquire that
     * resolves *after* the page went hidden would assign `_stream` and set active —
     * re-lighting the camera behind a no-op suspend (the stream had not been assigned
     * yet, so the `if (_stream)` release below could not reach it). The superseded
     * acquire stops its just-acquired orphan stream on resolve (see `_acquire`).
     */
    suspend() {
        this._gen++;
        if (this._stream) {
            if (isRecording(this._stream))
                this._warnKeepAlive();
            this._release();
        }
    }
    // A recording of the stream ends with it: what was recorded becomes the clip, and nothing
    // said why the take was short.
    _warnKeepAlive() {
        if (this._toldKeepAlive)
            return;
        this._toldKeepAlive = true;
        console.warn("[@wcstack/camera] [wcs/camera-keep-alive-missing] The page was hidden while this camera's stream was " +
            "being recorded, so the camera stopped the stream and the recording ended with it. Keep the camera " +
            "on while recording: bind keepAlive to the recording flag (keepAlive: <recording path>). (Said once per element.)", this._target);
    }
    /** Re-acquire if the camera is desired but not currently active — for page-visible. */
    resume() {
        if (this._desired && !this._active) {
            this._restart();
        }
    }
    /**
     * Tear down: stop the stream and detach permission listeners. `active` goes back to false
     * with its event: a route the element leaves keeps its nodes (and their bindings) for the
     * next entry, so a reset nobody heard would leave the page showing a camera that is off.
     */
    dispose() {
        this._subscribed = false;
        this._gen++;
        this._desired = false;
        if (hasMediaDevices() && typeof navigator.mediaDevices.removeEventListener === "function") {
            navigator.mediaDevices.removeEventListener("devicechange", this._onDeviceChange);
        }
        this._camWatcher?.dispose();
        this._micWatcher?.dispose();
        this._camWatcher = null;
        this._micWatcher = null;
        // last: a listener of `active` going false may start the element again
        this._release();
    }
    // --- Internal ---
    _initPermissions() {
        if (!hasMediaDevices()) {
            this._setPermission("unsupported");
            return Promise.resolve();
        }
        // A device this page cannot use (not a secure context, or a Permissions-Policy) is
        // "unsupported", not what the Permissions API answers: Chromium says "granted" in a
        // policy-blocked frame, which would read as "allowed" next to a start that fails.
        const tasks = [];
        if (featureUnavailable("camera") !== null) {
            this._setPermission("unsupported");
        }
        else {
            this._camWatcher = new MediaPermissionWatcher("camera", (s) => this._setPermission(s));
            tasks.push(this._camWatcher.observe());
        }
        if (this._constraints.audio) {
            tasks.push(this._watchMicrophone());
        }
        else {
            // A re-observe after dispose() without audio: the microphone state the last
            // subscription left is not what this one asks about (null = audio not requested),
            // as _reconcileAudioWatcher clears it on a live Core.
            this._setAudioPermission(null);
        }
        // Track hot-plug: refresh the device list when a camera is added/removed.
        if (typeof navigator.mediaDevices.addEventListener === "function") {
            navigator.mediaDevices.addEventListener("devicechange", this._onDeviceChange);
        }
        return Promise.all(tasks).then(() => undefined);
    }
    _onDeviceChange = () => {
        void enumerateVideoDevices().then((devices) => {
            // Guard against a late resolution after dispose.
            if (this._subscribed)
                this._setDevices(devices);
        });
    };
    // Bring the microphone watcher in line with the latest `audio` constraint when
    // observe() is called again on an already-live Core. Returns the new watcher's
    // initial-query promise (so observe() can fold it into `ready`); resolved when
    // nothing started.
    _reconcileAudioWatcher() {
        if (this._constraints.audio && !this._micWatcher && hasMediaDevices()) {
            return this._watchMicrophone();
        }
        else if (!this._constraints.audio && (this._micWatcher || this._audioPermission !== null)) {
            this._micWatcher?.dispose();
            this._micWatcher = null;
            this._setAudioPermission(null);
        }
        return Promise.resolve();
    }
    _watchMicrophone() {
        if (featureUnavailable("microphone") !== null) {
            this._setAudioPermission("unsupported");
            return Promise.resolve();
        }
        this._micWatcher = new MediaPermissionWatcher("microphone", (s) => this._setAudioPermission(s));
        return this._micWatcher.observe();
    }
    // Events are synchronous, so a listener of one may issue the next command
    // (async-io-node-guidelines.md §3.3, #953): start() / switchCamera() / suspend() / dispose() move
    // `_gen`, and stop() clears `_desired`.
    _restart() {
        const gen = ++this._gen;
        this._release();
        if (gen !== this._gen || !this._desired)
            return;
        void this._acquire(gen);
    }
    async _acquire(gen) {
        // Not asked of the browser when the page cannot use the device: its NotAllowedError
        // would read as the user's refusal, which the site settings would fix and these cannot.
        const off = hasMediaDevices() ? mediaUnavailable(!!this._constraints.audio) : null;
        if (off !== null) {
            // (before the events: a listener that starts again wants the camera again)
            this._desired = false;
            this._setError(off.error);
            if (gen !== this._gen)
                return;
            if (off.device === "camera")
                this._setPermission("unsupported");
            else
                this._setAudioPermission("unsupported");
            return;
        }
        const constraints = buildConstraints(this._constraints);
        const { stream, error } = await requestUserMedia(constraints);
        // Superseded by a newer acquire (rapid restart) or disposed while in flight, or stopped while
        // the browser was asking (stop() — the camera came on after it): stop the orphan stream and
        // bail without mutating state. The `ended` listeners
        // are attached only AFTER this gen check (below), so stopping the orphan here
        // cannot fire _onTrackEnded — no spurious `ended` event / state mutation. Keep
        // this stop strictly before listener attachment if the order is ever refactored.
        if (gen !== this._gen || !this._desired) {
            stopAllTracks(stream ?? null);
            return;
        }
        if (error) {
            // Hard denial: drop `desired` so a later visibility-restore (resume()) does
            // not silently re-attempt getUserMedia on every page-visible. A transient
            // failure (NotReadableError = device busy) keeps `desired` so it can recover.
            // Dropped before the events: a listener that starts again wants the camera again.
            const denied = error.name === "NotAllowedError";
            if (denied || error.name === "unsupported")
                this._desired = false;
            this._setError(error);
            if (gen !== this._gen)
                return;
            if (denied)
                this._setPermission("denied");
            else if (error.name === "unsupported")
                this._setPermission("unsupported");
            return;
        }
        const live = stream;
        this._stream = live;
        for (const track of live.getTracks()) {
            track.addEventListener("ended", this._onTrackEnded);
        }
        this._setError(null);
        if (gen !== this._gen)
            return;
        // getUserMedia success is authoritative for permission.
        this._setPermission("granted");
        if (gen !== this._gen)
            return;
        // Only assert mic-granted when the grant actually produced an audio track. With
        // today's boolean `audio` this is equivalent to `_constraints.audio`, but it stays
        // correct under a future non-mandatory `{ audio: {...} }` constraint where the
        // browser may grant video while omitting audio.
        if (this._constraints.audio && live.getAudioTracks().length > 0) {
            this._setAudioPermission("granted");
        }
        // Told only while the stream is still the element's: a listener of an event before may have
        // stopped it, and `active` said true, and `streamReady` handed out a dead stream, after that.
        if (this._stream === live)
            this._updateDeviceId(live);
        if (this._stream === live)
            this._setActive(true);
        // Publish the live handle for the direct element→element channel.
        if (this._stream === live)
            this._dispatch("wcs-camera:stream-ready", live);
        // Labels become available after a grant; refresh the device list (stopped or not).
        if (gen !== this._gen)
            return;
        const devices = await enumerateVideoDevices();
        if (gen === this._gen) {
            this._setDevices(devices);
        }
    }
    _release() {
        if (!this._stream)
            return;
        for (const track of this._stream.getTracks()) {
            track.removeEventListener("ended", this._onTrackEnded);
        }
        stopAllTracks(this._stream);
        this._stream = null;
        this._setActive(false);
    }
    _onTrackEnded = () => {
        // OS revoked a track (unplug / taken by another app). actual drops; desired
        // stays true so resume()/visibility-restore can re-acquire.
        this._release();
        this._dispatch("wcs-camera:ended", null);
    };
    _updateDeviceId(stream) {
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getSettings === "function") {
            const settings = videoTrack.getSettings();
            this._setDeviceId(settings.deviceId ?? null);
        }
    }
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

const PREVIEW_CSS = ":host{display:inline-block}video{display:block;width:100%;height:100%}";
// One constructed sheet for every preview. A Content-Security-Policy's `style-src` governs
// `<style>` elements (a shadow root's included) but not constructed sheets, so a page whose
// policy has no 'unsafe-inline' still gets the preview's layout. A `<style>` is the fallback
// where constructed sheets are not available.
let previewSheet;
function adoptPreviewStyles(root) {
    if (previewSheet === undefined) {
        try {
            previewSheet = new CSSStyleSheet();
            previewSheet.replaceSync(PREVIEW_CSS);
        }
        catch {
            previewSheet = null;
        }
    }
    if (previewSheet !== null && Array.isArray(root.adoptedStyleSheets)) {
        root.adoptedStyleSheets = [previewSheet];
        return;
    }
    const style = document.createElement("style");
    style.textContent = PREVIEW_CSS;
    root.append(style);
}
/**
 * `<wcs-camera>` — declarative camera capture with a built-in preview.
 *
 * The element owns a `<video>` in its shadow root and assigns the live
 * `MediaStream` to `video.srcObject` internally, so the non-serializable handle
 * never crosses the state boundary (design §1, case B). For consumers (a
 * `<wcs-recorder>`, an external `<video>`), the stream is also published via the
 * `wcs-camera:stream-ready` event-token for the direct element→element channel
 * (design §2).
 *
 * Acquisition is explicit: `start()` / the `autostart` attribute prompt and
 * acquire; merely connecting does not. While the page is hidden the stream is
 * suspended (clearing the camera indicator) and re-acquired on return, unless
 * `keep-alive` is set (e.g. during recording).
 */
class WcsCamera extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...CameraCore.wcBindable,
        inputs: [
            { name: "audio", attribute: "audio" },
            { name: "facingMode", attribute: "facing-mode" },
            { name: "deviceId", attribute: "device-id" },
            { name: "width", attribute: "width" },
            { name: "height", attribute: "height" },
            { name: "autostart", attribute: "autostart" },
            { name: "keepAlive", attribute: "keep-alive" },
        ],
        commands: CameraCore.wcBindable.commands,
    };
    // `autostart` and `keep-alive` are intentionally NOT observed: `autostart` is a
    // connect-time-only acquire trigger (read once by the connect-time decision in
    // _scheduleAcquire's microtask; flipping it later is meaningless), and `keep-alive`
    // is read fresh on every visibilitychange (_onVisibilityChange), so it never needs
    // to drive a re-acquire. The observed set is exactly the constraints that reshape
    // the requested track.
    static observedAttributes = ["facing-mode", "device-id", "audio", "width", "height"];
    _core;
    _video;
    _connectedCallbackPromise = Promise.resolve();
    // connectedCallback が張った connectedCallbackPromise を解く関数。接続時の判断を下す
    // _scheduleAcquire のマイクロタスクが（その前に外れたときは disconnectedCallback が）呼ぶ。
    // null でないあいだは「接続時の判断待ち」でもある。
    _connectResolve = null;
    // _scheduleAcquire のマイクロタスクが待っている間 true
    _acquirePending = false;
    // 接続時の判断待ちに stop() が呼ばれたら true — その判断は autostart でも取得しない
    _autostartCancelled = false;
    _connected = false;
    // True while switchCamera() rewrites several attributes at once. Each setAttribute /
    // removeAttribute fires its own attributeChangedCallback synchronously; without this
    // guard the FIRST change would re-acquire with the not-yet-updated constraints (and
    // tear active down so the later change's re-acquire is skipped). We suppress the
    // per-attribute re-acquire and drive a single one with the final constraints.
    _batchingAttrs = false;
    _internals = null;
    constructor() {
        super();
        this._core = new CameraCore(this);
        const root = this.attachShadow({ mode: "open" });
        adoptPreviewStyles(root);
        this._video = document.createElement("video");
        this._video.autoplay = true;
        this._video.muted = true;
        this._video.setAttribute("playsinline", "");
        this._video.setAttribute("part", "video");
        root.append(this._video);
        // Bind the live handle to the preview internally — never through state. These
        // self-listeners are intentionally not removed on disconnect (asymmetric with the
        // document-level `visibilitychange` in connect/disconnectedCallback): the target
        // is `this`, so the listeners are collected together with the element — there is
        // no external reference to leak. The visibility listener, by contrast, lives on
        // `document` (outlives the element) and MUST be detached.
        this.addEventListener("wcs-camera:stream-ready", this._onStreamReady);
        this.addEventListener("wcs-camera:active-changed", this._onActiveChanged);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-camera:active-changed": (d) => ({ active: d === true }),
            "wcs-camera:error": (d) => ({ error: d != null }),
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
    //
    // The setters never let setAttribute stringify null / undefined (a "undefined"
    // device-id would become an exact constraint no camera matches): `null`
    // removes the attribute (the default), `undefined` restores the attribute the
    // element started with (wc-bindable producer guidance P1; @wcstack/state,
    // React 19 and a direct assignment deliver it).
    get audio() { return this.hasAttribute("audio"); }
    set audio(value) { reflectBooleanAttribute(this, "audio", value); }
    get facingMode() {
        return this.getAttribute("facing-mode") === "environment" ? "environment" : "user";
    }
    set facingMode(value) { reflectAttribute(this, "facing-mode", value); }
    // `deviceId` is an input (the `device-id` request) and an output (the device the
    // stream uses, published with `wcs-camera:device-changed`). Reading it gives the
    // device in use once one is known — what the event carries, and what a binder's
    // initial sync reads — and the request until then. The constraints read the
    // request from the attribute (`_constraints`), as <wcs-recorder>'s mimeType does.
    get deviceId() { return this._core.deviceId ?? this.getAttribute("device-id") ?? ""; }
    set deviceId(value) { reflectAttribute(this, "device-id", value); }
    get width() { return this._numberAttr("width"); }
    set width(value) { reflectAttribute(this, "width", value); }
    get height() { return this._numberAttr("height"); }
    set height(value) { reflectAttribute(this, "height", value); }
    get autostart() { return this.hasAttribute("autostart"); }
    set autostart(value) { reflectBooleanAttribute(this, "autostart", value); }
    get keepAlive() { return this.hasAttribute("keep-alive"); }
    set keepAlive(value) { reflectBooleanAttribute(this, "keep-alive", value); }
    /** The internal preview `<video>` (for advanced styling/measurement). */
    get videoElement() { return this._video; }
    // --- Core delegated getters ---
    get active() { return this._core.active; }
    get permission() { return this._core.permission; }
    get audioPermission() { return this._core.audioPermission; }
    get devices() { return this._core.devices; }
    get error() { return this._core.error; }
    /** The last failure's serializable `WcsIoErrorInfo` (Phase 6 taxonomy), or null. */
    get errorInfo() { return this._core.errorInfo; }
    get connectedCallbackPromise() { return this._connectedCallbackPromise; }
    // --- Commands ---
    start() {
        // 制約は属性が正本。接続時の判断・属性の変化はマイクロタスクで Core に渡るので
        // （_scheduleAcquire）、それより先の start() でも、いまの属性の制約で取得するよう渡しておく
        if (this._connected)
            this._core.observe(this._constraints());
        this._core.start();
    }
    stop() {
        // 接続時の判断待ちなら、その autostart を取り消す — 同じタスクの append → stop() で、後の
        // マイクロタスクが取得を始めないように（判断が同期だった頃は、始めた取得を stop() が止めて
        // いた）。権限の監視（observe）は取り消さない。入れ直せば、次の判断は autostart に従う
        if (this._connectResolve !== null)
            this._autostartCancelled = true;
        this._core.stop();
    }
    /**
     * Toggle the front/back camera by updating the DOM attributes (the single source
     * of truth), not just the Core's internal constraints. Deliberately does NOT call
     * `CameraCore.switchCamera()` (which would mutate the Core's constraints behind the
     * DOM's back, leaving the declared attributes stale). `device-id` is removed because
     * it would otherwise take precedence over `facing-mode` (see buildConstraints) —
     * leaving it pinned would silently undo the switch on the next re-acquire. Both
     * attribute writes are batched (see `_batchingAttrs`) so they drive exactly ONE
     * re-acquire here, with the final constraints — never an early acquire on a
     * half-updated state. The DOM and the live camera stay in agreement.
     */
    switchCamera() {
        const next = this.facingMode === "environment" ? "user" : "environment";
        this._batchingAttrs = true;
        try {
            this.removeAttribute("device-id");
            this.setAttribute("facing-mode", next);
        }
        finally {
            this._batchingAttrs = false;
        }
        // Sync the (now-final) constraints and re-acquire once when a stream is live —
        // the same `active`-guarded restart attributeChangedCallback performs.
        this._core.observe(this._constraints());
        if (this._core.active) {
            this._core.start();
        }
    }
    // --- Internal ---
    _numberAttr(name) {
        const attr = this.getAttribute(name);
        if (attr === null || attr.trim() === "")
            return NaN;
        const parsed = Number(attr);
        return Number.isFinite(parsed) ? parsed : NaN;
    }
    _constraints() {
        const c = { audio: this.audio, facingMode: this.facingMode };
        // the request, not `get deviceId()` (the device in use): after switchCamera()
        // removed it, the previous device must not stay pinned
        const requested = this.getAttribute("device-id");
        if (requested)
            c.deviceId = requested;
        if (Number.isFinite(this.width))
            c.width = this.width;
        if (Number.isFinite(this.height))
            c.height = this.height;
        return c;
    }
    _onStreamReady = (event) => {
        this._video.srcObject = event.detail;
    };
    _onActiveChanged = (event) => {
        // Clear the preview when the stream is released so the last frame does not stick.
        if (event.detail === false) {
            this._video.srcObject = null;
        }
    };
    // --- Lifecycle ---
    // 取得の判断はマイクロタスクで、そのときの属性（制約と autostart）で 1 回だけ行う
    // （timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、新しいルートの
    // params から state が device-id などを書くのはマイクロタスク — その場で取得すると、前の
    // 制約で getUserMedia を起こし、取得中は active が偽なので新しい制約での取り直しも起きず、
    // 前の制約のストリームが残っていた（docs/seam-apps.md、shift-desk）。同じタスクの制約の
    // 変化もここへまとまる。
    _scheduleAcquire() {
        if (this._acquirePending)
            return;
        this._acquirePending = true;
        queueMicrotask(() => {
            this._acquirePending = false;
            const resolveConnect = this._connectResolve;
            this._connectResolve = null;
            // 判断の前に外れた要素は何もしない（disconnectedCallback が dispose 済み）
            if (!this._connected)
                return;
            // Track the constraints (and reconcile the microphone watcher).
            const ready = this._core.observe(this._constraints());
            if (resolveConnect !== null) {
                // 接続時の判断: autostart なら取得する（判断待ちに stop() が呼ばれていなければ）
                if (this.autostart && !this._autostartCancelled) {
                    this._core.start();
                }
                this._autostartCancelled = false;
                resolveConnect(ready);
            }
            else if (this._core.active) {
                // A constraints change re-acquires (switchMap-style restart) only when a stream
                // is actually live. `active` is the deliberate guard (not `desired`): `active`
                // implies `desired` (a stream only goes live under desired), so re-acquiring
                // cannot spuriously re-`desired` a stopped camera. Guarding on `active` rather
                // than `desired` also avoids force-acquiring while suspended/hidden (desired but
                // not active) — the visibility handler owns resume there.
                this._core.start();
            }
        });
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this._connected = true;
        // connectedCallbackPromise は接続時の observe（権限の初期状態）が済むまでを表す。
        // observe は判断と同じマイクロタスクで走るので、ここで張ってそこで解く
        this._connectedCallbackPromise = new Promise((resolve) => {
            this._connectResolve = resolve;
        });
        this._scheduleAcquire();
        document.addEventListener("visibilitychange", this._onVisibilityChange);
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._connected = false;
        // 判断の前に外れたら、張った connectedCallbackPromise をここで解く — 同じタスクで
        // 入れ直されると次の connectedCallback が張り替えるので、待つ側が取り残されないように
        this._connectResolve?.();
        this._connectResolve = null;
        this._autostartCancelled = false;
        document.removeEventListener("visibilitychange", this._onVisibilityChange);
        this._core.dispose();
    }
    attributeChangedCallback(_name, oldValue, newValue) {
        if (!this._connected || oldValue === newValue)
            return;
        // While switchCamera() batches several attribute writes, defer to its single
        // post-batch re-acquire — otherwise the first write would acquire on stale
        // constraints (see `_batchingAttrs`).
        if (this._batchingAttrs)
            return;
        // 制約の変化は取得の判断（_scheduleAcquire）へまとめる: 接続時の判断待ちならそれが
        // 新しい制約を読み、その後ならストリームが生きているときだけ取り直す
        this._scheduleAcquire();
    }
    _onVisibilityChange = () => {
        if (this.keepAlive)
            return;
        if (document.visibilityState === "hidden") {
            this._core.suspend();
        }
        else {
            this._core.resume();
        }
    };
}

/**
 * Headless media-recording primitive. Wraps MediaRecorder, consuming a borrowed
 * `MediaStream` (received via `attachStream` over the direct channel — see
 * docs/camera-recorder-tag-design.md §2) and producing a `Blob` clip.
 *
 * Ownership: the stream is BORROWED, never owned. The Core never stops its tracks
 * — that is the camera's job (the acquirer owns release). Stopping here would tear
 * down a stream that may still be previewing.
 *
 * Non-goal: the Core does NOT subscribe to the borrowed tracks' `ended` and does NOT
 * auto-terminate a recording when the underlying stream dies (camera stop / OS
 * revoke / switchCamera re-acquire). Reacting would mean reaching into a stream we do
 * not own. The MediaRecorder keeps running against the now-dead source until an
 * explicit stop(); the consumer (which owns the camera lifecycle) is responsible for
 * stopping the recording when it tears the stream down. stop() then assembles
 * whatever chunks were captured — never throws.
 *
 * Output: `dataavailable` chunks are collected and assembled into one `Blob` on
 * stop, published via `wcs-recorder:recorded`. The `Blob` is structured-clone
 * friendly (a settled value, unlike MediaStream) so it may flow through state.
 * `objectURL` is a managed string — the Core revokes the previous URL before
 * issuing a new one and on dispose. Failures never throw.
 */
class RecorderCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "recording", event: "wcs-recorder:recording-changed", semantics: "state" },
            { name: "paused", event: "wcs-recorder:paused-changed", semantics: "state" },
            { name: "duration", event: "wcs-recorder:duration-changed", semantics: "state" },
            { name: "mimeType", event: "wcs-recorder:mimetype-changed", semantics: "state" },
            { name: "blob", event: "wcs-recorder:recorded", semantics: "state", getter: (e) => e.detail?.blob ?? null },
            { name: "objectURL", event: "wcs-recorder:recorded", semantics: "state", getter: (e) => e.detail?.objectURL ?? null },
            { name: "error", event: "wcs-recorder:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error` (the DOMException name /
            // "unsupported"/"NoStreamError"/"RecorderError" sentinel); the existing `error`
            // property/event are unchanged. Fires wcs-recorder:error-info-changed. No lane —
            // recording is command-driven.
            { name: "errorInfo", event: "wcs-recorder:error-info-changed", semantics: "state" },
            // event-token: detail = the assembled clip { blob, objectURL, mimeType, duration }.
            { name: "recorded", event: "wcs-recorder:recorded", semantics: "event", getter: (e) => e.detail },
            // event-token (timeslice mode): detail = the streamed Blob chunk.
            { name: "dataavailable", event: "wcs-recorder:dataavailable", semantics: "event", getter: (e) => e.detail },
        ],
        commands: [
            { name: "attachStream" },
            { name: "start" },
            { name: "stop" },
            { name: "pause" },
            { name: "resume" },
        ],
    };
    _target;
    _recording = false;
    _paused = false;
    _duration = 0;
    _mimeType = "";
    _blob = null;
    _objectURL = null;
    _error = null;
    _errorInfo = null;
    _recorder = null;
    _stream = null; // borrowed — never stopped here
    // the stream the live MediaRecorder records (attachStream may swap _stream mid-recording)
    _recordingStream = null;
    _timeslice = false;
    _startTime = 0;
    // Monotonic id of the current recording lifecycle. Bumped by every start() and
    // dispose(); each MediaRecorder callback bails if stale so a torn-down/restarted
    // recorder's late event cannot mutate state.
    _gen = 0;
    // The recordings a dispose() left behind, by their generation: a MediaRecorder still
    // delivers its clip (onstop comes later in a browser), and only that clip gets through —
    // with the type and duration it had when the element went away.
    _closing = new Map();
    // A start() called while the last recording is stopping (its onstop has not come yet):
    // it begins once that clip is delivered. stop() and dispose() take it back.
    _next = null;
    // SSR: recording is command-driven (attachStream/start), so there is no
    // asynchronous probe to await — readiness is immediate.
    _ready = Promise.resolve();
    /**
     * Whether `[wcs/command-not-ready]` was said in this outage: a `start()` refused because the
     * element is not ready loses what it carried, and `error` alone told only a page that binds it.
     * Said once per outage (docs/v4-direction-2026-10.md, the I/O command policy): a stream arriving
     * resets it. Once per element was once per page life — a route puts the same element back on
     * every entry, so the next outage's lost recording went unsaid (docs/seam-apps.md, shift-desk).
     */
    _toldNotReady = false;
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get recording() { return this._recording; }
    get paused() { return this._paused; }
    // Finalized at stop/pause only — there is no live ticking timer, so this stays 0
    // from start() until the first pause()/stop() (see _elapsed / onstop / onpause).
    get duration() { return this._duration; }
    get mimeType() { return this._mimeType; }
    get blob() { return this._blob; }
    get objectURL() { return this._objectURL; }
    get error() { return this._error; }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-recorder:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() { return this._errorInfo; }
    get ready() { return this._ready; }
    // --- State setters ---
    _setRecording(v) {
        if (this._recording === v)
            return;
        this._recording = v;
        this._tellRecording(v);
    }
    _tellRecording(v) {
        this._dispatch("wcs-recorder:recording-changed", v);
    }
    _setPaused(v) {
        if (this._paused === v)
            return;
        this._paused = v;
        this._dispatch("wcs-recorder:paused-changed", v);
    }
    _setDuration(v) {
        if (this._duration === v)
            return;
        this._duration = v;
        this._dispatch("wcs-recorder:duration-changed", v);
    }
    _setMimeType(v) {
        if (this._mimeType === v)
            return;
        this._mimeType = v;
        this._dispatch("wcs-recorder:mimetype-changed", v);
    }
    // Errors are dispatched on EVERY non-null occurrence by design — each failure is a
    // distinct event, so unlike the value setters this is not content-deduped. Only the
    // null→null transition is collapsed (clearing an already-clear error stays silent).
    // The guard is written on null explicitly so it does NOT depend on callers passing a
    // fresh object: a reused/cached non-null detail would still re-notify.
    _setError(error) {
        if (error === null && this._error === null)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // error detail (or null on clear). Fires before the `error` event so an observer
        // binding both sees the classification first, mirroring the io-node family.
        this._commitErrorInfo(error === null ? null : deriveMediaErrorInfo(error));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._dispatch("wcs-recorder:error", error);
    }
    // Called only from _setError (which already collapses the null→null transition), so
    // errorInfo transitions exactly when error does — no separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._dispatch("wcs-recorder:error-info-changed", info);
    }
    _dispatch(type, detail) {
        this._target.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
    }
    // --- Public API ---
    /**
     * Borrow a stream for recording (the direct-channel sink). Synchronous, no
     * await: the live handle is captured by reference and never stored in state.
     * Does NOT stop any previously-borrowed stream — ownership stays with the camera.
     *
     * Re-attaching mid-recording takes effect on the NEXT start(), not the current
     * recording: the live MediaRecorder was already constructed around the previous
     * stream and keeps recording it until stop(). The borrowed reference is swapped so
     * the following start() uses the new stream.
     */
    attachStream(stream) {
        this._stream = stream;
        // ready again: a start refused in the next outage is said again
        if (stream)
            this._toldNotReady = false;
    }
    /** Start recording the borrowed stream. Never throws — surfaces `error`. */
    start(options = {}) {
        if (!hasMediaRecorder()) {
            this._setError({ name: "unsupported", message: "MediaRecorder is not available in this environment." });
            return;
        }
        if (!this._stream) {
            this._setError({ name: "NoStreamError", message: "No stream attached. Wire a camera's stream-ready to attachStream first." });
            this._warnNotReady();
            return;
        }
        if (this._recording) {
            // Redundant, unless the recording is stopping already: then this is the next one.
            if (this._recorder === null || this._recorder.state === "inactive")
                this._next = options;
            return;
        }
        const recOptions = {};
        if (options.mimeType && this._isTypeSupported(options.mimeType)) {
            recOptions.mimeType = options.mimeType;
        }
        if (typeof options.audioBitsPerSecond === "number")
            recOptions.audioBitsPerSecond = options.audioBitsPerSecond;
        if (typeof options.videoBitsPerSecond === "number")
            recOptions.videoBitsPerSecond = options.videoBitsPerSecond;
        let recorder;
        try {
            recorder = new MediaRecorder(this._stream, recOptions);
        }
        catch (error) {
            this._setError(normalizeMediaError(error));
            return;
        }
        const gen = ++this._gen;
        // per recording: a clip finishing after a disconnect must not take a later one's chunks
        const chunks = [];
        const stream = this._stream;
        this._timeslice = typeof options.timeslice === "number" && options.timeslice > 0;
        recorder.ondataavailable = (event) => {
            if (gen !== this._gen && !this._closing.has(gen))
                return;
            if (event.data && event.data.size > 0) {
                chunks.push(event.data);
                if (gen !== this._gen)
                    return;
                // a browser that resolved no type at start still types the chunks
                if (!this._mimeType && event.data.type)
                    this._setMimeType(event.data.type);
                if (this._timeslice && gen === this._gen) {
                    this._dispatch("wcs-recorder:dataavailable", event.data);
                }
            }
        };
        // Chromium resolves the type only when recording starts (`mimeType` is "" until then
        // when none was requested): the resolved type is the one the clip has.
        recorder.onstart = () => {
            if (gen === this._gen && recorder.mimeType)
                this._setMimeType(recorder.mimeType);
        };
        recorder.onstop = () => {
            endRecording(stream);
            if (this._recordingStream === stream)
                this._recordingStream = null;
            const left = this._closing.get(gen);
            if (left) {
                // stopped by dispose(): recording / paused / duration were published then
                this._closing.delete(gen);
                this._assembleBlob(chunks, left.mimeType, left.duration);
                return;
            }
            if (gen !== this._gen)
                return;
            // Over: a listener of the events below that disposes has no recording to stop, and
            // one that starts asks for the next (`_next`, until `recording` is told).
            this._recorder = null;
            // When stopped while paused, `_duration` was already finalized in onpause —
            // recomputing _elapsed() here would wrongly include the paused gap (the
            // clock kept running but `_startTime` was not advanced). Keep the held value.
            if (!this._paused)
                this._setDuration(this._elapsed());
            this._assembleBlob(chunks, this._mimeType, this._duration);
            if (gen !== this._gen)
                return;
            this._setPaused(false);
            this._setRecording(false);
            const next = this._next;
            this._next = null;
            if (next !== null && gen === this._gen)
                this.start(next);
        };
        recorder.onerror = (event) => {
            if (gen !== this._gen)
                return;
            const err = event.error;
            this._setError(normalizeMediaError(err ?? { name: "RecorderError" }));
        };
        recorder.onpause = () => {
            if (gen !== this._gen)
                return;
            this._setDuration(this._elapsed());
            if (gen === this._gen)
                this._setPaused(true);
        };
        recorder.onresume = () => {
            if (gen !== this._gen)
                return;
            this._startTime = this._now() - this._duration;
            this._setPaused(false);
        };
        try {
            recorder.start(this._timeslice ? options.timeslice : undefined);
        }
        catch (error) {
            // e.g. the stream's tracks have all ended (NotSupportedError in Chromium)
            this._setError(normalizeMediaError(error));
            return;
        }
        // Recording from here on, and written so before the events: a listener may stop it,
        // or take the element out of the page.
        this._recorder = recorder;
        beginRecording(stream);
        this._recordingStream = stream;
        this._startTime = this._now();
        this._recording = true;
        this._setError(null);
        if (gen === this._gen)
            this._setMimeType(recorder.mimeType || recOptions.mimeType || "");
        if (gen === this._gen)
            this._setDuration(0);
        if (gen === this._gen && this._recording)
            this._tellRecording(true);
    }
    _warnNotReady() {
        if (this._toldNotReady)
            return;
        this._toldNotReady = true;
        console.warn("[@wcstack/camera] [wcs/command-not-ready] start() was refused: no stream is attached, so nothing is recorded. " +
            "It goes to `error` too. Wire a camera's stream to the recorder first. " +
            "(Said once until a stream is attached again.)", this._target);
    }
    /** Stop recording; the assembled Blob is published from the recorder's onstop. */
    stop() {
        this._next = null;
        if (this._recorder && this._recorder.state !== "inactive") {
            this._recorder.stop();
        }
    }
    pause() {
        if (this._recorder && this._recorder.state === "recording") {
            this._recorder.pause();
        }
    }
    resume() {
        if (this._recorder && this._recorder.state === "paused") {
            this._recorder.resume();
        }
    }
    /**
     * Establish monitoring (§3.5). Recording is command-driven — there is no listener
     * or subscription to set up here (the borrowed stream arrives via attachStream and
     * recording is driven by start()/stop()), so observe() is an idempotent no-op that
     * resolves once ready. dispose() is its teardown counterpart.
     */
    observe() {
        return this._ready;
    }
    /**
     * Stop in-flight recording, revoke the last object URL, drop the borrowed stream.
     *
     * A recording in progress is not thrown away: it stops, and the clip arrives as
     * `wcs-recorder:recorded` when the MediaRecorder delivers it (later, in a browser) — as it
     * does when the stream's tracks end. `recording` / `paused` go back to false at once, with
     * their events: a route the element leaves keeps its nodes (and their bindings) for the
     * next entry, so a reset nobody heard would leave the page showing a recording that is
     * not there.
     */
    dispose() {
        const recorder = this._recorder;
        const stream = this._recordingStream;
        const gen = this._gen;
        const duration = recorder !== null && !this._paused ? this._elapsed() : this._duration;
        // One that stop() has stopped has yet to deliver its clip too.
        if (recorder !== null)
            this._closing.set(gen, { mimeType: this._mimeType, duration });
        // Everything is let go of before the events: what a listener attaches or starts there
        // is not this recording's. Bump the generation so no other callback of this recorder
        // reaches the Core.
        this._gen++;
        this._recorder = null;
        this._next = null;
        this._revokeUrl();
        // Drop the borrowed reference WITHOUT stopping its tracks — the camera owns it.
        this._stream = null;
        if (recorder !== null && recorder.state !== "inactive") {
            try {
                recorder.stop();
            }
            catch {
                // A recorder already torn down by the environment must not throw here; no clip comes.
                this._closing.delete(gen);
                if (stream)
                    endRecording(stream);
                this._recordingStream = null;
            }
        }
        const { _recording: recording, _paused: paused } = this;
        this._recording = this._paused = false;
        this._setDuration(duration);
        if (paused && !this._paused)
            this._dispatch("wcs-recorder:paused-changed", false);
        if (recording && !this._recording)
            this._tellRecording(false);
    }
    // --- Internal ---
    _assembleBlob(chunks, mimeType, duration) {
        // the chunks carry the type when the recorder resolved none
        const type = mimeType || chunks[0]?.type || "";
        const blob = new Blob(chunks, type ? { type } : undefined);
        // The PREVIOUS clip's object URL is revoked here, before minting the new one — so
        // any consumer still pointing a `<video src>` at the old URL will break once a new
        // recording completes. Consumers must follow the latest `objectURL`/`recorded`
        // value and not pin a stale URL. (The `blob` is unaffected — prefer flowing it.)
        this._revokeUrl();
        const objectURL = this._createUrl(blob);
        this._blob = blob;
        this._objectURL = objectURL;
        const detail = {
            blob,
            objectURL,
            mimeType: type,
            duration,
        };
        this._dispatch("wcs-recorder:recorded", detail);
    }
    _revokeUrl() {
        if (this._objectURL && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(this._objectURL);
        }
        this._objectURL = null;
    }
    _createUrl(blob) {
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
            return URL.createObjectURL(blob);
        }
        return "";
    }
    // Only called after hasMediaRecorder() has confirmed the API, so MediaRecorder
    // and its isTypeSupported are present.
    _isTypeSupported(type) {
        const MR = globalThis.MediaRecorder;
        return MR.isTypeSupported(type);
    }
    // performance.now() is universally available wherever MediaRecorder runs
    // (browsers and the happy-dom test env), so no fallback guard is needed.
    _now() {
        return performance.now();
    }
    _elapsed() {
        return Math.max(0, Math.round(this._now() - this._startTime));
    }
}

/**
 * `<wcs-recorder>` — declarative media recording. Wraps RecorderCore and records a
 * borrowed `MediaStream` received via the `attachStream` command (the direct
 * channel from `<wcs-camera>`'s `stream-ready`). It never owns or stops the stream.
 *
 * Recording parameters (`mime-type` / `timeslice` / bitrates) are mirrored
 * attributes. The assembled clip is published as `wcs-recorder:recorded`
 * (`{ blob, objectURL, mimeType, duration }`) and the `blob` / `objectURL` value
 * properties — a settled `Blob` is a value and may flow through state.
 */
class WcsRecorder extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...RecorderCore.wcBindable,
        // `mimeType` deliberately appears on TWO surfaces: as an output `property`
        // (inherited from RecorderCore — the browser-resolved recording type, event
        // `mimetype-changed`) and as an `input` (the `mime-type` request attribute). They
        // share a base name but are distinct directions: the property is read-only output
        // (getter → Core), the input is the write-only request (setter → attribute, read
        // back in _options()). See README "request vs. resolved".
        inputs: [
            { name: "mimeType", attribute: "mime-type" },
            { name: "timeslice", attribute: "timeslice" },
            { name: "audioBitsPerSecond", attribute: "audio-bits" },
            { name: "videoBitsPerSecond", attribute: "video-bits" },
        ],
        commands: RecorderCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new RecorderCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-recorder:recording-changed": (d) => ({ recording: d === true }),
            "wcs-recorder:paused-changed": (d) => ({ paused: d === true }),
            "wcs-recorder:error": (d) => ({ error: d != null }),
        });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Attribute accessors ---
    // `mimeType` is an OUTPUT value property (the Core-resolved recording type,
    // published via `wcs-recorder:mimetype-changed`), so the getter delegates to the
    // Core — NOT the `mime-type` input attribute. The attribute is a *request*: the
    // browser may pick a different type, or fill one in when none was requested, and
    // bindings must read the actual value. The input side is read straight from the
    // attribute in `_options()`. The setter still writes the request attribute.
    //
    // The setters never let setAttribute stringify null / undefined (a "undefined"
    // mime-type would be requested from MediaRecorder): `null` removes the
    // attribute (no request — the browser's default), `undefined` restores the
    // attribute the element started with (wc-bindable producer guidance P1;
    // @wcstack/state, React 19 and a direct assignment deliver it).
    get mimeType() { return this._core.mimeType; }
    set mimeType(value) { reflectAttribute(this, "mime-type", value); }
    get timeslice() { return this._numberAttr("timeslice"); }
    set timeslice(value) { reflectAttribute(this, "timeslice", value); }
    get audioBitsPerSecond() { return this._numberAttr("audio-bits"); }
    set audioBitsPerSecond(value) { reflectAttribute(this, "audio-bits", value); }
    get videoBitsPerSecond() { return this._numberAttr("video-bits"); }
    set videoBitsPerSecond(value) { reflectAttribute(this, "video-bits", value); }
    // --- Core delegated getters ---
    get recording() { return this._core.recording; }
    get paused() { return this._core.paused; }
    get duration() { return this._core.duration; }
    get blob() { return this._core.blob; }
    get objectURL() { return this._core.objectURL; }
    get error() { return this._core.error; }
    /** The last failure's serializable `WcsIoErrorInfo` (Phase 6 taxonomy), or null. */
    get errorInfo() { return this._core.errorInfo; }
    // --- Commands ---
    /** Borrow a stream (the direct-channel sink). */
    attachStream(stream) {
        this._core.attachStream(stream);
    }
    start() {
        this._core.start(this._options());
    }
    stop() { this._core.stop(); }
    pause() { this._core.pause(); }
    resume() { this._core.resume(); }
    // --- Internal ---
    _numberAttr(name) {
        const attr = this.getAttribute(name);
        if (attr === null || attr.trim() === "")
            return NaN;
        const parsed = Number(attr);
        return Number.isFinite(parsed) ? parsed : NaN;
    }
    _options() {
        const o = {};
        // Read the requested type from the input attribute directly — `get mimeType()` is
        // the resolved OUTPUT value, not the request.
        const requested = this.getAttribute("mime-type") ?? "";
        if (requested)
            o.mimeType = requested;
        if (Number.isFinite(this.timeslice))
            o.timeslice = this.timeslice;
        if (Number.isFinite(this.audioBitsPerSecond))
            o.audioBitsPerSecond = this.audioBitsPerSecond;
        if (Number.isFinite(this.videoBitsPerSecond))
            o.videoBitsPerSecond = this.videoBitsPerSecond;
        return o;
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        this._connectedCallbackPromise = this._core.observe();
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
        [config.tagNames.camera, WcsCamera],
        [config.tagNames.recorder, WcsRecorder],
    ]);
}

function bootstrapCamera(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { CameraCore, RecorderCore, WCS_MEDIA_ERROR_CODE, WcsCamera, WcsRecorder, bootstrapCamera, getConfig };
//# sourceMappingURL=index.esm.js.map
