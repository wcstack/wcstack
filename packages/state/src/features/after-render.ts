/**
 * The after-render add-on (@wcstack/state/features/after-render): `this.$afterRender(fn)` calls `fn` once, when what this
 * update wrote is on the page (issue #944) — a scroll position put back after a zoom, the field of a panel an `if:` just
 * opened. A page kept "once, next time" itself for `$renderedCallback`, which does not run for an update that applies
 * nothing: after a write of the same value the work stayed, and ran after an unrelated change later.
 *
 * - It runs at the end of the update, changed or not: after the bindings, `$renderedCallback`, `$watch` and `$stream`. When
 *   those wrote, it waits until that is on the page too, and under a view-transition arbiter until the change was applied.
 * - In the order registered; one that throws is reported, and the others still run.
 * - What it writes, and what it registers, continues the render chain (100): a loop is cut, and what waited goes with it.
 *   Kept, it would run after an unrelated change.
 * - A state that leaves the page drops what waits. A server render (@wcstack/server) never runs it: there is no page yet.
 */
import { isThenable, type Engine } from "../engine";
import { chain, first, hooks, known, type Feature } from "../hooks";
import type { StateRow } from "../list";
import { raiseError, report } from "../parser/raiseError";
import { DirtyStrategy } from "../strategy/dirty";

/** What waits, with the row it was registered in (its `*` and `$1`). */
const waiting = new WeakMap<Engine, [fn: () => unknown, row: StateRow | null][]>();

function register(engine: Engine, fn: () => unknown): void {
  if (typeof fn !== "function") raiseError("$afterRender takes a function.");
  if (document.documentElement?.hasAttribute("data-wcs-server")) return;
  // (one that registers itself again and writes nothing is a loop too)
  if (engine.feeding > 0) engine.fedBack = true;
  const fns = waiting.get(engine);
  if (fns) fns.push([fn, engine.ctx]);
  else waiting.set(engine, [[fn, engine.ctx]]);
  // an update that wrote nothing new still ends
  engine.schedule();
}

function run(engine: Engine): void {
  const fns = waiting.get(engine);
  // (written meanwhile, by a `$watch`: at the end of the next update)
  if (fns === undefined || engine.scheduled) return;
  waiting.delete(engine);
  const saved = engine.ctx;
  engine.feeding++;
  for (const [fn, row] of fns) {
    engine.ctx = row?.alive ? row : null;
    try {
      const r = fn();
      if (isThenable(r)) r.then(undefined, failed);
    } catch (error) {
      failed(error);
    }
  }
  engine.feeding--;
  engine.ctx = saved;
}

const failed = (error: unknown): void => report(error, "[@wcstack/state] a $afterRender callback failed; the others still run.");

export const afterRender: Feature = {
  name: "after-render",
  hooks,
  install(): void {
    hooks.dollar = first(known, hooks.dollar, (engine, key) => (key === "$afterRender" ? (fn: () => unknown) => register(engine, fn) : undefined));
    // (after the temporal add-on's: the full entries install it last, and `run` waits for what a `$watch` wrote)
    hooks.drained = chain(hooks.drained, run);
    // (a cut update loop drops its queued work)
    const proto = DirtyStrategy.prototype;
    const dropped = proto.dropped;
    proto.dropped = function (this: DirtyStrategy, engine: Engine): void {
      dropped.call(this, engine);
      waiting.delete(engine);
    };
    hooks.element = chain(hooks.element, (engine, phase) => void (phase === "disconnected" && waiting.delete(engine)));
  },
};
export default afterRender;
