import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneTarget, type Page } from "../../../test-support/io-patterns/one-target";
import { PipCore } from "../src/core/PipCore";

/**
 * PipCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 出入りのイベントは document ではなく、対象の <video> に来る。
 */

let page: Page;
class FakeVideo extends EventTarget {
  readonly tagName = "VIDEO";
  requestPictureInPicture = () => page.enter();
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) { page.listeners++; super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) { page.listeners--; super.removeEventListener(...args); }
}
beforeEach(() => {
  vi.stubGlobal("document", {
    pictureInPictureEnabled: true,
    get pictureInPictureElement() { return page.holder; },
    exitPictureInPicture: () => page.leave(),
  });
  (HTMLVideoElement.prototype as any).requestPictureInPicture = () => {};
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (HTMLVideoElement.prototype as any).requestPictureInPicture;
});

const run = (Core: typeof PipCore, reentrant: boolean, depth?: number) => exploreOneTarget({
  prefix: "wcs-pip:",
  outputs: {
    "change": [["active", (d) => d.active]],
    "supported-changed": [],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
  },
  answers: "promise",
  listeners: 2,
  target: () => new FakeVideo(),
  tell: (of, event, before) => {
    if (event === "error") return;
    if (before === of.target) (of.target as FakeVideo).dispatchEvent(new Event("leavepictureinpicture"));
    if (of.holder === of.target) (of.target as FakeVideo).dispatchEvent(new Event("enterpictureinpicture"));
  },
  make() {
    const core = new Core(), of = page, c = core as any;
    return {
      core,
      observe: () => void core.observe(of.target as HTMLVideoElement),
      request: (found) => void core.requestPictureInPicture(found ? of.target as HTMLVideoElement : null),
      exit: () => void core.exitPictureInPicture(),
      dispose: () => core.dispose(),
      inside: () => [c._video === null, c._supportedPublished, c._leaveGen === c._gen],
    };
  },
}, { reentrant, depth, onPage: (of) => { page = of; } });

describe("PipCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(PipCore, reentrant);
      if (process.env.CORE_STATES) console.info(`PipCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 要求の途中の解除を、無かったことにする", async () => {
    class Broken extends (PipCore as any) { _leaveIfAsked(): void {} }
    const { broken } = await run(Broken as unknown as typeof PipCore, false, 4);
    expect(broken.get("LastWins")).toBe("observe → request → exit");
  }, 60_000);

  it("壊した版: errorInfo のイベントの後、確かめずに error を知らせる", async () => {
    class Broken extends (PipCore as any) {
      _setError(error: unknown, kind?: string): void {
        const self = this as any;
        super._setError(error, kind);
        if (self._error !== error) self.dispatchEvent(new CustomEvent("wcs-pip:error", { detail: error }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof PipCore, true, 3);
    expect(broken.get("BindingsAgree")).toBe("observe → requestNothing{error-info-changed: requestNothing}");
  }, 60_000);
});
