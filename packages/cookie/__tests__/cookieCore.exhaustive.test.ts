import { afterEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Counted } from "../../../test-support/io-patterns/sensor";
import { CookieCore } from "../src/core/CookieCore";

/**
 * CookieCore の全列挙（docs/formal-methods-study.md §10）。到達できる状態が尽きるまで動かし、一手ごとに法則を確かめる。
 * 操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 */
interface World {
  readonly core: CookieCore;
  readonly store: Counted;
  readonly doc: Counted & { cookie: string; visibilityState: string };
  readonly jar: Map<string, string>;
  /** ゴースト: 追っている cookie（null は、追っていない）と、要素が最後に言うべき値。 */
  follows: string | null;
  last: string;
  said: string | null;
}
const config = (Core: typeof CookieCore): OneResource<World> => {
  const fact = (w: World): void => { w.said = w.jar.get(w.last) ?? null; };
  const observe = (name: string) => (w: World): void => { w.follows = w.last = name; fact(w); void w.core.observe(name); };
  const set = (w: World, name: string, value: string | null) => (): void => {
    if (value === null) w.jar.delete(name); else w.jar.set(name, value);
    if (w.follows !== null) fact(w);
    w.store.dispatchEvent(new Event("change"));
  };
  return {
    prefix: "wcs-cookie:",
    outputs: { change: [["value", (d) => d.value], ["supported", (d) => d.supported], ["error", (d) => d.error], ["errorInfo", (d) => d.errorInfo]] },
    make() {
      const jar = new Map<string, string>();
      const doc = Object.defineProperty(new Counted(), "cookie", { get: () => [...jar].map((pair) => pair.join("=")).join("; ") });
      return { core: new Core(), store: new Counted(), doc: Object.assign(doc, { visibilityState: "visible" }) as World["doc"], jar, follows: null, last: "", said: null };
    },
    commands: {
      observeA: observe("a"), observeB: observe("b"), observeNone: observe(""),
      read: (w) => { fact(w); w.core.read(); },
      dispose: (w) => { w.follows = null; w.core.dispose(); },
    },
    happens: (w) => ({ setA1: set(w, "a", "1"), setA2: set(w, "a", "2"), deleteA: set(w, "a", null), setB: set(w, "b", "1") }),
    key: (w) => [w.follows, w.last, w.said, [...w.jar].sort(), w.core.value, w.core.supported, w.store.listeners.size, w.doc.listeners.size],
    now: (w) => ({
      SaysTheCookie: w.core.value === w.said,
      ListensOnce: w.store.listeners.size === (w.follows === null ? 0 : 1) && w.doc.listeners.size === w.store.listeners.size,
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof CookieCore, reentrant: boolean) => exploreOneResource(config(Core), {
  reentrant,
  onWorld: (w) => { vi.stubGlobal("cookieStore", w.store); vi.stubGlobal("document", w.doc); },
});

/** 壊した版: 追うのをやめても、聞き続ける。 */
class KeepsListening extends CookieCore {
  override dispose(): void {}
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("CookieCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(CookieCore, reentrant);
      if (process.env.CORE_STATES) console.info(`CookieCore: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版（やめても聞き続ける）は、最短の反例で落ちる", async () => {
    expect([...(await run(KeepsListening, false)).broken][0]).toEqual(["ListensOnce", "observeA → dispose"]);
  }, 60_000);
});
