import { IWcBindable, WcsMagnetometerReading, WcsMagnetometerErrorDetail } from "../types.js";
import { WcsIoErrorInfo, featureUnavailable } from "./platformCapability.js";
import { deriveMagnetometerErrorInfo } from "./magnetometerCapabilities.js";
import { SensorController } from "./sensorLifecycle.js";

const NULL_READING: WcsMagnetometerReading = Object.freeze({ x: null, y: null, z: null });

/**
 * Headless Magnetometer primitive. A thin, framework-agnostic wrapper around
 * the Generic Sensor API's `Magnetometer` class exposed through the
 * wc-bindable protocol.
 *
 * The platform `Sensor` base class (shared by `Accelerometer` / `Gyroscope` /
 * `Magnetometer` / `AmbientLightSensor`) reports failure through an `'error'`
 * event rather than a rejected promise, so this Core can satisfy never-throw
 * (docs/async-io-node-guidelines.md §3.6) by simply forwarding that event —
 * see docs/sensor-tag-design.md §0. The one place a synchronous
 * exception *can* still escape the platform API is the `Magnetometer`
 * constructor itself (e.g. `SecurityError` on permission denial or a
 * feature-policy block); `_createSensor()` wraps that single call in
 * try/catch, mirroring FetchCore's `_doFetch` try/catch around
 * `globalThis.fetch` (packages/fetch/src/core/FetchCore.ts).
 *
 * `x`/`y`/`z` are three getters derived from the single `wcs-magnetometer:reading`
 * event (mirroring how NetworkCore exposes effectiveType/downlink/… from one
 * `wcs-network:change` event): the native `reading` event already reports all
 * three axes together, so they are not split into independent events. `reading`
 * is an event-like signal (a fresh sample every time, not a settled state) and
 * is therefore deliberately NOT same-value guarded — every sample dispatches.
 * `error` is state-like (denial / unsupported does not change from tick to
 * tick) and IS same-value guarded, and is published on its own
 * `wcs-magnetometer:error` event, independent of `reading`.
 *
 * No `_gen` generation guard: start()/stop() are a synchronous
 * subscribe/unsubscribe toggle with no asynchronous probe whose stale
 * resolution could race a dispose() — see docs/sensor-tag-design.md §1.5
 * (the same reasoning as NetworkCore, docs/network-tag-design.md §5).
 *
 * Permissions: this Core does not query `navigator.permissions` itself.
 * Compose with `<wcs-permission name="magnetometer">` instead — see
 * docs/sensor-tag-design.md §"2番目の決定: Permissions APIとの合成".
 */
export class MagnetometerCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      { name: "x", event: "wcs-magnetometer:reading", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.x },
      { name: "y", event: "wcs-magnetometer:reading", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.y },
      { name: "z", event: "wcs-magnetometer:reading", semantics: "state", getter: (e: Event) => (e as CustomEvent).detail.z },
      { name: "error", event: "wcs-magnetometer:error", semantics: "state" },
      // Serializable failure taxonomy (stable code / phase / recoverable), or null.
      // Additive bindable output derived from `error.error` (the Error.name /
      // "unsupported"); the existing `error` property/event are unchanged. Fires
      // wcs-magnetometer:error-info-changed. No lane — the sensor is a monitor.
      { name: "errorInfo", event: "wcs-magnetometer:error-info-changed", semantics: "state" },
      // This page can use the sensor: the `Magnetometer` class is there and neither a
      // Permissions-Policy nor an insecure context forbids it. Not whether the
      // device has a sensor, and not whether the user will allow it.
      { name: "supported", event: "wcs-magnetometer:supported-changed", semantics: "state" },
    ],
    commands: [{ name: "start" }, { name: "stop" }],
  };

  private _target: EventTarget;
  private _reading: WcsMagnetometerReading = NULL_READING;
  private _error: WcsMagnetometerErrorDetail | null = null;
  private _errorInfo: WcsIoErrorInfo | null = null;
  // The value the last wcs-magnetometer:supported-changed carried (none yet: false).
  private _supportedPublished = false;

  private _controller: SensorController;

  constructor(target?: EventTarget) {
    super();
    this._target = target ?? this;
    this._controller = new SensorController({
      globalName: "Magnetometer",
      onReading: (sensorTarget) => {
        const sensor = sensorTarget as unknown as { x: number | null; y: number | null; z: number | null };
        this._setReading({ x: sensor.x, y: sensor.y, z: sensor.z });
      },
      onError: (detail) => this._setError(detail),
    });
  }

  get x(): number | null {
    return this._reading.x;
  }

  get y(): number | null {
    return this._reading.y;
  }

  get z(): number | null {
    return this._reading.z;
  }

  get error(): WcsMagnetometerErrorDetail | null {
    return this._error;
  }

  /**
   * The last failure's serializable `WcsIoErrorInfo` (stable `code` / `phase` /
   * `recoverable`), or null. Additive wc-bindable property (event
   * `wcs-magnetometer:error-info-changed`), derived from `error`; the existing
   * `error` property/event are unchanged.
   */
  get errorInfo(): WcsIoErrorInfo | null {
    return this._errorInfo;
  }

  /**
   * Whether this page can use the sensor: the `Magnetometer` class is there, and
   * neither an insecure context nor a Permissions-Policy that forbids
   * `magnetometer` is in the way. Read at call time, never cached. It cannot
   * say whether the device has a sensor.
   */
  get supported(): boolean {
    return typeof (globalThis as any).Magnetometer === "function" && featureUnavailable("magnetometer") === null;
  }

  /** No asynchronous probe to await: start()/stop() are synchronous
   *  (docs/async-io-node-guidelines.md §3.8 is satisfied trivially, mirroring
   *  NetworkCore). */
  get ready(): Promise<void> {
    return Promise.resolve();
  }

  // --- State setters ---

  // Deliberately NOT same-value guarded: a `reading` is a fresh sample, not a
  // settled state, so it must dispatch every time even when the values happen
  // to repeat (docs/sensor-tag-design.md §1.1).
  private _setReading(reading: WcsMagnetometerReading): void {
    this._reading = reading;
    this._target.dispatchEvent(new CustomEvent("wcs-magnetometer:reading", {
      detail: reading,
      bubbles: true,
    }));
  }

  private _setError(error: WcsMagnetometerErrorDetail): void {
    // Same-value guard (by error name + message): error is state-like, unlike
    // reading — a repeated identical error (same name and message) must not
    // redispatch. Note `error` is also STICKY: nothing clears it to null,
    // so a successful (re)start does not clear a prior failure — the monitoring
    // sensor family deliberately keeps the last observed error (docs/sensor-tag-design.md §1.5).
    if (this._error?.error === error.error && this._error?.message === error.message) return;
    this._error = error;
    // Keep the additive `errorInfo` taxonomy in sync with `error`. Fires before
    // the `error` event so an observer binding both sees the classification first.
    this._commitErrorInfo(deriveMagnetometerErrorInfo(error.error, error.message));
    // A listener of that event may have issued the next command: `error` is told only
    // while it is still the element's (async-io-node-guidelines.md §3.3).
    if (this._error !== error) return;
    this._target.dispatchEvent(new CustomEvent("wcs-magnetometer:error", {
      detail: error,
      bubbles: true,
    }));
  }

  // Called only from _setError (which already same-value-guards on the error name
  // + message), so errorInfo transitions exactly when error does — no separate
  // guard needed here.
  private _commitErrorInfo(info: WcsIoErrorInfo | null): void {
    this._errorInfo = info;
    this._target.dispatchEvent(new CustomEvent("wcs-magnetometer:error-info-changed", {
      detail: info,
      bubbles: true,
    }));
  }

  // --- Public API ---

  /**
   * Dispatch `wcs-magnetometer:supported-changed` when `supported` differs
   * from the value last dispatched (false before the first). The Shell calls it
   * on connect, so a listener other than a binding — which reads the property
   * when it binds — learns the value too.
   */
  publishSupported(): void {
    const supported = this.supported;
    if (this._supportedPublished === supported) return;
    this._supportedPublished = supported;
    this._target.dispatchEvent(new CustomEvent("wcs-magnetometer:supported-changed", {
      detail: supported,
      bubbles: true,
    }));
  }

  /**
   * Start the sensor at the given `frequency` (Hz), or the platform default
   * when omitted. Idempotent while already started: a redundant start() does
   * not construct a second sensor instance (which would leak the first).
   * Restart with a different frequency via stop() + start().
   *
   * Synchronous, mirroring the native `Sensor.start()` — never throws
   * (docs/async-io-node-guidelines.md §3.6): both "unsupported" and a
   * synchronous constructor exception (permission denial, feature-policy
   * block) are converted to the `error` property instead of propagating.
   */
  start(frequency?: number): void {
    if (this._controller.active) return;
    this._controller.start(frequency);
  }

  /** Stop the sensor and detach its listeners. Safe to call when not started. */
  stop(): void {
    this._controller.stop();
  }

  /** Lifecycle alias for start(), so the Shell's connectedCallback can drive
   *  this Core the same way as other IO nodes' observe()/dispose() pair. No
   *  asynchronous probe, so the returned promise always resolves immediately. */
  observe(frequency?: number): Promise<void> {
    this.start(frequency);
    return this.ready;
  }

  /** Lifecycle alias for stop(), invoked from the Shell's disconnectedCallback. */
  dispose(): void {
    this.stop();
  }
}
