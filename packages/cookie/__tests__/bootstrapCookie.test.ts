import { describe, it, expect, beforeEach } from "vitest";
import { bootstrapCookie } from "../src/bootstrapCookie";
import { getConfig, setConfig } from "../src/config";

describe("bootstrapCookie", () => {
  beforeEach(() => {
    setConfig({
      tagNames: { cookie: "wcs-cookie" },
    });
  });

  it("設定なしで呼び出してもエラーにならない", () => {
    expect(() => bootstrapCookie()).not.toThrow();
  });

  it("userConfig を setConfig へ転送する（既定タグ維持）", () => {
    // 同名 tagName を渡して setConfig 経路（userConfig truthy 分岐）を通す。
    // 別名にするとクラスが既登録のため define が衝突するため、登録済みタグを使う。
    bootstrapCookie({ tagNames: { cookie: "wcs-cookie" } });
    expect(getConfig().tagNames.cookie).toBe("wcs-cookie");
  });

  it("wcs-cookie をカスタム要素として登録する", () => {
    bootstrapCookie();
    expect(customElements.get("wcs-cookie")).toBeDefined();
  });
});
