// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /io-core/reconnect-wait.ts by scripts/sync-io-core.mjs.
// Run `node scripts/sync-io-core.mjs` after editing the source.
// ===========================================================================

/**
 * reconnect-wait.ts
 *
 * The wait before a reconnect, shared by `<wcs-ws>` and `<wcs-sse>` (issue #856): `interval × backoff^n`, at most
 * `max`, varied at random by `jitter`. One timer at a time.
 *
 * A wait that backs off can be long, and what it waits for can end sooner: the network comes back (`online`), or the
 * person returns to the tab. Then it ends at once, and the next wait starts from `interval` again. Without that, a page
 * measured after an outage came back up to 20 s late. A fixed interval (`backoff` 1) listens to neither: it is short
 * already, and what it does has not changed.
 */
export interface ReconnectWaitOptions {
  /** ms before the first attempt (default 3000). */
  reconnectInterval?: number;
  /** The share of the wait it varies by at random, 0 to 1 (default 0.5). */
  reconnectJitter?: number;
  /** What each further wait is multiplied by, 1 or more (default 1: a fixed interval). */
  reconnectBackoff?: number;
  /** The longest wait in ms, before the jitter (default: none). */
  maxReconnectInterval?: number;
}

export class ReconnectWait {
  private _interval = 3000;
  private _jitter = 0.5;
  private _backoff = 1;
  private _max = Infinity;
  // how many waits there were since the connection last opened (or the page was woken): the power of `backoff`
  private _waits = 0;
  private _timer: ReturnType<typeof setTimeout> | null = null;
  private readonly _run: () => void;

  constructor(run: () => void) {
    this._run = run;
  }

  get pending(): boolean {
    return this._timer !== null;
  }

  configure(options: ReconnectWaitOptions): void {
    const { reconnectInterval, reconnectJitter: jitter, reconnectBackoff: backoff, maxReconnectInterval: max } = options;
    this._interval = reconnectInterval ?? 3000;
    // (a value out of range, NaN included, is the default)
    this._jitter = jitter !== undefined && jitter >= 0 ? Math.min(jitter, 1) : 0.5;
    this._backoff = backoff !== undefined && backoff >= 1 ? backoff : 1;
    this._max = max !== undefined && max > 0 ? max : Infinity;
    this._waits = 0;
  }

  /** The connection opened: the next outage starts from `reconnectInterval` again. */
  opened(): void {
    this._waits = 0;
  }

  start(): void {
    this.clear();
    const wait = Math.min(this._interval * this._backoff ** this._waits++, this._max);
    this._timer = setTimeout(this._end, wait * (1 + this._jitter * (2 * Math.random() - 1)));
    if (this._backoff > 1) this._listen("addEventListener");
  }

  clear(): void {
    if (this._timer === null) return;
    clearTimeout(this._timer);
    this._timer = null;
    if (this._backoff > 1) this._listen("removeEventListener");
  }

  private _end = (): void => {
    this.clear();
    this._run();
  };

  private _wake = (): void => {
    // (`online` in a tab in the background too: what it shows should be current when the person returns)
    if (navigator.onLine === false) return;
    this._waits = 0;
    this._end();
  };

  private _shown = (): void => {
    if (document.visibilityState === "visible") this._wake();
  };

  // (a Core can run where there is no window or no document)
  private _listen(method: "addEventListener" | "removeEventListener"): void {
    globalThis[method]?.("online", this._wake);
    globalThis.document?.[method]("visibilitychange", this._shown);
  }
}
