import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from '../src/render';

/**
 * `@wcstack/router` がモジュールに持つもの — `<wcs-head>` の積み重ねと最初の `<head>`、レイアウトのファイルの
 * キャッシュ — と、描画。どれも文書ごとに持つ。前はプロセスに 1 つで、同時に描くページだけでなく、1 つずつ
 * 描くページの間でも、前のページのものが次のページに入った。
 *
 * router と state をソースから読むのは、コミット済みの dist が前のリリースのものだから（render.stateSrc.test.ts と同じ）。
 */
const g = globalThis as Record<string, any>;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const bootstraps = [
  async () => (await import('../../state/src/exports')).bootstrapState(),
  async () => (await import('../../router/src/exports')).bootstrapRouter(),
];

/** ルート 1 つ（/p）のページ。`before` は router の前に置くもの */
const page = (route: string, before = ''): string =>
  `${before}<wcs-router enable-ssr><template><wcs-route path="/p">${route}</wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>`;
/** outlet の中の、ルートの目印の間 */
const shown = (html: string): string => html.match(/<!--@@wcs-route-start:\/p-->(.*)<!--@@wcs-route-end:\/p-->/s)![1];

const realFetch = globalThis.fetch;
let asked: string[] = [];
let respond: (url: URL) => Response | Promise<Response>;

beforeAll(async () => {
  // a plain assignment: vi.stubGlobal would replace the accessor the first concurrent render puts there
  g.fetch = async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'object' && 'url' in input ? input.url : input);
    asked.push(url.href);
    return respond(url);
  };
  await renderToString('<p>warm</p>', { concurrent: true, bootstraps });
});
beforeEach(() => { asked = []; });
afterAll(() => { g.fetch = realFetch; });

describe('renderToString — <wcs-layout> と、描画ごとの文書', () => {
  const lay = (content: string) => `<wcs-layout layout="lay"><i>${content}</i></wcs-layout>`;
  const template = (name: string) => `<template id="lay"><b>${name}</b><slot></slot></template>`;

  it('同じ id で中身の違うレイアウトのページを同時に描いても、それぞれのものを使う', async () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    const outs = await Promise.all(names.map((name) =>
      renderToString(page(lay(name), template(name)), { concurrent: true, url: 'http://localhost/p', bootstraps })));
    expect(outs.map(shown)).toEqual(names.map((n) => `<wcs-layout-outlet name=""><b>${n}</b><i>${n}</i></wcs-layout-outlet>`));
  });

  const bySrc = page('<wcs-layout src="/layout.html"><i>page</i></wcs-layout>');
  const expected = (host: string) => `<wcs-layout-outlet name=""><b>${host}</b><i>page</i></wcs-layout-outlet>`;
  const hosts = ['a.test', 'b.test', 'c.test'];

  it.each([
    ['1 つずつ描く', false],
    ['同時に描く', true],
  ])('src のレイアウトは、読み終わるのを待ち、それぞれのページのファイルで描く: %s', async (_name, concurrent) => {
    respond = async (url) => { await sleep(url.host === 'a.test' ? 15 : 3); return new Response(`<b>${url.host}</b><slot></slot>`); };
    const outs = await Promise.all(hosts.map((host) => renderToString(bySrc, { concurrent, url: `http://${host}/p`, bootstraps })));
    expect(outs.map(shown)).toEqual(hosts.map(expected));
    expect(asked.sort()).toEqual(hosts.map((host) => `http://${host}/layout.html`));
  });

  it('src のレイアウトの中の束縛とルートの内容の束縛も、状態の値で描く', async () => {
    respond = async () => { await sleep(5); return new Response('<b data-wcs="textContent: site"></b><slot></slot>'); };
    const state = '<wcs-state enable-ssr><script type="module">export default { site: "News", xs: [1, 2] };</script></wcs-state>';
    const html = await renderToString(
      page('<wcs-layout src="/layout.html"><ul><template data-wcs="for: xs"><li>{{ . }}</li></template></ul></wcs-layout>', state),
      { url: 'http://a.test/p', bootstraps });
    expect(shown(html)).toMatch(/^<wcs-layout-outlet name=""><b data-wcs="textContent: site">News<\/b><ul>/);
    expect(shown(html).match(/<li>.*?<\/li>/gs)!.map((li) => li.replace(/<[^>]*>/g, ''))).toEqual(['1', '2']);
  });

  it('読めないレイアウトは、空の outlet のまま描く（描画は失敗しない）', async () => {
    respond = () => new Response('no', { status: 404 });
    const html = await renderToString(bySrc, { url: 'http://a.test/p', bootstraps });
    expect(shown(html)).toBe('<wcs-layout-outlet name=""></wcs-layout-outlet>');
  });
});

describe('renderToString — <wcs-head> と、描画ごとの文書', () => {
  /** ページのコードから見えた、文書の `<head>` と基準の URL（出力は body だけなので、描画の中で読む） */
  type Seen = { base: string; title: string; metas: string[] };
  const read = (sink: Seen[]) => () => {
    customElements.define('x-read', class extends HTMLElement {
      static hasConnectedCallbackPromise = true;
      connectedCallbackPromise!: Promise<void>;
      connectedCallback() {
        const doc = document;
        this.connectedCallbackPromise = (async () => {
          // 状態が <title> を書くのを待つ（混んだ機械では、決まった時間では足りない）。その後の 20 ms は、
          // 混ざるなら、ほかのページのものが入る時間
          for (let i = 0; doc.title === '' && i < 400; i++) await sleep(5);
          await sleep(20);
          sink.push({ base: doc.baseURI, title: doc.title, metas: [...doc.querySelectorAll('head meta')].map((m) => m.getAttribute('name')!) });
        })();
      }
    });
  };
  const render = async (name: string, baseHref: string, concurrent: boolean): Promise<Seen> => {
    const sink: Seen[] = [];
    const state = `<wcs-state><script type="module">export default { t: "", async $connectedCallback() { ` +
      `await new Promise((r) => setTimeout(r, 5)); this.t = "title ${name}"; } };</script></wcs-state>`;
    const html = page(`<wcs-head><title data-wcs="textContent: t"></title><meta name="only-${name}"></wcs-head><p>${name}</p>`, state) + '<x-read></x-read>';
    await renderToString(html, { concurrent, url: `http://localhost${baseHref}p`, baseHref, bootstraps: [...bootstraps, read(sink)] });
    return sink[0];
  };
  const pages: [string, string][] = [['a', '/'], ['b', '/ja/'], ['c', '/en/']];
  const own = pages.map(([name, baseHref]) => ({ base: `http://localhost${baseHref}`, title: `title ${name}`, metas: [`only-${name}`] }));

  it('後に描いたページの <base> は、そのページのもの（最初に描いたページのものにならない）', async () => {
    const seen: Seen[] = [];
    for (const [name, baseHref] of pages) seen.push(await render(name, baseHref, false));
    expect(seen).toEqual(own);
  });

  it('同時に描いても、<base>・<title>・<meta> が混ざらない', async () => {
    expect(await Promise.all(pages.map(([name, baseHref]) => render(name, baseHref, true)))).toEqual(own);
  });
});
