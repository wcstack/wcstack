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
        viewTransition: "wcs-view-transition",
    },
}, "[@wcstack/view-transition] bootstrapViewTransition");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/view-transition","version":"5.7.0"};

// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/transition-runner.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// transition-runner protocol — how a package that mutates the DOM hands that
// mutation to whoever is arbitrating view transitions on the page.
//
// @wcstack/state and @wcstack/router must not depend on @wcstack/view-transition
// (zero runtime dependencies, independently publishable), so the arbiter installs
// itself on a well-known global symbol and the participants look it up lazily.
// No arbiter installed means the mutation is invoked directly, synchronously —
// byte-for-byte the behavior these packages had before the protocol existed.
//
// docs/view-transition-design.md §4 is the normative description.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/transition-runner.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/transitionRunner.ts). Those copies are generated — do not edit them.
/**
 * Global key the arbiter installs itself under. `Symbol.for` so independently
 * loaded copies of this file (two CDN bundles on one page) still agree.
 */
const TRANSITION_RUNNER_KEY = Symbol.for("wcstack.transition-runner");
/**
 * The installed arbiter, or null when there is none, it speaks a version this
 * reader does not, or it does not accept this participant.
 *
 * Looked up on every call rather than cached: the tag can be added, removed, or
 * reconfigured at any point in a page's life, and a stale cache would either
 * animate what the author just switched off or miss what they switched on.
 */
function getTransitionRunner(source) {
    const candidate = globalThis[TRANSITION_RUNNER_KEY];
    if (candidate === undefined || candidate === null)
        return null;
    if (candidate.protocol !== "wcs-transition-runner")
        return null;
    if (typeof candidate.version !== "number" || candidate.version < 1)
        return null;
    if (typeof candidate.run !== "function")
        return null;
    if (typeof candidate.accepts !== "function" || !candidate.accepts(source))
        return null;
    return candidate;
}
/**
 * Run `mutate` under the installed arbiter, or directly when there is none.
 *
 * Returns `undefined` in the no-arbiter case instead of a resolved promise: the
 * state drain calls this on every batch, and awaiting is a caller's choice, not
 * an allocation the common path should pay for. `await` accepts both.
 */
function runTransition(source, mutate, types) {
    const runner = getTransitionRunner(source);
    if (runner === null) {
        mutate();
        return undefined;
    }
    return runner.run(mutate, { source, types });
}

const DEFAULT_NAMING_LIMIT = 200;
const DEFAULT_PARTICIPANTS = ["router", "state"];
function toError(value) {
    return value instanceof Error ? value : new Error(String(value));
}
/**
 * Accept both the array form and the space-separated string an attribute (or a
 * `data-wcs` binding) produces. The Core is a public export, so `core.types = "a b"`
 * is a call an adopter can make — and without normalizing it here that string
 * would degrade into single characters (`new Set("router")` contains no
 * `"router"`, so `accepts()` would answer false for every participant).
 */
function toStringList(value) {
    if (typeof value === "string") {
        return value.split(/\s+/).filter((token) => token !== "");
    }
    return [...value];
}
function prefersReducedMotion() {
    // never-throw: matchMedia is absent in happy-dom and in non-browser hosts.
    try {
        const mm = globalThis.matchMedia;
        if (typeof mm !== "function")
            return false;
        return mm.call(globalThis, "(prefers-reduced-motion: reduce)").matches === true;
    }
    catch {
        return false;
    }
}
/**
 * Whether `startViewTransition({ update, types })` is understood. Detected on
 * `ViewTransition.prototype`, because passing the object form to an
 * implementation that only accepts a callback would throw at the call site —
 * after the browser has already decided it has no update callback to run.
 */
function supportsTypes() {
    try {
        const ctor = globalThis.ViewTransition;
        return ctor !== undefined && "types" in ctor.prototype;
    }
    catch {
        return false;
    }
}
/**
 * Headless view-transition arbiter — the single place on a page that decides
 * whether a DOM mutation animates, and what happens when two of them collide.
 *
 * It is not an I/O node: nothing is read from a device and there is no data to
 * bind. It is a *policy* node. Participants (`@wcstack/router`, `@wcstack/state`)
 * never import it; they find it through the transition-runner protocol on a
 * well-known global symbol and hand it a mutation to run
 * (docs/view-transition-design.md §4).
 *
 * The one invariant everything else is subordinate to: **a mutation handed to
 * `run()` is applied exactly once**, whatever is decided about animating it. An
 * unsupported browser, a hidden tab, a document not drawn yet, reduced motion, a
 * colliding transition and a `startViewTransition` that throws all end in the
 * mutation running — the page
 * must never be left showing stale DOM because an animation could not be played.
 */
class ViewTransitionCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "active", event: "wcs-view-transition:active-changed", semantics: "state" },
            { name: "error", event: "wcs-view-transition:error", semantics: "state" },
        ],
        commands: [
            { name: "skip" },
        ],
    };
    _target;
    _mode = "latest";
    _naming = "manual";
    _namingLimit = DEFAULT_NAMING_LIMIT;
    _reducedMotion = "skip";
    _types = [];
    _disabled = false;
    _participants = new Set(DEFAULT_PARTICIPANTS);
    _active = false;
    _error = null;
    /** The document has drawn a frame (see _documentPainted). */
    _painted = false;
    _watchingPaint = false;
    /** Requests waiting for the microtask flush that starts a transition. */
    _pending = null;
    _flushScheduled = false;
    /**
     * The batch handed to the running transition while its update callback has not
     * fired yet. Non-null means "capturing": a request arriving now still joins this
     * batch, which is both the coalescing window and the only ordering guarantee
     * that keeps a later `exhaust`/`latest` request from applying ahead of it.
     */
    _batch = null;
    _transition = null;
    _queue = [];
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    // --- transition-runner protocol surface ---
    get protocol() {
        return "wcs-transition-runner";
    }
    get version() {
        return 1;
    }
    get naming() {
        return this._naming;
    }
    set naming(value) {
        this._naming = value === "auto" ? "auto" : "manual";
    }
    get namingLimit() {
        return this._namingLimit;
    }
    set namingLimit(value) {
        this._namingLimit = Number.isFinite(value) && value >= 0 ? Math.floor(value) : DEFAULT_NAMING_LIMIT;
    }
    accepts(source) {
        return this._participants.has(source);
    }
    /**
     * Install this core as the page's arbiter. Returns false (and warns) when
     * another one already holds the slot — two arbiters would each think they own
     * the exclusion, which is precisely the thing an arbiter exists to prevent.
     */
    install() {
        const slot = globalThis;
        const current = slot[TRANSITION_RUNNER_KEY];
        if (current !== undefined && current !== null && current !== this) {
            console.warn("[@wcstack/view-transition] a transition runner is already installed; " +
                "this element is inert. Use one <wcs-view-transition> per document.");
            return false;
        }
        slot[TRANSITION_RUNNER_KEY] = this;
        // Watch for the first frame from now: the first request often comes long after
        // it (a click), when Chromium may still not have reported a Paint Timing entry,
        // and it must not be applied without its transition.
        this._documentPainted();
        return true;
    }
    /** Release the arbiter slot, but only if it is still ours. */
    uninstall() {
        const slot = globalThis;
        if (slot[TRANSITION_RUNNER_KEY] === this) {
            delete slot[TRANSITION_RUNNER_KEY];
        }
    }
    // --- configuration ---
    get mode() {
        return this._mode;
    }
    set mode(value) {
        this._mode = value === "queue" || value === "exhaust" ? value : "latest";
    }
    get reducedMotion() {
        return this._reducedMotion;
    }
    set reducedMotion(value) {
        this._reducedMotion = value === "animate" ? "animate" : "skip";
    }
    get types() {
        return this._types;
    }
    set types(value) {
        this._types = toStringList(value);
    }
    get disabled() {
        return this._disabled;
    }
    set disabled(value) {
        this._disabled = value === true;
    }
    get participants() {
        return [...this._participants];
    }
    set participants(value) {
        const list = toStringList(value);
        this._participants = new Set(list.length > 0 ? list : DEFAULT_PARTICIPANTS);
    }
    // --- observable outputs ---
    get active() {
        return this._active;
    }
    get error() {
        return this._error;
    }
    // --- commands ---
    /**
     * Finish the running transition now. Per spec the update callback still runs if
     * it has not yet, so skipping loses the animation and never the DOM update.
     */
    skip() {
        this._transition?.skipTransition();
    }
    // --- the protocol entry point ---
    run(mutate, _options) {
        if (!this._canTransition()) {
            return this._applyNow(mutate);
        }
        return new Promise((resolve, reject) => {
            const entry = { mutate, resolve, reject };
            // Capturing: the running transition has not called its update callback yet,
            // so this mutation can still ride along — and must, or it would be applied
            // before mutations that were requested earlier.
            if (this._batch !== null) {
                this._batch.push(entry);
                return;
            }
            if (this._transition !== null && this._mode === "exhaust") {
                this._settle(entry);
                return;
            }
            (this._pending ??= []).push(entry);
            this._schedule();
        });
    }
    dispose() {
        this.uninstall();
        // Anything still unapplied belongs to a page that is going away; apply it so
        // the DOM does not stay behind the state that asked for the change.
        //
        // Order is request order, and that is why the capturing batch has to be taken
        // first: its mutations were requested *before* everything in _pending and
        // _queue, but they are the ones still waiting on a frame. Settling only the
        // later two would apply them out of order. Clearing _batch also turns the
        // running transition's update callback into a no-op, which is what keeps
        // "applied exactly once" true across a dispose.
        const capturing = this._batch;
        this._batch = null;
        const abandoned = [...(capturing ?? []), ...(this._pending ?? []), ...this._queue.flat()];
        this._pending = null;
        this._queue = [];
        for (const entry of abandoned) {
            this._settle(entry);
        }
    }
    // --- internals ---
    _canTransition() {
        if (this._disabled)
            return false;
        const doc = globalThis.document;
        if (doc === undefined || typeof doc.startViewTransition !== "function") {
            return false;
        }
        // SSR: no transition is started while rendering on the server (G5). The gate
        // lives here rather than in each participant because the protocol is public —
        // a third-party participant has no reason to know wcstack's SSR marker, and
        // the arbiter is the one place that owns the policy. `@wcstack/server` sets
        // the attribute on its own document and it never reaches the client HTML.
        if (doc.documentElement?.hasAttribute("data-wcs-server") === true)
            return false;
        // A hidden tab gets no rendering opportunities, so the update callback would
        // not run until the page is looked at again — the DOM would silently freeze
        // for as long as the tab stays in the background. Apply straight through.
        if (doc.hidden === true)
            return false;
        if (this._reducedMotion === "skip" && prefersReducedMotion())
            return false;
        // Before the document has drawn its first frame there is nothing on screen to
        // transition from, and Chromium holds that first frame — static text included —
        // until the update callback runs: data fetched on load kept a page blank for
        // 0.2–2.5 s (docs/seam-apps.md, city-library). Apply straight through, as the
        // router and state do with their initial render.
        if (!this._documentPainted())
            return false;
        return true;
    }
    /**
     * Whether the document has drawn a frame: a Paint Timing entry says so
     * (`first-paint` in Chromium, `first-contentful-paint` everywhere), and so does a
     * task queued from the first `requestAnimationFrame` after the first request —
     * it runs once that frame is drawn. Remembered once true.
     */
    _documentPainted() {
        if (this._painted)
            return true;
        const perf = globalThis.performance;
        if (typeof perf?.getEntriesByType === "function" && perf.getEntriesByType("paint").length > 0) {
            return (this._painted = true);
        }
        const raf = globalThis.requestAnimationFrame;
        // never-freeze: no host has startViewTransition without requestAnimationFrame,
        // but if one did, waiting for a frame would hold every transition back for good.
        if (typeof raf !== "function")
            return (this._painted = true);
        if (!this._watchingPaint) {
            this._watchingPaint = true;
            raf.call(globalThis, () => {
                setTimeout(() => { this._painted = true; }, 0);
            });
        }
        return false;
    }
    _applyNow(mutate) {
        try {
            mutate();
        }
        catch (error) {
            return Promise.reject(error);
        }
        return Promise.resolve();
    }
    _settle(entry) {
        try {
            entry.mutate();
            entry.resolve();
        }
        catch (error) {
            entry.reject(error);
        }
    }
    _schedule() {
        if (this._flushScheduled)
            return;
        this._flushScheduled = true;
        queueMicrotask(() => this._flush());
    }
    _flush() {
        this._flushScheduled = false;
        const batch = this._pending;
        this._pending = null;
        if (batch === null || batch.length === 0)
            return;
        if (this._transition !== null) {
            if (this._mode === "queue") {
                this._queue.push(batch);
                return;
            }
            if (this._mode === "exhaust") {
                for (const entry of batch) {
                    this._settle(entry);
                }
                return;
            }
            // "latest": starting a new transition skips the running one, and the
            // running one is past its update callback (a capturing batch is joined in
            // run(), never reaching here), so ordering holds.
        }
        this._start(batch);
    }
    _start(batch) {
        const doc = globalThis.document;
        const start = doc.startViewTransition;
        this._batch = batch;
        const update = () => {
            const running = this._batch;
            this._batch = null;
            if (running === null)
                return;
            for (const entry of running) {
                this._settle(entry);
            }
        };
        let transition;
        try {
            transition = this._types.length > 0 && supportsTypes()
                ? start.call(doc, { update, types: [...this._types] })
                : start.call(doc, update);
        }
        catch (error) {
            // Could not even start: apply the mutations rather than lose them.
            this._batch = null;
            this._setError(toError(error));
            for (const entry of batch) {
                this._settle(entry);
            }
            return;
        }
        this._transition = transition;
        this._setError(null);
        this._setActive(true);
        // `finished` rejects when the update callback throws — it cannot here, since
        // _settle catches per entry — and `ready` rejects whenever the transition is
        // skipped, which is routine. Both are attached defensively so a routine skip
        // never surfaces as an unhandled rejection.
        const done = () => this._onFinished(transition);
        transition.finished.then(done, done);
        transition.ready.then(undefined, () => { });
        transition.updateCallbackDone.then(undefined, () => { });
    }
    _onFinished(transition) {
        // A superseded transition ("latest") still settles; only the current one owns
        // the active flag and the queue.
        if (this._transition !== transition)
            return;
        this._transition = null;
        this._setActive(false);
        const next = this._queue.shift();
        if (next !== undefined) {
            this._start(next);
        }
    }
    _setActive(value) {
        if (this._active === value)
            return;
        this._active = value;
        this._dispatch("wcs-view-transition:active-changed", value);
    }
    _setError(error) {
        if (this._error === error)
            return;
        this._error = error;
        this._dispatch("wcs-view-transition:error", error);
    }
    _dispatch(type, detail) {
        this._target.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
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
 * A token-list input (`types`, `participants`) as its attribute value: the array
 * form joins with spaces, which is exactly what the Core splits a string on.
 * `null` / `undefined` pass through for the reflect helper to interpret.
 */
function tokenListAttribute(value) {
    if (value == null || typeof value === "string")
        return value;
    return [...value].join(" ");
}
/**
 * `<wcs-view-transition>` — the page's view-transition policy node.
 *
 * It renders nothing and binds no data. It declares *how* the DOM changes that
 * `@wcstack/router` and `@wcstack/state` make should animate, and it is the single
 * arbiter that decides what happens when two of those changes collide. Dropping
 * the tag on a page is the opt-in; removing it restores the framework's original
 * synchronous behavior exactly (docs/view-transition-design.md §3, G1/G2).
 *
 * ```html
 * <wcs-view-transition for="router" mode="latest"></wcs-view-transition>
 * ```
 *
 * The animation itself is written in CSS against `::view-transition-*`. This tag
 * starts and arbitrates transitions; it never describes one.
 */
class WcsViewTransition extends HTMLElement {
    static observedAttributes = [
        "mode", "naming", "naming-limit", "reduced-motion", "types", "disabled", "for",
    ];
    // `properties` and `commands` come from the Core through the spread, so a
    // member added there cannot be missed here. Only `inputs` — the attribute
    // surface, which exists on the element and not on the Core — is declared.
    static wcBindable = {
        ...ViewTransitionCore.wcBindable,
        inputs: [
            { name: "disabled", attribute: "disabled" },
            { name: "mode", attribute: "mode" },
            { name: "naming", attribute: "naming" },
            { name: "namingLimit", attribute: "naming-limit" },
            { name: "reducedMotion", attribute: "reduced-motion" },
            { name: "types", attribute: "types" },
            { name: "participants", attribute: "for" },
        ],
    };
    _core;
    _internals = null;
    _installed = false;
    constructor() {
        super();
        this._core = new ViewTransitionCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, {
            "wcs-view-transition:active-changed": (d) => ({ active: d === true }),
            "wcs-view-transition:error": (d) => ({ error: d != null }),
        });
    }
    /** The headless arbiter, for direct (non-DOM) use. */
    get core() {
        return this._core;
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
    // wc-bindable. MUST NOT return the live CustomStateSet.
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- inputs ---
    //
    // Every input setter writes its attribute, and the attribute is what reaches
    // the Core (`_applyAttribute`), so the attribute and the Core never disagree:
    // a property write survives a reconnect (`_syncAllAttributes` re-applies the
    // attribute, which now holds it) and outlives an authored attribute when it was
    // assigned before upgrade. `null` removes the attribute (the documented default)
    // and `undefined` restores the attribute the element started with (wc-bindable
    // producer guidance P1; @wcstack/state, React 19 and a direct assignment
    // deliver it). Neither is ever written as "null" / "undefined". The getters
    // keep returning the Core's parsed value.
    get disabled() {
        return this._core.disabled;
    }
    set disabled(value) {
        // Only `true` disables, as before; any other value (null included) enables.
        reflectBooleanAttribute(this, "disabled", value === undefined ? undefined : value === true);
        this._applyFromAttribute("disabled");
    }
    get mode() {
        return this._core.mode;
    }
    set mode(value) {
        reflectAttribute(this, "mode", value);
        this._applyFromAttribute("mode");
    }
    get naming() {
        return this._core.naming;
    }
    set naming(value) {
        reflectAttribute(this, "naming", value);
        this._applyFromAttribute("naming");
    }
    get namingLimit() {
        return this._core.namingLimit;
    }
    set namingLimit(value) {
        reflectAttribute(this, "naming-limit", value);
        this._applyFromAttribute("naming-limit");
    }
    get reducedMotion() {
        return this._core.reducedMotion;
    }
    set reducedMotion(value) {
        reflectAttribute(this, "reduced-motion", value);
        this._applyFromAttribute("reduced-motion");
    }
    get types() {
        return this._core.types;
    }
    set types(value) {
        reflectAttribute(this, "types", tokenListAttribute(value));
        this._applyFromAttribute("types");
    }
    get participants() {
        return this._core.participants;
    }
    set participants(value) {
        reflectAttribute(this, "for", tokenListAttribute(value));
        this._applyFromAttribute("for");
    }
    // --- observable outputs ---
    get active() {
        return this._core.active;
    }
    get error() {
        return this._core.error;
    }
    // --- commands ---
    skip() {
        this._core.skip();
    }
    // --- lifecycle ---
    connectedCallback() {
        upgradeProperties(this);
        this._syncAllAttributes();
        this._installed = this._core.install();
    }
    disconnectedCallback() {
        if (this._installed) {
            // dispose(), not uninstall(): a mutation already handed to this arbiter must
            // still be applied even though the page just removed its policy tag.
            this._core.dispose();
            this._installed = false;
        }
    }
    attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue)
            return;
        this._applyAttribute(name, newValue);
    }
    /**
     * Apply the attributes present at connect time. A property assigned before
     * upgrade (Angular's `[prop]`, Lit's `.prop=`, or plain `el.mode = ...`) has just
     * been replayed through the setter by `upgradeProperties`, which wrote it to the
     * attribute, so what is applied here already includes it. Absent ones are skipped
     * rather than applied as null, so a value set on the Core directly (`el.core`)
     * is not reset by a reconnect. Removing an attribute still resets, via
     * `attributeChangedCallback`.
     */
    _syncAllAttributes() {
        for (const name of WcsViewTransition.observedAttributes) {
            const value = this.getAttribute(name);
            if (value === null)
                continue;
            this._applyAttribute(name, value);
        }
    }
    /**
     * Carry an attribute a setter has just written to the Core. When the write
     * changed the attribute, `attributeChangedCallback` has already done this;
     * repeating it is harmless, and it covers a write that left the attribute as it
     * was while the Core had been set to something else through `el.core`.
     */
    _applyFromAttribute(name) {
        this._applyAttribute(name, this.getAttribute(name));
    }
    _applyAttribute(name, value) {
        switch (name) {
            case "mode":
                this._core.mode = (value ?? "latest");
                break;
            case "naming":
                this._core.naming = (value ?? "manual");
                break;
            case "naming-limit":
                this._core.namingLimit = value === null ? Number.NaN : Number(value);
                break;
            case "reduced-motion":
                this._core.reducedMotion = (value ?? "skip");
                break;
            case "types":
                this._core.types = value ?? "";
                break;
            case "disabled":
                this._core.disabled = value !== null;
                break;
            case "for":
                this._core.participants = value ?? "";
                break;
        }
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
        [config.tagNames.viewTransition, WcsViewTransition],
    ]);
}

function bootstrapViewTransition(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { TRANSITION_RUNNER_KEY, ViewTransitionCore, WcsViewTransition, bootstrapViewTransition, getConfig, getTransitionRunner, runTransition };
//# sourceMappingURL=index.esm.js.map
