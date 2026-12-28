import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from '../src/exports';
import { DOM_DIFFERS, draw, PAGES, withState } from '../../state/__tests__/string/pages';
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

  // happy-dom（@wcstack/happy-dom）が直ったら落ちる: そのときは PAGES に移す
  it.each(DOM_DIFFERS)('ブラウザに合わせていて、server の DOM とは違う: $name', async (page) => {
    expect(normalize(await draw(page))).not.toBe(normalize(await renderToString(withState(page))));
  });
});
