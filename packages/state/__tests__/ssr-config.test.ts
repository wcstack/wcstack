import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * server での設定（src/ssr/config.ts）。描画ごとの値になるのは server だけで、ブラウザの `config` は普通の
 * オブジェクトのまま。@wcstack/server を通した確かめは packages/server/__tests__/render.concurrent.config.test.ts。
 */
const LOADER = Symbol.for("wcstack.ssr.loadState");
const g = globalThis as any;

describe("ssr アドオン: 描画ごとの設定", () => {
  /** `config` と、アドオンの入口を、テストごとに新しく読む（アクセサは入れると戻せない） */
  let m: typeof import("../src/config") & { configPerDocument(): void };
  const own = document;
  const other = document.implementation.createHTMLDocument("");
  /** `doc` の描画の中で走らせる（undefined は描画の外） */
  const within = <T>(doc: Document | undefined, fn: () => T): T => {
    vi.stubGlobal("document", doc);
    try {
      return fn();
    } finally {
      vi.stubGlobal("document", own);
    }
  };
  const isPlain = () => Object.values(Object.getOwnPropertyDescriptors(m.config)).every((d) => "value" in d);

  beforeEach(async () => {
    vi.resetModules();
    m = { ...(await import("../src/config")), ...(await import("../src/ssr/config")) };
  });
  afterEach(() => {
    delete g[LOADER];
    vi.unstubAllGlobals();
  });

  it("ブラウザ（document があり、server の読み込みの口が無い）では、普通のオブジェクトのまま", () => {
    m.configPerDocument();
    expect(isPlain()).toBe(true);
  });

  it.each([
    ["描画の中で入れたとき", true],
    ["描画の外（document が無い）で入れたとき", false],
  ])("server では document ごとの値になる: %s", (_name, inRender) => {
    if (inRender) g[LOADER] = () => null;
    within(inRender ? own : undefined, () => m.configPerDocument());
    expect(isPlain()).toBe(false);

    within(own, () => m.setConfig({ locale: "de-DE", tagNames: { state: "x-state" } }));
    within(other, () => m.setConfig({ locale: "ja-JP" }));
    const read = () => [m.getConfig().locale, m.config.tagNames.state, m.config.tagNames.ssr, m.config.bindAttributeName];
    expect(within(own, read)).toEqual(["de-DE", "x-state", "wcs-ssr", "data-wcs"]);
    expect(within(other, read)).toEqual(["ja-JP", "wcs-state", "wcs-ssr", "data-wcs"]);
    // outside a render, the process's own: written there, a later document starts from it
    expect(within(undefined, read)).toEqual(["en", "wcs-state", "wcs-ssr", "data-wcs"]);
    within(undefined, () => m.setConfig({ bindAttributeName: "data-p" }));
    expect(within(document.implementation.createHTMLDocument(""), read)).toEqual(["en", "wcs-state", "wcs-ssr", "data-p"]);
    expect(within(other, read)).toEqual(["ja-JP", "wcs-state", "wcs-ssr", "data-wcs"]);
  });

  it("入れる前に渡された設定は引き継ぎ、無いオプションは今までどおり断る", () => {
    m.setConfig({ locale: "fr-FR" });
    g[LOADER] = () => null;
    m.configPerDocument();
    expect(m.config.locale).toBe("fr-FR");
    expect(() => m.setConfig({ locale: "de-DE", nothing: 1 } as any)).toThrow();
    expect(() => m.setConfig({ locale: 1 } as any)).toThrow();
    expect(m.config.locale).toBe("fr-FR");
    expect(Object.keys(m.config)).toContain("tagNames");
  });
});
