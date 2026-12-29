/**
 * A state's definition, copied for one use of it: the engine writes into its state object, and a server's requests
 * share the module the definition comes from (`@wcstack/state/headless`, and `./string` for @wcstack/server-lite).
 */

/** Copies what `from` holds itself into `out`: accessors as they are, values through `copy`, writable (a frozen definition's too). */
function fill<O extends object>(out: O, from: object, seen: Map<object, object>): O {
  for (const key of Reflect.ownKeys(from)) {
    // (an array's: set by its elements, but for the empty places at its end)
    if (key === "length" && Array.isArray(from)) {
      (out as unknown as unknown[]).length = from.length;
      continue;
    }
    const d = Object.getOwnPropertyDescriptor(from, key)!;
    Object.defineProperty(out, key, "value" in d ? { value: copy(d.value, seen), writable: true, enumerable: d.enumerable, configurable: true } : d);
  }
  return out;
}

/** Plain objects and arrays at every depth; anything else (a class's instance, a Date, a function) is shared. */
function copy(value: unknown, seen: Map<object, object>): unknown {
  if (value === null || typeof value !== "object") return value;
  const proto = Object.getPrototypeOf(value);
  const list = Array.isArray(value);
  if (!list && proto !== Object.prototype && proto !== null) return value;
  let out = seen.get(value);
  if (out === undefined) {
    seen.set(value, (out = list ? [] : (Object.create(proto) as object)));
    fill(out, value, seen);
  }
  return out;
}

export const copyState = (definition: Record<string, any>): Record<string, any> =>
  fill(Object.create(Object.getPrototypeOf(definition)) as Record<string, any>, definition, new Map());
