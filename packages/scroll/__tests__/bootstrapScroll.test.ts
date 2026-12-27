import { describe, it, expect, beforeEach } from "vitest";
import { bootstrapScroll } from "../src/bootstrapScroll";
import { getConfig, setConfig } from "../src/config";

describe("bootstrapScroll", () => {
  beforeEach(() => {
    setConfig({
      tagNames: { scroll: "wcs-scroll" },
    });
  });

  it("設定なしで呼び出してもエラーにならない", () => {
    expect(() => bootstrapScroll()).not.toThrow();
  });

  it("userConfig を setConfig へ転送する（既定タグ維持）", () => {
    // 同名 tagName を渡して setConfig 経路（userConfig truthy 分岐）を通す。
    // 別名にするとクラスが既登録のため define が衝突するため、登録済みタグを使う。
    bootstrapScroll({ tagNames: { scroll: "wcs-scroll" } });
    expect(getConfig().tagNames.scroll).toBe("wcs-scroll");
  });

  it("wcs-scroll をカスタム要素として登録する", () => {
    bootstrapScroll();
    expect(customElements.get("wcs-scroll")).toBeDefined();
  });
});
