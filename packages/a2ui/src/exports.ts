export { bootstrapA2ui } from "./bootstrapA2ui.js";
export { getConfig } from "./config.js";
export { WcsA2ui } from "./components/A2ui.js";
export { defineCatalog } from "./catalog.js";

export type { IA2uiActionMessage, IA2uiErrorMessage } from "./components/A2ui.js";
export type { ICatalogResult, IPart, IPartMember } from "./catalog.js";
export type { AnswerPart, IAnswerStream } from "./reader.js";
export type { IWritableConfig, IWritableTagNames, WcsA2uiValues } from "./types.js";

// Typed element lookups (docs/typescript.md §3). Default tag name only.
import type { WcsA2ui } from "./components/A2ui.js";
declare global {
  interface HTMLElementTagNameMap {
    "wcs-a2ui": WcsA2ui;
  }
}
