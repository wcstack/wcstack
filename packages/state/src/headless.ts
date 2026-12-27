/**
 * `@wcstack/state/headless` — a page's state object without a page (docs/headless-state-design.md):
 *
 *   import { createHeadlessState } from "@wcstack/state/headless";
 *   import definition from "./state.js";
 *   const state = createHeadlessState(definition);   // one per request
 *   state.write((s) => { s.price = 100; });
 *   state.read((s) => s.total);
 *
 * The engine with the add-ons that need no DOM and the diagnostics' sentences, as a bundle of its own
 * (dist/headless.js): an entry in the split build would cut the core's chunks differently and make
 * every `/core` page download more. No element connects, so `$watch` / `$stream` never start and no
 * lifecycle callback runs.
 */
import type { WcsThis } from "./public/defineState";
import { Engine } from "./engine";
import { DirtyStrategy } from "./strategy/dirty";
import { first, hooks, installFeatures, known, type Hooks } from "./hooks";
import { raiseError } from "./parser/raiseError";
import { temporal } from "./features/temporal";
import { listKeys } from "./features/list-keys";
import { recursion } from "./features/recursion";
import { explain, render } from "./diagnostics/explain";

/** A state made by `createHeadlessState`. The callbacks receive what `this` is in the state's methods. */
export interface HeadlessState<T> {
  /** Runs `fn` (synchronous) with the state read-only, and returns its result: a write in it throws. */
  read<R>(fn: (state: WcsThis<T>) => R): R;
  /** Runs `fn` with the state writable, and returns its result. */
  write<R>(fn: (state: WcsThis<T>) => R): R;
}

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

/** `this.$afterRender(fn)` in a method: taken and never run, as in a server render — nothing is drawn. */
const afterRender: NonNullable<Hooks["dollar"]> = (_engine, key) => (key === "$afterRender" ? () => {} : undefined);
let installed = false;

/**
 * Makes a state from a copy of `definition` — the object a `<wcs-state>` would load. The engine writes
 * into its state object, and a server's requests share the module it comes from: without the copy, what
 * one request wrote would be there for the next.
 */
export function createHeadlessState<T extends Record<string, any>>(definition: T): HeadlessState<T> {
  if (definition === null || typeof definition !== "object" || Array.isArray(definition)) {
    raiseError("createHeadlessState: the definition must be an object, the one a <wcs-state> would load.");
  }
  // (here, not when the module is evaluated)
  if (!installed) {
    installed = true;
    installFeatures([temporal, listKeys, recursion]);
    hooks.dollar = first(known, hooks.dollar, afterRender);
  }
  hooks.explain = explain;
  hooks.render = render;
  const own = fill(Object.create(Object.getPrototypeOf(definition)) as Record<string, any>, definition, new Map());
  const engine = new Engine(own, new DirtyStrategy());
  const state = engine.proxy as WcsThis<T>;
  // quoted: the caller reads them (mangle.mjs shortens `write`)
  return {
    "read"(fn) {
      engine.readonlyDepth++;
      try {
        return fn(state);
      } finally {
        engine.readonlyDepth--;
      }
    },
    "write": (fn) => fn(state),
  };
}
