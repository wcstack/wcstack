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
    triggerAttribute: "data-clipboardtarget",
    tagNames: {
        clipboard: "wcs-clipboard",
    },
}, "[@wcstack/clipboard] bootstrapClipboard");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/clipboard","version":"5.3.0"};

/**
 * clipboardCapabilities.ts
 *
 * Clipboard node 固有の error code(taxonomy)と derivation。汎用の error info 型は
 * `./platformCapability.js`(/io-core/ から copy-distribution される生成ファイル)から
 * import する。clipboard の read/write は concurrent-independent(競合しない)ため lane
 * は持たず、error taxonomy(errorInfo)のみを採用する。
 */
/** 安定した clipboard error code(taxonomy)。値は公開キーとして固定。 */
const WCS_CLIPBOARD_ERROR_CODE = {
    CapabilityMissing: "capability-missing",
    NotAllowed: "not-allowed",
    ClipboardError: "clipboard-error",
};
/**
 * 正規化済み error(`{ name, message }`)を serializable な error taxonomy に写す。
 * `NotSupportedError`(Clipboard API 不在)→ capability-missing、`NotAllowedError`
 * (permission 拒否、retry では回復しない)→ not-allowed、その他 → clipboard-error。
 */
function deriveClipboardErrorInfo(name, message) {
    if (name === "NotSupportedError") {
        return { code: WCS_CLIPBOARD_ERROR_CODE.CapabilityMissing, phase: "start", recoverable: false, message };
    }
    if (name === "NotAllowedError") {
        return { code: WCS_CLIPBOARD_ERROR_CODE.NotAllowed, phase: "execute", recoverable: false, message };
    }
    return { code: WCS_CLIPBOARD_ERROR_CODE.ClipboardError, phase: "execute", recoverable: true, message };
}

/**
 * Headless clipboard primitive. A thin, framework-agnostic wrapper around the
 * Clipboard API exposed through the wc-bindable protocol.
 *
 * It has two surfaces, mirroring the two distinct shapes of clipboard access:
 * - **commands** — `writeText()` / `write()` push to the clipboard;
 *   `readText()` / `read()` pull from it. These are the `state → element`
 *   (command-token) and `element → state` (read result) paths. All four are
 *   async and never reject: failures surface through the `error` property so
 *   they flow into the declarative state, symmetrical with FetchCore /
 *   GeolocationCore.
 * - **monitor** — `startMonitor()` / `stopMonitor()` subscribe to the document's
 *   `copy` / `cut` / `paste` events and republish them as the `copied` / `cut` /
 *   `pasted` properties (like TimerCore's continuous `start()` / `stop()`),
 *   toggling the `monitoring` flag. This is the event-token showcase: a user
 *   paste flows element → state declaratively.
 *
 * Clipboard also has permission gates, like GeolocationCore but doubled: read
 * and write are separate permissions (`clipboard-read` / `clipboard-write`).
 * `readPermission` / `writePermission` reflect `navigator.permissions.query`
 * (`prompt` / `granted` / `denied`, or `unsupported`) and track their live
 * `change` events.
 */
class ClipboardCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "text", event: "wcs-clipboard:read", semantics: "event", getter: (e) => e.detail.text },
            { name: "items", event: "wcs-clipboard:read", semantics: "event", getter: (e) => e.detail.items },
            { name: "loading", event: "wcs-clipboard:loading-changed", semantics: "state" },
            { name: "error", event: "wcs-clipboard:error", semantics: "state" },
            { name: "readPermission", event: "wcs-clipboard:read-permission-changed", semantics: "state" },
            { name: "writePermission", event: "wcs-clipboard:write-permission-changed", semantics: "state" },
            { name: "monitoring", event: "wcs-clipboard:monitoring-changed", semantics: "state" },
            // Serializable failure taxonomy (stable code / phase / recoverable), or null.
            // Additive bindable output derived from the normalized `error` (`name` →
            // capability-missing / not-allowed / clipboard-error); the existing `error`
            // property/event are unchanged. Fires `wcs-clipboard:error-info-changed`.
            { name: "errorInfo", event: "wcs-clipboard:error-info-changed", semantics: "state" },
            { name: "copied", event: "wcs-clipboard:copied", semantics: "event", getter: (e) => e.detail },
            { name: "cut", event: "wcs-clipboard:cut", semantics: "event", getter: (e) => e.detail },
            { name: "pasted", event: "wcs-clipboard:pasted", semantics: "event", getter: (e) => e.detail },
        ],
        commands: [
            { name: "writeText", async: true },
            { name: "write", async: true },
            { name: "readText", async: true },
            { name: "read", async: true },
            { name: "startMonitor" },
            { name: "stopMonitor" },
        ],
    };
    _target;
    _text = null;
    _items = null;
    _loading = false;
    _error = null;
    _errorInfo = null;
    _readPermission = "prompt";
    _writePermission = "prompt";
    _monitoring = false;
    _copied = null;
    _cut = null;
    _pasted = null;
    // Live PermissionStatus handles (when the Permissions API is available), kept
    // so the `change` listeners can be removed on dispose(). Read and write are
    // separate permissions, hence two handles.
    _readStatus = null;
    _writeStatus = null;
    // True once a permission subscription has been (or is being) established, and
    // reset by dispose(). Guards reinitPermission() so the first connect after
    // construction does not double-subscribe, while a reconnect after dispose()
    // does re-subscribe. (Mirrors GeolocationCore.)
    _permissionSubscribed = false;
    // Monotonic id of the current permission query round. Bumped by every
    // _initPermissions() and by dispose(). Each in-flight query captures it and,
    // on resolve, bails unless it is still current — so a query superseded by a
    // rapid (synchronous) disconnect→reconnect, or one that resolves after
    // dispose(), never attaches a listener.
    _permGen = 0;
    // Monotonic id of the current async acquisition lifecycle (read/write),
    // bumped only by dispose(). Each command captures it at start; the resolution
    // bails (no setters) if it is stale, so an op that settles after the element
    // was disconnected does not dispatch wcs-clipboard:* on a torn-down element.
    // The Clipboard API has no AbortController, so a generation guard is the only
    // way to neutralize an in-flight op.
    _acqGen = 0;
    // Reads and writes may overlap (docs/async-execution-model.md §5): `loading` is true
    // while any is running.
    _running = 0;
    // Bumped by every _setError(), a clear of an already-null error included: a failure
    // about to be told after another event sees whether a listener of that event issued a
    // command that wrote the error since.
    _errorSeq = 0;
    // SSR (§3.8): resolves once the first permission probe settles, so the state
    // binder can await a real snapshot before reading. Set by _initPermissions();
    // Promise.resolve() when the Permissions API is unsupported (no async probe).
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
        // Probe the permission states up front so observers see the real values
        // before the first read, then keep them live.
        this._initPermissions();
    }
    // SSR (§3.8): the first permission probe's settle promise.
    get ready() {
        return this._ready;
    }
    // Lifecycle (§3.5). Clipboard reads/writes are command-driven (they need a
    // user gesture), so observe() establishes no acquisition; it only (re)subscribes
    // to permission `change` events — idempotent while a subscription is live, and
    // reviving it after a dispose() (reconnect/reparent). Returns ready so the Shell
    // can expose it as connectedCallbackPromise.
    observe() {
        this.reinitPermission();
        return this._ready;
    }
    get text() {
        return this._text;
    }
    get items() {
        return this._items;
    }
    get loading() {
        return this._loading;
    }
    get error() {
        return this._error;
    }
    /**
     * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
     * `recoverable`), or null. Exposed as an additive wc-bindable property (event
     * `wcs-clipboard:error-info-changed`), derived from the normalized `error`; the
     * existing `error` property/event are unchanged.
     */
    get errorInfo() {
        return this._errorInfo;
    }
    get readPermission() {
        return this._readPermission;
    }
    get writePermission() {
        return this._writePermission;
    }
    get monitoring() {
        return this._monitoring;
    }
    get copied() {
        return this._copied;
    }
    get cut() {
        return this._cut;
    }
    get pasted() {
        return this._pasted;
    }
    // --- State setters with event dispatch ---
    // Deliberately NO same-value guard (unlike error/loading/permission/monitoring).
    // A read is a result event, not idempotent state: reading the same text twice is
    // two distinct user/command actions and must re-fire wcs-clipboard:read each time
    // so a `text:`/`items:` binding and command-result consumers see every read.
    _setRead(detail) {
        this._text = detail.text;
        this._items = detail.items;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:read", {
            detail,
            bubbles: true,
        }));
    }
    _setLoading(loading) {
        if (this._loading === loading)
            return;
        this._loading = loading;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:loading-changed", {
            detail: loading,
            bubbles: true,
        }));
    }
    _setError(error) {
        // Same-value guard. `error` has no derived state, so suppressing redundant
        // null→null dispatches (e.g. a successful op clearing an already-null error)
        // avoids spurious events. Reference identity is sufficient: each failure
        // builds a fresh object, and the clear path always passes the literal null.
        this._errorSeq++;
        if (this._error === error)
            return;
        this._error = error;
        // Keep the additive `errorInfo` taxonomy in sync with `error`: derive it from
        // the normalized error (or null on clear). Fires before the `error` event so an
        // observer binding both sees the classification first, mirroring the io-node
        // family. No lane here — clipboard's read/write ops don't compete.
        this._commitErrorInfo(error === null ? null : deriveClipboardErrorInfo(error.name, error.message));
        // A listener of that event may have issued the next command: `error` is told only
        // while it is still the element's (async-io-node-guidelines.md §3.3).
        if (this._error !== error)
            return;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:error", {
            detail: error,
            bubbles: true,
        }));
    }
    // Called only from _setError (which already same-value-guards on the error
    // reference), so errorInfo transitions exactly when error does — no separate
    // guard needed here.
    _commitErrorInfo(info) {
        this._errorInfo = info;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:error-info-changed", {
            detail: info,
            bubbles: true,
        }));
    }
    _setReadPermission(permission) {
        if (this._readPermission === permission)
            return;
        this._readPermission = permission;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:read-permission-changed", {
            detail: permission,
            bubbles: true,
        }));
    }
    _setWritePermission(permission) {
        if (this._writePermission === permission)
            return;
        this._writePermission = permission;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:write-permission-changed", {
            detail: permission,
            bubbles: true,
        }));
    }
    _setMonitoring(monitoring) {
        if (this._monitoring === monitoring)
            return;
        this._monitoring = monitoring;
        this._tellMonitoring(monitoring);
    }
    _tellMonitoring(monitoring) {
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:monitoring-changed", {
            detail: monitoring,
            bubbles: true,
        }));
    }
    // Deliberately NO same-value guard on the copied/cut/pasted setters (unlike
    // error/loading/permission/monitoring above). These are events, not state:
    // copying the same text twice is two distinct user actions and must re-fire
    // both times so an event-token subscriber (`eventToken.pasted: ...`) sees each
    // occurrence. Do not add a `===` guard here.
    _setCopied(text) {
        this._copied = text;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:copied", {
            detail: text,
            bubbles: true,
        }));
    }
    _setCut(text) {
        this._cut = text;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:cut", {
            detail: text,
            bubbles: true,
        }));
    }
    _setPasted(text) {
        this._pasted = text;
        this._target.dispatchEvent(new CustomEvent("wcs-clipboard:pasted", {
            detail: text,
            bubbles: true,
        }));
    }
    // --- Public API: write ---
    /**
     * Write plain text to the clipboard. Resolves once the write settles or fails
     * — never rejects: failures surface through `error`. Requires transient
     * activation (a user gesture), so call from a click handler / command-token.
     */
    writeText(text) {
        return this._runWrite(() => navigator.clipboard.writeText(text));
    }
    /**
     * Write rich `ClipboardItem`s (images, HTML, multiple MIME types) to the
     * clipboard. Resolves once the write settles or fails — never rejects.
     */
    write(items) {
        return this._runWrite(() => navigator.clipboard.write(items));
    }
    // --- Public API: read ---
    /**
     * Read plain text from the clipboard, publishing it via `text` and the
     * `wcs-clipboard:read` event. Resolves once the read settles or fails — never
     * rejects. Requires focus + read permission.
     */
    readText() {
        return this._runRead(async () => {
            const text = await navigator.clipboard.readText();
            return { text, items: null };
        });
    }
    /**
     * Read rich `ClipboardItem`s from the clipboard, eagerly resolving every
     * representation to a `Blob`. A `text/plain` representation is also surfaced
     * via `text`. Resolves once the read settles or fails — never rejects.
     */
    read() {
        return this._runRead(async () => {
            const items = await navigator.clipboard.read();
            return this._normalizeItems(items);
        });
    }
    // --- Public API: monitor ---
    /**
     * Begin monitoring document `copy` / `cut` / `paste` events, republishing
     * them as the `copied` / `cut` / `pasted` properties. Idempotent while already
     * monitoring (mirrors GeolocationCore.watch()).
     */
    startMonitor() {
        if (this._monitoring)
            return;
        // §4 deviation: document-scoped Web API; no element-free alternative.
        // copy/cut/paste fire on `document`, so monitoring necessarily listens there
        // rather than on a Core-owned element. Registered as an allowed deviation.
        document.addEventListener("copy", this._onCopy);
        document.addEventListener("cut", this._onCut);
        document.addEventListener("paste", this._onPaste);
        // Subscribed before the event: a listener that stops there takes these off too.
        this._setMonitoring(true);
    }
    stopMonitor() {
        this._removeMonitorListeners();
        this._setMonitoring(false);
    }
    // --- Permission lifecycle ---
    /**
     * Re-establish the permission `change` subscriptions after a dispose() — e.g.
     * the Shell element was disconnected and then reconnected (reparented). No-op
     * while a subscription is already live, so the first connect after
     * construction does not double-subscribe.
     */
    reinitPermission() {
        if (!this._permissionSubscribed) {
            this._initPermissions();
        }
    }
    /**
     * Detach the live permission `change` listeners and any monitor listeners, and
     * neutralize in-flight async ops. Call from the Shell's `disconnectedCallback`
     * so a removed element does not leak subscriptions or dispatch on a torn-down
     * element. A later reconnect can re-subscribe via reinitPermission().
     */
    dispose() {
        this._permissionSubscribed = false;
        // Invalidate any in-flight permission query so its .then() bails instead of
        // attaching a listener after teardown.
        this._permGen++;
        // Invalidate any in-flight read/write so its resolution bails instead of
        // dispatching on a disconnected element.
        this._acqGen++;
        this._running = 0;
        if (this._readStatus) {
            this._readStatus.removeEventListener("change", this._onReadChange);
            this._readStatus = null;
        }
        if (this._writeStatus) {
            this._writeStatus.removeEventListener("change", this._onWriteChange);
            this._writeStatus = null;
        }
        // The Shell calls stopMonitor() before dispose(); a direct headless dispose() tears
        // the monitor down here. Written before the events: a listener that starts
        // monitoring there does so on a Core that monitors nothing.
        const monitoring = this._monitoring;
        this._removeMonitorListeners();
        this._monitoring = false;
        // Clear loading, with its event (timing-and-firing-contract §22): the bailed
        // resolution will not clear it, and a route the element leaves keeps its nodes —
        // bindings included — for the next entry, so a reset nobody heard would leave the
        // page showing an operation that is gone. Clearing it also keeps the loading=true
        // edge of the next op after a reconnect.
        this._setLoading(false);
        if (monitoring && !this._monitoring)
            this._tellMonitoring(false);
    }
    // --- Internal: write/read runners ---
    _runWrite(op) {
        return this._runOp(async () => {
            await op();
            return null;
        });
    }
    _runRead(op) {
        return this._runOp(op);
    }
    /**
     * Shared async-op lifecycle for read/write: capability check, loading toggle,
     * generation guard, never-reject error handling. When `op` returns a read
     * detail it is published; when it returns null (a write) nothing is published.
     * Operations may overlap: `loading` stays true until the last of them has ended,
     * and the outputs are what arrived last.
     */
    async _runOp(op) {
        if (!this._hasClipboard()) {
            this._setError(this._unsupportedError());
            return;
        }
        const gen = this._acqGen;
        this._running++;
        this._setLoading(true);
        this._setError(null);
        // A listener of those events disposed: the clipboard is not touched any more.
        if (gen !== this._acqGen)
            return;
        try {
            const detail = await op();
            // Stale: the element was disposed (disconnected) while this op was in
            // flight. Drop it so a torn-down element never dispatches wcs-clipboard:*.
            if (gen !== this._acqGen)
                return;
            this._running--;
            this._setLoading(this._running > 0);
            // A success clears the failure of an operation that ended before it.
            this._setError(null);
            if (detail && gen === this._acqGen)
                this._setRead(detail);
        }
        catch (err) {
            if (gen !== this._acqGen)
                return;
            this._running--;
            const seq = this._errorSeq;
            this._setLoading(this._running > 0);
            // A listener of that event may have disposed, or issued the next command, which
            // cleared the error: this failure is no longer the element's.
            if (gen === this._acqGen && seq === this._errorSeq)
                this._setError(this._normalizeError(err));
        }
    }
    // --- Internal: monitor handlers ---
    // During a `copy` / `cut` event the clipboard payload is not yet readable —
    // the browser returns an empty string for security reasons — so we report the
    // user's selected text (`document.getSelection().toString()`) instead. A page
    // that overrides the payload with a custom handler via clipboardData.setData()
    // is therefore NOT reflected here. (See README "copy / cut text comes from the
    // selection".) `paste` differs: clipboardData is readable, so _onPaste reads it.
    _onCopy = () => {
        this._setCopied(this._selectionText());
    };
    _onCut = () => {
        this._setCut(this._selectionText());
    };
    _onPaste = (event) => {
        const data = event.clipboardData;
        const text = data ? data.getData("text/plain") : "";
        this._setPasted(text);
    };
    _removeMonitorListeners() {
        // §4 deviation: document-scoped Web API; no element-free alternative.
        document.removeEventListener("copy", this._onCopy);
        document.removeEventListener("cut", this._onCut);
        document.removeEventListener("paste", this._onPaste);
    }
    _selectionText() {
        // §4 deviation: document-scoped Web API; no element-free alternative.
        const selection = document.getSelection();
        return selection ? selection.toString() : "";
    }
    // --- Internal: permission ---
    _initPermissions() {
        // The Permissions API is optional. When absent (or it rejects, e.g. Firefox
        // does not expose the clipboard permission names), report "unsupported" and
        // leave reads/writes to fail loudly via the error property if attempted.
        // Note: we deliberately do NOT set _permissionSubscribed here — there is no
        // live subscription to tear down, so reinitPermission() re-runs this branch
        // on every reconnect. That is harmless: the same-value guard in
        // _setReadPermission/_setWritePermission swallows the redundant
        // unsupported→unsupported dispatch. (Mirrors GeolocationCore.)
        if (typeof navigator === "undefined" || !navigator.permissions || typeof navigator.permissions.query !== "function") {
            this._setReadPermission("unsupported");
            this._setWritePermission("unsupported");
            // No async probe: readiness is immediate (§3.8).
            this._ready = Promise.resolve();
            return;
        }
        this._permissionSubscribed = true;
        const gen = ++this._permGen;
        const readProbe = this._queryPermission("clipboard-read", gen, (s) => { this._readStatus = s; }, (state) => this._setReadPermission(state), this._onReadChange);
        const writeProbe = this._queryPermission("clipboard-write", gen, (s) => { this._writeStatus = s; }, (state) => this._setWritePermission(state), this._onWriteChange);
        // SSR (§3.8): ready resolves once both initial permission probes settle.
        this._ready = Promise.all([readProbe, writeProbe]).then(() => undefined);
    }
    _queryPermission(name, gen, assignStatus, setState, onChange) {
        return navigator.permissions.query({ name: name }).then((status) => {
            // Stale resolution: this query was superseded (rapid reconnect) or the
            // element was disposed while it was in flight. Drop it so only the
            // current subscription attaches a listener.
            if (gen !== this._permGen)
                return;
            assignStatus(status);
            // Subscribed before the event: a listener that disposes there takes this off too.
            status.addEventListener("change", onChange);
            setState(status.state);
        }, () => {
            if (gen !== this._permGen)
                return;
            setState("unsupported");
        });
    }
    _onReadChange = (event) => {
        const status = event.target;
        this._setReadPermission(status.state);
    };
    _onWriteChange = (event) => {
        const status = event.target;
        this._setWritePermission(status.state);
    };
    // --- Internal: normalization ---
    _hasClipboard() {
        return typeof navigator !== "undefined" && !!navigator.clipboard;
    }
    async _normalizeItems(items) {
        // Resolve every representation of every item in parallel. getType() calls are
        // independent, so awaiting them serially only adds latency. The trade-off is
        // intentional and unchanged from the serial version: if any getType() rejects
        // the whole read errors (no partial success), consistent with the never-reject
        // design where a failed op surfaces a single `error` rather than a half-filled
        // snapshot. Order is preserved so the `text` pick below stays deterministic.
        const resolved = await Promise.all(items.map((item) => Promise.all(item.types.map((type) => item.getType(type))).then((blobs) => ({ item, blobs }))));
        const normalized = [];
        let text = null;
        for (const { item, blobs } of resolved) {
            const data = {};
            item.types.forEach((type, i) => {
                data[type] = blobs[i];
            });
            // Surface the first text/plain representation through `text` for the
            // common "read whatever text is there" case (first item, first match).
            if (text === null) {
                const i = item.types.indexOf("text/plain");
                if (i !== -1) {
                    text = await blobs[i].text();
                }
            }
            normalized.push({ types: [...item.types], data });
        }
        return { text, items: normalized };
    }
    _normalizeError(err) {
        if (err instanceof Error) {
            // DOMException is an Error subclass; its `name` (NotAllowedError, etc.) is
            // the meaningful discriminator for consumers switching on failure kind.
            return { name: err.name, message: err.message };
        }
        return { name: "Error", message: String(err) };
    }
    _unsupportedError() {
        return {
            name: "NotSupportedError",
            message: "Clipboard API is not available in this environment.",
        };
    }
}

let registered = false;
// Attribute names for the optional copy-on-click DOM trigger (clipboard.js-style
// DX). The element carrying `data-clipboardtarget` points at a <wcs-clipboard>
// by id; the text to copy comes from either a literal `data-clipboard-text` or
// a `data-clipboard-from` CSS selector resolving to a source element.
const TEXT_ATTRIBUTE = "data-clipboard-text";
const FROM_ATTRIBUTE = "data-clipboard-from";
function resolveText(triggerElement) {
    // Literal text wins when present (including an empty string — copying "" is a
    // legitimate request).
    if (triggerElement.hasAttribute(TEXT_ATTRIBUTE)) {
        return triggerElement.getAttribute(TEXT_ATTRIBUTE) ?? "";
    }
    const selector = triggerElement.getAttribute(FROM_ATTRIBUTE);
    if (!selector)
        return null;
    const source = document.querySelector(selector);
    if (!source)
        return null;
    // Read a form control's `value`; fall back to text content. A bare
    // `"value" in source` check is too broad — it also matches <button>,
    // <li value>, <progress>, etc. (which carry an unrelated `value`), copying
    // the wrong thing. Narrow to the text-bearing controls a user actually points
    // `data-clipboard-from` at; everything else falls through to textContent.
    if (source instanceof HTMLInputElement ||
        source instanceof HTMLTextAreaElement ||
        source instanceof HTMLSelectElement) {
        return source.value;
    }
    return source.textContent ?? "";
}
function handleClick(event) {
    const target = event.target;
    if (!(target instanceof Element))
        return;
    const triggerElement = target.closest(`[${config.triggerAttribute}]`);
    if (!triggerElement)
        return;
    const clipboardId = triggerElement.getAttribute(config.triggerAttribute);
    if (!clipboardId)
        return;
    // Resolve the registered constructor at call time instead of importing
    // WcsClipboard as a value (avoids a components ⇄ autoTrigger import cycle:
    // Clipboard.connectedCallback() calls registerAutoTrigger()). instanceof
    // against the customElements registry keeps the same identity guarantee.
    const ClipboardCtor = customElements.get(config.tagNames.clipboard);
    const clipboardElement = document.getElementById(clipboardId);
    if (!ClipboardCtor || !(clipboardElement instanceof ClipboardCtor))
        return;
    const text = resolveText(triggerElement);
    // No resolvable source: leave the click alone (do not preventDefault) so the
    // element's default action is unaffected.
    if (text === null)
        return;
    // Suppress the default action so a copy can run without navigating. Intentional:
    // do not attach data-clipboardtarget to an element whose default action you
    // also want (real <a href> link). See README "Optional DOM Triggering".
    event.preventDefault();
    clipboardElement.writeText(text);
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
 * A boolean attribute, present while `value` is truthy (`null` and `false` remove it);
 * `undefined` restores the attribute the element started with.
 */
function reflectBooleanAttribute(el, name, value) {
    const initial = initialAttribute(el, name);
    writeAttribute(el, name, value === undefined ? initial : value ? "" : null);
}

// Named WcsClipboard (not `Clipboard`) so the class does not shadow the global
// DOM `Clipboard` interface (the type of `navigator.clipboard`), matching the
// <wcs-geo> WcsGeolocation / <wcs-ws> WcsWebSocket convention.
class WcsClipboard extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...ClipboardCore.wcBindable,
        // Shell-level settable surface. `monitor` mirrors its boolean attribute
        // (reflects idempotently), following the <wcs-ws> / <wcs-geo> convention.
        // There is no momentary `trigger` property: writes need an argument (the
        // text/items), so element actions are driven via command-token
        // (`command.writeText: $command.copy`) or the DOM autoTrigger, not a
        // false→true boolean pulse.
        inputs: [
            { name: "monitor", attribute: "monitor" },
        ],
        // Commands are identical to the Core's — no rename is needed because the
        // `monitor` boolean attribute accessor does not collide with the
        // `startMonitor` / `stopMonitor` command names (unlike <wcs-geo>, whose
        // `watch` attribute forced the Core's `watch` command to `watchPosition`).
        commands: ClipboardCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    // _scheduleMonitor のマイクロタスクが待っている間 true
    _monitorPending = false;
    _internals = null;
    constructor() {
        super();
        this._core = new ClipboardCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-clipboard:loading-changed": (d) => ({ loading: d === true }),
            "wcs-clipboard:monitoring-changed": (d) => ({ monitoring: d === true }),
            "wcs-clipboard:error": (d) => ({ error: d != null }),
        });
    }
    // SSR (§4.4): the state binder awaits this before snapshotting, so the first
    // permission probe has settled. Backed by _core.observe() (see connectedCallback).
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
    get monitor() {
        return this.hasAttribute("monitor");
    }
    /**
     * Reflects the `monitor` boolean attribute only — it does NOT start or stop
     * monitoring by itself. The attribute is read at connect time — in the
     * microtask connectedCallback queues, so a write in the same task as the
     * insertion still counts (see _scheduleMonitor); toggling `el.monitor` after
     * that just flips the attribute. To start/stop monitoring imperatively, call
     * `startMonitor()` / `stopMonitor()`.
     *
     * `null` removes the attribute (the default, off); `undefined` restores the
     * attribute the element started with (wc-bindable producer guidance P1;
     * @wcstack/state, React 19 and a direct assignment deliver it).
     */
    set monitor(value) {
        reflectBooleanAttribute(this, "monitor", value);
    }
    // --- Core delegated getters ---
    get text() {
        return this._core.text;
    }
    get items() {
        return this._core.items;
    }
    get loading() {
        return this._core.loading;
    }
    get error() {
        return this._core.error;
    }
    get errorInfo() {
        return this._core.errorInfo;
    }
    get readPermission() {
        return this._core.readPermission;
    }
    get writePermission() {
        return this._core.writePermission;
    }
    get monitoring() {
        return this._core.monitoring;
    }
    get copied() {
        return this._core.copied;
    }
    get cut() {
        return this._core.cut;
    }
    get pasted() {
        return this._core.pasted;
    }
    // --- Commands ---
    writeText(text) {
        return this._core.writeText(text);
    }
    write(items) {
        return this._core.write(items);
    }
    readText() {
        return this._core.readText();
    }
    read() {
        return this._core.read();
    }
    startMonitor() {
        this._core.startMonitor();
    }
    stopMonitor() {
        // 同じタスクで接続の後に止められたら、待っている監視の開始も取り消す
        // （同期で始めていた頃は、start → stop で止まったままだった）
        this._monitorPending = false;
        this._core.stopMonitor();
    }
    // --- Lifecycle ---
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.style.display = "none";
        if (config.autoTrigger) {
            registerAutoTrigger();
        }
        // observe() revives permission tracking after a reconnect (reparenting) —
        // a no-op on the first connect since the constructor already subscribed — and
        // returns the readiness promise exposed as connectedCallbackPromise (§4.4).
        this._connectedCallbackPromise = this._core.observe();
        // Unlike <wcs-geo>, there is no connect-time acquisition: reads require a
        // user gesture, so the only connect-time action is optional monitoring,
        // decided in a microtask (_scheduleMonitor) queued before any caller can await
        // connectedCallbackPromise.
        this._scheduleMonitor();
    }
    // 接続時の監視の判断はマイクロタスクで、そのときの monitor で 1 回だけ行う
    // （timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、新しいルートの
    // params から state が入力を書くのはマイクロタスク — その場で判断すると、前の monitor で
    // 監視を始めて（または始めずに）いた（docs/seam-apps.md、shift-desk）。その時点で外れて
    // いれば何もしない。
    _scheduleMonitor() {
        if (this._monitorPending)
            return;
        this._monitorPending = true;
        queueMicrotask(() => {
            // stopMonitor() が取り消した（そのあと同じタスクで積み直されたら、それが判断する）
            if (!this._monitorPending)
                return;
            this._monitorPending = false;
            if (this.isConnected && this.monitor) {
                this._core.startMonitor();
            }
        });
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._core.stopMonitor();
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
        [config.tagNames.clipboard, WcsClipboard],
    ]);
}

function bootstrapClipboard(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { ClipboardCore, WCS_CLIPBOARD_ERROR_CODE, WcsClipboard, bootstrapClipboard, getConfig };
//# sourceMappingURL=index.esm.js.map
