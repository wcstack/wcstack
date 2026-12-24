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
    readonly camera: string;
    readonly recorder: string;
}
interface IWritableTagNames {
    camera?: string;
    recorder?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

/**
 * Permission state for camera / microphone, mirroring the Permissions API
 * `PermissionState` plus `"unsupported"` for environments without
 * `navigator.permissions` (or where the `camera` / `microphone` descriptor
 * cannot be queried, e.g. Firefox).
 */
type MediaPermissionState = "prompt" | "granted" | "denied" | "unsupported";
type FacingMode = "user" | "environment";
/**
 * Normalized getUserMedia / MediaRecorder failure. `name` mirrors the DOMException
 * name (`"NotAllowedError"`, `"NotFoundError"`, `"NotReadableError"`,
 * `"OverconstrainedError"`, …); `"unsupported"` is surfaced when the API is absent
 * or the context is insecure.
 */
interface WcsMediaErrorDetail {
    name: string;
    message: string;
}
/**
 * Settable camera constraints (Shell attributes). `audio` opts microphone in;
 * `facingMode` / `deviceId` / `width` / `height` shape the requested track.
 */
interface CameraConstraints {
    audio?: boolean;
    facingMode?: FacingMode;
    deviceId?: string;
    width?: number;
    height?: number;
}
/**
 * Structured-clone-friendly snapshot of a `MediaDeviceInfo` (video inputs). The
 * live device objects are exposed as plain copies so the list flows through data
 * binding as a value.
 */
interface MediaDeviceSnapshot {
    deviceId: string;
    label: string;
    groupId: string;
    kind: string;
}
/**
 * Value types for CameraCore (headless) — the observable state properties.
 *
 * Note: the live `MediaStream` is intentionally NOT here. It is a non-serializable
 * live handle and never flows through reactive state — it is published only via
 * the `wcs-camera:stream-ready` event for the direct element→element channel.
 * See docs/camera-recorder-tag-design.md §1.
 */
interface WcsCameraCoreValues {
    active: boolean;
    permission: MediaPermissionState;
    audioPermission: MediaPermissionState | null;
    deviceId: string | null;
    devices: MediaDeviceSnapshot[];
    error: WcsMediaErrorDetail | null;
    /** Serializable Phase 6 failure taxonomy derived from `error`, or null. */
    errorInfo: WcsIoErrorInfo | null;
}
type WcsCameraValues = WcsCameraCoreValues;
interface WcsCameraInputs {
    audio: boolean;
    facingMode: FacingMode;
    deviceId: string;
    width: number;
    height: number;
    /** Acquire the camera automatically on connect (otherwise wait for `start()`). */
    autostart: boolean;
    /** Do not suspend the stream when the page is hidden (set while recording). */
    keepAlive: boolean;
}
interface WcsCameraCoreCommands {
    start(): void;
    stop(): void;
    switchCamera(): void;
}
type WcsCameraCommands = WcsCameraCoreCommands;
/**
 * Per-recording parameters accepted by `start()`, mirroring the settable fields
 * of `MediaRecorder`.
 */
interface RecorderOptions {
    mimeType?: string;
    /** Emit `dataavailable` chunks on this interval (ms). Omit to receive one Blob on stop. */
    timeslice?: number;
    audioBitsPerSecond?: number;
    videoBitsPerSecond?: number;
}
/** Detail of the `wcs-recorder:recorded` event — the assembled clip. */
interface WcsRecordedDetail {
    blob: Blob;
    objectURL: string;
    mimeType: string;
    duration: number;
}
/**
 * Value types for RecorderCore (headless) — the observable state properties.
 * `blob` is structured-clone-friendly (a settled value, unlike MediaStream) so it
 * may flow through state. `objectURL` is a string with a revoke lifecycle the Core
 * manages.
 */
interface WcsRecorderCoreValues {
    recording: boolean;
    paused: boolean;
    /**
     * Recorded length in ms, **finalized at stop/pause** — there is no live ticking
     * during recording (no internal timer). It stays 0 from start() until the first
     * pause() or stop(). For a live elapsed display, drive your own client-side timer
     * off the `recording` flag.
     */
    duration: number;
    mimeType: string;
    /**
     * The last assembled clip — **retained across a new recording**. start() does NOT
     * clear `blob` / `objectURL`; they hold the previous clip until the next one is
     * assembled at stop() (the old object URL is revoked then, atomically). So while a
     * 2nd recording is in flight, `recording` is true *and* these still expose the prior
     * clip — intentional, so a "download last clip" affordance never goes briefly empty.
     */
    blob: Blob | null;
    objectURL: string | null;
    error: WcsMediaErrorDetail | null;
    /** Serializable Phase 6 failure taxonomy derived from `error`, or null. */
    errorInfo: WcsIoErrorInfo | null;
}
type WcsRecorderValues = WcsRecorderCoreValues;
interface WcsRecorderInputs {
    mimeType: string;
    timeslice: number;
    audioBitsPerSecond: number;
    videoBitsPerSecond: number;
}
interface WcsRecorderCoreCommands {
    attachStream(stream: MediaStream): void;
    start(options?: RecorderOptions): void;
    stop(): void;
    pause(): void;
    resume(): void;
}
interface WcsRecorderCommands {
    /** Borrow a stream for recording — the direct-channel sink (`command.attachStream`). */
    attachStream(stream: MediaStream): void;
    start(): void;
    stop(): void;
    pause(): void;
    resume(): void;
}

declare function bootstrapCamera(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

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
declare class CameraCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _active;
    private _permission;
    private _audioPermission;
    private _deviceId;
    private _devices;
    private _error;
    private _errorInfo;
    private _stream;
    private _desired;
    private _constraints;
    private _gen;
    private _subscribed;
    private _camWatcher;
    private _micWatcher;
    private _ready;
    /** Whether `[wcs/camera-keep-alive-missing]` was said for this element (once per element). */
    private _toldKeepAlive;
    constructor(target?: EventTarget);
    get active(): boolean;
    get permission(): MediaPermissionState;
    get audioPermission(): MediaPermissionState | null;
    get deviceId(): string | null;
    get devices(): MediaDeviceSnapshot[];
    get error(): WcsMediaErrorDetail | null;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-camera:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    get ready(): Promise<void>;
    private _setActive;
    private _setPermission;
    private _setAudioPermission;
    private _setDeviceId;
    private _setDevices;
    private _setError;
    private _commitErrorInfo;
    private _dispatch;
    private _devicesEqual;
    /**
     * Begin observing permissions for the given constraints. Idempotent while
     * already subscribed. The first call (or one after dispose()) starts the
     * camera/microphone permission monitors. Acquisition itself is driven separately
     * by start() / autostart — observing does not prompt.
     */
    observe(constraints: CameraConstraints): Promise<void>;
    /** Acquire the camera (sets desired=true). Prompts on first use. */
    start(): void;
    /** Release the camera (sets desired=false), stopping all tracks. */
    stop(): void;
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
    switchCamera(): void;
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
    suspend(): void;
    private _warnKeepAlive;
    /** Re-acquire if the camera is desired but not currently active — for page-visible. */
    resume(): void;
    /**
     * Tear down: stop the stream and detach permission listeners. `active` goes back to false
     * with its event: a route the element leaves keeps its nodes (and their bindings) for the
     * next entry, so a reset nobody heard would leave the page showing a camera that is off.
     */
    dispose(): void;
    private _initPermissions;
    private _onDeviceChange;
    private _reconcileAudioWatcher;
    private _watchMicrophone;
    private _restart;
    private _acquire;
    private _release;
    private _onTrackEnded;
    private _updateDeviceId;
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
declare class WcsCamera extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static observedAttributes: string[];
    private _core;
    private _video;
    private _connectedCallbackPromise;
    private _connectResolve;
    private _acquirePending;
    private _autostartCancelled;
    private _connected;
    private _batchingAttrs;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get audio(): boolean;
    set audio(value: boolean | null | undefined);
    get facingMode(): FacingMode;
    set facingMode(value: FacingMode | null | undefined);
    get deviceId(): string;
    set deviceId(value: string | null | undefined);
    get width(): number;
    set width(value: number | null | undefined);
    get height(): number;
    set height(value: number | null | undefined);
    get autostart(): boolean;
    set autostart(value: boolean | null | undefined);
    get keepAlive(): boolean;
    set keepAlive(value: boolean | null | undefined);
    /** The internal preview `<video>` (for advanced styling/measurement). */
    get videoElement(): HTMLVideoElement;
    get active(): boolean;
    get permission(): MediaPermissionState;
    get audioPermission(): MediaPermissionState | null;
    get devices(): MediaDeviceSnapshot[];
    get error(): WcsMediaErrorDetail | null;
    /** The last failure's serializable `WcsIoErrorInfo` (Phase 6 taxonomy), or null. */
    get errorInfo(): WcsIoErrorInfo | null;
    get connectedCallbackPromise(): Promise<void>;
    start(): void;
    stop(): void;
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
    switchCamera(): void;
    private _numberAttr;
    private _constraints;
    private _onStreamReady;
    private _onActiveChanged;
    private _scheduleAcquire;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
    attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void;
    private _onVisibilityChange;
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
declare class RecorderCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _recording;
    private _paused;
    private _duration;
    private _mimeType;
    private _blob;
    private _objectURL;
    private _error;
    private _errorInfo;
    private _recorder;
    private _stream;
    private _recordingStream;
    private _timeslice;
    private _startTime;
    private _gen;
    private _closing;
    private _next;
    private _ready;
    /**
     * Whether `[wcs/command-not-ready]` was said in this outage: a `start()` refused because the
     * element is not ready loses what it carried, and `error` alone told only a page that binds it.
     * Said once per outage (docs/v4-direction-2026-10.md, the I/O command policy): a stream arriving
     * resets it. Once per element was once per page life — a route puts the same element back on
     * every entry, so the next outage's lost recording went unsaid (docs/seam-apps.md, shift-desk).
     */
    private _toldNotReady;
    constructor(target?: EventTarget);
    get recording(): boolean;
    get paused(): boolean;
    get duration(): number;
    get mimeType(): string;
    get blob(): Blob | null;
    get objectURL(): string | null;
    get error(): WcsMediaErrorDetail | null;
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-recorder:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo(): WcsIoErrorInfo | null;
    get ready(): Promise<void>;
    private _setRecording;
    private _tellRecording;
    private _setPaused;
    private _setDuration;
    private _setMimeType;
    private _setError;
    private _commitErrorInfo;
    private _dispatch;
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
    attachStream(stream: MediaStream): void;
    /** Start recording the borrowed stream. Never throws — surfaces `error`. */
    start(options?: RecorderOptions): void;
    private _warnNotReady;
    /** Stop recording; the assembled Blob is published from the recorder's onstop. */
    stop(): void;
    pause(): void;
    resume(): void;
    /**
     * Establish monitoring (§3.5). Recording is command-driven — there is no listener
     * or subscription to set up here (the borrowed stream arrives via attachStream and
     * recording is driven by start()/stop()), so observe() is an idempotent no-op that
     * resolves once ready. dispose() is its teardown counterpart.
     */
    observe(): Promise<void>;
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
    dispose(): void;
    private _assembleBlob;
    private _revokeUrl;
    private _createUrl;
    private _isTypeSupported;
    private _now;
    private _elapsed;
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
declare class WcsRecorder extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    private _core;
    private _connectedCallbackPromise;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get connectedCallbackPromise(): Promise<void>;
    get mimeType(): string;
    set mimeType(value: string | null | undefined);
    get timeslice(): number;
    set timeslice(value: number | null | undefined);
    get audioBitsPerSecond(): number;
    set audioBitsPerSecond(value: number | null | undefined);
    get videoBitsPerSecond(): number;
    set videoBitsPerSecond(value: number | null | undefined);
    get recording(): boolean;
    get paused(): boolean;
    get duration(): number;
    get blob(): Blob | null;
    get objectURL(): string | null;
    get error(): WcsMediaErrorDetail | null;
    /** The last failure's serializable `WcsIoErrorInfo` (Phase 6 taxonomy), or null. */
    get errorInfo(): WcsIoErrorInfo | null;
    /** Borrow a stream (the direct-channel sink). */
    attachStream(stream: MediaStream): void;
    start(): void;
    stop(): void;
    pause(): void;
    resume(): void;
    private _numberAttr;
    private _options;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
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
declare const WCS_MEDIA_ERROR_CODE: {
    /** getUserMedia / MediaRecorder API 不在(非セキュアコンテキスト含む) — "unsupported" sentinel。 */
    readonly CapabilityMissing: "capability-missing";
    /** `NotAllowedError` / `SecurityError` — 権限拒否・feature-policy ブロック。 */
    readonly NotAllowed: "not-allowed";
    /** `NotFoundError` — 要求した種類のデバイス(カメラ/マイク)が存在しない。 */
    readonly NotFound: "not-found";
    /** `NotReadableError` — デバイスがハードウェア障害/他アプリ占有で読めない。 */
    readonly NotReadable: "not-readable";
    /** `OverconstrainedError` / `NotSupportedError` — 制約・構成(mimeType 等)が満たせない。 */
    readonly InvalidArgument: "invalid-argument";
    /** `NoStreamError` — stream 未 attach で録画開始(前提状態の不備)。 */
    readonly InvalidState: "invalid-state";
    /** `AbortError` — 実行途中の中断(retry で回復しうる)。 */
    readonly Aborted: "aborted";
    /** その他の実行時失敗(`RecorderError` / 想定外の MediaRecorder エラー等)。 */
    readonly MediaError: "media-error";
};

declare global {
    interface HTMLElementTagNameMap {
        "wcs-camera": WcsCamera;
        "wcs-recorder": WcsRecorder;
    }
}

export { CameraCore, RecorderCore, WCS_MEDIA_ERROR_CODE, WcsCamera, WcsRecorder, bootstrapCamera, getConfig };
export type { CameraConstraints, FacingMode, IWritableConfig, IWritableTagNames, MediaDeviceSnapshot, MediaPermissionState, RecorderOptions, WcsCameraCommands, WcsCameraCoreCommands, WcsCameraCoreValues, WcsCameraInputs, WcsCameraValues, WcsIoErrorInfo, WcsIoErrorPhase, WcsMediaErrorDetail, WcsRecordedDetail, WcsRecorderCommands, WcsRecorderCoreCommands, WcsRecorderCoreValues, WcsRecorderInputs, WcsRecorderValues };
