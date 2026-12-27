export { bootstrapCookie } from "./bootstrapCookie.js";
export { getConfig } from "./config.js";
export { CookieCore } from "./core/CookieCore.js";
export { WcsCookie } from "./components/Cookie.js";

export { WCS_COOKIE_ERROR_CODE } from "./core/cookieCapabilities.js";

export type {
  IWritableConfig, IWritableTagNames, WcsCookieCoreValues, WcsCookieError, WcsCookieObserveOptions, WcsCookieSnapshot,
  WcsCookieValues, WcsIoErrorInfo,
} from "./types.js";

// Typed element lookups (docs/typescript.md §3): `document.querySelector("wcs-cookie")`
// resolves to the element class. Default tag names only — a page that renames tags via
// `IWritableTagNames` is outside this map. Declared here so the augmentation ships in
// dist/index.d.ts; it applies once this package's types are in the consuming program
// (`import "@wcstack/cookie"` or a tsconfig `types` entry).
import type { WcsCookie } from "./components/Cookie.js";
declare global {
  interface HTMLElementTagNameMap {
    "wcs-cookie": WcsCookie;
  }
}
