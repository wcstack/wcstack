/**
 * v5Removed.test.ts — 4.34 が `wcs/v5-migration`（info）で予告したもののうち、5.0 が拒むか外したものは、それぞれの code の
 * error になる（docs/migration-v5.md）: `attr.on*:`（wcs/template-syntax）、`$behavior` の 2 つ（wcs/behavior-invalid）、
 * `<wcs-storage>` の `key`（wcs/storage-key-removed — storageKeyValidator.test.ts）。ほか（`$postUpdate` の `*`、要素のほかの
 * 入力より前に書いた `trigger:`）は 5.0 の振る舞いになり、言うことが無い。`wcs/v5-migration` の code は 5.0 の lint には無い。
 * 予告した state の後付け `v5-migration` も 5.0 で無くなり、その名前は `wcs/feature-unknown`（docs/migration-v5.md#v5-migration-removed）。
 * 予告の後で決めた `#sync=` の取り外しは `wcs/template-syntax` の error（docs/migration-v5.md#sync-removed）。
 */
import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../src/core/diagnostics.js';

const of = (html: string, code: string, locale = 'en'): WcsDiagnostic[] =>
  validateDocument(html, { locale }).filter((d) => d.code === code);
const textOf = (html: string, d: WcsDiagnostic): string => html.slice(d.start, d.end);
const statePage = (state: string, body = ''): string => `<wcs-state><script type="module">
export default {
${state}
};
</script></wcs-state>
${body}`;

describe('wcs/v5-migration', () => {
  it('5.0 の lint の code に無く、どのページにも言わない', () => {
    expect(Object.values(WcsDiagnosticCode)).not.toContain('wcs/v5-migration');
    const html = statePage(
      `  rows: [], go: false, listUrl: "/api", items: null, code: "",
  touch() { this.$postUpdate("rows.*.label"); },`,
      `<wcs-fetch manual data-wcs="trigger: go; url: listUrl; value: items"></wcs-fetch>
<wcs-storage key="cart"></wcs-storage><button data-wcs="attr.onclick: code">x</button>`,
    );
    expect(of(html, 'wcs/v5-migration')).toEqual([]);
  });

  it('要素のほかの入力より前に書いた trigger: と、* を含む $postUpdate には、何も言わない（5.0 の振る舞い）', () => {
    const html = statePage(
      `  rows: [], go: false, listUrl: "/api", items: null,
  touch() { this.$postUpdate("rows.*.label"); },`,
      '<wcs-fetch manual data-wcs="trigger: go; url: listUrl; value: items"></wcs-fetch>',
    );
    expect(validateDocument(html).filter((d) => d.message.includes('trigger') || d.message.includes('$postUpdate'))).toEqual([]);
  });
});

// 5.0's script-guard add-on refuses attr.on*: as the bindings are planned (state's features/script-guard.ts)
describe('attr.on*:（5.0 では wcs/template-syntax の error）', () => {
  it('ハンドラを文字列で書く束縛を、束縛の位置で error にする', () => {
    const html = statePage('  code: "",', '<button data-wcs="attr.onClick: code">x</button><li data-wcs="attr.onmouseover#ro: code"></li>');
    const found = of(html, WcsDiagnosticCode.TemplateSyntax);
    expect(found.map((d) => [d.severity, textOf(html, d)])).toEqual([['error', 'attr.onClick'], ['error', 'attr.onmouseover']]);
    expect(found[0].message).toContain('attr.onClick: writes a handler as a string');
    expect(found[0].message).toContain('Bind the event instead: onclick: with a method of the state');
    expect(of(html, WcsDiagnosticCode.TemplateSyntax, 'ja')[0].message).toContain('@wcstack/state 5.0 はこの束縛を拒み');
  });

  it('ほかの attr.、on で始まるだけの名前、イベントの束縛、data-wcs-ignore の中は言わない', () => {
    const html = statePage(
      '  label: "",\n  go() {},\n  code: "",',
      `<button data-wcs="attr.title: label; attr.on-air: label; onclick: go">x</button>
<div data-wcs-ignore><button data-wcs="attr.onclick: code">y</button></div>`,
    );
    expect(of(html, WcsDiagnosticCode.TemplateSyntax)).toEqual([]);
  });
});

// 5.0 removed `#sync=`: the state refuses it as an unknown modifier (#33) as the bindings are planned (state's dom/plan.ts).
// 4.34 did not announce it — the removal was decided after it (docs/migration-v5.md#sync-removed)
describe('#sync=（5.0 で外した — wcs/template-syntax の error）', () => {
  it('修飾子の位置で error にし、5.0 で外れたと言う（call も connect も、ほかの修飾子と並べても、空白があっても）', () => {
    const html = statePage(
      '  v: null,\n  go() {},',
      `<input data-wcs="value#init=element,sync=connect: v"><input data-wcs="value#sync=call: v">
<button data-wcs="onclick#prevent, sync = call: go">x</button>`,
    );
    const found = of(html, WcsDiagnosticCode.TemplateSyntax);
    expect(found.map((d) => [d.severity, textOf(html, d)])).toEqual([['error', 'sync=connect'], ['error', 'sync=call'], ['error', 'sync = call']]);
    expect(found[0].message).toBe('The #sync=connect modifier was removed in 5.0: an element is connected when its bindings are made, in a row and a branch too, and its value is read then. @wcstack/state 5.0 refuses the binding as an unknown modifier, and the page fails to initialize. Take it out (docs/migration-v5.md#sync-removed)');
    expect(of(html, WcsDiagnosticCode.TemplateSyntax, 'ja')[0].message).toContain('修飾子 #sync=connect は 5.0 で外れました');
  });

  it('#init= と、値の無い sync・sync を名前に含むだけの束縛、修飾子を取らない左辺、data-wcs-ignore の中は言わない', () => {
    const html = statePage(
      '  v: null,\n  sync: null,\n  rows: [],',
      `<input data-wcs="value#init=element: v; value#ro: sync"><span data-wcs="textContent: sync"></span>
<template data-wcs="for: rows"><input data-wcs="value#init=element: .v"></template>
<div data-wcs-ignore><input data-wcs="value#sync=connect: v"></div>`,
    );
    expect(of(html, WcsDiagnosticCode.TemplateSyntax)).toEqual([]);
  });
});

describe('$behavior の 2 つ（5.0 で外した）', () => {
  it('wcs/behavior-invalid の error になる', () => {
    const html = statePage('  $behavior: { sameValueGuard: false, enableDirectionalInitialSync: false, enableMustache: false },');
    expect(of(html, WcsDiagnosticCode.BehaviorInvalid).map((d) => [d.severity, textOf(html, d)]))
      .toEqual([['error', 'sameValueGuard'], ['error', 'enableDirectionalInitialSync']]);
  });
});

// state's v5-migration add-on (4.34's notices) is gone in 5.0: the manifest's `features` no longer lists it
describe('後付け v5-migration（5.0 で外した）', () => {
  it('features= と $features の名前を wcs/feature-unknown の error にし、5.0 で外れたと言う', () => {
    const html = `<wcs-state features="scopes v5-migration"><script type="module">
export default {
  $features: ["temporal", "v5-migration"],
};
</script></wcs-state>`;
    const found = of(html, WcsDiagnosticCode.FeatureUnknown);
    expect(found.map((d) => [d.severity, textOf(html, d)])).toEqual([['error', 'v5-migration'], ['error', 'v5-migration']]);
    for (const d of found) expect(d.message).toContain('"v5-migration" is an add-on 5.0 removed');
    expect(found[0].message).toContain('docs/migration-v5.md#v5-migration-removed');
    expect(of(html, WcsDiagnosticCode.FeatureUnknown, 'ja')[0].message).toContain('5.0 で外れた後付け');
  });

  it('ほかの知らない名前は、今までどおりの文面（名前の一覧ともしかして）', () => {
    const html = statePage('  $features: ["temporl"],');
    const [d] = of(html, WcsDiagnosticCode.FeatureUnknown);
    expect(d.message).toContain('"temporl" is not an add-on');
    expect(d.message).not.toContain('5.0 removed');
  });
});
