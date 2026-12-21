import { describe, it, expect, beforeAll } from 'vitest';
import { renderToString } from '../src/render';

/**
 * `@wcstack/state` の設定（`bootstrapState(config)`）と、同時に進む描画。
 *
 * 設定はモジュールに 1 つで、AsyncLocalStorage では切り替わらない。README は「同時に描くページには同じ設定を渡す」と
 * 決めている。ここでは、その決まりの中で成り立つことと、決まりを外れると何が起きるかを確かめる。
 *
 * 設定はプロセスに残るので、ほかのテストとファイルを分けた。スナップショット（`enable-ssr`）を使わない理由は
 * render.concurrent.test.ts と同じ（テンプレートの id の連番）。
 */
type Config = { bindAttributeName?: string; commentForPrefix?: string; locale?: string; tagNames?: { state?: string } };
const DEFAULTS = { bindAttributeName: 'data-wcs', commentForPrefix: 'wcs-for', locale: 'en', tagNames: { state: 'wcs-state' } } satisfies Config;

/** 既定に `config` を重ねて渡す（渡さなかったものは、前の描画の設定のまま残るため） */
const bootstrapWith = (config: Config) => async (): Promise<void> => {
  const { bootstrapState } = await import('@wcstack/state');
  bootstrapState({ ...DEFAULTS, ...config });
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
    await renderToString('<p>warm</p>', { concurrent: true, bootstraps: [bootstrapWith({})] });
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

  it('設定の違うページは、どれにも concurrent を付けなければ混ざらない（同時に進む描画を使った後でも）', async () => {
    const outs = await Promise.all([
      renderToString(page('data-wcs="textContent: n|locale"'), { bootstraps: [bootstrapWith({ locale: 'de-DE' })] }),
      renderToString(page('data-wcs="textContent: n|locale"'), { bootstraps: [bootstrapWith({ locale: 'en-US' })] }),
      renderToString(page('data-b="textContent: n|locale"'), { bootstraps: [bootstrapWith({ locale: 'de-DE', bindAttributeName: 'data-b' })] }),
    ]);
    expect(outs.map((html) => text(html, 'n'))).toEqual(['1.234,5', '1,234.5', '1.234,5']);
  });

  /**
   * ここからは、決まりを外れたときの今の動きを固定する。黙って違う HTML になる（エラーも警告も出ない）。
   * 設定が描画ごとになったら、期待値をそれぞれの設定のものに変え、README の `concurrent` の項も直す。
   */
  describe('設定の違うページを同時に描くと、先のページは後のページの設定で描かれる（README の concurrent の制限）', () => {
    const hold = `await globalThis.${HOLD}();`;

    it.each([
      ['concurrent の描画', true],
      ['concurrent の無い描画 — 同時に進む描画とは順番を待たない', false],
    ])('locale（先のページは %s）', async (_name, concurrent) => {
      const bind = 'data-wcs="textContent: n|locale"';
      const [first, second] = await overlap(
        () => renderToString(page(bind, hold), { concurrent, bootstraps: [bootstrapWith({ locale: 'de-DE' })] }),
        () => renderToString(page(bind), { concurrent: true, bootstraps: [bootstrapWith({ locale: 'en-US' })] }),
      );
      expect(text(second, 'n')).toBe('1,234.5');
      // its own setting would give 1.234,5
      expect(text(first, 'n')).toBe('1,234.5');
    });

    it('bindAttributeName（先のページの束縛は 1 つも作られない）', async () => {
      const [first, second] = await overlap(
        () => renderToString(page('data-a="textContent: n"', hold), { concurrent: true, bootstraps: [bootstrapWith({ bindAttributeName: 'data-a' })] }),
        () => renderToString(page('data-b="textContent: n"'), { concurrent: true, bootstraps: [bootstrapWith({ bindAttributeName: 'data-b' })] }),
      );
      expect(text(second, 'n')).toBe('1234.5');
      // its own setting would give 1234.5
      expect(text(first, 'n')).toBe('');
    });
  });
});
