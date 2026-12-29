// @vitest-environment node
/**
 * page.test.ts — `@wcstack/state/string`（docs/server-lite-design.md）: DOM の無い環境でページを HTML に描く。
 * 出力がサーバーの DOM と同じことは packages/server/__tests__/string.compare.test.ts が確かめる。ここは、その出力を
 * 固定し、描けないものを理由と場所を付けて断ることと、状態の側の動き（失敗、フック、描き直し）を確かめる。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { compilePage, drawPage, UnsupportedPageError } from "../../src/string";
import * as view from "../../src/dom/view";
import { compile, DOM_DIFFERS, draw, PAGES, parse, parseContent, type Renderer } from "./pages";
// @ts-ignore — a plain ES module next to build.mjs
import { MANGLE_PROPS } from "../../mangle.mjs";
// @ts-ignore — the second minifier pass build.mjs runs
import { terse } from "../../minify.mjs";

let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const S = `<wcs-state enable-ssr json="{}"></wcs-state>`;
const reasons = (html: string) => compile(html).reasons.map((r) => r.message);
/** The page around the state's own markup. */
const body = (html: string): string => html.slice(html.indexOf("</wcs-ssr>") + "</wcs-ssr>".length).replace(/^<wcs-state[^>]*>.*?<\/wcs-state>/s, "");
const drawBody = async (state: Record<string, any>, html: string): Promise<string> => body(await drawPage(compile(S + html), state));

describe("ページの出力", () => {
  it.each([["空", ""], ["空白", " \n "]])("中身が%sのテンプレートは、空のテキストの印を書く", async (_name, empty) => {
    const html = await draw({ state: { on: true, rows: [1, 2] }, html: `<template data-wcs="if: on">${empty}</template><ul><template data-wcs="for: rows">${empty}</template></ul>` });
    expect(html).toContain("<!--wcs-[:0--><!--wcs-e--><!--wcs-]--><ul>");
    expect(html).toContain("<!--wcs-[--><!--wcs-|--><!--wcs-e--><!--wcs-|--><!--wcs-e--><!--wcs-]--></ul>");
  });

  it.each([...PAGES, ...DOM_DIFFERS])("$name", async (page) => {
    expect((await draw(page)).replace(/(<wcs-ssr version=")[^"]+/, "$1V")).toMatchSnapshot();
  });
});

describe("配布物と同じ作りのバンドル（名前の短縮と terser）", () => {
  let built: Renderer;
  beforeAll(async () => {
    const dir = resolve(__dirname, "../../node_modules/.cache/state-next");
    mkdirSync(dir, { recursive: true });
    const outfile = resolve(dir, "string.bundle.mjs");
    await build({
      entryPoints: [resolve(__dirname, "../../src/string.ts")], bundle: true, minify: true, format: "esm",
      target: "es2022", outfile, legalComments: "none", mangleProps: MANGLE_PROPS, logLevel: "error",
    });
    await terse(outfile);
    built = await import(/* @vite-ignore */ `${pathToFileURL(outfile).href}?t=${Date.now()}`);
  });

  it("どのページも、ソースと同じ HTML になる", async () => {
    for (const page of [...PAGES, ...DOM_DIFFERS]) expect(await draw(page, built), page.name).toBe(await draw(page));
  });

  it("理由と場所、状態の動きも同じ", async () => {
    const html = `${S}\n <p data-wcs="accessKey: a"></p><p data-wcs="title"></p>`;
    expect(built.compilePage(parse(html), parseContent).reasons).toEqual(compile(html).reasons);
    const page = built.compilePage(parse(`${S}{{ total }}{{ $1.x }}{{ late }}`), parseContent);
    const state = (): Record<string, any> => ({ l: [1, 2], late: "", get total() { return (this as any).$getAll("l.*").length; }, async $connectedCallback() { (this as any).late = await "ok"; } });
    expect(await built.drawPage(page, state())).toBe(await drawPage(compile(`${S}{{ total }}{{ $1.x }}{{ late }}`), state()));
  });
});

describe("描けないページは、理由と場所を言う", () => {
  it.each([
    // the state's element
    [`<p></p>`, "no <wcs-state> in the page"],
    [`<wcs-state json="{}"></wcs-state>`, "a <wcs-state> without enable-ssr (an empty one)"],
    [`<wcs-state enable-ssr="markup-1" json="{}"></wcs-state>`, "a <wcs-state> without enable-ssr (an empty one)"],
    [`<wcs-state enable-ssr></wcs-state>`, "a <wcs-state> with no state= / src= / json= and no inline module"],
    [`<wcs-state enable-ssr state="x"></wcs-state>`, `state="x" names no <script type="application/json"> of the page`],
    [S + S, "a second <wcs-state>"],
    [`<wcs-state mount="a" json="{}"></wcs-state>`, "no <wcs-state> in the page"],
    [`${S}<wcs-state mount="a" state="x"></wcs-state>`, `state="x" names no <script type="application/json"> of the page`],
    [`${S}<template data-wcs="if: a"><wcs-state mount="a" json="{}"></wcs-state></template>`, "a <wcs-state> in a for: / if: template"],
    [`${S}<wcs-state bind-component="a" mount="b"></wcs-state>`, "a <wcs-state> with bind-component= (a component's state)"],
    [`${S}<template data-wcs="if: a"><wcs-state enable-ssr json="{}"></wcs-state></template>`, "a <wcs-state> in a for: / if: template"],
    [`${S}<noscript></noscript><div data-wcs-ignore><wcs-state></wcs-state></div>`, "a <wcs-state> where no binding is read"],
    // what needs a DOM
    [`${S}<x-a data-wc-definition></x-a>`, "a component's definition (data-wc-definition)"],
    [`${S}<wcs-ssr></wcs-ssr>`, "a <wcs-ssr> in the page: it was rendered already"],
    // templates
    [`${S}<template id="t" data-wcs="for: a"></template>`, "an id on a for: / if: template"],
    [`${S}<svg><template data-wcs="for: a"></template></svg>`, "a <template> in an <svg>"],
    [`${S}<template data-wcs="title: a"></template>`, "a binding on a <template>"],
    // elements and members
    [`${S}<p data-wcs="accessKey: a"></p>`, `the property "accessKey" of <p>`],
    [`${S}<svg><path data-wcs="title: a"></path></svg>`, `the property "title" of <path>`],
    [`${S}<input type="file" data-wcs="value: a">`, `the property "value" of <input>`],
    [`${S}<input type="date" data-wcs="valueAsNumber: a">`, `the property "valueAsNumber" of <input>`],
    [`${S}<p data-wcs="...: a"></p>`, null],
    [`${S}<p data-wcs="style.cssText: a"></p>`, `"style.cssText:"`],
    [`${S}<p style="}" data-wcs="style.color: a"></p>`, "a style attribute that does not read as declarations, with a bound style"],
    [`${S}<p data-wcs="attr.data-wcs: a"></p>`, "a bound data-wcs"],
    [`${S}<p data-wcs="attr.a=b: a"></p>`, `the attribute name "a=b"`],
    [`${S}<title data-wcs="html: a"></title>`, "the HTML of a <title>"],
    [`${S}<noscript data-wcs="html: a"></noscript>`, "the HTML of a <noscript>"],
    [`${S}<template data-wcs="if: a"><script data-wcs="textContent: a"></script></template>`, "a binding on a <script>"],
    [`${S}<template data-wcs="if: a"><style>{{ a }}</style></template>`, "{{ }} in a <style>"],
    [`${S}<p data-wcs="title#init=element: a"></p>`, "#init=element"],
    // forms
    [`${S}<textarea data-wcs="value: a">{{ a }}</textarea>`, "a <textarea> with a bound value and a {{ }} in it"],
    [`${S}<input data-wcs="type: a; value: a">`, "a bound type of an <input> whose value or checkedness is bound"],
    [`${S}<input data-wcs="attr.type: a; checkbox: a">`, "a bound type of an <input> whose value or checkedness is bound"],
    [`${S}<select data-wcs="value: a; html: a"></select>`, "a <select> whose content and value are both bound"],
    [`${S}<select data-wcs="value: a; attr.multiple: a"></select>`, "a bound multiple or size of a <select>"],
    [`${S}<select multiple data-wcs="value: a"></select>`, "the bound value of a <select multiple>"],
    [`${S}<select data-wcs="value#init=none: a"><option>a</select>`, "#init=none"],
    [`${S}<template data-wcs="if: a"><select data-wcs="value: a"><option>{{ a }}</option></select></template>`, "a bound value of a <select> whose own <option>s are bound, in a for: / if: template"],
    // mistakes: the engine's own words
    [`${S}<p data-wcs="title"></p>`, null],
    [`${S}<p data-wcs="title: a|nofilter"></p>`, null],
    [`${S}{{ a b|x( }}`, null],
    [`${S}<!--@@: a|nofilter-->`, null],
    [`${S}<template data-wcs="else:"></template>`, null],
    [`${S}<template data-wcs="if: a"><p data-wcs="outerHTML: a"></p></template>`, null],
  ] as [string, string | null][])("%s", (html, message) => {
    const page = compile(html);
    expect(page.reasons).toHaveLength(1);
    if (message !== null) expect(page.reasons[0].message).toBe(message);
    expect(page.reasons[0]).toMatchObject(message === "no <wcs-state> in the page" ? { line: null, column: null } : { line: 1, column: expect.any(Number) });
  });

  it("shadowrootmode を断る", () => {
    // (parse5 は、断片の中では普通の template にする)
    expect(reasons(`${S}<div><template shadowrootmode="open"></template></div>`)).toEqual(["a shadow root in the markup (shadowrootmode)"]);
  });

  it("すべての理由を集め、それぞれの場所を付ける", async () => {
    const page = compile(`${S}\n<p data-wcs="accessKey: a"></p>\n  <template data-wcs="for: a"><i>\n<b data-wcs="accessKey: a"></b></i></template>`);
    expect(page.reasons).toEqual([
      { message: `the property "accessKey" of <p>`, line: 2, column: 1 },
      { message: `the property "accessKey" of <b>`, line: 4, column: 1 },
    ]);
    const failed = await drawPage(page, {}).catch((e) => e);
    expect(failed).toBeInstanceOf(UnsupportedPageError);
    expect(failed).toMatchObject({ name: "UnsupportedPageError", code: "wcs/ssr-unsupported", reasons: page.reasons });
    expect(failed.message).toBe(`The page cannot be drawn without a DOM: the property "accessKey" of <p> (line 2, column 1); the property "accessKey" of <b> (line 4, column 1)`);
  });

  it("場所の無い木では、場所は null", () => {
    const root = parse(`${S}<p data-wcs="accessKey: a"></p>`);
    root.childNodes![1].sourceCodeLocation = null;
    expect(compilePage(root, parseContent).reasons[0]).toMatchObject({ line: null, column: null });
  });

  it("状態の宣言のうち、描き方を変えるもの・描いた後に動くものを断る", async () => {
    const failed = await drawPage(compile(S), { $behavior: { enableMustache: false }, $renderedCallback() {} }).catch((e) => e);
    expect(failed.reasons).toEqual([{ message: "the state's $behavior", line: null, column: null }, { message: "the state's $renderedCallback", line: null, column: null }]);
    expect(failed.message).toContain("the state's $behavior; the state's $renderedCallback");
    await expect(drawPage(compile(S), { $features: [] })).rejects.toThrow("$features");
  });

  it("$behavior: ページの読み方と同じ値なら描く", async () => {
    expect(body(await drawPage(compile(`${S}{{ a }}`, false), { $behavior: { enableMustache: false }, a: 1 }))).toBe("{{ a }}");
    await expect(drawPage(compile(S, false), {})).rejects.toThrow("the state's $behavior");
    await expect(drawPage(compile(S), { $behavior: { x: true } })).rejects.toThrow("x");
  });

  it("状態がオブジェクトでなければ、エンジンの例外", async () => {
    for (const state of [null, [], 1]) await expect(drawPage(compile(S), state as never)).rejects.toThrow();
  });

  it("dom/view.ts の束縛の種類は、どれも描くか断る（増えたら、ここと page.ts に書く）", () => {
    // (K_TEXT は textSpec、K_FOR と K_IF は directive、K_CUSTOM は定義済みの要素だけ、ほかは page.ts の bind。ここに無い種類は、bind の default が断る)
    const known = ["K_ATTR", "K_CHECKBOX", "K_CLASS", "K_COMMAND", "K_CUSTOM", "K_EVENT", "K_EVTTOKEN", "K_FOR", "K_HTML", "K_IF", "K_PROP", "K_RADIO", "K_SPREAD", "K_STYLE", "K_TEXT"];
    expect(Object.keys(view).filter((k) => /^K_/.test(k)).sort()).toEqual(known);
  });
});

describe("状態の読み場所", () => {
  const source = (html: string) => compile(html).source;
  it("state= の script、src、json、inline の順", () => {
    expect(source(`<wcs-state enable-ssr state="s" src="/a.js"></wcs-state><script id="s" type="application/json">{"a":1}</script>`)).toEqual({ json: `{"a":1}`, src: null, inline: null, at: null });
    expect(source(`<wcs-state enable-ssr state="s"></wcs-state><div><script id="s" type="application/json"></script></div>`).json).toBe("{}");
    expect(source(`<wcs-state enable-ssr src="/a.js" json="{}"></wcs-state>`)).toEqual({ json: null, src: "/a.js", inline: null, at: null });
    expect(source(`<wcs-state enable-ssr json="[]"><script type="module">x</script></wcs-state>`)).toEqual({ json: "[]", src: null, inline: null, at: null });
    expect(source(`<wcs-state enable-ssr><script>no</script><script type="module">export default {}</script></wcs-state>`)).toEqual({ json: null, src: null, inline: "export default {}", at: { line: 1, column: 64 } });
    expect(source(`<wcs-state enable-ssr><script type="module"></script></wcs-state>`)).toMatchObject({ inline: "", at: null });
  });
});

describe("状態の動き", () => {
  it("$connectedCallback を待ち、そのすぐ後の書き込みまで入れる", async () => {
    const html = await drawBody({
      a: 0, l: [] as number[],
      async $connectedCallback() {
        const s = this as any;
        s.a = await Promise.resolve(1);
        s.l = [1, 2];
        void Promise.resolve().then(() => { s.a++; });
      },
    }, `{{ a }}<template data-wcs="for: l"><i>{{ . }}</i></template>`);
    expect(html).toContain("-->2<!--wcs-/t-->");
    expect(html).toContain("<i>1</i><!--wcs-|--><i>2</i>");
    expect(error).not.toHaveBeenCalled();
  });

  it("$connectedCallback の失敗は、描画の失敗（サーバーの DOM と同じ）", async () => {
    await expect(drawBody({ a: 1, async $connectedCallback() { throw new Error("no"); } }, `{{ a }}`)).rejects.toThrow("no");
  });

  it("$watch と $stream と $afterRender は動かない", async () => {
    const ran = vi.fn();
    await drawBody({
      a: 1, $watch: { a: ran }, $stream: { s: { source: ran } },
      $connectedCallback() { (this as any).$afterRender(ran); (this as any).a = 2; },
    }, `{{ a }}`);
    expect(ran).not.toHaveBeenCalled();
  });

  it("失敗した束縛は $errorCallback に渡り、それが書いた値で描き直す", async () => {
    const seen: string[] = [];
    const html = await drawBody({
      failed: false,
      get bad() { throw new Error("no"); },
      $errorCallback(_e: unknown, info: any) { seen.push(info?.path ?? ""); (this as any).failed = true; },
    }, `<p data-wcs="title: bad; hidden: failed">{{ bad }}</p>`);
    expect(html).toContain(`<p data-wcs="title: bad; hidden: failed" hidden="">`);
    expect(seen.length).toBeGreaterThan(0);
  });

  it("失敗だけなら 1 度描いて知らせる", async () => {
    let reads = 0;
    await drawBody({ get bad() { reads++; throw new Error("no"); } }, `{{ bad }}`);
    expect(reads).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("同じページを、状態を替えて何度でも・同時に描ける", async () => {
    const page = compile(`${S}<template data-wcs="for: l"><i>{{ . }}</i></template>`);
    const wait = (l: number[]) => ({ l: [] as number[], async $connectedCallback() { await new Promise((r) => setTimeout(r, 5)); (this as any).l = l; } });
    const all = await Promise.all([wait([1]), wait([2, 3]), wait([])].map((s) => drawPage(page, s)));
    expect(all.map((h) => (h.match(/<i>\d<\/i>/g) ?? []).join(""))).toEqual(["<i>1</i>", "<i>2</i><i>3</i>", ""]);
  });

  it("状態の JSON は、script を閉じない", async () => {
    const html = await drawPage(compile(S), { a: "</script>" });
    expect(html).toContain("\\u003c/script\\u003e");
  });
});

describe("volume", () => {
  const V = `<wcs-state mount="v" json="{}"></wcs-state>`;
  it("getter・メソッド・$connectedCallback の this は、mount のパスから", async () => {
    const page = compile(`${S}${V}{{ v.total }}{{ sum }}<template data-wcs="for: v.items"><i>{{ .up }}</i></template>`);
    const v = {
      items: [] as string[],
      get total() { return this.items.length; },
      get "items.*.up"() { return String((this as any)["items.*"]).toUpperCase(); },
      load(l: string[]) { this.items = l; },
      async $connectedCallback() { await new Promise((r) => setTimeout(r, 5)); this.load(["a", "b"]); },
    };
    const html = body(await drawPage(page, { get sum(): number { return (this as any)["v.items"].length + 1; } }, { volumes: [{ state: v }] }));
    expect(html).toContain("-->2<!--wcs-/t-->");
    expect(html).toContain("-->3<!--wcs-/t-->");
    expect(html.replace(/<!--.*?-->/gs, "")).toContain("<i>A</i><i>B</i>");
    expect(error).not.toHaveBeenCalled();
  });
  it("読めなかったものは、どれかを言って、それ抜きで描く", async () => {
    const html = body(await drawPage(compile(`${S}<wcs-state mount="v" src="/v.js"></wcs-state>{{ a }}`), { a: 1 }, { volumes: [{ error: new Error("gone") }] }));
    expect(html).toContain("-->1<!--");
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain("mount");
    expect(String(error.mock.calls[0][1])).toContain("gone");
  });
  it("volume を置いた値を上書きするルートの書き込みは、エラー（クライアントと同じ）", async () => {
    await expect(drawPage(compile(`${S}<wcs-state mount="a.b" json="{}"></wcs-state>`), { $connectedCallback() { (this as any).a = {}; } }, { volumes: [{ state: {} }] })).rejects.toThrow(`would replace the volume grafted at "a.b"`);
  });
});

describe("端の場合", () => {
  it("$afterRender を取っても、何も起きない", async () => {
    const ran = vi.fn();
    const page = { a: 1, $connectedCallback() { (this as any).$afterRender(ran); } };
    expect(await drawBody(page, "{{ a }}{{ a }}")).toContain("-->1<!--");
    expect(ran).not.toHaveBeenCalled();
  });
  it("テーブルの空白は、テンプレートの中では消え、ページでは残る", async () => {
    const html = await drawBody({ a: 1 }, `<template data-wcs="if: a"><div data-wcs-ignore><table> <tbody> <tr> <td> x</td></tr></tbody></table></div></template>`);
    expect(html).toContain("<table><tbody><tr><td> x</td></tr></tbody></table>");
  });
  it("undefined は、どの書き方でも要素のものを残す", async () => {
    const html = await drawBody({ o: {} }, `<textarea data-wcs="value: o.x">k</textarea><input type="number" value="3" data-wcs="valueAsNumber: o.x"><select data-wcs="value: o.x"><option>a<option selected>b</select>`);
    expect(html).toContain(`>k</textarea>`);
    expect(html).toContain(`value="3"`);
    expect(html).toContain(`<option selected="">b</option>`);
  });
  it("select の値が失敗したら、選択はページの書いたまま", async () => {
    const html = await drawBody({ get bad() { throw new Error("no"); } }, `<select data-wcs="value: bad"><option>a<option selected>b</select>`);
    expect(html).toContain(`<option selected="">b</option>`);
    expect(error).toHaveBeenCalled();
  });
  it("size のある select は、何も選ばない", async () => {
    const html = await drawBody({ v: "zz", l: ["a"] }, `<select size="3"><template data-wcs="for: l"><option>{{ . }}</option></template></select><select size="3" data-wcs="value: v"><option>a</select>`);
    expect(html).not.toContain("selected");
  });
  it("select の中身を html で書く", async () => {
    expect(await drawBody({ h: "<option>a<option>b" }, `<select data-wcs="html: h"></select>`)).toContain("<option>a</option><option>b</option>");
  });
  it("要素のプロパティのうち、HTML に出ないもの", async () => {
    expect(await drawBody({ a: true }, `<input type="checkbox" data-wcs="indeterminate: a">`)).toBe(`<input type="checkbox" data-wcs="indeterminate: a">`);
  });
  it("数の属性: 数でないものは 0、整数にする", async () => {
    const html = await drawBody({ s: "x", n: 2.7 }, `<img data-wcs="width: s; height: n"><p data-wcs="tabIndex: n"></p>`);
    expect(html).toContain(`width="0" height="2"`);
    expect(html).toContain(`tabindex="2"`);
  });
  it("束縛の無い select と、属性だけを束縛した select", async () => {
    const plain = `<select><option>a</option><optgroup label="g"><option selected="">b</option></optgroup></select>`;
    expect(await drawBody({}, plain)).toBe(plain);
    expect(await drawBody({ t: "x" }, `<select data-wcs="title: t; value: t; onchange: go"><option>x</option></select>`)).toBe(`<select data-wcs="title: t; value: t; onchange: go" title="x"><option>x</option></select>`);
  });
  it("読まないところの select も、選択を 1 つにする", async () => {
    expect(await drawBody({}, `<div data-wcs-ignore><select><option selected>a<option selected>b</select><select multiple><option selected>a<option selected>b</select></div>`))
      .toBe(`<div data-wcs-ignore=""><select><option>a</option><option selected="">b</option></select><select multiple=""><option selected="">a</option><option selected="">b</option></select></div>`);
  });
  it("空要素の data-wcs-ignore", async () => {
    expect(await drawBody({ a: 1 }, `<input data-wcs-ignore data-wcs="value: a">`)).toBe(`<input data-wcs-ignore="" data-wcs="value: a">`);
  });
  it("if の連なりは、ほかのテンプレート・要素・文字で終わる", async () => {
    const html = await drawBody({ a: 0, l: [1] }, `<template data-wcs="if: a">1</template><template data-wcs="for: l">2</template><template data-wcs="if: a">3</template><b></b><template data-wcs="if: a">4</template>x<template data-wcs="if: a">5</template><template></template>`);
    expect(html).toContain("<!--wcs-|-->2");
    expect(html).not.toMatch(/[1345]</);
  });
  it("プロパティが今の属性と同じなら書かない", async () => {
    const markup = `<p title="x" hidden="" tabindex="3" data-wcs="title: x; hidden: t; tabIndex: n"></p><p data-wcs="title: e; hidden: f"></p>`;
    expect(await drawBody({ x: "x", t: true, f: false, n: 3, e: "" }, markup)).toBe(markup);
  });
  it("range に数でないもの", async () => {
    expect(await drawBody({ s: "x" }, `<input type="range" data-wcs="valueAsNumber: s">`)).toContain(`value="50"`);
  });
});
