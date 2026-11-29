/**
 * v5MigrationLint.test.ts — 5.0 で既定が変わるものの予告（`wcs/v5-migration`、info。4.34）。マークアップとスクリプトから
 * 読めるものだけを言う（著者の決定 2026-11-29 — docs/v4-direction-2026-10.md §5.31、手引きは docs/migration-v5.md）。
 * 走らせないと分からないものは、@wcstack/state の v5-migration の後付けが同じ code で実行時に言う。
 *
 *   1. リテラルの `*` を含む `$postUpdate`
 *   2. `<wcs-storage>` の `key`（属性と、`key:` の束縛）
 *   3. `attr.on*:`
 *   4. 要素のほかの入力より前に書いた `trigger:`
 *   5. `$behavior` の `sameValueGuard: false` / `enableDirectionalInitialSync: false`
 */
import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument.js';
import { validateV5Migration } from '../src/service/v5MigrationValidator.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../src/core/diagnostics.js';

const v5 = (html: string, locale = 'en'): WcsDiagnostic[] =>
  validateDocument(html, { locale }).filter((d) => d.code === WcsDiagnosticCode.V5Migration);
const textOf = (html: string, d: WcsDiagnostic): string => html.slice(d.start, d.end);
const statePage = (state: string, body = ''): string => `<wcs-state><script type="module">
export default {
${state}
};
</script></wcs-state>
${body}`;

describe('1. リテラルの * を含む $postUpdate', () => {
  it('行のつもりの * を、引数の位置で info にする。1 行だけ・すべての行の書き方を言う', () => {
    const html = statePage(`  rows: [],
  touch() { this.$postUpdate("rows.*.label"); },`);
    const found = v5(html);
    expect(found.map((d) => [textOf(html, d), d.severity])).toEqual([['"rows.*.label"', 'info']]);
    expect(found[0].message).toContain('$postUpdate("rows.*.label"): in 4.x the * is the caller\'s row');
    expect(found[0].message).toContain('name the list ($postUpdate("rows"))');
    expect(found[0].message).toContain('(docs/migration-v5.md#post-update-wildcard)');
  });

  it('置換の無いテンプレートリテラルと ?. 経由、入れ子の * も読む', () => {
    const html = statePage(`  grid: [],
  a() { this?.$postUpdate(\`grid.*.cells.*.text\`); },
  b(state) { state.$postUpdate('grid.*.text', 1); },`);
    expect(v5(html).map((d) => textOf(html, d))).toEqual(['`grid.*.cells.*.text`', "'grid.*.text'"]);
    expect(v5(html)[0].message).toContain('$postUpdate("grid")');
  });

  it('* の無いパス、リテラルでないパス、置換のあるテンプレート、* で始まるパス、コメントの中の呼び出しは言わない', () => {
    const html = statePage(`  rows: [],
  a() { this.$postUpdate("rows"); },
  b(path) { this.$postUpdate(path); },
  c(i) { this.$postUpdate(\`rows.\${i}.label\`); },
  d() { this.$postUpdate("*.label"); },
  e() { this.$postUpdate(); },
  // this.$postUpdate("rows.*.label");`);
    expect(v5(html)).toEqual([]);
  });

  it('日本語の文面', () => {
    const html = statePage(`  rows: [],
  touch() { this.$postUpdate("rows.*.label"); },`);
    expect(v5(html, 'ja')[0].message).toContain('5.0 ではすべての行になります');
    expect(v5(html, 'ja')[0].message).toContain('（docs/migration-v5.ja.md#post-update-wildcard）');
  });
});

describe('2. <wcs-storage> の key', () => {
  it('key 属性を、属性の位置で info にして storage-key を言う', () => {
    const html = statePage('  cart: null,', '<wcs-storage key="cart" data-wcs="value#init=element: cart"></wcs-storage>');
    const found = v5(html);
    expect(found.map((d) => textOf(html, d))).toEqual(['key="cart"']);
    expect(found[0].message).toContain('Write storage-key="cart"');
  });

  it('key: の束縛は storageKey: を言う', () => {
    const html = statePage('  draftKey: "a",\n  draft: null,', '<wcs-storage data-wcs="key: draftKey; value#init=element: draft"></wcs-storage>');
    const found = v5(html);
    expect(found.map((d) => textOf(html, d))).toEqual(['key']);
    expect(found[0].message).toContain('Write storageKey: with the same path');
    expect(v5(html, 'ja')[0].message).toContain('storageKey: と書いてください');
  });

  it('storage-key / storageKey: と、ほかの要素の key は言わない', () => {
    const html = statePage(
      '  draftKey: "a",\n  draft: null,\n  rows: [],',
      `<wcs-storage storage-key="cart" data-wcs="storageKey: draftKey; value#init=element: draft"></wcs-storage>
<wcs-storage-like key="x"></wcs-storage-like>
<template data-wcs="for: rows"><li key="x"></li></template>`,
    );
    expect(v5(html)).toEqual([]);
  });
});

describe('3. attr.on*:', () => {
  it('ハンドラを文字列で書く束縛を、束縛の位置で info にする', () => {
    const html = statePage('  code: "",', '<button data-wcs="attr.onClick: code">x</button>');
    const found = v5(html);
    expect(found.map((d) => textOf(html, d))).toEqual(['attr.onClick']);
    expect(found[0].message).toContain('5.0 refuses attr.on*:. Bind the event: onclick: with a method of the state.');
    expect(v5(html, 'ja')[0].message).toContain('5.0 は attr.on*: を拒みます');
  });

  it('ほかの attr.、イベントの束縛、data-wcs-ignore の中は言わない', () => {
    const html = statePage(
      '  label: "",\n  go() {},\n  code: "",',
      `<button data-wcs="attr.title: label; onclick: go">x</button>
<div data-wcs-ignore><button data-wcs="attr.onclick: code">y</button></div>`,
    );
    expect(v5(html)).toEqual([]);
  });
});

describe('4. 入力より前に書いた trigger:', () => {
  const page = (binding: string, tag = 'wcs-fetch'): string =>
    statePage('  go: false,\n  listUrl: "/api",\n  items: null,\n  busy: false,', `<${tag} manual data-wcs="${binding}"></${tag}>`);

  it('trigger: の後ろに要素の入力があれば、trigger: の位置で info にして、その入力を言う', () => {
    const html = page('trigger: go; url: listUrl; value: items');
    const found = v5(html);
    expect(found.map((d) => textOf(html, d))).toEqual(['trigger']);
    expect(found[0].message).toContain('trigger: is written before url:');
    expect(found[0].message).toContain('write trigger: last');
    expect(v5(html, 'ja')[0].message).toContain('trigger: が url: より前に書かれています');
  });

  it('trigger: が最後、後ろが出力だけ、宣言を知らない要素、ネイティブ要素は言わない', () => {
    expect(v5(page('url: listUrl; trigger: go'))).toEqual([]);
    expect(v5(page('trigger: go; value: items; loading: busy'))).toEqual([]);
    expect(v5(page('trigger: go; url: listUrl', 'my-unknown'))).toEqual([]);
    expect(v5(statePage('  go: false,\n  listUrl: "",', '<div data-wcs="trigger: go; url: listUrl"></div>'))).toEqual([]);
    expect(v5(page('trigger: go'))).toEqual([]);
  });

  it('trigger を持たない要素の trigger: は見ない', () => {
    // <wcs-defined> は trigger を宣言しない
    expect(v5(statePage('  go: false,\n  names: "",', '<wcs-defined data-wcs="trigger: go; tags: names"></wcs-defined>'))).toEqual([]);
  });
});

describe('5. $behavior の 2 つ', () => {
  it('false にした sameValueGuard / enableDirectionalInitialSync を、キーの位置で info にする', () => {
    const html = statePage('  $behavior: { sameValueGuard: false, enableDirectionalInitialSync: false, enableMustache: false },');
    const found = v5(html);
    expect(found.map((d) => textOf(html, d))).toEqual(['sameValueGuard', 'enableDirectionalInitialSync']);
    expect(found[0].message).toContain("$behavior's sameValueGuard: false — 5.0 removes this option");
    expect(v5(html, 'ja')[1].message).toContain('$behavior の enableDirectionalInitialSync: false — 5.0 でこのオプションは無くなります');
  });

  it('true の指定、ほかのオプション、ボリュームと bind-component の state は言わない', () => {
    expect(v5(statePage('  $behavior: { sameValueGuard: true, enableMustache: false },'))).toEqual([]);
    expect(v5(statePage('  n: 1,'))).toEqual([]);
    const volume = `<wcs-state mount="prefs"><script type="module">
export default { $behavior: { sameValueGuard: false } };
</script></wcs-state>`;
    expect(v5(volume)).toEqual([]);
  });
});

describe('5.0 で変わるものが無いページ', () => {
  it('どの名前も出てこないページは、何も走査せずに何も言わない', () => {
    expect(validateV5Migration('<p data-wcs="textContent: label"></p>')).toEqual([]);
    expect(validateV5Migration('')).toEqual([]);
  });

  it('閉じていない呼び出し（編集中）では落ちない', () => {
    const html = statePage('  rows: [],\n  touch() { this.$postUpdate("rows.*.label"');
    expect(() => v5(html)).not.toThrow();
  });
});
