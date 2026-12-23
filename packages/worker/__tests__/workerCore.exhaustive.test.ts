import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { WorkerCore } from "../src/core/WorkerCore";

/**
 * WorkerCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 * restart-on-error（1 回まで）を付けて始める。
 */

class FakeWorker extends EventTarget {
  alive = true;
  constructor(readonly src: string) {
    super();
    if (src === "bad") throw new Error("refused");
    world.workers.push(this);
  }
  postMessage(): void {}
  terminate(): void { this.alive = false; }
}
interface World {
  readonly core: WorkerCore;
  workers: FakeWorker[];
  timers: { readonly run: () => void }[];
  /** 最後に頼まれたこと。 */
  last: "none" | "a" | "b" | "bad" | "stop";
  /** 最後に始めた後に、何かが失敗したか。 */
  failed: boolean;
}
let world: World;
const alive = (w: World): FakeWorker[] => w.workers.filter((each) => each.alive);
const start = (src: "a" | "b" | "bad") => (w: World): void => {
  w.last = src;
  // 動いている src をもう一度始めても、何も起きない（前の失敗も消えない）
  if (alive(w)[0]?.src !== src) w.failed = src === "bad";
  w.core.start(src, { restartOnError: true, maxRestarts: 1, restartInterval: 10 });
};

const config = (Core: typeof WorkerCore): OneResource<World> => ({
  prefix: "wcs-worker:",
  outputs: {
    "running-changed": [["running", (d) => d]],
    "message": [["message", (d) => d]],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
  },
  make: () => ({ core: new Core(), workers: [], timers: [], last: "none", failed: false }),
  commands: {
    "start a": start("a"),
    "start b": start("b"),
    "start bad": start("bad"),
    post: (w) => { if (!w.core.running) w.failed = true; w.core.post("x"); },
    terminate: (w) => { w.last = "stop"; w.core.terminate(); },
    dispose: (w) => { w.last = "stop"; w.core.dispose(); },
  },
  happens: (w) => ({
    ...(alive(w).length > 0 && {
      crash: () => { w.failed = true; alive(w)[0]!.dispatchEvent(Object.assign(new Event("error"), { message: "boom" })); },
      say: () => { alive(w)[0]!.dispatchEvent(Object.assign(new Event("message"), { data: 1 })); },
    }),
    ...(w.timers.length > 0 && { restart: () => w.timers.shift()!.run() }),
  }),
  key: (w) => {
    const c = w.core as any;
    return [c._running, c._error?.name, c._restartCount, c._starting === null, c._src, c._message, alive(w).map((each) => each.src), w.timers.length, w.last, w.failed];
  },
  now: (w) => ({ OneWorker: alive(w).length <= 1, RunningIsAlive: w.core.running === (alive(w).length === 1) }),
  quiet: (w) => { while (w.timers.length > 0) w.timers.shift()!.run(); },
  then: (w) => ({
    StopStays: w.last !== "stop" || alive(w).length === 0,
    LastStartRuns: !["a", "b"].includes(w.last) || (alive(w)[0]?.src === w.last && (w.failed || w.core.error === null)),
    RefusalIsTold: w.last !== "bad" || (alive(w).length === 0 && w.core.error !== null),
  }),
});
const run = (Core: typeof WorkerCore, reentrant: boolean, depth?: number) =>
  exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });

beforeEach(() => {
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("setTimeout", (run: () => void) => { const timer = { run }; world.timers.push(timer); return timer; });
  vi.stubGlobal("clearTimeout", (timer: World["timers"][number]) => { world.timers = world.timers.filter((each) => each !== timer); });
  vi.spyOn(console, "warn").mockImplementation(() => {}); // 動いていない間の post() が言う
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("WorkerCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(WorkerCore, reentrant);
      if (process.env.CORE_STATES) console.info(`WorkerCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 止めた後も、始めかけのものを続ける", async () => {
    class Broken extends (WorkerCore as any) {
      terminate(): void {
        const self = this as any;
        self._clearRestartTimer();
        self._terminateWorker();
      }
    }
    const { broken } = await run(Broken as unknown as typeof WorkerCore, true, 4);
    expect(broken.get("StopStays")).toBe("start a → start b{running-changed: terminate}");
  }, 60_000);

  it("壊した版: error を、置き換わった後でも知らせる（#952 の形）", async () => {
    class Broken extends (WorkerCore as any) {
      _setError(...args: any[]): void {
        const self = this as any;
        super._setError(...args);
        if (args[0] !== null && self._error !== args[0]) self._target.dispatchEvent(new CustomEvent("wcs-worker:error", { detail: args[0], bubbles: true }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof WorkerCore, true, 4);
    expect(broken.get("BindingsAgree")).toBe("start bad{error-info-changed: start a}");
  }, 60_000);
});
