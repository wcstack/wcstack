export { bootstrapPointerDrag } from "./bootstrapPointerDrag.js";
export { getConfig } from "./config.js";
export { PointerDragCore } from "./core/PointerDragCore.js";
export { WcsPointerDrag } from "./components/PointerDrag.js";

export type {
  IWritableConfig, IWritableTagNames, WcsPointerDragCoreValues, WcsPointerDragDetail, WcsPointerDragInset,
  WcsPointerDragValues,
} from "./types.js";

// Typed element lookups (docs/typescript.md §3): `document.querySelector("wcs-pointer-drag")`
// resolves to the element class. Default tag names only — a page that renames tags via
// `IWritableTagNames` is outside this map. Declared here so the augmentation ships in
// dist/index.d.ts; it applies once this package's types are in the consuming program
// (`import "@wcstack/pointer-drag"` or a tsconfig `types` entry).
import type { WcsPointerDrag } from "./components/PointerDrag.js";
declare global {
  interface HTMLElementTagNameMap {
    "wcs-pointer-drag": WcsPointerDrag;
  }
}
