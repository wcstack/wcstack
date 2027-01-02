import { describe, expect, it } from 'vitest';
import { validateDocument } from '../src/core/validateDocument';
import { validateSubsetDeclarations } from '../src/service/subsetDeclarationValidator';

/**
 * `$subsets` の宣言（@wcstack/state 5.8）。ランタイムが読み込みで throw するもの（list-keys.ts の subsetsOf / declareSubsets）は error、
 * 状態定義に無い一覧は warning。
 */
const page = (body: string, before = ''): string => `${before}<wcs-state><script type="module">export default { items: [{ id: 1, on: true }], get filtered() { return this.items.filter((x) => x.on); }, ${body} };</script></wcs-state>`;
const said = (html: string, schema = false) => validateSubsetDeclarations(html, 'wcs-state', 'en', schema).map((d) => `${d.severity} ${html.slice(d.start, d.end)}: ${d.message}`);
const KEYS = '$listKeys: { items: "id" }';

describe('validateSubsetDeclarations', () => {
  it('正しい宣言には何も言わない（$indexOf と元の行を読む getter も）', () => {
    const html = page(`$subsets: { items: ["filtered"] }, ${KEYS}, get "filtered.*.n"() { return this["items.*.id"] + this.$indexOf("items.*"); }`);
    expect(validateDocument(html, { locale: 'en' } as never).filter((d) => d.severity !== 'info')).toEqual([]);
  });
  it('形の誤り', () => {
    for (const v of ['[]', '[...x]', '["items"]', '"items"', 'null']) expect(said(page(`$subsets: ${v}, ${KEYS}`)), v).toEqual([expect.stringContaining('error $subsets: $subsets maps')]);
    for (const v of ['"filtered"', '{}', '[1]', '["filtered", null]']) expect(said(page(`$subsets: { items: ${v} }, ${KEYS}`)), v).toEqual([expect.stringContaining('error items: $subsets maps')]);
    expect(said(page(`$subsets: { items() {} }, ${KEYS}`))).toEqual([expect.stringContaining('error items: $subsets maps')]);
  });
  it('元の一覧に $listKeys が無い、自分自身の部分集合', () => {
    expect(said(page('$subsets: { items: ["filtered"] }'))).toEqual(['error items: $subsets "items" needs $listKeys "items": its rows are found by their key (the runtime throws at load)']);
    expect(said(page('$subsets: { items: ["filtered"] }, $listKeys: { filtered: "id" }'))).toHaveLength(1);
    expect(said(page(`$subsets: { items: ["items"] }, ${KEYS}`))).toEqual(['error items: "items" is declared a subset of itself (the runtime throws at load)']);
  });
  it('状態定義に無い一覧は warning。スプレッド・ボリューム・schema があれば言わない', () => {
    const typo = `$subsets: { items: ["filterd", "columns.*.cards"] }, ${KEYS}`;
    expect(said(page(typo))).toEqual(['warning items: "filterd" in $subsets does not exist in the state definition (the declaration does nothing)', expect.stringContaining('"columns.*.cards"')]);
    expect(said(page('$subsets: { itms: ["filtered"] }, $listKeys: { ...KEYS }'))).toEqual([expect.stringContaining('warning itms: "itms"')]);
    expect(said(page(`...rest, ${typo}`))).toEqual([]);
    expect(said(page(typo, '<wcs-state mount="columns" json="{}"></wcs-state>'))).toEqual([]);
    expect(said(page(typo), true)).toEqual([]);
  });
  it('読めない値は疑わない', () => {
    for (const v of ['SUBSETS', 'make()', '{ items: LIST }', '{ items: [A, "filtered"] }', '{ items: ["filtered"].concat(x) }']) expect(said(page(`$subsets: ${v}, ${KEYS}`)), v).toEqual([]);
    for (const v of ['KEYS', '{ ...KEYS }', '{ [k]: "id" }']) expect(said(page(`$subsets: { items: ["filtered"] }, $listKeys: ${v}`)), v).toEqual([]);
    expect(said(page('...rest, $subsets: { items: ["filtered"] }'))).toEqual([]);
    expect(said(page(`$subsets: { get items() { return ["filtered"]; } }, ${KEYS}`))).toEqual([]);
    expect(said(page('$subsets: { items: ["filtered"] }, $listKeys: { items }'))).toEqual([]);
    expect(said(page('$subsets: undefined'))).toEqual([]);
  });
});
