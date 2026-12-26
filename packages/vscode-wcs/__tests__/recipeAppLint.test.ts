/**
 * recipeAppLint.test.ts — 人が手で書いた継ぎ目アプリ（分量計算つきレシピ帳、5.0.0-rc.4）が見つけた lint の穴。
 *
 *   - `wcs/state-json-invalid`（error）— JSON を JS のオブジェクトのように書いた（#1011）
 *   - `wcs/state-content-ignored`（warning）— `<wcs-state>` の中に JSON を直接書いた（#1005）
 *   - `wcs/link-href`（error）— `<wcs-link>` に `to` でなく `href` を渡した（#1006）
 *   - 読めない getter の下のパスを「無い」と言わない（#1007）
 *   - `wcs/mount-path-taken`（error）— `mount=` と同じキーの初期値がルートにある（#1008）
 */
import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../src/core/diagnostics.js';
import { findJsonProblem } from '../src/service/jsonSyntax.js';

const validate = (html: string, files: Record<string, string> = {}, locale = 'en'): WcsDiagnostic[] =>
  validateDocument(html, { locale, fileReader: (p: string) => files[p] });
const ofCode = (diags: readonly WcsDiagnostic[], code: string): WcsDiagnostic[] => diags.filter((d) => d.code === code);
const textOf = (html: string, d: WcsDiagnostic): string => html.slice(d.start, d.end);

describe('JSON として読めない所を、書き方の癖ごとに見分けること（findJsonProblem）', () => {
  const cases: [string, string, string][] = [
    ['{ items: [] }', 'unquotedKey', 'items'],
    ["{ 'items': [] }", 'singleQuote', "'items'"],
    ["{ \"a\": 'b' }", 'singleQuote', "'b'"],
    ['{ "a": `b` }', 'singleQuote', '`b`'],
    ['{ /* メモ */ "items": [] }', 'comment', '/*'],
    ['// メモ\n{ "items": [] }', 'comment', '//'],
    ['{ "items": [1,] }', 'trailingComma', ','],
    ['{ "a": 1, }', 'trailingComma', ','],
    ['export default { items: [] }', 'module', 'export default'],
    ['const x = 1', 'module', 'const'],
    ['{ "a": undefined }', 'jsValue', 'undefined'],
    ['{ "a": 1 "b": 2 }', 'other', '"'],
    ['{ "a" 1 }', 'other', '1'],
    ['{ "a": 1', 'other', '1'],
    ['{ "a": "x\ny" }', 'other', '"'],
    ['{ "a": .5 }', 'other', '.'],
    ['{ ?: 1 }', 'other', '?'],
    ['{ "a": 1 } x', 'other', 'x'],
    ['{ 日本: 1 }', 'unquotedKey', '日本'],
  ];
  for (const [text, kind, token] of cases) {
    it(`${JSON.stringify(text)} は ${kind}`, () => {
      expect(findJsonProblem(text)).toMatchObject({ kind, token });
    });
  }

  it('JSON・空・サーバーが埋める文字・置き換えの目印・HTML のページは言わないこと', () => {
    for (const text of [
      '{ "a": [1, -2.5e3, true, null, "\\u3042\\n"], "b": {} }', '[]', '', '  ', '{{ data | tojson }}', '{ "a": <%= x %> }', '__STATE__', '<!doctype html><p>404</p>',
    ]) expect(findJsonProblem(text), text).toBeNull();
  });
});

describe('wcs/state-json-invalid（#1011）', () => {
  const invalid = (html: string, files = {}, locale = 'en') => ofCode(validate(html, files, locale), WcsDiagnosticCode.StateJsonInvalid);

  it('state= の script は、書き間違えた所を範囲にして error で言うこと', () => {
    const html = '<script type="application/json" id="s">\n{ items: [] }\n</script><wcs-state state="s"></wcs-state>';
    const diags = invalid(html);
    expect(diags).toHaveLength(1);
    expect(diags[0].severity).toBe('error');
    expect(textOf(html, diags[0])).toBe('items');
    expect(diags[0].message).toContain('write "items"');
    expect(diags[0].message).toContain('src="./state.js"');
    expect(invalid(html, {}, 'ja')[0].message).toContain('二重引用符');
  });

  it('json= も同じで、文字参照のある値は属性の全体を範囲にすること', () => {
    const html = `<wcs-state json="{ 'items': [] }"></wcs-state>`;
    expect(textOf(html, invalid(html)[0])).toBe("'items'");
    const entities = '<wcs-state json="{&quot;a&quot;: 1,}"></wcs-state>';
    expect(textOf(entities, invalid(entities)[0])).toBe('json="{&quot;a&quot;: 1,}"');
    expect(invalid('<wcs-state json="{&quot;a&quot;: 1}"></wcs-state>')).toEqual([]);
  });

  it('src の .json は src の上で、ファイルの中の行と桁を言うこと', () => {
    const html = '<wcs-state src="./data.json"></wcs-state>';
    const diags = invalid(html, { './data.json': '{\n  "items": [1, 2,]\n}' });
    expect(textOf(html, diags[0])).toBe('src="./data.json"');
    expect(diags[0].message).toContain('./data.json:2:17');
  });

  it('長い文字列は短くして言うこと', () => {
    expect(invalid(`<wcs-state json="{ 'a${'b'.repeat(60)}': 1 }"></wcs-state>`)[0].message).toContain('…');
  });
});

describe('wcs/state-content-ignored（#1005）', () => {
  const ignored = (html: string, locale = 'en') => ofCode(validate(html, {}, locale), WcsDiagnosticCode.StateContentIgnored);

  it('中の JSON の script・JSON の文字・type="module" の無い export default を warning で言うこと', () => {
    for (const [html, text, says] of [
      ['<wcs-state>\n<script type="application/json">{ "count": 0 }</script></wcs-state>', '<script type="application/json">', 'state="data"'],
      ['<wcs-state> { "count": 0 } </wcs-state>', '{ "count": 0 }', 'state="data"'],
      ['<wcs-state mount="m"><!-- x -->{ "count": 0 }</wcs-state>', '{ "count": 0 }', 'state="data"'],
      ['<wcs-state><script>export default { a: 1 }</script></wcs-state>', '<script>', '<script type="module">'],
      ['<wcs-state>export default { a: 1 }</wcs-state>', 'export default { a: 1 }', '<script type="module">'],
      ['<wcs-state>{ "a": 1 }<!-- x --></wcs-state>', '{ "a": 1 }', 'state="data"'],
    ]) {
      const diags = ignored(html);
      expect(diags, html).toHaveLength(1);
      expect(diags[0].severity).toBe('warning');
      expect(textOf(html, diags[0])).toBe(text);
      expect(diags[0].message).toContain(says);
    }
    expect(ignored('<wcs-state>{ "a": 1 }</wcs-state>', 'ja')[0].message).toContain('setInitialState()');
  });

  it('空の要素・module の script・読む元のある要素・ほかの script は言わないこと', () => {
    for (const html of [
      '<wcs-state></wcs-state>',
      '<wcs-state><!-- { "a": 1 } --></wcs-state>',
      '<wcs-state><script type="module">export default { a: 1 }</script></wcs-state>',
      '<wcs-state><script type="application/json">{}</script><script type="module">export default { a: 1 }</script></wcs-state>',
      `<wcs-state json='{"a":1}'><script type="application/json">{}</script></wcs-state>`,
      '<wcs-state><script>console.log(1)</script></wcs-state>',
      '<wcs-state>loading…</wcs-state>',
    ]) expect(ignored(html), html).toEqual([]);
  });
});

describe('wcs/link-href（#1006）', () => {
  const STATE = '<wcs-state><script type="module">export default { items: [{ url: "/a" }], url: "/a", link: {} };</script></wcs-state>';
  const hrefs = (html: string) => ofCode(validate(STATE + html), WcsDiagnosticCode.LinkHref);

  it('href の束縛と属性を error で言い、to の形を示すこと', () => {
    for (const [link, text, fix] of [
      ['<wcs-link data-wcs="href: url">a</wcs-link>', 'href', 'to: url'],
      ['<wcs-link data-wcs="class.on: url; attr.href: url">a</wcs-link>', 'attr.href', 'to: url'],
      ['<template data-wcs="for: items"><wcs-link data-wcs="href: .url">a</wcs-link></template>', 'href', 'to: .url'],
      ['<wcs-link href="/x">a</wcs-link>', 'href="/x"', 'to="/x"'],
    ]) {
      const diags = hrefs(link);
      expect(diags, link).toHaveLength(1);
      expect(diags[0].severity).toBe('error');
      expect(textOf(STATE + link, diags[0])).toBe(text);
      expect(diags[0].message).toContain(`(${fix})`);
    }
  });

  it('to のあるリンク・スプレッド・ふつうの <a> は言わないこと', () => {
    for (const link of [
      '<wcs-link to="/x" href="/x">a</wcs-link>',
      '<wcs-link data-wcs="to: url; href: url">a</wcs-link>',
      '<wcs-link data-wcs="attr.to: url" href="/x">a</wcs-link>',
      '<wcs-link data-wcs="...: link; href: url">a</wcs-link>',
      '<a href="/x" data-wcs="href: url">a</a>',
    ]) expect(hrefs(link), link).toEqual([]);
  });
});

describe('読めない getter の下のパス（#1007）', () => {
  const page = (body: string, markup = '<p data-wcs="textContent: result.name"></p>') =>
    `<wcs-state><script type="module">export default { items: [{ id: 1 }], count: 0, map: new Map(), ${body} };</script></wcs-state>${markup}`;
  const codes = (html: string) => validate(html)
    .filter((d) => d.code === WcsDiagnosticCode.BindingPathMissing || d.code === WcsDiagnosticCode.PathDynamicUnknown).map((d) => d.code);

  it('戻り値が読めない getter は、getter の上で 1 回だけ info で言うこと', () => {
    for (const body of [
      'get result() { return Array.from(this.map.values()); }',
      'get result() { const r = []; for (const x of this.items) r.push({ name: x.id }); return r; }',
      'get result() { const r = {}; r.name = "a"; return r; }',
      'get result() { let r = null; for (const x of this.items) r = x; return r; }',
      'get result() { const o = {}; Object.assign(o, load()); return o; }',
      'get result() { return this["recipes.items"].find((r) => r.id === 1); }',
      'get result() { return this.recipes; }',
      'get result() { return this.count ? compute(this.count) : null; }',
      'get result() { return this.map.get(this.count); }',
    ]) {
      const html = page(body, '<p data-wcs="textContent: result.name"></p><p data-wcs="textContent: result.other"></p>');
      expect(codes(html), body).toEqual([WcsDiagnosticCode.PathDynamicUnknown]);
      const [d] = ofCode(validate(html), WcsDiagnosticCode.PathDynamicUnknown);
      expect(textOf(html, d)).toBe('result');
      expect(d.severity).toBe('info');
    }
  });

  it('読めた形・文字列や数の getter の下は、これまでどおり言うこと', () => {
    for (const body of [
      'get result() { return { title: "a" }; }',
      'get result() { return this.items.find((r) => r.id === 1); }',
      'get result() { return `n: ${this.count}`; }',
      'get result() { return this.items.length; }',
      'get result() { return this.count + 1; }',
      'get result() { return !this.count; }',
      'get result() { return this.count; }',
      'get result() { const n = this.count * 2; return n; }',
      'get result() { return this.count ? "a" : null; }',
      'get result() { return this.items.map((x) => x.id).join(", "); }',
      'get result() { return JSON.stringify(this.items); }',
    ]) expect(codes(page(body)), body).toEqual([WcsDiagnosticCode.BindingPathMissing]);
  });

  it('JSDoc の @type があれば、その形で検査すること', () => {
    const typed = 'map2: 0, /** @type {{ name: string }} */ get result() { return this.map.get(1); }';
    expect(codes(page(typed))).toEqual([]);
    expect(codes(page(typed, '<p data-wcs="textContent: result.nmae"></p>'))).toEqual([WcsDiagnosticCode.BindingPathMissing]);
  });

  it('$watch のキーも「無い」と言わないこと', () => {
    const html = page('get result() { return Array.from(this.map.values()); }, $watch: { "result.0.name"() {} }', '');
    expect(validate(html).filter((d) => d.code === WcsDiagnosticCode.WatchPathMissing)).toEqual([]);
  });
});

describe('wcs/mount-path-taken（#1008）', () => {
  const page = (root: string, mount = 'recipes') => `<wcs-state mount="${mount}" src="recipes.json"></wcs-state>${root}`;
  const inline = (state: string) => `<wcs-state><script type="module">export default ${state};</script></wcs-state>`;
  const FILES = { 'recipes.json': '{ "items": [] }', 'state.js': 'export default { recipes: [] };', 'root.json': '{ "recipes": null }' };
  const taken = (html: string) => ofCode(validate(html, FILES), WcsDiagnosticCode.MountPathTaken);

  it('ルートに同じキーの値があれば、mount= の上で error で直し方を言うこと', () => {
    for (const root of [
      inline('{ recipes: [] }'), inline('{ recipes: null }'), inline('{ recipes: { items: [] } }'),
      '<wcs-state src="state.js"></wcs-state>', '<wcs-state src="root.json"></wcs-state>', `<wcs-state json='{ "recipes": 0 }'></wcs-state>`,
      '<script type="application/json" id="r">{ "recipes": [] }</script><wcs-state state="r"></wcs-state>',
    ]) {
      const html = page(root);
      const diags = taken(html);
      expect(diags, root).toHaveLength(1);
      expect(diags[0].severity).toBe('error');
      expect(textOf(html, diags[0])).toBe('mount="recipes"');
      expect(diags[0].message).toContain('set it to undefined');
    }
    expect(taken(page(inline('{ shop: { cart: [] } }'), 'shop.cart'))).toHaveLength(1);
  });

  it('undefined・キーが無い・値の分からない書き方・スナップショットのあるページは言わないこと', () => {
    for (const root of [
      inline('{ recipes: undefined }'), inline('{ other: 1 }'), inline('{ recipes: load() }'), inline('{ get recipes() { return undefined; } }'),
      '<wcs-state src="missing.js"></wcs-state>', '<wcs-state src="missing.json"></wcs-state>', "<wcs-state json='{ bad'></wcs-state>",
      '<wcs-state></wcs-state>', '', `${inline('{ recipes: [] }')}<wcs-ssr></wcs-ssr>`, `<template>${inline('{ recipes: [] }')}</template>`,
    ]) expect(taken(page(root)), root).toEqual([]);
    expect(taken(page(inline('{ shop: {} }'), 'shop.cart'))).toEqual([]);
  });
});
