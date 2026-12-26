import { config } from "../config.js";
import { IWcBindable, GeoOptions, GeoPermissionState, WcsGeoPositionDetail, WcsGeoCoords, WcsGeoErrorDetail } from "../types.js";
import { GeolocationCore } from "../core/GeolocationCore.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { registerAutoTrigger } from "../autoTrigger.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { reflectAttribute, reflectBooleanAttribute } from "../protocol/inputAttribute.js";

// Named WcsGeolocation (not `Geolocation`) so the class does not shadow the
// global DOM `Geolocation` interface (the type of `navigator.geolocation`), and
// to match the <wcs-ws> convention (WcsWebSocket). The public export keeps the
// `WcsGeolocation` name unchanged, so this rename is non-breaking.
export class WcsGeolocation extends HTMLElement {
  static hasConnectedCallbackPromise = true;
  static wcBindable: IWcBindable = {
    ...GeolocationCore.wcBindable,
    properties: [
      ...GeolocationCore.wcBindable.properties,
      { name: "trigger", event: "wcs-geo:trigger-changed", semantics: "state" },
    ],
    // Shell-level settable surface. Each input carries its mirrored `attribute`
    // hint (boolean flags reflect idempotently, so a binding system that writes
    // through inputs[].attribute is safe), following the <wcs-ws> convention.
    // `trigger` has no attribute — it is a momentary command-property, not a
    // declarative attribute. The `getCurrentPosition` / `watchPosition` /
    // `clearWatch` commands are declared below.
    inputs: [
      { name: "highAccuracy", attribute: "high-accuracy" },
      { name: "timeout", attribute: "timeout" },
      { name: "maximumAge", attribute: "maximum-age" },
      { name: "watch", attribute: "watch" },
      { name: "manual", attribute: "manual" },
      // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
      // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
      { name: "trigger", initial: "target" },
    ],
    // The Core's `watch` command is renamed to `watchPosition` on the Shell so it
    // does not collide with the `watch` boolean attribute accessor (same pattern
    // as <wcs-ws>, where the `send` command becomes `sendMessage` to free the
    // `send` setter). `getCurrentPosition` / `clearWatch` are unchanged.
    commands: [
      { name: "getCurrentPosition", async: true },
      { name: "watchPosition" },
      { name: "clearWatch" },
    ],
  };

  private _core: GeolocationCore;
  private _trigger: boolean = false;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  // connectedCallback が張った connectedCallbackPromise を解く関数。接続時の判断を下す
  // _scheduleLocate のマイクロタスクが（その前に外れたときは disconnectedCallback が）呼ぶ。
  private _connectResolve: ((value: void | PromiseLike<void>) => void) | null = null;
  // _scheduleLocate のマイクロタスクが待っている間 true
  private _locatePending: boolean = false;
  // 接続時の判断待ちに clearWatch() が呼ばれたら true — その判断は watch でも監視を始めない
  private _watchCancelled: boolean = false;
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new GeolocationCore(this);
    this._internals = this._initInternals();
    this._wireStates({
      "wcs-geo:watching-changed": (d) => ({ watching: d === true }),
      "wcs-geo:loading-changed": (d) => ({ loading: d === true }),
      "wcs-geo:error": (d) => ({ error: d != null }),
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
    // never-throw (docs/custom-state-reflection-design.md §3.4): attachInternals
    // is absent in happy-dom / older environments, and pre-125 Chromium rejects
    // non-dashed state names from states.add() (probed and discarded here).
    // Either case silently disables reflection — the component still works, it
    // just doesn't expose :state() selectors.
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
  // Input setters never let setAttribute stringify null / undefined (an
  // "undefined" timeout would silently fall back to Infinity): `null` removes the
  // attribute (the default), `undefined` restores the attribute the element
  // started with (wc-bindable producer guidance P1; @wcstack/state, React 19
  // and a direct assignment deliver it).

  get highAccuracy(): boolean {
    return this.hasAttribute("high-accuracy");
  }

  set highAccuracy(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "high-accuracy", value);
  }

  get timeout(): number {
    const attr = this.getAttribute("timeout");
    if (attr === null || attr.trim() === "") return Infinity;
    // Strict parse via Number() (unlike parseInt, "10px" -> NaN, not 10). Fall
    // back to the API default (Infinity = no timeout) for any non-finite or
    // negative value, matching the README "invalid values fall back to default".
    const parsed = Number(attr);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : Infinity;
  }

  set timeout(value: number | null | undefined) {
    reflectAttribute(this, "timeout", value);
  }

  get maximumAge(): number {
    const attr = this.getAttribute("maximum-age");
    if (attr === null || attr.trim() === "") return 0;
    // Strict parse via Number() (unlike parseInt, "10px" -> NaN, not 10). Fall
    // back to the API default (0 = never use a cached fix) for any non-finite or
    // negative value, matching the README "invalid values fall back to default".
    const parsed = Number(attr);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  set maximumAge(value: number | null | undefined) {
    reflectAttribute(this, "maximum-age", value);
  }

  get watch(): boolean {
    return this.hasAttribute("watch");
  }

  set watch(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "watch", value);
  }

  get manual(): boolean {
    return this.hasAttribute("manual");
  }

  set manual(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "manual", value);
  }

  // --- Core delegated getters ---

  get position(): WcsGeoPositionDetail | null {
    return this._core.position;
  }

  get latitude(): number | null {
    return this._core.latitude;
  }

  get longitude(): number | null {
    return this._core.longitude;
  }

  get accuracy(): number | null {
    return this._core.accuracy;
  }

  get coords(): WcsGeoCoords | null {
    return this._core.coords;
  }

  get timestamp(): number | null {
    return this._core.timestamp;
  }

  get watching(): boolean {
    return this._core.watching;
  }

  get loading(): boolean {
    return this._core.loading;
  }

  get error(): WcsGeoErrorDetail | null {
    return this._core.error;
  }

  get errorInfo(): WcsIoErrorInfo | null {
    return this._core.errorInfo;
  }

  get permission(): GeoPermissionState {
    return this._core.permission;
  }

  // wc-bindable connectedCallbackPromise protocol: resolves once the connect-time
  // acquisition settles, so SSR (@wcstack/server render.ts) waits for the first
  // fix before snapshotting the HTML. Mirrors Fetch.connectedCallbackPromise. The
  // connect-time decision runs in a microtask (_scheduleLocate), so the promise is
  // armed in connectedCallback and settled there; in `watch` / `manual` modes there
  // is no one-shot connect-time fix to await, so it resolves once the decision ran.
  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Command property ---

  get trigger(): boolean {
    return this._trigger;
  }

  set trigger(value: boolean) {
    // Momentary command-property: a false→true write requests a single fix.
    // Mirrors the trigger flag on <wcs-timer> / <wcs-ws>. Prefer the
    // command-token protocol (`command.getCurrentPosition: $command.locate`) for
    // state-driven acquisition; this exists mainly for the DOM click trigger and
    // simple boolean bindings.
    const v = !!value;
    if (v) {
      this._trigger = true;
      // Fire-and-forget: getCurrentPosition() never rejects (failures surface via
      // the `error` property), so the returned promise is intentionally dropped.
      void this.getCurrentPosition();
      this._trigger = false;
      this.dispatchEvent(new CustomEvent("wcs-geo:trigger-changed", {
        detail: false,
        bubbles: true,
      }));
    }
  }

  // --- Commands ---

  getCurrentPosition(): Promise<void> {
    return this._core.getCurrentPosition(this._options());
  }

  watchPosition(): void {
    this._core.watch(this._options());
  }

  clearWatch(): void {
    // 接続時の判断待ちなら、その連続監視を取り消す — 同じタスクの append → clearWatch() で、
    // 後のマイクロタスクが監視を始めないように（判断が同期だった頃は、始めた監視を
    // clearWatch() が止めていた）。一発取得は以前と同じく取り消さない。入れ直せば、次の
    // 判断は watch に従う
    if (this._connectResolve !== null) this._watchCancelled = true;
    this._core.clearWatch();
  }

  // --- Internal ---

  private _options(): GeoOptions {
    return {
      enableHighAccuracy: this.highAccuracy,
      timeout: this.timeout,
      maximumAge: this.maximumAge,
    };
  }

  // --- Lifecycle ---

  // 接続時の取得の判断はマイクロタスクで、そのときの manual / watch / high-accuracy /
  // timeout / maximum-age で 1 回だけ行う（timing-and-firing-contract §23）。router は遷移で
  // 同じノードを入れ直し、新しいルートの params から state が入力を書くのはマイクロタスク —
  // その場で取得すると、前の入力で getCurrentPosition / watchPosition を起こしていた
  // （docs/seam-apps.md、shift-desk）。
  private _scheduleLocate(): void {
    if (this._locatePending) return;
    this._locatePending = true;
    queueMicrotask(() => {
      this._locatePending = false;
      const resolveConnect = this._connectResolve;
      this._connectResolve = null;
      // 判断の前に外れた要素は何もしない（disconnectedCallback が解いて null にした）
      if (resolveConnect === null) return;
      const watchCancelled = this._watchCancelled;
      this._watchCancelled = false;
      if (this.manual) {
        resolveConnect();
      } else if (this.watch) {
        // `watch` attribute selects the default phase: continuous monitoring vs a
        // single fix on connect. 判断待ちに clearWatch() が呼ばれていたら始めない
        if (!watchCancelled) this.watchPosition();
        resolveConnect();
      } else {
        // Track only the one-shot connect-time fix so SSR can await it.
        // getCurrentPosition() never rejects (failures surface via `error`), so no
        // .catch() is needed.
        resolveConnect(this.getCurrentPosition());
      }
    });
  }

  connectedCallback(): void {
    // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
    upgradeProperties(this);
    this.style.display = "none";
    if (config.autoTrigger) {
      registerAutoTrigger();
    }
    // Revive permission tracking after a reconnect (reparenting). No-op on the
    // first connect since the constructor already subscribed; only re-subscribes
    // when disconnectedCallback's dispose() tore the subscription down. It reads no
    // input, so it stays here; only the acquisition decision is deferred.
    this._core.reinitPermission();
    // connectedCallbackPromise は接続時の判断（と一発取得）が済むまでを表す。判断は
    // マイクロタスクなので、ここで張って _scheduleLocate で解く
    this._connectedCallbackPromise = new Promise<void>((resolve) => {
      this._connectResolve = resolve;
    });
    this._scheduleLocate();
  }

  // moveBefore() で動かされたとき（並べ替えで動くリストの行）: この要素のすることは置かれた場所に
  // よらないので、何も止めず、何も始め直さない。connectedMoveCallback が無いと、ブラウザは代わりに
  // disconnectedCallback と connectedCallback を呼ぶ（docs/timing-and-firing-contract.md §25）
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    // 判断の前に外れたら、張った connectedCallbackPromise をここで解く — 同じタスクで
    // 入れ直されると次の connectedCallback が張り替えるので、待つ側が取り残されないように
    this._connectResolve?.();
    this._connectResolve = null;
    this._watchCancelled = false;
    this._core.clearWatch();
    this._core.dispose();
  }
}
