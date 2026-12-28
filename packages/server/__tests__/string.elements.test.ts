import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, both, drawText, type ElementsPage } from './stringElements';

// fetch と router の要素のあるページも、server の DOM と同じ HTML を書く（docs/server-lite-design.ja.md §7）
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', api);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const router = (routes: string, more = ''): string => `<wcs-router enable-ssr ${more}><template>${routes}</template></wcs-router><wcs-outlet></wcs-outlet>`;
const ROUTES = `<wcs-route path="/">top <wcs-link to="/users">u</wcs-link></wcs-route>
 <wcs-route path="/users" name="users"><h1>U {{ n }}</h1><wcs-route index><p>all</p></wcs-route><wcs-route path=":id(int)" name="user"><b>{{ p.id }}</b><template data-wcs="if: p.id"><i data-wcs="textContent: n"></i></template></wcs-route> after</wcs-route>
 <wcs-route path="/files/*" name="files">{{ at }}</wcs-route><wcs-route path="/secret" guard="/">s</wcs-route>
 <div><wcs-route path="/hook">h<wcs-guard-handler><script type="module">export default () => true</script></wcs-guard-handler></wcs-route></div>
 <wcs-route fallback name="nf"><wcs-head><title data-wcs="textContent: n"></title></wcs-head>nf</wcs-route>`;
const OUTPUTS = 'data-wcs="typedParams: p; routeName: n; path: at; searchParams: q"';
const NAV = `<nav><wcs-link to="/">Home</wcs-link> <wcs-link to="/users" match="prefix" title="t" aria-label="x">Users</wcs-link><wcs-link to="/users/42?q=1">42</wcs-link><wcs-link to="?q=2">q</wcs-link><wcs-link to="https://e.com/a">ext</wcs-link><wcs-link>none</wcs-link><wcs-link to="/users/42?" query-keys="q" current="page">k</wcs-link></nav>`;
const STATE = '{p:{},n:"",at:"",q:{}}';

const PAGES: [name: string, at: string, state: string, html: string, baseHref?: string][] = [
  ['fetch: 応答が次の url を決める', '/', '{u:null,l:false,id:1,get url(){return "/api/u/"+(this.u?Math.min(3,this.u.next??3):this.id)}}', '<wcs-fetch data-wcs="url: url; value: u; loading: l"></wcs-fetch><p>{{ u.name }}</p>'],
  ['fetch: 書いてある url と style', '/', '{u:null,s:0}', '<wcs-fetch url="/api/u/1" style="color: red" data-wcs="value: u; status: s"></wcs-fetch><p>{{ u.name }} {{ s }}</p>'],
  ['fetch: イベントトークン', '/', '{a:0,b:null,$eventTokens:["ok","ng"],$on:{ok(s,e){s.a++;s.b=e.detail.value},ng(s,e){s.a+=10}}}', '<wcs-fetch url="/api/slow/1" data-wcs="eventToken.value: ok; eventToken.error: ng"></wcs-fetch>{{ a }} {{ b.name }}'],
  ['fetch: HTTP のエラー', '/', '{u:0,e:null,s:0,i:null}', '<wcs-fetch data-wcs="value: u; error: e; status: s; errorInfo: i" url="/api/bad/1"></wcs-fetch>{{ e.status }} {{ s }} {{ i.code }}'],
  ['fetch: manual', '/', '{u:null,url:"/api/u/1"}', '<wcs-fetch manual data-wcs="url: url; value: u"></wcs-fetch>{{ u.name }}'],
  ['fetch: trigger と body とヘッダ', '/', '{u:null,url:"/api/slow/1",t:false,b:null,$connectedCallback(){this.b={a:1};this.t=true}}', '<wcs-fetch manual method="post" data-wcs="url: url; body: b; trigger: t; value: u"><wcs-fetch-header name="X-A" value="v"></wcs-fetch-header></wcs-fetch>{{ u.name }}{{ t }}'],
  ['fetch: コマンド', '/', '{u:null,tk:"z",$commandTokens:["go"],$connectedCallback(){this.tk="zz";this.$command.go.emit("/api/slow/2",{method:"PUT",body:{q:1}})}}', '<wcs-fetch manual data-wcs="command.fetch: $command.go; value: u">\n <wcs-fetch-header name="X-A" data-wcs="value: tk"></wcs-fetch-header>\n</wcs-fetch>{{ u.name }}'],
  ['fetch: 本文のタグ', '/', '{u:null}', '<wcs-fetch url="/api/slow/1" method="POST" data-wcs="value: u"><!-- c --><wcs-fetch-body type="text/plain"> hi </wcs-fetch-body></wcs-fetch>{{ u.name }}'],
  ['fetch: スプレッド', '/', '{f:{url:"/api/slow/1",value:null,loading:false,error:null,status:0}}', '<wcs-fetch data-wcs="...: f"></wcs-fetch>{{ f.value.name }} {{ f.status }}'],
  ['fetch: null の url', '/', '{u:1,url:null}', '<wcs-fetch url="/api/slow/1" data-wcs="url: url; value: u"></wcs-fetch>{{ u }}'],
  ['fetch: 行', '/', '{u:null,get rows(){return this.u?.list??[]}}', '<wcs-fetch url="/api/slow/1" data-wcs="value: u"></wcs-fetch><template data-wcs="for: rows"><b>{{ .t }}</b></template>'],
  ['fetch: 既定のヘッダ、class と属性の束縛', '/', '{u:null,y:true,a:"1",h:"v"}', '<wcs-fetch-defaults><wcs-fetch-header name="X-A" data-wcs="value: h"></wcs-fetch-header></wcs-fetch-defaults><wcs-fetch url="/api/u/1" data-wcs="value: u; class.on: y; attr.data-a: a; onclick: go"></wcs-fetch>{{ u.name }}'],
  ['fetch: 知らないメンバはその束縛だけが失敗する', '/', '{u:null,x:1}', '<wcs-fetch url="/api/u/1" data-wcs="nope: x; value: u"></wcs-fetch>{{ u.name }}'],
  ['fetch: 無限スクロール', '/', '{u:null,y:true}', '<wcs-fetch id="f" manual url="/api/u/1" data-wcs="value: u"></wcs-fetch><wcs-infinite-scroll target="f" data-wcs="disabled: y"><i>{{ y }}</i></wcs-infinite-scroll>'],
  ...['/', '/users', '/users/42?q=1', '/users/abc', '/files/a/b%20c', '/users/', '/secret', '/hook'].map((at): [string, string, string, string] => [`router: ${at}`, at, STATE, NAV + router(ROUTES, OUTPUTS)]),
  ['router: outlet が無い', '/users/42', STATE, `<wcs-router enable-ssr ${OUTPUTS}><template>${ROUTES}</template></wcs-router><p>{{ n }}</p>`],
  ['router: enable-ssr が無い', '/users/42', STATE, `<wcs-router ${OUTPUTS}><template>${ROUTES}</template></wcs-router><wcs-outlet></wcs-outlet>{{ n }}|`],
  ['router: basename', '/app/users/42', STATE, router(ROUTES, `basename="/app" ${OUTPUTS}`) + NAV],
  ['router: <base href>', '/app/users/42', STATE, router(ROUTES, OUTPUTS) + NAV, '/app/'],
  ...['/', '/x', '/y/1'].map((at): [string, string, string, string] => [`router: 親と index の子 ${at}`, at, STATE, router('<wcs-route path="/"><header>{{ n }}</header><wcs-route index name="home">home</wcs-route><wcs-route path="x" name="x">X</wcs-route><wcs-route path="y"><wcs-route index>Y</wcs-route><wcs-route path=":id">{{ p.id }}</wcs-route></wcs-route></wcs-route>', OUTPUTS)]),
  ['router: 離れる前の確認', '/users', '{c:true,h:true,n:""}', router(ROUTES, 'data-wcs="leaveConfirm: c; leaveHold: h; routeName: n; command.navigate: $command.go"')],
  ['link: 行の中', '/users/42', '{l:[{t:"a",h:"/users/1"},{t:"b",h:"/users/42"}]}', `<ul><template data-wcs="for: l"><li><wcs-link data-wcs="attr.to: .h; attr.aria-label: .t">{{ .t }}</wcs-link><wcs-link data-wcs="to: .h; class.k: .t|eq(a)">-</wcs-link></li></template></ul>${router(ROUTES)}`],
  ['link: 束ねた行き先', '/users/42', '{h:"/users/42",t:"T",z:null}', `<wcs-link data-wcs="attr.to: h; attr.title: t"><b>{{ t }}</b></wcs-link><wcs-link to="/a" data-wcs="to: z">z</wcs-link><wcs-link to="http://[">bad</wcs-link>${router(ROUTES)}`],
  ['router と fetch', '/users/42', '{p:{},n:"",u:null,get url(){return this.p.id?"/api/slow/"+this.p.id:null}}', router('<wcs-route path="/users/:id(int)" name="u"><wcs-fetch data-wcs="url: url; value: u"></wcs-fetch><template data-wcs="if: u"><h1>{{ u.name }}</h1><template data-wcs="for: u.list"><wcs-link data-wcs="attr.to: .h">{{ .t }}</wcs-link></template></template></wcs-route>', 'data-wcs="typedParams: p; routeName: n"')],
  ['layout', '/a/b', '{n:"N",l:[1,2]}', `${router('<wcs-route path="/a"><wcs-layout layout="L" name="x"><i slot="side">{{ n }}</i><b slot="none">?</b><wcs-route path="b"><p>{{ n }}</p></wcs-route></wcs-layout></wcs-route>')}<template id="L"><main><slot></slot></main><aside><slot name="side"></slot><slot name="rest">empty</slot><template data-wcs="for: l"><u>{{ . }}</u></template></aside></template>`],
  ['中身の無い outlet と、router の無いページの head', '/', '{n:1}', '<wcs-outlet>x{{ n }}</wcs-outlet><wcs-head><meta name="a"></wcs-head>'],
];

describe('要素のあるページ: 文字列の描画と DOM の描画', () => {
  it.each(PAGES)('%s', async (_name, at, state, html, baseHref) => {
    const page: ElementsPage = { at, state, html };
    const [text, dom] = await both(page, baseHref);
    expect(text).toEqual(dom);
  });
});

// DOM でしか描けないと、値を見て初めて分かったページは、黙って違う HTML にせず失敗する
describe('要素のあるページ: 描いている間に分かること', () => {
  it.each([
    ['navigateUrl', '{g:"/users"}', router(ROUTES, 'data-wcs="navigateUrl: g"'), /navigateUrl became "\/users"/],
    ['replaceUrl', '{g:"/users"}', router(ROUTES, 'data-wcs="replaceUrl: g"'), /replaceUrl became/],
    ['basename', '{g:"/users"}', router(ROUTES, 'data-wcs="basename: g"'), /basename was bound/],
    ['navigate()', '{$commandTokens:["go"],$connectedCallback(){this.$command.go.emit("/users")}}', router(ROUTES, 'data-wcs="command.navigate: $command.go"'), /navigate\(\) was called/],
    ['replace()', '{$commandTokens:["go"],$connectedCallback(){this.$command.go.emit("/users")}}', router(ROUTES, 'data-wcs="command.replace: $command.go"'), /replace\(\) was called/],
    ['束ねた target', '{g:"main"}', '<wcs-fetch url="/api/u/1" data-wcs="target: g"></wcs-fetch>', /<wcs-fetch target> writes into an element/],
    ['束ねた HTML の中の要素', '{g:"<wcs-link to=/a>x</wcs-link>"}', '<p data-wcs="html: g"></p>', /has a <wcs-link>/],
  ])('%s', async (_name, state, html, message) => {
    await expect(drawText({ at: '/', state, html })).rejects.toThrow(message);
  });
});
