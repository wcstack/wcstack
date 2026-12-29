import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../../../test-support/io-patterns/clock";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { DebounceCore, type DebounceOptions } from "../src/core/DebounceCore";

/**
 * DebounceCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * まとめ方ごとに動かす。wait は 2、時刻は 1 ずつか、次のタイマーまで進む。
 */
const WAIT = 2;
const KINDS = {
  debounce: { wait: WAIT },
  leading: { wait: WAIT, leading: true },
  "leading のみ": { wait: WAIT, leading: true, trailing: false },
  "max-wait": { wait: WAIT, maxWait: 3 },
  throttle: { wait: WAIT, leading: true, maxWait: WAIT },
} satisfies Record<string, DebounceOptions>;
type Kind = keyof typeof KINDS;

interface World {
  readonly core: DebounceCore;
  readonly clock: Clock;
  /** ゴースト: 渡した値の番号、まだ知らせていない最後の値、最後に呼ばれた時刻と知らせた時刻。 */
  calls: number;
  owed: number | null;
  called: number;
  told: number;
  /** 時計が呼んだ知らせか（flush と、先頭の知らせは、いつでもよい）。 */
  expiring: boolean;
  unowed: boolean;
  early: boolean;
}
let world: World;
beforeEach(() => {
  vi.stubGlobal("setTimeout", (run: () => void, ms: number) => world.clock.setTimeout(run, ms));
  vi.stubGlobal("clearTimeout", (id: number) => world.clock.clear(id));
  vi.spyOn(Date, "now").mockImplementation(() => world.clock.now);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const config = (Core: typeof DebounceCore, kind: Kind): OneResource<World> => {
  const options: DebounceOptions = KINDS[kind];
  const call = (w: World): number => { w.owed = ++w.calls; w.called = w.clock.now; w.expiring = false; return w.calls; };
  const drop = (w: World): void => { w.owed = null; };
  return {
    prefix: "wcs-debounce:",
    outputs: { "settled": [["value", (d) => d.value]], "fired": [["fired", (d) => d.args]], "pending-changed": [["pending", (d) => d]] },
    make() {
      const core = new Core("wcs-debounce", undefined, options);
      const w: World = { core, clock: new Clock(), calls: 0, owed: null, called: 0, told: 0, expiring: false, unowed: false, early: false };
      w.clock.now = 100;
      const see = (value: unknown): void => {
        const { now } = w.clock;
        w.unowed ||= value !== w.owed;
        w.early ||= w.expiring && now < w.called + WAIT && !(options.maxWait !== undefined && now >= w.told + options.maxWait);
        w.owed = null;
        w.told = now;
      };
      core.addEventListener("wcs-debounce:settled", (e) => see((e as CustomEvent).detail.value));
      core.addEventListener("wcs-debounce:fired", (e) => see((e as CustomEvent).detail.args[0]));
      return (world = w);
    },
    commands: {
      trigger: (w) => { const n = call(w); w.core.trigger(n); },
      source: (w) => { const n = call(w); w.core.setSource(n); },
      cancel: (w) => { drop(w); w.core.cancel(); },
      flush: (w) => { w.expiring = false; w.core.flush(); },
      dispose: (w) => { drop(w); w.core.dispose(); },
    },
    happens: (w) => ({
      ...(w.clock.next > w.clock.now + 1 && { wait: () => { w.clock.now++; } }),
      ...(w.clock.timers.size > 0 && { expire: () => { w.expiring = true; try { w.clock.fire(); } finally { w.expiring = false; } } }),
    }),
    key: (w) => {
      const c = w.core as any, ago = (at: number | undefined): number | null => (at === undefined ? null : Math.min(w.clock.now - at, 4));
      return [w.core.pending, c._pendingKind, ago(c._lastCallTime), ago(c._lastInvokeTime), [...w.clock.timers.values()].map(({ at }) => at - w.clock.now), w.owed === null, w.owed !== null && ago(w.called), ago(w.told)];
    },
    now: (w) => ({
      PendingIsWaiting: w.clock.timers.size === (w.core.pending ? 1 : 0),
      TellsOnlyOwed: !w.unowed,
      NotEarly: !w.early,
      OwedIsDue: options.trailing === false || w.owed === null || w.clock.next <= w.called + WAIT,
    }),
    quiet: (w) => { while (w.clock.timers.size > 0) w.clock.fire(); },
    then: (w) => ({ LastCallIsTold: options.trailing === false || w.owed === null }),
  };
};
const run = (Core: typeof DebounceCore, kind: Kind, reentrant: boolean, depth?: number) =>
  exploreOneResource(config(Core, kind), { reentrant, depth, onWorld: (w) => { world = w; } });

describe("DebounceCore の全列挙", () => {
  for (const kind of Object.keys(KINDS) as Kind[]) for (const reentrant of [false, true]) {
    it(`${kind}、再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(DebounceCore, kind, reentrant);
      if (process.env.CORE_STATES) console.info(`DebounceCore（${kind}）: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版: 知らせた値を、知らせた後に捨てる", async () => {
    class Broken extends (DebounceCore as any) {
      _invoke(now: number): void {
        super._invoke(now);
        (this as any)._dropPayload();
      }
    }
    const { broken } = await run(Broken as unknown as typeof DebounceCore, "debounce", true, 2);
    expect(broken.get("LastCallIsTold")).toBe("trigger → flush{fired: trigger}");
  }, 60_000);

  it("壊した版: 知らせの中で始まった次の待ちを、終わったものとして閉じる", async () => {
    class Broken extends (DebounceCore as any) {
      _closeWindow(): void {
        (this as any)._dropPayload();
        (this as any)._setPending(false);
      }
    }
    const { broken } = await run(Broken as unknown as typeof DebounceCore, "debounce", true, 2);
    expect(broken.get("PendingIsWaiting")).toBe("trigger → flush{fired: trigger}");
  }, 60_000);
});
