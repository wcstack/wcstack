import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneTarget, type Page } from "../../../test-support/io-patterns/one-target";
import { PointerLockCore } from "../src/core/PointerLockCore";

/**
 * PointerLockCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 要求への答え方は 2 通り: Promise（Chromium）と、document のイベントだけ（Firefox と接頭辞つきの WebKit）。
 * 解除は同期の命令で、済んだことはどのブラウザでもイベントで分かる。
 */

let page: Page;
class FakeDocument extends EventTarget {
  onpointerlockchange = null;
  onpointerlockerror = null;
  get pointerLockElement() { return page.holder; }
  exitPointerLock = (): void => { void page.leave(); };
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
  (Element.prototype as any).requestPointerLock = function () { return page.enter(); };
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (Element.prototype as any).requestPointerLock;
});

const run = (Core: typeof PointerLockCore, answers: "promise" | "event", reentrant: boolean, depth?: number) => exploreOneTarget({
  prefix: "wcs-pointer-lock:",
  outputs: {
    "change": [["active", (d) => d]],
    "supported-changed": [],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
  },
  answers,
  exitTells: false,
  listeners: 2,
  target: () => ({}),
  tell: (of, event) => documentOf(of).dispatchEvent(new Event(`pointerlock${event}`)),
  make() {
    const core = new Core(), of = page, c = core as any;
    return {
      core,
      observe: () => void core.observe(of.target as Element),
      request: (found) => void core.requestPointerLock(found ? of.target as Element : null),
      exit: () => core.exitPointerLock(),
      dispose: () => core.dispose(),
      inside: () => [c._resolvedTarget === null, c._request, c._supportedPublished, c._leaveGen === c._gen],
    };
  },
}, { reentrant, depth, onPage: (of) => { page = of; } });

describe("PointerLockCore の全列挙", () => {
  for (const answers of ["promise", "event"] as const) for (const reentrant of [false, true]) {
    it(`答えは${answers === "promise" ? " Promise" : "イベント"}・再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(PointerLockCore, answers, reentrant);
      if (process.env.CORE_STATES) console.info(`PointerLockCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 要求の途中の解除を、無かったことにする", async () => {
    class Broken extends (PointerLockCore as any) { _leaveIfAsked(): void {} }
    for (const answers of ["promise", "event"] as const) {
      const { broken } = await run(Broken as unknown as typeof PointerLockCore, answers, false, 4);
      expect(broken.get("LastWins")).toBe("observe → request → exit");
    }
  }, 60_000);

  it("壊した版: 効いた解除が、待っている要求を置き換えない", async () => {
    class Broken extends (PointerLockCore as any) {
      exitPointerLock(): void {
        const self = this as any, { _gen: gen, _request: request } = self;
        super.exitPointerLock();
        self._gen = gen;
        self._request = request;
      }
    }
    const { broken } = await run(Broken as unknown as typeof PointerLockCore, "promise", false, 5);
    expect(broken.get("ErrorIsLast")).toBe("observe → request → other → exit → deny");
  }, 60_000);

  it("壊した版: errorInfo のイベントの後、確かめずに error を知らせる", async () => {
    class Broken extends (PointerLockCore as any) {
      _setError(error: unknown, kind?: string): void {
        const self = this as any;
        super._setError(error, kind);
        if (self._error !== error) self.dispatchEvent(new CustomEvent("wcs-pointer-lock:error", { detail: error }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof PointerLockCore, "promise", true, 3);
    expect(broken.get("BindingsAgree")).toBe("observe → requestNothing{error-info-changed: requestNothing}");
  }, 60_000);
});
