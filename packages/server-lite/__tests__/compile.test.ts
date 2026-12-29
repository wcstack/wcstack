import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile, renderToString, UnsupportedPageError, VERSION, type CompileOptions } from '../src/exports';
import { PAGES } from '../../state/__tests__/string/pages';
import { fc, pages } from '../../state/__tests__/string/random';
import type { StringElements } from '../../state/src/protocol/stringElements';

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

const block = (text = '', id = 'seed'): string => `<script type="application/json" id="${id}">${text}</script>`;
const json = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');
const LIST = '<ul><template data-wcs="for: page.items"><li data-wcs="textContent: .name"></li></template></ul><b data-wcs="textContent: count"></b>';
const page = (seed = ''): string => `${block(seed)}<wcs-state mount="page" state="seed"></wcs-state><wcs-state enable-ssr src="/list.js"></wcs-state>${LIST}`;
const list = { get count(): number { return (this as any)['page.items'].length; } };
const states = { '/list.js': list };
const items = (...names: string[]) => ({ items: names.map((name) => ({ name })) });
const thrown = (html: string, options?: CompileOptions): any => {
  try { compile(html, options); } catch (e) { return e; }
  throw new Error('失敗しなかった');
};

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'wcs-server-lite-compile-'));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  writeFileSync(join(dir, 'list.js'), `export default { get count() { return this['page.items'].length; } };`);
  return () => rmSync(dir, { recursive: true, force: true });
});
const resolveModule = (url: URL): string => join(dir, url.pathname);

describe('renderToString と同じ HTML', () => {
  it('データと、import した状態', async () => {
    const drawn = compile(page(), { states });
    for (const seed of [items('A'), items('B', '</script><i>', '$& {{ count }}'), items()]) {
      expect(await drawn.render({ seed })).toBe(await renderToString(page(json(seed)), { url: 'http://x/', resolveModule }));
    }
  });

  it.each(PAGES)('$name', async ({ state: given, html }) => {
    const state = JSON.parse(JSON.stringify(given));
    const at = (text = ''): string => `${block(text, 's')}<wcs-state enable-ssr state="s"></wcs-state>${html}`;
    const from = '<wcs-state enable-ssr src="/s.js"></wcs-state>' + html;
    writeFileSync(join(dir, 's.js'), `export default ${JSON.stringify(state)};`);
    expect(await compile(at()).render({ s: state })).toBe(await renderToString(at(json(state))));
    expect(await compile(from, { states: { '/s.js': state } }).render()).toBe(await renderToString(from, { url: 'http://x/', resolveModule }));
  });

  it('無作為に作ったページ', async () => {
    await fc.assert(fc.asyncProperty(pages, async ({ state, html }) => {
      const at = (text = ''): string => `${block(text, 's')}<wcs-state enable-ssr state="s"></wcs-state>${html}`;
      expect(await compile(at()).render({ s: state })).toBe(await renderToString(at(json(state))));
    }), { numRuns: 200 });
  }, 60_000);

  it('Date など、JSON で形の変わる値は、ブラウザーが読むものと同じになる', async () => {
    const html = await compile(page(), { states }).render({ seed: { items: [{ name: new Date(0) }] } });
    expect(html).toContain('<li>1970-01-01T00:00:00.000Z</li>');
  });

  it('ページに書いてある JSON と json= は、そのまま使う', async () => {
    const html = `${block('{"a":1}', 's')}<wcs-state enable-ssr state="s"></wcs-state><wcs-state mount="v" json='{"b":2}'></wcs-state>{{ a }}{{ v.b }}`;
    expect(await compile(html).render()).toBe(await renderToString(html));
  });

  it('$behavior は、状態からもデータからも読む', async () => {
    const off = { $behavior: { enableMustache: false }, a: 1 };
    const from = '<wcs-state enable-ssr src="/a.js"></wcs-state>{{ a }}';
    expect(await compile(from, { states: { '/a.js': off } }).render()).toMatch(/\{\{ a \}\}$/);
    const drawn = compile(`${block()}<wcs-state enable-ssr state="seed"></wcs-state>{{ a }}`);
    expect(await drawn.render({ seed: off })).toMatch(/\{\{ a \}\}$/);
    expect(await drawn.render({ seed: { a: 1 } })).toContain('-->1<!--');
  });
});

describe('描画の間で共有しない', () => {
  it('描画が状態に書いても、渡したものと次の描画は変わらない', async () => {
    const state = Object.freeze({ log: [] as string[], who: '', async $connectedCallback() {
      const me = (this as any).page.name;
      await null;
      (this as any).log = this.log.concat(me);
      this.log.push('+');
      this.who = this.log.join('');
    } });
    const drawn = compile(`${block()}<wcs-state mount="page" state="seed"></wcs-state><wcs-state enable-ssr src="s"></wcs-state><p data-wcs="textContent: who"></p>`, { states: { s: state } });
    const names = Array.from({ length: 20 }, (_, i) => `n${i}`);
    const data = names.map((name) => ({ seed: { name } }));
    const html = await Promise.all(data.map((d) => drawn.render(d)));
    names.forEach((name, i) => expect(html[i]).toContain(`>${name}+</p>`));
    expect(state.log).toEqual([]);
    expect(data[3]).toEqual({ seed: { name: 'n3' } });
  });

  it('fetch("/…") は、描画ごとの origin へ', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (input: unknown) => { seen.push(String(input)); return new Response('{}'); });
    const drawn = compile('<wcs-state enable-ssr src="s"></wcs-state>', { states: { s: { async $connectedCallback() { await fetch('/a'); } } } });
    await Promise.all([drawn.render({}, { url: 'http://one/x' }), drawn.render({}, { baseUrl: 'http://two' })]);
    vi.unstubAllGlobals();
    expect(seen.sort()).toEqual(['http://one/a', 'http://two/a']);
  });

  it('時間の上限', async () => {
    const drawn = compile('<wcs-state enable-ssr src="s"></wcs-state>', { states: { s: { $connectedCallback: () => new Promise(() => {}) } } });
    await expect(drawn.render({}, { timeoutMs: 10 })).rejects.toThrow(/timed out after 10 ms/);
  });
});

describe('間違いは、早く言う', () => {
  it('描けないページは compile が断る', () => {
    const e = thrown('<wcs-state enable-ssr src="s"></wcs-state>\n<p data-wcs="nope: a"></p>', { states: { s: {} } });
    expect(e).toBeInstanceOf(UnsupportedPageError);
    expect(e.reasons).toEqual([expect.objectContaining({ line: 2, column: 1 })]);
  });

  it('ルートの状態がデータのページの {{ }} は、描くときに断る', async () => {
    const drawn = compile(`${block()}<wcs-state enable-ssr state="seed"></wcs-state><textarea data-wcs="value: a">{{ a }}</textarea>`);
    await expect(drawn.render({ seed: {} })).rejects.toBeInstanceOf(UnsupportedPageError);
    expect(await drawn.render({ seed: { $behavior: { enableMustache: false } } })).toContain('{{ a }}</textarea>');
  });

  it('状態が渡されていない、inline、オブジェクトではない', () => {
    expect(thrown('<wcs-state enable-ssr src="/a.js"></wcs-state><wcs-state mount="v" src="toString"></wcs-state>').reasons.map((r: any) => r.message)).toEqual([
      expect.stringContaining('states["/a.js"]'), expect.stringContaining('states["toString"]'),
    ]);
    expect(thrown('<wcs-state enable-ssr><script type="module">export default {}</script></wcs-state>').reasons).toEqual([{ message: expect.stringContaining('an inline state'), line: 1, column: 45 }]);
    expect(thrown('<wcs-state enable-ssr><script type="module"></script></wcs-state>').reasons).toEqual([{ message: expect.stringContaining('an inline state'), line: null, column: null }]);
    expect(thrown('<wcs-state enable-ssr src="s"></wcs-state>', { states: { s: { $features: {}, $renderedCallback() {} } } }).reasons.map((r: any) => r.message)).toEqual(["the state's $features", "the state's $renderedCallback"]);
    expect(thrown('', { states: { s: { default: {}, [Symbol.toStringTag]: 'Module' } } }).message).toContain('import the default export');
    for (const state of [null, [], () => ({})]) expect(thrown('', { states: { s: state as never } })).toBeInstanceOf(TypeError);
    expect(thrown('<p></p>').reasons).toEqual([{ message: 'no <wcs-state> in the page', line: null, column: null }]);
    expect(thrown('<wcs-state enable-ssr></wcs-state>').reasons).toEqual([expect.objectContaining({ message: expect.stringContaining('no state= / src= / json=') })]);
  });

  it('データを書けない所のブロック', () => {
    const rest = '<wcs-state enable-ssr json="{}"></wcs-state>';
    for (const html of [`<div data-wcs="class.a: b">${block()}</div>`, `<template data-wcs="if: a">${block()}</template>`, `<svg>${block()}</svg>`]) {
      expect(thrown(rest + html).reasons).toEqual([{ message: expect.stringContaining('<script id="seed"> cannot be written there'), line: 1, column: expect.any(Number) }]);
    }
  });

  it('渡し忘れたデータと、ページに無い id', async () => {
    const drawn = compile(page(), { states });
    await expect(drawn.render()).rejects.toThrow(/needs the data of .*id="seed"/);
    await expect(drawn.render({ seed: Promise.resolve(items()) })).rejects.toThrow(/not a promise/);
    await expect(drawn.render({ seed: undefined })).rejects.toThrow(/needs the data of/);
    await expect(drawn.render({ seed: items(), sead: 1 })).rejects.toThrow(/no empty .*id="sead"/);
    await expect(compile(`${block('{}')}<wcs-state enable-ssr state="seed"></wcs-state>`).render({ seed: {} })).rejects.toThrow(/no empty/);
  });

  it('番号と同じ文字の書いてあるページ', async () => {
    const html = '<wcs-state enable-ssr json=\'{"a":"\uE000wcs0\uE001"}\'></wcs-state>\uE000wcs3\uE001{{ a }}';
    expect(await compile(html).render()).toBe(await renderToString(html));
    expect(thrown(`${block()}\uE000wcs0\uE001<wcs-state enable-ssr state="seed"></wcs-state>`).reasons).toHaveLength(1);
  });

  it('volume の状態が読めなくても、それ抜きで描く', async () => {
    const html = `<wcs-state mount="v" json="{oops"></wcs-state><wcs-state enable-ssr json='{"a":1}'></wcs-state>{{ a }}`;
    expect(await compile(html).render()).toContain('-->1<!--');
    expect(console.error).toHaveBeenCalled();
  });
});

describe('elements', () => {
  const pack: StringElements = {
    protocol: 'wcstack-string-elements', package: 'x', release: VERSION, tagNames: ['x-path'],
    prepare(_page, { url }) {
      if (url === null) throw new Error('no url');
      return { key: url.pathname, reading: url.pathname, request: url.search };
    },
    draw: (_n, d, reading) => d.html(({ request }) => `<x-path>${reading}${request}</x-path>`),
    bootstrap() {},
  };

  it('ルートで変わるページは、描くときに url で決まる', async () => {
    const drawn = compile('<wcs-state enable-ssr json="{}"></wcs-state><x-path></x-path>', { elements: [pack] });
    expect(await drawn.render({}, { url: 'http://h/a?1' })).toContain('<x-path>/a?1</x-path>');
    expect(await drawn.render({}, { url: 'http://h/b?2' })).toContain('<x-path>/b?2</x-path>');
    await expect(drawn.render()).rejects.toMatchObject({ reasons: [{ message: 'no url' }] });
  });
});
