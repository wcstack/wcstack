import { it, expect } from 'vitest';
import { renderToString } from '../src/render';

/**
 * 設定を描画ごとにするのは ssr アドオンなので、`/core` だけを使うサーバーでは、設定はプロセスに 1 つのまま。
 * アドオンはプロセスに入るので、ほかのテストとファイルを分けた。state をソースから読む理由は
 * render.concurrent.config.test.ts と同じ。
 */
it('/core だけでは設定の違うページが混ざり、ssr アドオンを入れると混ざらない', async () => {
  const g = globalThis as Record<string, unknown>;
  const page = (attr: string, first = ''): string =>
    `<wcs-state><script type="module">${first} export default { n: 7 };</script></wcs-state><p ${attr}="textContent: n"></p>`;
  const render = (attr: string, first?: string, ssr = false) => renderToString(page(attr, first), {
    concurrent: true,
    bootstraps: [async () => {
      const { bootstrapState, installFeatures } = await import('../../state/src/core');
      if (ssr) installFeatures([(await import('../../state/src/features/ssr')).default]);
      bootstrapState({ bindAttributeName: attr });
    }],
  });
  /** `data-a` のページを束縛の前で止め、その間に `data-b` のページを描き終える */
  const overlap = async (ssr: boolean): Promise<string[]> => {
    let entered!: () => void;
    let release!: () => void;
    const inFirst = new Promise<void>((resolve) => (entered = resolve));
    const held = new Promise<void>((resolve) => (release = resolve));
    g.wcsConcurrentHold = () => { entered(); return held; };
    try {
      const a = render('data-a', 'await globalThis.wcsConcurrentHold();', ssr);
      await Promise.race([inFirst, a]);
      const b = await render('data-b', '', ssr);
      release();
      return [await a, b].map((html) => html.match(/<p [^>]*>([^<]*)<\/p>/)![1]);
    } finally {
      release();
      delete g.wcsConcurrentHold;
    }
  };
  expect(await overlap(false)).toEqual(['', '7']);
  expect(await overlap(true)).toEqual(['7', '7']);
});
