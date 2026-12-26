/**
 * documentEnvValidator のテスト — 読み込み構成（script 順・outlet・link・route の {{ }}・レイアウトの slot）。signals の混在は counterAssistLint.test.ts。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateDocumentEnv } from '../src/service/documentEnvValidator.js';
import { WcsDiagnosticCode } from '../src/core/diagnostics.js';

describe('validateDocumentEnv: script-order (devtools のみ)', () => {
  it('state/auto の後の devtools/auto を警告する', () => {
    const html = `
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>
<script type="module" src="https://esm.run/@wcstack/devtools/auto"></script>`;
    const diags = validateDocumentEnv(html);
    expect(diags).toHaveLength(1);
    expect(diags[0].code).toBe(WcsDiagnosticCode.ScriptOrder);
    expect(diags[0].message).toContain('devtools');
  });

  it('devtools → state の正順は警告しない', () => {
    const html = `
<script type="module" src="https://esm.run/@wcstack/devtools/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>`;
    expect(validateDocumentEnv(html)).toHaveLength(0);
  });

  it('I/O ノードと state の順序は問わない（module script は遅延実行のため）', () => {
    const html = `
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>
<script type="module" src="https://esm.run/@wcstack/fetch/auto"></script>`;
    expect(validateDocumentEnv(html)).toHaveLength(0);
  });
});

// 5.0's router derives no basename (router's components/Router.ts): a page served from the root needs no <base href>, and one
// served from a folder without it gets an error that says so. What 4.x warned of here is not a mistake any more
describe('validateDocumentEnv: <base href> の無い router のページ（5.0 は basename を導かないので言わない）', () => {
  it('router/auto・版を付けた URL・jsDelivr の dist の直接の路を読むページは、<base href> が無くても何も言わない', () => {
    for (const src of [
      'https://esm.run/@wcstack/router/auto',
      'https://esm.run/@wcstack/router@4/auto',
      'https://cdn.jsdelivr.net/npm/@wcstack/router@4.0.2/dist/auto.min.js',
      'https://esm.run/wcstack@4/auto',
    ]) {
      const html = `<head><script type="module" src="${src}"></script></head>
<body><wcs-router><template></template></wcs-router><wcs-outlet></wcs-outlet></body>`;
      expect(validateDocumentEnv(html), src).toHaveLength(0);
    }
  });

  it('インラインの import で router を読むページ（signals のページの書き方）も、何も言わない', () => {
    const map = `<script type="importmap">{ "imports": { "@wcstack/router/auto": "https://esm.run/@wcstack/router/auto" } }</script>`;
    expect(validateDocumentEnv(`<head>${map}</head><body><wcs-router><template></template></wcs-router><wcs-outlet></wcs-outlet>
<script type="module">import "@wcstack/router/auto";</script></body>`)).toHaveLength(0);
  });

  it('リポジトリの examples/router-i18n（<head> の同期スクリプトが <base> を作る形）も、何も言わない', () => {
    const html = readFileSync(resolve(__dirname, '../../../examples/router-i18n/index.html'), 'utf8');
    expect(validateDocumentEnv(html)).toHaveLength(0);
  });
});

describe('validateDocumentEnv: 版を付けた URL の script-order', () => {
  it('版を付けた state / 一括バンドルの後の devtools も警告する', () => {
    for (const first of ['https://esm.run/@wcstack/state@4/auto', 'https://cdn.jsdelivr.net/npm/wcstack@4.0.2/dist/auto.min.js', 'https://cdn.jsdelivr.net/npm/@wcstack/state@4.0.2/dist/split/auto.js']) {
      const html = `
<script type="module" src="${first}"></script>
<script type="module" src="https://esm.run/@wcstack/devtools@4/auto"></script>`;
      expect(validateDocumentEnv(html).map(d => d.code), first).toEqual([WcsDiagnosticCode.ScriptOrder]);
    }
  });

  it('wcstack.github.io は一括バンドルと取り違えない', () => {
    const html = `
<script type="module" src="https://wcstack.github.io/tutorial/shop.js"></script>
<script type="module" src="https://esm.run/@wcstack/devtools@4/auto"></script>`;
    expect(validateDocumentEnv(html)).toHaveLength(0);
  });
});

describe('validateDocumentEnv: router-outlet-misplaced（docs/router-outlet-placement.md）', () => {
  const codes = (html: string) => validateDocumentEnv(html).filter(d => d.code === WcsDiagnosticCode.RouterOutletMisplaced);

  it('router が上・outlet が <main> の中の形を、outlet の位置で報告する（チュートリアルで踏んだ形）', () => {
    const html = `<body>
<wcs-router><template><wcs-route path="/"><p>home</p></wcs-route></template></wcs-router>
<header>Shop</header>
<main><wcs-outlet></wcs-outlet><aside>cart</aside></main>
</body>`;
    const diags = codes(html);
    expect(diags).toHaveLength(1);
    expect(diags[0].severity).toBe('warning');
    expect(html.slice(diags[0].start, diags[0].end)).toBe('wcs-outlet');
    expect(validateDocumentEnv(html, 'en').find(d => d.code === WcsDiagnosticCode.RouterOutletMisplaced)!.message).toContain('right after the <wcs-router>');
    expect(diags[0].message).toContain('<wcs-router> の直後へ移して');
  });

  it('outlet が router の直後なら報告しない（空白・テキスト・コメントを挟んでも）', () => {
    expect(codes(`<main><wcs-router><template></template></wcs-router>\n  <!-- pages -->\n  <wcs-outlet></wcs-outlet><aside></aside></main>`)).toHaveLength(0);
  });

  it('outlet を書かない（router に作らせる）ページは報告しない', () => {
    expect(codes(`<wcs-router><template></template></wcs-router><main></main>`)).toHaveLength(0);
  });

  it('マルチ Router: 片方が outlet を持たなくても、もう片方の直後の outlet は報告しない', () => {
    const html = `<wcs-router basename="/a"><template></template></wcs-router><section>
<wcs-router basename="/b"><template></template></wcs-router><wcs-outlet></wcs-outlet></section>`;
    expect(codes(html)).toHaveLength(0);
  });

  it('どの router も直後に outlet を持つなら、余った outlet があっても報告しない（ランタイムと同じ条件）', () => {
    expect(codes(`<wcs-router><template></template></wcs-router><wcs-outlet></wcs-outlet><div><wcs-outlet></wcs-outlet></div>`)).toHaveLength(0);
  });

  it('<script> / <style> の中の文字列やコメントの中のタグは数えない', () => {
    const html = `<wcs-router><template></template></wcs-router><wcs-outlet></wcs-outlet>
<script type="module">el.innerHTML = "<p></p><wcs-outlet></wcs-outlet>";</script>
<!-- <wcs-router></wcs-router><div></div><wcs-outlet></wcs-outlet> -->`;
    expect(codes(html)).toHaveLength(0);
  });
});

describe('validateDocumentEnv: link-query-key-ignored（docs/formal-methods-study.md §4.2）', () => {
  const codes = (html: string) => validateDocumentEnv(html).filter(d => d.code === WcsDiagnosticCode.LinkQueryKeyIgnored);

  it('to のキーをどれも名指さない query-keys を、その属性の位置で報告する', () => {
    const html = `<nav><wcs-link to="/n?cat=a" query-keys="page">A</wcs-link></nav>`;
    const diags = codes(html);
    expect(diags).toHaveLength(1);
    expect(diags[0].severity).toBe('warning');
    expect(html.slice(diags[0].start, diags[0].end)).toBe('query-keys="page"');
    expect(diags[0].message).toContain('to が付けるキー（cat）は、どれも query-keys（page）にありません');
    expect(diags[0].message).toContain('query-keys="cat"');
    expect(validateDocumentEnv(html, 'en').find(d => d.code === WcsDiagnosticCode.LinkQueryKeyIgnored)!.message)
      .toContain('None of the keys this <wcs-link>\'s to sets (cat) is named in query-keys (page)');
  });

  it('to のキーをすべて挙げ、区切りのカンマ・空白・属性の &amp; を読む', () => {
    const diags = codes(`<wcs-link to="?cat=a&amp;sort=x&cat=b#top" query-keys=" page, view ">A</wcs-link>`);
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain('（cat sort）');
    expect(diags[0].message).toContain('query-keys（page view）');
  });

  it('to のキーの一部を比べるなら報告しない（1 ページ目へ飛ぶカテゴリのタブ）', () => {
    expect(codes(`<wcs-link to="/notices?cat=event&page=1" query-keys="cat">Events</wcs-link>`)).toHaveLength(0);
  });

  it('to にキーが無ければ報告しない（「すべて」のタブ to="/notices?"・クエリの無い to・ハッシュの後の ?）', () => {
    const html = `<wcs-link to="/notices?" query-keys="cat">All</wcs-link>
<wcs-link to="/notices" query-keys="cat">All</wcs-link>
<wcs-link to="/notices#a?cat=x" query-keys="page">All</wcs-link>`;
    expect(codes(html)).toHaveLength(0);
  });

  it('query-keys が無いか空、to が無いなら報告しない', () => {
    const html = `<wcs-link to="/n?cat=a">A</wcs-link>
<wcs-link to="/n?cat=a" query-keys=" , ">A</wcs-link>
<wcs-link query-keys="page">A</wcs-link>`;
    expect(codes(html)).toHaveLength(0);
  });

  it('<script> / <style> の中の文字列やコメントの中のタグは数えない', () => {
    const html = `<script type="module">el.innerHTML = '<wcs-link to="/n?cat=a" query-keys="page"></wcs-link>';</script>
<!-- <wcs-link to="/n?cat=a" query-keys="page"></wcs-link> -->`;
    expect(codes(html)).toHaveLength(0);
  });
});

describe('validateDocumentEnv: route-bare-mustache（docs/seam-apps.md、router-admin）', () => {
  const of = (html: string) => validateDocumentEnv(html).filter(d => d.code === WcsDiagnosticCode.RouteBareMustache);

  it('<wcs-route> の直下のテキストの {{ }} を warning、要素の中のものは出さない', () => {
    const html = `<wcs-router><template>
  <wcs-route path="*">{{ t.notFound.heading }}<p>{{ t.notFound.body }}</p></wcs-route>
</template></wcs-router><wcs-outlet></wcs-outlet>`;
    const d = validateDocumentEnv(html, 'en').filter(x => x.code === WcsDiagnosticCode.RouteBareMustache);
    expect(d).toHaveLength(1);
    expect(d[0].severity).toBe('warning');
    expect(html.slice(d[0].start, d[0].end)).toBe('{{ t.notFound.heading }}');
    expect(d[0].message).toContain('landing route');
  });

  it('レイアウトのテンプレートの直下のテキストの {{ }} も、そのテンプレートを使うレイアウトがあれば出す', () => {
    const html = `<template id="main">{{ title }}<main><slot></slot></main></template>
<template id="other">{{ x }}</template>
<wcs-router><template><wcs-route path="/"><wcs-layout layout="main"><p>x</p></wcs-layout></wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>`;
    const d = validateDocumentEnv(html, 'en').filter(x => x.code === WcsDiagnosticCode.RouteBareMustache);
    expect(d.map(x => html.slice(x.start, x.end))).toEqual(['{{ title }}']);
    expect(d[0].message).toContain('layout template');
  });

  it('属性・コメント・script の中の {{ }} は数えない', () => {
    const html = `<wcs-route path="/" title="{{ a }}"><!-- {{ b }} --><script>const s = "{{ c }}";</script></wcs-route>`;
    expect(of(html)).toEqual([]);
  });
});

describe('validateDocumentEnv: layout-slot-missing（docs/seam-apps.md、router-admin）', () => {
  const of = (html: string) => validateDocumentEnv(html).filter(d => d.code === WcsDiagnosticCode.LayoutSlotMissing);
  const page = (template: string, layoutBody: string, layoutAttrs = 'layout="admin"') =>
    `<template id="admin">${template}</template>
<wcs-router><template><wcs-route path="/"><wcs-layout ${layoutAttrs}>${layoutBody}</wcs-layout></wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>`;

  it('既定の slot の無いテンプレートに名前付きの外の子（ルート）を渡すと、<wcs-layout> に warning', () => {
    const html = page('<header><slot name="nav"></slot></header><main></main>', '<nav slot="nav">n</nav><wcs-route path="products"><p>x</p></wcs-route>');
    const d = of(html);
    expect(d).toHaveLength(1);
    expect(html.slice(d[0].start, d[0].end)).toBe('wcs-layout');
    expect(d[0].message).toContain('"admin"');
  });

  it('既定の slot（name 無し・空）がある・名前付きの子と空白だけ・src のレイアウト・ページに無いテンプレートでは出さない', () => {
    expect(of(page('<main><slot></slot></main>', '<wcs-route path="a"></wcs-route>'))).toEqual([]);
    expect(of(page('<main><slot name=""></slot></main>', '<wcs-route path="a"></wcs-route>'))).toEqual([]);
    expect(of(page('<slot name="nav"></slot>', '<nav slot="nav">n</nav>\n  '))).toEqual([]);
    expect(of(page('<slot name="nav"></slot>', '<wcs-route path="a"></wcs-route>', 'layout="admin" src="/admin.html"'))).toEqual([]);
    expect(of(page('<slot name="nav"></slot>', '<wcs-route path="a"></wcs-route>', 'layout="missing"'))).toEqual([]);
  });

  it('名前付きの外のテキストも中身として数える', () => {
    expect(of(page('<slot name="nav"></slot>', 'Hello'))).toHaveLength(1);
  });
});
