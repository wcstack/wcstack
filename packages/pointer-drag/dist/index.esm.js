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
        pointerDrag: "wcs-pointer-drag",
    },
}, "[@wcstack/pointer-drag] bootstrapPointerDrag");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/pointer-drag","version":"5.5.0"};

/** How far a pointer moves before it drags, in px: a click whose hand shook stays a click. */
const DEFAULT_THRESHOLD = 4;
/** Where a press edits, or picks, and does not drag. */
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/**
 * Headless primitive that follows the drags of one pointer in one element, through the wc-bindable protocol.
 *
 * It tells what was grabbed and how far it went, never an element: `start`, `move`, `end` and `cancelled` carry copies
 * of the `data-*` attributes and positions, so what handles them needs no DOM.
 *
 * - A press becomes a drag once it has moved by `threshold`. Until then nothing is told and the page's `click` arrives.
 *   A drag is not followed by a `click`.
 * - The element captures the pointer, not the handle: a handle rendered again during the drag does not end it.
 * - What scrolls under a pointer that stays moves the drag too: `move` is told on `scroll`.
 */
class PointerDragCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "dragging", event: "wcs-pointer-drag:dragging-changed", semantics: "state" },
            { name: "start", event: "wcs-pointer-drag:start", semantics: "event" },
            { name: "move", event: "wcs-pointer-drag:move", semantics: "event" },
            { name: "end", event: "wcs-pointer-drag:end", semantics: "event" },
            { name: "cancelled", event: "wcs-pointer-drag:cancelled", semantics: "event" },
        ],
        inputs: [{ name: "handle" }, { name: "drop" }, { name: "threshold" }],
        commands: [{ name: "cancel" }],
    };
    /** A selector of what can be grabbed. Empty: the whole element. */
    handle = "";
    /** A selector of what `over` looks for under the pointer. */
    drop = "";
    threshold = DEFAULT_THRESHOLD;
    _target;
    _element = null;
    _press = null;
    _dragging = false;
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    /** The element whose drags are followed now. */
    get element() {
        return this._element;
    }
    get dragging() {
        return this._dragging;
    }
    /** Follows the drags in `element`, in place of the one it followed. Without arguments it does nothing. */
    observe(element) {
        if (element !== undefined && element !== this._element) {
            this.dispose();
            this._element = element;
            element.addEventListener("pointerdown", this._down);
            // (listened for before a finger is down: a browser may decide by then whether it can scroll without asking)
            element.addEventListener("touchmove", this._touch, { passive: false });
        }
        return this._ready;
    }
    /** Stops following. A drag is cancelled. */
    dispose() {
        this.cancel();
        this._release();
        this._element?.removeEventListener("pointerdown", this._down);
        this._element?.removeEventListener("touchmove", this._touch);
        this._element = null;
    }
    /** Gives the drag up: `cancelled` is told, and nothing more of it. */
    cancel() {
        const press = this._press;
        if (press === null || press.phase === "over")
            return;
        if (press.phase === "pressed") {
            this._release();
            return;
        }
        press.phase = "over";
        this._drag(false);
        if (press.told !== null)
            this._tell("cancelled", press.told);
    }
    _release() {
        this._press?.listening.abort();
        this._press = null;
    }
    _drag(dragging) {
        this._dragging = dragging;
        this._tell("dragging-changed", dragging);
    }
    _tell(name, detail) {
        this._target.dispatchEvent(new CustomEvent(`wcs-pointer-drag:${name}`, { detail, bubbles: true }));
    }
    // --- The pointer ---
    _down = (event) => {
        const element = this._element;
        if (event.button !== 0 || !event.isPrimary || (this._press !== null && this._press.phase !== "over"))
            return;
        const path = event.composedPath();
        const inside = path.slice(0, path.indexOf(element) + 1);
        const handle = this.handle === "" ? element : inside.find((node) => matches(node, this.handle));
        if (handle === undefined || inside.slice(0, inside.indexOf(handle)).some((node) => matches(node, EDITABLE)))
            return;
        this._release();
        const listening = new AbortController();
        const { clientX, clientY } = event;
        const { x, y } = this._place(event);
        this._press = {
            id: event.pointerId, handle, data: data(handle), clientX, clientY, x, y, last: event, told: null, phase: "pressed", listening,
        };
        const on = (target, type, listener, passive = false) => target.addEventListener(type, listener, { capture: true, passive, signal: listening.signal });
        const doc = element.ownerDocument;
        on(doc, "pointermove", this._move);
        on(doc, "pointerup", this._up);
        on(doc, "pointercancel", this._lost);
        on(doc, "lostpointercapture", this._lostCapture);
        on(doc, "keydown", this._key);
        // The press neither selects text nor starts the browser's own drag (of an image, a link or a selection).
        on(doc, "selectstart", prevent);
        on(doc, "dragstart", prevent);
        // What a finger touched keeps its touch events also when it is not in the page any more.
        on(inside[0], "touchmove", this._touch);
        on(doc, "scroll", this._scrolled, true);
        // (an element's scroll event does not leave a shadow tree)
        const root = element.getRootNode();
        if (root !== doc)
            on(root, "scroll", this._scrolled, true);
    };
    _move = (event) => {
        const press = this._press;
        if (event.pointerId !== press.id)
            return;
        // (no button is down any more: the release happened where the page was not told)
        if (event.buttons === 0) {
            this._lost(event);
            return;
        }
        press.last = event;
        if (press.phase === "pressed") {
            if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < this.threshold)
                return;
            this._begin(press, event);
        }
        this._say("move", press);
    };
    _begin(press, event) {
        press.phase = "dragging";
        try {
            this._element.setPointerCapture(press.id);
        }
        catch { /* never-throw: a pointer made by a script cannot be captured */ }
        this._drag(true);
        if (press.phase !== "dragging")
            return; // (cancelled by who was told)
        press.told = { ...this._detail(press, event), over: this._over(press, press), x: press.x, y: press.y, dx: 0, dy: 0 };
        this._tell("start", press.told);
    }
    // Tells where the drag is now, unless it was cancelled meanwhile.
    _say(name, press) {
        if (press.phase !== "dragging")
            return;
        press.told = this._detail(press, press.last);
        this._tell(name, press.told);
    }
    _up = (event) => {
        const press = this._press;
        if (event.pointerId !== press.id)
            return;
        const { phase } = press;
        this._release();
        if (phase === "pressed")
            return;
        this._swallowClick();
        if (phase === "over")
            return;
        press.told = this._detail(press, event);
        this._drag(false);
        this._tell("end", press.told);
    };
    // The `click` of a drag's release comes in the same task as the release, if it comes.
    _swallowClick() {
        const view = this._element.ownerDocument.defaultView;
        const swallow = (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        view.addEventListener("click", swallow, true);
        setTimeout(() => view.removeEventListener("click", swallow, true));
    }
    _lost = (event) => {
        if (event.pointerId !== this._press.id)
            return;
        this.cancel();
        this._release();
    };
    // (a finger's pointer is captured by what it touched at first: that loss is the drag's own capture)
    _lostCapture = (event) => {
        if (this._press.phase === "dragging" && (event.target === this._element || !this._element.isConnected))
            this._lost(event);
    };
    _key = (event) => {
        if (event.key !== "Escape" || !this._dragging)
            return;
        event.preventDefault(); // (the dialog around it stays open)
        this.cancel();
    };
    _scrolled = () => this._say("move", this._press);
    // Keeps a finger's drag from scrolling, which would end it with `pointercancel`. A `touch-action` the page gave the
    // handle says what the browser may do, and is followed instead.
    _touch = (event) => {
        const press = this._press;
        if (press === null || !event.cancelable)
            return;
        const { touchAction } = getComputedStyle(press.handle);
        if (!touchAction || touchAction === "auto" || touchAction === "manipulation")
            event.preventDefault();
    };
    // --- Where it is ---
    _place({ clientX, clientY }) {
        const element = this._element;
        // The page's scrolling element is seen through the window: its own box scrolls away.
        const page = element === element.ownerDocument.scrollingElement;
        const box = page ? { left: 0, top: 0, width: 0, height: 0 } : element.getBoundingClientRect();
        const left = clientX - box.left - element.clientLeft;
        const top = clientY - box.top - element.clientTop;
        return {
            x: left + element.scrollLeft,
            y: top + element.scrollTop,
            // (an SVG shape and an inline element have no client size)
            inset: { left, top, right: (element.clientWidth || box.width) - left, bottom: (element.clientHeight || box.height) - top },
        };
    }
    _detail(press, event) {
        const { x, y, inset } = this._place(event);
        const { pointerType, altKey, ctrlKey, metaKey, shiftKey } = event;
        return {
            data: press.data, x, y, dx: x - press.x, dy: y - press.y, over: this._over(press, event), inset,
            pointerType, altKey, ctrlKey, metaKey, shiftKey,
        };
    }
    // What is under the pointer, looking through the handle: it often moves with the pointer.
    _over({ handle }, { clientX, clientY }) {
        if (this.drop === "")
            return null;
        const root = this._element.getRootNode();
        const under = root.elementsFromPoint?.(clientX, clientY).find((node) => handle === this._element || !handle.contains(node));
        try {
            return data(under?.closest(this.drop));
        }
        catch {
            return null; // never-throw: a selector that cannot be read matches nothing
        }
    }
}
const prevent = (event) => event.preventDefault();
const data = (element) => element ? { ...element.dataset } : null;
// (what an event passes through is not only elements)
const matches = (node, selector) => {
    try {
        return node.matches?.(selector) ?? false;
    }
    catch {
        return false; // never-throw: a selector that cannot be read matches nothing
    }
};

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
 * `<wcs-pointer-drag target="#chart" handle=".bar">`: what a pointer drags, and how far, as events (issue #947).
 *
 * | `target`            | drags in                         | display    |
 * |---------------------|----------------------------------|------------|
 * | omitted             | the first element child          | `contents` |
 * | `"#chart"` / a selector | the first match in this root | `none`     |
 * | `"self"`            | the element itself               | `block`    |
 * | `"page"`            | the page                         | `none`     |
 */
class WcsPointerDrag extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...PointerDragCore.wcBindable,
        inputs: [
            { name: "target", attribute: "target" },
            { name: "handle", attribute: "handle" },
            { name: "drop", attribute: "drop" },
            { name: "threshold", attribute: "threshold" },
        ],
    };
    static get observedAttributes() { return ["target", "handle", "drop", "threshold"]; }
    _core;
    _internals;
    _connectedCallbackPromise = Promise.resolve();
    _pending = false;
    _root = null;
    constructor() {
        super();
        this._core = new PointerDragCore(this);
        this._internals = attachCssStates(this);
        wireCssStates(this, this._internals, { "wcs-pointer-drag:dragging-changed": (dragging) => ({ dragging }) });
    }
    // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of wc-bindable (not a bind target); see
    // README "CSS styling with :state()". MUST NOT return the live CustomStateSet.
    get debugStates() {
        return readDebugStates(this._internals);
    }
    // --- Inputs ---
    // (`null` removes the attribute, `undefined` restores the one the element started with: protocol/inputAttribute.ts)
    get target() {
        return this.getAttribute("target") ?? "";
    }
    set target(value) {
        reflectAttribute(this, "target", value);
    }
    get handle() {
        return this.getAttribute("handle") ?? "";
    }
    set handle(value) {
        reflectAttribute(this, "handle", value);
    }
    get drop() {
        return this.getAttribute("drop") ?? "";
    }
    set drop(value) {
        reflectAttribute(this, "drop", value);
    }
    get threshold() {
        const value = this.getAttribute("threshold")?.trim() || NaN;
        return Number(value) >= 0 ? Number(value) : DEFAULT_THRESHOLD;
    }
    set threshold(value) {
        reflectAttribute(this, "threshold", value);
    }
    // --- Output ---
    get dragging() {
        return this._core.dragging;
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Command ---
    cancel() {
        this._core.cancel();
    }
    // --- The target ---
    _observe = () => {
        this._pending = false;
        const [element, display] = this._resolve();
        this.style.display = display;
        if (element)
            void this._core.observe(element);
        else
            this._core.dispose();
    };
    _resolve() {
        const { target, ownerDocument: doc } = this;
        if (target === "page")
            return [doc.scrollingElement ?? doc.documentElement, "none"];
        if (target === "self")
            return [this, "block"];
        if (target === "")
            return [this.firstElementChild, "contents"];
        try {
            return [this.getRootNode().querySelector(target), "none"];
        }
        catch {
            return [null, "none"]; // never-throw: a selector that cannot be read matches nothing
        }
    }
    // Once, in a microtask, with the inputs as they are then (docs/timing-and-firing-contract.md §23).
    _schedule() {
        if (this._pending)
            return;
        this._pending = true;
        queueMicrotask(() => {
            if (this._pending && this.isConnected)
                this._observe();
            this._pending = false;
        });
    }
    // --- Lifecycle ---
    attributeChangedCallback(name, before, after) {
        if (before === after)
            return;
        if (name === "target") {
            if (this.isConnected)
                this._schedule();
        }
        else {
            this._core[name] = this[name];
        }
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this._schedule();
        // Every press finds the target again, before it reaches it: it may have been rendered, or replaced, since.
        this._root = this.getRootNode();
        this._root.addEventListener("pointerdown", this._observe, true);
        this._connectedCallbackPromise = this._core.ready;
    }
    // (moved by moveBefore(): nothing stops and nothing starts again — docs/timing-and-firing-contract.md §25)
    connectedMoveCallback() { }
    disconnectedCallback() {
        this._root?.removeEventListener("pointerdown", this._observe, true);
        this._root = null;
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
        [config.tagNames.pointerDrag, WcsPointerDrag],
    ]);
}

function bootstrapPointerDrag(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { PointerDragCore, WcsPointerDrag, bootstrapPointerDrag, getConfig };
//# sourceMappingURL=index.esm.js.map
