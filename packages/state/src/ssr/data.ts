/**
 * What `<wcs-ssr>` keeps of the state: the server's snapshot (ssr.ts) and the one drawn without a DOM
 * (src/string) write the same.
 */
/** `value` as the JSON of a `<script>`: nothing in it ends the element. */
export function json(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** The state's own data (no `$` keys, no accessors, no functions). */
export function data(target: Record<string, any>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(target)) {
    if (key[0] === "$") continue;
    const d = Object.getOwnPropertyDescriptor(target, key)!;
    if (d.get !== undefined || d.set !== undefined || typeof d.value === "function") continue;
    out[key] = d.value;
  }
  return out;
}
