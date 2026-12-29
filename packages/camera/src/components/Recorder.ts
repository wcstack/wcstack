import {
  IWcBindable, RecorderOptions, WcsMediaErrorDetail,
} from "../types.js";
import { RecorderCore } from "../core/RecorderCore.js";
import { WcsIoErrorInfo } from "../core/platformCapability.js";
import { upgradeProperties } from "../protocol/upgradeProperties.js";
import { attachCssStates, readDebugStates, wireCssStates } from "../protocol/cssStates.js";
import { reflectAttribute } from "../protocol/inputAttribute.js";

/**
 * `<wcs-recorder>` — declarative media recording. Wraps RecorderCore and records a
 * borrowed `MediaStream` received via the `attachStream` command (the direct
 * channel from `<wcs-camera>`'s `stream-ready`). It never owns or stops the stream.
 *
 * Recording parameters (`mime-type` / `timeslice` / bitrates) are mirrored
 * attributes. The assembled clip is published as `wcs-recorder:recorded`
 * (`{ blob, objectURL, mimeType, duration }`) and the `blob` / `objectURL` value
 * properties — a settled `Blob` is a value and may flow through state.
 */
export class WcsRecorder extends HTMLElement {
  static hasConnectedCallbackPromise = true;
  static wcBindable: IWcBindable = {
    ...RecorderCore.wcBindable,
    // `mimeType` deliberately appears on TWO surfaces: as an output `property`
    // (inherited from RecorderCore — the browser-resolved recording type, event
    // `mimetype-changed`) and as an `input` (the `mime-type` request attribute). They
    // share a base name but are distinct directions: the property is read-only output
    // (getter → Core), the input is the write-only request (setter → attribute, read
    // back in _options()). See README "request vs. resolved".
    inputs: [
      { name: "mimeType", attribute: "mime-type" },
      { name: "timeslice", attribute: "timeslice" },
      { name: "audioBitsPerSecond", attribute: "audio-bits" },
      { name: "videoBitsPerSecond", attribute: "video-bits" },
    ],
    commands: RecorderCore.wcBindable.commands,
  };

  private _core: RecorderCore;
  private _connectedCallbackPromise: Promise<void> = Promise.resolve();
  private _internals: ElementInternals | null = null;

  constructor() {
    super();
    this._core = new RecorderCore(this);
    this._internals = attachCssStates(this);
    wireCssStates(this, this._internals, {
      "wcs-recorder:recording-changed": (d) => ({ recording: d === true }),
      "wcs-recorder:paused-changed":    (d) => ({ paused: d === true }),
      "wcs-recorder:error":             (d) => ({ error: d != null }),
    });
  }

  // CSS state reflection (:state()) — debug-only snapshot getter. NOT part of
  // wc-bindable (not a bind target); see README "CSS styling with :state()".
  // MUST NOT return the live CustomStateSet (that would let callers write
  // states from outside, defeating the point of :state() being read-only).
  get debugStates(): string[] {
    return readDebugStates(this._internals);
  }

  get connectedCallbackPromise(): Promise<void> {
    return this._connectedCallbackPromise;
  }

  // --- Attribute accessors ---

  // `mimeType` is an OUTPUT value property (the Core-resolved recording type,
  // published via `wcs-recorder:mimetype-changed`), so the getter delegates to the
  // Core — NOT the `mime-type` input attribute. The attribute is a *request*: the
  // browser may pick a different type, or fill one in when none was requested, and
  // bindings must read the actual value. The input side is read straight from the
  // attribute in `_options()`. The setter still writes the request attribute.
  //
  // The setters never let setAttribute stringify null / undefined (a "undefined"
  // mime-type would be requested from MediaRecorder): `null` removes the
  // attribute (no request — the browser's default), `undefined` restores the
  // attribute the element started with (wc-bindable producer guidance P1;
  // @wcstack/state, React 19 and a direct assignment deliver it).
  get mimeType(): string { return this._core.mimeType; }
  set mimeType(value: string | null | undefined) { reflectAttribute(this, "mime-type", value); }

  get timeslice(): number { return this._numberAttr("timeslice"); }
  set timeslice(value: number | null | undefined) { reflectAttribute(this, "timeslice", value); }

  get audioBitsPerSecond(): number { return this._numberAttr("audio-bits"); }
  set audioBitsPerSecond(value: number | null | undefined) { reflectAttribute(this, "audio-bits", value); }

  get videoBitsPerSecond(): number { return this._numberAttr("video-bits"); }
  set videoBitsPerSecond(value: number | null | undefined) { reflectAttribute(this, "video-bits", value); }

  // --- Core delegated getters ---

  get recording(): boolean { return this._core.recording; }
  get paused(): boolean { return this._core.paused; }
  get duration(): number { return this._core.duration; }
  get blob(): Blob | null { return this._core.blob; }
  get objectURL(): string | null { return this._core.objectURL; }
  get error(): WcsMediaErrorDetail | null { return this._core.error; }
  /** The last failure's serializable `WcsIoErrorInfo` (Phase 6 taxonomy), or null. */
  get errorInfo(): WcsIoErrorInfo | null { return this._core.errorInfo; }

  // --- Commands ---

  /** Borrow a stream (the direct-channel sink). */
  attachStream(stream: MediaStream): void {
    this._core.attachStream(stream);
  }

  start(): void {
    this._core.start(this._options());
  }

  stop(): void { this._core.stop(); }
  pause(): void { this._core.pause(); }
  resume(): void { this._core.resume(); }

  // --- Internal ---

  private _numberAttr(name: string): number {
    const attr = this.getAttribute(name);
    if (attr === null || attr.trim() === "") return NaN;
    const parsed = Number(attr);
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  private _options(): RecorderOptions {
    const o: RecorderOptions = {};
    // Read the requested type from the input attribute directly — `get mimeType()` is
    // the resolved OUTPUT value, not the request.
    const requested = this.getAttribute("mime-type") ?? "";
    if (requested) o.mimeType = requested;
    if (Number.isFinite(this.timeslice)) o.timeslice = this.timeslice;
    if (Number.isFinite(this.audioBitsPerSecond)) o.audioBitsPerSecond = this.audioBitsPerSecond;
    if (Number.isFinite(this.videoBitsPerSecond)) o.videoBitsPerSecond = this.videoBitsPerSecond;
    return o;
  }

  // --- Lifecycle ---

  connectedCallback(): void {
    // Re-apply input properties assigned before custom element upgrade.
    upgradeProperties(this);
    this.style.display = "none";
    this._connectedCallbackPromise = this._core.observe();
  }

  // Moved by moveBefore() (a list row a reorder moves): where this element is changes nothing of what it
  // does, so nothing stops and nothing starts again. With no connectedMoveCallback the browser calls
  // disconnectedCallback and connectedCallback instead (docs/timing-and-firing-contract.md §25)
  connectedMoveCallback(): void {}

  disconnectedCallback(): void {
    this._core.dispose();
  }
}
