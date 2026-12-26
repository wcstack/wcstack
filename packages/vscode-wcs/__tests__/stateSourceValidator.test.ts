import { describe, it, expect } from 'vitest';
import { validateStateObjects, validateStateSources } from '../src/service/stateSourceValidator.js';
import { validateDocument } from '../src/core/validateDocument.js';
import { WcsDiagnosticCode } from '../src/core/diagnostics.js';

const files: Record<string, string> = {
  'app/state.js': 'export default { roomName: "A" };',
  'typed.ts': 'export default { roomName: "A" };',
  'data.json': '{ "roomName": "A" }',
};
const reader = (path: string): string | undefined => files[path];

const page = (attrs: string, body = ''): string => `<wcs-state ${attrs}></wcs-state>${body}`;

describe('読めない <wcs-state src>（wcs/state-src-unread — lint の限界の告知）', () => {
  it('/ から始まる src は読めないと src の上で info で言うこと', () => {
    const html = page('src="/booking/app/state.js"');
    const diags = validateStateSources(html, 'wcs-state', 'en', reader);
    expect(diags).toHaveLength(1);
    expect(diags[0].code).toBe(WcsDiagnosticCode.StateSrcUnread);
    expect(diags[0].severity).toBe('info');
    expect(html.slice(diags[0].start, diags[0].end)).toBe('src="/booking/app/state.js"');
    expect(diags[0].message).toContain('"/booking/app/state.js" cannot be read');
  });

  it('無いファイル・URL・JSON の無いファイルも言うこと', () => {
    for (const src of ['app/nope.js', 'https://cdn.example/state.js', 'missing.json', 'state.mjs']) {
      expect(validateStateSources(page(`src="${src}"`), 'wcs-state', 'ja', reader).map((d) => d.code), src).toEqual([WcsDiagnosticCode.StateSrcUnread]);
    }
  });

  it('読める src（.js・並びの .ts・.json）は何も言わないこと', () => {
    for (const src of ['app/state.js', 'typed.js', 'data.json']) {
      expect(validateStateSources(page(`src="${src}"`), 'wcs-state', 'en', reader), src).toEqual([]);
    }
  });

  it('bind-component・state= の要素と、読む口の無い検査は対象にしないこと', () => {
    expect(validateStateSources(page('bind-component="state" src="/x.js"'), 'wcs-state', 'en', reader)).toEqual([]);
    expect(validateStateSources(page('state="main" src="/x.js"'), 'wcs-state', 'en', reader)).toEqual([]);
    expect(validateStateSources(page('src="/x.js"'), 'wcs-state', 'en')).toEqual([]);
  });

  it('validateDocument では 1 回だけ出し、読めない state の束縛はこれまでどおり検査しないこと', () => {
    const html = page('src="/booking/app/state.js"', '<p data-wcs="textContent: roomNmae"></p>');
    const diags = validateDocument(html, { fileReader: reader, locale: 'en' });
    expect(diags.map((d) => d.code)).toEqual([WcsDiagnosticCode.StateSrcUnread]);
    // the same page with a src the reader reads reports the typo instead
    const readable = validateDocument(page('src="app/state.js"', '<p data-wcs="textContent: roomNmae"></p>'), { fileReader: reader, locale: 'en' });
    expect(readable.map((d) => d.code)).toEqual([WcsDiagnosticCode.BindingPathMissing]);
  });
});

describe('オブジェクトでない状態（wcs/state-not-object — 5.0 は #56 で初期化に失敗する、#867）', () => {
  const objects = (html: string, extra: Record<string, string> = {}) =>
    validateStateObjects(html, 'wcs-state', 'en', (path) => extra[path] ?? files[path]);

  it('json= の null・配列・数値・文字列を json= の上で error で言い、何であるかを名指すこと', () => {
    for (const [json, kind] of [['null', 'null'], ['[{"name":"a"}]', 'an array'], ['3', 'a number'], ['"x"', 'a string']]) {
      const html = page(`json='${json}'`);
      const diags = objects(html);
      expect(diags.map((d) => [d.code, d.severity]), json).toEqual([[WcsDiagnosticCode.StateNotObject, 'error']]);
      expect(html.slice(diags[0].start, diags[0].end)).toBe(`json='${json}'`);
      expect(diags[0].message).toContain(`must be an object, not ${kind}`);
    }
  });

  it('state= が指す JSON の script（ログインしていない利用者の null）を、その <wcs-state> の開始タグの上で言うこと', () => {
    const html = '<script type="application/json" id="init">null</script><wcs-state mount="user" state="init"></wcs-state>';
    const diags = objects(html);
    expect(diags.map((d) => d.code)).toEqual([WcsDiagnosticCode.StateNotObject]);
    expect(html.slice(diags[0].start, diags[0].end)).toBe('<wcs-state mount="user" state="init">');
    expect(diags[0].message).toContain('<script id="init">');
  });

  it('.json の src を読めれば、その中身も見ること（ja の文面）', () => {
    const html = page('src="list.json"');
    const diags = validateStateObjects(html, 'wcs-state', 'ja', (path) => (path === 'list.json' ? '[1, 2]' : undefined));
    expect(diags.map((d) => d.code)).toEqual([WcsDiagnosticCode.StateNotObject]);
    expect(html.slice(diags[0].start, diags[0].end)).toBe('src="list.json"');
    expect(diags[0].message).toContain('配列');
  });

  it('オブジェクト・空の script・JSON でない文字列・モジュール・bind-component・読めない src は言わないこと', () => {
    expect(objects(page(`json='{"name":""}'`))).toEqual([]);
    expect(objects('<script type="application/json" id="e">  </script><wcs-state state="e"></wcs-state>')).toEqual([]);
    // (JSON でない文字列は wcs/state-json-invalid が言う — recipeAppLint.test.ts)
    expect(objects(page(`json='{bad'`)).filter((d) => d.code === WcsDiagnosticCode.StateNotObject)).toEqual([]);
    expect(objects(page('src="app/state.js"'))).toEqual([]);
    expect(objects(page('src="data.json"'))).toEqual([]);
    expect(objects(page('src="missing.json"'))).toEqual([]);
    expect(objects(page(`bind-component="state" json='null'`))).toEqual([]);
    expect(objects('<wcs-state><script type="module">export default [];</script></wcs-state>')).toEqual([]);
  });

  it('実行時と同じ順に、読まれる 1 つだけを見ること（state= があれば json= は読まれない）', () => {
    expect(objects('<script type="application/json" id="o">{"a":1}</script><wcs-state state="o" json=\'null\'></wcs-state>')).toEqual([]);
  });

  it('validateDocument からも出ること', () => {
    const diags = validateDocument(page(`json='null'`, '<p data-wcs="textContent: name"></p>'), { locale: 'en' });
    expect(diags.filter((d) => d.code === WcsDiagnosticCode.StateNotObject)).toHaveLength(1);
  });
});
