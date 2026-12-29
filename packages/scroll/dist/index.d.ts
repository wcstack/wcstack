/**
 * Observation semantics of a `properties` entry.
 *
 *   "state"  — current value. A snapshot may cache it, and equality-based dedupe is safe.
 *   "event"  — occurrence. Repeated identical payloads are distinct occurrences; never dedupe.
 *   "handle" — live / opaque resource with its own lifecycle (e.g. MediaStream). Not
 *              snapshot-safe and not necessarily serializable; consumers need an explicit
 *              ref / callback surface rather than a value slot.
 */
type WcBindableSemantics = "state" | "event" | "handle";
interface IWcBindableProperty {
    readonly name: string;
    readonly event: string;
    readonly getter?: (event: Event) => any;
    /**
     * Optional, additive, forward-compatible. An absent value means **unspecified**, NOT
     * "state": a reader that finds no `semantics` MUST keep the behavior it had before this
     * field existed (deliver the update as-is; do not start deduping, caching or serializing
     * on assumption). Only an explicit value licenses a reader to change its handling.
     */
    readonly semantics?: WcBindableSemantics;
}
interface IWcBindableInput {
    readonly name: string;
    readonly attribute?: string;
    /**
     * Which side holds the input's value when a binding to it is established — meaningful only for an input also
     * declared in `properties` (a two-way member). `"source"` (the meaning of an absent field): the binding's source.
     * `"target"`: the element — it may already hold a value an application must not overwrite (one it loaded,
     * restored, or is producing). A binding applier that honors it does not apply the first evaluation while the
     * element's value is not `undefined`, and takes the element's value as the previous evaluation (writing it to the
     * source of a two-way binding); while it is `undefined`, it applies the first evaluation as for `"source"`.
     * Later evaluations are applied as usual. Proposed upstream as wc-bindable-protocol#67 (not part of the
     * specification yet: a reader that does not know it skips it).
     */
    readonly initial?: "target" | "source";
}
interface IWcBindableCommand {
    readonly name: string;
    readonly async?: boolean;
    /**
     * The declared members — entries of `properties` or of `inputs` — whose current value must be
     * truthy for the command to be carried out (wc-bindable 0.11, SPEC-extensions § The `requires`
     * hint). A declaration for tooling, documentation and diagnostics: the element still settles a
     * call made anyway as it documents, and an applier must not skip or drop a call because of it.
     * Do not list a member whose legitimate values include a falsy one (`0`, `""`, `false`), and
     * keep an input listed here readable.
     */
    readonly requires?: readonly string[];
}
interface IWcBindable {
    readonly protocol: "wc-bindable";
    /** Integer protocol version. All versions >= 1 are core-compatible. */
    readonly version: number;
    readonly properties: readonly IWcBindableProperty[];
    readonly inputs?: readonly IWcBindableInput[];
    readonly commands?: readonly IWcBindableCommand[];
}

interface ITagNames {
    readonly scroll: string;
}
interface IWritableTagNames {
    scroll?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

/** What `wcs-scroll:change` carries: `scrollLeft` / `scrollTop`. Never changed after it was told. */
interface WcsScrollPosition {
    readonly left: number;
    readonly top: number;
}
/** Value types for ScrollCore (headless) — the observable state properties. */
type WcsScrollCoreValues = WcsScrollPosition;
/** Value types for the Shell (`<wcs-scroll>`): the Core's outputs and `target`. */
type WcsScrollValues = WcsScrollCoreValues & {
    target: string;
};

declare function bootstrapScroll(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare const getConfig: () => IConfig;

/**
 * Headless primitive that reads and moves the scroll position of one element, through the wc-bindable protocol.
 *
 * The position is an output and a pair of commands, not a two-way value: a person's scrolling and a write of the state
 * would each rewrite the other's.
 *
 * It is told on the `scroll` event, which the browser sends once a frame, and at once after a command: the event of the
 * command's own move comes a frame later.
 */
declare class ScrollCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _element;
    private _source;
    private _at;
    private _restX;
    private _restY;
    private _ready;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    /** The element followed now. */
    get element(): Element | null;
    get left(): number;
    get top(): number;
    /**
     * Follows `element`, in place of the one it followed, and tells where it is. `source` is what sends its `scroll`
     * events: the document for the page's own scrolling element. Without arguments it does nothing.
     */
    observe(element?: Element, source?: EventTarget): Promise<void>;
    /** Stops following. The last position stays. */
    dispose(): void;
    /** Moves to a position. A direction given `null` (or no number) stays where it is. */
    moveTo(left?: number | null, top?: number | null): void;
    /**
     * Moves by a distance. Less than a pixel is kept for the next call: given to `scrollBy()`, some browsers drop it and
     * some round it up, so a speed times a frame's time moved by nothing, or by too much, on a fast display.
     */
    moveBy(x?: number | null, y?: number | null): void;
    private _scroll;
    private _read;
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
declare class WcsScroll extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _connectedCallbackPromise;
    private _pending;
    constructor();
    get target(): string;
    set target(value: string | null | undefined);
    get left(): number;
    get top(): number;
    get connectedCallbackPromise(): Promise<void>;
    moveTo(left?: number | null, top?: number | null): void;
    moveBy(x?: number | null, y?: number | null): void;
    /** Finds the target now, and follows it. */
    observe(): void;
    private _find;
    private _resolve;
    private _schedule;
    attributeChangedCallback(_name: string, before: string | null, after: string | null): void;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

declare global {
    interface HTMLElementTagNameMap {
        "wcs-scroll": WcsScroll;
    }
}

export { ScrollCore, WcsScroll, bootstrapScroll, getConfig };
export type { IWritableConfig, IWritableTagNames, WcsScrollCoreValues, WcsScrollPosition, WcsScrollValues };
