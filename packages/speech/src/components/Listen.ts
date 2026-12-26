import { config } from "../config.js";
import {
  IWcBindable, ListenOptions, ListenPermissionState, WcsListenResultDetail, WcsListenErrorDetail,
} from "../types.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { ListenCore } from "../core/ListenCore.js";
import { registerListenAutoTrigger } from "../listenAutoTrigger.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { reflectAttribute, reflectBooleanAttribute } from "../protocol/inputAttribute.js";

/**
 * `<wcs-listen>` — declarative speech-to-text. Wraps ListenCore and exposes the
 * recognition surface (interim/final transcripts, structured result, listening
 * flag, microphone permission, error) plus the two-phase start/stop/abort
 * commands and a momentary `trigger` for DOM-driven starts.
 *
 * Mirrors `<wcs-geo>`: `manual` suppresses the connect-time auto-start, and the
 * `continuous` attribute selects the auto-restarting session phase.
 */
export class WcsListen extends HTMLElement {
  static hasConnectedCallbackPromise = true;
  static wcBindable: IWcBindable = {
    ...ListenCore.wcBindable,
    properties: [
      ...ListenCore.wcBindable.properties,
      { name: "trigger", event: "wcs-listen:trigger-changed", semantics: "state" },
    ],
    inputs: [
      { name: "lang", attribute: "lang" },
      { name: "continuous", attribute: "continuous" },
      { name: "interim", attribute: "interim" },
      { name: "maxRestarts", attribute: "max-restarts" },
      { name: "manual", attribute: "manual" },
      // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
      // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
      { name: "trigger", initial: "target" },
    ],
    commands: ListenCore.wcBindable.commands,
  };

  private _core: ListenCore;
  private _trigger: boolean = false;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  // _scheduleStart のマイクロタスクが待っている間 true
  private _startPending: boolean = false;
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    // States are wired BEFORE the Core is constructed (unlike the canonical
    // Core-then-internals-then-wireStates order): ListenCore's constructor
    // synchronously dispatches `wcs-listen:unsupported-changed` when the
    // SpeechRecognition API is absent (notably Safari, which ships
    // SpeechSynthesis but not SpeechRecognition), so the listener must already
    // be attached to observe that first (and, in a fixed-support environment,
    // only) event.
    this._internals = this._initInternals();
    this._wireStates({
      "wcs-listen:listening-changed":   (d) => ({ listening: d === true }),
      "wcs-listen:unsupported-changed": (d) => ({ unsupported: d === true }),
      "wcs-listen:error":               (d) => ({ error: d != null }),
    });
    this._core = new ListenCore(this);
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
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

  // --- Attribute accessors ---
  //
  // Setters never let setAttribute stringify null / undefined: `null` removes
  // the attribute (the default), `undefined` restores the attribute the element
  // started with (wc-bindable producer guidance P1; @wcstack/state, React 19
  // and a direct assignment deliver it).

  get lang(): string {
    return this.getAttribute("lang") ?? "";
  }

  set lang(value: string | null | undefined) {
    reflectAttribute(this, "lang", value);
  }

  get continuous(): boolean {
    return this.hasAttribute("continuous");
  }

  set continuous(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "continuous", value);
  }

  get interim(): boolean {
    return this.hasAttribute("interim");
  }

  set interim(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "interim", value);
  }

  get maxRestarts(): number {
    const attr = this.getAttribute("max-restarts");
    if (attr === null || attr.trim() === "") return 0;
    const parsed = Number(attr);
    // A restart *count* is an integer, so floor fractional input (e.g. 1.9 → 1)
    // here too, keeping the getter's value identical to the effective cap the
    // Core applies (ListenCore.start floors it as well). Non-finite/negative → 0.
    return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
  }

  set maxRestarts(value: number | null | undefined) {
    reflectAttribute(this, "max-restarts", value);
  }

  get manual(): boolean {
    return this.hasAttribute("manual");
  }

  set manual(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "manual", value);
  }

  // --- Core delegated getters ---

  get interimTranscript(): string {
    return this._core.interimTranscript;
  }

  get finalTranscript(): string {
    return this._core.finalTranscript;
  }

  get result(): WcsListenResultDetail | null {
    return this._core.result;
  }

  get listening(): boolean {
    return this._core.listening;
  }

  get permission(): ListenPermissionState {
    return this._core.permission;
  }

  get error(): WcsListenErrorDetail | null {
    return this._core.error;
  }

  // Additive Phase 6 taxonomy output (event wcs-listen:error-info-changed),
  // delegated from the Core; declared via the inherited ListenCore.wcBindable.
  get errorInfo(): WcsIoErrorInfo | null {
    return this._core.errorInfo;
  }

  get unsupported(): boolean {
    return this._core.unsupported;
  }

  // --- Command property ---

  get trigger(): boolean {
    return this._trigger;
  }

  set trigger(value: boolean) {
    // Momentary command-property: a false→true write starts a session. Mirrors
    // <wcs-geo>'s trigger. Prefer the command-token protocol (`command.start:
    // $command.listen`) for state-driven starts; this exists for DOM triggers and
    // simple boolean bindings.
    const v = !!value;
    if (v) {
      this._trigger = true;
      this.start();
      this._trigger = false;
      this.dispatchEvent(new CustomEvent("wcs-listen:trigger-changed", { detail: false, bubbles: true }));
    }
  }

  // --- Commands ---

  start(): void {
    this._core.start(this._options());
  }

  stop(): void {
    // 接続時の自動開始の判断待ちなら取り消す — 同じタスクの append → stop() で、後の
    // マイクロタスクが認識を始めないように（判断が同期だった頃は、始めた認識を stop() が
    // 止めていた）。この後の _scheduleStart は新しいマイクロタスクを積む
    this._startPending = false;
    this._core.stop();
  }

  abort(): void {
    // stop() と同じく、接続時の自動開始の判断待ちを取り消す
    this._startPending = false;
    this._core.abort();
  }

  // --- Internal ---

  private _options(): ListenOptions {
    return {
      lang: this.lang,
      continuous: this.continuous,
      interimResults: this.interim,
      maxRestarts: this.maxRestarts,
    };
  }

  // --- Lifecycle ---

  // 接続時の自動開始の判断はマイクロタスクで、そのときの manual / lang / continuous /
  // interim / max-restarts で 1 回だけ行う（timing-and-firing-contract §23）。router は遷移で
  // 同じノードを入れ直し、新しいルートの params から state が入力を書くのはマイクロタスク —
  // その場で start() すると、前の入力で認識を始めていた（docs/seam-apps.md、shift-desk）。
  // 判断のときに DOM の外なら何もしない。判断待ちに stop() / abort() が呼ばれたら取り消す。
  private _scheduleStart(): void {
    if (this._startPending) return;
    this._startPending = true;
    queueMicrotask(() => {
      // stop() / abort() が取り消した（その後に積み直したなら、そちらが判断する）
      if (!this._startPending) return;
      this._startPending = false;
      if (this.isConnected && !this.manual) {
        // Non-blocking auto-start, mirroring <wcs-geo>: start() is fired
        // unconditionally without first awaiting/inspecting the (async) permission
        // state. A `denied` mic surfaces as a `not-allowed` error via the `error`
        // property (and stops auto-restart), rather than the connect path silently
        // suppressing the start. This keeps the permission model declarative and
        // consistent with geolocation. Use `manual` to require an explicit start.
        this.start();
      }
    });
  }

  connectedCallback(): void {
    // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
    upgradeProperties(this);
    this.style.display = "none";
    if (config.autoTrigger) {
      registerListenAutoTrigger();
    }
    // observe() (re-)establishes the permission subscription and returns the
    // readiness promise for SSR; it wraps reinitPermission() (idempotent). It reads
    // no input, so it stays here; only the auto-start decision is deferred.
    this._connectedCallbackPromise = this._core.observe();
    this._scheduleStart();
  }

  // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
  // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
  // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    this._core.dispose();
  }
}
