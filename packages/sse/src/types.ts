export interface ITagNames {
  readonly sse: string;
}

export interface IWritableTagNames {
  sse?: string;
}

export interface IConfig {
  readonly tagNames: ITagNames;
}

export interface IWritableConfig {
  tagNames?: IWritableTagNames;
}

// wc-bindable protocol manifest types — single source of truth in /protocol/wc-bindable.ts.
export type {
  IWcBindable, IWcBindableProperty, IWcBindableInput, IWcBindableCommand,
} from "./protocol/wcBindable.js";

import type { WcsIoErrorInfo } from "./core/platformCapability.js";

/**
 * Options for `SseCore.connect()` / the headless `connect` command.
 * Single source of truth — referenced by both `SseCore.connect` and
 * `WcsSseCoreCommands.connect`.
 */
export interface SseConnectOptions {
  withCredentials?: boolean;
  /** Named SSE events (`event:` field) to subscribe to, besides the unnamed `message`. */
  events?: string[];
  /** When true, skip JSON auto-parsing and keep `data` as the raw string. */
  raw?: boolean;
  /**
   * The `data` that ends the stream, compared with an event's text before it is parsed (default: none). A server
   * that has sent everything closes the connection, and an EventSource answers a close by connecting again: a server
   * that marks its end instead — Laravel's `</stream>`, `[DONE]` — is closed here for good, as `close()` does
   * (no `autoReconnect`, no `staleAfter`). The marker itself is not delivered as `message` (#833).
   */
  endData?: string;
  /**
   * Milliseconds without an event after which an open stream is treated as lost and reopened
   * (0 or absent: never). An EventSource does not notice a connection that died without being
   * closed — a laptop's sleep, a NAT that forgot it, a proxy — and stays OPEN; the server must send
   * an event the element listens to (unnamed, or a name in `events`) more often than this.
   */
  staleAfter?: number;
  /**
   * Reopen a stream the browser gave up on — a permanent close (`readyState` CLOSED, an HTTP
   * error), which an `EventSource` never retries — after `reconnectInterval` ms (default false).
   * A transient drop the browser reconnects itself (CONNECTING) is left to the browser.
   */
  autoReconnect?: boolean;
  /** Milliseconds to wait before each reopen (default 3000). */
  reconnectInterval?: number;
  /**
   * The wait before a reopen varies at random within `reconnectInterval` × (1 ± `reconnectJitter`), from 0 to 1
   * (default 0.5, since 5.0): streams a restart or a maintenance closed together do not all reopen in the same
   * instant (#856). 0 waits exactly `reconnectInterval`, as up to 4.x. The same as `<wcs-ws>`.
   */
  reconnectJitter?: number;
  /**
   * What each further wait is multiplied by while the stream stays closed, 1 or more (default 1: a fixed interval).
   * While it backs off, the network coming back and the tab being shown again end the wait at once. Since 5.1 (#856).
   */
  reconnectBackoff?: number;
  /** The longest wait in ms, before the jitter (default: none). Since 5.1 (#856). */
  maxReconnectInterval?: number;
  /** Most reopens in a row (default Infinity); the count starts again when the stream opens. */
  maxReconnects?: number;
  /**
   * The url a reopen opens, read at each attempt (default: the `url` given to `connect()`). An
   * attempt it returns an empty string for does nothing. `<wcs-sse>` passes its `url` as it is
   * then, so a token refreshed into the url is used.
   */
  reconnectUrl?: () => string;
}

/**
 * Detail payload of the `message` property.
 *
 * SSE streams can carry named events (`event: foo\ndata: ...`). All subscribed
 * events — the unnamed `message` plus any names listed in the `events` input —
 * are funneled into the single `message` property; the `event` field tells which
 * one fired. State-side code branches on `event`.
 */
export interface WcsSseMessage<T = unknown> {
  /** The event type that fired (`"message"` for unnamed events). */
  event: string;
  /** The parsed (or raw, when `raw` is set) payload. */
  data: T;
  /** The `id:` field of the SSE event, if any. */
  lastEventId: string;
}

/**
 * Value types for SseCore (headless) — the async state properties.
 *
 * `error` is the raw failure: the `error` Event dispatched by EventSource on
 * connection loss, or the Error thrown by the `EventSource` constructor (e.g. an
 * invalid URL). SSE error events carry no structured fields (unlike WebSocket's
 * CloseEvent), so there is nothing to normalize — the raw value is surfaced.
 */
export interface WcsSseCoreValues<T = unknown> {
  message: WcsSseMessage<T> | null;
  connected: boolean;
  loading: boolean;
  error: Event | Error | null;
  /** Additive failure taxonomy derived from `error` (stable code / phase / recoverable). */
  errorInfo: WcsIoErrorInfo | null;
  readyState: number;
}

/**
 * Value types for the Shell (`<wcs-sse>`) — extends Core with `trigger`.
 */
export interface WcsSseValues<T = unknown> extends WcsSseCoreValues<T> {
  trigger: boolean;
}

export interface WcsSseInputs {
  url: string;
  withCredentials: boolean;
  events: string;
  raw: boolean;
  endData: string;
  autoReconnect: boolean;
  reconnectInterval: number;
  reconnectJitter: number;
  reconnectBackoff: number;
  maxReconnectInterval: number;
  maxReconnects: number;
  staleAfter: number;
  manual: boolean;
  trigger: boolean;
}

export interface WcsSseCoreCommands {
  connect(url: string, options?: SseConnectOptions): void;
  close(): void;
}

export interface WcsSseCommands {
  connect(): void;
  close(): void;
}
