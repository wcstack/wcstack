import { describe, expect, it } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { PointerDragCore } from "../src/core/PointerDragCore";
import { fire } from "./pointer";

/**
 * PointerDragCore の全列挙（docs/formal-methods-study.md §10）。到達できる状態が尽きるまで動かし、一手ごとに法則を確かめる。
 * 操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 */
interface World {
  readonly core: PointerDragCore;
  readonly doc: Document;
  readonly el: HTMLElement;
  /** 聞いているものの数（document と要素）。 */
  readonly listening: { count: number };
  /** ポインタが押されているか。 */
  down: boolean;
  /** 始まったドラッグの数から、終わったドラッグの数を引いたもの。 */
  open: number;
  /** ドラッグの外で move を聞いたか。 */
  stray: boolean;
}
const counted = (target: EventTarget, listening: { count: number }): void => {
  const { addEventListener: add, removeEventListener: remove } = target;
  const held = new Map<string, unknown>();
  const drop = (type: string, listener: unknown): void => { if (held.get(type) === listener && held.delete(type)) listening.count--; };
  target.addEventListener = function (type: string, listener: any, options: any) {
    if (held.has(type)) listening.count = NaN; // 二重に聞いた
    held.set(type, listener);
    listening.count++;
    options?.signal?.addEventListener("abort", () => drop(type, listener));
    add.call(this, type, listener, options);
  };
  target.removeEventListener = function (type: string, listener: any, options: any) {
    drop(type, listener);
    remove.call(this, type, listener, options);
  };
};
const config = (Core: typeof PointerDragCore): OneResource<World> => ({
  prefix: "wcs-pointer-drag:",
  outputs: { "dragging-changed": [["dragging", (d) => d]], start: [], move: [], end: [], cancelled: [] },
  make() {
    const doc = document.implementation.createHTMLDocument("");
    Object.defineProperty(doc, "defaultView", { value: window });
    const el = doc.body.appendChild(doc.createElement("div"));
    el.append(doc.createElement("p"));
    const listening = { count: 0 };
    counted(doc, listening);
    counted(el, listening);
    const w: World = { core: new Core(), doc, el, listening, down: false, open: 0, stray: false };
    const on = (name: string, run: () => void): void => w.core.addEventListener(`wcs-pointer-drag:${name}`, run);
    on("start", () => w.open++);
    on("move", () => { w.stray ||= w.open !== 1; });
    on("end", () => w.open--);
    on("cancelled", () => w.open--);
    return w;
  },
  commands: {
    observe: (w) => void w.core.observe(w.el),
    cancel: (w) => w.core.cancel(),
    dispose: (w) => w.core.dispose(),
  },
  happens: (w): Record<string, () => void> => ({
    scroll: () => w.el.dispatchEvent(new Event("scroll")),
    ...(w.down ? {
      move: () => fire(w.el, "pointermove", 50),
      up: () => { w.down = false; fire(w.el, "pointerup", 50); },
      lost: () => { w.down = false; fire(w.el, "pointercancel", 50); },
    } : { down: () => { w.down = true; fire(w.el.firstElementChild!, "pointerdown"); } }),
  }),
  key: (w) => [w.down, w.open, w.core.dragging, w.core.element !== null, w.listening.count, (w.core as any)._press?.phase],
  now: (w) => ({
    // start には、end か cancelled がちょうど 1 つ対応する
    Pairs: w.open === (w.core.dragging ? 1 : 0),
    MovesInsideADrag: !w.stray,
    // 押していなければ、要素で聞く 2 つだけ
    LetsGo: w.down || w.listening.count === (w.core.element === null ? 0 : 2),
    DragsOnlyWhileDown: w.down || !w.core.dragging,
  }),
  quiet: (w) => { if (w.down) { w.down = false; fire(w.el, "pointerup", 50); } },
  then: (w) => ({ EndsWithTheRelease: !w.core.dragging && w.open === 0 }),
});
const run = (Core: typeof PointerDragCore, reentrant: boolean) => exploreOneResource(config(Core), { reentrant, onWorld: () => {} });

/** 壊した版: 捨てるときに、ドラッグを取り消さない。 */
class ForgetsTheDrag extends PointerDragCore {
  override cancel(): void {}
}

describe("PointerDragCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(PointerDragCore, reentrant);
      if (process.env.CORE_STATES) console.info(`PointerDragCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(5);
    }, 60_000);
  }

  it("壊した版（dispose が取り消さない）は、最短の反例で落ちる", async () => {
    expect([...(await run(ForgetsTheDrag, false)).broken][0]).toEqual(["DragsOnlyWhileDown", "observe → down → move → dispose"]);
  }, 60_000);
});
