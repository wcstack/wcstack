/**
 * v5MigrationLint.test.ts — 5.0 で既定が変わるものの予告（`wcs/v5-migration`、info。4.34）。マークアップとスクリプトから
 * 読めるものだけを言う（著者の決定 2026-11-29 — docs/v4-direction-2026-10.md §5.31、手引きは docs/migration-v5.md）。
 * 走らせないと分からないものは、@wcstack/state の v5-migration の後付けが同じ code で実行時に言う。
 *
 *   1. （4.34 はリテラルの `*` を含む `$postUpdate` を言った。5.0 は `*` をすべての行にしたので言わない）
 *   2. `<wcs-storage>` の `key`（属性と、`key:` の束縛）
 *   3. （4.34 は `attr.on*:` を言った。5.0 の state は拒むので、wcs/template-syntax の error になる）
 *   4. （4.34 は要素のほかの入力より前に書いた `trigger:` を言った。5.0 は入力を `trigger:` より先に当てるので言わない）
 *
 * （4.34 は 5. として `$behavior` の `sameValueGuard: false` / `enableDirectionalInitialSync: false` も言った。5.0 はこの 2 つを
 * 外し、wcs/behavior-invalid が error で言う — configDeclarationValidator.test.ts）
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

// 5.0 makes a `*` in $postUpdate every row (state's engine.ts): what 4.34 announced here is the behavior now
describe('1. リテラルの * を含む $postUpdate（5.0 ではすべての行なので言わない）', () => {
  it('行のつもりの * も、入れ子の * も、info にしない', () => {
    const html = statePage(`  rows: [], grid: [],
  touch() { this.$postUpdate("rows.*.label"); },
  a() { this?.$postUpdate('grid.*.cells.*.text'); },`);
    expect(v5(html)).toEqual([]);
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

// 5.0's script-guard add-on refuses attr.on*: as the bindings are planned (state's features/script-guard.ts): an error of
// wcs/template-syntax now (bindingValidator.ts), not a notice
describe('3. attr.on*:（5.0 では wcs/template-syntax の error）', () => {
  const syntax = (html: string, locale = 'en'): WcsDiagnostic[] =>
    validateDocument(html, { locale }).filter((d) => d.code === WcsDiagnosticCode.TemplateSyntax);

  it('ハンドラを文字列で書く束縛を、束縛の位置で error にする。info にはしない', () => {
    const html = statePage('  code: "",', '<button data-wcs="attr.onClick: code">x</button><li data-wcs="attr.onmouseover#ro: code"></li>');
    expect(v5(html)).toEqual([]);
    const found = syntax(html);
    expect(found.map((d) => [d.severity, textOf(html, d)])).toEqual([['error', 'attr.onClick'], ['error', 'attr.onmouseover']]);
    expect(found[0].message).toContain('attr.onClick: writes a handler as a string');
    expect(found[0].message).toContain('Bind the event instead: onclick: with a method of the state');
    expect(syntax(html, 'ja')[0].message).toContain('@wcstack/state 5.0 はこの束縛を拒み');
  });

  it('ほかの attr.、on で始まるだけの名前、イベントの束縛、data-wcs-ignore の中は言わない', () => {
    const html = statePage(
      '  label: "",\n  go() {},\n  code: "",',
      `<button data-wcs="attr.title: label; attr.on-air: label; onclick: go">x</button>
<div data-wcs-ignore><button data-wcs="attr.onclick: code">y</button></div>`,
    );
    expect(v5(html)).toEqual([]);
    expect(syntax(html)).toEqual([]);
  });
});

// 5.0 applies an element's inputs before its trigger (state's dom/view.ts isLast — inputs-before-commands.test.ts):
// what 4.34 announced here is the behavior now
describe('4. 入力より前に書いた trigger:（5.0 では入力が先に当たるので言わない）', () => {
  it('trigger: の後ろに要素の入力があっても、info にしない', () => {
    const html = statePage('  go: false,\n  listUrl: "/api",\n  items: null,', '<wcs-fetch manual data-wcs="trigger: go; url: listUrl; value: items"></wcs-fetch>');
    expect(v5(html)).toEqual([]);
  });
});

describe('$behavior の 2 つ（5.0 で外した）', () => {
  it('info にはせず、wcs/behavior-invalid の error にだけなる', () => {
    const html = statePage('  $behavior: { sameValueGuard: false, enableDirectionalInitialSync: false, enableMustache: false },');
    expect(v5(html)).toEqual([]);
    const invalid = validateDocument(html, { locale: 'en' }).filter((d) => d.code === WcsDiagnosticCode.BehaviorInvalid);
    expect(invalid.map((d) => [d.severity, textOf(html, d)])).toEqual([['error', 'sameValueGuard'], ['error', 'enableDirectionalInitialSync']]);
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
