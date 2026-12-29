import { describe, expect, it } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Counted } from "../../../test-support/io-patterns/sensor";
import { MediaQueryCore } from "../src/core/MediaQueryCore";

/**
 * MediaQueryCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 */
class List extends Counted {
  constructor(readonly media: string, readonly world: World) { super(); world.lists.push(this); }
  get matches(): boolean { return this.world.matching.has(this.media); }
}
interface World {
  readonly core: MediaQueryCore;
  readonly lists: List[];
  readonly matching: Set<string>;
  /** ゴースト: 見ている条件（null は、見ていない）と、要素が最後に言うべきこと。 */
  query: string | null;
  said: string;
}
const fact = (w: World, query: string): string => query === "" ? "false " : `${w.matching.has(query)} ${query}`;
const config = (Core: typeof MediaQueryCore): OneResource<World> => {
  const observe = (query: string) => (w: World): void => { w.query = query; w.said = fact(w, query); void w.core.observe(query); };
  const flip = (query: string) => (w: World) => (): void => {
    if (!w.matching.delete(query)) w.matching.add(query);
    if (w.query === query) w.said = fact(w, query);
    for (const list of [...w.lists]) if (list.media === query) list.dispatchEvent(new Event("change"));
  };
  return {
    prefix: "wcs-media-query:",
    outputs: { "change": [["matched", (d) => d.matched], ["media", (d) => d.media], ["supported", (d) => d.supported]] },
    make() {
      const w = { lists: [], matching: new Set(), query: null, said: "false " } as unknown as World;
      return Object.assign(w, { core: new Core(undefined, { matchMedia: (query) => new List(query, w) as any }) });
    },
    commands: { observeA: observe("(a)"), observeB: observe("(b)"), observeNone: observe(""), dispose: (w) => { w.query = null; w.core.dispose(); } },
    happens: (w) => ({ flipA: flip("(a)")(w), flipB: flip("(b)")(w) }),
    key: (w) => [w.query, w.said, [...w.matching].sort(), w.core.matched, w.core.media, w.core.supported, w.lists.filter(({ listeners }) => listeners.size > 0).map(({ media }) => media)],
    now: (w) => ({
      SaysTheFact: `${w.core.matched} ${w.core.media}` === w.said,
      ListensOnce: w.lists.reduce((n, { listeners }) => n + listeners.size, 0) === (w.query ? 1 : 0),
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof MediaQueryCore, reentrant: boolean) => exploreOneResource(config(Core), { reentrant, onWorld: () => {} });

/** 壊した版: 条件を変えても、前の条件の知らせを聞く。 */
class KeepsTheOld extends MediaQueryCore {
  constructor(...args: ConstructorParameters<typeof MediaQueryCore>) {
    super(...args);
    (this as any)._teardown = () => {};
  }
}

describe("MediaQueryCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(MediaQueryCore, reentrant);
      if (process.env.CORE_STATES) console.info(`MediaQueryCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版（条件を変えても、前の条件の知らせを聞く）は、最短の反例で落ちる", async () => {
    expect([...(await run(KeepsTheOld, false)).broken]).toEqual([["ListensOnce", "observeA → observeB"]]);
  }, 60_000);
});
