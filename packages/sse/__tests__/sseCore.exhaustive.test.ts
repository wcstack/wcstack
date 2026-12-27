import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { SseCore } from "../src/core/SseCore";

/**
 * SseCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 * auto-reconnect（1 回まで）と stale-after を付けて接続する。
 */

// 待ち時間を ±50% ばらつかせない（5.0 の既定、#856）。乱数が入ると、再接続の一手が見つからず、状態も尽きない
const RECONNECT = 10;
const STEADY = { reconnectInterval: RECONNECT, reconnectJitter: 0 };
const STALE = 1000;

class Source extends EventTarget {
  readyState = 0;
  constructor(readonly url: string) {
    super();
    if (url === "bad") throw new Error("refused");
    world.sources.push(this);
  }
  close(): void { this.readyState = 2; }
  /** ブラウザがする（close() は、イベントを出さない）。 */
  becomes(readyState: number): void { this.readyState = readyState; this.dispatchEvent(new Event(readyState === 1 ? "open" : "error")); }
}
interface World {
  readonly core: SseCore;
  sources: Source[];
  timers: { readonly run: () => void; readonly ms: number }[];
  time: number;
  /** 最後に頼まれたこと。ブラウザが諦めたら lost。 */
  last: "none" | "a" | "b" | "bad" | "stop" | "lost";
}
let world: World;
const live = (w: World): Source[] => w.sources.filter((each) => each.readyState !== 2);
const connect = (url: "a" | "b" | "bad") => (w: World): void => {
  w.last = url;
  w.core.connect(url, { autoReconnect: true, ...STEADY, maxReconnects: 1, staleAfter: STALE, endData: "end" });
};
const fire = (w: World, ms: number): void => {
  const timer = w.timers.find((each) => each.ms === ms)!;
  w.timers.splice(w.timers.indexOf(timer), 1);
  timer.run();
};

const config = (Core: typeof SseCore): OneResource<World> => ({
  prefix: "wcs-sse:",
  outputs: {
    "loading-changed": [["loading", (d) => d]],
    "connected-changed": [["connected", (d) => d]],
    "readystate-changed": [["readyState", (d) => d]],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
  },
  make: () => ({ core: new Core(), sources: [], timers: [], time: 0, last: "none" }),
  commands: {
    "connect a": connect("a"),
    "connect b": connect("b"),
    "connect bad": connect("bad"),
    close: (w) => { w.last = "stop"; w.core.close(); },
    dispose: (w) => { w.last = "stop"; w.core.dispose(); },
  },
  happens: (w) => {
    const [source] = live(w);
    return {
      ...(source && {
        ...(source.readyState === 0 && { open: () => source.becomes(1) }),
        ...(source.readyState === 1 && { end: () => { w.last = "stop"; source.dispatchEvent(new MessageEvent("message", { data: "end" })); } }),
        drop: () => source.becomes(0),
        die: () => { w.last = "lost"; source.becomes(2); },
      }),
      ...(w.timers.some(({ ms }) => ms === RECONNECT) && { reconnect: () => fire(w, RECONNECT) }),
      ...(w.timers.some(({ ms }) => ms === STALE) && { silence: () => { w.time += STALE; fire(w, STALE); } }),
    };
  },
  key: (w) => {
    const c = w.core as any;
    return [c._connected, c._loading, c._readyState, c._error === null, c._reconnectCount, c._url, c._gen === c._connGen,
      live(w).map((each) => [each.url, each.readyState]), w.timers.map(({ ms }) => ms), w.last];
  },
  now: (w) => ({
    OneConnection: live(w).length <= 1,
    ConnectedIsOpen: !w.core.connected || (live(w)[0]?.readyState === 1 && w.core.readyState === 1 && !w.core.loading),
  }),
  quiet: (w) => {
    for (;;) {
      if (live(w)[0]?.readyState === 0) live(w)[0]!.becomes(1);
      else if (w.timers.some(({ ms }) => ms === RECONNECT)) fire(w, RECONNECT);
      else break;
    }
  },
  then: (w) => {
    const open = live(w).length === 1;
    return {
      QuietAgrees: w.core.connected === open && w.core.readyState === (open ? 1 : 2) && !w.core.loading,
      StopStays: w.last !== "stop" || (!open && w.timers.length === 0),
      LastConnectOpens: !["a", "b"].includes(w.last) || (live(w)[0]?.url === w.last && w.core.error === null),
      RefusalIsTold: w.last !== "bad" || (!open && w.core.error !== null),
    };
  },
});
const run = (Core: typeof SseCore, reentrant: boolean, depth?: number) =>
  exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });

beforeEach(() => {
  vi.stubGlobal("EventSource", Source);
  vi.stubGlobal("setTimeout", (run: () => void, ms: number) => { expect([RECONNECT, STALE]).toContain(ms); const timer = { run, ms }; world.timers.push(timer); return timer; });
  vi.stubGlobal("clearTimeout", (timer: World["timers"][number]) => { world.timers = world.timers.filter((each) => each !== timer); });
  vi.spyOn(Date, "now").mockImplementation(() => world.time);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("SseCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(SseCore, reentrant);
      if (process.env.CORE_STATES) console.info(`SseCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: つなぎ直された後も、前の接続を片付けた続きをする", async () => {
    class Broken extends (SseCore as any) {
      _closeInternal(): boolean {
        super._closeInternal();
        return true;
      }
    }
    const { broken } = await run(Broken as unknown as typeof SseCore, true, 4);
    expect(broken.get("OneConnection")).toBe("connect a → connect b{loading-changed: connect a}");
  }, 60_000);

  it("壊した版: error を、つなぎ直された後でも知らせる（#952 の形）", async () => {
    class Broken extends (SseCore as any) {
      _setError(...args: any[]): void {
        const self = this as any;
        super._setError(...args);
        if (args[0] !== null && self._error !== args[0]) self._target.dispatchEvent(new CustomEvent("wcs-sse:error", { detail: args[0], bubbles: true }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof SseCore, true, 4);
    expect(broken.get("BindingsAgree")).toBe("connect bad{error-info-changed: connect a}");
  }, 60_000);
});
