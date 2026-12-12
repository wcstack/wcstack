import { bodyOf, notLoaded } from "../src/page";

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

describe("notLoaded", () => {
  const FETCH = "@wcstack/fetch";
  const DEBOUNCE = "@wcstack/debounce";
  const load = (name: string): string => `<script type="module" src="https://esm.run/${name}/auto"></script>`;

  it("ページが名指しないパッケージを返す", () => {
    expect(notLoaded(load("@wcstack/state") + load(FETCH), [FETCH, DEBOUNCE])).toEqual([DEBOUNCE]);
    expect(notLoaded(load("@wcstack/state@4.34.0") + load("@wcstack/fetch@4.34.0"), [FETCH])).toEqual([]);
    // 名前の前半が同じだけの別のパッケージや、コメントの中は、読み込みではない
    expect(notLoaded(load("@wcstack/state") + load("@wcstack/fetch-more") + `<!-- ${load(FETCH)} -->`, [FETCH])).toEqual([FETCH]);
  });

  it("wcstack/auto は fetch も運ぶ", () => {
    expect(notLoaded(load("wcstack"), [FETCH, DEBOUNCE])).toEqual([DEBOUNCE]);
    expect(notLoaded(load("wcstack@4.34.0"), [FETCH])).toEqual([]);
  });

  it("@wcstack/state を名指さないページ(断片、バンドラの入口)は判断しない", () => {
    expect(notLoaded(`<wcs-fetch></wcs-fetch>`, [FETCH])).toEqual([]);
    expect(notLoaded(`<script type="module" src="/src/main.ts"></script>`, [FETCH])).toEqual([]);
  });
});
