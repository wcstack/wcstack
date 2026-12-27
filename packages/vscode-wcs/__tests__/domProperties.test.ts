/**
 * domProperties.test.ts — ネイティブ要素のイベントハンドラとプロパティの検査（issue #954）
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateBindings } from '../src/service/bindingValidator';
import { nativePropertiesOf } from '../src/service/nativeProperties';

const page = (body: string, state = '{ title: "abc", n: 1, ok: true, list: [], limit: "100", none: null, unknown: make(), opts: { a: 1 }, go() {}, get text() { return "x"; }, rows: [{ label: "a", done: false }] }'): string =>
  `<wcs-state><script type="module">export default ${state};</script></wcs-state>\n${body}`;

const CODES = ['wcs/property-unknown', 'wcs/handler-not-method', 'wcs/binding-type-expectation'];

/** [code, severity, 指している文字] の一覧。 */
function found(html: string, schema?: object) {
  return validateBindings(html, 'data-wcs', 'wcs-state', 'en', undefined, schema as never)
    .filter((d) => CODES.includes(d.code))
    .map((d) => [d.code, d.severity, html.slice(d.start, d.end)]);
}

describe('プロパティの表', () => {
  it('生成物が TypeScript の lib.dom.d.ts からの再生成と一致する', async () => {
    const script = pathToFileURL(join(__dirname, '..', 'scripts', 'emit-dom-properties.mjs')).href;
    const { generateDomProperties, OUTPUT } = await import(script);
    expect(readFileSync(OUTPUT, 'utf8')).toBe(generateDomProperties());
  });

  it('継いだプロパティも、要素のものとして読む', () => {
    const input = nativePropertiesOf('INPUT')!;
    expect(['value', 'textContent', 'focus', 'className', 'onclick'].filter((n) => !input.names.has(n))).toEqual([]);
    expect(input.booleans.has('disabled')).toBe(true);
    expect(input.booleans.has('hidden')).toBe(true);
    expect(input.numbers.has('valueAsNumber')).toBe(true);
    expect(nativePropertiesOf('foreignobject')!.names.has('className')).toBe(true);
  });

  it('カスタム要素と知らないタグの表は無い', () => {
    expect(nativePropertiesOf('my-input')).toBeNull();
    expect(nativePropertiesOf('blah')).toBeNull();
    expect(nativePropertiesOf('constructor')).toBeNull();
    expect(nativePropertiesOf(undefined)).toBeNull();
  });
});

describe('issue #954 の 4 件', () => {
  const body = `<button data-wcs="onclick: title">実行</button>
<input type="number" data-wcs="valueAsNumber: title">
<button data-wcs="disabled: title">保存</button>
<input type="text" data-wcs="valeu: title">`;
  const expected = [
    ['wcs/handler-not-method', 'error', 'title'],
    ['wcs/binding-type-expectation', 'warning', 'title'],
    ['wcs/binding-type-expectation', 'warning', 'title'],
    ['wcs/property-unknown', 'warning', 'valeu'],
  ];

  it('インラインの初期値から', () => {
    expect(found(page(body))).toEqual(expected);
  });

  it('stateSchema から（スクリプトの state が読めないときも）', () => {
    const schema = { type: 'object', properties: { title: { type: 'string' } } };
    expect(found(page(body), schema)).toEqual(expected);
    expect(found(`<wcs-state src="/state.js"></wcs-state>${body}`, schema)).toEqual(expected);
  });

  it('近い名前を文面に添える', () => {
    const html = page('<input data-wcs="valeu: title">');
    expect(validateBindings(html, 'data-wcs', 'wcs-state', 'en').map((d) => d.message)).toEqual([expect.stringContaining('Did you mean "value"?')]);
  });
});

describe('プロパティ名', () => {
  it.each([
    ['<p data-wcs="textcontent: title"></p>', 'textcontent'],
    ['<button data-wcs="disabeld: ok"></button>', 'disabeld'],
    ['<input data-wcs="vlaue#ro: title">', 'vlaue'],
    ['<input data-wcs=".valeu: title">', 'valeu'],
    ['<input data-wcs="value: title; readonly: ok">', 'readonly'],
  ])('%s', (body, name) => {
    expect(found(page(body))).toEqual([['wcs/property-unknown', 'warning', name]]);
  });

  it.each([
    '<p data-wcs="textContent: title; className: title; class.on: ok; attr.valeu: title; style.colr: title"></p>',
    '<p data-wcs="text: title"></p><p data-wcs="html: title"></p><input type="radio" data-wcs="radio: title">',
    '<template data-wcs="for: rows"><li data-wcs="record: .; item: .; data: .; row: ."></li></template>',
    '<my-input data-wcs="valeu: title; disabled: title"></my-input>',
    '<blah data-wcs="valeu: title"></blah>',
    '<svg><a data-wcs="href: title"></a></svg>',
  ])('言わない: %s', (body) => {
    expect(found(page(body))).toEqual([]);
  });
});

describe('ハンドラ', () => {
  it.each([
    ['onclick: n', 'n'], ['onclick: ok', 'ok'], ['onclick: list', 'list'], ['onclick: opts', 'opts'], ['onclick#prevent: title', 'title'],
  ])('値を束ねた %s は error', (binding, at) => {
    expect(found(page(`<button data-wcs="${binding}"></button>`))).toEqual([['wcs/handler-not-method', 'error', at]]);
  });

  it('行のパスも、カスタム要素のイベントも見る', () => {
    expect(found(page('<template data-wcs="for: rows"><my-b data-wcs="onclick: .label"></my-b></template>')))
      .toEqual([['wcs/handler-not-method', 'error', '.label']]);
  });

  it('メソッド・getter・null・読めない値・$command・schema に無い名前は言わない', () => {
    for (const path of ['go', 'text', 'none', 'unknown']) expect(found(page(`<button data-wcs="onclick: ${path}"></button>`)), path).toEqual([]);
    expect(found(page('<button data-wcs="onclick: $command.play"></button>', '{ $commandTokens: ["play"] }'))).toEqual([]);
    expect(found(page('<button data-wcs="onclick: go"></button>'), { type: 'object', properties: { title: { type: 'string' } } })).toEqual([]);
  });
});

describe('値の型', () => {
  it.each(['disabled: ok', 'disabled: n', 'disabled: none', 'disabled: unknown', "disabled: title|eq('a')", 'hidden: title|truthy', 'valueAsNumber: n', 'value: title', 'maxLength: limit', 'width: n|toFixed(1)'])(
    '言わない: %s', (binding) => {
      expect(found(page(`<input data-wcs="${binding}">`))).toEqual([]);
    });

  it('配列は空でも true: 真偽値のプロパティに渡すと warning', () => {
    expect(found(page('<button data-wcs="disabled: list"></button>'))).toEqual([['wcs/binding-type-expectation', 'warning', 'list']]);
  });

  it('フィルタの後の型で判定する', () => {
    expect(found(page('<button data-wcs="disabled: ok|string"></button>'))).toEqual([['wcs/binding-type-expectation', 'warning', 'ok']]);
    expect(found(page('<input data-wcs="valueAsNumber: n|percent">'))).toEqual([['wcs/binding-type-expectation', 'warning', 'n']]);
  });

  it('行のパスも見る', () => {
    expect(found(page('<template data-wcs="for: rows"><li data-wcs="hidden: .label; inert: .done"></li></template>')))
      .toEqual([['wcs/binding-type-expectation', 'warning', '.label']]);
  });
});
