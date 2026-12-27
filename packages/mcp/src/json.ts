/**
 * A state value as JSON. A tool result is JSON text, and a state holds what JSON cannot carry — a
 * function, a `Map`, a `NaN`, an element, a cycle. `JSON.stringify` drops those or throws; here each
 * is named, so what the agent reads says what was there.
 */

import { inspect } from "node:util";

/** How deep a value is followed before `"[depth]"` stands in for the rest. */
const MAX_DEPTH = 32;

/** What was thrown, as text. Anything can be: an `Error`, a string, `null`, an object without a prototype. */
export function textOf(thrown: unknown): string {
  try {
    if (thrown instanceof Error) return String(thrown.message);
    return typeof thrown === "object" && thrown !== null ? JSON.stringify(toJsonable(thrown)) : String(thrown);
  } catch {
    return "something that cannot be shown";
  }
}

/** The same of what was thrown where no call hears of it: an `Error` with where it came from, anything else as Node prints it. */
export function thrownText(thrown: unknown): string {
  try {
    return thrown instanceof Error ? String(thrown.stack ?? thrown.message) : inspect(thrown);
  } catch {
    return textOf(thrown);
  }
}

/** Reads part of a value, whose own code (a getter, `toJSON()`) may throw. */
function attempt(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return `[error: ${textOf(error)}]`;
  }
}

/** `Array.isArray()`, which throws for a proxy that was revoked. */
export function isList(value: unknown): value is unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

function convert(value: unknown, depth: number, parents: object[]): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "undefined") return undefined;
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "function") return "[function]";
  if (typeof value === "symbol") return "[symbol]";
  // an object
  const object = value as object;
  if (parents.includes(object)) return "[circular]";
  if (depth >= MAX_DEPTH) return "[depth]";
  if (typeof (object as { toJSON?: unknown }).toJSON === "function") {
    return convert(attempt(() => (object as { toJSON(): unknown }).toJSON()), depth + 1, [...parents, object]);
  }
  // a DOM node (an element handle kept in the state): its tag, not its tree
  if (typeof (object as { nodeType?: unknown }).nodeType === "number") {
    return `[${(object as { nodeName?: string }).nodeName?.toLowerCase() ?? "node"}]`;
  }
  const inside = [...parents, object];
  const item = (v: unknown): unknown => {
    const converted = convert(v, depth + 1, inside);
    return converted === undefined ? null : converted;
  };
  if (Array.isArray(object)) return object.map(item);
  if (object instanceof Map) return { "[Map]": [...object].map(([k, v]) => [item(k), item(v)]) };
  if (object instanceof Set) return { "[Set]": [...object].map(item) };
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(object)) {
    const converted = convert(attempt(() => (object as Record<string, unknown>)[key]), depth + 1, inside);
    if (converted !== undefined) out[key] = converted;
  }
  return out;
}

/**
 * The value as something `JSON.stringify` writes whole: a non-finite number as its name (`"NaN"`),
 * a bigint as `"12n"`, a function as `"[function]"`, a symbol as `"[symbol]"`, a `Map` / `Set` under
 * a `"[Map]"` / `"[Set]"` key, a DOM node as its tag (`"[div]"`), a value met again inside itself as
 * `"[circular]"`. `undefined` stays `undefined` at the top (the caller says so), is left out of an
 * object and is `null` in an array, as in JSON.
 */
export function toJsonable(value: unknown): unknown {
  return attempt(() => convert(value, 0, []));
}

/** A state path with the rows of its `*`, as an answer writes it: `"todos.*.done [1]"`. */
export function placeOf(path: string, indexes: readonly number[] = []): string {
  return indexes.length === 0 ? path : `${path} [${indexes.join(",")}]`;
}

/** A short name for what a value is: `"string"`, `"null"`, `"array(3)"`, `"object"`, … */
export function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (isList(value)) return `array(${value.length})`;
  return typeof value;
}
