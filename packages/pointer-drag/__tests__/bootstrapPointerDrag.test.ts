import { describe, it, expect, beforeEach } from "vitest";
import { bootstrapPointerDrag } from "../src/bootstrapPointerDrag";
import { getConfig, setConfig } from "../src/config";

describe("bootstrapPointerDrag", () => {
  beforeEach(() => {
    setConfig({
      tagNames: { pointerDrag: "wcs-pointer-drag" },
    });
  });

  it("設定なしで呼び出してもエラーにならない", () => {
    expect(() => bootstrapPointerDrag()).not.toThrow();
  });

  it("userConfig を setConfig へ転送する（既定タグ維持）", () => {
    // 同名 tagName を渡して setConfig 経路（userConfig truthy 分岐）を通す。
    // 別名にするとクラスが既登録のため define が衝突するため、登録済みタグを使う。
    bootstrapPointerDrag({ tagNames: { pointerDrag: "wcs-pointer-drag" } });
    expect(getConfig().tagNames.pointerDrag).toBe("wcs-pointer-drag");
  });

  it("wcs-pointer-drag をカスタム要素として登録する", () => {
    bootstrapPointerDrag();
    expect(customElements.get("wcs-pointer-drag")).toBeDefined();
  });
});
