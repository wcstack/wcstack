import { config } from "../config.js";
import { IWcBindable } from "../types.js";
import { TimerCore } from "../core/TimerCore.js";
import { registerAutoTrigger } from "../autoTrigger.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { reflectAttribute, reflectBooleanAttribute } from "../protocol/inputAttribute.js";

export class Timer extends HTMLElement {
  static hasConnectedCallbackPromise = true;
  static wcBindable: IWcBindable = {
    ...TimerCore.wcBindable,
    properties: [
      ...TimerCore.wcBindable.properties,
      { name: "trigger", event: "wcs-timer:trigger-changed", semantics: "state" },
    ],
    // Shell-level settable surface. `attribute` is a purely descriptive hint
    // (per SPEC-extensions.md the binding core does not act on it) naming the
    // mirrored HTML attribute, matching <wcs-geo> / <wcs-debounce>. `trigger` is a
    // momentary command-property with no backing attribute, so it carries no hint
    // (same as those packages). `start` / `stop` / `reset` / `pause` / `resume`
    // commands are inherited from the Core above.
    inputs: [
      { name: "interval", attribute: "interval" },
      { name: "once", attribute: "once" },
      { name: "repeat", attribute: "repeat" },
      { name: "immediate", attribute: "immediate" },
      { name: "manual", attribute: "manual" },
      // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
      // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
      { name: "trigger", initial: "target" },
    ],
  };
  static get observedAttributes(): string[] { return ["interval"]; }

  private _core: TimerCore;
  private _trigger: boolean = false;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  // _scheduleStart のマイクロタスクが待っている間 true
  private _startPending = false;
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new TimerCore(this);
    this._internals = this._initInternals();
    this._wireStates({
      "wcs-timer:running-changed": (d) => ({ running: d === true }),
    });
  }

  // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
  // wc-bindable (not a bind target); see README "CSS styling with :state()".
  // MUST NOT return the live CustomStateSet (that would let callers write
  // states from outside, defeating the point of :state() being read-only).
  get debugStates(): string[] {
    return this._internals ? [...this._internals.states] : [];
  }

  private _initInternals(): ElementInternals | null {
    // never-throw (async-io-node-guidelines.md §3.6): attachInternals is absent
    // in happy-dom / older environments, and pre-125 Chromium rejects
    // non-dashed state names from states.add() (probed and discarded here).
    // Either case silently disables reflection — the component still works,
    // it just doesn't expose :state() selectors.
    try {
      if (typeof this.attachInternals !== "function") return null;
      const internals = this.attachInternals();
      internals.states.add("wcs-probe");
      internals.states.delete("wcs-probe");
      return internals;
    } catch {
      return null;
    }
  }

  private _wireStates(map: Record<string, (detail: any) => Record<string, boolean>>): void {
    if (this._internals === null) return;
    const states = this._internals.states;
    for (const [event, toStates] of Object.entries(map)) {
      this.addEventListener(event, (e) => {
        const debug = this.hasAttribute("debug-states");
        for (const [name, on] of Object.entries(toStates((e as CustomEvent).detail))) {
          try {
            if (on) { states.add(name); } else { states.delete(name); }
          } catch { /* never-throw */ }
          if (debug) this.toggleAttribute(`data-wcs-state-${name}`, on);
        }
      });
    }
  }

  // SSR (§4.1/§4.4): the Shell exposes the Core's readiness so a server-side
  // renderer can await the connect-time probe before snapshotting. The timer has
  // no async probe (observe() resolves immediately), but the contract is uniform
  // across IO nodes.
  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Attribute accessors ---
  //
  // Input setters never let setAttribute stringify null / undefined: `null`
  // removes the attribute (the documented default), `undefined` restores the
  // attribute the element started with (wc-bindable producer guidance P1;
  // @wcstack/state, React 19 and a direct assignment deliver it). An `interval`
  // write still goes through attributeChangedCallback, so a running timer swaps
  // to the restored / default period in place.

  get interval(): number {
    const attr = this.getAttribute("interval");
    if (attr === null || attr.trim() === "") return 1000;
    // Strict parse via Number() (unlike parseInt, "100px" -> NaN, not 100),
    // matching <wcs-geo> / <wcs-debounce>. Fall back to the 1000ms default for any
    // invalid period — not only NaN but also 0 / negative values, which would
    // otherwise reach setInterval as a hot loop and break resume()'s modulo
    // arithmetic in the Core.
    const parsed = Number(attr);
    return (Number.isFinite(parsed) && parsed > 0) ? parsed : 1000;
  }

  set interval(value: number | null | undefined) {
    reflectAttribute(this, "interval", value);
  }

  get once(): boolean {
    return this.hasAttribute("once");
  }

  set once(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "once", value);
  }

  get repeat(): number {
    const attr = this.getAttribute("repeat");
    if (attr === null || attr.trim() === "") return 0;
    // Strict parse via Number() ("3px" -> NaN, not 3), matching <wcs-geo> /
    // <wcs-debounce>. Normalise any non-positive / non-numeric value to 0
    // (= unlimited), mirroring the `interval` getter. Without this a negative
    // `repeat="-3"` would leak through to start(); harmless today (Core treats
    // `_repeat <= 0` as unlimited) but the asymmetry is a trap.
    const parsed = Number(attr);
    return (Number.isFinite(parsed) && parsed > 0) ? parsed : 0;
  }

  set repeat(value: number | null | undefined) {
    reflectAttribute(this, "repeat", value);
  }

  get immediate(): boolean {
    return this.hasAttribute("immediate");
  }

  set immediate(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "immediate", value);
  }

  get manual(): boolean {
    return this.hasAttribute("manual");
  }

  set manual(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "manual", value);
  }

  // --- Core delegated getters ---

  get tick(): number {
    return this._core.tick;
  }

  get elapsed(): number {
    return this._core.elapsed;
  }

  get running(): boolean {
    return this._core.running;
  }

  // --- Command property ---

  get trigger(): boolean {
    return this._trigger;
  }

  set trigger(value: boolean) {
    // Momentary command-property: a false→true write starts the timer. Mirrors
    // the trigger flag on <wcs-fetch> / <wcs-ws>. Prefer the command-token
    // protocol (`command.start: $command.tick`) for state-driven starts; this
    // exists mainly for the DOM click trigger and simple boolean bindings.
    const v = !!value;
    if (v) {
      this._trigger = true;
      this.start();
      this._trigger = false;
      // The `trigger-changed` event reports the momentary flag returning to
      // false, i.e. that the trigger property *changed* — it is deliberately not
      // gated on whether start() actually began a new run. This keeps the
      // wcBindable `trigger` property's change-notification semantics consistent
      // (every false→true write produces exactly one change-back event), even
      // when start() was a no-op because the timer was already running.
      this.dispatchEvent(new CustomEvent("wcs-timer:trigger-changed", {
        detail: false,
        bubbles: true,
      }));
    }
  }

  // --- Commands ---

  start(): void {
    // `once` is sugar for "fire exactly one tick": map it to repeat=1, but let an
    // explicit repeat attribute win when both are present.
    const repeat = this.repeat > 0 ? this.repeat : (this.once ? 1 : 0);
    this._core.start({
      interval: this.interval,
      repeat,
      immediate: this.immediate,
    });
  }

  stop(): void {
    // 同じタスクで接続の後に止められたら、待っている自動開始も取り消す
    // （同期で start していた頃は、start → stop で止まったままだった）
    this._startPending = false;
    this._core.stop();
  }

  reset(): void {
    // reset も止める命令: 待っている自動開始を取り消す（stop と同じ）
    this._startPending = false;
    this._core.reset();
  }

  pause(): void {
    // 接続時の自動開始が待っているなら、ここでそのときの入力で判断してから止める。
    // 同期で start していた頃と同じく、append → pause() は resume() できる一時停止になる
    if (this._startPending) {
      this._startPending = false;
      if (this.isConnected && !this.manual) {
        this.start();
      }
    }
    this._core.pause();
  }

  resume(): void {
    this._core.resume();
  }

  // --- Lifecycle ---

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    // Live interval changes swap the underlying setInterval period in place.
    // `tick` / `elapsed` and the per-run `repeat` progress are preserved — we
    // deliberately do NOT stop()+start(), which would re-run start() and
    // re-evaluate per-run options (re-firing `immediate` and re-baselining
    // `repeat`). `running` alone gates this: swapping the period is orthogonal to
    // *how* the timer was started, so a `manual` timer the user has explicitly
    // started gets live period changes too. A non-running timer needs no swap —
    // its next start() picks up the new attribute as plain config.
    if (name === "interval" && oldValue !== newValue && this.isConnected && this.running) {
      this._core.changeInterval(this.interval);
    }
  }

  connectedCallback(): void {
    // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
    upgradeProperties(this);
    this.style.display = "none";
    if (config.autoTrigger) {
      registerAutoTrigger();
    }
    // Establish monitoring (§3.5). observe() is a no-op that resolves once ready;
    // expose it as connectedCallbackPromise for SSR. (The auto-start below runs in a
    // microtask queued before any caller can await this promise, so it still
    // precedes the awaiter.)
    this._connectedCallbackPromise = this._core.observe();
    this._scheduleStart();
  }

  // 自動開始の判断はマイクロタスクで、そのときの manual / interval / repeat / once /
  // immediate で 1 回だけ行う（timing-and-firing-contract §23）。router は遷移で同じノードを
  // 入れ直し、新しいルートの params から state が入力を書くのはマイクロタスク — その場で
  // start すると、前の入力で動き出し（immediate なら前の入力で 1 tick 発火し）、manual も
  // 前のままで判断していた（docs/seam-apps.md、shift-desk）。その時点で外れていれば何もしない。
  private _scheduleStart(): void {
    if (this._startPending) return;
    this._startPending = true;
    queueMicrotask(() => {
      // stop() / reset() が取り消した（そのあと同じタスクで積み直されたら、それが判断する）
      if (!this._startPending) return;
      this._startPending = false;
      if (this.isConnected && !this.manual) {
        this.start();
      }
    });
  }

  // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
  // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
  // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    // dispose() stops the timer and bumps the generation so a callback already
    // queued cannot fire onto a disconnected element (§3.5 / §4.4).
    this._core.dispose();
  }
}
