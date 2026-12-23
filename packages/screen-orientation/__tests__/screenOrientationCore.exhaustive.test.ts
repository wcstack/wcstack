import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { ScreenOrientationCore } from "../src/core/ScreenOrientationCore";
import type { OrientationLockType } from "../src/types";

/**
 * ScreenOrientationCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 偽の Screen Orientation は仕様と同じく、次の lock() や unlock() が来たら、待っている lock() を AbortError で断る。
 */

type Lock = "none" | "landscape" | "portrait";
class Orientation extends EventTarget {
  angle = 0;
  get type(): string { return this.angle === 0 ? "portrait-primary" : "landscape-primary"; }
  listeners = 0;
  locked: Lock = "none";
  asked: { readonly to: Lock; readonly op: number; readonly resolve: () => void; readonly reject: (e: Error) => void } | null = null;
  constructor(readonly world: { op: number; code: string | null }) { super(); }
  lock(to: Lock): Promise<void> {
    this.abort();
    return new Promise((resolve, reject) => { this.asked = { to, op: this.world.op, resolve, reject }; });
  }
  unlock(): void { this.abort(); this.locked = "none"; }
  abort(): void { const { asked } = this; this.asked = null; asked?.reject(new DOMException("aborted", "AbortError")); }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) { this.listeners++; super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) { this.listeners--; super.removeEventListener(...args); }
}
interface World {
  readonly core: ScreenOrientationCore;
  readonly orientation: Orientation;
  /** 最後に頼まれた向き。断られたら null。 */
  wanted: Lock | null;
  op: number;
  /** 最後に終わった操作の errorInfo.code。undefined は「決まっていない」（破棄の後）。 */
  code: string | null | undefined;
  watching: boolean;
}
let world: World;
beforeEach(() => vi.stubGlobal("screen", { get orientation() { return world.orientation; } }));
afterEach(() => vi.unstubAllGlobals());

const config = (Core: typeof ScreenOrientationCore): OneResource<World> => {
  const lock = (w: World, to: Lock): void => { w.wanted = to; w.op++; void w.core.lock(to as OrientationLockType); };
  const answer = (w: World, ok: boolean): void => {
    const { to, op, resolve, reject } = w.orientation.asked!;
    w.orientation.asked = null;
    if (op === w.op) {
      w.code = ok ? null : "not-allowed";
      if (!ok) w.wanted = null;
    }
    if (ok) { w.orientation.locked = to; resolve(); } else reject(new DOMException("denied", "NotSupportedError"));
  };
  return {
    prefix: "wcs-orientation:",
    outputs: {
      "change": [["type", (d) => d.type], ["angle", (d) => d.angle]],
      "supported-changed": [],
      "error-info-changed": [["errorInfo", (d) => d]],
      "error": [["error", (d) => d]],
    },
    make() {
      const w = { core: new Core(), wanted: null, op: 0, code: null, watching: false } as unknown as World;
      return Object.assign(w, { orientation: new Orientation(w as { op: number; code: string | null }) });
    },
    commands: {
      observe: (w) => { w.watching = true; void w.core.observe(); },
      landscape: (w) => lock(w, "landscape"),
      portrait: (w) => lock(w, "portrait"),
      unlock: (w) => { w.wanted = "none"; w.op++; w.code = null; w.core.unlock(); },
      dispose: (w) => { w.wanted = null; w.op++; w.code = undefined; w.watching = false; w.core.dispose(); },
    },
    happens: (w) => ({
      ...(w.orientation.asked && { grant: () => answer(w, true), deny: () => answer(w, false) }),
      turn: () => { w.orientation.angle = 90 - w.orientation.angle; w.orientation.dispatchEvent(new Event("change")); },
    }),
    key: (w) => {
      const c = w.core as any, { orientation: o } = w;
      return [w.core.type, w.core.errorInfo?.code, c._supportedPublished, c._subscribed, o.angle, o.locked, o.asked && [o.asked.to, o.asked.op === w.op],
        o.listeners, w.wanted, w.code, w.watching];
    },
    now: (w) => ({
      ListensWhileWatching: w.orientation.listeners === (w.watching ? 1 : 0),
      SaysTheScreen: !w.watching || (w.core.type === w.orientation.type && w.core.angle === w.orientation.angle),
    }),
    async quiet(w) {
      while (w.orientation.asked) {
        answer(w, true);
        for (let i = 0; i < 12; i++) await null;
      }
    },
    then: (w) => ({
      LastWins: w.wanted === null || w.orientation.locked === w.wanted,
      ErrorIsLast: w.code === undefined || (w.core.errorInfo?.code ?? null) === w.code,
    }),
  };
};
const run = (Core: typeof ScreenOrientationCore, reentrant: boolean, depth?: number) =>
  exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });

describe("ScreenOrientationCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(ScreenOrientationCore, reentrant);
      if (process.env.CORE_STATES) console.info(`ScreenOrientationCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: unlock() が、待っている lock() を無効にしない", async () => {
    class Broken extends (ScreenOrientationCore as any) {
      unlock(): void {
        super.unlock();
        (this as any)._gen--;
      }
    }
    const { broken } = await run(Broken as unknown as typeof ScreenOrientationCore, false, 3);
    expect(broken.get("ErrorIsLast")).toBe("landscape → unlock");
  }, 60_000);

  it("壊した版: errorInfo のイベントの後、確かめずに error を知らせる", async () => {
    class Broken extends (ScreenOrientationCore as any) {
      _setError(error: unknown, kind?: string): void {
        const self = this as any;
        super._setError(error, kind);
        if (self._error !== error) self.dispatchEvent(new CustomEvent("wcs-orientation:error", { detail: error }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof ScreenOrientationCore, true, 2);
    expect(broken.get("BindingsAgree")).toBe("observe{change: landscape} → deny{error-info-changed: unlock}");
  }, 60_000);
});
