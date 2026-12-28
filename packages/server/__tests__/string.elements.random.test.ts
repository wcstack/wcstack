import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fc } from '../../state/__tests__/string/random';
import { api, both, type ElementsPage } from './stringElements';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', api);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Html = fc.Arbitrary<string>;
/** `html`, this many times in ten. */
const some = (tenths: number, html: Html | string): Html =>
  fc.oneof({ weight: 10 - tenths, arbitrary: fc.constant('') }, { weight: tenths, arbitrary: typeof html === 'string' ? fc.constant(html) : html });
const join = (...parts: (Html | string)[]): Html => fc.tuple(...parts.map((x) => (typeof x === 'string' ? fc.constant(x) : x))).map((l) => l.join(''));
const many = (html: Html, max: number): Html => fc.tuple(fc.array(html, { minLength: 1, maxLength: max }), fc.constantFrom('', ' ', '\n')).map(([l, gap]) => l.join(gap));

const TO = ['/', '/a', '/a/1', '/b?q=1', '?q=1', '/b/2?r=2&q=1', '/f/x/y', 'https://e.com/p?z=1', '/a#h', '/b/2?'];
const AT = ['/', '/a', '/a/1', '/a/1/x', '/a/z', '/b', '/b/2?q=1&r=2', '/b/2/c', '/f/x/y', '/none', '/g/5', '/a/1/'];

const link = (row: boolean): Html => join(
  '<wcs-link ',
  row ? fc.constantFrom('data-wcs="attr.to: .h"', 'data-wcs="to: .h"') : fc.oneof(fc.constantFrom('data-wcs="attr.to: href"', 'data-wcs="to: href; class.on: u"'), fc.constantFrom(...TO).map((to) => `to="${to}"`)),
  some(3, ' match="prefix"'), some(2, ' query-keys="q"'), some(2, ' current="page"'), some(2, ' aria-label="l&quot;"'), some(2, ' class="k" rel="next"'),
  '>', fc.constantFrom('go', '<b>g</b>', row ? '{{ .t }}' : '{{ name }}', '', ' <i data-wcs="textContent: name"></i> '), '</wcs-link>',
);
// どの要求の結果も自分の path に書く: 2 つが同じ path に書くと、どちらが後に届いたかで HTML が変わる
const REQUESTS = [
  '<wcs-fetch data-wcs="url: url; value: u; loading: loading"></wcs-fetch>',
  '<wcs-fetch url="/api/k/1" data-wcs="value: v; status: st"></wcs-fetch>',
  '<wcs-fetch data-wcs="url: url2; eventToken.value: got; eventToken.error: bad"></wcs-fetch>',
  '<wcs-fetch manual url="/api/k/2" data-wcs="trigger: go; value: w"><wcs-fetch-header name="x-a" data-wcs="value: token"></wcs-fetch-header></wcs-fetch>',
];
const request: Html = fc.constantFrom(...REQUESTS);
/** 同じ要求は、ページに 1 つ */
const once = (html: string): string => REQUESTS.reduce((h, r) => h.split(r).reduce((a, b, i) => a + (i === 1 ? r : '') + b), html);
const bit = (depth: number): Html => fc.oneof(
  fc.constantFrom('<p>{{ name }}</p>', '<span data-wcs="textContent: p.id; class.on: u"></span>', ' text ', '<input data-wcs="value: name">', '<!-- c -->', ' {{ at }} '),
  link(false),
  join('<template data-wcs="for: list"><li>', some(6, link(true)), '{{ .t }}</li></template>'),
  join('<template data-wcs="if: u"><em>{{ u.name }}</em></template>\n<template data-wcs="else:">no ', some(4, link(false)), '</template>'),
  ...(depth > 0 ? [join('<div>', bit(depth - 1), bit(depth - 1), '</div>')] : []),
);
/** What is only in the page itself. */
const bits = (max: number): Html => many(fc.oneof({ weight: 5, arbitrary: bit(2) }, { weight: 1, arbitrary: request }), max);

type Tree = [path: string, inner: Tree[]][];
const TREE: Tree = [['/', []], ['/a', [['', []], [':id(int)', [['x', []]]], [':w', []]]], ['/b', [[':id', [['c', []]]]]], ['/f/*', []], ['/g/:n(int)', []]];
const routes = (tree: Tree): Html => join(...tree.map(([path, inner]) => some(8, join(
  `<wcs-route ${path === '' ? 'index' : `path="${path}"`} name="r${path.length}"`, some(1, ' guard="/"'), '>', some(8, bits(3)),
  inner.length === 0 ? '' : fc.oneof({ weight: 3, arbitrary: routes(inner) }, { weight: 1, arbitrary: join('<wcs-layout layout="L" name="n">', routes(inner), '<b slot="s">{{ name }}</b></wcs-layout>') }),
  some(4, bits(2)), '</wcs-route>', fc.constantFrom('', '\n'),
))));
const outputs: Html = fc.subarray(['typedParams: p', 'params: pp', 'routeName: name', 'path: at', 'searchParams: q']).map((l) => (l.length === 0 ? '' : ` data-wcs="${l.join('; ')}"`));

const pages: fc.Arbitrary<ElementsPage> = fc.record({
  at: fc.constantFrom(...AT),
  state: fc.tuple(fc.constantFrom(...TO), fc.constantFrom('t', 'bad'), fc.boolean()).map(([href, kind, runs]) => `{p:{},pp:{},token:"t",name:"N&<",at:"",q:{},u:null,v:null,w:null,st:0,loading:false,go:false,n:0,err:null,href:${JSON.stringify(href)},list:[{t:"a<",h:"/a/1"},{t:"",h:"/b/2?q=1"}],
    get url(){return this.p.id?"/api/u/"+this.p.id:null},get url2(){return this.n<2?"/api/${kind}/"+(this.n+1):null},
    $eventTokens:["got","bad"],$on:{got(s,e){if(e.detail){s.n++;s.list=e.detail.list}},bad(s,e){if(e.detail){s.n=9;s.err=e.detail.status}}}${runs ? ',async $connectedCallback(){this.go=true}' : ''}}`),
  html: join(
    some(5, join('<nav>', bits(3), '</nav>')), '<main><wcs-router enable-ssr', outputs, '>', fc.constantFrom('', ' '), '<template>', some(2, '<hr>'), routes(TREE),
    some(9, join('<wcs-route fallback name="nf">', bits(2), '</wcs-route>')), '</template></wcs-router>', some(8, fc.constantFrom('<wcs-outlet></wcs-outlet>', ' <wcs-outlet></wcs-outlet>')), '</main>', bits(2),
    '<template id="L"><main><slot></slot></main><aside><slot name="s"></slot>', bit(1), '</aside></template>',
  ).map(once),
});

// STRING_RUNS で数を増やす。描けないページ（どのルートにも当たらない URL）は、DOM でも失敗する
it('ルートとリンクと要求を無作為に組んだページも、文字列の描画と DOM の描画で同じ', async () => {
  await fc.assert(fc.asyncProperty(pages, async (page) => {
    const [text, dom] = await both(page).catch((error: Error): [string, string] => {
      if (!/no route of the/.test(error.message)) throw error;
      return ['', ''];
    });
    expect(text).toEqual(dom);
  }), { numRuns: Number(process.env.STRING_RUNS ?? 100) });
}, 600_000);
