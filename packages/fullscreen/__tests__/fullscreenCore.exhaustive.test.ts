import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneTarget, type Page } from "../../../test-support/io-patterns/one-target";
import { FullscreenCore } from "../src/core/FullscreenCore";

/**
 * FullscreenCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 頼みへの答え方は 2 通り: Promise（標準）と、document のイベントだけ（接頭辞つきの古い WebKit）。
 */

let page: Page;
class FakeDocument extends EventTarget {
  onfullscreenchange = null;
  onfullscreenerror = null;
  fullscreenEnabled = true;
  get fullscreenElement() { return page.holder; }
  exitFullscreen = () => page.leave();
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) { page.listeners++; super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) { page.listeners--; super.removeEventListener(...args); }
}
let documents: WeakMap<Page, FakeDocument>;
const documentOf = (of: Page): FakeDocument => {
  if (!documents.has(of)) documents.set(of, new FakeDocument());
  return documents.get(of)!;
};
beforeEach(() => {
  documents = new WeakMap();
  vi.stubGlobal("document", new Proxy({}, {
    has: (_, name) => name in documentOf(page),
    get: (_, name) => { const d = documentOf(page) as any, value = d[name]; return typeof value === "function" ? value.bind(d) : value; },
  }));
  (Element.prototype as any).requestFullscreen = function () { return page.enter(); };
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (Element.prototype as any).requestFullscreen;
});

const run = (Core: typeof FullscreenCore, answers: "promise" | "event", reentrant: boolean, depth?: number) => exploreOneTarget({
  prefix: "wcs-fullscreen:",
  outputs: {
    "change": [["active", (d) => d.active]],
    "supported-changed": [],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
  },
  answers,
  listeners: 2,
  target: () => ({}),
  tell: (of, event) => documentOf(of).dispatchEvent(new Event(`fullscreen${event}`)),
  make() {
    const core = new Core(), of = page, c = core as any;
    return {
      core,
      // Shell の connectedCallback と同じ順。change の中で外されたら、続きはしない
      observe: () => { core.setTarget(of.target as Element); if (of.watching) void core.observe(); },
      request: (found) => void core.requestFullscreen(found ? of.target as Element : null),
      exit: () => void core.exitFullscreen(),
      dispose: () => core.dispose(),
      inside: () => [c._resolvedTarget === null, c._request, c._supportedPublished, c._leaveGen === c._gen],
    };
  },
}, { reentrant, depth, onPage: (of) => { page = of; } });

describe("FullscreenCore の全列挙", () => {
  for (const answers of ["promise", "event"] as const) for (const reentrant of [false, true]) {
    it(`答えは${answers === "promise" ? " Promise" : "イベント"}・再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(FullscreenCore, answers, reentrant);
      if (process.env.CORE_STATES) console.info(`FullscreenCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 要求の途中の解除を、無かったことにする", async () => {
    class Broken extends (FullscreenCore as any) { _leaveIfAsked(): void {} }
    for (const answers of ["promise", "event"] as const) {
      const { broken } = await run(Broken as unknown as typeof FullscreenCore, answers, false, 4);
      expect(broken.get("LastWins")).toBe("observe → request → exit");
    }
  }, 60_000);

  it("壊した版: errorInfo のイベントの後、確かめずに error を知らせる", async () => {
    class Broken extends (FullscreenCore as any) {
      _setError(error: unknown, kind?: string): void {
        const self = this as any;
        super._setError(error, kind);
        if (self._error !== error) self.dispatchEvent(new CustomEvent("wcs-fullscreen:error", { detail: error }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof FullscreenCore, "promise", true, 3);
    expect(broken.get("BindingsAgree")).toBe("observe → requestNothing{error-info-changed: requestNothing}");
  }, 60_000);
});
