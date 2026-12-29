import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Counted } from "../../../test-support/io-patterns/sensor";
import { TiltCore } from "../src/core/TiltCore";

/**
 * TiltCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * ブラウザは 3 つ。iOS は許可を聞き、方位を webkitCompassHeading で渡す。Android は聞かず、方位を
 * deviceorientationabsolute で渡す。もう 1 つには API が無い。
 */
type Place = "ios" | "android" | "none";
let place: Place;
interface World {
  readonly core: TiltCore;
  readonly window: Counted;
  readonly asks: { resolve(answer: string): void; reject(error: Error): void }[];
  /** ゴースト: 聞いているべきか、最後に届いた傾きと方位、最後の失敗、ブラウザの答え。 */
  wanted: boolean;
  beta: number | null;
  heading: number | null;
  failure: string | null;
  answer: string;
}
let world: World;
beforeEach(() => {
  vi.stubGlobal("window", new Proxy({}, {
    has: (_, name) => name === "ondeviceorientationabsolute" && place === "android",
    get: (_, name) => { const value = (world.window as any)[name]; return typeof value === "function" ? value.bind(world.window) : value; },
  }));
});
afterEach(() => vi.unstubAllGlobals());

const NAMES: Record<string, string> = { "capability-missing": "unsupported", "not-allowed": "refused" };
const config = (Core: typeof TiltCore): OneResource<World> => {
  /** 傾き 1 か 2。方位は、同じイベントが運ぶ（iOS）か、別のイベントで来る（Android）。 */
  const turn = (type: string, detail: (n: number) => object, write: (w: World, n: number) => void) => (w: World) => (): void => {
    const n = (type === "deviceorientation" ? w.beta : w.heading) === 1 ? 2 : 1;
    if (w.wanted) write(w, n);
    w.window.dispatchEvent(Object.assign(new Event(type), { alpha: 0, beta: 0, gamma: 0, absolute: false }, detail(n)));
  };
  return {
    prefix: "wcs-tilt:",
    outputs: {
      "change": [["beta", (d) => d.beta]],
      "heading-changed": [["heading", (d) => d]],
      "permission-changed": [["permissionState", (d) => d]],
      "supported-changed": [["supported", (d) => d]],
      "error": [["error", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
    },
    make: () => ({ core: new Core(), window: new Counted(), asks: [], wanted: false, beta: null, heading: null, failure: null, answer: "unknown" }),
    commands: {
      observe: (w) => { void w.core.observe(); },
      start: (w) => { if (place === "none") w.failure = "unsupported"; else w.wanted = true; w.core.start(); },
      stop: (w) => { w.wanted = false; w.core.stop(); },
      dispose: (w) => { w.wanted = false; w.core.dispose(); },
      ask: (w) => {
        if (place === "none") w.failure = "unsupported";
        if (place === "android") { w.failure = null; w.answer = "granted"; }
        void w.core.requestPermission();
      },
    },
    refuses: (w, command) => command === "ask" && w.asks.length >= 2,
    happens: (w) => ({
      ...(place === "ios" && { tilt: turn("deviceorientation", (n) => ({ beta: n, webkitCompassHeading: n }), (to, n) => { to.beta = to.heading = n; })(w) }),
      ...(place === "android" && {
        tilt: turn("deviceorientation", (n) => ({ beta: n }), (to, n) => { to.beta = n; })(w),
        north: turn("deviceorientationabsolute", (n) => ({ alpha: 360 - n }), (to, n) => { to.heading = n; })(w),
      }),
      ...(w.asks.length > 0 && {
        grant: () => { w.failure = null; w.answer = "granted"; w.asks.shift()!.resolve("granted"); },
        deny: () => { w.failure = null; w.answer = "denied"; w.asks.shift()!.resolve("denied"); },
        noTap: () => { w.failure = "refused"; w.asks.shift()!.reject(new DOMException("not in a tap", "NotAllowedError")); },
      }),
    }),
    key: (w) => [w.window.listeners.size, w.asks.length, w.wanted, w.core.beta, w.beta, w.core.heading, w.heading, w.core.errorInfo?.code, w.failure, w.core.permissionState, w.answer, (w.core as any)._supportedPublished],
    now: (w) => ({
      ListensOnce: w.window.listeners.size === (w.wanted ? (place === "android" ? 2 : 1) : 0),
      TiltIsLast: w.core.beta === w.beta,
      HeadingIsLast: w.core.heading === w.heading,
      LastArrivalWins: (w.core.errorInfo === null ? null : NAMES[w.core.errorInfo.code]) === w.failure,
      PermissionIsTheAnswer: w.core.permissionState === w.answer,
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = async (Core: typeof TiltCore, at: Place, reentrant: boolean) => {
  place = at;
  vi.stubGlobal("DeviceOrientationEvent", at === "none" ? undefined : at === "android" ? class {} : class {
    static requestPermission = (): Promise<string> => new Promise((resolve, reject) => { world.asks.push({ resolve, reject }); });
  });
  return exploreOneResource(config(Core), { reentrant, onWorld: (w) => { world = w; } });
};

/** 壊した版: stop() が、方位のイベントを聞いたままにする。 */
class LeavesNorth extends TiltCore {
  override stop(): void {
    const core = this as any, absolute = core._onAbsoluteOrientation;
    core._onAbsoluteOrientation = () => {};
    super.stop();
    core._onAbsoluteOrientation = absolute;
  }
}

describe("TiltCore の全列挙", () => {
  for (const at of ["ios", "android", "none"] as const) for (const reentrant of [false, true]) {
    it(`${at === "none" ? "API の無いブラウザ" : at}、再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(TiltCore, at, reentrant);
      if (process.env.CORE_STATES) console.info(`TiltCore（${at}）: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(at === "none" ? 1 : 20);
    }, 60_000);
  }

  it("壊した版（stop() が、方位のイベントを聞いたままにする）は、最短の反例で落ちる", async () => {
    expect([...(await run(LeavesNorth, "android", false)).broken]).toEqual([["ListensOnce", "start → stop"]]);
  }, 60_000);
});
