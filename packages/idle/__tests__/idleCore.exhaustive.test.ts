import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { IdleCore } from "../src/core/IdleCore";

/**
 * IdleCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 許可の要求は、破棄の後に終わっても書く（docs/timing-and-firing-contract.md §8.2 と同じ扱い）。
 */

class Detector extends EventTarget {
  static requestPermission = (): Promise<string> => new Promise((resolve, reject) => { world.permissions.push({ resolve, reject }); });
  phase: "new" | "starting" | "running" | "over" = "new";
  listeners = 0;
  settle: { resolve(): void; reject(error: Error): void } | null = null;
  get userState() { return world.user; }
  get screenState() { return "unlocked"; }
  constructor() {
    super();
    world.detectors.push(this);
  }
  start({ signal }: { signal: AbortSignal }): Promise<void> {
    if (!world.wanted) world.unwanted = true;
    this.phase = "starting";
    signal.addEventListener("abort", () => { this.phase = "over"; this.settle!.reject(new DOMException("aborted", "AbortError")); });
    return new Promise((resolve, reject) => { this.settle = { resolve, reject }; });
  }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) { this.listeners++; super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) { this.listeners--; super.removeEventListener(...args); }
}
interface World {
  readonly core: IdleCore;
  readonly detectors: Detector[];
  readonly permissions: { resolve(answer: string): void; reject(error: Error): void }[];
  user: "active" | "idle";
  /** ゴースト: 検出を望んでいるか、止めた時の userState、最後に届いた結果。 */
  wanted: boolean;
  kept: string | null;
  code: string | null;
  unwanted: boolean;
}
let world: World;
beforeEach(() => {
  vi.stubGlobal("IdleDetector", Detector);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const live = (w: World): Detector[] => w.detectors.filter(({ phase }) => phase === "starting" || phase === "running");
const config = (Core: typeof IdleCore): OneResource<World> => {
  const stop = (w: World): void => { w.wanted = false; w.kept = w.core.userState; };
  return {
    prefix: "wcs-idle:",
    outputs: {
      "change": [["userState", (d) => d.userState], ["active", (d) => d.userState === "active"]],
      "error-info-changed": [["errorInfo", (d) => d]],
      "error": [["error", (d) => d]],
    },
    make: () => ({ core: new Core(), detectors: [], permissions: [], user: "active", wanted: false, kept: null, code: null, unwanted: false }),
    commands: {
      start: (w) => { w.wanted = true; void w.core.start(); },
      stop: (w) => { stop(w); w.core.stop(); },
      requestPermission: (w) => void w.core.requestPermission(),
      dispose: (w) => { stop(w); w.core.dispose(); },
    },
    refuses: (w, command) => command === "requestPermission" && w.permissions.length >= 2,
    happens: (w) => {
      const starting = w.detectors.find(({ phase }) => phase === "starting");
      return {
        ...(starting && {
          begin: () => { starting.phase = "running"; w.code = null; starting.settle!.resolve(); },
          deny: () => { starting.phase = "over"; w.code = "not-allowed"; stop(w); starting.settle!.reject(new DOMException("denied", "NotAllowedError")); },
        }),
        ...(w.permissions.length > 0 && {
          permit: () => { w.code = null; w.permissions.shift()!.resolve("granted"); },
          refuse: () => { w.code = "not-allowed"; w.permissions.shift()!.reject(new DOMException("no gesture", "NotAllowedError")); },
        }),
        turn: () => { w.user = w.user === "active" ? "idle" : "active"; for (const d of w.detectors) if (d.phase === "running") d.dispatchEvent(new Event("change")); },
      };
    },
    key: (w) => {
      const c = w.core as any;
      return [w.core.userState, w.core.errorInfo?.code, c._detector?.phase, c._toldNotReady, live(w).map(({ phase, listeners }) => [phase, listeners]), w.permissions.length, w.user, w.wanted, w.code];
    },
    now: (w) => ({
      OneSession: live(w).length === (w.wanted ? 1 : 0),
      ListensOnce: w.detectors.reduce((n, { listeners }) => n + listeners, 0) === (w.wanted ? 1 : 0),
      AsksOnlyWanted: !w.unwanted,
      LastArrivalWins: (w.core.errorInfo?.code ?? null) === w.code,
      StaleIsSilent: w.wanted || w.core.userState === w.kept,
      SaysTheUser: !live(w).some(({ phase }) => phase === "running") || w.core.userState === w.user,
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof IdleCore, reentrant: boolean, depth?: number) =>
  exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });

describe("IdleCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(IdleCore, reentrant);
      if (process.env.CORE_STATES) console.info(`IdleCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("API の無いブラウザ: どのコマンドも、その場で同じ失敗を知らせる", async () => {
    vi.stubGlobal("IdleDetector", undefined);
    const { closed, broken } = await exploreOneResource({
      ...config(IdleCore),
      happens: () => ({}),
      now: (w) => ({ SaysMissing: w.core.errorInfo === null || w.core.errorInfo.code === "capability-missing" }),
    }, { reentrant: true, onWorld: (w) => { world = w; } });
    expect([...broken]).toEqual([]);
    expect(closed).toBe(true);
  });

  it("壊した版: stop() が、始まりかけのセッションを無効にしない", async () => {
    class Broken extends (IdleCore as any) {
      stop(): void {
        super.stop();
        (this as any)._gen--;
      }
    }
    const { broken } = await run(Broken as unknown as typeof IdleCore, false, 3);
    expect(broken.get("LastArrivalWins")).toBe("start → stop");
  }, 60_000);
});
