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
    readonly pointerDrag: string;
}
interface IWritableTagNames {
    pointerDrag?: string;
}
interface IConfig {
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    tagNames?: IWritableTagNames;
}

/** From the pointer to each visible edge of the target. Negative past the edge. */
interface WcsPointerDragInset {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}
/** What `start`, `move`, `end` and `cancelled` carry. Copies only: no element. */
interface WcsPointerDragDetail {
    /** The grabbed element's `data-*` attributes, as they were when it was grabbed. */
    readonly data: Readonly<Record<string, string>>;
    /** The pointer in the target's content: from its top left corner, with what is scrolled away. */
    readonly x: number;
    readonly y: number;
    /** From where it was grabbed, scrolling included. */
    readonly dx: number;
    readonly dy: number;
    /** The `data-*` attributes of the `drop` element under the pointer. */
    readonly over: Readonly<Record<string, string>> | null;
    readonly inset: WcsPointerDragInset;
    /** `"mouse"`, `"touch"` or `"pen"`. */
    readonly pointerType: string;
    readonly altKey: boolean;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
}
/** Value types for PointerDragCore (headless) — the observable properties. */
interface WcsPointerDragCoreValues {
    dragging: boolean;
    start: WcsPointerDragDetail;
    move: WcsPointerDragDetail;
    end: WcsPointerDragDetail;
    cancelled: WcsPointerDragDetail;
}
/** Value types for the Shell (`<wcs-pointer-drag>`): the Core's outputs and the inputs. */
type WcsPointerDragValues = WcsPointerDragCoreValues & {
    target: string;
    handle: string;
    drop: string;
    threshold: number;
};

declare function bootstrapPointerDrag(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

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
declare class PointerDragCore extends EventTarget {
    static wcBindable: IWcBindable;
    /** A selector of what can be grabbed. Empty: the whole element. */
    handle: string;
    /** A selector of what `over` looks for under the pointer. */
    drop: string;
    threshold: number;
    private _target;
    private _element;
    private _press;
    private _dragging;
    private _ready;
    constructor(target?: EventTarget);
    get ready(): Promise<void>;
    /** The element whose drags are followed now. */
    get element(): Element | null;
    get dragging(): boolean;
    /** Follows the drags in `element`, in place of the one it followed. Without arguments it does nothing. */
    observe(element?: Element): Promise<void>;
    /** Stops following. A drag is cancelled. */
    dispose(): void;
    /** Gives the drag up: `cancelled` is told, and nothing more of it. */
    cancel(): void;
    private _release;
    private _drag;
    private _tell;
    private _down;
    private _move;
    private _begin;
    private _say;
    private _up;
    private _swallowClick;
    private _lost;
    private _lostCapture;
    private _key;
    private _scrolled;
    private _touch;
    private _place;
    private _detail;
    private _over;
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
declare class WcsPointerDrag extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _internals;
    private _connectedCallbackPromise;
    private _pending;
    private _root;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get target(): string;
    set target(value: string | null | undefined);
    get handle(): string;
    set handle(value: string | null | undefined);
    get drop(): string;
    set drop(value: string | null | undefined);
    get threshold(): number;
    set threshold(value: number | null | undefined);
    get dragging(): boolean;
    get connectedCallbackPromise(): Promise<void>;
    cancel(): void;
    private _observe;
    private _resolve;
    private _schedule;
    attributeChangedCallback(name: string, before: string | null, after: string | null): void;
    connectedCallback(): void;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

declare global {
    interface HTMLElementTagNameMap {
        "wcs-pointer-drag": WcsPointerDrag;
    }
}

export { PointerDragCore, WcsPointerDrag, bootstrapPointerDrag, getConfig };
export type { IWritableConfig, IWritableTagNames, WcsPointerDragCoreValues, WcsPointerDragDetail, WcsPointerDragInset, WcsPointerDragValues };
