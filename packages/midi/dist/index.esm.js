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
        midi: "wcs-midi",
    },
}, "[@wcstack/midi] bootstrapMidi");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/midi","version":"5.6.0"};

/** Stable error codes for `<wcs-midi>`. */
const WCS_MIDI_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    NotAllowed: "not-allowed",
    AccessError: "access-error",
    SendFailed: "send-failed",
};
/** Map a Web MIDI error discriminator (`"unsupported"`, `"send"`, or `Error.name`) to `WcsIoErrorInfo`. */
function deriveMidiErrorInfo(name, message) {
    if (name === "unsupported") {
        return { code: WCS_MIDI_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    }
    if (name === "send") {
        return { code: WCS_MIDI_ERROR_CODE.SendFailed, phase: "execute", recoverable: true, message };
    }
    if (name === "SecurityError" || name === "NotAllowedError") {
        return { code: WCS_MIDI_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
    }
    return { code: WCS_MIDI_ERROR_CODE.AccessError, phase: "start", recoverable: true, message };
}

// Channel voice message commands (high nibble of the status byte).
const NOTE_OFF = 0x80;
const NOTE_ON = 0x90;
const POLY_AFTERTOUCH = 0xa0;
const CONTROL_CHANGE = 0xb0;
const PROGRAM_CHANGE = 0xc0;
const AFTERTOUCH = 0xd0;
const SYSTEM = 0xf0;
const SYSEX_START = 0xf0;
const EMPTY = {
    type: "other", channel: null, note: null, velocity: null, control: null, value: null,
};
/**
 * Decode a raw MIDI message into the fields bindings actually want.
 *
 * Two normalizations are deliberate, because every consumer would otherwise
 * repeat them:
 *
 * - **A note-on with velocity 0 is reported as `"noteoff"`.** Many controllers
 *   send running-status note-ons and never emit 0x8n at all; treating them as
 *   note-ons leaves stuck notes. The raw status byte is still available in
 *   `data[0]` for callers that care.
 * - **Velocity is normalized to 0-1**, so it multiplies straight into a gain
 *   without the caller knowing about the 7-bit MIDI range. Controller values
 *   stay raw 0-127 (`value`), since their meaning is per-controller.
 *
 * Never throws: a truncated or nonsensical buffer decodes to `type: "other"`
 * with every field `null` (async-io-node-guidelines.md §3.6).
 */
function parseMessage(data) {
    const status = data[0];
    if (typeof status !== "number")
        return EMPTY;
    const d1 = typeof data[1] === "number" ? data[1] : 0;
    const d2 = typeof data[2] === "number" ? data[2] : 0;
    // System messages (0xF0-0xFF) carry no channel nibble.
    if (status >= SYSTEM) {
        return { ...EMPTY, type: status === SYSEX_START ? "sysex" : "other" };
    }
    // Below 0x80 is a data byte, not a status byte: the buffer is malformed or
    // running-status (which the Web MIDI API already expands for us).
    if (status < NOTE_OFF)
        return EMPTY;
    const command = status & 0xf0;
    const channel = (status & 0x0f) + 1;
    switch (command) {
        case NOTE_OFF:
            return { type: "noteoff", channel, note: d1, velocity: d2 / 127, control: null, value: null };
        case NOTE_ON:
            // velocity 0 == note off (see doc comment).
            return d2 > 0
                ? { type: "noteon", channel, note: d1, velocity: d2 / 127, control: null, value: null }
                : { type: "noteoff", channel, note: d1, velocity: 0, control: null, value: null };
        case POLY_AFTERTOUCH:
            return { type: "polyaftertouch", channel, note: d1, velocity: null, control: null, value: d2 };
        case CONTROL_CHANGE:
            return { type: "controlchange", channel, note: null, velocity: null, control: d1, value: d2 };
        case PROGRAM_CHANGE:
            return { type: "programchange", channel, note: null, velocity: null, control: null, value: d1 };
        case AFTERTOUCH:
            return { type: "aftertouch", channel, note: null, velocity: null, control: null, value: d1 };
        default:
            // 0xE0 pitch bend — the only high nibble left between 0x80 and 0xEF once
            // the six cases above are taken. 14-bit little-endian, centered at 8192,
            // normalized to -1..1.
            return {
                type: "pitchbend", channel, note: null, velocity: null, control: null,
                value: (((d2 << 7) | d1) - 8192) / 8192,
            };
    }
}
/** Message kinds a caller may want to filter on, exported for tooling. */
const MIDI_MESSAGE_TYPES = [
    "noteon", "noteoff", "polyaftertouch", "controlchange",
    "programchange", "aftertouch", "pitchbend", "sysex", "other",
];

const UNSUPPORTED = "unsupported";
const detailOf = (event) => event.detail;
const messageField = (key) => (event) => detailOf(event)?.[key] ?? null;
/**
 * Headless Web MIDI primitive: a framework-agnostic wrapper around
 * `navigator.requestMIDIAccess()` exposed through the wc-bindable protocol.
 *
 * Direction is genuinely two-way, unlike `@wcstack/permission` (monitor only):
 * incoming messages flow element → state as `event`-semantics occurrences, and
 * `send()` is a command going the other way. Both live on one node because a
 * page holds exactly one `MIDIAccess` — splitting input and output into two tags
 * would only force them to coordinate over the same shared handle.
 *
 * Nothing starts on construction. `requestMIDIAccess()` can raise a permission
 * prompt, so it is deliberately command-driven (`request()`), matching the
 * `idle` / Generic Sensor family. `observe({ auto: true })` opts back into
 * requesting immediately, and `observe()` after `dispose()` acquires again the
 * access the last `request()` got, when no prompt can appear (an element taken
 * out of the document and put back).
 *
 * The `MIDIAccess` handle itself is never published: the Core owns it and drops
 * it in `close()` / `dispose()`, as `worker` / `websocket` / `broadcast` do with
 * theirs. Only values cross the protocol boundary.
 */
class MidiCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            // One occurrence event, decomposed into derived getters
            // (async-io-node-guidelines.md §4.2). Never same-value guarded: two
            // identical note-ons are two distinct presses.
            { name: "message", event: "wcs-midi:message", semantics: "event" },
            { name: "type", event: "wcs-midi:message", semantics: "event", getter: messageField("type") },
            { name: "channel", event: "wcs-midi:message", semantics: "event", getter: messageField("channel") },
            { name: "note", event: "wcs-midi:message", semantics: "event", getter: messageField("note") },
            { name: "velocity", event: "wcs-midi:message", semantics: "event", getter: messageField("velocity") },
            { name: "control", event: "wcs-midi:message", semantics: "event", getter: messageField("control") },
            { name: "value", event: "wcs-midi:message", semantics: "event", getter: messageField("value") },
            { name: "devices", event: "wcs-midi:devices", semantics: "state" },
            { name: "connected", event: "wcs-midi:statechange", semantics: "state" },
            { name: "permission", event: "wcs-midi:permission", semantics: "state" },
            { name: "granted", event: "wcs-midi:permission", semantics: "state", getter: (e) => detailOf(e) === "granted" },
            { name: "denied", event: "wcs-midi:permission", semantics: "state", getter: (e) => detailOf(e) === "denied" },
            { name: "unsupported", event: "wcs-midi:permission", semantics: "state", getter: (e) => detailOf(e) === UNSUPPORTED },
            { name: "error", event: "wcs-midi:error", semantics: "state" },
            { name: "errorInfo", event: "wcs-midi:error-info-changed", semantics: "state" },
        ],
        commands: [
            { name: "request", async: true },
            { name: "close" },
            { name: "send" },
        ],
    };
    _target;
    _options = {};
    _access = null;
    _hookedInputs = new Set();
    _message = null;
    _devices = [];
    _connected = false;
    _permission = "prompt";
    _error = null;
    _errorInfo = null;
    _permissionStatus = null;
    // Monotonic id bumped by every request(), close() and dispose(). An in-flight
    // requestMIDIAccess() captures it and bails on resolve when superseded, so a
    // rapid disconnect→reconnect (or a close() mid-flight) never hooks listeners
    // onto a torn-down instance.
    _gen = 0;
    // The generation of the request in flight: observe() starts none while it is
    // the current one (a request() before the connect-time decision took it,
    // timing-and-firing-contract §23.3).
    _pendingGen = -1;
    // The sysex of the access the last request() acquired; null before one, after
    // a refused one and after close(). dispose() keeps it: observe() acquires that
    // access again when its permission is still granted (an element taken out of
    // the document and put back, as a route left and entered again does). Only the
    // command's success counts: an access `auto` acquired is `auto`'s to decide on
    // the next connect, so an `auto` the page turns off there still requests
    // nothing. A refused request, `auto`'s included, forgets it.
    _grantedSysex = null;
    _ready = Promise.resolve();
    constructor(options, target) {
        super();
        this._target = target ?? this;
        if (options)
            this._options = { ...options };
    }
    // --- Observable getters ---
    get message() { return this._message; }
    get type() { return this._message?.type ?? null; }
    get channel() { return this._message?.channel ?? null; }
    get note() { return this._message?.note ?? null; }
    get velocity() { return this._message?.velocity ?? null; }
    get control() { return this._message?.control ?? null; }
    get value() { return this._message?.value ?? null; }
    get devices() { return this._devices; }
    get connected() { return this._connected; }
    get permission() { return this._permission; }
    get granted() { return this._permission === "granted"; }
    get denied() { return this._permission === "denied"; }
    get unsupported() { return this._permission === UNSUPPORTED; }
    get error() { return this._error; }
    get errorInfo() { return this._errorInfo; }
    /** Resolves once the current (or initial) access attempt settles. */
    get ready() { return this._ready; }
    // --- Public API ---
    /**
     * Store the options and decide whether to request access: when `auto` is set,
     * or when `dispose()` dropped an access the last `request()` acquired and its
     * permission is still granted (so no prompt can appear). A missing API is
     * reported as `unsupported` here, `auto` or not. Idempotent: calling it again
     * with new options re-applies port selection to the live access without
     * re-requesting, and it starts nothing while a request is in flight.
     */
    observe(options) {
        this.setOptions(options);
        if (this._access !== null || this._pendingGen === this._gen)
            return this._ready;
        if (options.auto || this._resolveApi() === null) {
            // _request() reports a missing API at once: no prompt is involved, so the
            // page learns it at connect rather than at its first request()
            this._ready = this._request(false);
        }
        else if (this._grantedSysex !== null) {
            this._ready = this._reacquire();
        }
        return this._ready;
    }
    /**
     * Re-apply port selection / channel filtering. Cheap and safe at any time —
     * with no access held it only records the options for a later `request()`.
     */
    setOptions(options) {
        this._options = { ...this._options, ...options };
        if (this._access)
            this._hookInputs(this._access);
    }
    /**
     * Acquire MIDI access. Never rejects: a refusal or a missing API surfaces as
     * `permission` / `error` state (async-io-node-guidelines.md §3.6).
     */
    request() {
        return this._request(true);
    }
    // `remember`: an access the command acquired is what observe() acquires again
    // after dispose(); one `auto` acquired is not. Any refusal forgets it.
    _request(remember) {
        const requestAccess = this._resolveApi();
        if (!requestAccess) {
            this._setPermission(UNSUPPORTED);
            this._setError(UNSUPPORTED, UNSUPPORTED);
            this._ready = Promise.resolve();
            return this._ready;
        }
        const gen = ++this._gen;
        this._pendingGen = gen;
        const sysex = this._options.sysex === true;
        this._probePermission();
        this._ready = requestAccess({ sysex }).then((access) => {
            if (gen !== this._gen)
                return;
            this._pendingGen = -1;
            if (remember)
                this._grantedSysex = sysex;
            // A request made while connected got another access: the one it replaces is
            // let go of, so that close() leaves no listener on it.
            if (this._access)
                this._access.onstatechange = null;
            this._access = access;
            access.onstatechange = this._onStateChange;
            this._hookInputs(access);
            // A listener of each event may have closed it, and then nothing more is told
            // (async-io-node-guidelines.md §3.3). A request() there leaves it connected:
            // this access is held until another one arrives.
            this._setError(null);
            if (this._access !== access)
                return;
            this._setPermission("granted");
            if (this._access !== access)
                return;
            this._publishDevices(access);
            if (this._access !== access)
                return;
            this._setConnected(true);
        }, (error) => {
            if (gen !== this._gen)
                return;
            this._pendingGen = -1;
            this._grantedSysex = null;
            const told = this._errorInfo;
            this._setPermission("denied");
            // A listener of that event may have asked again, and its request decides now,
            // or called a send() that failed later than this request.
            if (gen !== this._gen || this._errorInfo !== told)
                return;
            this._setError(this._messageOf(error), error?.name);
        });
        return this._ready;
    }
    /**
     * Release the access handle and detach every listener, keeping the observed
     * permission state. `connected` goes to `false` and `devices` to `[]`, both
     * published. A later `request()` re-acquires; `observe()` does not by itself.
     */
    close() {
        // Before the events: a request() inside one of them is remembered.
        this._grantedSysex = null;
        this._release();
    }
    /**
     * Send a raw MIDI message to the selected output port (or the first available
     * one). No-op when no output is reachable; a failing `send()` surfaces on
     * `error` rather than throwing.
     *
     * Positional arguments pass through verbatim from command-token
     * (docs/spec-proposal-command-token-arguments.md).
     */
    send(data, timestamp) {
        const port = this._resolveOutput();
        if (!port)
            return;
        try {
            port.send(data, timestamp);
        }
        catch (error) {
            this._setError(this._messageOf(error), "send");
        }
    }
    /**
     * Detach everything. Headless callers own this lifecycle themselves: without
     * it the live `onmidimessage` handlers keep this instance reachable for as
     * long as the ports are alive.
     */
    dispose() {
        // Unlike close(), keeps what the last request() acquired: a later observe()
        // acquires it again when its permission is still granted.
        //
        // The listener goes before the events: a request() inside one of them watches
        // the permission again.
        if (this._permissionStatus) {
            this._permissionStatus.removeEventListener("change", this._onPermissionChange);
            this._permissionStatus = null;
        }
        this._release();
    }
    // --- Internal: access ---
    // A disconnect publishes what it changes (timing-and-firing-contract §22).
    // Without the access the ports are no longer tracked, so `devices` is emptied
    // with its event: a page put back must not list a keyboard it cannot hear.
    _release() {
        this._gen++;
        this._unhookInputs();
        if (this._access) {
            this._access.onstatechange = null;
            this._access = null;
        }
        // No access is held whatever a listener of the first event calls: a request()
        // is answered later.
        this._setConnected(false);
        this._setDevices([]);
    }
    // observe() after dispose(): request again only when the permission for the
    // sysex asked now is granted, so no prompt can appear. A request(), close()
    // or dispose() while the answer is pending takes the decision (_gen).
    //
    // Where the browser answers, its answer decides, and one that is not
    // `granted` is published: the element learned that the grant went away (a
    // page reading `granted` with `connected: false` could not tell it must ask
    // again). Where it does not, the outcome last inferred from request() stands,
    // and only for the sysex it was inferred at (a sysex grant is a separate
    // permission); nothing new is known, so nothing is published.
    _reacquire() {
        const gen = this._gen;
        const sysex = this._options.sysex === true;
        return this._queryPermission(sysex).then((answer) => {
            if (gen !== this._gen)
                return;
            if (answer === null) {
                if (this._permission === "granted" && this._grantedSysex === sysex)
                    return this.request();
                return;
            }
            if (answer === "granted")
                return this.request();
            this._setPermission(answer);
        });
    }
    // The Permissions API's answer for midi at this sysex; null where the browser
    // gives none (no Permissions API, or the descriptor is not understood).
    _queryPermission(sysex) {
        // Only reached after _resolveApi() found navigator.requestMIDIAccess.
        const permissions = globalThis.navigator.permissions;
        if (!permissions || typeof permissions.query !== "function")
            return Promise.resolve(null);
        return permissions.query({ name: "midi", sysex }).then((status) => status.state, () => null);
    }
    // --- Internal: API resolution ---
    // Resolved at call time, never cached: keeps the unsupported branch honest and
    // lets tests swap the global (async-io-node-guidelines.md §3.7). Read off
    // globalThis rather than the bare identifier so an SSR/worker context with no
    // navigator at all takes the same "unsupported" path as Safari.
    _resolveApi() {
        const nav = globalThis.navigator;
        if (!nav || typeof nav.requestMIDIAccess !== "function")
            return null;
        return (options) => nav.requestMIDIAccess(options);
    }
    _messageOf(error) {
        return typeof error?.message === "string" && error.message !== "" ? error.message : "MIDI error";
    }
    // --- Internal: permission monitoring ---
    // Optional extra: browsers that answer query({name:"midi"}) let a grant flipped
    // in site settings flow into the declarative state without a re-request. Where
    // the descriptor is rejected we simply keep inferring from request() outcomes.
    _probePermission() {
        if (this._permissionStatus)
            return;
        // Only ever reached after _resolveApi() found navigator.requestMIDIAccess,
        // so navigator itself is known to exist here.
        const permissions = globalThis.navigator.permissions;
        if (!permissions || typeof permissions.query !== "function")
            return;
        const gen = this._gen;
        permissions.query({ name: "midi", sysex: this._options.sysex === true }).then((status) => {
            if (gen !== this._gen)
                return;
            this._permissionStatus = status;
            // Before the event: a dispose() inside it takes the listener off.
            status.addEventListener("change", this._onPermissionChange);
            this._setPermission(status.state);
        }, () => { });
    }
    _onPermissionChange = (event) => {
        this._setPermission(event.target.state);
    };
    // --- Internal: ports ---
    _matches(port, selector) {
        if (port.id === selector)
            return true;
        const name = port.name ?? "";
        return name.toLowerCase().startsWith(selector.toLowerCase());
    }
    // Takes the access explicitly rather than reading the field: every call site
    // already holds a non-null handle, and a defensive re-check here would be a
    // branch no test could ever reach.
    _selectedInputs(access) {
        const all = [...access.inputs.values()];
        const selector = this._options.input;
        // No selector means "whatever is plugged in" — the expectation for MIDI is
        // that a controller just works, not that the page names it first.
        if (selector === undefined || selector === null || selector === "")
            return all;
        return all.filter((port) => this._matches(port, selector));
    }
    _resolveOutput() {
        if (!this._access)
            return null;
        const all = [...this._access.outputs.values()];
        const selector = this._options.output;
        if (selector === undefined || selector === null || selector === "")
            return all[0] ?? null;
        return all.find((port) => this._matches(port, selector)) ?? null;
    }
    _hookInputs(access) {
        const wanted = new Set(this._selectedInputs(access));
        for (const port of this._hookedInputs) {
            if (!wanted.has(port)) {
                port.onmidimessage = null;
                this._hookedInputs.delete(port);
            }
        }
        for (const port of wanted) {
            if (this._hookedInputs.has(port))
                continue;
            port.onmidimessage = this._onMidiMessage;
            this._hookedInputs.add(port);
        }
    }
    _unhookInputs() {
        for (const port of this._hookedInputs)
            port.onmidimessage = null;
        this._hookedInputs.clear();
    }
    _onStateChange = () => {
        // Port list changed: re-apply selection (a newly plugged input must start
        // delivering) and republish. `onstatechange` is only installed while an
        // access is held and cleared in close(), so the handle is non-null here.
        const access = this._access;
        this._hookInputs(access);
        this._publishDevices(access);
    };
    _onMidiMessage = (event) => {
        const raw = event.data;
        if (!raw)
            return;
        const parsed = parseMessage(raw);
        const channelFilter = this._options.channel;
        if (channelFilter != null && parsed.channel !== null && parsed.channel !== channelFilter)
            return;
        const port = event.target;
        this._publishMessage({
            ...parsed,
            // Fresh copy every time: the platform buffer must never be handed out
            // (producer snapshot contract).
            data: new Uint8Array(raw),
            port: port?.id ?? "",
            portName: port?.name ?? "",
            timestamp: event.timeStamp ?? 0,
        });
    };
    // --- Internal: state setters ---
    // Occurrence, not state: identical payloads are distinct presses, so there is
    // deliberately no same-value guard here.
    _publishMessage(message) {
        this._message = message;
        this._target.dispatchEvent(new CustomEvent("wcs-midi:message", { detail: message, bubbles: true }));
    }
    _publishDevices(access) {
        this._setDevices(this._snapshotDevices(access));
    }
    _setDevices(next) {
        if (this._sameDevices(next))
            return;
        // Fresh array assigned before notifying (producer snapshot contract).
        this._devices = next;
        this._target.dispatchEvent(new CustomEvent("wcs-midi:devices", { detail: next, bubbles: true }));
    }
    _snapshotDevices(access) {
        const collect = (ports, direction) => [...ports.values()].map((port) => ({
            id: port.id,
            name: port.name ?? "",
            manufacturer: port.manufacturer ?? "",
            direction,
            state: port.state === "connected" ? "connected" : "disconnected",
        }));
        return [
            ...collect(access.inputs, "input"),
            ...collect(access.outputs, "output"),
        ];
    }
    // Content comparison, not reference: statechange fires separately for the
    // input and the output side of one physical device, so an unfiltered
    // republish would double-notify on every plug.
    _sameDevices(next) {
        if (next.length !== this._devices.length)
            return false;
        return next.every((device, i) => {
            const prev = this._devices[i];
            return prev.id === device.id && prev.state === device.state
                && prev.direction === device.direction && prev.name === device.name;
        });
    }
    _setConnected(connected) {
        if (this._connected === connected)
            return;
        this._connected = connected;
        this._target.dispatchEvent(new CustomEvent("wcs-midi:statechange", { detail: connected, bubbles: true }));
    }
    _setPermission(permission) {
        if (this._permission === permission)
            return;
        this._permission = permission;
        this._target.dispatchEvent(new CustomEvent("wcs-midi:permission", { detail: permission, bubbles: true }));
    }
    // errorInfo transitions with error (no same-value guard on a failure: a fresh
    // object is built per failure). Both are written before either is told.
    _setError(error, name) {
        const changed = this._error !== error;
        const info = error === null ? null : deriveMidiErrorInfo(name, error);
        if (this._errorInfo === null && info === null)
            return;
        this._error = error;
        this._errorInfo = info;
        if (changed)
            this._target.dispatchEvent(new CustomEvent("wcs-midi:error", { detail: error, bubbles: true }));
        // A listener of that event may have issued the next command: errorInfo is told
        // only while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._errorInfo !== info)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-midi:error-info-changed", { detail: info, bubbles: true }));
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

/**
 * `<wcs-midi>` — declarative Web MIDI input/output.
 *
 * Nothing happens on a first connect: `requestMIDIAccess()` can raise a
 * permission prompt, so access is command-driven (`command.request`). Add the
 * `auto` attribute to opt into requesting as soon as the element connects. An
 * element whose last `request()` got access (and not `close()`d since), taken
 * out and put back (a route left and entered again), requests again by itself,
 * only while the permission is still granted, so no prompt can appear. Where
 * the API is absent, `unsupported` is reported at connect, `auto` or not.
 */
class WcsMidi extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static observedAttributes = ["input", "output", "channel"];
    static wcBindable = {
        ...MidiCore.wcBindable,
        inputs: [
            { name: "input", attribute: "input" },
            { name: "output", attribute: "output" },
            { name: "channel", attribute: "channel" },
            { name: "sysex", attribute: "sysex" },
            { name: "auto", attribute: "auto" },
        ],
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    // connectedCallback が張った connectedCallbackPromise を解く関数。接続時の判断を下す
    // _scheduleRequest のマイクロタスクが（その前に外れたときは disconnectedCallback が）呼ぶ。
    _connectResolve = null;
    // _scheduleRequest のマイクロタスクが待っている間 true
    _requestPending = false;
    // 接続時の判断待ちに close() が呼ばれたら true — その判断は auto でも要求しない
    _autoCancelled = false;
    _internals = null;
    constructor() {
        super();
        this._core = new MidiCore(null, this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-midi:permission": (d) => ({
                granted: d === "granted",
                denied: d === "denied",
                unsupported: d === "unsupported",
            }),
            "wcs-midi:statechange": (d) => ({ connected: d === true }),
            "wcs-midi:error": (d) => ({ error: d !== null }),
        });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- Attribute accessors ---
    // Input setters never let setAttribute stringify null / undefined (an
    // "undefined" input / output would select a port named "undefined", i.e. none),
    // and the booleans do not use toggleAttribute (an `undefined` force flips the
    // attribute): `null` removes the attribute (the default — every port, every
    // channel, off), `undefined` restores the attribute the element started with
    // (wc-bindable producer guidance P1; @wcstack/state, React 19 and a direct
    // assignment deliver it).
    get input() { return this.getAttribute("input") ?? ""; }
    set input(value) { reflectAttribute(this, "input", value); }
    get output() { return this.getAttribute("output") ?? ""; }
    set output(value) { reflectAttribute(this, "output", value); }
    get channel() {
        const raw = this.getAttribute("channel");
        if (raw === null)
            return null;
        const n = Number(raw);
        return Number.isFinite(n) ? n : null;
    }
    set channel(value) {
        reflectAttribute(this, "channel", value);
    }
    get sysex() { return this.hasAttribute("sysex"); }
    set sysex(value) { reflectBooleanAttribute(this, "sysex", value); }
    get auto() { return this.hasAttribute("auto"); }
    set auto(value) { reflectBooleanAttribute(this, "auto", value); }
    // --- Core delegated getters ---
    get message() { return this._core.message; }
    get type() { return this._core.type; }
    get note() { return this._core.note; }
    get velocity() { return this._core.velocity; }
    get control() { return this._core.control; }
    get value() { return this._core.value; }
    get devices() { return this._core.devices; }
    get connected() { return this._core.connected; }
    get permission() { return this._core.permission; }
    get granted() { return this._core.granted; }
    get denied() { return this._core.denied; }
    get unsupported() { return this._core.unsupported; }
    get error() { return this._core.error; }
    get errorInfo() { return this._core.errorInfo; }
    /** Headless escape hatch: the Core backing this element. */
    get core() { return this._core; }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Commands ---
    request() {
        // 要求の sysex は属性が正本。接続時の判断（マイクロタスク）が Core へ渡すより先の
        // request() でも、接続の後に sysex が変わった後でも、いまの属性で要求するよう渡しておく。
        // 判断の前の request() は判断を引き取る — 要求中の Core に observe() は要求を重ねない
        // （timing-and-firing-contract §23.3）
        this._core.setOptions(this._options());
        return this._core.request();
    }
    close() {
        // 接続時の判断待ちなら、その auto の要求を取り消す — 同じタスクの append → close() で、
        // 後のマイクロタスクが要求しないように（判断が同期だった頃は、始めた要求を close() が
        // 捨てていた）。入れ直せば、次の判断は auto に従う。Core の close() は最後の request()
        // が取ったアクセスも忘れるので、入れ直しでも取り直さない（明示の解放）
        if (this._connectResolve !== null)
            this._autoCancelled = true;
        this._core.close();
    }
    send(data, timestamp) { this._core.send(data, timestamp); }
    // --- Internal ---
    _options() {
        return {
            input: this.input,
            output: this.output,
            channel: this.channel,
            sysex: this.sysex,
            auto: this.auto,
        };
    }
    // --- Lifecycle ---
    // 接続時の要求の判断はマイクロタスクで、そのときの auto / sysex（と input / output /
    // channel）で 1 回だけ行う（timing-and-firing-contract §23）。router は遷移で同じノードを
    // 入れ直し、新しいルートの params から state が入力を書くのはマイクロタスク — その場で
    // 判断すると、前の auto / sysex で requestMIDIAccess を起こしていた（docs/seam-apps.md、
    // shift-desk）。判断は Core の observe() が下す: auto なら要求し、auto でなくても、最後の
    // request() でアクセスを取れていた要素は、権限がまだ granted なら取り直す（プロンプトは
    // 出ない。ルートを出て戻った要素が MIDI を失っていた — 音楽室の練習用シンセの継ぎ目アプリ）。
    // API が無ければ auto でなくても unsupported を報告する。
    _scheduleRequest() {
        if (this._requestPending)
            return;
        this._requestPending = true;
        queueMicrotask(() => {
            this._requestPending = false;
            const resolveConnect = this._connectResolve;
            this._connectResolve = null;
            // 判断の前に外れた要素は何もしない（disconnectedCallback が解いて null にした）
            if (resolveConnect === null)
                return;
            const options = this._options();
            // 判断待ちに close() が呼ばれていたら、auto でも要求しない
            if (this._autoCancelled)
                options.auto = false;
            this._autoCancelled = false;
            resolveConnect(this._core.observe(options));
        });
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        // connectedCallbackPromise は接続時の判断（auto なら要求の結果）が済むまでを表す。
        // 判断はマイクロタスクなので、ここで張って _scheduleRequest で解く
        this._connectedCallbackPromise = new Promise((resolve) => {
            this._connectResolve = resolve;
        });
        this._scheduleRequest();
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        // 判断の前に外れたら、張った connectedCallbackPromise をここで解く — 同じタスクで
        // 入れ直されると次の connectedCallback が張り替えるので、待つ側が取り残されないように
        this._connectResolve?.();
        this._connectResolve = null;
        this._autoCancelled = false;
        // connected: false と devices: [] を知らせる（§22）。最後の request() が取ったアクセスは
        // Core が覚えていて、入れ直しの判断が取り直す
        this._core.dispose();
    }
    attributeChangedCallback(_name, oldValue, newValue) {
        if (oldValue === newValue)
            return;
        // Port selection and channel filtering are live: they re-hook the existing
        // access rather than re-requesting it (no second permission prompt). They only
        // record the options and re-hook (no request), so they stay synchronous; the
        // connect-time decision reads them again.
        if (this.isConnected)
            this._core.setOptions(this._options());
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
        [config.tagNames.midi, WcsMidi],
    ]);
}

function bootstrapMidi(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { MIDI_MESSAGE_TYPES, MidiCore, WCS_MIDI_ERROR_CODE, WcsMidi, bootstrapMidi, deriveMidiErrorInfo, getConfig, parseMessage };
//# sourceMappingURL=index.esm.js.map
