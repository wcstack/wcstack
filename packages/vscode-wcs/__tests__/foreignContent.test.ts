/**
 * foreignContent.test.ts — `<svg>` / `<math>` の中に書いた HTML の要素のうち、ブラウザの HTML パーサが外へ出すもの
 * （`wcs/html-in-foreign-content`。継ぎ目アプリ org-planner）。
 *
 * `<svg><template data-wcs="for: items"><g><div>{{ .name }}</div></g></template></svg>` の `<div>` は SVG の外（ページの直下）へ
 * 出され、`{{ .name }}` は行の外で読まれて、state は別の話の文面（`[wcs/wildcard-rank] ".name" is relative…`）で初期化に
 * 失敗した。lint は書いたとおりにファイルを読むので何も言わなかった。
 */
import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument.js';
import { validateForeignContent } from '../src/service/foreignContentValidator.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../src/core/diagnostics.js';

const STATE = '<wcs-state><script type="module">export default { items: [{ name: "a" }, { name: "b" }] };</script></wcs-state>';
const found = (html: string): [string, string][] =>
  validateForeignContent(html, 'en').map((d) => [d.severity, html.slice(d.start, d.end)]);

describe('wcs/html-in-foreign-content — SVG の中の HTML の要素', () => {
  it('SVG の for テンプレートの中の <div> を、要素の名前の上で warning にすること（org-planner の再現ページの形）', () => {
    const html = `${STATE}
<svg id="ok" width="200" height="60"><template data-wcs="for: items"><text x="10" y="20">{{ .name }}</text></template></svg>
<svg id="bad" width="200" height="60"><template data-wcs="for: items"><g><div>{{ .name }}</div></g></template></svg>`;
    const diags = validateDocument(html, { locale: 'en' });
    const hits = diags.filter((d) => d.code === WcsDiagnosticCode.HtmlInForeignContent);
    expect(hits.map((d) => [d.severity, html.slice(d.start, d.end)])).toEqual([['warning', 'div']]);
    expect(hits[0].start).toBe(html.indexOf('<div>') + 1);
    expect(hits[0].message).toContain('<div> does not stay in <svg>');
    expect(hits[0].message).toContain('It leaves the <template> in it too');
    expect(hits[0].message).toContain('<foreignObject>');
    const ja = validateDocument(html, { locale: 'ja' }).find((d) => d.code === WcsDiagnosticCode.HtmlInForeignContent)!;
    expect(ja.message).toContain('<div> は <svg> の中に残りません');
  });

  it('一覧のどのタグも言い、<font> は color / face / size があるときだけ。<svg> ごとに最初の 1 つ', () => {
    for (const tag of ['b', 'p', 'span', 'table', 'ul', 'li', 'h3', 'img', 'br', 'pre', 'strong']) {
      expect(found(`<svg><g><${tag}>x</${tag}></g></svg>`), tag).toEqual([['warning', tag]]);
    }
    expect(found('<svg><font color="red">x</font></svg>')).toEqual([['warning', 'font']]);
    expect(found('<svg><font>x</font></svg>')).toEqual([]);
    // 最初の 1 つの後、ブラウザは SVG の外にいる — 2 つ目の <svg> はまた見る
    expect(found('<svg><p>a</p><span>b</span></svg><svg><g><div>c</div></g></svg>')).toEqual([['warning', 'p'], ['warning', 'div']]);
    // 大文字で書いても同じ（名前は書いたまま挙げる）
    expect(found('<SVG><G><DIV>x</DIV></G></SVG>')).toEqual([['warning', 'DIV']]);
  });

  it('<math> の中も同じ。文面は MathML の書き方を案内すること', () => {
    const html = '<math><mrow><div>x</div></mrow></math>';
    const diags = validateForeignContent(html, 'en');
    expect(diags.map((d) => html.slice(d.start, d.end))).toEqual(['div']);
    expect(diags[0].message).toContain('<div> does not stay in <math>');
    expect(diags[0].message).toContain('<mtext>');
    expect(diags[0].message).not.toContain('<template>');
  });

  it('HTML の <template> の中の <svg> も見る。外へ出ても HTML のテンプレートの中に残るので、テンプレートのことは言わない', () => {
    const html = `${STATE}<ul><template data-wcs="for: items"><li><svg><g><span>{{ .name }}</span></g></svg></li></template></ul>`;
    const diags = validateDocument(html, { locale: 'en' }).filter((d) => d.code === WcsDiagnosticCode.HtmlInForeignContent);
    expect(diags.map((d) => html.slice(d.start, d.end))).toEqual(['span']);
    expect(diags[0].message).not.toContain('<template>');
  });

  it('近いが正しい形は黙る: SVG の要素・<foreignObject> / <desc> / <title> の中の HTML・<mtext> の中・SVG の外・コメントと文字列の中', () => {
    expect(found(`<svg><template data-wcs="for: items"><g><text>{{ .name }}</text><circle r="2"/><a href="#x"><tspan>t</tspan></a></g></template></svg>`)).toEqual([]);
    expect(found('<svg><foreignObject width="10" height="10"><div><p>{{ .name }}</p></div></foreignObject><g/></svg>')).toEqual([]);
    expect(found('<svg><title><b>t</b></title><desc><p>d</p></desc></svg>')).toEqual([]);
    expect(found('<math><mtext><b>x</b></mtext><annotation-xml encoding="text/html"><div>y</div></annotation-xml></math>')).toEqual([]);
    expect(found('<div><p>x</p></div><svg><g/></svg><span>y</span>')).toEqual([]);
    expect(found('<svg><!-- <div>x</div> --><g/></svg><script>const s = "<svg><div></div></svg>";</script>')).toEqual([]);
    expect(found('<svg><script>if (a<b && c>d) {}</script><style>g { fill: red }</style><g/></svg>')).toEqual([]);
    // <foreignObject> の中の <svg> はまた SVG
    expect(found('<svg><foreignObject><div><svg><g><div>x</div></g></svg></div></foreignObject></svg>')).toEqual([['warning', 'div']]);
  });

  it('自己終了の SVG の要素の後ろも SVG の中として読み、閉じた <svg> の後ろは HTML として読むこと', () => {
    expect(found('<svg><circle r="1"/><rect/><p>x</p></svg>')).toEqual([['warning', 'p']]);
    expect(found('<svg><g></g></svg><p>x</p>')).toEqual([]);
  });

  it('data-wcs-ignore の中は言わないこと（validateDocument）', () => {
    const html = `${STATE}<div data-wcs-ignore><svg><g><div>x</div></g></svg></div>`;
    expect(validateDocument(html, { locale: 'en' }).filter((d: WcsDiagnostic) => d.code === WcsDiagnosticCode.HtmlInForeignContent)).toEqual([]);
  });
});
