import { bodyOf, headOf, notLoaded } from "../src/page";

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

  it("コメントやスクリプトが名指すだけの <body> では切らない", () => {
    const text = `<head><!-- the markup is in <body> below --><script>"<body>"</script><title>the <body></title></head><body><p>x</p></body>`;
    expect(bodyOf(text)).toBe("<p>x</p>");
    expect(headOf(text).markup).toBe(`<!-- the markup is in <body> below --><script>"<body>"</script><title>the &lt;body></title>`);
    // 途中の </body> という文字では終わらない
    expect(bodyOf(`<body><p>a</p><!-- </body> --><p>b</p></body></html>`)).toBe("<p>a</p><!-- </body> --><p>b</p>");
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

describe("headOf", () => {
  it("<base href> と、中身を書かれたとおりに取り出す", () => {
    expect(headOf(`<!DOCTYPE html><head><base href="/app/"><title>Shop &amp; more</title></head><body></body>`)).toEqual({ base: "/app/", markup: `<base href="/app/"><title>Shop &amp; more</title>`, imports: {}, htmlAttributes: "", bodyAttributes: "" });
    expect(headOf(`<head><base target="_top" href='/a b/'></head><body>`).base).toBe("/a b/");
    expect(headOf(`<head><base href=/x/><TITLE lang="en">T</TITLE></head><body>`)).toMatchObject({ base: "/x/", markup: `<base href=/x/><TITLE lang="en">T</title>` });
  });

  it("コメント・スクリプト・スタイルの中と、body の中のものは取らない", () => {
    const head = headOf(`<head><!-- <base href="/no/"><title>no</title> --><script>"<base href='/js/'>"</script><style>/* <title>css</title> */</style></head><body><svg><title>icon</title></svg></body>`);
    expect(head).toMatchObject({ base: null, imports: {} });
    expect(head.markup).not.toContain("icon");
    // 断片は、すべて本文
    expect(headOf(`<svg><title>icon</title></svg>`).markup).toBe("");
  });

  it("<body> タグのない文書では、はじめに並ぶ <head> のものまでを取る", () => {
    const text = `<!DOCTYPE html>\n<html lang="ja"><title>T</title><!-- <p> --><meta name="a" content="x > y"><script>if (1 > 0) "<p>";</script>\n<wcs-state></wcs-state><script>late()</script><title>no</title>`;
    expect(headOf(text)).toMatchObject({ markup: `<title>T</title><!-- <p> --><meta name="a" content="x > y"><script>if (1 > 0) "<p>";</script>`, htmlAttributes: ` lang="ja"` });
    expect(bodyOf(text)).toBe(`<wcs-state></wcs-state><script>late()</script><title>no</title>`);
    // <template> は、<head> と書いた中にあれば <head> のもの、断片なら本文のもの
    expect(bodyOf(`<head><noscript><p>on</p></noscript><template><p>t</p></template><script>x</script></head><p>a</p>`)).toBe("<p>a</p>");
    expect(bodyOf(`<template data-wcs="for: rows"></template>`)).toBe(`<template data-wcs="for: rows"></template>`);
  });

  it("<html> と <body> の属性を、書かれたとおりに取り出す", () => {
    expect(headOf(`<html lang="ja"><head></head><BODY class="a > b" data-wcs='class.dark: dark'><p></p></BODY></html>`)).toMatchObject({ htmlAttributes: ` lang="ja"`, bodyAttributes: ` class="a > b" data-wcs='class.dark: dark'` });
    // 名前の前半が同じだけの要素は、<body> ではない
    expect(headOf(`<body-map class="x"></body-map>`)).toMatchObject({ bodyAttributes: "" });
  });

  it("import map の imports を集める(JSON でないものは無視し、先のものを残す)", () => {
    const { imports } = headOf(`<head><script type="importmap">{"imports": {"a": "./a.js", "n": 1}}</script>
      <script type="importmap">{ oops }</script><script type='importmap'>{"imports": {"a": "./other.js", "lib/": "/lib/"}}</script><script type="importmap">{}</script></head><body>`);
    expect(imports).toEqual({ a: "./a.js", "lib/": "/lib/" });
  });
});
