/**
 * storageKeyValidator.test.ts — `<wcs-storage>` のキーは 5.0 で `storage-key`（プロパティは storageKey）だけ。`key` を渡した
 * 要素にはキーが無く、何も読み込まず、何も保存しない（docs/migration-v5.md#storage-key）。ランタイムの要素が同じ code で言う
 * （packages/storage の keyRemoved.test.ts）。4.34 は wcs/v5-migration（info）で予告した。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateDocument } from '../src/core/validateDocument.js';
import { validateStorageKeys } from '../src/service/storageKeyValidator.js';
import { WcsDiagnosticCode, type WcsDiagnostic } from '../src/core/diagnostics.js';

const CODES: readonly string[] = [WcsDiagnosticCode.StorageKeyRemoved, WcsDiagnosticCode.TagMemberUnknown];
const found = (html: string, locale = 'en'): WcsDiagnostic[] =>
  validateDocument(html, { locale }).filter((d) => CODES.includes(d.code));
const textOf = (html: string, d: WcsDiagnostic): string => html.slice(d.start, d.end);
const statePage = (state: string, body = '', head = ''): string => `${head}<wcs-state><script type="module">
export default {
${state}
};
</script></wcs-state>
${body}`;

describe('key 属性', () => {
  it('属性の位置で error にし、storage-key と、キーが無いことを言う', () => {
    const html = statePage('  cart: null,', '<wcs-storage key="cart" data-wcs="value#init=element: cart"></wcs-storage>');
    const diags = found(html);
    expect(diags.map((d) => [d.code, d.severity, textOf(html, d)])).toEqual([['wcs/storage-key-removed', 'error', 'key="cart"']]);
    expect(diags[0].message).toContain('this element has no key: it loads nothing and saves nothing');
    expect(diags[0].message).toContain('Write storage-key="cart"');
    expect(found(html, 'ja')[0].message).toContain('storage-key="cart" と書いてください');
  });

  it('違う storage-key もあれば、使うほうのキーを言う。同じ値なら（古い版のために両方書いた形）言わない', () => {
    const differ = '<wcs-storage key="old" storage-key="new"></wcs-storage>';
    expect(found(differ).map((d) => textOf(differ, d))).toEqual(['key="old"']);
    expect(found(differ)[0].message).toContain('keeps its value under "new" (4.x took the key)');
    expect(found('<wcs-storage key="same" storage-key="same"></wcs-storage>')).toEqual([]);
  });

  it('行のテンプレートの中も同じ。空の key・storage-key・ほかの要素の key は言わない', () => {
    const row = statePage('  rows: [],', '<template data-wcs="for: rows"><wcs-storage key="x"></wcs-storage></template>');
    expect(found(row)).toHaveLength(1);
    const html = statePage(
      '  draftKey: "a",\n  draft: null,\n  rows: [],',
      `<wcs-storage key=""></wcs-storage><wcs-storage storage-key="cart" data-wcs="value#init=element: draft"></wcs-storage>
<wcs-storage-like key="x"></wcs-storage-like>
<template data-wcs="for: rows"><li key="x"></li></template>`,
    );
    expect(found(html)).toEqual([]);
  });
});

describe('束縛', () => {
  it('key: は <wcs-storage> のメンバーでないので wcs/tag-member-unknown（1 回だけ）。storageKey: を言う', () => {
    const html = statePage('  draftKey: "a",\n  draft: null,', '<wcs-storage data-wcs="key: draftKey; value#init=element: draft"></wcs-storage>');
    const diags = found(html);
    expect(diags.map((d) => [d.code, d.severity, textOf(html, d)])).toEqual([['wcs/tag-member-unknown', 'error', 'key']]);
    expect(diags[0].message).toContain('#38');
    expect(diags[0].message).toContain('Write storageKey: with the same path');
    expect(found(html, 'ja')[0].message).toContain('storageKey: と書いてください');
  });

  it('attr.key: は属性 key を書くだけなので wcs/storage-key-removed。storageKey: は言わない', () => {
    const html = statePage('  k: "a",\n  draft: null,', '<wcs-storage data-wcs="attr.key: k"></wcs-storage><wcs-storage data-wcs="storageKey: k; value#init=element: draft"></wcs-storage>');
    expect(found(html).map((d) => [d.code, textOf(html, d)])).toEqual([['wcs/storage-key-removed', 'attr.key']]);
  });

  it('スプレッドの state に <パス>.key があって <パス>.storageKey が無ければ、スロットの名前を言う', () => {
    const body = '<wcs-storage data-wcs="...: store"></wcs-storage>';
    const html = statePage('  store: { key: "cart", value: null },', body);
    const diags = found(html);
    expect(diags.map((d) => [d.code, d.severity, textOf(html, d)])).toEqual([['wcs/storage-key-removed', 'error', '...']]);
    expect(diags[0].message).toContain('Name the slot "store.storageKey"');
    // キーがほかにある（スロット・属性・束縛）か、key のスロットが無ければ言わない
    expect(found(statePage('  store: { key: "cart", storageKey: "cart", value: null },', body))).toEqual([]);
    expect(found(statePage('  store: { value: null },', body))).toEqual([]);
    expect(found(statePage('  store: { key: "cart", value: null },', '<wcs-storage storage-key="cart" data-wcs="...: store"></wcs-storage>'))).toEqual([]);
    expect(found(statePage('  k: "c",\n  store: { key: "cart", value: null },', '<wcs-storage data-wcs="...: store; storageKey: k"></wcs-storage>'))).toEqual([]);
  });

  it('data-wcs-ignore の中の束縛は言わない', () => {
    expect(found(statePage('  k: "a",', '<div data-wcs-ignore><wcs-storage data-wcs="key: k"></wcs-storage></div>'))).toEqual([]);
  });
});

describe('4.x に固定したページ（そこでは key が要素のキー）', () => {
  const page = (src: string): string =>
    statePage('  k: "a",\n  cart: null,', '<wcs-storage key="cart"></wcs-storage><wcs-storage data-wcs="key: k"></wcs-storage>', `<script type="module" src="${src}"></script>\n`);

  it('@wcstack/storage か wcstack の束を 5 より前の major に固定したページには言わない', () => {
    for (const src of [
      'https://esm.run/@wcstack/storage@4.34.0/auto',
      'https://esm.run/@wcstack/storage@4/auto',
      'https://cdn.jsdelivr.net/npm/@wcstack/storage@3.5.4/dist/auto.min.js',
      'https://esm.run/wcstack@4/auto',
    ]) {
      expect(found(page(src)), src).toEqual([]);
    }
  });

  it('固定しない URL、5 以降の固定、ほかのパッケージの固定、コメントの中の固定では言う', () => {
    for (const src of [
      'https://esm.run/@wcstack/storage/auto',
      'https://esm.run/@wcstack/storage@5/auto',
      'https://esm.run/@wcstack/storage@5.0.0-rc.1/auto',
      'https://esm.run/@wcstack/state@4/auto',
      'https://esm.run/wcstack@5.0.0/auto',
    ]) {
      expect(found(page(src)).map((d) => d.code), src).toEqual(['wcs/storage-key-removed', 'wcs/tag-member-unknown']);
    }
    expect(found(`<!-- https://esm.run/@wcstack/storage@4/auto -->${page('https://esm.run/@wcstack/storage/auto')}`)).toHaveLength(2);
  });

  it('リポジトリの examples/homeroom の 4.2.0 のページ（固定した URL で key を書く）には言わない', () => {
    const html = readFileSync(resolve(__dirname, '../../../examples/homeroom/v4.2.0/index.html'), 'utf8');
    expect(html).toContain('<wcs-storage key=');
    expect(found(html).filter((d) => d.code === WcsDiagnosticCode.StorageKeyRemoved)).toEqual([]);
  });
});

describe('<wcs-storage> の無いページ', () => {
  it('何も走査せずに何も言わない', () => {
    expect(validateStorageKeys('<p key="x" data-wcs="key: label"></p>')).toEqual([]);
    expect(validateStorageKeys('')).toEqual([]);
  });

  it('閉じていないタグ（編集中）では落ちない', () => {
    expect(() => found('<wcs-storage key="cart" data-wcs="...: ')).not.toThrow();
  });
});
