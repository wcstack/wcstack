import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from '../src/exports';
import { members } from '../../state/src/string/members';
import { draw, withState } from '../../state/__tests__/string/pages';
import { normalize } from './stringPages';

// 文字列の描画がプロパティごとに持つ表（packages/state/src/string/members.ts）を、server の DOM と 1 つずつ突き合わせる
const VALUES: Record<string, unknown> = { s: 'zz', e: '', z: null, t: true, f: false, zero: 0, one: 1, n: 3, minus: -2, half: 1.5, digits: '4' };
const VOID = new Set(['img', 'input', 'link', 'source', 'track', 'embed', 'area']);
const WITHIN: Record<string, [string, string]> = {
  td: ['<table><tr>', '</tr></table>'], th: ['<table><tr>', '</tr></table>'],
  option: ['<datalist>', '</datalist>'], optgroup: ['<datalist>', '</datalist>'],
  source: ['<video>', '</video>'], track: ['<video>', '</video>'],
};
/** 比べない値: 型の違う値を受け取ったときのふるまいは DOM の実装ごとに違い、出力の意味は変わらない。 */
function compared(member: string, value: unknown): boolean {
  // happy-dom は colspan="1"、ブラウザは "0"（どちらも 1 列）。meter は範囲に収めた値と比べて、同じなら書かない
  if (/^(?:td|th|ol\.start|li|img\.(?:width|height))|tabIndex$/.test(member)) return [1, 3, '4'].includes(value as never);
  if (/^(?:progress|meter)/.test(member)) return [3, '4'].includes(value as never);
  // happy-dom は文字列でない type を無視し、空にあたる label を消す
  if (member === 'input.type') return typeof value === 'string';
  if (member === 'optgroup.label') return !!value;
  return true;
}

describe('プロパティを属性に写す表と、server の DOM', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([...members().keys()])('%s', async (member) => {
    const [tag, prop] = member.split('.');
    const el = tag === '*' ? 'p' : tag;
    const attr = ({ htmlFor: 'for', className: 'class' } as Record<string, string>)[prop] ?? prop.toLowerCase();
    const [open, close] = WITHIN[el] ?? ['', ''];
    const one = (own: string, key: string): string => `${open}<${el}${own} data-wcs="${prop}: ${key}">${VOID.has(el) ? '' : `</${el}>`}${close}`;
    const keys = Object.keys(VALUES).filter((key) => compared(member, VALUES[key]));
    const html = keys.flatMap((key) => [one('', key), one(` ${attr}="2"`, key)]).join('\n');
    expect(normalize(await draw({ state: VALUES, html })).split('\n')).toEqual(normalize(await renderToString(withState({ state: VALUES, html }))).split('\n'));
  });
});
