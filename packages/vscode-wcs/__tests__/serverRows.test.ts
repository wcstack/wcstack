import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument';
import { getEnclosingForPaths, isInsideConditionalTemplate, isInsideForTemplate } from '../src/service/forContext';

const STATE = `<wcs-state enable-ssr="markup-1"><script type="module">export default { open: true, items: [{ name: "a", tags: [{ label: "x" }] }], go() {} };</script></wcs-state>`;
const codes = (html: string) => validateDocument(html, {}).map((d) => `${d.code} ${html.slice(d.start, d.end)}`);
const ROW = `<li><b data-wcs="textContent: .name">a</b><button data-wcs="onclick: go; value: $1">1</button></li>`;
const list = (row: string, drawn = row) => `<ul><template data-wcs="for: items">${row}</template>
  <!--wcs-rows-->
  <!--wcs-row-->${drawn}
  <!--wcs-end--></ul>`;

describe('サーバーが描いた行（markup-1）', () => {
  it('行の省略パスと添字は for: の中として読む', () => {
    expect(codes(STATE + list(ROW))).toEqual([]);
  });

  it('行の誤字は、テンプレートの行と同じに見つける', () => {
    expect(codes(STATE + list(ROW, ROW.replace('.name', '.nmae')))).toEqual(['wcs/binding-path-missing .nmae']);
  });

  it('行の中の一覧は、外側の行から組み立てる', () => {
    const tag = `<i data-wcs="textContent: .label">x</i>`;
    const inner = `<template data-wcs="for: .tags">${tag}</template>`;
    const html = STATE + list(`<li>${inner}</li>`, `<li>${inner}<!--wcs-rows--><!--wcs-row-->${tag}<!--wcs-end--></li>`);
    expect(codes(html)).toEqual([]);
    expect(getEnclosingForPaths(html, html.lastIndexOf('<i '))).toEqual(['items', '.tags']);
  });

  it('枝は条件の中として読み、for: の中とは読まない', () => {
    const html = `${STATE}<template data-wcs="if: open"><p>1</p></template><template data-wcs="else:"><p>2</p></template><!--wcs-branch:1--><p id="x">2</p><!--wcs-end--><p id="y"></p>`;
    expect(isInsideConditionalTemplate(html, html.indexOf('<p id="x"'))).toBe(true);
    expect(isInsideConditionalTemplate(html, html.indexOf('<p id="y"'))).toBe(false);
    expect(isInsideForTemplate(html, html.indexOf('<p id="x"'))).toBe(false);
  });

  it.each([
    ['終わりの印の後', list(ROW) + `<b data-wcs="textContent: .name"></b>`],
    ['テンプレートのすぐ後に無い印', `<ul><template data-wcs="for: items"><li></li></template><li>x</li><!--wcs-rows--><li><b data-wcs="textContent: .name"></b></li><!--wcs-end--></ul>`],
    ['テンプレートの無い印', `<ul></template><!--wcs-rows--><li><b data-wcs="textContent: .name"></b></li><!--wcs-end--><!--wcs-end--></ul>`],
  ])('%s は for: の外', (_name, html) => {
    expect(codes(STATE + html)).toContain('wcs/wildcard-rank .name');
  });
});

describe('ボリュームのパスへの代入', () => {
  const page = (mount: string) => `<wcs-state mount="${mount}" json='{"a":1}'></wcs-state><wcs-state><script type="module">export default { save() { this.saved = { a: 2 }; } };</script></wcs-state><b data-wcs="textContent: ${mount}.a; onclick: save"></b>`;
  it('ページにあるボリュームのパスなら、宣言の無いキーと言わない', () => {
    expect(codes(page('saved'))).toEqual([]);
  });
  it('無ければ、近い名前を知らせる', () => {
    expect(codes(page('other'))).toEqual(['wcs/write-path-missing saved']);
  });
});

describe('空で始まるオブジェクトの、id のキー', () => {
  const page = (path: string) => `<wcs-state mount="local" json='{"seen":{},"one":{"a":1}}'></wcs-state><wcs-state><script type="module">export default { seen: {}, n: 1 };</script></wcs-state><input type="checkbox" data-wcs="checked: ${path}">`;
  it.each(['seen.12', 'local.seen.12'])('%s には言わない', (path) => {
    expect(codes(page(path))).toEqual([]);
  });
  it.each(['seen.abc', 'local.seen.abc', 'local.one.12', 'n.12'])('%s は無いパスのまま', (path) => {
    expect(codes(page(path))).toContain(`wcs/binding-path-missing ${path}`);
  });
});
