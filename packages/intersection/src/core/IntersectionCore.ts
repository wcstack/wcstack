import { IWcBindable, IntersectOptions, WcsIntersectEntry, WcsIntersectRect } from "../types.js";

/**
 * Headless visibility primitive. A thin, framework-agnostic wrapper around the
 * IntersectionObserver API exposed through the wc-bindable protocol.
 *
 * Unlike the other @wcstack sensors (geolocation / timer / websocket), the thing
 * being observed is a *DOM element* — so `observe()` takes the target node. The
 * Core stays DOM-resolution-agnostic: it observes whatever element it is handed
 * (the Shell resolves `target` / `root` selectors before calling). It is a
 * read-only producer — element/layout → state only, with no element-bound path.
 *
 * Every observer callback is published via the single `wcs-intersect:change`
 * event; `intersecting` / `ratio` are read from it through getters (mirroring how
 * GeolocationCore exposes latitude/longitude from one `wcs-geo:position` event),
 * so an observer that binds any of them is notified on every change.
 *
 * `visible` is a latch: it flips to `true` the first time the target intersects
 * and stays `true` until `reset()` — ideal for one-way lazy-load bindings
 * (`src@visible`). `observing` reflects whether an observation is currently
 * active (like TimerCore's `running`).
 *
 * Single-target by design: the Shell observes exactly one element, so the state
 * reflects that element. Multi-target observation is intentionally out of scope.
 */
export class IntersectionCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "entry", event: "wcs-intersect:change", semantics: "state" },
      { name: "intersecting", event: "wcs-intersect:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.isIntersecting },
      { name: "ratio", event: "wcs-intersect:change", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.intersectionRatio },
      { name: "visible", event: "wcs-intersect:visible-changed", semantics: "state" },
      { name: "observing", event: "wcs-intersect:observing-changed", semantics: "state" },
    ],
    commands: [
      { name: "observe" },
      { name: "reobserve" },
      { name: "unobserve" },
      { name: "disconnect" },
      { name: "reset" },
    ],
  };

  private _target: EventTarget;

  // The live observer and the single element it observes. Options are kept so a
  // repeated observe() with identical options is a no-op (avoids the create→
  // observe→disconnect churn an autoloader upgrade can otherwise cause).
  private _observer: IntersectionObserver | null = null;
  private _observed: Element | null = null;
  private _options: IntersectOptions = {};

  private _entry: WcsIntersectEntry | null = null;
  private _visible: boolean = false;
  private _observing: boolean = false;

  // Generation guard (§3.4): bumped on dispose() and on each observe()/reobserve()
  // teardown+rebuild. IntersectionObserver delivers its callback asynchronously off
  // layout, so a callback can fire after the element is disposed or after a rapid
  // disconnect→reconnect rebuilt the observer. Each observer captures the gen live at
  // creation; a callback from a superseded/torn-down observer has a stale gen and
  // MUST NOT write state to a torn-down element. A boolean flag is insufficient
  // (dispose→observe would flip it back and let stale work slip through).
  private _gen = 0;

  // SSR (§3.8): IntersectionObserver setup is synchronous (no async probe to await),
  // so readiness is immediate.
  private _ready: Promise<void> = Promise.resolve();

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
  }

  /** Resolves immediately — there is no asynchronous probe to await (§3.8). */
  get ready(): Promise<void> {
    return this._ready;
  }

  get entry(): WcsIntersectEntry | null {
    return this._entry;
  }

  get intersecting(): boolean {
    return this._entry ? this._entry.isIntersecting : false;
  }

  get ratio(): number {
    return this._entry ? this._entry.intersectionRatio : 0;
  }

  get visible(): boolean {
    return this._visible;
  }

  get observing(): boolean {
    return this._observing;
  }

  // --- State setters with event dispatch ---

  private _setEntry(entry: WcsIntersectEntry): void {
    // No same-value guard: `change` carries event semantics (every callback is a
    // distinct observation) and `intersecting` / `ratio` are derived getters that
    // must re-fire on each entry, mirroring GeolocationCore's `position`.
    this._entry = entry;
    this._target.dispatchEvent(new CustomEvent("wcs-intersect:change", {
      detail: entry,
      bubbles: true,
    }));
  }

  private _setVisible(visible: boolean): void {
    if (this._visible === visible) return;
    this._visible = visible;
    this._tellVisible(visible);
  }

  private _tellVisible(visible: boolean): void {
    this._target.dispatchEvent(new CustomEvent("wcs-intersect:visible-changed", {
      detail: visible,
      bubbles: true,
    }));
  }

  private _setObserving(observing: boolean): void {
    if (this._observing === observing) return;
    this._observing = observing;
    this._target.dispatchEvent(new CustomEvent("wcs-intersect:observing-changed", {
      detail: observing,
      bubbles: true,
    }));
  }

  // --- Public API ---

  /**
   * Start observing `element`. Idempotent while already observing the same
   * element with the same options. Changing the element or options tears down the
   * current observer and builds a new one (IntersectionObserver options are fixed
   * at construction, so reconfiguring requires a fresh observer).
   *
   * If IntersectionObserver is unavailable (SSR) or the options are invalid (e.g.
   * a malformed `rootMargin`, which the constructor rejects), this is a silent
   * no-op — `observing` stays false, consistent with the never-throw design of
   * the other @wcstack sensors.
   */
  observe(element: Element, options: IntersectOptions = {}): Promise<void> {
    if (this._observer && this._observed === element && this._optionsEqual(this._options, options)) {
      return this._ready;
    }
    this._teardownObserver();
    const observer = this._createObserver(options);
    if (!observer) {
      // Creation failed (unsupported environment or invalid options) *after* we
      // tore down any previous observer. If we were already observing, the
      // observation is now gone, so reflect that — otherwise `observing` would
      // keep reporting true with no live observer behind it (e.g. re-observing an
      // active target with a newly-invalid rootMargin).
      this._setObserving(false);
      return this._ready;
    }
    this._observer = observer;
    this._observed = element;
    this._options = options;
    observer.observe(element);
    this._setObserving(true);
    // SSR (§3.5): observe() returns the readiness promise. Observation establishment
    // is synchronous, so this resolves immediately.
    return this._ready;
  }

  /**
   * Force a fresh observation of `element`, even when it matches the currently
   * observed target+options. Unlike observe() — which is idempotent and
   * early-returns for an unchanged target+options *without* re-delivering a
   * callback — this always tears the observer down and rebuilds it, so a new
   * IntersectionObserver delivers an initial callback for the element's CURRENT
   * visibility.
   *
   * This is the way to re-arm an edge-driven consumer (e.g. infinite scroll) after
   * the layout changed without a visibility *transition*: IntersectionObserver only
   * fires on a change, so appending a short page that leaves the sentinel visible
   * yields no new callback — a bare observe() can't help (idempotent), but a
   * reobserve() re-reads the current state. Same never-throw guarantees as
   * observe(); `observing` stays true across a successful re-arm (no false blip).
   */
  reobserve(element: Element, options: IntersectOptions = {}): void {
    this._teardownObserver();
    this.observe(element, options);
  }

  /**
   * Stop observing `element`. A no-op if it is not the currently observed
   * element. The observer instance is torn down (single-target Core), so a later
   * observe() rebuilds it.
   */
  unobserve(element: Element): void {
    if (this._observed !== element) return;
    this._teardownObserver();
    this._setObserving(false);
  }

  /** Stop all observation and release the observer. */
  disconnect(): void {
    this._teardownObserver();
    this._setObserving(false);
  }

  /** Clear the `visible` latch so a later intersection can set it again. */
  reset(): void {
    this._setVisible(false);
  }

  // --- Lifecycle (§3.5) ---

  /**
   * `observe()` (the IntersectionObserver-style command above) establishes
   * monitoring, so there is no separate idempotent monitoring entry point — only
   * teardown. `dispose()` invalidates any in-flight observer callback (`_gen++`)
   * and releases the observer. A later observe() revives it (the Shell calls this
   * from `disconnectedCallback`).
   */
  dispose(): void {
    this._gen++;
    this.disconnect();
  }

  // --- Internal ---

  private _teardownObserver(): void {
    if (this._observer) {
      this._observer.disconnect();
      this._observer = null;
    }
    this._observed = null;
    // Invalidate the torn-down observer's generation: its callback can still fire
    // once asynchronously after disconnect(), and must be dropped (§3.4).
    this._gen++;
  }

  private _createObserver(options: IntersectOptions): IntersectionObserver | null {
    if (typeof IntersectionObserver === "undefined") return null;
    // Capture the generation live at creation. The callback closure below guards
    // against deliveries from this observer after it has been superseded or
    // disposed (a stale callback fired off layout after teardown).
    const gen = this._gen;
    try {
      return new IntersectionObserver(
        (entries) => this._onIntersect(gen, entries),
        {
          root: options.root ?? null,
          rootMargin: options.rootMargin ?? "0px",
          threshold: options.threshold ?? 0,
        },
      );
    } catch {
      // Invalid options (e.g. a malformed rootMargin) — surface nothing and leave
      // observing false, rather than letting the constructor throw escape.
      return null;
    }
  }

  private _onIntersect(gen: number, entries: IntersectionObserverEntry[]): void {
    // Stale-generation guard (§3.4): drop callbacks from an observer that was torn
    // down or disposed (e.g. a delivery that landed after disconnect/reconnect).
    if (gen !== this._gen) return;
    for (const entry of entries) {
      const normalized = this._normalizeEntry(entry);
      // Latch on the first (and any) intersecting observation; never auto-clears.
      // Written before the change event, and told after it unless a listener reset it
      // there (async-io-node-guidelines.md §3.3).
      const latched = normalized.isIntersecting && !this._visible;
      if (latched) this._visible = true;
      this._setEntry(normalized);
      if (latched && this._visible) this._tellVisible(true);
      // A listener of those events stopped observing, or observes another element.
      if (gen !== this._gen) return;
    }
  }

  private _normalizeEntry(entry: IntersectionObserverEntry): WcsIntersectEntry {
    return {
      isIntersecting: entry.isIntersecting,
      intersectionRatio: entry.intersectionRatio,
      time: entry.time,
      boundingClientRect: this._normalizeRect(entry.boundingClientRect),
      intersectionRect: this._normalizeRect(entry.intersectionRect),
      rootBounds: entry.rootBounds ? this._normalizeRect(entry.rootBounds) : null,
      target: entry.target,
    };
  }

  private _normalizeRect(rect: DOMRectReadOnly): WcsIntersectRect {
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      left: rect.left,
    };
  }

  private _optionsEqual(a: IntersectOptions, b: IntersectOptions): boolean {
    if ((a.root ?? null) !== (b.root ?? null)) return false;
    if ((a.rootMargin ?? "0px") !== (b.rootMargin ?? "0px")) return false;
    return this._thresholdKey(a.threshold) === this._thresholdKey(b.threshold);
  }

  private _thresholdKey(threshold: number | number[] | undefined): string {
    if (threshold === undefined) return "0";
    return Array.isArray(threshold) ? threshold.join(",") : String(threshold);
  }
}
