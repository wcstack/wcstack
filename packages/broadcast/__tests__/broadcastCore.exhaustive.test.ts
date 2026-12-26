import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { BroadcastCore } from "../src/core/BroadcastCore";

/**
 * BroadcastCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 */
class Channel extends EventTarget {
  listeners = 0;
  closed = false;
  constructor(readonly name: string) { super(); world.channels.push(this); }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void { this.listeners++; super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void { this.listeners--; super.removeEventListener(...args); }
  postMessage(data: unknown): void {
    if (typeof data === "function") throw new DOMException("not cloneable", "DataCloneError");
    world.sent.push(`${this.name}:${String(data)}`);
  }
  close(): void { this.closed = true; }
}
interface World {
  readonly core: BroadcastCore;
  readonly channels: Channel[];
  sent: string[];
  /** ゴースト: 開いているべき名前、送ったはずのもの、最後に届いた伝言と失敗。 */
  name: string | null;
  posted: string[];
  message: unknown;
  failure: string | null;
}
let world: World;
beforeEach(() => { vi.stubGlobal("BroadcastChannel", Channel); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const live = (w: World): Channel[] => w.channels.filter(({ closed }) => !closed);
const config = (Core: typeof BroadcastCore): OneResource<World> => {
  const open = (name: string) => (w: World): void => { if (w.name !== name) w.failure = null; w.name = name; w.core.open(name); };
  return {
    prefix: "wcs-broadcast:",
    outputs: { "message": [["message", (d) => d]], "error": [["error", (d) => d]], "error-info-changed": [["errorInfo", (d) => d]] },
    make: () => ({ core: new Core(), channels: [], sent: [], name: null, posted: [], message: null, failure: null }),
    commands: {
      openA: open("a"),
      openB: open("b"),
      post: (w) => { if (w.name === null) w.failure = "InvalidStateError"; else w.posted.push(`${w.name}:x`); w.core.post("x"); },
      postBad: (w) => { w.failure = w.name === null ? "InvalidStateError" : "DataCloneError"; w.core.post(() => {}); },
      close: (w) => { w.name = null; w.core.close(); },
      dispose: (w) => { w.name = null; w.failure = null; w.core.dispose(); },
    },
    happens: (w) => ({
      ...(live(w).length > 0 && {
        say: () => { w.message = w.message === 1 ? 2 : 1; for (const each of live(w)) each.dispatchEvent(new MessageEvent("message", { data: w.message })); },
        garble: () => { w.failure = "DataError"; for (const each of live(w)) each.dispatchEvent(new MessageEvent("messageerror")); },
      }),
    }),
    key: (w) => [live(w).map(({ name, listeners }) => [name, listeners]), w.channels.reduce((n, { listeners }) => n + listeners, 0), w.core.message, w.message, w.core.error?.name, w.failure, w.name],
    now: (w) => ({
      OneChannel: JSON.stringify(live(w).map(({ name }) => name)) === JSON.stringify(w.name === null ? [] : [w.name]),
      ListensOnce: w.channels.reduce((n, { listeners }) => n + listeners, 0) === (w.name === null ? 0 : 2),
      SendsWhatWasAsked: JSON.stringify(w.sent) === JSON.stringify(w.posted),
      MessageIsLast: w.core.message === w.message,
      LastArrivalWins: (w.core.error?.name ?? null) === w.failure,
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof BroadcastCore, reentrant: boolean) => exploreOneResource(config(Core), { reentrant, onWorld: (w) => { world = w; } });

/** 壊した版: 前の失敗を消してから、チャンネルを開く。 */
class ClearsFirst extends BroadcastCore {
  override open(name: string): void {
    const core = this as any;
    if (!(core._channel && core._name === name)) { core._closeChannel(); core._setError(null); }
    super.open(name);
  }
}
/** 壊した版: チャンネルを変えるとき、前のものを閉じない。 */
class KeepsTheOld extends BroadcastCore {
  override open(name: string): void {
    const core = this as any;
    if (core._name !== name) core._channel = null;
    super.open(name);
  }
}

describe("BroadcastCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(BroadcastCore, reentrant);
      if (process.env.CORE_STATES) console.info(`BroadcastCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版（前の失敗を消してから開く）は、最短の反例で落ちる", async () => {
    expect([...(await run(ClearsFirst, true)).broken]).toEqual([
      ["OneChannel", "post → openA{error: openB}"],
      ["SendsWhatWasAsked", "post → openA{error: post}"],
      ["LastArrivalWins", "post → openA{error: postBad}"],
      ["ListensOnce", "post → openA{error: close}"],
    ]);
  }, 60_000);

  it("壊した版（前のチャンネルを閉じない）は、最短の反例で落ちる", async () => {
    expect([...(await run(KeepsTheOld, false)).broken]).toEqual([["OneChannel", "openA → openB"], ["ListensOnce", "openA → openB"]]);
  }, 60_000);
});
