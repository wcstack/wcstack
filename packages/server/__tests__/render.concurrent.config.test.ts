import { describe, it, expect, beforeAll } from 'vitest';
import { renderToString } from '../src/render';

/**
 * `@wcstack/state` の設定（`bootstrapState(config)`）と、同時に進む描画。
 *
 * 設定のオブジェクトはプロセスに 1 つだが、server では ssr アドオンが、描画の document ごとの値を読み書きする
 * アクセサにする（packages/state/src/ssr/config.ts）。前は、同時に描くと、先のページが後のページの設定で描かれた。
 *
 * state をソースから読むのは、コミット済みの dist が前のリリースのものだから（render.stateSrc.test.ts と同じ）。
 */
type Config = { bindAttributeName?: string; commentForPrefix?: string; locale?: string; tagNames?: { state?: string; ssr?: string } };

const bootstrapWith = (config?: Config) => async (): Promise<void> => {
  const { bootstrapState } = await import('../../state/src/exports');
  bootstrapState(config);
};
const text = (html: string, id: string) => html.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1];

/** 状態のモジュールの評価を、テストが通すまで止める（束縛はその後に作られる） */
const HOLD = 'wcsConcurrentHold';
const g = globalThis as Record<string, unknown>;
const page = (bind: string, first = ''): string =>
  `<wcs-state><script type="module">${first} export default { n: 0, async $connectedCallback() { ` +
  `await new Promise((r) => setTimeout(r, 5)); this.n = 1234.5; } };</script></wcs-state><p id="n" ${bind}></p>`;

/** `first` の描画を束縛の前で止め、その間に `second` を描き終えてから、`first` を進める */
async function overlap(first: () => Promise<string>, second: () => Promise<string>): Promise<[string, string]> {
  let entered!: () => void;
  let release!: () => void;
  const inFirst = new Promise<void>((resolve) => (entered = resolve));
  const held = new Promise<void>((resolve) => (release = resolve));
  g[HOLD] = () => { entered(); return held; };
  try {
    const a = first();
    // a failure before the hold rejects `a`: do not wait for the hold then
    await Promise.race([inFirst, a]);
    const b = await second();
    release();
    return [await a, b];
  } finally {
    release();
    delete g[HOLD];
  }
}

describe('renderToString — concurrent と、state の設定', () => {
  // the accessors are there from here on: the first concurrent render would wait for a serial one in progress
  beforeAll(async () => {
    await renderToString('<p>warm</p>', { concurrent: true, bootstraps: [bootstrapWith()] });
  });

  it('同じ設定（既定でないもの）を渡すページは、同時に描いても 1 つずつ描いたときと同じ HTML になる', async () => {
    const bootstraps = [bootstrapWith({ bindAttributeName: 'data-x', commentForPrefix: 'x-for', locale: 'de-DE', tagNames: { state: 'x-state' } })];
    const pages = [20, 0, 10].map((wait, i) =>
      `<x-state><script type="module">export default { n: 0, xs: [], async $connectedCallback() { ` +
      `await new Promise((r) => setTimeout(r, ${wait})); this.n = ${i + 1}234.5; this.xs = [${i}, ${i + 1}]; } };</script></x-state>` +
      `<p id="n" data-x="textContent: n|locale"></p><ul><template data-x="for: xs"><li>{{ . }}</li></template></ul>`);
    const alone: string[] = [];
    for (const html of pages) alone.push(await renderToString(html, { bootstraps }));
    expect(alone.map((html) => text(html, 'n'))).toEqual(['1.234,5', '2.234,5', '3.234,5']);
    for (const [i, html] of alone.entries()) expect(html).toContain(`<ul><li>${i}</li><li>${i + 1}</li><!--x-for--></ul>`);

    const together = await Promise.all([...pages, ...pages].map((html) => renderToString(html, { concurrent: true, bootstraps })));
    expect(together).toEqual([...alone, ...alone]);
  });

  it('concurrent の無い描画どうしも、設定が違っても混ざらない（同時に進む描画を使った後でも）', async () => {
    const outs = await Promise.all([
      renderToString(page('data-wcs="textContent: n|locale"'), { bootstraps: [bootstrapWith({ locale: 'de-DE' })] }),
      renderToString(page('data-wcs="textContent: n|locale"'), { bootstraps: [bootstrapWith({ locale: 'en-US' })] }),
      renderToString(page('data-b="textContent: n|locale"'), { bootstraps: [bootstrapWith({ locale: 'de-DE', bindAttributeName: 'data-b' })] }),
    ]);
    expect(outs.map((html) => text(html, 'n'))).toEqual(['1.234,5', '1,234.5', '1.234,5']);
  });

  const hold = `await globalThis.${HOLD}();`;

  it.each([
    ['concurrent の描画', true],
    ['concurrent の無い描画', false],
  ])('設定の違うページを同時に描いても、それぞれの設定で描く: locale（先のページは %s）', async (_name, concurrent) => {
    const bind = 'data-wcs="textContent: n|locale"';
    const [first, second] = await overlap(
      () => renderToString(page(bind, hold), { concurrent, bootstraps: [bootstrapWith({ locale: 'de-DE' })] }),
      () => renderToString(page(bind), { concurrent: true, bootstraps: [bootstrapWith({ locale: 'en-US' })] }),
    );
    expect([first, second].map((html) => text(html, 'n'))).toEqual(['1.234,5', '1,234.5']);
  });

  it('同じく、束縛の属性・目印のコメント・タグの名前（スナップショットの <wcs-ssr> も）', async () => {
    const own = (tag: string, attr: string, first = ''): string =>
      `<${tag} enable-ssr><script type="module">${first} export default { n: 5, xs: [1, 2], on: false }</script></${tag}><p id="n" ${attr}="textContent: n"></p>` +
      `<ul><template ${attr}="for: xs"><li>{{ . }}</li></template></ul><template ${attr}="if: on"><i></i></template>`;
    const a = { bindAttributeName: 'data-a', commentForPrefix: 'a-for', tagNames: { state: 'a-state', ssr: 'a-ssr' } };
    const render = (html: string, config: Config | undefined, concurrent = true) => renderToString(html, { concurrent, bootstraps: [bootstrapWith(config)] });
    const body = (html: string) => html.replace(/<script type="module">.*?<\/script>/s, '');
    const alone = [body(await render(own('a-state', 'data-a'), a, false)), body(await render(own('wcs-state', 'data-wcs'), undefined, false))];
    expect(alone[0]).toMatch(/^<a-ssr version=.*<template id="wcs-t0" data-a="for: xs">/s);
    expect(alone[1]).toMatch(/^<wcs-ssr version=.*<template id="wcs-t0" data-wcs="for: xs">/s);

    const together = await overlap(() => render(own('a-state', 'data-a', hold), a), () => render(own('wcs-state', 'data-wcs'), undefined));
    expect(together.map(body)).toEqual(alone);
  });

  it('設定を渡さないページは、前に描いたページの設定を引き継がない', async () => {
    await renderToString('<p>before</p>', { bootstraps: [bootstrapWith({ locale: 'de-DE', bindAttributeName: 'data-before' })] });
    const read: unknown[] = [];
    const readConfig = async () => { const { locale, bindAttributeName } = (await import('../../state/src/exports')).getConfig(); read.push([locale, bindAttributeName]); };
    const html = await renderToString(page('data-wcs="textContent: n|locale"'), { bootstraps: [bootstrapWith(), readConfig] });
    expect(text(html, 'n')).toBe('1,234.5');
    await readConfig();
    // in the render, and outside any
    expect(read).toEqual([['en', 'data-wcs'], ['en', 'data-wcs']]);
  });

  it('同時に描く多くのページが、それぞれの locale で描かれる', async () => {
    const bind = 'data-wcs="textContent: n|locale"';
    const locales = ['de-DE', 'en-US', 'fr-FR', 'ja-JP', 'de-CH'];
    const jobs = Array.from({ length: 40 }, (_, i) => locales[i % locales.length]);
    const outs = await Promise.all(jobs.map((locale) => renderToString(page(bind), { concurrent: true, bootstraps: [bootstrapWith({ locale })] })));
    expect(outs.map((html) => text(html, 'n')!.replace(/&nbsp;/g, '\u00a0'))).toEqual(jobs.map((locale) => (1234.5).toLocaleString(locale)));
  });
});
