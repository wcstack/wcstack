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
    triggerAttribute: "data-speaktarget",
    listenTriggerAttribute: "data-listentarget",
    tagNames: {
        speak: "wcs-speak",
        listen: "wcs-listen",
    },
}, "[@wcstack/speech] bootstrapSpeech");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/speech","version":"5.6.0"};

/**
 * speechCapabilities.ts
 *
 * speech node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。speech パッケージは 2 つの Core を持つ:
 *
 * - ListenCore(`<wcs-listen>`, SpeechRecognition / STT) — 認識セッションの
 *   start/stop/abort。監視ではなく command 駆動だが、競合する非同期 operation の lane は
 *   持たない(直近の start が単一セッションを置換する)ため、lane は採用せず error
 *   taxonomy(errorInfo)のみを追加する。
 * - SpeakCore(`<wcs-speak>`, SpeechSynthesis / TTS) — 発話キュー。同上。
 *
 * SpeechRecognitionErrorEvent と SpeechSynthesisErrorEvent は `error` enum の値集合が
 * 異なるため、taxonomy も Core ごとに別 derive を持つ。いずれの Core も error detail の
 * `.error` は既に安定コード(SpeechRecognition/SpeechSynthesis の error enum、または
 * `"unsupported"` fallback)であり Error.name ではないので、derivation は notification と
 * 同型の「`.error` コードを taxonomy に写す純粋 map」である。想定外のコードは防御的に
 * `speech-error` へ畳む。
 */
// ---------------------------------------------------------------------------
// SpeechRecognition (STT) — <wcs-listen>
// ---------------------------------------------------------------------------
/** 安定した listen(SpeechRecognition)error code(taxonomy)。値は公開キーとして固定。 */
const WCS_LISTEN_ERROR_CODE = {
    /** SpeechRecognition API 非対応(`SpeechRecognition` / `webkitSpeechRecognition` 不在)。 */
    CapabilityMissing: "capability-missing",
    /** `not-allowed` / `service-not-allowed` — マイク権限拒否 / サービス不許可。 */
    NotAllowed: "not-allowed",
    /** `audio-capture` — マイクが読めない(不在 / ハードウェア)。 */
    NotReadable: "not-readable",
    /** `no-speech` — 無音のまま検出できず(transient — retry で成功しうる)。 */
    NoSpeech: "no-speech",
    /** `network` — 認識バックエンドへの通信失敗(transient)。 */
    NetworkError: "network-error",
    /** `aborted` — セッションが中断された(transient)。 */
    Aborted: "aborted",
    /** `language-not-supported` / `bad-grammar` — 言語 / 文法が不正(前提条件違反)。 */
    InvalidArgument: "invalid-argument",
    /** その他 / 想定外の error code に対する防御的 fallback。 */
    SpeechError: "speech-error",
};
/**
 * listen(SpeechRecognition)の失敗を serializable な error taxonomy に写す。引数は
 * `wcs-listen:error` の detail(`{ error, message }`)そのもの。`.error` は
 * `SpeechRecognitionErrorEvent.error` enum(または `"unsupported"` / `"aborted"`
 * fallback)で、Error.name ではない。
 *
 * - `"unsupported"` は開始前の能力欠如 → phase="probe" / capability-missing。
 * - `"not-allowed"` / `"service-not-allowed"` はマイク権限拒否 → phase="start" /
 *   not-allowed。回復しない(recoverable=false)。ListenCore はこの 2 つを終端扱いにし
 *   自動再開を止める。
 * - `"audio-capture"` はマイクの読取失敗 → phase="start" / not-readable / false。
 * - `"no-speech"` / `"network"` / `"aborted"` は transient で、continuous セッションは
 *   `maxRestarts` の範囲で自動再開しうる → phase="execute" / recoverable=true。
 * - `"language-not-supported"` / `"bad-grammar"` は言語 / 文法の前提違反 →
 *   phase="start" / invalid-argument / false。
 * - それ以外(未知コード)は防御的に phase="execute" / speech-error / false。
 */
function deriveListenErrorInfo(error) {
    const { error: code, message } = error;
    switch (code) {
        case "unsupported":
            return { code: WCS_LISTEN_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
        case "not-allowed":
        case "service-not-allowed":
            return { code: WCS_LISTEN_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
        case "audio-capture":
            return { code: WCS_LISTEN_ERROR_CODE.NotReadable, phase: "start", recoverable: false, message };
        case "no-speech":
            return { code: WCS_LISTEN_ERROR_CODE.NoSpeech, phase: "execute", recoverable: true, message };
        case "network":
            return { code: WCS_LISTEN_ERROR_CODE.NetworkError, phase: "execute", recoverable: true, message };
        case "aborted":
            return { code: WCS_LISTEN_ERROR_CODE.Aborted, phase: "execute", recoverable: true, message };
        case "language-not-supported":
        case "bad-grammar":
            return { code: WCS_LISTEN_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
        default:
            return { code: WCS_LISTEN_ERROR_CODE.SpeechError, phase: "execute", recoverable: false, message };
    }
}
// ---------------------------------------------------------------------------
// SpeechSynthesis (TTS) — <wcs-speak>
// ---------------------------------------------------------------------------
/** 安定した speak(SpeechSynthesis)error code(taxonomy)。値は公開キーとして固定。 */
const WCS_SPEAK_ERROR_CODE = {
    /** SpeechSynthesis API 非対応(`speechSynthesis` / `SpeechSynthesisUtterance` 不在)。 */
    CapabilityMissing: "capability-missing",
    /** `not-allowed` — 合成が許可されていない。 */
    NotAllowed: "not-allowed",
    /** `canceled` / `interrupted` — 発話がキャンセル / 中断された(transient)。 */
    Aborted: "aborted",
    /** `audio-busy` / `audio-hardware` — オーディオ出力の占有 / ハードウェア障害。 */
    NotReadable: "not-readable",
    /** `network` — 合成バックエンドへの通信失敗(transient)。 */
    NetworkError: "network-error",
    /** `language-unavailable` / `voice-unavailable` / `text-too-long` / `invalid-argument` —
     *  発話パラメータが不正 / 未対応(前提条件違反)。 */
    InvalidArgument: "invalid-argument",
    /** `synthesis-unavailable` / `synthesis-failed` — 合成そのものが失敗した。 */
    SynthesisFailed: "synthesis-failed",
    /** その他 / 想定外の error code に対する防御的 fallback。 */
    SpeechError: "speech-error",
};
/**
 * speak(SpeechSynthesis)の失敗を serializable な error taxonomy に写す。引数は
 * `wcs-speak:error` の detail(`{ error, message }`)そのもの。`.error` は
 * `SpeechSynthesisErrorEvent.error` enum(または `"unsupported"` /
 * `"synthesis-failed"` fallback)で、Error.name ではない。
 *
 * - `"unsupported"` は開始前の能力欠如 → phase="probe" / capability-missing。
 * - `"not-allowed"` は合成不許可 → phase="start" / not-allowed / false。
 * - `"canceled"` / `"interrupted"` は cancel()/後続発話による中断 → phase="execute" /
 *   aborted / recoverable=true(通常は SpeakCore の世代ガードが握りつぶすため error として
 *   表面化しないが、防御的に写す)。
 * - `"audio-busy"` はオーディオ占有で transient(retry で回復しうる)→ phase="execute" /
 *   not-readable / recoverable=true。`"audio-hardware"` はハードウェア障害で回復しない →
 *   同 not-readable だが recoverable=false。
 * - `"network"` は transient → phase="execute" / network-error / recoverable=true。
 * - `"language-unavailable"` / `"voice-unavailable"` / `"text-too-long"` /
 *   `"invalid-argument"` は発話パラメータの前提違反 → phase="start" / invalid-argument /
 *   false。
 * - `"synthesis-unavailable"` / `"synthesis-failed"` は合成実行の失敗 → phase="execute" /
 *   synthesis-failed / false。
 * - それ以外(未知コード)は防御的に phase="execute" / speech-error / false。
 */
function deriveSpeakErrorInfo(error) {
    const { error: code, message } = error;
    switch (code) {
        case "unsupported":
            return { code: WCS_SPEAK_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
        case "not-allowed":
            return { code: WCS_SPEAK_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
        case "canceled":
        case "interrupted":
            return { code: WCS_SPEAK_ERROR_CODE.Aborted, phase: "execute", recoverable: true, message };
        case "audio-busy":
            return { code: WCS_SPEAK_ERROR_CODE.NotReadable, phase: "execute", recoverable: true, message };
        case "audio-hardware":
            return { code: WCS_SPEAK_ERROR_CODE.NotReadable, phase: "execute", recoverable: false, message };
        case "network":
            return { code: WCS_SPEAK_ERROR_CODE.NetworkError, phase: "execute", recoverable: true, message };
        case "language-unavailable":
        case "voice-unavailable":
        case "text-too-long":
        case "invalid-argument":
            return { code: WCS_SPEAK_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
        case "synthesis-unavailable":
        case "synthesis-failed":
            return { code: WCS_SPEAK_ERROR_CODE.SynthesisFailed, phase: "execute", recoverable: false, message };
        default:
            return { code: WCS_SPEAK_ERROR_CODE.SpeechError, phase: "execute", recoverable: false, message };
    }
}

/**
 * Which recognizers on this page are listening right now. A `<wcs-speak>` that starts
 * speaking while one listens is heard through the microphone, and what is heard can be
 * spoken again (the echo loop the README warns about), so it asks here first
 * (`[wcs/speech-echo]`).
 */
const listening = new Set();
function setListening(owner, on) {
    if (on)
        listening.add(owner);
    else
        listening.delete(owner);
}
function anyListening() {
    return listening.size > 0;
}

/**
 * Headless text-to-speech primitive. A thin, framework-agnostic wrapper around
 * the SpeechSynthesis API exposed through the wc-bindable protocol.
 *
 * It is the "command" half of the speech package (the recognition half is
 * ListenCore): state drives the element, never the reverse, except for the
 * observable progress/status it publishes back.
 *
 * - **speak(text, options)** queues an utterance. Like the native API, multiple
 *   calls queue; `cancel()` clears the queue and stops the current utterance.
 * - **pause() / resume()** suspend and resume the queue.
 * - The observable surface mirrors the live SpeechSynthesis flags
 *   (`speaking` / `paused` / `pending`) and exposes voice-list loading
 *   (`voices`, which the API populates asynchronously via `voiceschanged`) plus
 *   word-boundary progress (`charIndex` / `spokenWord`) for karaoke-style
 *   highlighting.
 *
 * Unlike geolocation/clipboard there is no permission gate — synthesis needs no
 * user grant. Failures never throw: they surface through the `error` property so
 * they flow into the declarative state.
 */
class SpeakCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "voices", event: "wcs-speak:voices-changed", semantics: "state" },
            { name: "speaking", event: "wcs-speak:speaking-changed", semantics: "state" },
            { name: "paused", event: "wcs-speak:paused-changed", semantics: "state" },
            { name: "pending", event: "wcs-speak:pending-changed", semantics: "state" },
            { name: "charIndex", event: "wcs-speak:boundary", semantics: "event", getter: (e) => e.detail?.charIndex ?? null },
            { name: "spokenWord", event: "wcs-speak:boundary", semantics: "event", getter: (e) => e.detail?.word ?? null },
            { name: "error", event: "wcs-speak:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error.error` (the
            // SpeechSynthesisErrorEvent.error code / "unsupported"); the existing `error`
            // property/event are unchanged. Fires wcs-speak:error-info-changed. No lane —
            // speak() is a momentary queue submission with no competing async operation to
            // serialize.
            { name: "errorInfo", event: "wcs-speak:error-info-changed", semantics: "state" },
            { name: "unsupported", event: "wcs-speak:unsupported-changed", semantics: "state" },
        ],
        commands: [
            { name: "speak" },
            { name: "cancel" },
            { name: "pause" },
            { name: "resume" },
        ],
    };
    _target;
    _voices = [];
    _rawVoices = [];
    _speaking = false;
    _paused = false;
    _pending = false;
    _charIndex = null;
    _spokenWord = null;
    _error = null;
    _errorInfo = null;
    _unsupported = false;
    // Count of utterances submitted via speak() but not yet started, and of
    // utterances started but not yet ended/errored. `pending`/`speaking` are
    // derived from these so the queue model is reflected accurately even when
    // several utterances are in flight.
    _queued = 0;
    _started = 0;
    // Monotonic id of the current synthesis lifecycle. Bumped by cancel() and
    // dispose(). Each speak() captures it; every utterance event handler bails if
    // it is stale, so a queued/canceled utterance's late callback (notably the
    // "canceled" error the browser fires from cancel()) never mutates state or
    // dispatches on a torn-down element.
    _gen = 0;
    /** Whether `[wcs/speech-echo]` was said for this element. */
    _toldEcho = false;
    // True once the voiceschanged subscription has been (or is being) established;
    // reset by dispose(). Guards reinitVoices() so the first connect after
    // construction does not double-subscribe, while a reconnect after dispose()
    // does re-subscribe.
    _voicesSubscribed = false;
    // SSR: feature detection (`_setUnsupported`) and the initial `getVoices()` read
    // are synchronous, and the `voiceschanged` subscription is established eagerly
    // in the constructor, so there is no asynchronous probe to await before
    // snapshotting — readiness is immediate. The Shell exposes this as
    // connectedCallbackPromise.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
        // Probe support up front so observers see the real flag before the first read.
        // Routed through the setter (not a direct assignment) so the field starts at
        // its `false` default and the unsupported case actually transitions
        // false→true; the supported case is same-value guarded and dispatches nothing.
        this._setUnsupported(!this._hasApi());
        this._initVoices();
    }
    get voices() {
        return this._voices;
    }
    get speaking() {
        return this._speaking;
    }
    get paused() {
        return this._paused;
    }
    get pending() {
        return this._pending;
    }
    get charIndex() {
        return this._charIndex;
    }
    get spokenWord() {
        return this._spokenWord;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-speak:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    // Resolved once in the constructor (`_setUnsupported(!_hasApi())`) and never
    // re-evaluated: the speechSynthesis API's presence is immutable for the
    // lifetime of a document, so there's nothing to re-check.
    get unsupported() {
        return this._unsupported;
    }
    /** Resolves once the first probe settles (immediate — see `_ready`). */
    get ready() {
        return this._ready;
    }
    // --- State setters with event dispatch ---
    _setVoices(voices) {
        // Same-value guard, like the other setters. `voiceschanged` can fire several
        // times with an identical list (engines re-announce after warm-up); compare
        // the normalized snapshot content so a redundant re-announcement does not
        // re-dispatch voices-changed. A genuine list change (length or any field)
        // still fires.
        if (this._voicesEqual(this._voices, voices))
            return;
        this._voices = voices;
        this._target.dispatchEvent(new CustomEvent("wcs-speak:voices-changed", {
            detail: voices,
            bubbles: true,
        }));
    }
    _voicesEqual(a, b) {
        if (a.length !== b.length)
            return false;
        for (let i = 0; i < a.length; i++) {
            const x = a[i];
            const y = b[i];
            if (x.name !== y.name || x.lang !== y.lang || x.default !== y.default
                || x.localService !== y.localService || x.voiceURI !== y.voiceURI) {
                return false;
            }
        }
        return true;
    }
    _setSpeaking(speaking) {
        if (this._speaking === speaking)
            return;
        this._speaking = speaking;
        this._target.dispatchEvent(new CustomEvent("wcs-speak:speaking-changed", {
            detail: speaking,
            bubbles: true,
        }));
    }
    _setPaused(paused) {
        if (this._paused === paused)
            return;
        this._paused = paused;
        this._target.dispatchEvent(new CustomEvent("wcs-speak:paused-changed", {
            detail: paused,
            bubbles: true,
        }));
    }
    _setPending(pending) {
        if (this._pending === pending)
            return;
        this._pending = pending;
        this._target.dispatchEvent(new CustomEvent("wcs-speak:pending-changed", {
            detail: pending,
            bubbles: true,
        }));
    }
    _setBoundary(charIndex, word) {
        // Boundary events stream rapidly with changing offsets; dispatch each. The
        // guard only suppresses redundant resets (e.g. an end after an already-null
        // boundary) so a cleared highlight does not re-fire.
        if (this._charIndex === charIndex && this._spokenWord === word)
            return;
        this._charIndex = charIndex;
        this._spokenWord = word;
        this._target.dispatchEvent(new CustomEvent("wcs-speak:boundary", {
            detail: { charIndex, word },
            bubbles: true,
        }));
    }
    _setError(error) {
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // error code (or null on clear). Fires before the `error` event so an observer
        // binding both sees the classification first, mirroring the io-node family.
        this._commitErrorInfo(error === null ? null : deriveSpeakErrorInfo(error));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-speak:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (which already guards on error identity), so
    // errorInfo transitions exactly when error does — no separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-speak:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    _setUnsupported(unsupported) {
        if (this._unsupported === unsupported)
            return;
        this._unsupported = unsupported;
        this._target.dispatchEvent(new CustomEvent("wcs-speak:unsupported-changed", {
            detail: unsupported,
            bubbles: true,
        }));
    }
    // --- Public API ---
    /**
     * Queue an utterance for `text` with optional per-utterance parameters. Never
     * throws: when the API is unavailable it surfaces an `error` and returns. An
     * empty/whitespace-only `text` is a no-op (the browser would not fire start).
     */
    speak(text, options = {}) {
        if (!this._hasApi()) {
            this._setError(this._unsupportedError());
            return;
        }
        if (typeof text !== "string" || text.trim() === "") {
            return;
        }
        if (anyListening())
            this._warnEcho();
        const synth = window.speechSynthesis;
        const utterance = new window.SpeechSynthesisUtterance(text);
        if (typeof options.rate === "number")
            utterance.rate = options.rate;
        if (typeof options.pitch === "number")
            utterance.pitch = options.pitch;
        if (typeof options.volume === "number")
            utterance.volume = options.volume;
        if (typeof options.lang === "string" && options.lang !== "")
            utterance.lang = options.lang;
        if (typeof options.voice === "string" && options.voice !== "") {
            const match = this._rawVoices.find((v) => v.name === options.voice);
            if (match)
                utterance.voice = match;
        }
        const gen = this._gen;
        // Per-utterance "has started" flag. The browser can fire onerror/onend
        // *before* onstart (e.g. a `synthesis-unavailable` / `audio-busy` failure on
        // a still-queued utterance). In that case the utterance only ever counted
        // toward `_queued`, so the terminal handler must decrement `_queued` — not
        // `_started` — otherwise `pending` (derived from `_queued > 0`) sticks true
        // forever. onstart sets this flag so the terminal handler knows which counter
        // to release.
        let started = false;
        utterance.onstart = () => {
            if (gen !== this._gen)
                return;
            started = true;
            this._queued = Math.max(0, this._queued - 1);
            this._started++;
            this._setSpeaking(true);
            this._setPending(this._queued > 0);
            // The utterance before this one may have failed while paused: resumed since, it
            // has no `resume` event of its own to tell it.
            this._setPaused(false);
            this._setBoundary(null, null);
        };
        utterance.onboundary = (event) => {
            if (gen !== this._gen)
                return;
            try {
                const charIndex = event.charIndex;
                const length = event.charLength;
                // Prefer the engine-provided word length. Some engines omit `charLength`
                // on word boundaries; fall back to the run of non-whitespace at charIndex
                // so `spokenWord` (the karaoke highlight) still works there.
                const word = (typeof length === "number" && length > 0)
                    ? text.substring(charIndex, charIndex + length)
                    : (text.slice(charIndex).match(/^\S+/)?.[0] ?? "");
                this._setBoundary(charIndex, word);
            }
            catch {
                // A malformed boundary event must not escape the browser callback.
            }
        };
        utterance.onpause = () => {
            if (gen !== this._gen)
                return;
            this._setPaused(true);
        };
        utterance.onresume = () => {
            if (gen !== this._gen)
                return;
            this._setPaused(false);
        };
        utterance.onend = () => {
            if (gen !== this._gen)
                return;
            this._tellFinished(this._releaseUtterance(started));
        };
        utterance.onerror = (event) => {
            if (gen !== this._gen)
                return;
            // Counted before the error is told: a speak() in that event comes after this
            // utterance, and a cancel() there leaves nothing of it to tell.
            const idle = this._releaseUtterance(started);
            this._setError(this._normalizeError(event));
            if (gen === this._gen)
                this._tellFinished(idle);
        };
        // Handed to the browser before the events: a listener that cancels there cancels
        // this one too, and one that speaks is queued after it (async-io-node-guidelines.md
        // §3.3). The browser tells the utterance's own events later.
        this._queued++;
        synth.speak(utterance);
        this._setError(null);
        this._setPending(this._queued > 0);
    }
    /**
     * Clear the queue and stop the current utterance immediately. Resets all
     * progress state synchronously and invalidates in-flight utterance callbacks
     * (the browser fires a "canceled" error per utterance) so they do not surface
     * as real errors.
     */
    cancel() {
        if (!this._hasApi())
            return;
        // Neutralize every in-flight utterance's pending callbacks before triggering
        // the native cancel (which fires "canceled" onerror/onend on each).
        this._gen++;
        // Chrome quirk: cancelling while the engine is paused can leave the synth in
        // a state where the *next* speak() produces no audio. Resume first so cancel
        // happens from a running state. resume() on an idle/non-paused engine is a
        // harmless no-op, so guarding on the tracked `_paused` flag is sufficient.
        if (this._paused) {
            window.speechSynthesis.resume();
        }
        window.speechSynthesis.cancel();
        this._queued = 0;
        this._started = 0;
        this._setSpeaking(false);
        // Counted again: a listener of the event before may have called speak().
        this._setPending(this._queued > 0);
        this._setPaused(false);
        this._setBoundary(null, null);
    }
    pause() {
        if (!this._hasApi())
            return;
        window.speechSynthesis.pause();
    }
    resume() {
        if (!this._hasApi())
            return;
        window.speechSynthesis.resume();
    }
    /**
     * Re-establish the voiceschanged subscription after a dispose() — e.g. the
     * Shell element was disconnected and then reconnected (reparented). No-op while
     * a subscription is already live, so the first connect after construction does
     * not double-subscribe.
     */
    reinitVoices() {
        if (!this._voicesSubscribed) {
            this._initVoices();
        }
    }
    /**
     * Establish monitoring (§3.5). Synthesis is command-driven (speak/cancel), so
     * observe() only (re-)establishes the live `voiceschanged` subscription —
     * idempotent via reinitVoices()'s `_voicesSubscribed` guard, so the first
     * connect after construction does not double-subscribe while a reconnect after
     * dispose() does. Returns the `ready` promise for SSR. Call from the Shell's
     * connectedCallback.
     */
    observe() {
        this.reinitVoices();
        return this._ready;
    }
    /**
     * Detach the live voiceschanged listener and neutralize any in-flight
     * utterance callbacks. Call from the Shell's `disconnectedCallback`.
     */
    dispose() {
        this._voicesSubscribed = false;
        this._gen++;
        // Reset the queue bookkeeping; a reconnect starts fresh. The element stops
        // tracking its utterances (one in flight still finishes — speechSynthesis is
        // global), so speaking / paused / pending go false, with their events
        // (timing-and-firing-contract §22): a route the element leaves keeps its nodes —
        // bindings included — for the next entry, and a reset nobody heard would leave
        // the page showing speech it no longer tracks. The rest of the snapshot (error /
        // charIndex / spokenWord) is intentionally *kept* so a reparented element
        // preserves its last state, mirroring GeolocationCore.dispose(). The next speak()
        // resets error / boundary for its own lifecycle.
        this._queued = 0;
        this._started = 0;
        // Before the events: a listener that observes again there subscribes anew.
        if (this._hasApi()) {
            window.speechSynthesis.removeEventListener("voiceschanged", this._onVoicesChanged);
        }
        this._setSpeaking(false);
        this._setPaused(false);
        // Counted again: a listener of the events before may have called speak().
        this._setPending(this._queued > 0);
    }
    // --- Internal ---
    // `started` is the per-utterance flag set by its onstart. An utterance that
    // ended/errored after starting releases a `_started` slot; one that never
    // started (terminal event before onstart) releases its `_queued` slot instead,
    // so `pending` correctly returns to false.
    // Returns whether nothing is left to speak.
    _releaseUtterance(started) {
        if (started) {
            this._started = Math.max(0, this._started - 1);
        }
        else {
            this._queued = Math.max(0, this._queued - 1);
        }
        return this._started === 0 && this._queued === 0;
    }
    // `idle` as it was when the utterance ended: what a listener has queued since has not
    // started, so the pause and the word are still those of what is over.
    _tellFinished(idle) {
        this._setSpeaking(this._started > 0);
        this._setPending(this._queued > 0);
        if (idle) {
            this._setPaused(false);
            this._setBoundary(null, null);
        }
    }
    _hasApi() {
        return typeof window !== "undefined"
            && !!window.speechSynthesis
            && typeof window.SpeechSynthesisUtterance === "function";
    }
    _initVoices() {
        if (!this._hasApi())
            return;
        this._voicesSubscribed = true;
        // Subscribed before the event: a listener that disposes there takes this off too.
        window.speechSynthesis.addEventListener("voiceschanged", this._onVoicesChanged);
        this._loadVoices();
    }
    _onVoicesChanged = () => {
        this._loadVoices();
    };
    _loadVoices() {
        const raw = window.speechSynthesis.getVoices() ?? [];
        this._rawVoices = raw;
        this._setVoices(raw.map((v) => this._normalizeVoice(v)));
    }
    _normalizeVoice(voice) {
        return {
            name: voice.name,
            lang: voice.lang,
            default: voice.default,
            localService: voice.localService,
            voiceURI: voice.voiceURI,
        };
    }
    _normalizeError(event) {
        const error = event.error ?? "synthesis-failed";
        return { error, message: `Speech synthesis failed: ${error}.` };
    }
    // Speaking while a recognizer listens is heard through the microphone, and what is heard
    // is often spoken again: the speech grows each round (the echo loop). Said once per
    // element; the README's fix keeps the right page quiet.
    _warnEcho() {
        if (this._toldEcho)
            return;
        this._toldEcho = true;
        console.warn("[@wcstack/speech] [wcs/speech-echo] <wcs-speak> started speaking while a <wcs-listen> is listening: the " +
            "microphone can hear it, and what it hears may be spoken again. Mute speaking while listening (bind " +
            "manual to the listening flag), or stop listening first. (Said once per element.)", this._target);
    }
    _unsupportedError() {
        return { error: "unsupported", message: "SpeechSynthesis API is not available in this environment." };
    }
}

let registered$1 = false;
function handleClick$1(event) {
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
    const speakId = triggerElement.getAttribute(config.triggerAttribute);
    if (!speakId)
        return;
    // Resolve the registered constructor at call time instead of importing Speak as
    // a value, avoiding a components/Speak.ts ⇄ autoTrigger.ts cycle
    // (Speak.connectedCallback() calls registerAutoTrigger()). instanceof against
    // the customElements registry keeps the same identity guarantee.
    const SpeakCtor = customElements.get(config.tagNames.speak);
    const speakElement = document.getElementById(speakId);
    if (!SpeakCtor || !(speakElement instanceof SpeakCtor))
        return;
    // The text to speak comes from the trigger element: an explicit `data-speaktext`
    // attribute wins, otherwise the element's text content. This keeps the
    // click-driven shortcut declarative without inventing a payload channel.
    const explicit = triggerElement.getAttribute("data-speaktext");
    // textContent is always a string for an Element; the cast avoids an
    // unreachable null-coalesce branch. speak() tolerates a non-string anyway.
    // The textContent fallback is trimmed (HTML indentation otherwise leaks leading
    // / trailing whitespace into the utterance); an explicit data-speaktext is kept
    // verbatim so an author can deliberately include surrounding spaces.
    const text = explicit !== null ? explicit : triggerElement.textContent.trim();
    event.preventDefault();
    speakElement.speak(text);
}
function registerAutoTrigger() {
    if (registered$1)
        return;
    registered$1 = true;
    document.addEventListener("click", handleClick$1);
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
 * `<wcs-speak>` — declarative text-to-speech. Wraps SpeakCore and exposes:
 *
 * - **`say`** (reactive input): writing a value speaks it, suppressing same-value
 *   writes so it fires only when the bound source actually changes. The
 *   imperative `speak` command instead speaks on demand (even the same text
 *   again). See `docs/speech-tag-design.md` § 5.
 * - per-utterance parameters (`rate` / `pitch` / `volume` / `voice` / `lang`) as
 *   mirrored attributes.
 * - the Core's observable surface (voices / speaking / paused / pending /
 *   charIndex / spokenWord / error / unsupported) via delegated getters.
 */
class WcsSpeak extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...SpeakCore.wcBindable,
        // Shell-level settable surface. `say` is a momentary reactive command-property
        // with no mirrored attribute (it carries dynamic text, not declarative config),
        // mirroring how <wcs-geo>'s `trigger` has no attribute. The rest mirror their
        // HTML attributes idempotently.
        inputs: [
            { name: "say" },
            { name: "rate", attribute: "rate" },
            { name: "pitch", attribute: "pitch" },
            { name: "volume", attribute: "volume" },
            { name: "voice", attribute: "voice" },
            { name: "lang", attribute: "lang" },
            { name: "manual", attribute: "manual" },
        ],
        commands: SpeakCore.wcBindable.commands,
    };
    _core;
    _say = "";
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        // States are wired BEFORE the Core is constructed (unlike the canonical
        // Core-then-internals-then-wireStates order): SpeakCore's constructor
        // synchronously dispatches `wcs-speak:unsupported-changed` when the
        // SpeechSynthesis API is absent, so the listener must already be attached
        // to observe that first (and, in a fixed-support environment, only) event.
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-speak:speaking-changed": (d) => ({ speaking: d === true }),
            "wcs-speak:paused-changed": (d) => ({ paused: d === true }),
            "wcs-speak:pending-changed": (d) => ({ pending: d === true }),
            "wcs-speak:unsupported-changed": (d) => ({ unsupported: d === true }),
            "wcs-speak:error": (d) => ({ error: d != null }),
        });
        this._core = new SpeakCore(this);
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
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
    // Setters never let setAttribute stringify null / undefined: `null` removes
    // the attribute (the default), `undefined` restores the attribute the element
    // started with (wc-bindable producer guidance P1; @wcstack/state, React 19
    // and a direct assignment deliver it).
    get rate() {
        return this._numberAttr("rate", 1);
    }
    set rate(value) {
        reflectAttribute(this, "rate", value);
    }
    get pitch() {
        return this._numberAttr("pitch", 1);
    }
    set pitch(value) {
        reflectAttribute(this, "pitch", value);
    }
    get volume() {
        return this._numberAttr("volume", 1);
    }
    set volume(value) {
        reflectAttribute(this, "volume", value);
    }
    get voice() {
        return this.getAttribute("voice") ?? "";
    }
    set voice(value) {
        reflectAttribute(this, "voice", value);
    }
    get lang() {
        return this.getAttribute("lang") ?? "";
    }
    set lang(value) {
        reflectAttribute(this, "lang", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    // --- Reactive command-property ---
    get say() {
        return this._say;
    }
    set say(value) {
        // Reactive: writing a new value speaks it. `manual` mutes the path entirely
        // (the imperative `speak` command still works) — both an opt-out and the hook
        // used to avoid a recognition echo loop while listening. A wc-bindable
        // applier writes `undefined` after a value (applier profile A2;
        // @wcstack/state and React 19 do), and a direct assignment can: "no value" is
        // nothing to say, so null/undefined are a no-op.
        //
        // ECHO-LOOP WARNING: when wiring <wcs-listen> → state → `say`, the synthesized
        // audio will be re-recognized unless speech is muted while listening. There is
        // no code-level interlock here (the two tags are decoupled): the consumer MUST
        // wire it — bind `manual` to the listening flag (or gate the bound source).
        // See README "Echo loop" and the speech-echo example.
        if (value == null)
            return;
        if (this.manual)
            return;
        const v = String(value);
        // Same-value guard: only speak when the bound source actually changes. For
        // "speak the same text again on demand", use the `speak` command instead.
        if (v === this._say)
            return;
        this._say = v;
        this.speak(v);
    }
    // --- Core delegated getters ---
    get voices() {
        return this._core.voices;
    }
    get speaking() {
        return this._core.speaking;
    }
    get paused() {
        return this._core.paused;
    }
    get pending() {
        return this._core.pending;
    }
    get charIndex() {
        return this._core.charIndex;
    }
    get spokenWord() {
        return this._core.spokenWord;
    }
    get error() {
        return this._core.error;
    }
    // Additive Phase 6 taxonomy output (event wcs-speak:error-info-changed),
    // delegated from the Core; declared via the inherited SpeakCore.wcBindable.
    get errorInfo() {
        return this._core.errorInfo;
    }
    get unsupported() {
        return this._core.unsupported;
    }
    // --- Commands ---
    speak(text) {
        this._core.speak(text, this._options());
    }
    cancel() {
        this._core.cancel();
    }
    pause() {
        this._core.pause();
    }
    resume() {
        this._core.resume();
    }
    // --- Internal ---
    _numberAttr(name, fallback) {
        const attr = this.getAttribute(name);
        if (attr === null || attr.trim() === "")
            return fallback;
        // Strict parse via Number() (unlike parseInt, "1px" -> NaN, not 1). Fall back
        // to the API default for any non-finite value, matching the geolocation
        // "invalid values fall back to default" convention.
        const parsed = Number(attr);
        return Number.isFinite(parsed) ? parsed : fallback;
    }
    _options() {
        return {
            rate: this.rate,
            pitch: this.pitch,
            volume: this.volume,
            voice: this.voice,
            lang: this.lang,
        };
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        // observe() revives the voiceschanged subscription after a reconnect
        // (reparenting) and returns the readiness promise for SSR; it wraps
        // reinitVoices() (no-op on the first connect — the constructor subscribed).
        this._connectedCallbackPromise = this._core.observe();
    }
    // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
    // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
    // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
    connectedMoveCallback() { }
    disconnectedCallback() {
        // Detach event subscriptions and neutralize in-flight utterance callbacks.
        // Any utterance already speaking finishes naturally (SpeechSynthesis is a
        // global singleton; cancelling here would stop other <wcs-speak> elements
        // too). Call `cancel()` explicitly to stop audio.
        this._core.dispose();
    }
}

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

/**
 * Headless speech-to-text primitive. A thin, framework-agnostic wrapper around
 * the SpeechRecognition API (vendor-prefixed `webkitSpeechRecognition` in
 * Chrome) exposed through the wc-bindable protocol.
 *
 * It is the "event" half of the speech package (the synthesis half is
 * SpeakCore): recognition results flow element → state.
 *
 * Two phases mirror geolocation:
 * - **one-shot** (`continuous = false`) — recognize until the first `end`.
 * - **continuous** (`continuous = true`) — keep a single session open across
 *   phrases. The browser still ends a session on silence; auto-restart bridges
 *   that gap **but is opt-in via `maxRestarts`**: with the default `maxRestarts
 *   = 0` a continuous session is *not* restarted on `end` (the safe default —
 *   unbounded restart is the infinite-loop risk we guard against). Set
 *   `maxRestarts > 0` to bridge N silences. The cap also stops a persistent
 *   failure (e.g. `not-allowed`) from spinning forever or exhausting quota; a
 *   real result resets the budget so only consecutive empty restarts count.
 *
 * A microphone permission gate (like geolocation's) reflects
 * `navigator.permissions.query({ name: "microphone" })`. Failures never throw —
 * they surface through the `error` property.
 */
class ListenCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "interimTranscript", event: "wcs-listen:interim-changed", semantics: "state" },
            { name: "finalTranscript", event: "wcs-listen:final-changed", semantics: "state" },
            { name: "result", event: "wcs-listen:result", semantics: "event" },
            { name: "listening", event: "wcs-listen:listening-changed", semantics: "state" },
            { name: "permission", event: "wcs-listen:permission-changed", semantics: "state" },
            { name: "error", event: "wcs-listen:error", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from `error.error` (the
            // SpeechRecognitionErrorEvent.error code / "unsupported"); the existing `error`
            // property/event are unchanged. Fires wcs-listen:error-info-changed. No lane —
            // recognition has no competing async operation to serialize.
            { name: "errorInfo", event: "wcs-listen:error-info-changed", semantics: "state" },
            { name: "unsupported", event: "wcs-listen:unsupported-changed", semantics: "state" },
        ],
        commands: [
            { name: "start" },
            { name: "stop" },
            { name: "abort" },
        ],
    };
    _target;
    _recognition = null;
    _interimTranscript = "";
    _finalTranscript = "";
    _result = null;
    _listening = false;
    _permission = "prompt";
    _error = null;
    _errorInfo = null;
    _unsupported = false;
    // Intent flag: true between start() and stop()/abort()/terminal-error. Gates
    // the auto-restart loop so a session that ended because the user stopped it
    // does not restart.
    _active = false;
    _continuous = false;
    _maxRestarts = 0;
    _restartCount = 0;
    // The browser's session, which outlives stop() / abort() until its `end`:
    // - `_live`: from a start() it took until that `end`;
    // - `_stale`: what it still says is no longer this element's (start() was called again, or
    //   the element was disposed of);
    // - `_waiting`: start() was called while it was ending. The browser refuses that call
    //   ("recognition has already started"), so the new session starts at the old one's `end`.
    _live = false;
    _stale = false;
    _waiting = false;
    // Moved by every command that takes effect. Events are synchronous: a listener of an event
    // of start() may call the next command, and the start stops there
    // (async-io-node-guidelines.md §3.3, #953).
    _run = 0;
    // Permission tracking — same machinery as GeolocationCore.
    _permissionStatus = null;
    _permissionSubscribed = false;
    _permGen = 0;
    // SSR: feature detection (`_setUnsupported`) is synchronous and the permission
    // `change` subscription is established eagerly in the constructor, so there is
    // no asynchronous probe to await before snapshotting — readiness is immediate.
    // The Shell exposes this as connectedCallbackPromise.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
        // Recognition listens through the microphone: a page that cannot use it (not a
        // secure context, or a Permissions-Policy) is unsupported, as without the API.
        const Ctor = featureUnavailable("microphone") === null ? this._getCtor() : null;
        this._setUnsupported(!Ctor);
        if (Ctor) {
            this._recognition = new Ctor();
            this._attachHandlers(this._recognition);
        }
        this._initPermission();
    }
    get interimTranscript() {
        return this._interimTranscript;
    }
    get finalTranscript() {
        return this._finalTranscript;
    }
    get result() {
        return this._result;
    }
    get listening() {
        return this._listening;
    }
    get permission() {
        return this._permission;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Additive wc-bindable property (event
     * `wcs-listen:error-info-changed`), derived from `error`; the existing `error`
     * property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    // Resolved once in the constructor (`_setUnsupported(!Ctor)`) and never
    // re-evaluated: the SpeechRecognition API's presence is immutable for the
    // lifetime of a document, so there's nothing to re-check.
    get unsupported() {
        return this._unsupported;
    }
    /** Resolves once the first probe settles (immediate — see `_ready`). */
    get ready() {
        return this._ready;
    }
    // --- State setters with event dispatch ---
    _setInterim(value) {
        if (this._interimTranscript === value)
            return;
        this._interimTranscript = value;
        this._target.dispatchEvent(new CustomEvent("wcs-listen:interim-changed", { detail: value, bubbles: true }));
    }
    _setFinal(value) {
        if (this._finalTranscript === value)
            return;
        this._finalTranscript = value;
        this._target.dispatchEvent(new CustomEvent("wcs-listen:final-changed", { detail: value, bubbles: true }));
    }
    _setResult(value) {
        this._result = value;
        this._target.dispatchEvent(new CustomEvent("wcs-listen:result", { detail: value, bubbles: true }));
    }
    _setListening(value) {
        if (this._listening === value)
            return;
        this._listening = value;
        setListening(this, value);
        this._target.dispatchEvent(new CustomEvent("wcs-listen:listening-changed", { detail: value, bubbles: true }));
    }
    _setPermission(value) {
        if (this._permission === value)
            return;
        this._permission = value;
        this._target.dispatchEvent(new CustomEvent("wcs-listen:permission-changed", { detail: value, bubbles: true }));
    }
    _setError(value) {
        if (this._error === value)
            return;
        this._error = value;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive from the
        // error code (or null on clear). Fires before the `error` event so an observer
        // binding both sees the classification first, mirroring the io-node family.
        this._commitErrorInfo(value === null ? null : deriveListenErrorInfo(value));
        // A listener of that event may have started the next run, which cleared both: `error` is told only while it
        // is still the element's, so a binding never keeps a failure the element no longer has
        // (async-io-node-guidelines.md §3.3).
        if (this._error !== value)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-listen:error", { detail: value, bubbles: true }));
    }
    // Called only from _setError (which already guards on error identity), so
    // errorInfo transitions exactly when error does — no separate guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-listen:error-info-changed", { detail: info, bubbles: true }));
    }
    _setUnsupported(value) {
        if (this._unsupported === value)
            return;
        this._unsupported = value;
        this._target.dispatchEvent(new CustomEvent("wcs-listen:unsupported-changed", { detail: value, bubbles: true }));
    }
    // --- Public API ---
    /**
     * Begin a recognition session. Resets the transcripts (a fresh, user-initiated
     * listen), applies options, and starts. Idempotent while already listening: a
     * redundant start() is ignored so the browser does not throw "recognition has
     * already started". Called while a stopped session is still ending, it starts at that
     * session's end, and what the old session still says is dropped.
     */
    start(options = {}) {
        if (!this._recognition) {
            this._setError(this._unsupportedError());
            return;
        }
        // (waiting for an `end`: asks the browser again, in case it never comes)
        if (this._active && !this._waiting)
            return;
        const run = ++this._run;
        this._active = true;
        this._waiting = false;
        this._stale = this._live;
        this._continuous = options.continuous ?? false;
        // `maxRestarts` is a restart *count*, so floor any fractional input to an
        // integer (e.g. 2.5 → 2). `_restartCount` increments by 1, so a fractional
        // cap would otherwise compare inconsistently. Non-finite/negative → 0.
        this._maxRestarts = typeof options.maxRestarts === "number" && options.maxRestarts >= 0
            ? Math.floor(options.maxRestarts)
            : 0;
        this._restartCount = 0;
        this._recognition.lang = options.lang ?? "";
        this._recognition.continuous = this._continuous;
        this._recognition.interimResults = options.interimResults ?? false;
        if (typeof options.maxAlternatives === "number") {
            this._recognition.maxAlternatives = options.maxAlternatives;
        }
        // Fresh session: clear prior transcripts and error.
        this._setInterim("");
        if (run !== this._run)
            return;
        this._setFinal("");
        if (run !== this._run)
            return;
        this._setError(null);
        if (run !== this._run)
            return;
        this._safeStart();
    }
    stop() {
        if (!this._recognition)
            return;
        // Clear intent first so the end handler does not auto-restart.
        this._clearIntent();
        this._recognition.stop();
    }
    abort() {
        if (!this._recognition)
            return;
        this._clearIntent();
        this._recognition.abort();
    }
    _clearIntent() {
        this._run++;
        this._active = false;
        this._waiting = false;
    }
    /**
     * Re-establish the permission `change` subscription after a dispose().
     */
    reinitPermission() {
        if (!this._permissionSubscribed) {
            this._initPermission();
        }
    }
    /**
     * Establish monitoring (§3.5). Recognition is command-driven (start/stop), so
     * observe() only (re-)establishes the live permission subscription — idempotent
     * via reinitPermission()'s `_permissionSubscribed` guard, so the first connect
     * after construction does not double-subscribe while a reconnect after dispose()
     * does. Returns the `ready` promise for SSR. Call from the Shell's
     * connectedCallback.
     */
    observe() {
        this.reinitPermission();
        return this._ready;
    }
    /**
     * Stop recognition and detach the live permission listener. Call from the
     * Shell's `disconnectedCallback`.
     */
    dispose() {
        // Only the live subscriptions and the listening shadow are reset here. The
        // observable snapshot (transcripts / result / error) is intentionally *kept*
        // so a reparented element preserves its last state, mirroring how
        // GeolocationCore.dispose() leaves `position` / `error` intact. The next
        // start() clears the transcripts and error for its fresh session anyway.
        this._clearIntent();
        this._stale = this._live;
        this._permissionSubscribed = false;
        this._permGen++;
        if (this._recognition) {
            // abort() is the immediate teardown; guard against environments where it
            // throws on an idle recognizer.
            try {
                this._recognition.abort();
            }
            catch {
                // ignore — teardown is best-effort.
            }
        }
        // Clear listening, with its event (timing-and-firing-contract §22), mirroring
        // GeolocationCore's `loading`. The abort() above neutralizes the recognizer but
        // its `end` (which the guard drops after teardown) may not have fired yet; a route
        // the element leaves keeps its nodes — bindings included — for the next entry, so
        // a reset nobody heard would leave the page showing a session that is gone. A
        // reconnect+start's `onstart` still transitions false→true. (Last: a listener may
        // use the element again.)
        if (this._permissionStatus) {
            this._permissionStatus.removeEventListener("change", this._onPermissionChange);
            this._permissionStatus = null;
        }
        this._setListening(false);
    }
    // --- Internal: recognition lifecycle ---
    _attachHandlers(recognition) {
        recognition.onstart = () => {
            if (!this._stale)
                this._setListening(true);
        };
        recognition.onresult = (event) => {
            if (this._stale)
                return;
            try {
                this._handleResult(event);
            }
            catch {
                // A malformed result event must not escape the browser callback.
            }
        };
        recognition.onerror = (event) => {
            if (this._stale)
                return;
            // Terminal errors must not be retried — they would spin the restart loop.
            // The set is deliberately limited to the permission-class errors that can
            // never self-recover within a session. Transient failures
            // (`network` / `audio-capture` / `no-speech`) are intentionally *not*
            // terminal: they are recoverable, so a continuous session restarts through
            // them, bounded by `maxRestarts` (the cap is the guard against a persistent
            // transient failure spinning forever).
            // Written before the event: a listener that calls start() asks for a new session.
            if (event && (event.error === "not-allowed" || event.error === "service-not-allowed")) {
                this._active = false;
            }
            this._setError(this._normalizeError(event));
        };
        recognition.onend = () => {
            this._live = false;
            if (this._waiting) {
                // The session start() was waiting for is over: tell its end, then start — unless a
                // listener of that event stopped it, or started it already.
                this._waiting = false;
                const run = this._run;
                this._setListening(false);
                if (run === this._run)
                    this._safeStart();
                return;
            }
            if (this._active && this._continuous && this._restartCount < this._maxRestarts) {
                // Auto-restart bridges a silence-induced `end`. Keep `listening` true
                // across the gap rather than flickering true→false→true: from the
                // consumer's perspective the continuous session never stopped. The
                // immediately-following start()'s `onstart` re-sets true (same-value
                // guarded → no-op), so the flag stays steady. A genuine stop (no
                // restart) still drops to false below.
                this._restartCount++;
                this._safeStart();
                // _safeStart() clears _active if the restart threw; in that case the
                // session is over, so reflect listening=false rather than leaving it
                // stuck true.
                if (!this._active)
                    this._setListening(false);
                return;
            }
            // No restart: the session is fully over. (Intent first: a listener of the event that
            // calls start() was refused as a start while listening.)
            this._active = false;
            this._setListening(false);
        };
    }
    _handleResult(event) {
        const results = event.results;
        let interim = "";
        let finalChunk = "";
        // Per the Web Speech spec, `resultIndex` is the lowest index in `results`
        // that changed in this event, so we only fold in `[resultIndex, length)` and
        // accumulate finals (`this._finalTranscript + finalChunk`). This assumes the
        // engine advances `resultIndex` past already-finalized results. A nonconforming
        // engine that omits `resultIndex` (`?? 0`) or re-reports finalized results at
        // index 0 on every event could double-accumulate the same final chunk; standard
        // browser engines don't, so this is not hardened against here.
        for (let i = event.resultIndex ?? 0; i < results.length; i++) {
            const res = results[i];
            const transcript = res?.[0]?.transcript ?? "";
            if (res?.isFinal) {
                finalChunk += transcript;
            }
            else {
                interim += transcript;
            }
        }
        // (after each event: a listener may have started a new session, or disposed of the element)
        if (finalChunk !== "") {
            this._setFinal(this._finalTranscript + finalChunk);
            if (this._stale)
                return;
        }
        this._setInterim(interim);
        if (this._stale)
            return;
        // Any result is progress — reset the restart budget so only *consecutive*
        // empty restarts count toward the cap.
        this._restartCount = 0;
        const last = results[results.length - 1];
        if (last) {
            this._setResult(this._normalizeResult(last));
        }
    }
    _normalizeResult(result) {
        const alternatives = [];
        for (let i = 0; i < result.length; i++) {
            alternatives.push({
                transcript: result[i]?.transcript ?? "",
                confidence: result[i]?.confidence ?? 0,
            });
        }
        const top = alternatives[0] ?? { transcript: "", confidence: 0 };
        return {
            transcript: top.transcript,
            confidence: top.confidence,
            isFinal: !!result.isFinal,
            alternatives,
        };
    }
    _safeStart() {
        try {
            this._recognition.start();
            this._live = true;
            this._stale = false;
        }
        catch {
            // start() throws while the previous session is not over: its `end` starts this one.
            // With no session of ours to wait for, surface nothing and reset the intent so
            // state stays consistent.
            if (this._live)
                this._waiting = true;
            else
                this._active = false;
        }
    }
    // --- Internal: feature detection & permission (mirrors GeolocationCore) ---
    _getCtor() {
        // Guard window access without a separate (in-browser unreachable) early
        // return, mirroring SpeakCore's `_hasApi` style.
        const w = (typeof window === "undefined" ? undefined : window);
        return w?.SpeechRecognition ?? w?.webkitSpeechRecognition ?? null;
    }
    _initPermission() {
        // The Permissions API would answer "granted" in a policy-blocked frame and "denied"
        // on an insecure origin — a user's refusal, which the site settings would fix.
        if (featureUnavailable("microphone") !== null
            || typeof navigator === "undefined" || !navigator.permissions || typeof navigator.permissions.query !== "function") {
            this._setPermission("unsupported");
            return;
        }
        this._permissionSubscribed = true;
        const gen = ++this._permGen;
        navigator.permissions.query({ name: "microphone" }).then((status) => {
            if (gen !== this._permGen)
                return;
            this._permissionStatus = status;
            this._setPermission(status.state);
            status.addEventListener("change", this._onPermissionChange);
        }, () => {
            if (gen !== this._permGen)
                return;
            this._setPermission("unsupported");
        });
    }
    _onPermissionChange = (event) => {
        const status = event.target;
        this._setPermission(status.state);
    };
    _normalizeError(event) {
        const error = (event && event.error) ? event.error : "aborted";
        return { error, message: `Speech recognition failed: ${error}.` };
    }
    _unsupportedError() {
        const reason = featureUnavailable("microphone");
        return {
            error: "unsupported",
            message: reason === null
                ? "SpeechRecognition API is not available in this environment."
                : featureUnavailableMessage("Speech recognition (the microphone)", "microphone", reason),
        };
    }
}

let registered = false;
function handleClick(event) {
    const target = event.target;
    if (!(target instanceof Element))
        return;
    // A misconfigured listenTriggerAttribute (e.g. one with a space) makes the
    // attribute selector invalid and closest() throw SyntaxError; guard so a bad
    // config disables only this shortcut rather than killing every click handler.
    let triggerElement;
    try {
        triggerElement = target.closest(`[${config.listenTriggerAttribute}]`);
    }
    catch {
        return;
    }
    if (!triggerElement)
        return;
    const listenId = triggerElement.getAttribute(config.listenTriggerAttribute);
    if (!listenId)
        return;
    const ListenCtor = customElements.get(config.tagNames.listen);
    const listenElement = document.getElementById(listenId);
    if (!ListenCtor || !(listenElement instanceof ListenCtor))
        return;
    event.preventDefault();
    // Toggle: clicking starts a session, clicking again while listening stops it.
    const el = listenElement;
    if (el.listening) {
        el.stop();
    }
    else {
        el.start();
    }
}
function registerListenAutoTrigger() {
    if (registered)
        return;
    registered = true;
    document.addEventListener("click", handleClick);
}

/**
 * `<wcs-listen>` — declarative speech-to-text. Wraps ListenCore and exposes the
 * recognition surface (interim/final transcripts, structured result, listening
 * flag, microphone permission, error) plus the two-phase start/stop/abort
 * commands and a momentary `trigger` for DOM-driven starts.
 *
 * Mirrors `<wcs-geo>`: `manual` suppresses the connect-time auto-start, and the
 * `continuous` attribute selects the auto-restarting session phase.
 */
class WcsListen extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...ListenCore.wcBindable,
        properties: [
            ...ListenCore.wcBindable.properties,
            { name: "trigger", event: "wcs-listen:trigger-changed", semantics: "state" },
        ],
        inputs: [
            { name: "lang", attribute: "lang" },
            { name: "continuous", attribute: "continuous" },
            { name: "interim", attribute: "interim" },
            { name: "maxRestarts", attribute: "max-restarts" },
            { name: "manual", attribute: "manual" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
        ],
        commands: ListenCore.wcBindable.commands,
    };
    _core;
    _trigger = false;
    _connectedCallbackPromise = Promise.resolve();
    // _scheduleStart のマイクロタスクが待っている間 true
    _startPending = false;
    _internals = null;
    constructor() {
        super();
        // States are wired BEFORE the Core is constructed (unlike the canonical
        // Core-then-internals-then-wireStates order): ListenCore's constructor
        // synchronously dispatches `wcs-listen:unsupported-changed` when the
        // SpeechRecognition API is absent (notably Safari, which ships
        // SpeechSynthesis but not SpeechRecognition), so the listener must already
        // be attached to observe that first (and, in a fixed-support environment,
        // only) event.
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-listen:listening-changed": (d) => ({ listening: d === true }),
            "wcs-listen:unsupported-changed": (d) => ({ unsupported: d === true }),
            "wcs-listen:error": (d) => ({ error: d != null }),
        });
        this._core = new ListenCore(this);
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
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
    // Setters never let setAttribute stringify null / undefined: `null` removes
    // the attribute (the default), `undefined` restores the attribute the element
    // started with (wc-bindable producer guidance P1; @wcstack/state, React 19
    // and a direct assignment deliver it).
    get lang() {
        return this.getAttribute("lang") ?? "";
    }
    set lang(value) {
        reflectAttribute(this, "lang", value);
    }
    get continuous() {
        return this.hasAttribute("continuous");
    }
    set continuous(value) {
        reflectBooleanAttribute(this, "continuous", value);
    }
    get interim() {
        return this.hasAttribute("interim");
    }
    set interim(value) {
        reflectBooleanAttribute(this, "interim", value);
    }
    get maxRestarts() {
        const attr = this.getAttribute("max-restarts");
        if (attr === null || attr.trim() === "")
            return 0;
        const parsed = Number(attr);
        // A restart *count* is an integer, so floor fractional input (e.g. 1.9 → 1)
        // here too, keeping the getter's value identical to the effective cap the
        // Core applies (ListenCore.start floors it as well). Non-finite/negative → 0.
        return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
    }
    set maxRestarts(value) {
        reflectAttribute(this, "max-restarts", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    // --- Core delegated getters ---
    get interimTranscript() {
        return this._core.interimTranscript;
    }
    get finalTranscript() {
        return this._core.finalTranscript;
    }
    get result() {
        return this._core.result;
    }
    get listening() {
        return this._core.listening;
    }
    get permission() {
        return this._core.permission;
    }
    get error() {
        return this._core.error;
    }
    // Additive Phase 6 taxonomy output (event wcs-listen:error-info-changed),
    // delegated from the Core; declared via the inherited ListenCore.wcBindable.
    get errorInfo() {
        return this._core.errorInfo;
    }
    get unsupported() {
        return this._core.unsupported;
    }
    // --- Command property ---
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        // Momentary command-property: a false→true write starts a session. Mirrors
        // <wcs-geo>'s trigger. Prefer the command-token protocol (`command.start:
        // $command.listen`) for state-driven starts; this exists for DOM triggers and
        // simple boolean bindings.
        const v = !!value;
        if (v) {
            this._trigger = true;
            this.start();
            this._trigger = false;
            this.dispatchEvent(new CustomEvent("wcs-listen:trigger-changed", { detail: false, bubbles: true }));
        }
    }
    // --- Commands ---
    start() {
        this._core.start(this._options());
    }
    stop() {
        // 接続時の自動開始の判断待ちなら取り消す — 同じタスクの append → stop() で、後の
        // マイクロタスクが認識を始めないように（判断が同期だった頃は、始めた認識を stop() が
        // 止めていた）。この後の _scheduleStart は新しいマイクロタスクを積む
        this._startPending = false;
        this._core.stop();
    }
    abort() {
        // stop() と同じく、接続時の自動開始の判断待ちを取り消す
        this._startPending = false;
        this._core.abort();
    }
    // --- Internal ---
    _options() {
        return {
            lang: this.lang,
            continuous: this.continuous,
            interimResults: this.interim,
            maxRestarts: this.maxRestarts,
        };
    }
    // --- Lifecycle ---
    // 接続時の自動開始の判断はマイクロタスクで、そのときの manual / lang / continuous /
    // interim / max-restarts で 1 回だけ行う（timing-and-firing-contract §23）。router は遷移で
    // 同じノードを入れ直し、新しいルートの params から state が入力を書くのはマイクロタスク —
    // その場で start() すると、前の入力で認識を始めていた（docs/seam-apps.md、shift-desk）。
    // 判断のときに DOM の外なら何もしない。判断待ちに stop() / abort() が呼ばれたら取り消す。
    _scheduleStart() {
        if (this._startPending)
            return;
        this._startPending = true;
        queueMicrotask(() => {
            // stop() / abort() が取り消した（その後に積み直したなら、そちらが判断する）
            if (!this._startPending)
                return;
            this._startPending = false;
            if (this.isConnected && !this.manual) {
                // Non-blocking auto-start, mirroring <wcs-geo>: start() is fired
                // unconditionally without first awaiting/inspecting the (async) permission
                // state. A `denied` mic surfaces as a `not-allowed` error via the `error`
                // property (and stops auto-restart), rather than the connect path silently
                // suppressing the start. This keeps the permission model declarative and
                // consistent with geolocation. Use `manual` to require an explicit start.
                this.start();
            }
        });
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerListenAutoTrigger();
        }
        // observe() (re-)establishes the permission subscription and returns the
        // readiness promise for SSR; it wraps reinitPermission() (idempotent). It reads
        // no input, so it stays here; only the auto-start decision is deferred.
        this._connectedCallbackPromise = this._core.observe();
        this._scheduleStart();
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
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
        [config.tagNames.speak, WcsSpeak],
        [config.tagNames.listen, WcsListen],
    ]);
}

function bootstrapSpeech(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { ListenCore, SpeakCore, WCS_LISTEN_ERROR_CODE, WCS_SPEAK_ERROR_CODE, WcsListen, WcsSpeak, bootstrapSpeech, getConfig };
//# sourceMappingURL=index.esm.js.map
