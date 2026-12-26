import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { IntersectionCore } from "../src/core/IntersectionCore";

/**
 * IntersectionCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * ブラウザは、交差の記録をまとめて渡す（1 度に 2 つのこともある）。見る相手は 2 つ。
 */
class Observer {
  readonly seen = new Set<Element>();
  constructor(readonly tell: (entries: unknown[]) => void) { world.observers.push(this); }
  observe(element: Element): void { this.seen.add(element); }
  unobserve(element: Element): void { this.seen.delete(element); }
  disconnect(): void { this.seen.clear(); }
}
interface World {
  readonly core: IntersectionCore;
  readonly observers: Observer[];
  readonly elements: { readonly a: Element; readonly b: Element };
  /** ゴースト: 見ている相手、最後の記録、一度でも見えたか。 */
  watched: "a" | "b" | null;
  last: string | null;
  visible: boolean;
}
let world: World;
beforeEach(() => { vi.stubGlobal("IntersectionObserver", Observer); });
afterEach(() => vi.unstubAllGlobals());

const shownBy = (w: World): string | null => w.core.entry && `${w.core.entry.target === w.elements.a ? "a" : "b"} ${w.core.intersecting}`;
const live = (w: World): Observer[] => w.observers.filter(({ seen }) => seen.size > 0);
const rect = { x: 0, y: 0, width: 1, height: 1, top: 0, right: 1, bottom: 1, left: 0 };
const config = (Core: typeof IntersectionCore): OneResource<World> => {
  const watch = (name: "a" | "b", again: boolean) => (w: World): void => {
    w.watched = name;
    if (again) w.core.reobserve(w.elements[name]); else void w.core.observe(w.elements[name]);
  };
  return {
    prefix: "wcs-intersect:",
    outputs: {
      "change": [["entry", (d) => d], ["intersecting", (d) => d.isIntersecting], ["ratio", (d) => d.intersectionRatio]],
      "visible-changed": [["visible", (d) => d]],
      "observing-changed": [["observing", (d) => d]],
    },
    make: () => ({ core: new Core(), observers: [], elements: { a: document.createElement("i"), b: document.createElement("b") }, watched: null, last: null, visible: false }),
    commands: {
      watchA: watch("a", false),
      watchB: watch("b", false),
      againA: watch("a", true),
      leaveA: (w) => { if (w.watched === "a") w.watched = null; w.core.unobserve(w.elements.a); },
      disconnect: (w) => { w.watched = null; w.core.disconnect(); },
      reset: (w) => { w.visible = false; w.core.reset(); },
      dispose: (w) => { w.watched = null; w.core.dispose(); },
    },
    happens: (w) => {
      const [observer] = live(w);
      if (!observer) return {};
      // 記録は順に届く。途中で見るのをやめたら、残りは要素のものではない
      const deliver = (shown: boolean[]) => (): void => {
        const name = w.watched!;
        observer.tell(shown.map((isIntersecting, time) => ({
          get isIntersecting() { if (w.watched === name && live(w)[0] === observer) { w.visible ||= isIntersecting; w.last = `${name} ${isIntersecting}`; } return isIntersecting; },
          intersectionRatio: isIntersecting ? 1 : 0, time, target: w.elements[name], boundingClientRect: rect, intersectionRect: rect, rootBounds: null,
        })));
      };
      return { enter: deliver([true]), leave: deliver([false]), passBy: deliver([true, false]), comeBack: deliver([false, true]) };
    },
    key: (w) => [live(w).length, w.watched, w.core.observing, w.core.visible, w.visible, w.last, shownBy(w)],
    now: (w) => ({
      OneObserver: live(w).length === (w.watched === null ? 0 : 1),
      ObservingIsFact: w.core.observing === (w.watched !== null),
      VisibleIsFact: w.core.visible === w.visible,
      EntryIsLast: shownBy(w) === w.last,
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof IntersectionCore, reentrant: boolean) => exploreOneResource(config(Core), { reentrant, onWorld: (w) => { world = w; } });

/** 壊した版: 記録を知らせてから、見えたことを書く。残りの記録も、見る相手が変わっても知らせる。 */
class LatchesLate extends IntersectionCore {
  constructor() {
    super();
    const core = this as any;
    core._onIntersect = (gen: number, entries: IntersectionObserverEntry[]): void => {
      if (gen !== core._gen) return;
      for (const entry of entries) {
        const normalized = core._normalizeEntry(entry);
        core._setEntry(normalized);
        if (normalized.isIntersecting) core._setVisible(true);
      }
    };
  }
}

describe("IntersectionCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(IntersectionCore, reentrant);
      if (process.env.CORE_STATES) console.info(`IntersectionCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版（記録を知らせてから、見えたことを書く）は、最短の反例で落ちる", async () => {
    expect([...(await run(LatchesLate, true)).broken]).toEqual([
      ["VisibleIsFact", "watchA → enter{change: reset}"],
      ["EntryIsLast", "watchA → passBy{change: watchB}"],
    ]);
  }, 60_000);
});
