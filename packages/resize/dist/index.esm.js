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
        resize: "wcs-resize",
    },
}, "[@wcstack/resize] bootstrapResize");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/resize","version":"5.3.0"};

/**
 * Headless element-size primitive. A thin, framework-agnostic wrapper around the
 * ResizeObserver API exposed through the wc-bindable protocol.
 *
 * Like IntersectionCore, the thing being observed is a *DOM element* — so
 * `observe()` takes the target node. The Core stays DOM-resolution-agnostic: it
 * observes whatever element it is handed (the Shell resolves the `target` selector
 * before calling). It is a read-only producer — element/layout → state only.
 *
 * Every observer callback is published via the single `wcs-resize:change` event;
 * `width` / `height` are read from it through getters (mirroring how
 * IntersectionCore derives `intersecting` / `ratio` from one event), so an observer
 * binding any of them is notified on every change.
 *
 * `width` / `height` follow the observed `box` (border-box / device-pixel /
 * content-box) and are rounded to integers when `round` is set — `round` absorbs
 * the sub-pixel jitter that would otherwise let a size→layout→size loop oscillate.
 *
 * Single-target by design: the Shell observes exactly one element, so the state
 * reflects that element. Multi-target observation is intentionally out of scope.
 */
class ResizeCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "entry", event: "wcs-resize:change", semantics: "state" },
            { name: "width", event: "wcs-resize:change", semantics: "state", getter: (e) => e.detail.width },
            { name: "height", event: "wcs-resize:change", semantics: "state", getter: (e) => e.detail.height },
            { name: "observing", event: "wcs-resize:observing-changed", semantics: "state" },
        ],
        commands: [
            { name: "observe" },
            { name: "unobserve" },
            { name: "disconnect" },
        ],
    };
    _target;
    // The live observer and the single element it observes. The *requested* options
    // are kept so a repeated observe() with identical options is a no-op (avoids the
    // create→observe→disconnect churn an autoloader upgrade can otherwise cause). It
    // is the requested box — not the effective one — so a re-observe of an unsupported
    // box (which falls back to content-box) still hits the idempotency guard instead
    // of rebuilding+falling-back every time. `_effectiveBox` separately tracks the box
    // actually in effect, which is what normalization reads.
    _observer = null;
    _observed = null;
    _options = {};
    _effectiveBox = "content-box";
    _entry = null;
    _observing = false;
    // SSR: ResizeObserver delivers the initial size synchronously, so there is no
    // asynchronous probe to await — readiness is immediate. Kept as a field so the
    // Shell can expose it as connectedCallbackPromise uniformly with the other nodes.
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    /** Resolves once the first probe settles. Synchronous here, so already resolved. */
    get ready() {
        return this._ready;
    }
    observe(element, options = {}) {
        if (element) {
            this._observeElement(element, options);
        }
        return this._ready;
    }
    /**
     * Tear down the observer and invalidate the lifecycle (§3.5). Mirrors disconnect()
     * but is the lifecycle-named counterpart the Shell calls from disconnectedCallback;
     * a later observe() rebuilds the observer.
     */
    dispose() {
        this.disconnect();
    }
    get entry() {
        return this._entry;
    }
    get width() {
        return this._entry ? this._entry.width : 0;
    }
    get height() {
        return this._entry ? this._entry.height : 0;
    }
    get observing() {
        return this._observing;
    }
    // --- State setters with event dispatch ---
    _setEntry(entry) {
        // No same-value guard: `change` carries event semantics (every callback is a
        // distinct observation) and `width` / `height` are derived getters that must
        // re-fire on each entry, mirroring IntersectionCore's `change`.
        this._entry = entry;
        this._target.dispatchEvent(new CustomEvent("wcs-resize:change", {
            detail: entry,
            bubbles: true,
        }));
    }
    _setObserving(observing) {
        if (this._observing === observing)
            return;
        this._observing = observing;
        this._target.dispatchEvent(new CustomEvent("wcs-resize:observing-changed", {
            detail: observing,
            bubbles: true,
        }));
    }
    // --- Public API ---
    /**
     * Start observing `element`. Idempotent while already observing the same element
     * with the same options. Changing the element or options tears down the current
     * observer and builds a new one (re-observing also re-delivers the initial size,
     * which is how a `round` toggle re-fires with the new rounding).
     *
     * If ResizeObserver is unavailable (SSR) this is a silent no-op — `observing`
     * stays false. If the requested `box` is unsupported, it retries once with
     * `content-box` before giving up; both giving-up paths leave `observing` false,
     * consistent with the never-throw design of the other @wcstack sensors.
     */
    _observeElement(element, options = {}) {
        if (this._observer && this._observed === element && this._optionsEqual(this._options, options)) {
            return;
        }
        this._teardownObserver();
        const observer = this._createObserver();
        if (!observer) {
            // Unsupported environment (no ResizeObserver). If we were already observing,
            // that observation is now gone — reflect it rather than reporting a stale true.
            this._setObserving(false);
            return;
        }
        const effectiveBox = this._beginObserve(observer, element, options.box);
        if (effectiveBox === null) {
            // observe() threw even after the content-box fallback — no live observation.
            observer.disconnect();
            this._setObserving(false);
            return;
        }
        this._observer = observer;
        this._observed = element;
        // Store the *requested* options (raw) for the idempotency guard; `_effectiveBox`
        // holds the box that actually took effect (content-box after a fallback) for
        // normalization to read.
        this._options = { box: options.box, round: options.round };
        this._effectiveBox = effectiveBox;
        this._setObserving(true);
    }
    /**
     * Stop observing `element`. A no-op if it is not the currently observed element.
     * The observer instance is torn down (single-target Core), so a later observe()
     * rebuilds it.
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
    // --- Internal ---
    _teardownObserver() {
        if (this._observer) {
            this._observer.disconnect();
            this._observer = null;
        }
        this._observed = null;
    }
    _createObserver() {
        // No constructor try/catch: unlike IntersectionObserver (which validates
        // rootMargin at construction), the ResizeObserver constructor takes only a
        // callback and has no throwing precondition. The throw path is on observe()
        // (an unsupported `box`), handled in _beginObserve.
        if (typeof ResizeObserver === "undefined")
            return null;
        return new ResizeObserver(this._onResize);
    }
    /**
     * Start observing with the requested `box`, retrying once with `content-box` if
     * the runtime rejects the box (e.g. `device-pixel-content-box` on engines that do
     * not support it). Returns the box actually in effect, or `null` if observation
     * could not start at all.
     */
    _beginObserve(observer, element, box) {
        const requested = box ?? "content-box";
        try {
            observer.observe(element, { box: requested });
            return requested;
        }
        catch {
            // Already content-box and it still threw — nothing safer to fall back to.
            if (requested === "content-box")
                return null;
            try {
                observer.observe(element, { box: "content-box" });
                return "content-box";
            }
            catch {
                return null;
            }
        }
    }
    _onResize = (entries) => {
        for (const entry of entries) {
            this._setEntry(this._normalizeEntry(entry));
        }
    };
    _normalizeEntry(entry) {
        const contentRect = this._normalizeRect(entry.contentRect);
        const contentBoxSize = this._firstBoxSize(entry.contentBoxSize);
        const borderBoxSize = this._firstBoxSize(entry.borderBoxSize);
        // devicePixelContentBoxSize is Chromium-only; absent on other engines.
        const devicePixelContentBoxSize = this._firstBoxSize(entry.devicePixelContentBoxSize);
        const { width, height } = this._headlineSize(contentBoxSize, borderBoxSize, devicePixelContentBoxSize, contentRect);
        return {
            width,
            height,
            contentRect,
            contentBoxSize,
            borderBoxSize,
            devicePixelContentBoxSize,
            target: entry.target,
        };
    }
    /**
     * Pick the headline width/height from the boxSize matching the observed `box`,
     * falling back to `contentRect` when that fragment is absent (older engines only
     * fill contentRect). `inlineSize`/`blockSize` map to width/height (correct for
     * horizontal writing modes). Rounds to integers when `round` is set.
     */
    _headlineSize(contentBoxSize, borderBoxSize, devicePixelContentBoxSize, contentRect) {
        const box = this._effectiveBox;
        let size;
        if (box === "border-box") {
            size = borderBoxSize;
        }
        else if (box === "device-pixel-content-box") {
            size = devicePixelContentBoxSize;
        }
        else {
            size = contentBoxSize;
        }
        let width;
        let height;
        if (size) {
            width = size.inlineSize;
            height = size.blockSize;
        }
        else {
            width = contentRect.width;
            height = contentRect.height;
        }
        if (this._options.round) {
            width = Math.round(width);
            height = Math.round(height);
        }
        return { width, height };
    }
    _firstBoxSize(list) {
        if (!list || list.length === 0)
            return null;
        const first = list[0];
        return { inlineSize: first.inlineSize, blockSize: first.blockSize };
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
        if ((a.box ?? "content-box") !== (b.box ?? "content-box"))
            return false;
        return (a.round ?? false) === (b.round ?? false);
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

const BOX_VALUES = ["content-box", "border-box", "device-pixel-content-box"];
/**
 * `<wcs-resize>` — declarative ResizeObserver.
 *
 * The `target` attribute is the single knob that decides both *what* is observed
 * and how the element renders (it never injects a layout box unless asked):
 *
 * | `target`        | observes              | display     | use case             |
 * |-----------------|-----------------------|-------------|----------------------|
 * | omitted         | first element child   | `contents`  | size a wrapped child |
 * | `"#panel"` / sel| the matched element   | `none`      | size an existing node|
 * | `"self"`        | the element itself    | `block`     | container-width probe|
 *
 * `display:contents` means wrapping a child injects no box of its own (so a
 * `<wcs-resize><div></wcs-resize>` does not disturb a flex/grid parent); the
 * `target="self"` form takes a `display:block` box that, as a zero-height element,
 * stretches to the parent's available inline size — a container-width probe.
 *
 * Note: a `display:contents` / `display:none` element generates no box, so the
 * observed node must be the child / selector target (which do have boxes), never
 * the `<wcs-resize>` host itself except in the `self` form.
 */
class WcsResize extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    // Only attributes that change *what or how* we observe trigger a re-observe.
    // `once` is intentionally excluded: it is evaluated at change fire time (in
    // `_onChange`), so toggling it takes effect without re-observing — and a
    // re-observe on its change would be a pure no-op (same target, same options).
    // `manual` is also excluded: it is a connect-time policy ("don't auto-observe on
    // connect"), not a live switch that should start/stop an active observation.
    // `box` and `round` ARE observed: changing them rebuilds the observer, and the
    // rebuild re-delivers the initial size — which is exactly how a `round` toggle
    // re-emits width/height with the new rounding.
    static observedAttributes = ["target", "box", "round"];
    static wcBindable = {
        ...ResizeCore.wcBindable,
        properties: [
            ...ResizeCore.wcBindable.properties,
            { name: "trigger", event: "wcs-resize:trigger-changed", semantics: "state" },
        ],
        // Shell-level settable surface. Each input carries its mirrored `attribute`
        // hint; `trigger` has none — it is a momentary command-property, not a
        // declarative attribute. The observe / unobserve / disconnect commands are
        // inherited from the Core via the spread above.
        inputs: [
            { name: "target", attribute: "target" },
            { name: "box", attribute: "box" },
            { name: "round", attribute: "round" },
            { name: "once", attribute: "once" },
            { name: "manual", attribute: "manual" },
            // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
            // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
            { name: "trigger", initial: "target" },
        ],
        // Core の commands をそのまま継承（単一情報源）。<wcs-intersect>/<wcs-sse> と同型。
        // spread でも継承されるが、Core に command 追加時の追従漏れを防ぐため明示参照する。
        commands: ResizeCore.wcBindable.commands,
    };
    _core;
    _trigger = false;
    _connectedCallbackPromise = Promise.resolve();
    _internals = null;
    // _scheduleObserve のマイクロタスクが待っている間 true
    _observePending = false;
    constructor() {
        super();
        this._core = new ResizeCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-resize:observing-changed": (d) => ({ observing: d === true }),
        });
    }
    // SSR: the state binder awaits this before snapshotting. Backed by the Core's
    // synchronous `ready` (resize delivers the initial size synchronously, so it is
    // already resolved); exposed for uniformity with the other @wcstack IO nodes.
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
    // Setters never let setAttribute stringify null / undefined (an "undefined"
    // target is a selector that matches nothing, so nothing would be observed):
    // `null` removes the attribute (the default), `undefined` restores the
    // attribute the element started with (wc-bindable producer guidance P1;
    // @wcstack/state, React 19 and a direct assignment deliver it).
    get target() {
        return this.getAttribute("target") ?? "";
    }
    set target(value) {
        reflectAttribute(this, "target", value);
    }
    get box() {
        return this.getAttribute("box") ?? "";
    }
    set box(value) {
        reflectAttribute(this, "box", value);
    }
    get round() {
        return this.hasAttribute("round");
    }
    set round(value) {
        reflectBooleanAttribute(this, "round", value);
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
    get width() {
        return this._core.width;
    }
    get height() {
        return this._core.height;
    }
    get observing() {
        return this._core.observing;
    }
    // --- Command property ---
    get trigger() {
        return this._trigger;
    }
    set trigger(value) {
        // Momentary command-property: a false→true write re-runs observe(). Mirrors the
        // trigger flag on <wcs-intersect> / <wcs-geo>. Prefer the command-token protocol
        // (`command.observe: $command.start`) for state-driven observation; this exists
        // mainly for simple boolean bindings.
        const v = !!value; // normalize truthy state-bindings, like <wcs-intersect>'s setter
        if (v) {
            this._trigger = true;
            // try/finally mirrors <wcs-intersect>'s set trigger: observe() is never-throw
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
                // `observing`, not by this event). Read `observing` if you need the outcome.
                this.dispatchEvent(new CustomEvent("wcs-resize:trigger-changed", {
                    detail: false,
                    bubbles: true,
                }));
            }
        }
    }
    // --- Commands ---
    /** Re-resolve the target from the DOM and (re)start observing. */
    observe() {
        const { element, display } = this._resolveTarget();
        // `display` is derived from the `target` *mode* (self/selector/child), not from
        // whether the selector currently matches — so it is applied unconditionally,
        // before the resolution check. A `target="#x"` whose node is momentarily absent
        // still renders `display:none` (it is a selector pointer, never a box).
        this.style.display = display;
        if (!element) {
            // The target is no longer resolvable (e.g. a `target` selector whose node was
            // removed from the DOM). Tear down any stale observation so `observing` does
            // not keep reporting true against a node that is gone.
            this._core.disconnect();
            return;
        }
        this._core.observe(element, this._options());
    }
    // unobserve / disconnect は、予約中の自動 observe（_scheduleObserve）も取り消す。
    // 同じタスクで接続（や属性の変化）の後に呼ばれたとき、以前の同期の observe を止めたのと
    // 同じく何も監視しない（timing-and-firing-contract §23）。observe / trigger は取り消さない
    // — 予約の observe は同じ target・options なら no-op（冪等）。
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
    // --- Internal ---
    _resolveTarget() {
        const target = this.target;
        if (target === "self") {
            // Explicit sentinel: observe the element itself. As a display:block zero-height
            // box it stretches to the parent's available inline size — a container probe.
            return { element: this, display: "block" };
        }
        if (target !== "") {
            // Selector pointer: observe a referenced element in place, staying invisible.
            const scope = this.getRootNode();
            // A user-authored selector can be syntactically invalid (e.g. `#`, `:::`,
            // `[data-*`), which makes querySelector throw a SyntaxError. Swallow it and
            // treat the target as unresolvable — the same "nothing to observe" path as a
            // selector matching no element — so a bad attribute never lets the throw escape
            // observe() → connectedCallback / attributeChangedCallback (never-throw).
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
    // Wrap querySelector so a syntactically invalid user-authored selector resolves to
    // null (unresolvable) instead of letting the SyntaxError escape — keeping the
    // sensor never-throw, mirroring intersection's _safeQuery guard.
    _safeQuery(scope, selector) {
        try {
            return scope.querySelector(selector);
        }
        catch {
            return null;
        }
    }
    _parseBox() {
        const raw = this.box.trim();
        // Decision: an unrecognized box value falls back to content-box at parse time
        // (rather than letting the Core's observe() reject it), mirroring threshold's
        // range filter in <wcs-intersect>. The Core still has its own runtime fallback
        // for a *valid-but-unsupported* box (e.g. device-pixel-content-box on Safari).
        return BOX_VALUES.includes(raw) ? raw : "content-box";
    }
    _options() {
        return {
            box: this._parseBox(),
            round: this.round,
        };
    }
    _onChange = (event) => {
        // `wcs-resize:change` bubbles, so a nested `<wcs-resize>` descendant's change
        // would otherwise reach this (ancestor) listener and let a *child's* resize tear
        // down *our* observer. Only act on our own Core's event. (This also avoids
        // reading `.detail` off a foreign event shape.)
        if (event.target !== this)
            return;
        // `once`: tear down after the first size observation. ResizeObserver always
        // delivers the initial size on observe(), so once = measure-once. Gated at fire
        // time so toggling the `once` attribute takes effect live.
        if (this.once) {
            this._core.disconnect();
        }
    };
    // --- Lifecycle ---
    // 自動 observe の判断はマイクロタスクで、そのときの manual / target / box / round で
    // 1 回だけ行う（timing-and-firing-contract §23）。router は遷移で同じノードを入れ直し、
    // 新しいルートの params から state が入力を書くのはマイクロタスク — その場で observe
    // すると、前の target で observer を張り、前の manual をラッチしていた
    // （docs/seam-apps.md、shift-desk）。接続と属性の変化はここへまとまり、observer は
    // 1 回だけ作り直す。判断の前に外れた要素は何もしない。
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
        this.addEventListener("wcs-resize:change", this._onChange);
        this._scheduleObserve();
        // SSR: back connectedCallbackPromise with the Core's readiness probe. The
        // observation itself is started in the microtask above via the element-observe
        // command (it runs before any await on this promise resumes); this captures the
        // (synchronously resolved) ready promise for the state binder.
        this._connectedCallbackPromise = this._core.observe();
    }
    disconnectedCallback() {
        this.removeEventListener("wcs-resize:change", this._onChange);
        this._core.dispose();
    }
    attributeChangedCallback(_name, oldValue, newValue) {
        // Defensive same-value guard. Per the HTML spec, an attribute change reaction is
        // enqueued whenever setAttribute() runs — including with an unchanged value — so
        // attributeChangedCallback CAN fire on a same-value write. Re-observing on an
        // unchanged attribute would be a wasted observer rebuild, so bail early when the
        // value did not actually change. Kept intentionally; do not remove.
        if (oldValue === newValue)
            return;
        // Only react once connected and in automatic mode. The re-observe goes through the
        // same microtask as the connect-time one (_scheduleObserve), so the autoloader
        // upgrade case (attributeChangedCallback + connectedCallback) and several inputs
        // written in one task rebuild the observer once.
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
        [config.tagNames.resize, WcsResize],
    ]);
}

function bootstrapResize(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { ResizeCore, WcsResize, bootstrapResize, getConfig };
//# sourceMappingURL=index.esm.js.map
