export { bootstrapScroll } from "./bootstrapScroll.js";
export { getConfig } from "./config.js";
export { ScrollCore } from "./core/ScrollCore.js";
export { WcsScroll } from "./components/Scroll.js";

export type {
  IWritableConfig, IWritableTagNames, WcsScrollCoreValues, WcsScrollPosition, WcsScrollValues,
} from "./types.js";

// Typed element lookups (docs/typescript.md §3): `document.querySelector("wcs-scroll")`
// resolves to the element class. Default tag names only — a page that renames tags via
// `IWritableTagNames` is outside this map. Declared here so the augmentation ships in
// dist/index.d.ts; it applies once this package's types are in the consuming program
// (`import "@wcstack/scroll"` or a tsconfig `types` entry).
import type { WcsScroll } from "./components/Scroll.js";
declare global {
  interface HTMLElementTagNameMap {
    "wcs-scroll": WcsScroll;
  }
}
