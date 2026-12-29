/**
 * The pages both renderers draw: `__tests__/string/page.test.ts` holds what `@wcstack/state/string` gives for each, and
 * `packages/server/__tests__/string.compare.test.ts` that the server's DOM gives the same.
 */
import { parseFragment } from "parse5";
import { compilePage, drawPage, UnsupportedPageError, type CompiledPage, type ParsedNode } from "../../src/string";

export interface Page {
  name: string;
  state: Record<string, any>;
  html: string;
}

export const parse = (html: string): ParsedNode => parseFragment(html, { sourceCodeLocationInfo: true }) as unknown as ParsedNode;
export const parseContent = (context: ParsedNode, html: string): ParsedNode => parseFragment(context as never, html, {}) as unknown as ParsedNode;
export const compile = (html: string, mustache?: boolean): CompiledPage => compilePage(parse(html), parseContent, [], mustache);
/** What a build of the entry gives (a bundle of it is compared with the source). */
export type Renderer = Pick<typeof import("../../src/string"), "compilePage" | "drawPage" | "UnsupportedPageError">;

const attribute = (json: string): string => json.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
/** The page with its state in `json=`. */
export const withState = ({ state, html }: Pick<Page, "state" | "html">): string =>
  `<wcs-state enable-ssr json="${attribute(JSON.stringify(state))}"></wcs-state>${html}`;

export const draw = async (page: Pick<Page, "state" | "html">, r: Renderer = { compilePage, drawPage, UnsupportedPageError }): Promise<string> => {
  const compiled = r.compilePage(parse(withState(page)), parseContent, [], page.state.$behavior?.enableMustache);
  return r.drawPage(compiled, JSON.parse(compiled.source.json ?? "{}"), { volumes: compiled.volumes.map((v) => ({ state: JSON.parse(v.json!) })) });
};

const p = (name: string, state: Record<string, any>, html: string): Page => ({ name, state, html });
const items = [{ t: "a", n: 1, on: true }, { t: "<b>&\u00a0", n: 0, on: false }, { t: "", n: null, on: true }];

export const PAGES: Page[] = [
  p("ページのテキスト: 前後の文字・空・null・数・特殊文字", { a: "x", e: "", z: null, n: 0, s: "<i>&\u00a0\"" }, "<p>1{{ a }}2{{ e }}{{ z }}{{ n }}</p>{{ s }}<div>  {{ a|upper }}  </div>"),
  p("行のテキスト: 隣り合うテキスト・空", { items }, `<ul><template data-wcs="for: items"><li>{{ .t }}{{ .n }} - {{ .t }}</li> {{ .t }}{{ .n }}</template></ul>`),
  p("コメントの束縛", { a: "r" }, `<!--@@: a--><ul><!-- @@wcs-text: a|upper --></ul><!--plain--><template data-wcs="if: a">x<!--@@: a-->y<!--c--></template>`),
  p("textarea と title の {{ }}", { a: "<x>" }, `<textarea>1{{ a }}2{{  a|upper }}</textarea><title>t{{ a }}</title><template data-wcs="if: a"><textarea>1{{ a }}</textarea></template>`),
  p("入れ子の for と添字", { r: [{ c: [1, 2] }, { c: [] }, { c: [3] }] }, `<table><tbody><template data-wcs="for: r"><tr>\n  <template data-wcs="for: .c"><td data-wcs="attr.data-i: $2; textContent: .">\n</td></template>\n  <th>{{ $1 }}{{ r.*.c.length }}</th></tr></template></tbody></table>`),
  p("for の行の直下に for と if", { r: [{ c: [1], k: 1 }, { c: [2, 3], k: 0 }] }, `<template data-wcs="for: r"><template data-wcs="for: .c"><i>{{ . }}</i></template><template data-wcs="if: .k"><b></b>t</template></template>`),
  p("if の連なり: 間の空白とコメント", { n: 2 }, `<template data-wcs="if: n|eq(1)">1</template>\n <!--c--> <template data-wcs="elseif: n|eq(2)"><p>2</p></template>\n<template data-wcs="else:">3</template> after`),
  p("if の連なり: else と、どれでもない", { n: 0 }, `<template data-wcs="if: n">1</template><template data-wcs="else:"><p>{{ n }}</p></template><template data-wcs="if: n">1</template><template data-wcs="elseif: n">1</template>`),
  p("ブロックの中の if の連なり", { r: [{ n: 0 }, { n: 1 }, { n: 2 }] }, `<template data-wcs="for: r"><div> <template data-wcs="if: .n|eq(1)">one</template> <!--k--> <template data-wcs="elseif: .n"><b>two</b></template><template data-wcs="else:">zero</template> end</div></template>`),
  p("class.", { t: true, f: false, z: null }, `<p data-wcs="class.a: t; class.b: f; class.c: z"></p><p class="b x" data-wcs="class.a: t; class.b: f; class.x: t"></p><p class="b" data-wcs="class.b: f"></p>`),
  p("class. に真偽値でないもの", { n: 1 }, `<p class="k" data-wcs="class.a: n; title: n"></p>`),
  p("attr.", { a: "x\"<&", z: null, n: 0, t: true }, `<p data-x="old" data-y="old" data-wcs="attr.data-x: a; attr.data-y: z; attr.ARIA-label: n; attr.title: t"></p><svg><path d="M0" data-wcs="attr.d: a; attr.viewBox: n"/></svg>`),
  p("style.", { c: "red", w: "5px", z: null, u: 'url("a;b.png")', v: "1" }, `<p data-wcs="style.color: c; style.backgroundColor: c; style.width: w; style.height: z"></p><p style="color: blue; width: 1px" data-wcs="style.color: c; style.width: z"></p><p style="color:blue" data-wcs="style.color: z"></p><p data-wcs="style.background-image: u; style.--gap: v"></p>`),
  p("style. の、宣言の外に出る値は書かない", { a: "red; width: 1px", b: "red !important", c: "url(", d: "\"", e: "}" }, `<p data-wcs="style.color: a"></p><p style="color: blue;" data-wcs="style.color: b"></p><p data-wcs="style.background: c"></p><p data-wcs="style.color: d"></p><p data-wcs="style.color: e"></p>`),
  p("textContent / innerText / html", { a: "x\n<b>&", h: "<b>1</b>&amp;<i>", z: null, n: 0 }, `<p data-wcs="textContent: a">old {{ no }}</p><p data-wcs="innerText: a"></p><p data-wcs="text: n"></p><p data-wcs="textContent: z">old</p><div data-wcs="html: h">old</div><div data-wcs="innerHTML: h"></div><div data-wcs="html: z">x</div><p data-wcs="html: a"></p>`),
  p("html の中のフォームと表", { h: `<table><tr><td>1</table><input value="a" checked><select><option selected>a<option selected>b</select>` }, `<div data-wcs="html: h"></div>`),
  p("input の value", { a: "x", e: "", z: null, n: 5 }, `<input data-wcs="value: a"><input value="d" data-wcs="value: a"><input value="d" data-wcs="value: e"><input value="d" data-wcs="value: z"><input data-wcs="value: z"><input type="number" value="5.0" data-wcs="value: n"><input type="number" data-wcs="value: a"><input type="hidden" data-wcs="value: n"><input type="password" data-wcs="value: a"><input type="submit" data-wcs="value: a"><input type="checkbox" data-wcs="value: a"><input type="hidden" data-wcs="value: z">`),
  p("input の value: 型が受け取らない値", { a: "x", d: "2026-01-02", c: "#ff0000", t: "10:20", m: "2026-01" }, `<input type="date" data-wcs="value: d"><input type="date" data-wcs="value: a"><input type="color" data-wcs="value: c"><input type="color" data-wcs="value: a"><input type="time" data-wcs="value: t"><input type="month" data-wcs="value: m"><input type="range" data-wcs="value: a"><input data-wcs="value: d">`),
  p("valueAsNumber", { n: 1.5, z: null, s: "x" }, `<input type="number" data-wcs="valueAsNumber: n"><input type="number" data-wcs="valueAsNumber: z"><input type="number" value="3" data-wcs="valueAsNumber: s"><input type="range" data-wcs="valueAsNumber: n"><input data-wcs="valueAsNumber: n">`),
  p("checked", { t: true, f: false }, `<input type="checkbox" data-wcs="checked: t"><input type="checkbox" checked data-wcs="checked: f"><input type="radio" checked data-wcs="checked: t"><input data-wcs="checked: t">`),
  p("radio / checkbox", { v: "b", l: ["1", "3"], o: ["a", "b"], n: 2 }, `<input type="radio" value="a" data-wcs="radio: v"><input type="radio" value="b" data-wcs="radio: v"><input type="checkbox" value="1" data-wcs="checkbox: l"><input type="checkbox" value="2" checked data-wcs="checkbox: l"><input type="checkbox" data-wcs="checkbox: v"><template data-wcs="for: o"><input type="radio" name="g" data-wcs="radio: v; attr.value: ."></template><input type="radio" value="2" data-wcs="radio|number: n">`),
  p("textarea の value", { a: "<x>", e: "", m: "a{{b", z: null }, `<textarea data-wcs="value: a">old</textarea><textarea data-wcs="value: e">old</textarea><textarea data-wcs="value: m">old</textarea><textarea data-wcs="textContent: a"></textarea>`),
  p("select の value", { v: "b", q: "zz", z: null }, `<select data-wcs="value: v"><option value="a">A<option value="b">B</select><select data-wcs="value: q"><option selected>a<option>b</select><select data-wcs="value: v"><option disabled>a<option> b\n </select><select data-wcs="value: v"><option selected>a<option>b</select><select data-wcs="value: v"><option>b<option>a</select><select data-wcs="value: z"><option>b</select>`),
  p("select の selectedIndex", { n: 1, m: 9 }, `<select data-wcs="selectedIndex: n"><option>b<option>a</select><select data-wcs="selectedIndex: m"><option selected>b<option>a</select>`),
  p("option を for で作る select", { v: "b", o: ["a", "b"], g: [{ l: "x", o: ["a"] }, { l: "y", o: ["b", "c"] }] }, `<select data-wcs="value: v"><option value="">-</option><template data-wcs="for: o"><option data-wcs="textContent: ."></option></template></select><select data-wcs="value: v"><template data-wcs="for: g"><optgroup data-wcs="label: .l"><template data-wcs="for: .o"><option data-wcs="value: .">*{{ . }}</option></template></optgroup></template></select><select><template data-wcs="for: o"><option>{{ . }}</option></template><option>last</option></select>`),
  p("行の中の select", { r: [{ v: "b", o: ["a", "b"] }, { v: "2", o: [] }] }, `<template data-wcs="for: r"><select data-wcs="value: .v"><option>1</option> <option>2</option><template data-wcs="for: .o"><option>{{ . }}</option></template></select></template>`),
  p("attr.selected と、束縛の無い select", { o: [{ s: 1 }, { s: null }, { s: 1 }], v: true }, `<select><template data-wcs="for: o"><option data-wcs="attr.selected: .s">x</option></template></select><select><option selected>b<option selected>a</select><select multiple><option selected>b<option selected>a</select><select><option>a<option data-wcs="disabled: v">b</select>`),
  p("undefined は、要素の値を残す", { o: {} }, `<p title="k" hidden data-wcs="title: o.x; hidden: o.x"></p><input value="k" data-wcs="value: o.x"><p data-wcs="textContent: o.x">k</p><p data-k="1" data-wcs="attr.data-k: o.x"></p><input type="checkbox" checked data-wcs="checked: o.x">`),
  p("progress と meter", { n: 0.5, m: 10, z: 0, s: "x" }, `<progress data-wcs="value: n"></progress><progress data-wcs="max: m; value: n"></progress><progress data-wcs="value: z"></progress><progress data-wcs="value: s"></progress><meter data-wcs="min: z; max: m; low: n; value: n"></meter>`),
  p("カスタム要素: 名前空間と html だけを書く", { a: "x", c: "red", t: true, h: "<b>1</b>" }, `<x-a data-wcs="value: a; class.on: t; attr.data-a: a; style.color: c">{{ a }}<p data-wcs="textContent: a"></p></x-a><x-a data-wcs="textContent: a">{{ a }}</x-a><x-a data-wcs="html: h">{{ a }}</x-a><x-a data-wcs="...: a; command.go: $command.b; eventToken.x: y"></x-a>`),
  p("イベントとコマンド", { a: 1 }, `<button data-wcs="onclick: go; onclick#delegate: go; onclick: $command.x" onclick="1">x</button>`),
  p("読まないところ: data-wcs-ignore / noscript / iframe / script / style / template", { a: "x" }, `<div data-wcs-ignore data-wcs="title: a">{{ a }}<p data-wcs="title: a"></p></div><noscript>{{ a }}</noscript><iframe>{{ a }}</iframe><script>"{{ a }}" < 1</script><style>a>b{}</style><template><p>{{ a }}</p></template><template data-wcs="if: a"><div data-wcs-ignore>{{ a }} <table> <tr> <td>1</table></div><template><i> {{ a }} </i></template></template>`),
  p("outerHTML はクライアントに任せる", { a: "<b>" }, `<p data-wcs="outerHTML: a; title: a">{{ a }}</p>`),
  p("script-guard: javascript: の URL は書かない", { u: " javascript:alert(1)", v: "/ok" }, `<a data-wcs="href: u">1</a><a href="/old" data-wcs="href: u">1</a><a data-wcs="href: v">2</a><a data-wcs="attr.href: u">3</a><a data-wcs="attr.href: v">4</a>`),
  p("srcdoc", { h: "<p>\"1\"</p>", z: null }, `<iframe data-wcs="srcdoc: h"></iframe><iframe srcdoc="x" data-wcs="srcdoc: z"></iframe><iframe data-wcs="attr.srcdoc: h"></iframe>`),
  p("属性に写すプロパティの順と上書き", { a: "x", b: "y", t: true }, `<p title="0" data-wcs="attr.title: a; title: b; className: a; class.c: t"></p><button type="button" data-wcs="type: a; disabled: t"></button><td data-wcs="colSpan: t"></td>`),
  p("svg の中", { a: "x", n: [1, 2] }, `<svg viewBox="0 0 1 1"><g>{{ a }}</g><use xlink:href="#a"></use><foreignObject><p data-wcs="attr.title: a">{{ a }}</p></foreignObject></svg>`),
  p("失敗する束縛は、ページが書いたものを残す", { a: 1 }, `<p title="k" data-wcs="title: no.x; attr.data-a: a">1{{ no.y }}2</p><b data-wcs="textContent: no">old {{ a }}</b><template data-wcs="for: none"><i></i></template><template data-wcs="if: none">1</template><template data-wcs="else:">2</template><template data-wcs="for: a"><i></i></template>`),
  p("数でない添字の経路とフィルター", { l: [3, 1, 2], d: 1234.5 }, `<p data-wcs="textContent: l.1|add(2)"></p>{{ l.length }}{{ d|locale }}{{ l|join('-') }}`),
  p("空の for", { l: [], n: null }, `<ul><template data-wcs="for: l"><li></li></template></ul><ul> <template data-wcs="for: n"><li></li></template> </ul>`),
  p("構造のテンプレートの入れ子は wcs-ssr に書いたまま残る", { l: [1] }, `<template class="k" data-wcs="for: l"> <p data-wcs="textContent: ."> {{ . }}</p> <template data-wcs="if: .">&lt; &amp;</template></template>`),
  p("select の数の value", { n: 1 }, `<select data-wcs="value: n"><option>0</option><option>1</option></select>`),
  p("select の、同じ値の option", { v: "b" }, `<select data-wcs="value: v"><option>a<option>b<option>b</select>`),
  p("textarea の null", { z: null }, `<textarea data-wcs="value: z">old</textarea>`),
  p("volume: サーバーが JSON で渡したデータ", { k: 1 }, `<script type="application/json" id="seed">{"items":[{"n":"<a>"},{"n":"b"}],"on":true}</script><wcs-state mount="page" state="seed"></wcs-state><ul><template data-wcs="for: page.items"><li data-wcs="class.on: page.on">{{ .n }}</li></template></ul>{{ page.items.length }}{{ k }}`),
  p("volume: 深い mount と、ルートの前後", { a: undefined, k: 1 }, `<wcs-state mount="a.b" json='{"v":1}'></wcs-state><div><wcs-state enable-ssr mount="a.c" json='{"v":[1,2]}'></wcs-state></div>{{ a.b.v }}<template data-wcs="for: a.c.v">{{ . }}</template>`),
  p("volume: 接ぎ木できないものは、それ抜きで描く", { a: { v: 5 } }, `<wcs-state mount="a" json='{"v":1}'></wcs-state><wcs-state mount="b" json='{"v":2}'></wcs-state><wcs-state mount="b" json='{"v":3}'></wcs-state><wcs-state mount="c.*" json='{"v":4}'></wcs-state><wcs-state mount="d" json='[1]'></wcs-state><wcs-state mount="e" data-wcs="state.k: a" json='{}'></wcs-state><wcs-state mount="f" json='{"$behavior":{}}'></wcs-state>{{ a.v }}{{ b.v }}`),
  p("$behavior: {{ }} を読まない", { $behavior: { enableMustache: false }, a: "x", l: [1], h: "{{ a }}<i>1</i>" }, `<p title="{{ a }}">{{ a }}<!--@@: a--></p><title>{{ a }}</title><textarea>{{ a }}</textarea><textarea data-wcs="value: a">{{ a }}</textarea><template data-wcs="for: l"><b>{{ a }}</b> {{ . }}<style>{{ a }}</style></template><div data-wcs="html: h"></div><select data-wcs="value: a"><option>{{ a }}<option>x</select>`),
  p("$behavior: 既定と同じ値", { $behavior: { enableMustache: true }, a: "x" }, `{{ a }}`),
  p("foreignObject の中の HTML 要素のプロパティ", { a: "x" }, `<svg><foreignObject><p data-wcs="title: a"></p></foreignObject></svg>`),
];

/**
 * Pages the server's DOM (@wcstack/happy-dom) draws otherwise than a browser's would: these are drawn as the browser's,
 * and not compared with the server's, until the fork is fixed and packages/server depends on that version. None now.
 */
export const DOM_DIFFERS: Page[] = [];
