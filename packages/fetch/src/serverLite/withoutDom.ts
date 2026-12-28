/**
 * The elements' classes extend HTMLElement where they are evaluated: for them, here, that is StringElement. `restore()`
 * puts back what was there (nothing, in Node), and server-lite.ts calls it through `restored.ts` in the same evaluation of
 * modules, so no other code ever sees it.
 */
import { StringElement } from "../protocol/stringElements.js";

const before = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
Object.defineProperty(globalThis, "HTMLElement", { value: StringElement, configurable: true, writable: true });

export function restore(): void {
  if (before) Object.defineProperty(globalThis, "HTMLElement", before);
  else delete (globalThis as { HTMLElement?: unknown }).HTMLElement;
}
