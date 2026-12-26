import { IWcBindable, IntersectOptions, WcsIntersectEntry } from "../types.js";
import { IntersectionCore } from "../core/IntersectionCore.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { reflectAttribute, reflectBooleanAttribute } from "../protocol/inputAttribute.js";

/**
 * `<wcs-intersect>` — declarative IntersectionObserver.
 *
 * The `target` attribute is the single knob that decides both *what* is observed
 * and how the element renders (it never injects a layout box unless asked):
 *
 * | `target`        | observes              | display     | use case          |
 * |-----------------|-----------------------|-------------|-------------------|
 * | omitted         | first element child   | `contents`  | lazy-load wrapper |
 * | `"#hero"` / sel | the matched element   | `none`      | scrollspy (single)|
 * | `"self"`        | the element itself    | `block`     | infinite-scroll   |
 *
 * `display:contents` means wrapping a child injects no box of its own (so a
 * `<wcs-intersect><img></wcs-intersect>` does not disturb a flex/grid parent);
 * only the explicit `target="self"` sentinel takes a box.
 */
export class WcsIntersect extends HTMLElement {
  // SSR (§4.4): the first observation is established in a microtask after connect
  // (timing-and-firing-contract §23) with no async probe, but the Shell still
  // exposes connectedCallbackPromise so the state binder can await it uniformly
  // across all IO nodes before snapshotting.
  static hasConnectedCallbackPromise = true;
  // Only attributes that change *what or how* we observe trigger a re-observe.
  // `once` is intentionally excluded: it is evaluated at intersection fire time
  // (in `_onChange`), so toggling it takes effect without re-observing — and a
  // re-observe on its change would be a pure no-op (same target, same options).
  // `manual` is also excluded: it is a connect-time policy ("don't auto-observe
  // on connect"), not a live switch that should start/stop an active observation.
  static observedAttributes = ["target", "root", "root-margin", "threshold"];

  static wcBindable: IWcBindable = {
    ...IntersectionCore.wcBindable,
    properties: [
      ...IntersectionCore.wcBindable.properties,
      { name: "trigger", event: "wcs-intersect:trigger-changed", semantics: "state" },
    ],
    // Shell-level settable surface. Each input carries its mirrored `attribute`
    // hint; `trigger` has none — it is a momentary command-property, not a
    // declarative attribute. The observe / reobserve / unobserve / disconnect /
    // reset commands are inherited from the Core via the spread above.
    inputs: [
      { name: "target", attribute: "target" },
      { name: "root", attribute: "root" },
      { name: "rootMargin", attribute: "root-margin" },
      { name: "threshold", attribute: "threshold" },
      { name: "once", attribute: "once" },
      { name: "manual", attribute: "manual" },
      // the element holds the trigger (false) when a binding is made: a binder's seed of true does not run it on load
      // (`initial: "target"`, proposed upstream as wc-bindable-protocol#67; @wcstack/state reads it since 5.0)
      { name: "trigger", initial: "target" },
    ],
    // Core の commands をそのまま継承（単一情報源）。<wcs-sse>/<wcs-broadcast> と同型。
    // spread でも継承されるが、Core に command 追加時の追従漏れを防ぐため明示参照する。
    commands: IntersectionCore.wcBindable.commands,
  };

  private _core: IntersectionCore;
  private _trigger: boolean = false;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _internals: ElementInternals | null = null;
  // _scheduleObserve のマイクロタスクが待っている間 true
  private _observePending = false;
  // 最後に警告した root と root-margin（値ごとに 1 回）
  private _warnedRoot: string | null = null;
  private _warnedMargin: string | null = null;

  constructor() {
    super();
    this._core = new IntersectionCore(this);
    this._internals = this._initInternals();
    this._wireStates({
      "wcs-intersect:visible-changed": (d) => ({ visible: d === true }),
      "wcs-intersect:observing-changed": (d) => ({ observing: d === true }),
      "wcs-intersect:change": (d) => ({ intersecting: d.isIntersecting === true }),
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

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Attribute accessors ---
  // Input setters never let setAttribute stringify null / undefined (an
  // "undefined" target is a selector that matches nothing, which would tear the
  // observation down): `null` removes the attribute (the default), `undefined`
  // restores the attribute the element started with (wc-bindable producer
  // guidance P1; @wcstack/state, React 19 and a direct assignment deliver it).
  // A change of target / root / root-margin / threshold re-observes through
  // attributeChangedCallback as before.

  get target(): string {
    return this.getAttribute("target") ?? "";
  }

  set target(value: string | null | undefined) {
    reflectAttribute(this, "target", value);
  }

  get root(): string {
    return this.getAttribute("root") ?? "";
  }

  set root(value: string | null | undefined) {
    reflectAttribute(this, "root", value);
  }

  get rootMargin(): string {
    const attr = this.getAttribute("root-margin");
    return attr === null || attr.trim() === "" ? "0px" : attr;
  }

  set rootMargin(value: string | null | undefined) {
    reflectAttribute(this, "root-margin", value);
  }

  get threshold(): string {
    return this.getAttribute("threshold") ?? "";
  }

  set threshold(value: string | null | undefined) {
    reflectAttribute(this, "threshold", value);
  }

  get once(): boolean {
    return this.hasAttribute("once");
  }

  set once(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "once", value);
  }

  get manual(): boolean {
    return this.hasAttribute("manual");
  }

  set manual(value: boolean | null | undefined) {
    reflectBooleanAttribute(this, "manual", value);
  }

  // --- Core delegated getters ---

  get entry(): WcsIntersectEntry | null {
    return this._core.entry;
  }

  get intersecting(): boolean {
    return this._core.intersecting;
  }

  get ratio(): number {
    return this._core.ratio;
  }

  get visible(): boolean {
    return this._core.visible;
  }

  get observing(): boolean {
    return this._core.observing;
  }

  // --- Command property ---

  get trigger(): boolean {
    return this._trigger;
  }

  set trigger(value: boolean) {
    // Momentary command-property: a false→true write re-runs observe(). Mirrors
    // the trigger flag on <wcs-geo> / <wcs-ws> / <wcs-sse>. Prefer the command-token
    // protocol (`command.observe: $command.start`) for state-driven observation;
    // this exists mainly for simple boolean bindings.
    const v = !!value; // normalize truthy state-bindings, like <wcs-sse>'s setter
    if (v) {
      this._trigger = true;
      // try/finally mirrors <wcs-sse>'s set trigger: observe() is never-throw
      // today, but should a synchronous throw path ever appear, the finally still
      // auto-resets _trigger (no stuck-true latch) and emits the completion notice.
      try {
        this.observe();
      } finally {
        this._trigger = false;
        // Always auto-reset to false after the observe() attempt — this is the
        // *momentary acknowledgement* that the trigger was consumed, NOT a signal
        // that observation succeeded (whether the target resolved is reflected by
        // `observing`, not by this event). Firing unconditionally keeps the bound
        // state's trigger flag from sticking at true regardless of resolution.
        // Read `observing` if you need the actual outcome.
        this.dispatchEvent(new CustomEvent("wcs-intersect:trigger-changed", {
          detail: false,
          bubbles: true,
        }));
      }
    }
  }

  // --- Commands ---

  /** Re-resolve the target/root from the DOM and (re)start observing. */
  observe(): void {
    const { element, display } = this._resolveTarget();
    // `display` is derived from the `target` *mode* (self/selector/child), not from
    // whether the selector currently matches — so it is applied unconditionally,
    // before the resolution check. A `target="#x"` whose node is momentarily absent
    // still renders `display:none` (it is a selector pointer, never a box).
    this.style.display = display;
    if (!element) {
      // The target is no longer resolvable (e.g. a `target` selector whose node
      // was removed from the DOM). Tear down any stale observation so `observing`
      // does not keep reporting true against a node that is gone.
      this._core.disconnect();
      return;
    }
    this._core.observe(element, this._options());
    this._warnRefused();
  }

  /**
   * Force a fresh observation: re-resolve target/root from the DOM and re-observe
   * even when nothing changed. Unlike observe() (idempotent for an unchanged
   * target+options), this rebuilds the observer so a new initial callback fires for
   * the current visibility — the way to re-arm an edge-driven consumer after the
   * layout shifted without a visibility transition (e.g. infinite scroll appended a
   * short page that left this sentinel in view). Resolution/teardown rules match
   * observe(): an unresolvable target tears down any stale observation.
   */
  reobserve(): void {
    const { element, display } = this._resolveTarget();
    this.style.display = display;
    if (!element) {
      this._core.disconnect();
      return;
    }
    this._core.reobserve(element, this._options());
    this._warnRefused();
  }

  /**
   * The observation did not start although there is something to observe: the browser refused the options, and
   * with the threshold cleaned (_parseThreshold) only the margin is left — a length with no unit (`"200"`,
   * `"0 0 900 0"`). `observing` stays false as before (never-throw); what was silent is said once per value
   * (docs/mistake-catalogue.md, "root-margin-unit").
   */
  private _warnRefused(): void {
    if (this._core.observing || typeof IntersectionObserver === "undefined") return;
    const margin = this.rootMargin;
    if (this._warnedMargin === margin) return;
    let reason = "";
    try {
      // (Function.prototype: a callback that does nothing — this observer observes nothing)
      new IntersectionObserver(Function.prototype as IntersectionObserverCallback, { rootMargin: margin }).disconnect();
      return;
    } catch (error) {
      reason = (error as Error).message;
    }
    this._warnedMargin = margin;
    console.warn(
      `[@wcstack/intersection] [wcs/root-margin-unit] <${this.localName} root-margin="${margin}"> is not a margin the ` +
      `browser takes (${reason}): write each length with px or %, as "200px 0px". Nothing is observed ` +
      `(observing stays false).`,
    );
  }

  // unobserve / disconnect は、予約中の自動 observe（_scheduleObserve）も取り消す。
  // 同じタスクで接続（や属性の変化）の後に呼ばれたとき、以前の同期の observe を止めたのと
  // 同じく何も監視しない（timing-and-firing-contract §23）。observe / reobserve / trigger は
  // 取り消さない — 予約の observe は同じ target・options なら no-op（冪等）。
  unobserve(): void {
    this._observePending = false;
    // Single-target Shell: "stop observing my target" is exactly the Core's
    // teardown. Delegate to the Core's tracked state rather than re-resolving the
    // selector, so a target that has since left the DOM can still be stopped
    // (re-resolving would yield null and silently leave the observer running).
    this._core.disconnect();
  }

  disconnect(): void {
    this._observePending = false;
    this._core.disconnect();
  }

  reset(): void {
    this._core.reset();
  }

  // --- Internal ---

  private _resolveTarget(): { element: Element | null; display: string } {
    const target = this.target;
    if (target === "self") {
      // Explicit sentinel: observe the element itself as a (typically zero-height)
      // marker, which requires a layout box.
      return { element: this, display: "block" };
    }
    if (target !== "") {
      // Selector pointer: observe a referenced element in place, staying invisible.
      const scope = this.getRootNode() as Document | ShadowRoot;
      // A user-authored selector can be syntactically invalid (e.g. `#`, `:::`,
      // `[data-*`), which makes querySelector throw a SyntaxError. Swallow it and
      // treat the target as unresolvable — the same "nothing to observe" path as a
      // selector matching no element — so a bad attribute never lets the throw
      // escape observe() → connectedCallback / attributeChangedCallback (never-throw).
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

  private _resolveRoot(): Element | null {
    const root = this.root;
    if (root === "") return null;
    const scope = this.getRootNode() as Document | ShadowRoot;
    // Same never-throw guard as the target selector: an invalid `root` selector
    // falls back to a null root (the viewport) rather than throwing out of observe().
    // A value that matches nothing as a selector is tried as an id — the way
    // `<wcs-infinite-scroll root>` spells it (docs/seam-apps.md, town-archive).
    const found = this._safeQuery(scope, root) ?? scope.getElementById?.(root) ?? null;
    // A root given and not found was the viewport without a word: the margin was then
    // measured against the wrong box. Said once per value.
    if (!found && this._warnedRoot !== root) {
      this._warnedRoot = root;
      console.warn(
        `[@wcstack/intersection] [wcs/intersect-root] <${this.localName} root="${root}">: no element matches that ` +
        `selector, and none has it as its id, so the viewport is the root.`,
      );
    }
    return found;
  }

  // Wrap querySelector so a syntactically invalid user-authored selector resolves
  // to null (unresolvable) instead of letting the SyntaxError escape — keeping the
  // sensor never-throw, mirroring worker/src/autoTrigger.ts's resolveText guard.
  private _safeQuery(scope: Document | ShadowRoot, selector: string): Element | null {
    try {
      return scope.querySelector(selector);
    } catch {
      return null;
    }
  }

  private _parseThreshold(): number | number[] {
    const raw = this.threshold.trim();
    if (raw === "") return 0;
    // Strict parse via Number() (unlike parseFloat, "0.5px" -> NaN, not 0.5); drop
    // any non-finite or out-of-range [0,1] value, matching the README note.
    // Drop empty slots first ("0,,1" / "1,") — Number("") is 0, which would
    // otherwise smuggle a spurious 0 threshold past the finite/range filter.
    const nums = raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s !== "")
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 1);
    if (nums.length === 0) return 0;
    return nums.length === 1 ? nums[0] : nums;
  }

  private _options(): IntersectOptions {
    return {
      root: this._resolveRoot(),
      rootMargin: this.rootMargin,
      threshold: this._parseThreshold(),
    };
  }

  private _onChange = (event: Event): void => {
    // `wcs-intersect:change` bubbles, so a nested `<wcs-intersect>` descendant's
    // change would otherwise reach this (ancestor) listener and let a *child's*
    // intersection tear down *our* observer. Only act on our own Core's event.
    // (This also avoids reading `.detail` off a foreign event shape.)
    if (event.target !== this) return;
    // `once`: tear down after the first intersecting observation (lazy-load idiom).
    // Gated at fire time so toggling the `once` attribute takes effect live.
    if (this.once && (event as CustomEvent).detail.isIntersecting) {
      this._core.disconnect();
    }
  };

  // --- Lifecycle ---

  // 自動 observe の判断はマイクロタスクで、そのときの manual / target / root /
  // root-margin / threshold で 1 回だけ行う（timing-and-firing-contract §23）。router は
  // 遷移で同じノードを入れ直し、新しいルートの params から state が入力を書くのは
  // マイクロタスク — その場で observe すると、前の target で observer を張り、前の
  // manual をラッチしていた（docs/seam-apps.md、shift-desk）。接続と属性の変化は
  // ここへまとまり、observer は 1 回だけ作り直す。判断の前に外れた要素は何もしない。
  private _scheduleObserve(): void {
    if (this._observePending) return;
    this._observePending = true;
    queueMicrotask(() => {
      // unobserve / disconnect が予約を取り消していれば何もしない（同じタスクで予約し直して
      // いれば、このマイクロタスクがその判断を受け持ち、後の分は何もしない）
      if (!this._observePending) return;
      this._observePending = false;
      if (this.isConnected && !this.manual) {
        this.observe();
      }
    });
  }

  connectedCallback(): void {
    // upgrade 前に代入された input を取り込み直す（doc 13 §1.2 / Phase A1）
    upgradeProperties(this);
    this.addEventListener("wcs-intersect:change", this._onChange);
    this._scheduleObserve();
    // SSR (§4.4): readiness is immediate (the observation itself is decided in the
    // microtask above, which runs before any await on this promise resumes), but
    // expose the Core's ready promise as connectedCallbackPromise so the state
    // binder can await it uniformly. `manual` defers observation but readiness is
    // still immediate.
    this._connectedCallbackPromise = this._core.ready;
  }

  disconnectedCallback(): void {
    this.removeEventListener("wcs-intersect:change", this._onChange);
    // dispose() tears down the observer AND bumps the Core's generation so any
    // IntersectionObserver callback still in flight is dropped (§3.4 / §4.1).
    this._core.dispose();
  }

  attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void {
    // Defensive same-value guard. Per spec attributeChangedCallback only fires on
    // an actual value change, so this is effectively a dead branch today — but
    // setAttribute() with an unchanged value (and some test/tooling paths) can
    // still invoke it, and re-observing on an unchanged attribute would be a
    // wasted observer rebuild. Kept intentionally; do not remove.
    if (oldValue === newValue) return;
    // Only react once connected and in automatic mode. The re-observe goes through
    // the same microtask as the connect-time one (_scheduleObserve), so the
    // autoloader upgrade case (attributeChangedCallback + connectedCallback) and
    // several inputs written in one task rebuild the observer once.
    if (!this.isConnected || this.manual) return;
    this._scheduleObserve();
  }
}
