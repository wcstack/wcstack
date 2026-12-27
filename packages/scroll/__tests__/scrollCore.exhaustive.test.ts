import { describe, expect, it } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Counted } from "../../../test-support/io-patterns/sensor";
import { ScrollCore } from "../src/core/ScrollCore";

/**
 * ScrollCore の全列挙（docs/formal-methods-study.md §10）。到達できる状態が尽きるまで動かし、一手ごとに法則を確かめる。
 * 操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 */
class Box extends Counted {
  scrollLeft = 0;
  moved = false;
  readonly scrollTop = 0;
  scrollTo({ left = this.scrollLeft }: ScrollToOptions): void { this.go(left); }
  scrollBy({ left = 0 }: ScrollToOptions): void { this.go(this.scrollLeft + left); }
  go(left: number): void {
    const next = Math.min(Math.max(left, 0), 2);
    this.moved ||= next !== this.scrollLeft;
    this.scrollLeft = next;
  }
}
interface World {
  readonly core: ScrollCore;
  readonly boxes: Record<"a" | "b", Box>;
  /** ゴースト: 追っている箱と、送っていない半画素の数。 */
  follows: "a" | "b" | null;
  halves: number;
}
const config = (Core: typeof ScrollCore): OneResource<World> => {
  const observe = (name: "a" | "b") => (w: World): void => {
    if (w.follows !== name) w.halves = 0;
    w.follows = name;
    void w.core.observe(w.boxes[name] as unknown as Element);
  };
  const by = (halves: number) => (w: World): void => {
    // (追っていない間の分は、次に追い始めたときに消える)
    w.halves = Math.sign(w.halves + halves) * (Math.abs(w.halves + halves) % 2);
    w.core.moveBy(halves / 2, 0);
  };
  return {
    prefix: "wcs-scroll:",
    outputs: { change: [["left", (d) => d.left], ["top", (d) => d.top]] },
    make: () => ({ core: new Core(), boxes: { a: new Box(), b: new Box() }, follows: null, halves: 0 }),
    commands: {
      observeA: observe("a"), observeB: observe("b"),
      toEnd: (w) => { w.halves = 0; w.core.moveTo(2, null); },
      half: by(1), back: by(-1),
      dispose: (w) => { w.follows = null; w.halves = 0; w.core.dispose(); },
    },
    happens: (w) => ({
      userStart: () => w.boxes.a.go(0),
      userEnd: () => w.boxes.a.go(2),
      ...Object.fromEntries(Object.entries(w.boxes).filter(([, box]) => box.moved).map(([name, box]) => [`frame ${name}`, () => { box.moved = false; box.dispatchEvent(new Event("scroll")); }])),
    }),
    key: (w) => [w.follows, w.halves, w.core.left, Object.values(w.boxes).map((box) => [box.scrollLeft, box.moved, box.listeners.size])],
    now: (w) => ({
      ListensOnce: (["a", "b"] as const).every((name) => w.boxes[name].listeners.size === (w.follows === name ? 1 : 0)),
      // 動いたことをまだ聞いていないのでなければ、言っている位置は本当の位置
      SaysThePosition: w.follows === null || w.boxes[w.follows].moved || w.core.left === w.boxes[w.follows].scrollLeft,
    }),
    quiet: (w) => { for (const box of Object.values(w.boxes)) if (box.moved) { box.moved = false; box.dispatchEvent(new Event("scroll")); } },
    then: (w) => ({ EndsAtThePosition: w.follows === null || w.core.left === w.boxes[w.follows].scrollLeft }),
  };
};
const run = (Core: typeof ScrollCore, reentrant: boolean) => exploreOneResource(config(Core), { reentrant, onWorld: () => {} });

/** 壊した版: 相手を変えても、前の相手を聞き続ける。 */
class KeepsTheOld extends ScrollCore {
  override dispose(): void {}
}

describe("ScrollCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(ScrollCore, reentrant);
      if (process.env.CORE_STATES) console.info(`ScrollCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版（前の相手を聞き続ける）は、最短の反例で落ちる", async () => {
    expect([...(await run(KeepsTheOld, false)).broken][0]).toEqual(["ListensOnce", "observeA → observeB"]);
  }, 60_000);
});
