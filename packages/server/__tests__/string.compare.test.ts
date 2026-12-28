import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from '../src/exports';
import { draw, PAGES, withState } from '../../state/__tests__/string/pages';
import { normalize } from './stringPages';

// DOM を使わない描画（@wcstack/state/string）は、server の DOM と同じ HTML を書く（docs/server-lite-design.ja.md §7）
describe('文字列の描画と DOM の描画', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(PAGES)('$name', async (page) => {
    const [text, dom] = [await draw(page), await renderToString(withState(page))];
    expect(normalize(text)).toBe(normalize(dom));
  });
});
