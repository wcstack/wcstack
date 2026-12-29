import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderToString } from '../src/render';

/**
 * 種類の違うページを同時に描いて、1 つずつ描いたときの HTML とバイト単位で比べる。
 *
 * どのページもスナップショット（`enable-ssr`）付きで、API の答えを待つ。答えの遅れをばらばらにして、描画を
 * 入り混じらせる。データはホストごとに違うので、ほかのページのものが混ざれば、長さの同じ出力でも違いが出る。
 *
 * state・router・fetch をソースから読むのは、コミット済みの dist が前のリリースのものだから（render.stateSrc.test.ts と同じ）。
 */
const g = globalThis as Record<string, any>;
const bootstraps = [
  async () => (await import('../../state/src/exports')).bootstrapState(),
  async () => (await import('../../router/src/exports')).bootstrapRouter(),
  async () => (await import('../../fetch/src/exports')).bootstrapFetch(),
];

const state = (body: string) => `<wcs-state enable-ssr><script type="module">export default { ${body} };</script></wcs-state>`;
const load = (key: string, url: string) =>
  `async $connectedCallback() { this.${key} = await (await fetch(${JSON.stringify(url)})).json(); }`;

/** ページの本文と、描けたことの目印（データの届いた出力にだけある文字列） */
const PAGES: Record<string, { html: string; path?: string; has: (host: string) => string }> = {
  list: {
    html: state(`items: [], get count() { return this.items.length; }, get "items.*.label"() { return this["items.*.name"] + "!"; }, ${load('items', '/api/items')}`) +
      `<p>{{ count }}</p><ul><template data-wcs="for: items"><li data-wcs="class.even: .even">{{ .label }}` +
      `<template data-wcs="if: .even"><b>even</b></template><template data-wcs="else:"><i>odd</i></template></li></template></ul>`,
    has: (host) => `${host} item 7!`,
  },
  nested: {
    html: state(`groups: [], ${load('groups', '/api/groups')}`) +
      `<template data-wcs="for: groups"><section><h2>{{ .name }}</h2><ol><template data-wcs="for: .items"><li data-wcs="textContent: .name"></li></template></ol></section></template>`,
    has: (host) => `${host} item 2`,
  },
  fields: {
    html: state(`form: { name: "", ok: false, kind: "" }, ${load('form', '/api/form')}`) +
      `<input data-wcs="value: form.name"><input type="checkbox" data-wcs="checked: form.ok">` +
      `<select data-wcs="value: form.kind"><option value="a">A</option><option value="b">B</option></select><p data-wcs="attr.title: form.name; class.ok: form.ok"></p>`,
    has: (host) => `title="${host} name"`,
  },
  volume: {
    html: state(`title: "", ${load('title', '/api/title')}`) +
      // (a volume's own $connectedCallback is not waited for: its data is there from the start)
      `<wcs-state mount="cart"><script type="module">export default { ns: [1, 2], get sum() { return this.ns.reduce((a, b) => a + b, 0); } };</script></wcs-state>` +
      `<p>{{ title }}</p><p>sum {{ cart.sum }}</p><template data-wcs="for: cart.ns"><i>{{ . }}</i></template>`,
    has: (host) => `${host} title`,
  },
  fetched: {
    html: state('rows: null, url: "/api/items"') +
      `<wcs-fetch data-wcs="url: url; value: rows"></wcs-fetch><template data-wcs="if: rows"><ul><template data-wcs="for: rows"><li>{{ .name }}</li></template></ul></template>`,
    has: (host) => `${host} item 3`,
  },
  routed: {
    path: '/items/3',
    html: state(`params: null, title: "", get url() { return this.params?.id ? "/api/item/" + this.params.id : null; }, item: null, ${load('title', '/api/title')}`) +
      `<template id="lay"><header data-wcs="textContent: title"></header><slot></slot></template><nav><wcs-link to="/">top</wcs-link><wcs-link to="/items/3">3</wcs-link></nav>` +
      `<wcs-fetch data-wcs="url: url; value: item"></wcs-fetch>` +
      `<wcs-router enable-ssr data-wcs="typedParams: params"><template><wcs-route path="/"><h1>top</h1></wcs-route>` +
      `<wcs-route path="/items"><wcs-layout layout="lay"><wcs-route path=":id(int)"><wcs-head><title data-wcs="textContent: title"></title></wcs-head>` +
      `<template data-wcs="if: item"><h1 data-wcs="textContent: item.name"></h1></template></wcs-route></wcs-layout></wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>`,
    has: (host) => `${host} item 3</h1>`,
  },
  layoutFile: {
    path: '/',
    html: `<wcs-router enable-ssr><template><wcs-route path="/"><wcs-layout src="/layout.html"><h1>home</h1></wcs-layout></wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>`,
    has: (host) => `<b>${host}</b><h1>home</h1>`,
  },
  still: { html: '<p>no state here</p><custom-tag>kept</custom-tag>', has: () => '<custom-tag>kept</custom-tag>' },
};

const item = (host: string, i: number) => ({ id: i, name: `${host} item ${i}`, even: i % 2 === 0 });
const items = (host: string, n: number) => Array.from({ length: n }, (_, i) => item(host, i));
function answer(url: URL): unknown {
  const { host, pathname } = url;
  if (pathname === '/api/items') return items(host, 8);
  if (pathname === '/api/groups') return [1, 3].map((n) => ({ name: `${host} group ${n}`, items: items(host, n) }));
  if (pathname === '/api/form') return { name: `${host} name`, ok: host.startsWith('a'), kind: 'b' };
  if (pathname === '/api/title') return `${host} title`;
  if (pathname.startsWith('/api/item/')) return item(host, Number(pathname.slice(10)));
  throw new Error(`no answer for ${url.href}`);
}

const realFetch = globalThis.fetch;
let delay: () => number = () => 0;
/** 決まった並びの乱数（落ちた並びを、もう一度走らせて再現できるように） */
function seeded(seed: number): () => number {
  let x = seed;
  return () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
}

beforeAll(() => {
  // a plain assignment, before the first concurrent render: vi.stubGlobal would replace its accessor
  g.fetch = async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'object' && 'url' in input ? input.url : input);
    await new Promise((resolve) => setTimeout(resolve, delay()));
    if (url.pathname === '/layout.html') return new Response(`<b>${url.host}</b><slot></slot>`);
    return new Response(JSON.stringify(answer(url)), { headers: { 'content-type': 'application/json' } });
  };
});
afterAll(() => { g.fetch = realFetch; });

describe('renderToString — 種類の違う多くのページを同時に描く', () => {
  const jobs = ['a.test', 'bb.test', 'ccc.test'].flatMap((host) => Object.entries(PAGES).map(([name, page]) => ({ host, name, page })));
  const render = ({ host, page }: (typeof jobs)[number], concurrent: boolean) =>
    renderToString(page.html, { concurrent, url: `http://${host}${page.path ?? '/'}`, bootstraps });

  it.each([1, 2, 3])('どのページも、1 つずつ描いたときとバイト単位で同じ HTML になる（遅れの並び %i）', async (seed) => {
    delay = () => 0;
    const alone: string[] = [];
    for (const job of jobs) alone.push(await render(job, false));
    for (const [i, { host, name, page }] of jobs.entries()) expect(alone[i], name).toContain(page.has(host));

    const random = seeded(seed);
    delay = () => Math.floor(random() * 15);
    // two of each, in an order that is not the pages'
    const order = [...jobs.keys(), ...jobs.keys()].sort(() => random() - 0.5);
    let now = 0, most = 0;
    const together = await Promise.all(order.map(async (i) => {
      most = Math.max(most, ++now);
      const out = await render(jobs[i], true);
      now--;
      return out;
    }));
    expect(most).toBe(order.length);
    for (const [k, i] of order.entries()) expect(together[k], `${jobs[i].name} (${jobs[i].host})`).toBe(alone[i]);
  });
});
