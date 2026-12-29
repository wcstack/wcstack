import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../../../test-support/io-patterns/clock";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { TimerCore } from "../src/core/TimerCore";

/**
 * TimerCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 仕様は、下の Model（素朴な時計係）。周期は 2 か 4、時刻は 1 ずつか、次の tick まで進む。
 */
interface Model {
  running: boolean;
  paused: boolean;
  tick: number;
  /** この run の始まりの tick と、何回で終わるか（0 は無限）。 */
  from: number;
  repeat: number;
  interval: number;
  elapsed: number;
  /** 次の tick の時刻（止まっている間は、残り時間）。 */
  due: number;
}
interface World extends Model {
  readonly core: TimerCore;
  readonly clock: Clock;
  /** 始めてすぐの tick を知らせる前に、次のコマンドが来た。その tick は、知らせても知らせなくてもよい。 */
  immediate: boolean;
  either: boolean;
  wrong: boolean;
}
let world: World;
beforeEach(() => {
  vi.stubGlobal("setTimeout", (run: () => void, ms: number) => world.clock.setTimeout(run, ms));
  vi.stubGlobal("setInterval", (run: () => void, ms: number) => world.clock.setInterval(run, ms));
  vi.stubGlobal("clearTimeout", (id: number) => world.clock.clear(id));
  vi.stubGlobal("clearInterval", (id: number) => world.clock.clear(id));
  vi.spyOn(Date, "now").mockImplementation(() => world.clock.now);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const halt = (w: World): void => {
  if (w.running) w.due -= w.clock.now;
  w.running = false;
  w.paused = false;
};
const tick = (w: World): void => {
  w.tick++;
  if (w.repeat > 0 && w.tick - w.from >= w.repeat) halt(w);
};
const start = (w: World, repeat: number, immediate: boolean): void => {
  if (w.running) return;
  Object.assign(w, { running: true, paused: false, repeat, interval: 2, from: w.tick, due: w.clock.now + 2 });
  if (immediate) tick(w);
};
/** 時刻を進める。 */
const pass = (w: World, to: number): void => {
  if (w.running) w.elapsed += to - w.clock.now;
  w.clock.now = to;
};
const config = (Core: typeof TimerCore): OneResource<World> => {
  const command = (model: (w: World) => void, call: (core: TimerCore) => void) => (w: World): void => {
    if (w.immediate) w.either = true;
    model(w);
    call(w.core);
  };
  return {
    prefix: "wcs-timer:",
    // elapsed は、読むたびに今の値を返すので、知らせた値とは比べない
    outputs: { "tick": [["tick", (d) => d.count]], "running-changed": [["running", (d) => d]] },
    make() {
      world = { core: new Core(), clock: new Clock(), running: false, paused: false, tick: 0, from: 0, repeat: 0, interval: 2, elapsed: 0, due: 0, immediate: false, either: false, wrong: false };
      return world;
    },
    commands: {
      start: command((w) => start(w, 0, false), (core) => core.start({ interval: 2 })),
      startTwo: command((w) => start(w, 2, false), (core) => core.start({ interval: 2, repeat: 2 })),
      startNow: (w) => {
        if (w.immediate) w.either = true;
        const outer = !w.running && !w.immediate;
        start(w, 3, true);
        if (outer) w.immediate = true;
        w.core.start({ interval: 2, repeat: 3, immediate: true });
        if (outer) w.immediate = false;
      },
      stop: command(halt, (core) => core.stop()),
      reset: command((w) => { halt(w); w.tick = 0; w.elapsed = 0; }, (core) => core.reset()),
      pause: command((w) => { if (w.running) { halt(w); w.paused = true; } }, (core) => core.pause()),
      resume: command((w) => { if (w.paused) { w.running = true; w.paused = false; w.due += w.clock.now; } }, (core) => core.resume()),
      slower: command((w) => { if (w.running && w.interval !== 4) { w.interval = 4; w.due = w.clock.now + 4; } }, (core) => core.changeInterval(4)),
      dispose: command(halt, (core) => core.dispose()),
    },
    happens: (w) => ({
      ...(w.clock.next > w.clock.now + 1 && { wait: () => pass(w, w.clock.now + 1) }),
      ...(w.clock.timers.size > 0 && {
        expire: () => {
          pass(w, w.clock.next);
          w.due += w.interval;
          tick(w);
          w.clock.fire();
        },
      }),
    }),
    key: (w) => {
      const c = w.core as any, going = w.running || w.paused, left = (at: number): number => at - w.clock.now;
      return [w.core.running, c._paused, c._interval, w.running, w.paused, w.interval, going && w.repeat, going && w.repeat > 0 && w.tick - w.from, going && c._repeat > 0 && c._tick - c._runStartTick,
        w.running ? left(w.due) : w.paused && w.due, w.running && left(c._periodStart), w.paused && c._remaining, w.elapsed % 4, c._accumulatedElapsed % 4, [...w.clock.timers.values()].map(({ at, every }) => [left(at), every])];
    },
    now: (w) => ({
      RunningIsAsked: w.core.running === w.running,
      TicksOnTime: JSON.stringify([...w.clock.timers.values()].map(({ at }) => at)) === JSON.stringify(w.running ? [w.due] : []),
      TickIsExact: !w.wrong && w.core.tick === w.tick,
      ElapsedIsRunning: w.core.elapsed === w.elapsed,
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof TimerCore, reentrant: boolean, depth?: number) => exploreOneResource(config(Core), {
  reentrant, depth,
  onWorld(w) {
    world = w;
    if (!w.either) return;
    w.wrong ||= w.core.tick !== w.tick && w.core.tick !== w.tick - 1;
    w.tick = w.core.tick;
    w.either = false;
  },
});

describe("TimerCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(TimerCore, reentrant);
      if (process.env.CORE_STATES) console.info(`TimerCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版: 残り時間を、すべての run を通した elapsed から数える", async () => {
    class Broken extends (TimerCore as any) {
      resume(): void {
        const self = this as any;
        self._remaining = self._interval - (self._accumulatedElapsed % self._interval);
        super.resume();
      }
    }
    const { broken } = await run(Broken as unknown as typeof TimerCore, false, 5);
    expect(broken.get("TicksOnTime")).toBe("start → wait → slower → pause → resume");
  }, 60_000);

  it("壊した版: イベントの中で張り直された周期の上に、もう 1 つ張る", async () => {
    class Broken extends (TimerCore as any) {
      _armInterval(gen: number): void {
        const self = this as any;
        self._timerId = null;
        super._armInterval(gen);
      }
    }
    const { broken } = await run(Broken as unknown as typeof TimerCore, true, 1);
    expect(broken.get("TicksOnTime")).toBe("start{running-changed: slower}");
  }, 60_000);

  it("壊した版: 最後の tick を知らせてから、終わりを書く", async () => {
    class Broken extends (TimerCore as any) {
      _dispatchTick(): void {
        const self = this as any, over = !self._running;
        self._running = true;
        super._dispatchTick();
        if (over) self._running = false;
      }
    }
    const { broken } = await run(Broken as unknown as typeof TimerCore, true, 3);
    expect(broken.get("RunningIsAsked")).toContain("{tick: start}");
  }, 60_000);
});
