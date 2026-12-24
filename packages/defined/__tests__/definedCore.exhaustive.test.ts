import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Clock } from "../../../test-support/io-patterns/clock";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { DefinedCore } from "../src/core/DefinedCore";

/**
 * DefinedCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * タグは 3 つ: いつか定義される 2 つと、名前が正しくなく、ブラウザが断る 1 つ。
 */
type Mode = "all" | "any";
interface Watch { readonly tags: string[]; readonly mode: Mode; readonly missing: Set<string>; readonly timed: boolean }
interface World {
  readonly core: DefinedCore;
  readonly clock: Clock;
  readonly defined: Set<string>;
  readonly waiting: { readonly tag: string; resolve(): void }[];
  readonly registry: { get(tag: string): any; whenDefined(tag: string): Promise<any> };
  /** ゴースト: 今見ているものと、それが最後に言うべきこと。 */
  watch: Watch | null;
  said: string;
  /** 最後の observe() の ready が、済んだか。 */
  ready: boolean;
}
let world: World;
beforeEach(() => {
  vi.stubGlobal("setTimeout", (run: () => void, ms: number) => world.clock.setTimeout(run, ms));
  vi.stubGlobal("clearTimeout", (id: number) => world.clock.clear(id));
});
afterEach(() => vi.unstubAllGlobals());

const BAD = "bad";
const pending = (w: World): string[] => (w.watch?.tags ?? []).filter((tag) => tag !== BAD && !w.defined.has(tag) && !w.watch!.missing.has(tag));
const say = (w: World): void => {
  const { tags, mode, missing } = w.watch!;
  const count = tags.filter((tag) => w.defined.has(tag)).length;
  w.said = JSON.stringify([mode === "any" ? count > 0 : count === tags.length, pending(w).sort(), tags.filter((tag) => tag === BAD || (missing.has(tag) && !w.defined.has(tag))).sort(), count, tags.length, tags.includes(BAD)]);
};
const observe = (w: World, tags: string[], mode: Mode, timeout: number): void => {
  if (w.watch === null) {
    w.watch = { tags, mode, missing: new Set(), timed: timeout > 0 };
    say(w);
    w.ready = false;
  }
  const mine = w.watch;
  void w.core.observe(tags, mode, timeout, w.registry).then(() => { if (w.watch === mine) w.ready = true; });
};
const dispose = (w: World): void => {
  // ブラウザが名前を断る前に終わったら、そのタグは pending のまま残る
  if (w.core.pending.includes(BAD)) w.said = "?";
  w.watch = null;
  w.core.dispose();
};
const config = (Core: typeof DefinedCore): OneResource<World> => ({
  prefix: "wcs-defined:",
  outputs: { "change": (["defined", "count", "total", "error"] as const).map((name) => [name, (d) => d[name]]) },
  make() {
    const defined = new Set<string>(), waiting: World["waiting"] = [];
    const registry = {
      get: (tag: string) => (defined.has(tag) ? class {} : undefined),
      whenDefined: (tag: string) => (tag === BAD ? Promise.reject(new SyntaxError("bad name")) : new Promise<void>((resolve) => { waiting.push({ tag, resolve }); })),
    };
    return (world = { core: new Core(), clock: new Clock(), defined, waiting, registry, watch: null, said: JSON.stringify([false, [], [], 0, 0, false]), ready: false });
  },
  commands: {
    all: (w) => observe(w, ["x-a", "x-b"], "all", 10),
    any: (w) => observe(w, ["x-a", BAD], "any", 0),
    dispose,
    // タグや timeout の属性が変わったときに、要素がすること
    toA: (w) => { dispose(w); observe(w, ["x-a"], "all", 10); },
    toB: (w) => { dispose(w); observe(w, ["x-b"], "all", 5); },
  },
  refuses: (w, command) => command !== "dispose" && w.waiting.length >= 4,
  happens: (w) => ({
    ...Object.fromEntries(["x-a", "x-b"].filter((tag) => !w.defined.has(tag)).map((tag) => [`define ${tag}`, () => {
      w.defined.add(tag);
      if (w.watch) say(w);
      for (const each of w.waiting.splice(0)) { if (each.tag === tag) each.resolve(); else w.waiting.push(each); }
    }])),
    ...(w.clock.timers.size > 0 && {
      expire: () => {
        if (w.watch?.timed) { for (const tag of pending(w)) w.watch.missing.add(tag); say(w); }
        w.clock.fire();
      },
    }),
  }),
  key: (w) => {
    const c = w.core as any;
    return [w.said, w.watch && [w.watch.tags, w.watch.mode, [...w.watch.missing]], [...w.defined].sort(), c._pending, c._missing, c._subscribed, w.ready, w.waiting.map(({ tag }) => tag).sort(), [...w.clock.timers.values()].map(({ at }) => at - w.clock.now)];
  },
  now: (w) => ({
    SaysWhatIsDefined: w.said === "?" || JSON.stringify([w.core.defined, w.core.pending.sort(), w.core.missing.sort(), w.core.count, w.core.total, w.core.error !== null]) === w.said,
    OneTimeout: w.clock.timers.size <= (w.watch?.timed ? 1 : 0),
    ReadyIsSettled: w.watch === null || w.ready === (pending(w).length === 0),
  }),
  quiet: () => {},
  then: () => ({}),
});
const run = (Core: typeof DefinedCore, reentrant: boolean, depth?: number) => exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });

describe("DefinedCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(DefinedCore, reentrant);
      if (process.env.CORE_STATES) console.info(`DefinedCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版: 後始末で、待ち時間を止めない", async () => {
    class Broken extends (DefinedCore as any) {
      dispose(): void {
        (this as any)._timeoutId = null;
        super.dispose();
      }
    }
    const { broken } = await run(Broken as unknown as typeof DefinedCore, false, 2);
    expect(broken.get("OneTimeout")).toBe("all → dispose");
  }, 60_000);
});
