import {
  IMidiDevice, IMidiMessage, IMidiOptions, IWcBindable, MidiMessageType,
  MidiPermissionState,
} from "../types.js";
import type { WcsIoErrorInfo } from "./platformCapability.js";
import { deriveMidiErrorInfo } from "./midiCapabilities.js";
import { parseMessage } from "../midi/parseMessage.js";

const UNSUPPORTED = "unsupported";

// Minimal structural types for the Web MIDI API. The DOM lib does not ship them
// in every TypeScript configuration, and structural types keep the Core testable
// against a fake without casting through `any` at each use site.
interface MidiPortLike extends EventTarget {
  id: string;
  name?: string | null;
  manufacturer?: string | null;
  state: string;
  type?: string;
}
interface MidiInputLike extends MidiPortLike {
  onmidimessage: ((event: any) => void) | null;
}
interface MidiOutputLike extends MidiPortLike {
  send(data: number[] | Uint8Array, timestamp?: number): void;
}
interface MidiAccessLike {
  inputs: Map<string, MidiInputLike>;
  outputs: Map<string, MidiOutputLike>;
  onstatechange: ((event: any) => void) | null;
  sysexEnabled?: boolean;
}

const detailOf = (event: Event): any => (event as CustomEvent).detail;
const messageField = <K extends keyof IMidiMessage>(key: K) =>
  (event: Event): IMidiMessage[K] | null => detailOf(event)?.[key] ?? null;

/**
 * Headless Web MIDI primitive: a framework-agnostic wrapper around
 * `navigator.requestMIDIAccess()` exposed through the wc-bindable protocol.
 *
 * Direction is genuinely two-way, unlike `@wcstack/permission` (monitor only):
 * incoming messages flow element → state as `event`-semantics occurrences, and
 * `send()` is a command going the other way. Both live on one node because a
 * page holds exactly one `MIDIAccess` — splitting input and output into two tags
 * would only force them to coordinate over the same shared handle.
 *
 * Nothing starts on construction. `requestMIDIAccess()` can raise a permission
 * prompt, so it is deliberately command-driven (`request()`), matching the
 * `idle` / Generic Sensor family. `observe({ auto: true })` opts back into
 * requesting immediately, and `observe()` after `dispose()` acquires again the
 * access the last `request()` got, when no prompt can appear (an element taken
 * out of the document and put back).
 *
 * The `MIDIAccess` handle itself is never published: the Core owns it and drops
 * it in `close()` / `dispose()`, as `worker` / `websocket` / `broadcast` do with
 * theirs. Only values cross the protocol boundary.
 */
export class MidiCore extends EventTarget {
  static wcBindable: IWcBindable = {
    protocol: "wc-bindable",
    version: 1,
    properties: [
      // One occurrence event, decomposed into derived getters
      // (async-io-node-guidelines.md §4.2). Never same-value guarded: two
      // identical note-ons are two distinct presses.
      { name: "message", event: "wcs-midi:message", semantics: "event" },
      { name: "type", event: "wcs-midi:message", semantics: "event", getter: messageField("type") },
      { name: "channel", event: "wcs-midi:message", semantics: "event", getter: messageField("channel") },
      { name: "note", event: "wcs-midi:message", semantics: "event", getter: messageField("note") },
      { name: "velocity", event: "wcs-midi:message", semantics: "event", getter: messageField("velocity") },
      { name: "control", event: "wcs-midi:message", semantics: "event", getter: messageField("control") },
      { name: "value", event: "wcs-midi:message", semantics: "event", getter: messageField("value") },
      { name: "devices", event: "wcs-midi:devices", semantics: "state" },
      { name: "connected", event: "wcs-midi:statechange", semantics: "state" },
      { name: "permission", event: "wcs-midi:permission", semantics: "state" },
      { name: "granted", event: "wcs-midi:permission", semantics: "state", getter: (e: Event) => detailOf(e) === "granted" },
      { name: "denied", event: "wcs-midi:permission", semantics: "state", getter: (e: Event) => detailOf(e) === "denied" },
      { name: "unsupported", event: "wcs-midi:permission", semantics: "state", getter: (e: Event) => detailOf(e) === UNSUPPORTED },
      { name: "error", event: "wcs-midi:error", semantics: "state" },
      { name: "errorInfo", event: "wcs-midi:error-info-changed", semantics: "state" },
    ],
    commands: [
      { name: "request", async: true },
      { name: "close" },
      { name: "send" },
    ],
  };

  private _target: EventTarget;
  private _options: IMidiOptions = {};

  private _access: MidiAccessLike | null = null;
  private _hookedInputs = new Set<MidiInputLike>();

  private _message: IMidiMessage | null = null;
  private _devices: IMidiDevice[] = [];
  private _connected = false;
  private _permission: MidiPermissionState = "prompt";
  private _error: string | null = null;
  private _errorInfo: WcsIoErrorInfo | null = null;

  private _permissionStatus: PermissionStatus | null = null;

  // Monotonic id bumped by every request(), close() and dispose(). An in-flight
  // requestMIDIAccess() captures it and bails on resolve when superseded, so a
  // rapid disconnect→reconnect (or a close() mid-flight) never hooks listeners
  // onto a torn-down instance.
  private _gen = 0;

  // The generation of the request in flight: observe() starts none while it is
  // the current one (a request() before the connect-time decision took it,
  // timing-and-firing-contract §23.3).
  private _pendingGen = -1;

  // The sysex of the access the last request() acquired; null before one, after
  // a refused one and after close(). dispose() keeps it: observe() acquires that
  // access again when its permission is still granted (an element taken out of
  // the document and put back, as a route left and entered again does). Only the
  // command's success counts: an access `auto` acquired is `auto`'s to decide on
  // the next connect, so an `auto` the page turns off there still requests
  // nothing. A refused request, `auto`'s included, forgets it.
  private _grantedSysex: boolean | null = null;

  private _ready: Promise<void> = Promise.resolve();

  constructor(options?: IMidiOptions | null, target?: EventTarget) {
    super();
    this._target = target ?? this;
    if (options) this._options = { ...options };
  }

  // --- Observable getters ---

  get message(): IMidiMessage | null { return this._message; }
  get type(): MidiMessageType | null { return this._message?.type ?? null; }
  get channel(): number | null { return this._message?.channel ?? null; }
  get note(): number | null { return this._message?.note ?? null; }
  get velocity(): number | null { return this._message?.velocity ?? null; }
  get control(): number | null { return this._message?.control ?? null; }
  get value(): number | null { return this._message?.value ?? null; }

  get devices(): IMidiDevice[] { return this._devices; }
  get connected(): boolean { return this._connected; }
  get permission(): MidiPermissionState { return this._permission; }
  get granted(): boolean { return this._permission === "granted"; }
  get denied(): boolean { return this._permission === "denied"; }
  get unsupported(): boolean { return this._permission === UNSUPPORTED; }
  get error(): string | null { return this._error; }
  get errorInfo(): WcsIoErrorInfo | null { return this._errorInfo; }

  /** Resolves once the current (or initial) access attempt settles. */
  get ready(): Promise<void> { return this._ready; }

  // --- Public API ---

  /**
   * Store the options and decide whether to request access: when `auto` is set,
   * or when `dispose()` dropped an access the last `request()` acquired and its
   * permission is still granted (so no prompt can appear). A missing API is
   * reported as `unsupported` here, `auto` or not. Idempotent: calling it again
   * with new options re-applies port selection to the live access without
   * re-requesting, and it starts nothing while a request is in flight.
   */
  observe(options: IMidiOptions): Promise<void> {
    this.setOptions(options);
    if (this._access !== null || this._pendingGen === this._gen) return this._ready;
    if (options.auto || this._resolveApi() === null) {
      // _request() reports a missing API at once: no prompt is involved, so the
      // page learns it at connect rather than at its first request()
      this._ready = this._request(false);
    } else if (this._grantedSysex !== null) {
      this._ready = this._reacquire();
    }
    return this._ready;
  }

  /**
   * Re-apply port selection / channel filtering. Cheap and safe at any time —
   * with no access held it only records the options for a later `request()`.
   */
  setOptions(options: IMidiOptions): void {
    this._options = { ...this._options, ...options };
    if (this._access) this._hookInputs(this._access);
  }

  /**
   * Acquire MIDI access. Never rejects: a refusal or a missing API surfaces as
   * `permission` / `error` state (async-io-node-guidelines.md §3.6).
   */
  request(): Promise<void> {
    return this._request(true);
  }

  // `remember`: an access the command acquired is what observe() acquires again
  // after dispose(); one `auto` acquired is not. Any refusal forgets it.
  private _request(remember: boolean): Promise<void> {
    const requestAccess = this._resolveApi();
    if (!requestAccess) {
      this._setPermission(UNSUPPORTED);
      this._setError(UNSUPPORTED, UNSUPPORTED);
      this._ready = Promise.resolve();
      return this._ready;
    }
    const gen = ++this._gen;
    this._pendingGen = gen;
    const sysex = this._options.sysex === true;
    this._probePermission();
    this._ready = requestAccess({ sysex }).then(
      (access: MidiAccessLike) => {
        if (gen !== this._gen) return;
        this._pendingGen = -1;
        if (remember) this._grantedSysex = sysex;
        // A request made while connected got another access: the one it replaces is
        // let go of, so that close() leaves no listener on it.
        if (this._access) this._access.onstatechange = null;
        this._access = access;
        access.onstatechange = this._onStateChange;
        this._hookInputs(access);
        // A listener of each event may have closed it, and then nothing more is told
        // (async-io-node-guidelines.md §3.3). A request() there leaves it connected:
        // this access is held until another one arrives.
        this._setError(null);
        if (this._access !== access) return;
        this._setPermission("granted");
        if (this._access !== access) return;
        this._publishDevices(access);
        if (this._access !== access) return;
        this._setConnected(true);
      },
      (error: any) => {
        if (gen !== this._gen) return;
        this._pendingGen = -1;
        this._grantedSysex = null;
        const told = this._errorInfo;
        this._setPermission("denied");
        // A listener of that event may have asked again, and its request decides now,
        // or called a send() that failed later than this request.
        if (gen !== this._gen || this._errorInfo !== told) return;
        this._setError(this._messageOf(error), error?.name);
      },
    );
    return this._ready;
  }

  /**
   * Release the access handle and detach every listener, keeping the observed
   * permission state. `connected` goes to `false` and `devices` to `[]`, both
   * published. A later `request()` re-acquires; `observe()` does not by itself.
   */
  close(): void {
    // Before the events: a request() inside one of them is remembered.
    this._grantedSysex = null;
    this._release();
  }

  /**
   * Send a raw MIDI message to the selected output port (or the first available
   * one). No-op when no output is reachable; a failing `send()` surfaces on
   * `error` rather than throwing.
   *
   * Positional arguments pass through verbatim from command-token
   * (docs/spec-proposal-command-token-arguments.md).
   */
  send(data: number[] | Uint8Array, timestamp?: number): void {
    const port = this._resolveOutput();
    if (!port) return;
    try {
      port.send(data, timestamp);
    } catch (error: any) {
      this._setError(this._messageOf(error), "send");
    }
  }

  /**
   * Detach everything. Headless callers own this lifecycle themselves: without
   * it the live `onmidimessage` handlers keep this instance reachable for as
   * long as the ports are alive.
   */
  dispose(): void {
    // Unlike close(), keeps what the last request() acquired: a later observe()
    // acquires it again when its permission is still granted.
    //
    // The listener goes before the events: a request() inside one of them watches
    // the permission again.
    if (this._permissionStatus) {
      this._permissionStatus.removeEventListener("change", this._onPermissionChange);
      this._permissionStatus = null;
    }
    this._release();
  }

  // --- Internal: access ---

  // A disconnect publishes what it changes (timing-and-firing-contract §22).
  // Without the access the ports are no longer tracked, so `devices` is emptied
  // with its event: a page put back must not list a keyboard it cannot hear.
  private _release(): void {
    this._gen++;
    this._unhookInputs();
    if (this._access) {
      this._access.onstatechange = null;
      this._access = null;
    }
    // No access is held whatever a listener of the first event calls: a request()
    // is answered later.
    this._setConnected(false);
    this._setDevices([]);
  }

  // observe() after dispose(): request again only when the permission for the
  // sysex asked now is granted, so no prompt can appear. A request(), close()
  // or dispose() while the answer is pending takes the decision (_gen).
  //
  // Where the browser answers, its answer decides, and one that is not
  // `granted` is published: the element learned that the grant went away (a
  // page reading `granted` with `connected: false` could not tell it must ask
  // again). Where it does not, the outcome last inferred from request() stands,
  // and only for the sysex it was inferred at (a sysex grant is a separate
  // permission); nothing new is known, so nothing is published.
  private _reacquire(): Promise<void> {
    const gen = this._gen;
    const sysex = this._options.sysex === true;
    return this._queryPermission(sysex).then((answer) => {
      if (gen !== this._gen) return;
      if (answer === null) {
        if (this._permission === "granted" && this._grantedSysex === sysex) return this.request();
        return;
      }
      if (answer === "granted") return this.request();
      this._setPermission(answer);
    });
  }

  // The Permissions API's answer for midi at this sysex; null where the browser
  // gives none (no Permissions API, or the descriptor is not understood).
  private _queryPermission(sysex: boolean): Promise<MidiPermissionState | null> {
    // Only reached after _resolveApi() found navigator.requestMIDIAccess.
    const permissions = (globalThis as { navigator?: any }).navigator.permissions;
    if (!permissions || typeof permissions.query !== "function") return Promise.resolve(null);
    return permissions.query({ name: "midi", sysex }).then(
      (status: PermissionStatus) => status.state as MidiPermissionState,
      () => null,
    );
  }

  // --- Internal: API resolution ---

  // Resolved at call time, never cached: keeps the unsupported branch honest and
  // lets tests swap the global (async-io-node-guidelines.md §3.7). Read off
  // globalThis rather than the bare identifier so an SSR/worker context with no
  // navigator at all takes the same "unsupported" path as Safari.
  private _resolveApi(): ((options: { sysex: boolean }) => Promise<MidiAccessLike>) | null {
    const nav = (globalThis as { navigator?: any }).navigator;
    if (!nav || typeof nav.requestMIDIAccess !== "function") return null;
    return (options) => nav.requestMIDIAccess(options);
  }

  private _messageOf(error: any): string {
    return typeof error?.message === "string" && error.message !== "" ? error.message : "MIDI error";
  }

  // --- Internal: permission monitoring ---

  // Optional extra: browsers that answer query({name:"midi"}) let a grant flipped
  // in site settings flow into the declarative state without a re-request. Where
  // the descriptor is rejected we simply keep inferring from request() outcomes.
  private _probePermission(): void {
    if (this._permissionStatus) return;
    // Only ever reached after _resolveApi() found navigator.requestMIDIAccess,
    // so navigator itself is known to exist here.
    const permissions = (globalThis as { navigator?: any }).navigator.permissions;
    if (!permissions || typeof permissions.query !== "function") return;
    const gen = this._gen;
    permissions.query({ name: "midi", sysex: this._options.sysex === true }).then(
      (status: PermissionStatus) => {
        if (gen !== this._gen) return;
        this._permissionStatus = status;
        // Before the event: a dispose() inside it takes the listener off.
        status.addEventListener("change", this._onPermissionChange);
        this._setPermission(status.state as MidiPermissionState);
      },
      () => { /* descriptor not understood — request() outcomes remain the source */ },
    );
  }

  private _onPermissionChange = (event: Event): void => {
    this._setPermission((event.target as PermissionStatus).state as MidiPermissionState);
  };

  // --- Internal: ports ---

  private _matches(port: MidiPortLike, selector: string): boolean {
    if (port.id === selector) return true;
    const name = port.name ?? "";
    return name.toLowerCase().startsWith(selector.toLowerCase());
  }

  // Takes the access explicitly rather than reading the field: every call site
  // already holds a non-null handle, and a defensive re-check here would be a
  // branch no test could ever reach.
  private _selectedInputs(access: MidiAccessLike): MidiInputLike[] {
    const all = [...access.inputs.values()];
    const selector = this._options.input;
    // No selector means "whatever is plugged in" — the expectation for MIDI is
    // that a controller just works, not that the page names it first.
    if (selector === undefined || selector === null || selector === "") return all;
    return all.filter((port) => this._matches(port, selector));
  }

  private _resolveOutput(): MidiOutputLike | null {
    if (!this._access) return null;
    const all = [...this._access.outputs.values()];
    const selector = this._options.output;
    if (selector === undefined || selector === null || selector === "") return all[0] ?? null;
    return all.find((port) => this._matches(port, selector)) ?? null;
  }

  private _hookInputs(access: MidiAccessLike): void {
    const wanted = new Set(this._selectedInputs(access));
    for (const port of this._hookedInputs) {
      if (!wanted.has(port)) {
        port.onmidimessage = null;
        this._hookedInputs.delete(port);
      }
    }
    for (const port of wanted) {
      if (this._hookedInputs.has(port)) continue;
      port.onmidimessage = this._onMidiMessage;
      this._hookedInputs.add(port);
    }
  }

  private _unhookInputs(): void {
    for (const port of this._hookedInputs) port.onmidimessage = null;
    this._hookedInputs.clear();
  }

  private _onStateChange = (): void => {
    // Port list changed: re-apply selection (a newly plugged input must start
    // delivering) and republish. `onstatechange` is only installed while an
    // access is held and cleared in close(), so the handle is non-null here.
    const access = this._access!;
    this._hookInputs(access);
    this._publishDevices(access);
  };

  private _onMidiMessage = (event: { data?: Uint8Array | null; target?: any; timeStamp?: number }): void => {
    const raw = event.data;
    if (!raw) return;
    const parsed = parseMessage(raw);
    const channelFilter = this._options.channel;
    if (channelFilter != null && parsed.channel !== null && parsed.channel !== channelFilter) return;
    const port = event.target as MidiPortLike | undefined;
    this._publishMessage({
      ...parsed,
      // Fresh copy every time: the platform buffer must never be handed out
      // (producer snapshot contract).
      data: new Uint8Array(raw),
      port: port?.id ?? "",
      portName: port?.name ?? "",
      timestamp: event.timeStamp ?? 0,
    });
  };

  // --- Internal: state setters ---

  // Occurrence, not state: identical payloads are distinct presses, so there is
  // deliberately no same-value guard here.
  private _publishMessage(message: IMidiMessage): void {
    this._message = message;
    this._target.dispatchEvent(new CustomEvent("wcs-midi:message", { detail: message, bubbles: true }));
  }

  private _publishDevices(access: MidiAccessLike): void {
    this._setDevices(this._snapshotDevices(access));
  }

  private _setDevices(next: IMidiDevice[]): void {
    if (this._sameDevices(next)) return;
    // Fresh array assigned before notifying (producer snapshot contract).
    this._devices = next;
    this._target.dispatchEvent(new CustomEvent("wcs-midi:devices", { detail: next, bubbles: true }));
  }

  private _snapshotDevices(access: MidiAccessLike): IMidiDevice[] {
    const collect = (ports: Map<string, MidiPortLike>, direction: "input" | "output"): IMidiDevice[] =>
      [...ports.values()].map((port) => ({
        id: port.id,
        name: port.name ?? "",
        manufacturer: port.manufacturer ?? "",
        direction,
        state: port.state === "connected" ? "connected" : "disconnected",
      }));
    return [
      ...collect(access.inputs as Map<string, MidiPortLike>, "input"),
      ...collect(access.outputs as Map<string, MidiPortLike>, "output"),
    ];
  }

  // Content comparison, not reference: statechange fires separately for the
  // input and the output side of one physical device, so an unfiltered
  // republish would double-notify on every plug.
  private _sameDevices(next: IMidiDevice[]): boolean {
    if (next.length !== this._devices.length) return false;
    return next.every((device, i) => {
      const prev = this._devices[i];
      return prev.id === device.id && prev.state === device.state
        && prev.direction === device.direction && prev.name === device.name;
    });
  }

  private _setConnected(connected: boolean): void {
    if (this._connected === connected) return;
    this._connected = connected;
    this._target.dispatchEvent(new CustomEvent("wcs-midi:statechange", { detail: connected, bubbles: true }));
  }

  private _setPermission(permission: MidiPermissionState): void {
    if (this._permission === permission) return;
    this._permission = permission;
    this._target.dispatchEvent(new CustomEvent("wcs-midi:permission", { detail: permission, bubbles: true }));
  }

  // errorInfo transitions with error (no same-value guard on a failure: a fresh
  // object is built per failure). Both are written before either is told.
  private _setError(error: string | null, name?: string): void {
    const changed = this._error !== error;
    const info = error === null ? null : deriveMidiErrorInfo(name, error);
    if (this._errorInfo === null && info === null) return;
    this._error = error;
    this._errorInfo = info;
    if (changed) this._target.dispatchEvent(new CustomEvent("wcs-midi:error", { detail: error, bubbles: true }));
    // A listener of that event may have issued the next command: errorInfo is told
    // only while it is still the element's (async-io-node-guidelines.md §3.3).
    if (this._errorInfo !== info) return;
    this._target.dispatchEvent(new CustomEvent("wcs-midi:error-info-changed", { detail: info, bubbles: true }));
  }
}
