// <wcs-animation> prototype. One Web Animations `Animation` per element, driven from
// @wcstack/state through wc-bindable. Not a package: no build, no types, no coverage.
//
//   AnimationCore  headless. Receives an already-resolved Element; never reads `document`.
//   WcsAnimation   the custom element: resolves `target`, owns `trigger` / `restartOn` / `autoplay`.
//
// Every decision marked [D-n] is one the prototype makes about an open point of
// docs/animation-tag-design.md §4; the README lists them with the evidence, and the memo's §8 / §9
// record what was decided (2026-12-06). `trigger`, `no-persist` and `commit` are here for comparison
// only: the decided shape has none of them.

const REDUCE = "(prefers-reduced-motion: reduce)";

const CODE_BY_NAME = {
  TypeError: "invalid-argument",
  SyntaxError: "invalid-argument",
  InvalidStateError: "invalid-state",
  NoModificationAllowedError: "invalid-state",
};

export class AnimationCore extends EventTarget {
  static wcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "playState", event: "wcs-animation:play-state-changed", semantics: "state" },
      // [D-11] occurrences. Named `finished` / `canceled`, not `finish` / `cancel`: an element
      // cannot carry a `finish()` method and a `finish` property at once.
      { name: "finished", event: "wcs-animation:finished", semantics: "event" },
      { name: "canceled", event: "wcs-animation:canceled", semantics: "event" },
      { name: "error", event: "wcs-animation:error", semantics: "state" },
      { name: "errorInfo", event: "wcs-animation:error-info-changed", semantics: "state" },
      { name: "supported", event: "wcs-animation:supported-changed", semantics: "state" },
    ],
    commands: [
      { name: "play" },
      { name: "pause" },
      { name: "reverse" },
      { name: "restart" },
      { name: "finish" },
      { name: "cancel" },
      { name: "sync" },
    ],
  };

  _target;
  _element = null;
  _animation = null;
  _keyframes = null;
  _timing = undefined;
  _reducedMotion = "skip";
  _persist = true;
  _commit = false;
  _playState = "idle";
  _finished = null;
  _canceled = null;
  _error = null;
  _errorInfo = null;
  _supportedPublished = false;
  _skipped = false;
  _swallowCancel = 0;

  constructor(target) {
    super();
    this._target = target ?? this;
  }

  // --- outputs ---

  get playState() { return this._playState; }
  get finished() { return this._finished; }
  get canceled() { return this._canceled; }
  get error() { return this._error; }
  get errorInfo() { return this._errorInfo; }
  get supported() {
    return typeof globalThis.Animation === "function" && typeof globalThis.KeyframeEffect === "function";
  }

  // --- inputs ---

  get keyframes() { return this._keyframes; }
  set keyframes(value) {
    this._keyframes = value ?? null;
    this._applyInputs();
  }

  get timing() { return this._timing; }
  set timing(value) {
    this._timing = value ?? undefined;
    this._applyInputs();
  }

  get reducedMotion() { return this._reducedMotion; }
  set reducedMotion(value) { this._reducedMotion = value === "run" ? "run" : "skip"; }

  // Prototype knobs, to show what each decision buys (README, D-4 / D-3c).
  set persist(value) { this._persist = !!value; }
  set commit(value) { this._commit = !!value; }

  setTarget(element) {
    if (element === this._element) return;
    this._element = element;
    this._applyInputs();
  }

  // --- lifecycle ---

  observe() {
    const supported = this.supported;
    if (supported !== this._supportedPublished) {
      this._supportedPublished = supported;
      this._emit("wcs-animation:supported-changed", supported);
    }
  }

  // [D-10] A disconnect cancels the animation, says so through `playState` (timing contract §22)
  // and emits no `canceled`: nobody asked for a cancel.
  dispose() {
    const animation = this._animation;
    if (animation) {
      this._animation = null;
      animation.removeEventListener("finish", this._onFinish);
      animation.removeEventListener("cancel", this._onCancel);
      animation.removeEventListener("remove", this._onRemove);
      try { animation.cancel(); } catch { /* never-throw */ }
    }
    this._swallowCancel = 0;
    this._setPlayState("idle");
  }

  // --- commands (all synchronous, never-throw) ---

  // [D-2] play / reverse keep the WAAPI meaning: after reverse(), play() runs backward (P3).
  play() { this._start((a) => a.play()); }
  reverse() { this._start((a) => a.reverse()); }

  // [D-2] restart = forward from the start, whatever the direction and position were.
  // No cancel(): a cancel would emit a `cancel` nobody asked for.
  restart() {
    this._start((a) => {
      a.playbackRate = Math.abs(a.playbackRate) || 1;
      a.currentTime = 0;
      a.play();
    });
  }

  // [D-12] pause() before the first play does nothing. WAAPI would move an idle animation to
  // `paused` at 0 and apply its first keyframe (P12): a fanned-out "pause all" would hide
  // every element whose animation starts at opacity 0.
  pause() {
    const animation = this._animation;
    if (!animation || animation.playState === "idle") return;
    this._run(() => animation.pause());
  }

  finish() {
    const animation = this._ensure();
    if (animation) this._run(() => animation.finish());
  }

  cancel() {
    const animation = this._animation;
    if (animation) this._run(() => animation.cancel());
  }

  // [D-1] Re-read playState. For what this element cannot see: DevTools, document.getAnimations().
  sync() { this._sync(); }

  // --- internals ---

  _start(how) {
    const animation = this._ensure();
    if (!animation) return;
    this._run(() => {
      // [D-8] reduced motion: the default skips to the end (finish()), so `playState` is
      // `finished` at once and `finished` still arrives (P16). An endless animation has no end
      // to skip to (finish() throws, P5): it is not started.
      const skip = this._motionReduced();
      if (skip && !Number.isFinite(animation.effect.getComputedTiming().endTime)) return;
      how(animation);
      if (skip) {
        animation.finish();
        this._skipped = true;
      }
    });
  }

  _motionReduced() {
    if (this._reducedMotion === "run") return false;
    return typeof globalThis.matchMedia === "function" && globalThis.matchMedia(REDUCE).matches === true;
  }

  _makeEffect() {
    return new KeyframeEffect(this._element, this._keyframes, this._timing);
  }

  _ensure() {
    if (this._animation) return this._animation;
    if (!this.supported) {
      this._fail({ name: "NotSupportedError", message: "Web Animations API is not supported." }, "capability-missing");
      return null;
    }
    if (!this._element) {
      this._fail({ name: "TypeError", message: "Animation target could not be resolved." }, "invalid-argument");
      return null;
    }
    try {
      const animation = new Animation(this._makeEffect());
      // [D-4] persist(): without it the browser removes this animation once a later forwards
      // animation covers the same properties, and a removed one plays without showing (P8b).
      if (this._persist) animation.persist();
      animation.addEventListener("finish", this._onFinish);
      animation.addEventListener("cancel", this._onCancel);
      animation.addEventListener("remove", this._onRemove);
      this._animation = animation;
      return animation;
    } catch (error) {
      this._fail(error);
      return null;
    }
  }

  // [D-13] An input change replaces the whole effect: one path for keyframes, timing and target,
  // validated before anything changes (a throwing constructor leaves the old effect in place),
  // and a member dropped from `timing` goes back to its default (updateTiming() would keep it).
  _applyInputs() {
    const animation = this._animation;
    if (!animation) return;
    try {
      animation.effect = this._makeEffect();
      this._clearError();
    } catch (error) {
      this._fail(error);
    }
    // [D-1] a longer duration turns `finished` back into `running` with no event (P7)
    this._sync();
  }

  _run(fn) {
    try {
      fn();
      this._clearError();
    } catch (error) {
      this._fail(error);
    }
    // [D-1] no event tells a playState change: read it again after every command
    this._sync();
  }

  _sync() {
    this._setPlayState(this._animation ? this._animation.playState : "idle");
  }

  _onFinish = () => {
    const animation = this._animation;
    if (!animation) return;
    const detail = { direction: animation.playbackRate < 0 ? "reverse" : "normal", skipped: this._skipped };
    this._skipped = false;
    if (this._commit) {
      // [D-3c] the knob the design note asked to decide on: write the end value into the style
      // attribute, then drop the effect. See README for why the prototype does not keep it.
      try { animation.commitStyles(); } catch { /* target not rendered */ }
      this._swallowCancel++;
      animation.cancel();
    }
    this._sync();
    this._finished = detail;
    this._emit("wcs-animation:finished", detail);
  };

  _onCancel = () => {
    if (this._swallowCancel > 0) {
      this._swallowCancel--;
      this._sync();
      return;
    }
    this._sync();
    const detail = {};
    this._canceled = detail;
    this._emit("wcs-animation:canceled", detail);
  };

  _onRemove = () => {
    this._sync();
  };

  _setPlayState(value) {
    if (this._playState === value) return;
    this._playState = value;
    this._emit("wcs-animation:play-state-changed", value);
  }

  _fail(error, code) {
    const name = error?.name ?? "Error";
    const info = {
      code: code ?? CODE_BY_NAME[name] ?? "unknown",
      phase: "execute",
      recoverable: true,
      message: String(error?.message ?? error),
    };
    this._error = error;
    this._emit("wcs-animation:error", error);
    this._errorInfo = info;
    this._emit("wcs-animation:error-info-changed", info);
  }

  _clearError() {
    if (this._error === null && this._errorInfo === null) return;
    this._error = null;
    this._emit("wcs-animation:error", null);
    this._errorInfo = null;
    this._emit("wcs-animation:error-info-changed", null);
  }

  _emit(type, detail) {
    this._target.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
  }
}

export class WcsAnimation extends HTMLElement {
  static observedAttributes = ["target", "reduced-motion", "no-persist", "commit"];

  static wcBindable = {
    ...AnimationCore.wcBindable,
    properties: [
      ...AnimationCore.wcBindable.properties,
      { name: "trigger", event: "wcs-animation:trigger-changed", semantics: "state" },
    ],
    inputs: [
      { name: "keyframes" },
      { name: "timing" },
      { name: "target", attribute: "target" },
      { name: "reducedMotion", attribute: "reduced-motion" },
      // [D-6] the two per-row inputs the prototype compares. Decided: `restartOn` only.
      { name: "trigger" },
      { name: "restartOn" },
    ],
    commands: AnimationCore.wcBindable.commands,
  };

  _core = new AnimationCore(this);
  _trigger = false;
  _restartOn = undefined;
  _restartOnSeen = false;
  _autoplayed = false;

  constructor() {
    super();
    // `trigger` falls back when the run it started is over
    this.addEventListener("wcs-animation:finished", (e) => { if (e.target === this) this._releaseTrigger(); });
    this.addEventListener("wcs-animation:canceled", (e) => { if (e.target === this) this._releaseTrigger(); });
  }

  // --- outputs ---

  get playState() { return this._core.playState; }
  get finished() { return this._core.finished; }
  get canceled() { return this._core.canceled; }
  get error() { return this._core.error; }
  get errorInfo() { return this._core.errorInfo; }
  get supported() { return this._core.supported; }

  // --- inputs ---

  get keyframes() { return this._core.keyframes; }
  set keyframes(value) {
    this._core.keyframes = value;
    this._maybeAutoplay();
  }

  get timing() { return this._core.timing; }
  set timing(value) { this._core.timing = value; }

  get target() { return this.getAttribute("target") ?? ""; }
  set target(value) {
    if (value == null) this.removeAttribute("target");
    else this.setAttribute("target", value);
  }

  get reducedMotion() { return this._core.reducedMotion; }
  set reducedMotion(value) {
    if (value == null) this.removeAttribute("reduced-motion");
    else this.setAttribute("reduced-motion", value);
  }

  // [D-6a] fetch-style two-way flag: state writes true, the element restarts and writes false
  // back when that run is over. Comparison only (not in the decided shape): a row counter bound to
  // `restartOn` does the same — see rows-counter.html.
  get trigger() { return this._trigger; }
  set trigger(value) {
    const on = !!value;
    if (!on) {
      this._trigger = false;
      return;
    }
    if (this._trigger) return;
    this._trigger = true;
    if (!this.isConnected) return; // a row is bound before it is inserted: run on connect
    this._runTrigger();
  }

  // [D-6b] restart when the bound value changes. The first value is the baseline, not a change,
  // so a row that is drawn does not play.
  get restartOn() { return this._restartOn; }
  set restartOn(value) {
    const previous = this._restartOn;
    const seen = this._restartOnSeen;
    this._restartOn = value;
    this._restartOnSeen = true;
    if (!seen || Object.is(previous, value) || !this.isConnected) return;
    this.restart();
  }

  // --- commands: the target is resolved when the command runs [D-7] ---

  play() { this._command("play"); }
  pause() { this._command("pause"); }
  reverse() { this._command("reverse"); }
  restart() { this._command("restart"); }
  finish() { this._command("finish"); }
  cancel() { this._command("cancel"); }
  sync() { this._command("sync"); }

  _command(name) {
    // [D-14] a server render starts nothing: happy-dom 20.14.5 and 21.0.4 have a working Web Animations API, so
    // without this an `autoplay` would run during @wcstack/server's render and put `running` in the
    // hydration data. Same test as <wcs-view-transition>.
    if (this.ownerDocument?.documentElement?.hasAttribute("data-wcs-server") === true) return;
    this._core.setTarget(this._resolveTarget().element);
    this._core[name]();
  }

  // --- internals ---

  _runTrigger() {
    this.restart();
    // nothing is running (a failure, an endless animation under reduced motion): the flag falls
    // at once, so the next `true` is a new edge
    if (this._core.playState !== "running" && this._core.playState !== "finished") this._releaseTrigger();
  }

  _releaseTrigger() {
    if (!this._trigger) return;
    this._trigger = false;
    this.dispatchEvent(new CustomEvent("wcs-animation:trigger-changed", { detail: false, bubbles: true }));
  }

  // [D-7] `autoplay`: play once, when the element is connected and has keyframes. An entrance
  // inside `if:` needs no command and no $renderedCallback.
  _maybeAutoplay() {
    if (this._autoplayed || !this.isConnected || !this.hasAttribute("autoplay")) return;
    if (this._core.keyframes === null) return;
    this._autoplayed = true;
    this.play();
  }

  // [D-5] the 3-mode resolution of <wcs-fullscreen> / <wcs-intersect>
  _resolveTarget() {
    const target = this.target;
    if (target === "self") return { element: this, display: "block" };
    if (target !== "") {
      let element = null;
      try { element = this.getRootNode().querySelector(target); } catch { /* bad selector */ }
      return { element, display: "none" };
    }
    const child = this.firstElementChild;
    if (child) return { element: child, display: "contents" };
    return { element: this, display: "block" };
  }

  _reresolve() {
    const { element, display } = this._resolveTarget();
    this.style.display = display;
    this._core.setTarget(element);
  }

  // --- lifecycle ---

  connectedCallback() {
    this._core.persist = !this.hasAttribute("no-persist");
    this._core.commit = this.hasAttribute("commit");
    this._core.reducedMotion = this.getAttribute("reduced-motion");
    this._reresolve();
    this._core.observe();
    if (this._trigger) this._runTrigger();
    this._maybeAutoplay();
  }

  // [D-10] a move is not a disconnect (guidelines §4.1.2): with moveBefore() the browser calls
  // this instead of disconnected + connected, and the animation keeps running.
  connectedMoveCallback() {}

  disconnectedCallback() {
    this._core.dispose();
    this._releaseTrigger();
    this._autoplayed = false;
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (name === "reduced-motion") {
      this._core.reducedMotion = newValue;
      return;
    }
    if (name === "no-persist") {
      this._core.persist = newValue === null;
      return;
    }
    if (name === "commit") {
      this._core.commit = newValue !== null;
      return;
    }
    if (this.isConnected) this._reresolve();
  }
}

if (!customElements.get("wcs-animation")) customElements.define("wcs-animation", WcsAnimation);
