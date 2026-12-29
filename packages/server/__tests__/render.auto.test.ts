import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGES, withState } from '../../state/__tests__/string/pages';
import { renderToString, type RenderDecision, type RenderOptions } from '../src/exports';
import { api, elements, markup } from './stringElements';
import { normalize } from './stringPages';

// renderer: "auto" — 描けるページは DOM を作らずに、ほかは happy-dom で描く（docs/server-lite-design.ja.md §6）
const state = (code: string, html = '<p data-wcs="textContent: out"></p>'): string =>
  `<wcs-state enable-ssr><script type="module">${code}</script></wcs-state>${html}`;
/** 本文から読み取れない形の、DOM の名前 */
const HIDDEN = 'globalThis["docu" + "ment"]';

async function auto(html: string, options: RenderOptions = {}): Promise<{ out: string; decisions: RenderDecision[] }> {
  const decisions: RenderDecision[] = [];
  const out = await renderToString(html, { renderer: 'auto', onDecision: (d) => void decisions.push(d), ...options });
  return { out, decisions };
}
const reason = (message: string | RegExp) => [{ renderer: 'dom', reasons: [expect.objectContaining({ message: expect.stringMatching(message) })] }];
const STRING = [{ renderer: 'string', reasons: [] }];

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('renderer: "auto" — 描き方を選ぶ', () => {
  it('state だけのページは、DOM を作らずに、同じ HTML になる', async () => {
    for (const page of PAGES) {
      const { out, decisions } = await auto(withState(page));
      expect([page.name, decisions]).toEqual([page.name, STRING]);
      expect([page.name, normalize(out)]).toEqual([page.name, normalize(await renderToString(withState(page)))]);
    }
  });

  it('location を使うページは url から描き、happy-dom と同じ HTML になる', async () => {
    const url = 'http://localhost:3000/a/b?q=1';
    for (const code of [
      '[location.href, location.origin, location.protocol, location.host, location.hostname, location.port, location.pathname, location.search, location.hash, String(location)].join(" ")',
      '(location.assign("/x"), location.href)', '(location.replace("c?d"), location.href)', '(location.reload(), location.href)',
      '(location.href = "/x", location.href)', '(location.pathname = "/x", location.href)', '(location.hash = "z", location.href)',
    ]) {
      const page = state(`export default { out: "", $connectedCallback() { this.out = ${code}; } }`);
      const { out, decisions } = await auto(page, { url });
      expect([code, decisions]).toEqual([code, STRING]);
      expect(normalize(out)).toBe(normalize(await renderToString(page, { url })));
    }
    // url が無ければ、渡すものが無い
    expect((await auto(state('export default { out: typeof location }'))).decisions).toEqual(reason(/uses "location"/));
  });

  it('同じ elements で、どちらの描き方でも要素が動く', async () => {
    vi.stubGlobal('fetch', api);
    const page = (extra = ''): string => markup({
      at: '', state: `{u:null,p:{}${extra}}`,
      html: '<wcs-fetch url="/api/u/1" data-wcs="value: u"></wcs-fetch>{{ u.name }}<wcs-router enable-ssr data-wcs="typedParams: p"><template><wcs-route path="/users/:id(int)"><wcs-link to="/users/42">{{ p.id }}</wcs-link></wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>',
    });
    const options = { url: 'http://localhost/users/42', elements };
    const text = await auto(page(), options);
    const dom = await auto(page(',get t(){return document.title}'), options);
    expect(text.decisions).toEqual(STRING);
    expect(dom.decisions).toEqual(reason(/uses "document"/));
    expect(text.out).toContain('n1');
    expect(text.out).toMatch(/<a href="\/users\/42" class="active"[^>]*>.*42.*<\/a>/);
    expect(normalize(dom.out).replace(',get t(){return document.title}', '')).toBe(normalize(text.out));
    // 既定の描き方でも
    expect(normalize(await renderToString(page(), options))).toBe(normalize(text.out));
  });

  it('描けないページは happy-dom で描き、理由と、HTML の中の場所を知らせる', async () => {
    const { out, decisions } = await auto(state('export default { out: "x" }', '\n<p data-wcs="textContent: out"></p>\n<template shadowrootmode="open"></template>'));
    expect(decisions).toEqual([{ renderer: 'dom', reasons: expect.arrayContaining([expect.objectContaining({ line: 3 })]) }]);
    expect(out).toContain('>x</p>');
  });

  it('bootstraps を渡したページは、いつも happy-dom', async () => {
    const { out, decisions } = await auto(state('export default { out: "x" }'), {
      bootstraps: [async () => (await import('@wcstack/state')).bootstrapState()],
    });
    expect(decisions).toEqual(reason(/bootstraps/));
    expect(out).toContain('>x</p>');
  });

  it('既定（"dom"）では onDecision は呼ばれず、知らない renderer は断る', async () => {
    expect((await auto(state('export default { out: 1 }'), { renderer: 'dom' })).decisions).toEqual([]);
    await expect(renderToString('', { renderer: 'fast' as never })).rejects.toThrow(/renderer is "dom" or "auto", not "fast"/);
  });

  it('ページの誤りは、描き直さずにそのまま伝わる', async () => {
    await expect(auto(state('throw new Error("mine")'))).rejects.toThrow(/mine/);
    await expect(auto(state('export default { out: 1, $connectedCallback() { throw new Error("mine") } }'))).rejects.toThrow(/mine/);
    await expect(auto('<wcs-state enable-ssr src="./s.js"></wcs-state>')).rejects.toThrow(/is relative/);
  });

  it('時間の上限', async () => {
    await expect(auto(state('export default { $connectedCallback() { return new Promise(() => {}) } }'), { timeoutMs: 20 })).rejects.toThrow(/timed out after 20 ms/);
  });
});

describe('renderer: "auto" — volume と $behavior', () => {
  const PUBLIC = fileURLToPath(new URL('../../../examples/server-frameworks/hono/public', import.meta.url));
  const volume = (path: string, code: string): string => `<wcs-state mount="${path}"><script type="module">${code}</script></wcs-state>`;
  /** 両方の描き方の HTML が同じで、文字列で描いたこと */
  async function same(html: string, options: RenderOptions = {}): Promise<string> {
    const { out, decisions } = await auto(html, options);
    expect(decisions).toEqual(STRING);
    expect(normalize(out)).toBe(normalize(await renderToString(html, options)));
    return out;
  }

  it.each([0, 3])('サーバーの案内（docs/server-frameworks）の注文の一覧: %i 件', async (count) => {
    const orders = Array.from({ length: count }, (_, i) => ({ id: i, name: `<${i}>`, summary: 's', total: 1000 * i, collected: i === 1, url: `/orders/${i}` }));
    const out = await same(`<script type="application/json" id="seed">${JSON.stringify({ orders }).replace(/</g, '\\u003c')}</script>
      <wcs-state mount="page" state="seed"></wcs-state><wcs-state enable-ssr src="/orders.js"></wcs-state>
      <wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>
      <template data-wcs="if: isEmpty"><p>No orders yet. {{ kept }}</p></template>
      <template data-wcs="if: isEmpty|not"><p><span data-wcs="textContent: waiting"></span></p><table><tbody><template data-wcs="for: page.orders">
        <tr data-wcs="class.collected: .collected"><td data-wcs="textContent: .name"></td><td data-wcs="textContent: .total|locale(en-US)"></td>
        <td><button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button></td></tr></template></tbody></table></template>`,
    { url: 'http://localhost/orders', elements, resolveModule: (url) => join(PUBLIC, url.pathname) });
    expect(out).toContain(count === 0 ? 'No orders yet. {{ kept }}' : '>Mark as waiting</button>');
  });

  it('volume のモジュール: getter、行の getter、メソッド、$connectedCallback', async () => {
    const cart = 'export default { items: [], get count() { return this.items.length; }, get "items.*.up"() { return this["items.*.name"].toUpperCase(); }, set(l) { this.items = l; }, async $connectedCallback() { await new Promise((r) => setTimeout(r, 5)); this.set([{ name: "tea" }, { name: "cup" }]); } }';
    const out = await same(`${volume('shop.cart', cart)}${state('export default { get twice() { return (this["shop.cart.count"] ?? 0) * 2; } }', '<b data-wcs="textContent: twice"></b><ul><template data-wcs="for: shop.cart.items"><li>{{ .up }}</li></template></ul>')}`);
    expect(out).toContain('>4</b>');
    expect(out).toContain('CUP');
  });

  it('失敗する volume と、volume では動かない宣言', async () => {
    await same(`${volume('a', 'throw new Error("mine")')}${volume('b', 'export default { v: 1, $watch: {} }')}${volume('c', 'export default { v: 2, $on: {}, $connectedCallback() { throw new Error("mine"); } }')}${state('export default { out: "x" }')}<i>{{ c.v }}</i>`);
  });

  it('volume の $connectedCallback が始まった後に DOM の名前を読めば、描き直さずに失敗する', async () => {
    await expect(auto(`${volume('v', `export default { a: "", $connectedCallback() { this.a = typeof ${HIDDEN}; } }`)}${state('export default { out: "x" }')}`)).rejects.toThrow(/renderer: "dom"/);
  });
});

describe('renderer: "auto" — 動かして分かる DOM の名前', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wcs-auto-'));
    writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
    const lib = (name: string, code: string): void => {
      mkdirSync(join(dir, 'node_modules', name), { recursive: true });
      writeFileSync(join(dir, 'node_modules', name, 'package.json'), `{ "name": "${name}", "type": "module", "main": "index.js" }`);
      writeFileSync(join(dir, 'node_modules', name, 'index.js'), code);
    };
    lib('reads-later', 'export const where = () => typeof document;');
    lib('reads-now', 'export const where = typeof document;');
    lib('needs-dom', 'export class X extends HTMLElement {} export const where = "x";');
    for (const name of ['reads-later', 'reads-now', 'needs-dom']) {
      writeFileSync(join(dir, `${name}.js`), `import { where } from "${name}"; export default { out: typeof where === "function" ? where() : where };`);
    }
    writeFileSync(join(dir, 'connected.js'), 'import { where } from "reads-later"; export default { out: "", $connectedCallback() { this.out = where(); } };');
    writeFileSync(join(dir, 'typed.ts'), 'export default { out: "ts" as string };');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string) => auto(`<wcs-state enable-ssr src="/${name}"></wcs-state><p data-wcs="textContent: out"></p>`, {
    url: 'http://localhost/', resolveModule: (url) => join(dir, url.pathname),
  });

  it('状態を評価する間なら、happy-dom で描き直す（try や typeof の中でも）', async () => {
    const { out, decisions } = await auto(state(`let out; try { out = ${HIDDEN}.nodeType; } catch { out = "none"; } export default { out }`));
    expect(decisions).toEqual(reason(/read "document" as it was evaluated/));
    expect(out).toContain('>9</p>');
  });

  it('状態が使うパッケージの中でも', async () => {
    const { out, decisions } = await file('reads-later.js');
    expect(decisions).toEqual(reason(/read "document" as it was evaluated/));
    expect(out).toContain('>object</p>');
    expect((await file('reads-now.js')).decisions).toEqual(reason(/read "document" as it was evaluated/));
  });

  it('DOM の無い所では評価できないパッケージは、黙って違う結果にはならない', async () => {
    // Node は失敗したモジュールを覚えるので、同じプロセスでは DOM があっても読めない。1 度目から renderer: "dom" なら読める
    await expect(file('needs-dom.js')).rejects.toThrow();
  });

  it('getter の中でも、動き始めた仕事が無ければ描き直す', async () => {
    const { out, decisions } = await auto(state(`export default { get out() { return typeof ${HIDDEN}; } }`));
    expect(decisions).toEqual(reason(/read "document"/));
    expect(out).toContain('>object</p>');
  });

  it('$connectedCallback が始まった後なら、2 度動かさずにエラーにする', async () => {
    const calls = vi.fn();
    vi.stubGlobal('calls', calls);
    await expect(auto(state(`export default { async $connectedCallback() { calls(); await null; ${HIDDEN}; } }`)))
      .rejects.toThrow(/read "document" after its \$connectedCallback.*renderer: "dom"/s);
    expect(calls).toHaveBeenCalledTimes(1);
    await expect(file('connected.js')).rejects.toThrow(/read "document" after its \$connectedCallback/);
  });

  it('要素の仕事が始まった後も', async () => {
    vi.stubGlobal('fetch', api);
    const page = markup({ at: '', state: `{u:null,get n(){return this.u ? typeof ${HIDDEN} : ""}}`, html: '<wcs-fetch url="/api/u/1" data-wcs="value: u"></wcs-fetch>{{ n }}' });
    await expect(auto(page, { url: 'http://localhost/', elements })).rejects.toThrow(/or the work of an element, had started/);
  });

  it('状態の値を見て初めて分かる宣言も、動く前なので happy-dom で描く', async () => {
    const { decisions } = await auto(state('const k = "$beh" + "avior"; export default { out: 1, [k]: { enableMustache: false } }'));
    expect(decisions).toEqual(reason(/\$behavior/));
  });

  it('TypeScript の状態は import して描く。Bun では、ファイルの写しが要るので happy-dom に任せる', async () => {
    const typed = await file('typed.ts');
    expect(typed.decisions).toEqual(STRING);
    expect(typed.out).toContain('>ts</p>');
    vi.stubGlobal('Bun', {});
    const bun = await file('typed.ts');
    expect(bun.decisions).toEqual(reason(/Bun does once per process/));
    expect(bun.out).toContain('>ts</p>');
  });
});

describe('renderer: "auto" — 同時に進む描画', () => {
  it('隣で進む happy-dom の描画（concurrent の有無によらず）の document と fetch を見ない', async () => {
    const asked: string[] = [];
    // （stubGlobal は、描画が置いたアクセサを消してしまうので、代入する。描画の外の代入は、プロセスの値になる）
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: string) => {
      asked.push(String(input));
      await new Promise((resolve) => setTimeout(resolve, 20));
      return new Response(JSON.stringify(new URL(input).host));
    }) as typeof fetch;
    const page = state('export default { out: "", async $connectedCallback() { this.out = await (await fetch("/host")).json() + new URL("/x", undefined).pathname; } }');
    const hosts = Array.from({ length: 12 }, (_, i) => `h${i}`);
    const outs = await Promise.all(hosts.map((host, i) => renderToString(page, {
      url: `http://${host}/`, renderer: i % 3 === 0 ? 'dom' : 'auto', concurrent: i % 2 === 0,
    })));
    globalThis.fetch = real;
    outs.forEach((out, i) => expect(out).toContain(`>${hosts[i]}/x</p>`));
    expect(asked.sort()).toEqual(hosts.map((host) => `http://${host}/host`).sort());
    // 描画の外では、プロセスの値のまま
    expect(globalThis.document).toBeUndefined();
    expect(typeof HTMLElement).toBe('undefined');
  });

  it('要素のあるページを、両方の描き方で同時に描いても、それぞれの描画の要素が動く', async () => {
    vi.stubGlobal('fetch', api);
    const page = markup({ at: '', state: '{u:null}', html: '<wcs-fetch url="/api/slow/2" data-wcs="value: u"></wcs-fetch>{{ u.name }}' });
    const outs = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      renderToString(page, { url: 'http://localhost/', elements, renderer: i % 2 ? 'auto' : 'dom', concurrent: true })));
    expect(new Set(outs.map(normalize)).size).toBe(1);
    expect(outs[0]).toContain('n2');
  });
});
