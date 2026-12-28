// @vitest-environment node
import { describe, expect, it } from "vitest";
import { declarations, propertyOf, withStyle } from "../../src/string/style";

describe("style 属性を文字列のまま扱う", () => {
  it("宣言に分ける: 引用符・括弧・コメントの中の ; では分けない", () => {
    expect(declarations(`Color: red; --A:1;background: url("a;b") ; x: "\\";" /* ; */;`)).toEqual([
      ["color", "red"], ["--A", "1"], ["background", `url("a;b")`], ["x", `"\\";" /* ; */`],
    ]);
    expect(declarations("a: \\;")).toEqual([["a", "\\;"]]);
    expect(declarations(" ; ")).toEqual([]);
  });
  it("閉じていないもの・宣言でないものは null", () => {
    for (const s of [`a: "x`, `a: "x\ny"`, `a: "x\\`, "a: (", "a: )", "a: /* x", "red", "a: x\\"]) expect(declarations(s), s).toBeNull();
  });
  it("プロパティの名前", () => {
    expect(["color", "backgroundColor", "Background-Color", "--Gap", "cssFloat", "webkitMask", "MozAppearance", "cssText"].map(propertyOf))
      .toEqual(["color", "background-color", "background-color", "--Gap", "float", "-webkit-mask", "-moz-appearance", null]);
  });
  it("値を書く・消す・受け取らない", () => {
    expect(withStyle(null, "color", "red")).toBe("color: red;");
    expect(withStyle("color: red; width: 1px", "color", 5)).toBe("color: 5; width: 1px;");
    expect(withStyle("color: red; width: 1px", "color", null)).toBe("width: 1px;");
    expect(withStyle("color: red", "color", "")).toBeNull();
    expect(withStyle("color:red", "width", null)).toBe("color:red");
    expect(withStyle("color: red", "color", "a; b: c")).toBe("color: red");
    expect(withStyle("}", "color", "red")).toBe("color: red;");
  });
});
