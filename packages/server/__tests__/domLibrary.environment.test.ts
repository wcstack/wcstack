// @vitest-environment happy-dom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { bootstrapState } from '../../state/src/exports';

const loads = vi.hoisted(() => ({ count: 0 }));
vi.mock('@wcstack/happy-dom', async (importOriginal) => {
  loads.count++;
  return await importOriginal();
});

/**
 * vitest の `environment: 'happy-dom'` の下で、setup が bootstrapState() を済ませてから描く（packages/state の README の
 * レシピ 1 と 3）。要素のクラスは環境の happy-dom の HTMLElement を継いでいて、@wcstack/happy-dom の文書はそれを
 * 作れない（TypeError: Illegal constructor）ので、最初の描画は環境のライブラリで描くことにする。環境は
 * document.defaultView を globalThis に書き換えるので、window はそこからは取れない。
 */
describe('vitest の environment: happy-dom の下の描画', () => {
  beforeEach(() => {
    vi.resetModules();
    bootstrapState();
  });

  it.each([
    ['直列', false],
    ['同時', true],
  ])('環境の happy-dom で描き、テストのページは元のまま（%s）', async (_name, concurrent) => {
    expect(document.defaultView).toBe(globalThis);
    const page = document;
    document.body.innerHTML = '<p>the page of the test</p>';
    const { renderToString } = await import('../src/exports');
    const html = await renderToString(
      `<wcs-state enable-ssr json='{"items":["a","b"]}'></wcs-state><ul><template data-wcs="for: items"><li data-wcs="textContent: ."></li></template></ul>`,
      { concurrent, url: 'http://localhost/items', bootstraps: [bootstrapState] },
    );
    expect(html.replace(/<wcs-ssr[\s\S]*<\/wcs-ssr>/, '').match(/<li>[^<]*<\/li>/g)).toEqual(['<li>a</li>', '<li>b</li>']);
    expect(loads.count).toBe(0);
    expect(document).toBe(page);
    expect(document.body.innerHTML).toBe('<p>the page of the test</p>');
  });
});
