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
        network: "wcs-network",
    },
}, "[@wcstack/network] bootstrapNetwork");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/network","version":"5.6.0"};

const UNSUPPORTED_SNAPSHOT = Object.freeze({
    effectiveType: null,
    downlink: null,
    rtt: null,
    saveData: null,
    supported: false,
    offline: null,
});
/**
 * Headless Network Information primitive. A thin, framework-agnostic wrapper
 * around `navigator.connection` exposed through the wc-bindable protocol.
 *
 * Unlike most wcstack IO nodes, this Core needs no `_gen` generation guard
 * (§3.4): subscribing/unsubscribing to `navigator.connection`'s `change` event
 * is fully synchronous, so there is no asynchronous probe whose stale
 * resolution could race a dispose() (docs/network-tag-design.md §5).
 *
 * `navigator.connection` is unimplemented in Firefox/Safari — unsupported is
 * the common case here, not an edge case (docs/network-tag-design.md §0). All
 * four data fields collapse to `null` and `supported` to `false` in that case.
 */
class NetworkCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "effectiveType", event: "wcs-network:change", semantics: "state", getter: (e) => e.detail.effectiveType },
            { name: "downlink", event: "wcs-network:change", semantics: "state", getter: (e) => e.detail.downlink },
            { name: "rtt", event: "wcs-network:change", semantics: "state", getter: (e) => e.detail.rtt },
            { name: "saveData", event: "wcs-network:change", semantics: "state", getter: (e) => e.detail.saveData },
            { name: "supported", event: "wcs-network:change", semantics: "state", getter: (e) => e.detail.supported },
            // Offline (docs/seam-apps.md, state-collab-board: a page had to listen on window itself). Not
            // `online`: a data-wcs name starting with `on` is an event binding.
            { name: "offline", event: "wcs-network:change", semantics: "state", getter: (e) => e.detail.offline },
        ],
        // Pure monitor: navigator.connection has no request()/action method to invoke.
        commands: [],
    };
    _target;
    _snapshot = UNSUPPORTED_SNAPSHOT;
    // The live NetworkInformation object the `change` listener is attached to (kept
    // so dispose() can remove it precisely; not read for anything else).
    _connection = null;
    // True once observe() has attached the live listener (or determined there is
    // nothing to attach to). Guards observe() so a redundant call does not
    // re-subscribe; dispose() resets it so a later observe() resumes cleanly.
    _subscribed = false;
    // SSR (§3.8): no asynchronous probe to await — observe() completes
    // synchronously, so readiness is immediate.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    get effectiveType() {
        return this._snapshot.effectiveType;
    }
    get downlink() {
        return this._snapshot.downlink;
    }
    get rtt() {
        return this._snapshot.rtt;
    }
    get saveData() {
        return this._snapshot.saveData;
    }
    get supported() {
        return this._snapshot.supported;
    }
    get offline() {
        return this._snapshot.offline;
    }
    // Lifecycle (§3.5). Idempotent: a second observe() while already subscribed
    // is a no-op (no double listener, no redundant dispatch). Synchronous overall
    // (no probe to await), so the returned promise is only for API uniformity
    // with other IO nodes.
    observe() {
        if (!this._subscribed) {
            this._subscribed = true;
            const api = this._api();
            if (api) {
                this._connection = api;
                api.addEventListener("change", this._onChange);
            }
            this._window()?.addEventListener("online", this._onChange);
            this._window()?.addEventListener("offline", this._onChange);
            this._apply(this._read());
        }
        return this._ready;
    }
    dispose() {
        this._subscribed = false;
        if (this._connection) {
            this._connection.removeEventListener("change", this._onChange);
            this._connection = null;
        }
        this._window()?.removeEventListener("online", this._onChange);
        this._window()?.removeEventListener("offline", this._onChange);
    }
    /** The window the online / offline events fire on (none under SSR). Call-time, as _api(). */
    _window() {
        const w = globalThis.window;
        return typeof w !== "undefined" && typeof w.addEventListener === "function" ? w : undefined;
    }
    // API resolution is call-time, never cached (§3.7): lets tests install/remove
    // navigator.connection freely and lets an unsupported environment be detected
    // correctly on every observe()/reading.
    _api() {
        const nav = globalThis.navigator;
        return typeof nav !== "undefined" && nav.connection ? nav.connection : undefined;
    }
    _read() {
        const c = this._api();
        const nav = globalThis.navigator;
        const offline = typeof nav !== "undefined" && typeof nav.onLine === "boolean" ? !nav.onLine : null;
        if (!c) {
            return offline === null ? UNSUPPORTED_SNAPSHOT : { ...UNSUPPORTED_SNAPSHOT, offline };
        }
        return {
            offline,
            effectiveType: typeof c.effectiveType === "string" ? c.effectiveType : null,
            downlink: typeof c.downlink === "number" ? c.downlink : null,
            rtt: typeof c.rtt === "number" ? c.rtt : null,
            saveData: typeof c.saveData === "boolean" ? c.saveData : null,
            supported: true,
        };
    }
    _onChange = () => {
        this._apply(this._read());
    };
    // Same-value guard (§3.3 MUST): the native `change` event already fires only
    // on a real change, but this Core still verifies field-by-field before
    // dispatching — defense in depth against a browser quirk double-firing
    // `change` with identical values.
    _apply(next) {
        const prev = this._snapshot;
        if (prev.effectiveType === next.effectiveType &&
            prev.downlink === next.downlink &&
            prev.rtt === next.rtt &&
            prev.saveData === next.saveData &&
            prev.supported === next.supported &&
            prev.offline === next.offline) {
            return;
        }
        this._snapshot = next;
        this._target.dispatchEvent(new CustomEvent("wcs-network:change", {
            detail: next,
            // Family-wide MUST (async-io-node-guidelines.md §3.3): the event bubbles
            // from the Shell element so document-level consumers can delegate.
            bubbles: true,
        }));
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

/**
 * `<wcs-network>` — declarative Network Information API monitor.
 *
 * The smallest Shell in the batch (docs/network-tag-design.md §9): no
 * attributes at all. `navigator.connection` is a single global with nothing to
 * configure, unlike target-based nodes (`intersection`/`resize`) or
 * descriptor-based ones (`permission`).
 */
class WcsNetwork extends HTMLElement {
    // SSR (§4.4): observe() completes synchronously, but the Shell still exposes
    // connectedCallbackPromise so SSR (@wcstack/server render.ts) can await it
    // uniformly across all IO nodes before snapshotting the HTML. Mirrors
    // WcsPermission.connectedCallbackPromise.
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...NetworkCore.wcBindable,
        inputs: [],
        // Core の commands をそのまま継承（単一情報源）。permission と同型。
        commands: NetworkCore.wcBindable.commands,
    };
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    constructor() {
        super();
        this._core = new NetworkCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-network:change": (d) => ({
                "save-data": d.saveData === true,
                supported: d.supported === true,
                offline: d.offline === true,
            }),
        });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable (not a bind target); see README "CSS styling with :state()".
    // MUST NOT return the live CustomStateSet (that would let callers write
    // states from outside, defeating the point of :state() being read-only).
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- Core delegated getters ---
    get effectiveType() {
        return this._core.effectiveType;
    }
    get downlink() {
        return this._core.downlink;
    }
    get rtt() {
        return this._core.rtt;
    }
    get saveData() {
        return this._core.saveData;
    }
    get supported() {
        return this._core.supported;
    }
    get offline() {
        return this._core.offline;
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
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
        [config.tagNames.network, WcsNetwork],
    ]);
}

function bootstrapNetwork(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { NetworkCore, WcsNetwork, bootstrapNetwork, getConfig };
//# sourceMappingURL=index.esm.js.map
