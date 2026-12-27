import type { WcsIoErrorInfo } from "./core/platformCapability.js";

export interface ITagNames {
  readonly fetch: string;
  readonly fetchHeader: string;
  readonly fetchBody: string;
  readonly fetchDefaults: string;
  readonly infiniteScroll: string;
}

export interface IWritableTagNames {
  fetch?: string;
  fetchHeader?: string;
  fetchBody?: string;
  fetchDefaults?: string;
  infiniteScroll?: string;
}

export interface IConfig {
  readonly autoTrigger: boolean;
  readonly triggerAttribute: string;
  readonly tagNames: ITagNames;
}

export interface IWritableConfig {
  autoTrigger?: boolean;
  triggerAttribute?: string;
  tagNames?: IWritableTagNames;
}

// wc-bindable protocol manifest types — single source of truth in /protocol/wc-bindable.ts.
export type {
  IWcBindable, IWcBindableProperty, IWcBindableInput, IWcBindableCommand,
} from "./protocol/wcBindable.js";

/**
 * HTTP error returned when the server responds with a non-ok status (>= 400).
 */
export interface WcsFetchHttpError {
  status: number;
  statusText: string;
  body: string;
}

/**
 * Value types for FetchCore (headless) — the 6 async state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 *
 * @example
 * ```typescript
 * interface User { id: number; name: string; }
 * const core = new FetchCore();
 * bind(core, (name: keyof WcsFetchCoreValues<User>, value) => { ... });
 * ```
 */
export interface WcsFetchCoreValues<T = unknown> {
  value: T;
  loading: boolean;
  error: WcsFetchHttpError | Error | null;
  status: number;
  /** Managed object URL for a `responseType: "blob"` response; null otherwise. */
  objectURL: string | null;
  /** Last failure's serializable taxonomy (stable code/phase/recoverable), or null. */
  errorInfo: WcsIoErrorInfo | null;
}

/**
 * Value types for the Shell (`<wcs-fetch>`) — extends Core with `trigger`.
 * Use with framework adapters for compile-time type checking.
 *
 * @example
 * ```tsx
 * // React
 * interface User { id: number; name: string; }
 * const [ref, values] = useWcBindable<HTMLElement, WcsFetchValues<User>>();
 * values.value   // User
 * values.loading // boolean
 * ```
 */
export interface WcsFetchValues<T = unknown> extends WcsFetchCoreValues<T> {
  trigger: boolean;
}

/**
 * What `<wcs-fetch>`'s `fetch(url, init)` takes beside the url, for that request only — a command token carries
 * it: `this.$command.load.emit("/api/users", { method: "POST", body: user })`.
 */
export interface WcsFetchCommandInit {
  /** The method, in place of the element's `method`. */
  method?: string;
  /** Headers added to the `<wcs-fetch-header>` ones (a same name replaces it). */
  headers?: Record<string, string>;
  /** The body, in place of the element's `body` — which is then kept for the next request. */
  body?: unknown;
}
