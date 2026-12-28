import { beforeAll, describe, expect, it } from 'vitest';
import { renderToString } from '../src/render';

/**
 * ルートの本文の直下（要素に包まれていないところ）のテキストの `{{ }}`。クライアントの着地のルートでは state の
 * 最初の走査が束ねるが、サーバーではその走査が router の挿入より先に終わり、波括弧のまま出力された。
 *
 * router と state をソースから読むのは、コミット済みの dist が前のリリースのものだから（render.stateSrc.test.ts と同じ）。
 */
const bootstraps = [
  async () => (await import('../../state/src/exports')).bootstrapState(),
  async () => (await import('../../router/src/exports')).bootstrapRouter(),
];
const router = (route: string) =>
  `<wcs-router enable-ssr data-wcs="path: at"><template><wcs-route path="/a">${route}</wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>`;
/** 値に `{{ }}` を入れる: 値は、マークアップとして読まれてはいけない */
const json = `<wcs-state enable-ssr json='{"at":"","v":"{{ at }}","list":["x","y"]}'></wcs-state>`;
const inline = `<wcs-state enable-ssr><script type="module">export default { at: "", v: "{{ at }}", list: ["x", "y"] };</script></wcs-state>`;
const text = (expr: string, value: string) => `<!--wcs-t:${expr}-->${value}<!--wcs-/t-->`;
const V = text('v', '{{ at }}');

const render = (html: string, path = '/a') => renderToString(html, { url: `http://localhost${path}`, bootstraps });
/** ルート `path` の目印の間 */
const shown = (html: string, path = '/a'): string =>
  html.split(`<!--@@wcs-route-start:${path}-->`)[1].split(`<!--@@wcs-route-end:${path}-->`)[0];

beforeAll(() => renderToString('<p>warm</p>', { bootstraps }));

describe('renderToString — ルートの直下のテキストの {{ }}', () => {
  const body = 'at={{ at }}<p>{{ v }}</p>{{ v }}';
  const expected = `at=${text('at', '/a')}<p>${V}</p>${V}`;

  it.each([
    ['json の状態が router の前', json + router(body)],
    ['script の状態が router の前', inline + router(body)],
    ['json の状態が router の後', router(body) + json],
    ['script の状態が router の後', router(body) + inline],
  ])('値と目印で出力し、値の中の {{ }} は読まない: %s', async (_name, html) => {
    expect(shown(await render(html))).toBe(expected);
  });

  it('束縛のコメントも同じ。ほかのコメントは残る', async () => {
    expect(shown(await render(json + router('<!--@@: v-->|<!--note-->|<!--@@wcs-text: v-->')))).toBe(`${V}|<!--note-->|${V}`);
  });

  it('入れ子のルートの直下も同じ', async () => {
    const html = await render(json + router('out={{ v }}<wcs-route path="b">in={{ v }}</wcs-route>'), '/a/b');
    expect(shown(html, '/a/b')).toBe(`in=${V}`);
    expect(shown(html)).toMatch(`out=${V}`);
  });

  it('レイアウトのテンプレートの直下と、スロットに入る本文の直下も同じ', async () => {
    const html = await render(`${json}<template id="lay">lay={{ v }}<slot></slot></template>${router('<wcs-layout layout="lay">in={{ v }}</wcs-layout>')}`);
    expect(shown(html)).toBe(`<wcs-layout-outlet name="">lay=${V}in=${V}</wcs-layout-outlet>`);
  });

  it('直下の for: / if: と並んでいても、順序は変わらない', async () => {
    const html = shown(await render(json + router('{{ v }}<template data-wcs="for: list"><i>{{ . }}</i></template>{{ v }}')));
    expect(html.replace(/<!--.*?-->/g, '')).toBe('{{ at }}<i>x</i><i>y</i>{{ at }}');
  });

  it('<wcs-state> の無いページでは、書いたまま残る', async () => {
    expect(shown(await render(router(body)))).toBe(body);
  });
});
