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
        intersect: "wcs-intersect",
    },
}, "[@wcstack/intersection] bootstrapIntersection");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/intersection","version":"5.4.0"};

/**
 * Headless visibility primitive. A thin, framework-agnostic wrapper around the
 * IntersectionObserver API exposed through the wc-bindable protocol.
 *
 * Unlike the other @wcstack sensors (geolocation / timer / websocket), the thing
 * being observed is a *DOM element* — so `observe()` takes the target node. The
 * Core stays DOM-resolution-agnostic: it observes whatever element it is handed
 * (the Shell resolves `target` / `root` selectors before calling). It is a
 * read-only producer — element/layout → state only, with no element-bound path.
 *
 * Every observer callback is published via the single `wcs-intersect:change`
 * event; `intersecting` / `ratio` are read from it through getters (mirroring how
 * GeolocationCore exposes latitude/longitude from one `wcs-geo:position` event),
 * so an observer that binds any of them is notified on every change.
 *
 * `visible` is a latch: it flips to `true` the first time the target intersects
 * and stays `true` until `reset()` — ideal for one-way lazy-load bindings
 * (`src@visible`). `observing` reflects whether an observation is currently
 * active (like TimerCore's `running`).
 *
 * Single-target by design: the Shell observes exactly one element, so the state
 * reflects that element. Multi-target observation is intentionally out of scope.
 */
class IntersectionCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "entry", event: "wcs-intersect:change", semantics: "state" },
            { name: "intersecting", event: "wcs-intersect:change", semantics: "state", getter: (e) => e.detail.isIntersecting },
            { name: "ratio", event: "wcs-intersect:change", semantics: "state", getter: (e) => e.detail.intersectionRatio },
            { name: "visible", event: "wcs-intersect:visible-changed", semantics: "state" },
            { name: "observing", event: "wcs-intersect:observing-changed", semantics: "state" },
        ],
        commands: [
            { name: "observe" },
            { name: "reobserve" },
            { name: "unobserve" },
            { name: "disconnect" },
            { name: "reset" },
        ],
    };
    _target;
    // The live observer and the single element it observes. Options are kept so a
    // repeated observe() with identical options is a no-op (avoids the create→
    // observe→disconnect churn an autoloader upgrade can otherwise cause).
    _observer = null;
    _observed = null;
    _options = {};
    _entry = null;
    _visible = false;
    _observing = false;
    // Generation guard (§3.4): bumped on dispose() and on each observe()/reobserve()
    // teardown+rebuild. IntersectionObserver delivers its callback asynchronously off
    // layout, so a callback can fire after the element is disposed or after a rapid
    // disconnect→reconnect rebuilt the observer. Each observer captures the gen live at
    // creation; a callback from a superseded/torn-down observer has a stale gen and
    // MUST NOT write state to a torn-down element. A boolean flag is insufficient
    // (dispose→observe would flip it back and let stale work slip through).
    _gen = 0;
    // SSR (§3.8): IntersectionObserver setup is synchronous (no async probe to await),
    // so readiness is immediate.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    /** Resolves immediately — there is no asynchronous probe to await (§3.8). */
    get ready() {
        return this._ready;
    }
    get entry() {
        return this._entry;
    }
    get intersecting() {
        return this._entry ? this._entry.isIntersecting : false;
    }
    get ratio() {
        return this._entry ? this._entry.intersectionRatio : 0;
    }
    get visible() {
        return this._visible;
    }
    get observing() {
        return this._observing;
    }
    // --- State setters with event dispatch ---
    _setEntry(entry) {
        // No same-value guard: `change` carries event semantics (every callback is a
        // distinct observation) and `intersecting` / `ratio` are derived getters that
        // must re-fire on each entry, mirroring GeolocationCore's `position`.
        this._entry = entry;
        this._target.dispatchEvent(new CustomEvent("wcs-intersect:change", {
            detail: entry,
            bubbles: true,
        }));
    }
    _setVisible(visible) {
        if (this._visible === visible)
            return;
        this._visible = visible;
        this._tellVisible(visible);
    }
    _tellVisible(visible) {
        this._target.dispatchEvent(new CustomEvent("wcs-intersect:visible-changed", {
            detail: visible,
            bubbles: true,
        }));
    }
    _setObserving(observing) {
        if (this._observing === observing)
            return;
        this._observing = observing;
        this._target.dispatchEvent(new CustomEvent("wcs-intersect:observing-changed", {
            detail: observing,
            bubbles: true,
        }));
    }
    // --- Public API ---
    /**
     * Start observing `element`. Idempotent while already observing the same
     * element with the same options. Changing the element or options tears down the
     * current observer and builds a new one (IntersectionObserver options are fixed
     * at construction, so reconfiguring requires a fresh observer).
     *
     * If IntersectionObserver is unavailable (SSR) or the options are invalid (e.g.
     * a malformed `rootMargin`, which the constructor rejects), this is a silent
     * no-op — `observing` stays false, consistent with the never-throw design of
     * the other @wcstack sensors.
     */
    observe(element, options = {}) {
        if (this._observer && this._observed === element && this._optionsEqual(this._options, options)) {
            return this._ready;
        }
        this._teardownObserver();
        const observer = this._createObserver(options);
        if (!observer) {
            // Creation failed (unsupported environment or invalid options) *after* we
            // tore down any previous observer. If we were already observing, the
            // observation is now gone, so reflect that — otherwise `observing` would
            // keep reporting true with no live observer behind it (e.g. re-observing an
            // active target with a newly-invalid rootMargin).
            this._setObserving(false);
            return this._ready;
        }
        this._observer = observer;
        this._observed = element;
        this._options = options;
        observer.observe(element);
        this._setObserving(true);
        // SSR (§3.5): observe() returns the readiness promise. Observation establishment
        // is synchronous, so this resolves immediately.
        return this._ready;
    }
    /**
     * Force a fresh observation of `element`, even when it matches the currently
     * observed target+options. Unlike observe() — which is idempotent and
     * early-returns for an unchanged target+options *without* re-delivering a
     * callback — this always tears the observer down and rebuilds it, so a new
     * IntersectionObserver delivers an initial callback for the element's CURRENT
     * visibility.
     *
     * This is the way to re-arm an edge-driven consumer (e.g. infinite scroll) after
     * the layout changed without a visibility *transition*: IntersectionObserver only
     * fires on a change, so appending a short page that leaves the sentinel visible
     * yields no new callback — a bare observe() can't help (idempotent), but a
     * reobserve() re-reads the current state. Same never-throw guarantees as
     * observe(); `observing` stays true across a successful re-arm (no false blip).
     */
    reobserve(element, options = {}) {
        this._teardownObserver();
        this.observe(element, options);
    }
    /**
     * Stop observing `element`. A no-op if it is not the currently observed
     * element. The observer instance is torn down (single-target Core), so a later
     * observe() rebuilds it.
     */
    unobserve(element) {
        if (this._observed !== element)
            return;
        this._teardownObserver();
        this._setObserving(false);
    }
    /** Stop all observation and release the observer. */
    disconnect() {
        this._teardownObserver();
        this._setObserving(false);
    }
    /** Clear the `visible` latch so a later intersection can set it again. */
    reset() {
        this._setVisible(false);
    }
    // --- Lifecycle (§3.5) ---
    /**
     * `observe()` (the IntersectionObserver-style command above) establishes
     * monitoring, so there is no separate idempotent monitoring entry point — only
     * teardown. `dispose()` invalidates any in-flight observer callback (`_gen++`)
     * and releases the observer. A later observe() revives it (the Shell calls this
     * from `disconnectedCallback`).
     */
    dispose() {
        this._gen++;
        this.disconnect();
    }
    // --- Internal ---
    _teardownObserver() {
        if (this._observer) {
            this._observer.disconnect();
            this._observer = null;
        }
        this._observed = null;
        // Invalidate the torn-down observer's generation: its callback can still fire
        // once asynchronously after disconnect(), and must be dropped (§3.4).
        this._gen++;
    }
    _createObserver(options) {
        if (typeof IntersectionObserver === "undefined")
            return null;
        // Capture the generation live at creation. The callback closure below guards
        // against deliveries from this observer after it has been superseded or
        // disposed (a stale callback fired off layout after teardown).
        const gen = this._gen;
        try {
            return new IntersectionObserver((entries) => this._onIntersect(gen, entries), {
                root: options.root ?? null,
                rootMargin: options.rootMargin ?? "0px",
                threshold: options.threshold ?? 0,
            });
        }
        catch {
            // Invalid options (e.g. a malformed rootMargin) — surface nothing and leave
            // observing false, rather than letting the constructor throw escape.
            return null;
        }
    }
    _onIntersect(gen, entries) {
        // Stale-generation guard (§3.4): drop callbacks from an observer that was torn
        // down or disposed (e.g. a delivery that landed after disconnect/reconnect).
        if (gen !== this._gen)
            return;
        for (const entry of entries) {
            const normalized = this._normalizeEntry(entry);
            // Latch on the first (and any) intersecting observation; never auto-clears.
            // Written before the change event, and told after it unless a listener reset it
            // there (async-io-node-guidelines.md §3.3).
            const latched = normalized.isIntersecting && !this._visible;
            if (latched)
                this._visible = true;
            this._setEntry(normalized);
            if (latched && this._visible)
                this._tellVisible(true);
            // A listener of those events stopped observing, or observes another element.
            if (gen !== this._gen)
                return;
        }
    }
    _normalizeEntry(entry) {
        return {
            isIntersecting: entry.isIntersecting,
            intersectionRatio: entry.intersectionRatio,
            time: entry.time,
            boundingClientRect: this._normalizeRect(entry.boundingClientRect),
            intersectionRect: this._normalizeRect(entry.intersectionRect),
            rootBounds: entry.rootBounds ? this._normalizeRect(entry.rootBounds) : null,
            target: entry.target,
        };
    }
    _normalizeRect(rect) {
        return {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            left: rect.left,
        };
    }
    _optionsEqual(a, b) {
        if ((a.root ?? null) !== (b.root ?? null))
            return false;
        if ((a.rootMargin ?? "0px") !== (b.rootMargin ?? "0px"))
            return false;
        return this._thresholdKey(a.threshold) === this._thresholdKey(b.threshold);
    }
    _thresholdKey(threshold) {
        if (threshold === undefined)
            return "0";
        return Array.isArray(threshold) ? threshold.join(",") : String(threshold);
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
 * `<wcs-intersect>` — declarative IntersectionObserver.
 *
 * The `target` attribute is the single knob that decides both *what* is observed
 * and how the element renders (it never injects a layout box unless asked):
 *
 * | `target`        | observes              | display     | use case          |
 * |-----------------|-----------------------|-------------|-------------------|
 * | omitted         | first element child   | `contents`  | lazy-load wrapper |
 * | `"#hero"` / sel | the matched element   | `none`      | scrollspy (single)|
 * | `"self"`        | the element itself    | `block`     | infinite-scroll   |
 *
 * `display:contents` means wrapping a child injects no box of its own (so a
 * `<wcs-intersect><img></wcs-intersect>` does not disturb a flex/grid parent);
 * only the explicit `target="self"` sentinel takes a box.
 */
class WcsIntersect extends HTMLElement {
    // SSR (§4.4): the first observation is established in a microtask after connect
    // (timing-and-firing-contract §23) with no async probe, but the Shell still
    // exposes connectedCallbackPromise so the state binder can await it uniformly
    // across all IO nodes before snapshotting.
    static hasConnectedCallbackPromise = true;
    // Only attributes that change *what or how* we observe trigger a re-observe.
    // `once` is intentionally excluded: it is evaluated at intersection fire time
    // (in `_onChange`), so toggling it takes effect without re-observing — and a
    // re-observe on its change would be a pure no-op (same target, same options).
    // `manual` is also excluded: it is a connect-time policy ("don't auto-observe
    // on connect"), not a live switch that should start/stop an active observation.
    static observedAttributes = ["target", "root", "root-margin", "threshold"];
    static wcBindable = {
        ...IntersectionCore.wcBindable,
        properties: [
            ...IntersectionCore.wcBindable.properties,
            { name: "trigger", event: "wcs-intersect:trigger-changed", semantics: "state" },
        ],
        // Shell-level settable surface. Each input carries its mirrored `attribute`
        // hint; `trigger` has none — it is a momentary command-property, not a
        // declarative attribute. The observe / reobserve / unobserve / disconnect /
        // reset commands are inherited from the Core via the spread above.
        inputs: [
            { name: "target", attribute: "target" },
            { name: "root", attribute: "root" },
            { name: "rootMargin", attribute: "root-margin" },
            { name: "threshold", attribute: "threshold" },
            { name: "once", attribute: "once" },
            { name: "manual", attribute: "manual" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
        ],
        // Core の commands をそのまま継承（単一情報源）。<wcs-sse>/<wcs-broadcast> と同型。
        // spread でも継承されるが、Core に command 追加時の追従漏れを防ぐため明示参照する。
        commands: IntersectionCore.wcBindable.commands,
    };
    _core;
    _trigger = false;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    // _scheduleObserve のマイクロタスクが待っている間 true
    _observePending = false;
    // 最後に警告した root と root-margin（値ごとに 1 回）
    _warnedRoot = null;
    _warnedMargin = null;
    constructor() {
        super();
        this._core = new IntersectionCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-intersect:visible-changed": (d) => ({ visible: d === true }),
            "wcs-intersect:observing-changed": (d) => ({ observing: d === true }),
            "wcs-intersect:change": (d) => ({ intersecting: d.isIntersecting === true }),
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
    // Input setters never let setAttribute stringify null / undefined (an
    // "undefined" target is a selector that matches nothing, which would tear the
    // observation down): `null` removes the attribute (the default), `undefined`
    // restores the attribute the element started with (wc-bindable producer
    // guidance P1; @wcstack/state, React 19 and a direct assignment deliver it).
    // A change of target / root / root-margin / threshold re-observes through
    // attributeChangedCallback as before.
    get target() {
        return this.getAttribute("target") ?? "";
    }
    set target(value) {
        reflectAttribute(this, "target", value);
    }
    get root() {
        return this.getAttribute("root") ?? "";
    }
    set root(value) {
        reflectAttribute(this, "root", value);
    }
    get rootMargin() {
        const attr = this.getAttribute("root-margin");
        return attr === null || attr.trim() === "" ? "0px" : attr;
    }
    set rootMargin(value) {
        reflectAttribute(this, "root-margin", value);
    }
    get threshold() {
        return this.getAttribute("threshold") ?? "";
    }
    set threshold(value) {
        reflectAttribute(this, "threshold", value);
    }
    get once() {
        return this.hasAttribute("once");
    }
    set once(value) {
        reflectBooleanAttribute(this, "once", value);
    }
    get manual() {
        return this.hasAttribute("manual");
    }
    set manual(value) {
        reflectBooleanAttribute(this, "manual", value);
    }
    // --- Core delegated getters ---
    get entry() {
        return this._core.entry;
    }
    get intersecting() {
        return this._core.intersecting;
    }
    get ratio() {
        return this._core.ratio;
    }
    get visible() {
        return this._core.visible;
    }
    get observing() {
        return this._core.observing;
    }
    // --- Command property ---
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        // Momentary command-property: a false→true write re-runs observe(). Mirrors
        // the trigger flag on <wcs-geo> / <wcs-ws> / <wcs-sse>. Prefer the command-token
        // protocol (`command.observe: $command.start`) for state-driven observation;
        // this exists mainly for simple boolean bindings.
        const v = !!value; // normalize truthy state-bindings, like <wcs-sse>'s setter
        if (v) {
            this._trigger = true;
            // try/finally mirrors <wcs-sse>'s set trigger: observe() is never-throw
            // today, but should a synchronous throw path ever appear, the finally still
            // auto-resets _trigger (no stuck-true latch) and emits the completion notice.
            try {
                this.observe();
            }
            finally {
                this._trigger = false;
                // Always auto-reset to false after the observe() attempt — this is the
                // *momentary acknowledgement* that the trigger was consumed, NOT a signal
                // that observation succeeded (whether the target resolved is reflected by
                // `observing`, not by this event). Firing unconditionally keeps the bound
                // state's trigger flag from sticking at true regardless of resolution.
                // Read `observing` if you need the actual outcome.
                this.dispatchEvent(new CustomEvent("wcs-intersect:trigger-changed", {
                    detail: false,
                    bubbles: true,
                }));
            }
        }
    }
    // --- Commands ---
    /** Re-resolve the target/root from the DOM and (re)start observing. */
    observe() {
        const { element, display } = this._resolveTarget();
        // `display` is derived from the `target` *mode* (self/selector/child), not from
        // whether the selector currently matches — so it is applied unconditionally,
        // before the resolution check. A `target="#x"` whose node is momentarily absent
        // still renders `display:none` (it is a selector pointer, never a box).
        this.style.display = display;
        if (!element) {
            // The target is no longer resolvable (e.g. a `target` selector whose node
            // was removed from the DOM). Tear down any stale observation so `observing`
            // does not keep reporting true against a node that is gone.
            this._core.disconnect();
            return;
        }
        this._core.observe(element, this._options());
        this._warnRefused();
    }
    /**
     * Force a fresh observation: re-resolve target/root from the DOM and re-observe
     * even when nothing changed. Unlike observe() (idempotent for an unchanged
     * target+options), this rebuilds the observer so a new initial callback fires for
     * the current visibility — the way to re-arm an edge-driven consumer after the
     * layout shifted without a visibility transition (e.g. infinite scroll appended a
     * short page that left this sentinel in view). Resolution/teardown rules match
     * observe(): an unresolvable target tears down any stale observation.
     */
    reobserve() {
        const { element, display } = this._resolveTarget();
        this.style.display = display;
        if (!element) {
            this._core.disconnect();
            return;
        }
        this._core.reobserve(element, this._options());
        this._warnRefused();
    }
    /**
     * The observation did not start although there is something to observe: the browser refused the options, and
     * with the threshold cleaned (_parseThreshold) only the margin is left — a length with no unit (`"200"`,
     * `"0 0 900 0"`). `observing` stays false as before (never-throw); what was silent is said once per value
     * (docs/mistake-catalogue.md, "root-margin-unit").
     */
    _warnRefused() {
        if (this._core.observing || typeof IntersectionObserver === "undefined")
            return;
        const margin = this.rootMargin;
        if (this._warnedMargin === margin)
            return;
        let reason = "";
        try {
            // (Function.prototype: a callback that does nothing — this observer observes nothing)
            new IntersectionObserver(Function.prototype, { rootMargin: margin }).disconnect();
            return;
        }
        catch (error) {
            reason = error.message;
        }
        this._warnedMargin = margin;
        console.warn(`[@wcstack/intersection] [wcs/root-margin-unit] <${this.localName} root-margin="${margin}"> is not a margin the ` +
            `browser takes (${reason}): write each length with px or %, as "200px 0px". Nothing is observed ` +
            `(observing stays false).`);
    }
    // unobserve / disconnect は、予約中の自動 observe（_scheduleObserve）も取り消す。
    // 同じタスクで接続（や属性の変化）の後に呼ばれたとき、以前の同期の observe を止めたのと
    // 同じく何も監視しない（timing-and-firing-contract §23）。observe / reobserve / trigger は
    // 取り消さない — 予約の observe は同じ target・options なら no-op（冪等）。
    unobserve() {
        this._observePending = false;
        // Single-target Shell: "stop observing my target" is exactly the Core's
        // teardown. Delegate to the Core's tracked state rather than re-resolving the
        // selector, so a target that has since left the DOM can still be stopped
        // (re-resolving would yield null and silently leave the observer running).
        this._core.disconnect();
    }
    disconnect() {
        this._observePending = false;
        this._core.disconnect();
    }
    reset() {
        this._core.reset();
    }
    // --- Internal ---
    _resolveTarget() {
        const target = this.target;
        if (target === "self") {
            // Explicit sentinel: observe the element itself as a (typically zero-height)
            // marker, which requires a layout box.
            return { element: this, display: "block" };
        }
        if (target !== "") {
            // Selector pointer: observe a referenced element in place, staying invisible.
            const scope = this.getRootNode();
            // A user-authored selector can be syntactically invalid (e.g. `#`, `:::`,
            // `[data-*`), which makes querySelector throw a SyntaxError. Swallow it and
            // treat the target as unresolvable — the same "nothing to observe" path as a
            // selector matching no element — so a bad attribute never lets the throw
            // escape observe() → connectedCallback / attributeChangedCallback (never-throw).
            return { element: this._safeQuery(scope, target), display: "none" };
        }
        // Omitted: observe the first element child without injecting a box of our own.
        const child = this.firstElementChild;
        if (child) {
            return { element: child, display: "contents" };
        }
        // No child to wrap (e.g. used as an empty marker) — fall back to self.
        return { element: this, display: "block" };
    }
    _resolveRoot() {
        const root = this.root;
        if (root === "")
            return null;
        const scope = this.getRootNode();
        // Same never-throw guard as the target selector: an invalid `root` selector
        // falls back to a null root (the viewport) rather than throwing out of observe().
        // A value that matches nothing as a selector is tried as an id — the way
        // `<wcs-infinite-scroll root>` spells it (docs/seam-apps.md, town-archive).
        const found = this._safeQuery(scope, root) ?? scope.getElementById?.(root) ?? null;
        // A root given and not found was the viewport without a word: the margin was then
        // measured against the wrong box. Said once per value.
        if (!found && this._warnedRoot !== root) {
            this._warnedRoot = root;
            console.warn(`[@wcstack/intersection] [wcs/intersect-root] <${this.localName} root="${root}">: no element matches that ` +
                `selector, and none has it as its id, so the viewport is the root.`);
        }
        return found;
    }
    // Wrap querySelector so a syntactically invalid user-authored selector resolves
    // to null (unresolvable) instead of letting the SyntaxError escape — keeping the
    // sensor never-throw, mirroring worker/src/autoTrigger.ts's resolveText guard.
    _safeQuery(scope, selector) {
        try {
            return scope.querySelector(selector);
        }
        catch {
            return null;
        }
    }
    _parseThreshold() {
        const raw = this.threshold.trim();
        if (raw === "")
            return 0;
        // Strict parse via Number() (unlike parseFloat, "0.5px" -> NaN, not 0.5); drop
        // any non-finite or out-of-range [0,1] value, matching the README note.
        // Drop empty slots first ("0,,1" / "1,") — Number("") is 0, which would
        // otherwise smuggle a spurious 0 threshold past the finite/range filter.
        const nums = raw
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s !== "")
            .map((s) => Number(s))
            .filter((n) => Number.isFinite(n) && n >= 0 && n <= 1);
        if (nums.length === 0)
            return 0;
        return nums.length === 1 ? nums[0] : nums;
    }
    _options() {
        return {
            root: this._resolveRoot(),
            rootMargin: this.rootMargin,
            threshold: this._parseThreshold(),
        };
    }
    _onChange = (event) => {
        // `wcs-intersect:change` bubbles, so a nested `<wcs-intersect>` descendant's
        // change would otherwise reach this (ancestor) listener and let a *child's*
        // intersection tear down *our* observer. Only act on our own Core's event.
        // (This also avoids reading `.detail` off a foreign event shape.)
        if (event.target !== this)
            return;
        // `once`: tear down after the first intersecting observation (lazy-load idiom).
        // Gated at fire time so toggling the `once` attribute takes effect live.
        if (this.once && event.detail.isIntersecting) {
            this._core.disconnect();
        }
    };
    // --- Lifecycle ---
    // 自動 observe の判断はマイクロタスクで、そのときの manual / target / root /
    // root-margin / threshold で 1 回だけ行う（timing-and-firing-contract §23）。router は
    // 遷移で同じノードを入れ直し、新しいルートの params から state が入力を書くのは
    // マイクロタスク — その場で observe すると、前の target で observer を張り、前の
    // manual をラッチしていた（docs/seam-apps.md、shift-desk）。接続と属性の変化は
    // ここへまとまり、observer は 1 回だけ作り直す。判断の前に外れた要素は何もしない。
    _scheduleObserve() {
        if (this._observePending)
            return;
        this._observePending = true;
        queueMicrotask(() => {
            // unobserve / disconnect が予約を取り消していれば何もしない（同じタスクで予約し直して
            // いれば、このマイクロタスクがその判断を受け持ち、後の分は何もしない）
            if (!this._observePending)
                return;
            this._observePending = false;
            if (this.isConnected && !this.manual) {
                this.observe();
            }
        });
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this.addEventListener("wcs-intersect:change", this._onChange);
        this._scheduleObserve();
        // SSR (§4.4): readiness is immediate (the observation itself is decided in the
        // microtask above, which runs before any await on this promise resumes), but
        // expose the Core's ready promise as connectedCallbackPromise so the state
        // binder can await it uniformly. `manual` defers observation but readiness is
        // still immediate.
        this._connectedCallbackPromise = this._core.ready;
    }
    disconnectedCallback() {
        this.removeEventListener("wcs-intersect:change", this._onChange);
        // dispose() tears down the observer AND bumps the Core's generation so any
        // IntersectionObserver callback still in flight is dropped (§3.4 / §4.1).
        this._core.dispose();
    }
    attributeChangedCallback(_name, oldValue, newValue) {
        // Defensive same-value guard. Per spec attributeChangedCallback only fires on
        // an actual value change, so this is effectively a dead branch today — but
        // setAttribute() with an unchanged value (and some test/tooling paths) can
        // still invoke it, and re-observing on an unchanged attribute would be a
        // wasted observer rebuild. Kept intentionally; do not remove.
        if (oldValue === newValue)
            return;
        // Only react once connected and in automatic mode. The re-observe goes through
        // the same microtask as the connect-time one (_scheduleObserve), so the
        // autoloader upgrade case (attributeChangedCallback + connectedCallback) and
        // several inputs written in one task rebuild the observer once.
        if (!this.isConnected || this.manual)
            return;
        this._scheduleObserve();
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
        [config.tagNames.intersect, WcsIntersect],
    ]);
}

function bootstrapIntersection(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { IntersectionCore, WcsIntersect, bootstrapIntersection, getConfig };
//# sourceMappingURL=index.esm.js.map
