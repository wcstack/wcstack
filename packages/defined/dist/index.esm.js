const _config = {
    tagNames: {
        defined: "wcs-defined",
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
// NOTE: arrays are intentionally NOT special-cased. The config shape is fixed and
// array-free (`{ tagNames: { defined: string } }`), so an array branch would be
// dead code that the 100% coverage gate could never exercise. If a future config
// field becomes an array, add `Array.isArray(obj)` handling here (and a test).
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
// Two views of the SAME `_config` object, by design:
//  - `config` (live, internal): bootstrapDefined reads the current tag name at
//    registration time, after any setConfig() override. Not exported.
//  - `getConfig()` (frozen, public): hands callers a deep-frozen snapshot they
//    cannot mutate; the cache is invalidated by setConfig() so the next read
//    re-freezes the updated values. There is no divergence — both project the
//    same underlying `_config`.
const config = _config;
function getConfig() {
    if (!frozenConfig) {
        frozenConfig = deepFreeze(deepClone(_config));
    }
    return frozenConfig;
}
/** A misspelt option would otherwise do nothing: `bootstrapDefined` refuses it. */
function invalid(key) {
    throw new Error(`[@wcstack/defined] bootstrapDefined: "${key}" is not one of its options, or not of the option's type.`);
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

var pkg = {"name":"@wcstack/defined","version":"4.37.1"};

function toAdapter(registry) {
    if (typeof registry !== "object" || registry === null)
        return null;
    const candidate = registry;
    if (typeof candidate.get !== "function" || typeof candidate.whenDefined !== "function") {
        return null;
    }
    return candidate;
}
/**
 * Resolve the registry that governs `owner`.
 *
 * With scoped custom element registries a tag name only means something
 * relative to a tree, so the gate has to watch the registry its own subtree
 * resolves against -- watching the global one would report a tag as defined
 * that nothing in this tree can ever use. Nodes on platforms without scoped
 * registries report `undefined` and fall back to the global registry.
 */
function getCustomElementRegistry(owner = null) {
    if (owner !== null && typeof owner !== "undefined") {
        const scoped = owner.customElementRegistry;
        if (scoped === null)
            return null;
        if (typeof scoped !== "undefined")
            return toAdapter(scoped);
    }
    return toAdapter(globalThis.customElements);
}

/**
 * Headless custom-element readiness primitive. A thin, framework-agnostic wrapper
 * around `customElements.whenDefined()` exposed through the wc-bindable protocol.
 *
 * Like `@wcstack/permission`, this is a **one-way element → state monitor** with
 * **no commands** (event-token only): there is no imperative action to "define" a
 * tag, only observation of when registration completes. Unlike permission, the
 * underlying signal is **monotonic** — once a tag is defined it never reverts — so
 * the state machine is terminal: it settles once every tag resolves, or once the
 * optional `timeout` elapses.
 *
 * The differentiator from CSS `:not(:defined)` is **timeout-based failure
 * detection**. An autoloader-imported component whose module fails to load leaves
 * `whenDefined` pending forever; CSS can only keep hiding it. Here, the `timeout`
 * moves still-pending tags into `missing`, so a load failure becomes observable
 * state (`missing.length > 0`) that can drive a fallback UI.
 *
 * Six observable properties are all derived from a single `wcs-defined:change`
 * event whose `detail` is the full {@link DefinedSnapshot} (mirroring how
 * PermissionCore exposes granted/denied/… from one event). At every dispatch the
 * invariant `total === count + pending.length + missing.length` holds; `pending`
 * and `missing` partition the not-yet-defined tags, split by the timeout.
 */
class DefinedCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "defined", event: "wcs-defined:change", semantics: "state", getter: (e) => e.detail.defined },
            { name: "pending", event: "wcs-defined:change", semantics: "state", getter: (e) => e.detail.pending },
            { name: "missing", event: "wcs-defined:change", semantics: "state", getter: (e) => e.detail.missing },
            { name: "count", event: "wcs-defined:change", semantics: "state", getter: (e) => e.detail.count },
            { name: "total", event: "wcs-defined:change", semantics: "state", getter: (e) => e.detail.total },
            { name: "error", event: "wcs-defined:change", semantics: "state", getter: (e) => e.detail.error },
        ],
        // No commands: whenDefined is a pure observer (read-only). See class docs.
        commands: [],
    };
    _target;
    _defined = false;
    _pending = [];
    _missing = [];
    _count = 0;
    _total = 0;
    _error = null;
    _mode = "all";
    // Active timeout handle (when `timeout > 0`), kept so dispose() can clear it.
    _timeoutId = null;
    // True once a watch has been established, reset by dispose(). Guards observe()
    // so a reconnect re-inits while a redundant observe() on a live watch does not.
    _subscribed = false;
    // Monotonic id of the current watch. Bumped by every _init() and by dispose().
    // Each in-flight whenDefined()/timeout callback captures the id and bails unless
    // it is still current — so a callback that settles after a dispose(), or after a
    // rapid disconnect→reconnect, never mutates the live state.
    _gen = 0;
    // JSON of the last snapshot actually dispatched, for the same-value guard.
    // Deliberately NOT reset by _init(), so a dispose()→observe() that reproduces an
    // identical state suppresses a redundant re-dispatch.
    _publishedKey = null;
    // Resolves once the current watch settles (every tag resolved, or the timeout
    // fired, or the config was empty/invalid). The Shell exposes this as
    // connectedCallbackPromise so SSR can await readiness before snapshotting.
    _ready = Promise.resolve();
    _resolveReady = null;
    /**
     * @param tags     Tag names to watch. If supplied, the watch starts immediately
     *                 (headless ergonomics); omit it and drive the first watch via
     *                 {@link observe} (the Shell does this from connectedCallback).
     * @param mode     Aggregation mode: `"all"` (default) or `"any"`.
     * @param timeoutMs Milliseconds before still-pending tags move to `missing`.
     *                 `0` (default) waits forever. Negative/non-finite are not
     *                 normalized here — pass a sane value (the Shell normalizes).
     * @param target   Optional EventTarget that `wcs-defined:change` is dispatched
     *                 on. Defaults to the Core itself. The Shell passes the custom
     *                 element so events bubble from the DOM node; direct (headless)
     *                 users normally leave it undefined and listen on the Core.
     * @param registry Registry to watch. Omit for the global one; the Shell passes
     *                 the registry its own subtree resolves against, so a scoped
     *                 registry gates on the definitions that tree can actually see.
     *                 An explicit `null` means no registry governs the tags.
     */
    constructor(tags, mode = "all", timeoutMs = 0, target, registry) {
        super();
        this._target = target ?? this;
        // Headless ergonomics: when tags are supplied up front, start watching
        // immediately so observers see real state before the first read. The Shell
        // passes nothing and drives the first watch from connectedCallback via
        // observe(), once the element's attributes resolve.
        if (tags) {
            this._init(tags, mode, timeoutMs, registry);
        }
    }
    get defined() {
        return this._defined;
    }
    // Arrays are returned as copies so external reads cannot mutate internal state.
    get pending() {
        return [...this._pending];
    }
    get missing() {
        return [...this._missing];
    }
    get count() {
        return this._count;
    }
    get total() {
        return this._total;
    }
    get error() {
        return this._error;
    }
    /** Resolves once the current (or initial) watch settles. */
    get ready() {
        return this._ready;
    }
    // --- Public API ---
    /**
     * Start watching `tags` under `mode` with an optional `timeoutMs`. Idempotent
     * while already subscribed — a second call is a no-op that just returns the live
     * `ready`. To switch config mid-life, dispose() first, then observe() again (the
     * Shell does so when tags / mode / timeout change on a connected element). Returns a promise that resolves once the watch settles, for SSR.
     */
    observe(tags, mode, timeoutMs, registry) {
        if (!this._subscribed) {
            this._init(tags, mode, timeoutMs, registry);
        }
        return this._ready;
    }
    /**
     * Stop the current watch: clear the timeout and invalidate any in-flight
     * whenDefined()/timeout callbacks (via the generation counter) so they no longer
     * mutate state. Call from the Shell's `disconnectedCallback`. A later observe()
     * can re-establish the watch. Safe to call when never subscribed.
     */
    dispose() {
        this._subscribed = false;
        this._gen++;
        if (this._timeoutId !== null) {
            clearTimeout(this._timeoutId);
            this._timeoutId = null;
        }
        // Settle a still-pending watch as cancelled, so a consumer awaiting `ready`
        // (or the Shell's connectedCallbackPromise) does not hang forever when the
        // element is disposed before every tag resolved. Resolving an already-settled
        // promise is a no-op; null'ing the resolver makes a later dispose() a safe
        // no-op until the next observe() installs a fresh one.
        this._resolveReady?.();
        this._resolveReady = null;
    }
    // --- Internal ---
    _init(tags, mode, timeoutMs, registryArg) {
        const registry = typeof registryArg === "undefined"
            ? getCustomElementRegistry()
            : registryArg;
        this._mode = mode;
        this._pending = [];
        this._missing = [];
        this._count = 0;
        this._error = null;
        this._total = tags.length;
        this._subscribed = true;
        const gen = ++this._gen;
        this._ready = new Promise((resolve) => {
            this._resolveReady = resolve;
        });
        // Empty config: surface the misconfiguration deterministically and keep
        // `defined` false (do NOT let count===total === 0===0 read as defined).
        if (tags.length === 0) {
            this._error = "no tags specified";
            this._recompute();
            this._publish();
            this._finishIfDone();
            return;
        }
        // No registry governs these tags (a null-registry subtree that was never
        // handed to registry.initialize()). Nothing there can ever be defined, so
        // report them as `missing` right away rather than leaving them pending: with
        // the default `timeout` of 0 nothing would ever move them, and the gate would
        // wedge instead of failing. Terminal from the start, like an empty config.
        if (registry === null) {
            this._appendError("custom element registry unavailable");
            this._missing.push(...tags);
            this._recompute();
            this._publish();
            this._finishIfDone();
            return;
        }
        for (const tag of tags) {
            // Already registered (e.g. the autoloader defined it before connect): count
            // it synchronously, no listener needed.
            if (registry.get(tag)) {
                this._count++;
                continue;
            }
            this._pending.push(tag);
            // Duplicate tags (e.g. ["x-a", "x-a"]) are intentionally NOT de-duplicated:
            // each occurrence gets its own `pending` entry AND its own whenDefined().then,
            // so a single registration fires the handler once per occurrence and each call
            // splices exactly one entry (indexOf finds the first, leaving the rest) and
            // bumps `count` once. total/count/pending therefore stay consistent and the
            // invariant holds for duplicates. (Tested in "重複タグ名".)
            // whenDefined() resolves when the tag is registered. An invalid name is
            // reported as a rejected promise on current (WHATWG) implementations, but as
            // a *synchronous throw* on some legacy/polyfill implementations. Handle both
            // so the class's never-throw guarantee holds regardless of environment — the
            // bad tag surfaces as `error` + `missing` either way.
            try {
                registry.whenDefined(tag).then(() => {
                    if (gen !== this._gen)
                        return;
                    const pi = this._pending.indexOf(tag);
                    if (pi !== -1) {
                        this._pending.splice(pi, 1);
                    }
                    else {
                        // The timeout already moved this tag to `missing`; a late registration
                        // promotes it back into the defined count (decision: missing→count).
                        // Reaching this branch guarantees the tag is in `missing` today (the
                        // timeout is the ONLY path that removes a tag from `pending` without
                        // counting it, and it puts the tag in `missing` — mirror of
                        // _markInvalid's "always in pending" invariant), so indexOf never
                        // returns -1. The `mi !== -1` guard is defensive: a future `tags`
                        // mutation that drains `pending` by another route would otherwise make
                        // splice(-1, 1) silently delete the LAST element of `missing`. The
                        // `mi === -1` (false) branch is unreachable today, hence c8-ignored.
                        const mi = this._missing.indexOf(tag);
                        /* c8 ignore next */
                        if (mi !== -1) {
                            this._missing.splice(mi, 1);
                        }
                    }
                    this._count++;
                    this._recompute();
                    this._publish();
                    this._finishIfDone();
                }, () => {
                    if (gen !== this._gen)
                        return;
                    // Invalid name (async reject path). The rejection runs as a microtask
                    // before any timeout, so the tag is still in `pending` here.
                    this._markInvalid(tag);
                    this._recompute();
                    this._publish();
                    this._finishIfDone();
                });
            }
            catch {
                // Invalid name (synchronous-throw environment). The tag was just pushed to
                // `pending` above; route it through the same missing+error handling. The
                // end-of-loop publish below reflects it, so no per-tag publish is needed.
                this._markInvalid(tag);
            }
        }
        // Armed before the event: a listener that disposes there, or changes what is
        // watched, clears it too (async-io-node-guidelines.md §3.3).
        if (timeoutMs > 0) {
            // No generation guard here: dispose() (the only thing that invalidates this
            // watch) clears this timeout, so a stale-gen callback can never fire. The
            // resolve/reject handlers above DO need the guard — pending promises cannot
            // be cancelled the way a timer can.
            this._timeoutId = setTimeout(() => {
                if (this._pending.length === 0)
                    return;
                this._missing.push(...this._pending);
                this._pending = [];
                this._recompute();
                this._publish();
                this._finishIfDone();
            }, timeoutMs);
        }
        this._recompute();
        this._publish();
        this._finishIfDone();
    }
    // `defined` is the aggregation of `count` against `total` per mode. For `all`,
    // `total > 0` guards the empty config (decision: empty → not defined).
    _recompute() {
        this._defined = this._mode === "any"
            ? this._count >= 1
            : this._total > 0 && this._count === this._total;
    }
    // Record `tag` as undefinable: drop it from `pending` and add it to `missing`
    // with a reason. Shared by the async reject path and the sync-throw fallback.
    // The tag is guaranteed to be in `pending` when this runs — the reject fires
    // before any timeout, and the sync path runs in the same iteration that pushed
    // it — so indexOf never returns -1. The `pi !== -1` guard is defensive against a
    // future code path that could drain `pending` first: splice(-1, 1) would
    // otherwise delete the wrong (last) element rather than no-op. The `pi === -1`
    // (false) branch is unreachable today, hence c8-ignored.
    _markInvalid(tag) {
        const pi = this._pending.indexOf(tag);
        /* c8 ignore next */
        if (pi !== -1) {
            this._pending.splice(pi, 1);
        }
        this._missing.push(tag);
        this._appendError(`invalid custom element name: ${tag}`);
    }
    _appendError(message) {
        this._error = this._error ? `${this._error}; ${message}` : message;
    }
    _snapshot() {
        return {
            defined: this._defined,
            pending: [...this._pending],
            missing: [...this._missing],
            count: this._count,
            total: this._total,
            error: this._error,
        };
    }
    _publish() {
        const snap = this._snapshot();
        // Same-value guard: suppress a dispatch identical to the last published one.
        // The snapshot has a fixed key order, so its JSON is a stable identity key.
        const key = JSON.stringify(snap);
        if (this._publishedKey === key)
            return;
        this._publishedKey = key;
        this._target.dispatchEvent(new CustomEvent("wcs-defined:change", {
            detail: snap,
            bubbles: true,
        }));
    }
    // Terminal once nothing is pending (all resolved, or the timeout drained them,
    // or the config was empty). Resolving an already-resolved promise is a no-op, so
    // a late promotion after the timeout does not need to re-resolve.
    _finishIfDone() {
        if (this._pending.length === 0) {
            this._resolveReady?.();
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

// Named WcsDefined (not `Defined`) to match the <wcs-permission> / <wcs-geo>
// convention (WcsPermission / WcsGeolocation) and avoid shadowing any global.
class WcsDefined extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...DefinedCore.wcBindable,
        // Shell-level settable surface: what to watch and how. All three reflect
        // idempotently as plain attributes, so a binding system writing through
        // inputs[].attribute is safe.
        inputs: [
            { name: "tags", attribute: "tags" },
            { name: "mode", attribute: "mode" },
            { name: "timeout", attribute: "timeout" },
        ],
        // No commands: read-only monitor (see DefinedCore). whenDefined cannot be
        // triggered imperatively — it only observes.
        commands: [],
    };
    // Created with no tags so the delegated getters work before connect (returning
    // the defaults: defined=false, empty arrays, count/total 0). The actual watch is
    // driven from connectedCallback once the element's attributes resolve
    // (programmatically-created elements have no attributes at construction time).
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    // True between connectedCallback and disconnectedCallback: an attribute change
    // then re-watches. Before that (attributes set at upgrade, and the inputs
    // upgradeProperties replays) the connect-time observe() reads them anyway.
    _watching = false;
    // _scheduleObserve のマイクロタスクが待っている間 true
    _observePending = false;
    // 予約した見張りの connectedCallbackPromise を resolve する関数。マイクロタスクが
    // 見張りを始めると、その settle へつなぐ。外れたら disconnectedCallback が resolve する。
    _resolveWatch = null;
    // tags / mode / timeout are live: binders write the property, which the setter
    // reflects, and a wc-bindable binder (@wcstack/state included) writes it after
    // the element has upgraded and connected.
    static get observedAttributes() { return ["tags", "mode", "timeout"]; }
    constructor() {
        super();
        this._core = new DefinedCore(undefined, "all", 0, this);
        this._internals = this._initInternals();
        this._wireStates({
            "wcs-defined:change": (d) => ({ defined: d?.defined === true, error: d?.error != null }),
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
    get tags() {
        return this.getAttribute("tags") ?? "";
    }
    // The setters write the attribute through reflectAttribute (String(value)), and
    // the matching getter normalizes on read (mode: anything but "any" → "all";
    // tags: parsed/trimmed in _parseTags; timeout: non-negative finite or 0). They
    // never let setAttribute stringify null / undefined ("undefined" would be watched
    // as a tag name): `null` removes the attribute (the default), `undefined` restores
    // the attribute the element started with (wc-bindable producer guidance P1;
    // React 19 and a direct assignment deliver it, @wcstack/state does not).
    set tags(value) {
        reflectAttribute(this, "tags", value);
    }
    get mode() {
        return this.getAttribute("mode") === "any" ? "any" : "all";
    }
    set mode(value) {
        reflectAttribute(this, "mode", value);
    }
    get timeout() {
        // Normalize to a non-negative finite count of ms. `Number("abc")` → NaN and a
        // negative value both collapse to 0 (= "wait forever"), so a malformed or
        // negative `timeout` attribute can never silently become an infinite wait via
        // an unexpected path; 0 is the documented no-limit sentinel.
        const ms = Number(this.getAttribute("timeout"));
        return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    set timeout(value) {
        reflectAttribute(this, "timeout", value);
    }
    // --- Core delegated getters ---
    get defined() {
        return this._core.defined;
    }
    get pending() {
        return this._core.pending;
    }
    get missing() {
        return this._core.missing;
    }
    get count() {
        return this._core.count;
    }
    get total() {
        return this._core.total;
    }
    get error() {
        return this._core.error;
    }
    // wc-bindable connectedCallbackPromise protocol: resolves once the connect-time
    // watch settles, so SSR (@wcstack/server render.ts) waits for readiness before
    // snapshotting the HTML. Mirrors WcsPermission.connectedCallbackPromise.
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Internal ---
    // Parse the comma-separated `tags` attribute into trimmed, non-empty tag names.
    _parseTags() {
        return this.tags.split(",").map((t) => t.trim()).filter((t) => t.length > 0);
    }
    // --- Lifecycle ---
    connectedCallback() {
        // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
        upgradeProperties(this);
        this.style.display = "none";
        // Begin the watch (or revive it after a reconnect) — in the microtask of
        // _scheduleObserve, with the inputs as they are then.
        this._watching = true;
        this._scheduleObserve();
    }
    // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
    // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
    // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._watching = false;
        this._core.dispose();
        // 予約した見張りの promise を resolve する — マイクロタスクより先に外れても、
        // await した側は止まらない（Fetch の connectedCallbackPromise と同じ）。
        this._resolveWatch?.();
        this._resolveWatch = null;
    }
    // A changed tags / mode / timeout on a connected element restarts the watch with
    // the new configuration (the Core re-watches only after a dispose()). The restart
    // goes through the same microtask as the connect-time watch, so several inputs
    // written in one task restart it once.
    attributeChangedCallback(_name, oldValue, newValue) {
        if (!this._watching || oldValue === newValue)
            return;
        this._scheduleObserve();
    }
    // 見張りの開始はマイクロタスクで、そのときの tags / mode / timeout で 1 回だけ行う
    // （timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、新しいルートの
    // params から state が入力を書くのはマイクロタスク — その場で見張ると、前の tags で
    // `wcs-defined:change` を出し、connectedCallbackPromise も前の見張りのものになっていた
    // （docs/seam-apps.md、shift-desk）。判断の前に外れた要素は何もしない。
    //
    // connectedCallbackPromise は予約の時点で差し替える（見張り直しのたびに新しい promise —
    // 以前の同期の _observe() と同じ）。マイクロタスクが始めた見張りが settle すると resolve する。
    _scheduleObserve() {
        if (this._resolveWatch === null) {
            this._connectedCallbackPromise = new Promise((resolve) => {
                this._resolveWatch = resolve;
            });
        }
        if (this._observePending)
            return;
        this._observePending = true;
        queueMicrotask(() => {
            this._observePending = false;
            const resolve = this._resolveWatch;
            this._resolveWatch = null;
            // 外れていれば disconnectedCallback が resolve を済ませている
            if (!this._watching || resolve === null)
                return;
            this._core.dispose();
            // whenDefined failures surface as `missing` / `error` state — never as a
            // throw — so no .catch() is needed. Gate on the registry this element's own
            // subtree resolves against: with a scoped registry the same tag name means a
            // different definition per tree, so watching the global one would report
            // readiness this tree cannot use.
            this._core.observe(this._parseTags(), this.mode, this.timeout, getCustomElementRegistry(this)).then(resolve);
        });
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
        [config.tagNames.defined, WcsDefined],
    ]);
}

function bootstrapDefined(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { DefinedCore, WcsDefined, bootstrapDefined, getConfig };
//# sourceMappingURL=index.esm.js.map
