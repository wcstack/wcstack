import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderToString } from '../src/exports';
import { draw, withState } from '../../state/__tests__/string/pages';
import { fc, pages } from '../../state/__tests__/string/random';
import { normalize } from './stringPages';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

// 違うページが見つかると、fast-check がいちばん小さいものまで縮めて出す。STRING_RUNS で数を増やす
it('無作為に作ったページも、文字列の描画と DOM の描画で同じ', async () => {
  await fc.assert(fc.asyncProperty(pages, async (page) => {
    expect(normalize(await draw(page))).toBe(normalize(await renderToString(withState(page))));
  }), { numRuns: Number(process.env.STRING_RUNS ?? 300) });
}, 600_000);
