import type { WcsIoErrorInfo } from "./core/platformCapability.js";

export interface ITagNames {
  readonly cookie: string;
}

export interface IWritableTagNames {
  cookie?: string;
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

export type { WcsIoErrorInfo } from "./core/platformCapability.js";

/** Why the cookie could not be given: it could not be read, or `decode` could not decode it. */
export interface WcsCookieError {
  readonly message: string;
}

export interface WcsCookieObserveOptions {
  /** Give the value through `decodeURIComponent`. */
  decode?: boolean;
}

/** What `wcs-cookie:change` carries. Never changed after it was told. */
export interface WcsCookieSnapshot {
  /** The cookie's value; `null` where there is none, or where it could not be given (`error`). */
  readonly value: string | null;
  /** Whether the browser tells a change of the cookie (the Cookie Store API: a secure context). */
  readonly supported: boolean;
  readonly error: WcsCookieError | null;
  readonly errorInfo: WcsIoErrorInfo | null;
}

/** Value types for CookieCore (headless) — the observable state properties. */
export type WcsCookieCoreValues = WcsCookieSnapshot;

/** Value types for the Shell (`<wcs-cookie>`): the Core's outputs and the two inputs. */
export type WcsCookieValues = WcsCookieCoreValues & {
  name: string;
  decode: boolean;
};
