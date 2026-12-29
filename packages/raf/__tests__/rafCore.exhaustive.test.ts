import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { RafCore } from "../src/core/RafCore";

/**
 * RafCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 仕様は、下の Model（素朴なフレーム係）。フレームは 1 ずつ進み、ページが隠れている間は来ない。
 */
class Counted extends EventTarget {
  readonly listeners = new Set<unknown>();
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void { this.listeners.add(args[1]); super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void { this.listeners.delete(args[1]); super.removeEventListener(...args); }
}
class Page extends Counted { visibilityState: "visible" | "hidden" = "visible"; }
class Query extends Counted { matches = false; }
interface Model {
  running: boolean;
  paused: boolean;
  tick: number;
  /** この run の始まりの tick と、何回で終わるか（0 は無限）。 */
  from: number;
  repeat: number;
  elapsed: number;
  dt: number;
  /** 途切れずに続いている、前のフレームの時刻。 */
  last: number | null;
  observing: boolean;
  /** 動きを減らす設定に従うか。 */
  pausing: boolean;
}
interface World extends Model {
  readonly core: RafCore;
  readonly page: Page;
  readonly query: Query;
  readonly frames: Map<number, (timestamp: number) => void>;
  time: number;
}
let world: World;
beforeEach(() => vi.stubGlobal("document", new Proxy({}, { get: (_, name) => { const value = (world.page as any)[name]; return typeof value === "function" ? value.bind(world.page) : value; } })));
afterEach(() => vi.unstubAllGlobals());

const gated = (w: World): boolean => w.pausing && w.observing && w.query.matches;
const halt = (w: World): void => { w.running = false; w.paused = false; w.last = null; };
const start = (w: World, repeat: number): void => {
  if (!w.running) Object.assign(w, { running: true, paused: false, repeat, from: w.tick, last: null });
};
const config = (Core: typeof RafCore): OneResource<World> => ({
  prefix: "wcs-raf:",
  outputs: {
    "tick": [["tick", (d) => d.count], ["elapsed", (d) => d.elapsed], ["dt", (d) => d.dt]],
    "running-changed": [["running", (d) => d]],
    "suspended-changed": [["suspended", (d) => d]],
  },
  make() {
    const page = new Page(), query = new Query(), frames = new Map<number, (timestamp: number) => void>();
    let ids = 0;
    const scheduler = { request: (run: (timestamp: number) => void) => { frames.set(++ids, run); return ids; }, cancel: (id: unknown) => { frames.delete(id as number); } };
    const core = new Core(undefined, scheduler, () => query);
    return (world = { core, page, query, frames, time: 0, running: false, paused: false, tick: 0, from: 0, repeat: 0, elapsed: 0, dt: 0, last: null, observing: false, pausing: false });
  },
  commands: {
    observe: (w) => { w.observing = true; if (gated(w)) w.last = null; void w.core.observe(); },
    start: (w) => { start(w, 0); w.core.start(); },
    startTwo: (w) => { start(w, 2); w.core.start({ repeat: 2 }); },
    stop: (w) => { halt(w); w.core.stop(); },
    reset: (w) => { halt(w); w.tick = w.elapsed = w.dt = 0; w.core.reset(); },
    pause: (w) => { if (w.running) { halt(w); w.paused = true; } w.core.pause(); },
    resume: (w) => { if (w.paused) { w.running = true; w.paused = false; } w.core.resume(); },
    gate: (w) => { w.pausing = !w.pausing; if (gated(w)) w.last = null; w.core.reducedMotion = w.pausing ? "pause" : "run"; },
    dispose: (w) => { halt(w); w.observing = false; w.core.dispose(); },
  },
  happens: (w) => ({
    ...(w.frames.size > 0 && w.page.visibilityState === "visible" && {
      frame: () => {
        w.time++;
        w.tick++;
        w.dt = w.last === null ? 0 : w.time - w.last;
        w.last = w.time;
        w.elapsed += w.dt;
        if (w.repeat > 0 && w.tick - w.from >= w.repeat) halt(w);
        const due = [...w.frames];
        w.frames.clear();
        for (const [, run] of due) run(w.time);
      },
    }),
    // 隠れている間も時刻は進む。見張っていなければ、間が空いたことは分からない
    turn: () => {
      w.page.visibilityState = w.page.visibilityState === "visible" ? "hidden" : "visible";
      w.time += 3;
      if (w.observing) w.last = null;
      w.page.dispatchEvent(new Event("visibilitychange"));
    },
    reduce: () => {
      w.query.matches = !w.query.matches;
      if (gated(w)) w.last = null;
      w.query.dispatchEvent(new Event("change"));
    },
  }),
  key: (w) => {
    const c = w.core as any, going = w.running || w.paused, ago = (at: number | null): number | null => (at === null ? null : w.time - at);
    return [w.core.running, c._paused, w.core.suspended, w.running, w.paused, w.observing, w.pausing, w.page.visibilityState, w.query.matches, going && w.repeat, going && w.repeat > 0 && w.tick - w.from,
      going && c._repeat > 0 && c._tick - c._runStartTick, w.running && Math.min(ago(w.last) ?? 9, 9), w.running && Math.min(ago(c._lastTs) ?? 9, 9), w.frames.size, w.page.listeners.size, w.query.listeners.size, w.dt === 0, w.elapsed === 0, w.tick === 0];
  },
  now: (w) => ({
    RunningIsAsked: w.core.running === w.running,
    OneFrame: w.frames.size === (w.running && !gated(w) ? 1 : 0),
    SuspendedIsFact: w.core.suspended === (w.running && w.observing && (w.page.visibilityState === "hidden" || gated(w))),
    TickIsExact: w.core.tick === w.tick,
    TimeIsContinuous: w.core.dt === w.dt && w.core.elapsed === w.elapsed,
    ListensOnce: w.page.listeners.size === (w.observing ? 1 : 0) && w.query.listeners.size === (w.observing ? 1 : 0),
  }),
  quiet: () => {},
  then: () => ({}),
});
const run = (Core: typeof RafCore, reentrant: boolean, depth?: number) => exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });

describe("RafCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(RafCore, reentrant);
      if (process.env.CORE_STATES) console.info(`RafCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版: フレームの中の observe を、途切れとみなす", async () => {
    class Broken extends (RafCore as any) {
      _applyReducedGate(): void {
        (this as any)._gateClosed = true;
        super._applyReducedGate();
      }
    }
    const { broken } = await run(Broken as unknown as typeof RafCore, true, 3);
    expect(broken.get("TimeIsContinuous")).toBe("start → frame{tick: observe} → frame");
  }, 60_000);

  it("壊した版: 最後のフレームを知らせてから、終わりを書く", async () => {
    class Broken extends (RafCore as any) {
      _dispatchTick(timestamp: number): void {
        const self = this as any, over = !self._running && timestamp > 0;
        if (over) self._running = true;
        super._dispatchTick(timestamp);
        if (over) self._running = false;
      }
    }
    const { broken } = await run(Broken as unknown as typeof RafCore, true, 3);
    expect(broken.get("RunningIsAsked")).toBe("startTwo → frame → frame{tick: start}");
  }, 60_000);
});
