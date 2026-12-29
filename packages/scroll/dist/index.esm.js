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
        scroll: "wcs-scroll",
    },
}, "[@wcstack/scroll] bootstrapScroll");
const config = store.config;
const getConfig = store.getConfig;
const setConfig = store.setConfig;

var pkg = {"name":"@wcstack/scroll","version":"5.3.0"};

/** What the sum of fractions may lack of a whole pixel (0.1 ten times is 0.9999999999999999). */
const ROUNDING = 1e-6;
/**
 * Headless primitive that reads and moves the scroll position of one element, through the wc-bindable protocol.
 *
 * The position is an output and a pair of commands, not a two-way value: a person's scrolling and a write of the state
 * would each rewrite the other's.
 *
 * It is told on the `scroll` event, which the browser sends once a frame, and at once after a command: the event of the
 * command's own move comes a frame later.
 */
class ScrollCore extends EventTarget {
    static wcBindable = {
        protocol: "wc-bindable",
        version: 1,
        properties: [
            { name: "left", event: "wcs-scroll:change", semantics: "state", getter: (e) => e.detail.left },
            { name: "top", event: "wcs-scroll:change", semantics: "state", getter: (e) => e.detail.top },
        ],
        commands: [{ name: "moveTo" }, { name: "moveBy" }],
    };
    _target;
    _element = null;
    _source = null;
    _at = Object.freeze({ left: 0, top: 0 });
    // What moveBy() was asked for and has not moved yet: less than a pixel each way.
    _restX = 0;
    _restY = 0;
    _ready = Promise.resolve();
    constructor(target) {
        super();
        this._target = target ?? this;
    }
    get ready() {
        return this._ready;
    }
    /** The element followed now. */
    get element() {
        return this._element;
    }
    get left() {
        return this._at.left;
    }
    get top() {
        return this._at.top;
    }
    /**
     * Follows `element`, in place of the one it followed, and tells where it is. `source` is what sends its `scroll`
     * events: the document for the page's own scrolling element. Without arguments it does nothing.
     */
    observe(element, source = element) {
        if (element !== undefined) {
            if (element !== this._element) {
                this.dispose();
                this._element = element;
                this._source = source;
                source.addEventListener("scroll", this._read, { passive: true });
            }
            this._read();
        }
        return this._ready;
    }
    /** Stops following. The last position stays. */
    dispose() {
        this._source?.removeEventListener("scroll", this._read);
        this._source = this._element = null;
        this._restX = this._restY = 0;
    }
    /** Moves to a position. A direction given `null` (or no number) stays where it is. */
    moveTo(left, top) {
        this._restX = this._restY = 0;
        this._scroll("scrollTo", { left: finite(left), top: finite(top) });
    }
    /**
     * Moves by a distance. Less than a pixel is kept for the next call: given to `scrollBy()`, some browsers drop it and
     * some round it up, so a speed times a frame's time moved by nothing, or by too much, on a fast display.
     */
    moveBy(x, y) {
        this._restX += finite(x) ?? 0;
        this._restY += finite(y) ?? 0;
        const left = whole(this._restX);
        const top = whole(this._restY);
        this._restX -= left;
        this._restY -= top;
        if (left !== 0 || top !== 0)
            this._scroll("scrollBy", { left, top });
    }
    // (`instant`: a page's `scroll-behavior: smooth` would start an animation with every call)
    _scroll(method, to) {
        this._element?.[method]({ ...to, behavior: "instant" });
        this._read();
    }
    _read = () => {
        if (this._element === null)
            return;
        const { scrollLeft: left, scrollTop: top } = this._element;
        if (left === this._at.left && top === this._at.top)
            return;
        this._at = { left, top };
        this._target.dispatchEvent(new CustomEvent("wcs-scroll:change", { detail: this._at, bubbles: true }));
    };
}
const finite = (n) => (Number.isFinite(n) ? n : undefined);
const whole = (n) => Math.trunc(n + Math.sign(n) * ROUNDING);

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

/**
 * `<wcs-scroll target="#list">`: the scroll position of an element as state, and the commands that move it (issue #946).
 *
 * | `target`           | follows                       | display    |
 * |--------------------|-------------------------------|------------|
 * | omitted            | the first element child       | `contents` |
 * | `"#list"` / a selector | the first match in this root | `none`     |
 * | `"self"`           | the element itself            | `block`    |
 * | `"page"`           | the page                      | `none`     |
 */
class WcsScroll extends HTMLElement {
    static hasConnectedCallbackPromise = true;
    static wcBindable = {
        ...ScrollCore.wcBindable,
        inputs: [{ name: "target", attribute: "target" }],
        // (`observe` finds the target again: it was rendered, or replaced, after this element was connected)
        commands: [...ScrollCore.wcBindable.commands, { name: "observe" }],
    };
    static get observedAttributes() { return ["target"]; }
    _core;
    _connectedCallbackPromise = Promise.resolve();
    _pending = false;
    constructor() {
        super();
        this._core = new ScrollCore(this);
    }
    get target() {
        return this.getAttribute("target") ?? "";
    }
    // (`null` removes the attribute, `undefined` restores the one the element started with: protocol/inputAttribute.ts)
    set target(value) {
        reflectAttribute(this, "target", value);
    }
    get left() {
        return this._core.left;
    }
    get top() {
        return this._core.top;
    }
    get connectedCallbackPromise() {
        return this._connectedCallbackPromise;
    }
    // --- Commands ---
    moveTo(left, top) {
        this._find();
        this._core.moveTo(left, top);
    }
    moveBy(x, y) {
        this._find();
        this._core.moveBy(x, y);
    }
    /** Finds the target now, and follows it. */
    observe() {
        this._pending = false;
        const [element, source, display] = this._resolve();
        this.style.display = display;
        if (element)
            this._core.observe(element, source);
        else
            this._core.dispose();
    }
    // A command finds the target itself when it is not followed yet, has changed, or is not in the page any more.
    _find() {
        if (this.isConnected && (this._pending || !this._core.element?.isConnected))
            this.observe();
    }
    _resolve() {
        const { target, ownerDocument: doc } = this;
        if (target === "page")
            return [doc.scrollingElement ?? doc.documentElement, doc, "none"];
        if (target === "self")
            return [this, undefined, "block"];
        if (target === "")
            return [this.firstElementChild, undefined, "contents"];
        let element = null;
        try {
            element = this.getRootNode().querySelector(target);
        }
        catch { /* never-throw: a selector that cannot be read matches nothing */ }
        // (the page's scrolling element sends no scroll event: the document does)
        return [element, element !== null && element === doc.scrollingElement ? doc : undefined, "none"];
    }
    // --- Lifecycle ---
    // Once, in a microtask, with the inputs as they are then (docs/timing-and-firing-contract.md §23).
    _schedule() {
        if (this._pending)
            return;
        this._pending = true;
        queueMicrotask(() => {
            if (this._pending && this.isConnected)
                this.observe();
            this._pending = false;
        });
    }
    attributeChangedCallback(_name, before, after) {
        if (before !== after && this.isConnected)
            this._schedule();
    }
    connectedCallback() {
        // Re-apply input properties assigned before custom element upgrade.
        upgradeProperties(this);
        this._schedule();
        this._connectedCallbackPromise = this._core.ready;
    }
    // (moved by moveBefore(): nothing stops and nothing starts again — docs/timing-and-firing-contract.md §25)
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
        [config.tagNames.scroll, WcsScroll],
    ]);
}

function bootstrapScroll(userConfig, registry) {
    if (userConfig) {
        setConfig(userConfig);
    }
    registerComponents(registry);
}

export { ScrollCore, WcsScroll, bootstrapScroll, getConfig };
//# sourceMappingURL=index.esm.js.map
