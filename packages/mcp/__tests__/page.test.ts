import { bodyOf } from "../src/page";

describe("bodyOf", () => {
  it("文書全体から body の中身を切り出す", () => {
    const text = `<!DOCTYPE html>\n<html>\n<head><script src="x.js"></script></head>\n<body class="page">\n  <p>hi</p>\n</body>\n</html>\n`;
    expect(bodyOf(text)).toBe("\n  <p>hi</p>\n");
  });

  it("body タグのない断片はそのまま返す", () => {
    const text = `<wcs-state json='{"n":1}'></wcs-state><p data-wcs="textContent: n"></p>`;
    expect(bodyOf(text)).toBe(text);
  });

  it("閉じタグのない body は末尾までを返す", () => {
    expect(bodyOf("<html><BODY><p>open</p>")).toBe("<p>open</p>");
  });

  it("table 内の template を動かさない(パースし直さない)", () => {
    const inner = `<table><tbody><template data-wcs="for: rows"><tr><td></td></tr></template></tbody></table>`;
    expect(bodyOf(`<body>${inner}</body>`)).toBe(inner);
  });

  it("大文字・属性・空白つきの閉じタグも扱う", () => {
    expect(bodyOf(`<BODY data-x="1">a</BODY >`)).toBe("a");
  });
});
