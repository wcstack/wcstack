import { describe, it, expect, beforeAll } from 'vitest';
import { renderToString } from '../src/render';

/**
 * 描画の途中で、ほかの描画が `@wcstack/state` のアドオンを入れるとき（`/core` と `features/*` を使うサーバー）。
 *
 * アドオンはプロセスに入る。描画ごとではないので、入れた時から、進んでいる描画にも効く。完全版の `bootstrapState()`
 * は最初の呼び出しで全部入れるので、この形にはならない。入れるのは 1 度きりなので、ほかのテストとファイルを分け、
 * 描画は beforeAll で 1 度だけ流す。
 *
 * 気にしていたのは登録簿の一覧である。ssr アドオンは、入るときに、それまでに `<wcs-state>` を定義した登録簿へ
 * `<wcs-ssr>` を定義する。server は描画の終わりに `reset()` でその一覧を空にするので、先に終わった描画が、
 * 進んでいる描画の分まで消すおそれがあった。実際には、`reset()` を持つのは ssr アドオン自身なので、入るまでは
 * 誰も一覧を空にしない。
 */
type Gate = 'load' | 'connected';
const GATE = 'wcsConcurrentGate';
const g = globalThis as Record<string, unknown> & { customElements: CustomElementRegistry };

const page = (name: string, { attrs = '', filter = '' } = {}): string =>
  `<wcs-state${attrs}><script type="module">await globalThis.${GATE}?.("${name}", "load"); ` +
  `export default { n: 0, v: "", xs: [], async $connectedCallback() { await globalThis.${GATE}?.("${name}", "connected"); ` +
  `this.n = 1234.5; this.v = "typed"; this.xs = [1, 2]; } };</script></wcs-state>` +
  `<p>{{ n${filter} }}</p><input data-wcs="value: v"><ul><template data-wcs="for: xs"><li>{{ . }}</li></template></ul>`;
/** ページの名前が入っている状態のスクリプトを除く（ページの間で比べるため） */
const body = (html: string): string => html.replace(/<script type="module">.*?<\/script>/s, '');

const bootstrapCore = async (): Promise<void> => {
  (await import('@wcstack/state/core')).bootstrapState();
};
const installAddons = async (): Promise<void> => {
  const { installFeatures } = await import('@wcstack/state/core');
  installFeatures([(await import('@wcstack/state/features/formats')).default, (await import('@wcstack/state/features/ssr')).default]);
};

describe('renderToString — concurrent: 描画の途中で、ほかの描画がアドオンを入れる', () => {
  /** アドオンが入る前に、1 つで描いた HTML */
  let before: string;
  /** 束縛ができた後（$connectedCallback の中）で止まっている間に、アドオンが入った描画 */
  let bound: string;
  /** 束縛を作る前（状態の読み込みの中）で止まっている間に、アドオンが入った描画 */
  let loading: string;
  /** アドオンを入れた描画と、その後の描画 */
  let installer: string;
  let later: string;
  let laterAlone: string;
  /** 進んでいた 2 つの描画の登録簿に `<wcs-ssr>` があるか: 入る直前と、入った直後 */
  const defined: Record<'before' | 'after', boolean[]> = { before: [], after: [] };

  beforeAll(async () => {
    before = body(await renderToString(page('before'), { bootstraps: [bootstrapCore] }));

    const at: Record<string, Gate> = { bound: 'connected', loading: 'load' };
    const entered: Record<string, () => void> = {};
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    g[GATE] = (name: string, gate: Gate) => {
      if (at[name] !== gate) return undefined;
      entered[name]();
      return held;
    };
    const registries: CustomElementRegistry[] = [];
    const start = async (name: string): Promise<{ out: Promise<string> }> => {
      const inPage = new Promise<void>((resolve) => (entered[name] = resolve));
      const out = renderToString(page(name), { concurrent: true, bootstraps: [bootstrapCore, () => { registries.push(g.customElements); }] });
      // a failure before the gate rejects `out`: do not wait for the gate then
      await Promise.race([inPage, out]);
      return { out };
    };
    const hasSsr = (): boolean[] => registries.map((registry) => registry.get('wcs-ssr') !== undefined);

    try {
      const boundRender = await start('bound');
      const loadingRender = await start('loading');
      // a render that ends while the two are in progress, before the add-on is there
      expect(body(await renderToString(page('ended'), { concurrent: true, bootstraps: [bootstrapCore] }))).toBe(before);

      const install = async (): Promise<void> => {
        defined.before = hasSsr();
        await installAddons();
        defined.after = hasSsr();
      };
      const snapshotPage = (name: string) => page(name, { attrs: ' enable-ssr', filter: '|locale(de-DE)' });
      installer = body(await renderToString(snapshotPage('installer'), { concurrent: true, bootstraps: [install, bootstrapCore] }));
      release();
      bound = body(await boundRender.out);
      loading = body(await loadingRender.out);
      later = body(await renderToString(snapshotPage('later'), { concurrent: true, bootstraps: [bootstrapCore] }));
      laterAlone = body(await renderToString(snapshotPage('laterAlone'), { bootstraps: [bootstrapCore] }));
    } finally {
      release();
      delete g[GATE];
    }
  });

  it('束縛ができた後の描画の HTML は、アドオンが入る前に 1 つで描いたときと同じ', () => {
    expect(before).toBe('<wcs-state></wcs-state><p>1234.5</p><input data-wcs="value: v"><ul><li>1</li><li>2</li><!--wcs-for--></ul>');
    expect(bound).toBe(before);
  });

  it('束縛を作る前の描画の HTML には、ssr アドオンの文の目印（コメント）だけが増える', () => {
    expect(loading).toContain('<p><!--wcs-t:n-->1234.5<!--wcs-/t--></p>');
    expect(loading.replace(/<!--wcs-(?:t:n|\/t)-->/g, '')).toBe(before);
  });

  it('進んでいる描画の登録簿にも <wcs-ssr> を定義する（ほかの描画が先に終わっていても、その登録簿を忘れていない）', () => {
    expect(defined).toEqual({ before: [false, false], after: [true, true] });
  });

  it('入れた描画と、その後の描画は、アドオンの filter とスナップショットを使える', () => {
    expect(installer).toContain('<wcs-ssr version=');
    expect(installer).toContain('-->1.234,5<!--wcs-/t-->');
    expect(installer).toContain('<input data-wcs="value: v" value="typed">');
    expect(later).toBe(installer);
    expect(laterAlone).toBe(installer);
  });
});
