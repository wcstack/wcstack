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
    readonly timer: string;
}
interface IWritableTagNames {
    timer?: string;
}
interface IConfig {
    readonly autoTrigger: boolean;
    readonly triggerAttribute: string;
    readonly tagNames: ITagNames;
}
interface IWritableConfig {
    autoTrigger?: boolean;
    triggerAttribute?: string;
    tagNames?: IWritableTagNames;
}

/**
 * Payload carried by the `wcs-timer:tick` event.
 * `count` is the number of ticks fired since the last reset; `elapsed` is the
 * milliseconds the timer has been running since the last reset.
 */
interface WcsTimerTickDetail {
    count: number;
    elapsed: number;
}
/**
 * Value types for TimerCore (headless) — the observable state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 *
 * @example
 * ```typescript
 * const core = new TimerCore();
 * bind(core, (name: keyof WcsTimerCoreValues, value) => { ... });
 * ```
 */
interface WcsTimerCoreValues {
    tick: number;
    elapsed: number;
    running: boolean;
}
/**
 * Value types for the Shell (`<wcs-timer>`) — identical observable surface to
 * the Core, plus the DOM-driven `trigger` command-property.
 */
interface WcsTimerValues extends WcsTimerCoreValues {
    trigger: boolean;
}
interface WcsTimerInputs {
    interval: number;
    once: boolean;
    repeat: number;
    immediate: boolean;
    manual: boolean;
    trigger: boolean;
}
interface WcsTimerCoreCommands {
    start(options?: {
        interval?: number;
        repeat?: number;
        immediate?: boolean;
    }): void;
    stop(): void;
    reset(): void;
    pause(): void;
    resume(): void;
}
interface WcsTimerCommands {
    start(): void;
    stop(): void;
    reset(): void;
    pause(): void;
    resume(): void;
}

declare function bootstrapTimer(userConfig?: IWritableConfig, registry?: CustomElementRegistry): void;

declare function getConfig(): IConfig;

interface TimerStartOptions {
    interval?: number;
    repeat?: number;
    immediate?: boolean;
}
/**
 * Headless timer primitive. A thin, framework-agnostic wrapper around
 * `setInterval` exposed through the wc-bindable protocol: it streams `tick`
 * (a monotonically increasing counter), `elapsed` (running time in ms) and a
 * `running` flag, and is driven by the `start` / `stop` / `reset` / `pause` /
 * `resume` commands.
 *
 * `tick` and `elapsed` are both surfaced via the single `wcs-timer:tick` event
 * (read through getters, mirroring how FetchCore exposes value/status from one
 * `wcs-fetch:response` event), so an observer that binds either property is
 * notified on every fire.
 */
declare class TimerCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _target;
    private _timerId;
    private _gen;
    private _runGen;
    private _ready;
    private _tick;
    private _running;
    private _paused;
    private _runStartTick;
    private _interval;
    private _repeat;
    private _accumulatedElapsed;
    private _segmentStart;
    private _periodStart;
    private _remaining;
    constructor(target?: EventTarget);
    get tick(): number;
    get elapsed(): number;
    get running(): boolean;
    get ready(): Promise<void>;
    observe(): Promise<void>;
    dispose(): void;
    private _dispatchTick;
    private _setRunning;
    private _tellRunning;
    start(options?: TimerStartOptions): void;
    changeInterval(interval: number): void;
    stop(): void;
    reset(): void;
    pause(): void;
    resume(): void;
    private _isRun;
    private _armInterval;
    private _onResumeBoundary;
    private _fire;
    private _clearTimer;
    private _foldElapsed;
    private _currentElapsed;
}

declare class Timer extends HTMLElement {
    static hasConnectedCallbackPromise: boolean;
    static wcBindable: IWcBindable;
    static get observedAttributes(): string[];
    private _core;
    private _trigger;
    private _connectedCallbackPromise;
    private _startPending;
    private _internals;
    constructor();
    get debugStates(): string[];
    private _initInternals;
    private _wireStates;
    get connectedCallbackPromise(): Promise<void>;
    get interval(): number;
    set interval(value: number | null | undefined);
    get once(): boolean;
    set once(value: boolean | null | undefined);
    get repeat(): number;
    set repeat(value: number | null | undefined);
    get immediate(): boolean;
    set immediate(value: boolean | null | undefined);
    get manual(): boolean;
    set manual(value: boolean | null | undefined);
    get tick(): number;
    get elapsed(): number;
    get running(): boolean;
    get trigger(): boolean;
    set trigger(value: boolean);
    start(): void;
    stop(): void;
    reset(): void;
    pause(): void;
    resume(): void;
    attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void;
    connectedCallback(): void;
    private _scheduleStart;
    connectedMoveCallback(): void;
    disconnectedCallback(): void;
}

declare global {
    interface HTMLElementTagNameMap {
        "wcs-timer": Timer;
    }
}

export { TimerCore, Timer as WcsTimer, bootstrapTimer, getConfig };
export type { IWritableConfig, IWritableTagNames, TimerStartOptions, WcsTimerCommands, WcsTimerCoreCommands, WcsTimerCoreValues, WcsTimerInputs, WcsTimerTickDetail, WcsTimerValues };
