// A2UI's JSON Pointers and the state's paths.
import { invalid } from "./errors.js";

/** Where the surface's data model is in its state. */
export const DATA = "d";

// What the grammar of data-wcs and of state paths gives a meaning to, and the names an object must not get from outside.
const UNUSABLE = /[.*$#@|;:,(){}[\]<>"'`&\\\s]/;
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);

/** `/users/0/name` -> `["users", "0", "name"]`. A key no state path can hold is refused. */
export function segments(pointer: string, at = ""): string[] {
  const list = pointer.split("/").filter((s) => s !== "" && s !== ".").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
  for (const s of list) {
    if (UNUSABLE.test(s) || FORBIDDEN.has(s)) invalid(at, `The key "${s}" cannot be used in a path.`);
  }
  return list;
}

/** `/name` from the root, `name` from `scope` (the row a list's template is drawn for), as a state path. */
export const toPath = (pointer: string, scope: string): string =>
  [pointer.startsWith("/") ? DATA : scope, ...segments(pointer)].join(".");
