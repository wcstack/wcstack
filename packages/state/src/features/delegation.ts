/**
 * The delegation add-on (@wcstack/state/features/delegation): `on<type>#delegate:` — one listener per event type on
 * the root, which runs the handlers of the elements the event passed, innermost first (`event.currentTarget` is the
 * root there). 5.0 attaches every other handler to its element (dom/view.ts attachEvent); up to 4.x this was the
 * default for every event that bubbles (docs/v5-direction-2026-11.md §8.12, decided 2026-11-28).
 *
 * What it is for: a long list with a handler in every row. An element's own listener costs an `addEventListener`
 * per handler and row — building 1,000 rows of two handlers took 15–17 % longer than delegated (§4.3); a delegated
 * handler is a property on its element, and the root's one listener finds it.
 *
 * A type that does not bubble is not delegated (the root would never hear it): its `#delegate` handler listens on its
 * element. A custom element may dispatch a bubbling type without bubbling: that event is heard on the element.
 *
 * It imports hooks.ts only, as forms.ts does (see there): the split build keeps the core's chunks.
 */
import { hooks, type Feature } from "../hooks";
// (nothing of it is used: see forms.ts — it keeps hooks.ts and this module in one chunk of the split build)
import "../parser/raiseError";
import type { Engine } from "../engine";
import type { Spec } from "../dom/view";

/** Events that bubble: the only ones a delegated listener can see. */
const BUBBLING = new Set(["click", "dblclick", "input", "change", "submit", "keydown", "keyup", "mousedown", "mouseup", "pointerdown", "pointerup"]);

/** By engine: each delegated type → the property its element handlers are stored under (one symbol per engine and type). */
const keys = new WeakMap<Engine, Map<string, symbol>>();

/** A plan names `on<type>#delegate:`: whether the type is delegated — the root listens for it from then on. */
function delegates(engine: Engine, type: string): boolean {
  if (!BUBBLING.has(type)) return false;
  let types = keys.get(engine);
  if (types === undefined) keys.set(engine, (types = new Map()));
  if (!types.has(type)) {
    // (two engines never run each other's handlers: the key is the engine's)
    const key = Symbol(`wcs.on${type}`);
    types.set(type, key);
    const root = engine.root!;
    root.addEventListener(type, (e) => {
      for (let n = e.target as any; n !== null && n !== root; n = n.parentNode) {
        const fn = n[key];
        if (fn === undefined) continue;
        fn(e);
        if (e.cancelBubble) return;
      }
    });
  }
  return true;
}

/** An element's handler of a delegated spec: stored on the element, where the root's listener finds it. */
function delegateTo(engine: Engine, node: Node, s: Spec, h: (e: Event) => void): void {
  const key = keys.get(engine)!.get(s.name)!;
  const prev = (node as any)[key];
  // two of one type on one element (`onclick#delegate: a; onclick#delegate: b`): both run
  (node as any)[key] = prev === undefined ? h : (e: Event): void => {
    prev(e);
    h(e);
  };
  if (s.custom) node.addEventListener(s.name, (e) => e.bubbles || h(e));
}

export const delegation: Feature = {
  name: "delegation",
  hooks,
  install(): void {
    hooks.delegates = delegates;
    hooks.delegateTo = delegateTo;
  },
};
export default delegation;
