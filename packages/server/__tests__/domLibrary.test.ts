import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Window as HappyDomWindow } from 'happy-dom';
import type { GlobalsWindow } from '../src/exports';

const loads = vi.hoisted(() => ({ count: 0 }));
vi.mock('@wcstack/happy-dom', async (importOriginal) => {
  loads.count++;
  return await importOriginal();
});

const page = (n: number) => `<wcs-state json='{"n":${n}}'></wcs-state><p data-wcs="textContent: n"></p>`;
const shown = (html: string) => html.match(/<p[^>]*>(\d)<\/p>/)?.[1];
const bootstrap = async () => (await import('../../state/src/exports')).bootstrapState();

/**
 * 描画に使う DOM のライブラリ（@wcstack/happy-dom）。最初の描画が、利用者の happy-dom の window がすでにあれば
 * それで描き、無ければこれを読む（数百 ms かかる）。どのテストも、server と state を評価し直したところから始める。
 * vitest の `environment: 'happy-dom'` の下でのことは domLibrary.environment.test.ts
 */
describe('描画に使う DOM のライブラリ', () => {
  let window: HappyDomWindow;

  beforeEach(() => {
    vi.resetModules();
    loads.count = 0;
    window = new HappyDomWindow();
  });
  afterEach(() => window.happyDOM.close());

  it('server の import では読まず、最初の描画が 1 度だけ読む', async () => {
    const { renderToString } = await import('../src/exports');
    expect(loads.count).toBe(0);
    const options = { bootstraps: [bootstrap] };
    const pages = await Promise.all([renderToString(page(1), options), renderToString(page(2), { ...options, concurrent: true })]);
    expect(pages.map(shown)).toEqual(['1', '2']);
    expect(shown(await renderToString(page(3), options))).toBe('3');
    expect(loads.count).toBe(1);
  });

  it('利用者の happy-dom の window で、waitForReady・setInnerHTML・installGlobals を使う間は読まない（@wcstack/testing）。その後の描画も、そのライブラリで描く', async () => {
    const server = await import('../src/exports');
    // 型も、利用者の happy-dom の Window を受け付ける
    const accepted: GlobalsWindow = window;
    const restore = server.installGlobals(accepted);
    try {
      expect(globalThis.document).toBe(window.document);
      await bootstrap();
      server.setInnerHTML(document.body, page(4));
      await server.waitForReady(document.body);
      expect(shown(document.body.innerHTML)).toBe('4');
      // グローバルに置いたままの描画は、自分の window で描き、置かれていたものへ戻す
      expect(shown(await server.renderToString(page(5), { bootstraps: [bootstrap] }))).toBe('5');
      expect(globalThis.document).toBe(window.document);
      expect(shown(document.body.innerHTML)).toBe('4');
    } finally {
      document.body.replaceChildren();
      restore();
    }
    expect(shown(await server.renderToString(page(6), { bootstraps: [bootstrap] }))).toBe('6');
    expect(loads.count).toBe(0);
  });

  it('installGlobals で置いた window を戻してからの最初の描画も、そのライブラリで描く（要素のクラスは、もうその上で評価されている）', async () => {
    const { installGlobals, renderToString } = await import('../src/exports');
    const restore = installGlobals(window);
    try {
      await bootstrap();
    } finally {
      restore();
    }
    expect(shown(await renderToString(page(7), { bootstraps: [bootstrap] }))).toBe('7');
    expect(loads.count).toBe(0);
  });
});
