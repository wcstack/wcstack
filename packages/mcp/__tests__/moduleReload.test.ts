import { canFollowModuleEdits, followModuleEdits, markedLike } from "../src/moduleReload";

describe("markedLike", () => {
  it("印のある親が import するファイルに、同じ印を付ける", () => {
    expect(markedLike("file:///site/state.js?wcs-mount=3", "file:///site/lib.js")).toBe("file:///site/lib.js?wcs-mount=3");
    // すでにクエリのある URL にも足す
    expect(markedLike("file:///site/state.js?wcs-mount=3", "file:///site/lib.js?v=1")).toBe("file:///site/lib.js?v=1&wcs-mount=3");
    // 古い印は新しい印に置き換える
    expect(markedLike("file:///site/state.js?wcs-mount=4", "file:///site/lib.js?wcs-mount=3")).toBe("file:///site/lib.js?wcs-mount=4");
  });

  it("印のない親、親のない import はそのまま", () => {
    expect(markedLike("file:///site/state.js", "file:///site/lib.js")).toBe("file:///site/lib.js");
    expect(markedLike(undefined, "file:///site/lib.js")).toBe("file:///site/lib.js");
  });

  it("パッケージ(node_modules)とファイル以外の URL には付けない", () => {
    expect(markedLike("file:///site/state.js?wcs-mount=3", "file:///site/node_modules/pkg/index.js")).toBe("file:///site/node_modules/pkg/index.js");
    expect(markedLike("file:///site/state.js?wcs-mount=3", "node:fs")).toBe("node:fs");
    expect(markedLike("file:///site/state.js?wcs-mount=3", "data:text/javascript,export default 1")).toBe("data:text/javascript,export default 1");
  });
});

describe("followModuleEdits", () => {
  it("登録と解除ができる(registerHooks のない Node では何もしない)", () => {
    expect(typeof canFollowModuleEdits).toBe("boolean");
    const stop = followModuleEdits();
    expect(typeof stop).toBe("function");
    expect(() => stop()).not.toThrow();
  });
});
