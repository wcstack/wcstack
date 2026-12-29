import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkPage, renderToString, UnsupportedPageError, VERSION } from '../src/exports';
import pkg from '../package.json';

const inline = (code: string, body = '{{ a }}'): string => `<wcs-state enable-ssr><script type="module">${code}</script></wcs-state>${body}`;
const src = (name: string, body = '{{ a }}'): string => `<wcs-state enable-ssr src="${name}"></wcs-state>${body}`;
/** 束縛した値の並び */
const values = (html: string): string => [...html.matchAll(/<!--wcs-t:[^>]*-->(.*?)<!--wcs-\/t-->/gs)].map((m) => m[1].replace('<!--wcs-e-->', '')).join(',');
const failure = (promise: Promise<unknown>): Promise<any> => promise.then(() => { throw new Error('失敗しなかった'); }, (e) => e);

let dir: string;
const file = (name: string, text: string): void => writeFileSync(join(dir, name), text);
const resolveModule = (url: URL): string => join(dir, url.pathname);
const url = 'http://localhost:3000/deep/page?q=1';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'wcs-server-lite-'));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  return () => rmSync(dir, { recursive: true, force: true });
});

let fetched: string[];
const before = Object.getOwnPropertyDescriptor(globalThis, 'fetch')!;
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetched = [];
  Object.defineProperty(globalThis, 'fetch', { ...before, value: async (input: unknown) => {
    fetched.push(String(input));
    return String(input).includes('missing') ? new Response('', { status: 404 }) : new Response(JSON.stringify({ a: 'fetched' }));
  } });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(globalThis, 'fetch', before);
});

describe('renderToString: 状態の読み方', () => {
  it('json= と、script の JSON', async () => {
    expect(values(await renderToString(`<wcs-state enable-ssr json='{"a":1}'></wcs-state>{{ a }}`))).toBe('1');
    expect(values(await renderToString(`<script type="application/json" id="s">{"a":2}</script><wcs-state enable-ssr state="s"></wcs-state>{{ a }}`))).toBe('2');
  });
  it('inline のモジュールは、描画ごとに評価し直す', async () => {
    const page = inline(`let n = 0; export default { a: 0, $connectedCallback() { this.a = ++n; } }`);
    expect([values(await renderToString(page)), values(await renderToString(page))]).toEqual(['1', '1']);
  });
  it('src のモジュール: url の / から探し、描画ごとに評価し直す', async () => {
    file('count.js', `let n = 0; export default { a: 0, $connectedCallback() { this.a = ++n; } }`);
    for (let i = 0; i < 2; i++) expect(values(await renderToString(src('count.js'), { url, resolveModule }))).toBe('1');
    expect(values(await renderToString(src('/count.js'), { baseUrl: 'http://x', resolveModule: (u) => pathToFileURL(resolveModule(u)).href }))).toBe('1');
    const seen: string[] = [];
    await renderToString(src('count.js'), { url, baseHref: '/app/', resolveModule: (u) => { seen.push(u.href); return pathToFileURL(join(dir, 'count.js')); } });
    expect(seen).toEqual(['http://localhost:3000/app/count.js']);
    expect(values(await renderToString(src(pathToFileURL(join(dir, 'count.js')).href)))).toBe('1');
  });
  it('評価できないモジュールは import し、状態は描画ごとに別', async () => {
    file('meta.js', `export default { a: 0, m: typeof import.meta.resolve, $connectedCallback() { this.a++; } }`);
    for (let i = 0; i < 2; i++) expect(values(await renderToString(src('/meta.js', '{{ a }}{{ m }}'), { url, resolveModule }))).toBe('1,function');
    file('typed.mts', `const a: number = 1; export default { a };`);
    if (process.features.typescript) expect(values(await renderToString(src('/typed.mts'), { url, resolveModule }))).toBe('1');
    file('none.js', `export const a = 1;`);
    expect(values(await renderToString(src('/none.js'), { url, resolveModule }))).toBe('');
    expect(values(await renderToString(inline(`export const a = 1;`)))).toBe('');
    expect(values(await renderToString(src('data:text/javascript,export default { a: 5 }')))).toBe('5');
  });
  it('Bun では、評価できないファイルを断る（描画の間で状態を共有してしまう）', async () => {
    vi.stubGlobal('Bun', {});
    try {
      await expect(renderToString(src('/meta.js'), { url, resolveModule })).rejects.toThrow('Bun imports a file once');
    } finally { vi.unstubAllGlobals(); }
  });
  it('.json の src は fetch で読む', async () => {
    expect(values(await renderToString(src('/a.json?v=1'), { url }))).toBe('fetched');
    expect(fetched).toEqual(['http://localhost:3000/a.json?v=1']);
    await expect(renderToString(src('/missing.json'), { url })).rejects.toThrow('failed to load: HTTP 404');
  });
  it('読めないものは、直し方を言う', async () => {
    await expect(renderToString(src('/a.js'))).rejects.toThrow('is relative: pass renderToString({ url })');
    await expect(renderToString(src('/a.js'), { url })).rejects.toThrow('Pass renderToString({ resolveModule })');
    await expect(renderToString(src('/a.js'), { url, resolveModule: () => null })).rejects.toThrow('returned no file');
    await expect(renderToString(src('/gone.js'), { url, resolveModule })).rejects.toThrow('gone.js');
    await expect(renderToString(inline('throw "x"; export default {}'))).rejects.toThrow('Failed to evaluate the inline <script type="module"> of <wcs-state>: x');
    await expect(renderToString(inline('null.x; export default {}'))).rejects.toThrow('of <wcs-state>: Cannot read');
    for (const value of ['[1]', '3']) await expect(renderToString(inline(`import.meta.x; export default ${value}`))).rejects.toThrow('object');
  });
});

describe('renderToString: 描画', () => {
  it('html: の値は、置く要素の中身として読む', async () => {
    expect(await renderToString(inline('export default { a: "<li>1<li>2" }', '<ul data-wcs="html: a"></ul>'))).toContain('<li>1</li><li>2</li></ul>');
  });
  it('$connectedCallback の fetch("/…") は、そのリクエストの origin へ。同時の描画も、描画の外も混ざらない', async () => {
    const page = inline(`export default { a: "", async $connectedCallback() { await 0; this.a = (await (await fetch("/api")).json()).a; await fetch(new URL("http://other/x")); } }`);
    const all = await Promise.all(['http://a', 'http://b:1'].map((o) => renderToString(page, { url: `${o}/p` })));
    expect(all.map(values)).toEqual(['fetched', 'fetched']);
    await renderToString(page, { url: 'http://a/p', baseUrl: 'http://api' });
    expect(fetched.filter((u) => !u.includes('other')).sort()).toEqual(['http://a/api', 'http://api/api', 'http://b:1/api']);
    await fetch('/outside');
    expect(fetched.at(-1)).toBe('/outside');
  });
  it('fetch が globalThis のプロトタイプにある所（workerd）でも、描画の中で使え、描画の後に残る', async () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'fetch')!;
    const proto = Object.getPrototypeOf(globalThis);
    delete (globalThis as any).fetch;
    Object.defineProperty(proto, 'fetch', own);
    try {
      const page = inline(`export default { a: "", async $connectedCallback() { this.a = (await (await fetch("/api")).json()).a; } }`);
      expect(values(await renderToString(page, { url }))).toBe('fetched');
      await fetch('/outside');
      expect(fetched).toEqual(['http://localhost:3000/api', '/outside']);
    } finally {
      delete proto.fetch;
      Object.defineProperty(globalThis, 'fetch', own);
    }
  });
  it('描画の後で fetch を置き直しても効く', async () => {
    const page = inline(`export default { a: "", async $connectedCallback() { this.a = await fetch("/api"); } }`);
    await renderToString(page, { url });
    // 代入（モックの多くはこの形）
    globalThis.fetch = (async (u: string) => `assigned ${u}`) as never;
    expect(values(await renderToString(page, { url }))).toBe('assigned http://localhost:3000/api');
    // 定義し直す。元のアクセサへの代入は、下に残る
    const accessor = Object.getOwnPropertyDescriptor(globalThis, 'fetch')!;
    let held: unknown = async (u: string) => `held ${u}`;
    Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => held, set: (v) => { held = v; } });
    expect(values(await renderToString(page, { url }))).toBe('held http://localhost:3000/api');
    globalThis.fetch = (async (u: string) => `set ${u}`) as never;
    expect(values(await renderToString(page, { url }))).toBe('set http://localhost:3000/api');
    expect(Object.getOwnPropertyDescriptor(globalThis, 'fetch')!.get).not.toBe(accessor.get);
    delete (globalThis as any).fetch;
    expect(await failure(renderToString(page, { url }))).toBeInstanceOf(TypeError);
  });
  it('$connectedCallback の失敗は、描画の失敗', async () => {
    await expect(renderToString(inline(`export default { async $connectedCallback() { throw new Error("no") } }`))).rejects.toThrow('no');
  });
  it('時間の上限', async () => {
    const page = inline(`export default { a: 1, $connectedCallback() { return new Promise((r) => setTimeout(r, 40)); } }`);
    await expect(renderToString(page, { timeoutMs: 5 })).rejects.toThrow('timed out after 5 ms');
    for (const timeoutMs of [0, Infinity, NaN]) expect(values(await renderToString(page, { timeoutMs }))).toBe('1');
  });
  it('bootstraps は受け取らない', async () => {
    await expect(renderToString('', { bootstraps: [] } as never)).rejects.toThrow(TypeError);
    expect(values(await renderToString(inline('export default { a: 1 }'), { bootstraps: undefined } as never))).toBe('1');
  });
  it('200 を超えるページを描いても、覚えるのは最近のものだけで、結果は同じ', async () => {
    for (let i = 0; i < 205; i++) expect(values(await renderToString(inline(`export default { a: ${i} }`)))).toBe(String(i));
    expect(values(await renderToString(inline('export default { a: 0 }')))).toBe('0');
  });
  it('VERSION', () => expect(VERSION).toBe(pkg.version));
});

describe('volume と $behavior', () => {
  const volume = (attrs: string, code = ''): string => `<wcs-state mount="v" ${attrs}>${code && `<script type="module">${code}</script>`}</wcs-state>`;
  it('volume の状態も、json・script・src・inline から読む', async () => {
    file('volume.js', `import { t } from "./t.js"; export default { a: t }`);
    file('t.js', `export const t = "file";`);
    const page = (v: string): string => `<script type="application/json" id="s">{"a":"script"}</script>${v}${inline('export default { b: 1 }', '{{ v.a }}{{ b }}')}`;
    const each = [volume(`json='{"a":"json"}'`), volume('state="s"'), volume('src="/volume.js"'), volume('src="/a.json"'), volume('', 'export default { a: "inline" }')];
    const out: string[] = [];
    for (const v of each) out.push(values(await renderToString(page(v), { url, resolveModule })));
    expect(out).toEqual(['json,1', 'script,1', 'file,1', 'fetched,1', 'inline,1']);
    expect(console.error).not.toHaveBeenCalled();
  });
  it('volume が読めなくても、それ抜きで描く', async () => {
    expect(values(await renderToString(volume('', 'throw new Error("mine"); export default {}') + inline('export default { b: 1 }', '{{ b }}')))).toBe('1');
    expect(String(vi.mocked(console.error).mock.calls[0])).toContain('mine');
  });
  it('volume のコードも調べ、場所を言う', async () => {
    const { reasons } = await checkPage(`${inline('export default {}')}\n${volume('', 'export default { a: document, b() { return this.$stateElement; }, $behavior: 1 }')}`);
    expect(reasons).toEqual([
      { message: `the state's code uses "document"`, line: 2, column: 65 },
      { message: `the state's code uses "$stateElement"`, line: 2, column: 93 },
    ]);
  });
  it('enableMustache: false のページは、{{ }} をそのまま出す（同じ HTML でも、状態のファイルの今の値に従う）', async () => {
    const draw = (): Promise<string> => renderToString(src('/b.js', '<p>{{ a }}</p>'), { url, resolveModule });
    file('b.js', `export default { $behavior: { enableMustache: false }, a: 1 }`);
    expect(await draw()).toContain('<p>{{ a }}</p>');
    file('b.js', `export default { a: 1 }`);
    expect(values(await draw())).toBe('1');
    expect(await renderToString(`<wcs-state enable-ssr json='{"$behavior":{"enableMustache":false}}'></wcs-state>{{ a }}`)).toContain('>{{ a }}');
    await expect(renderToString(`<wcs-state enable-ssr json='{'></wcs-state>`)).rejects.toThrow('JSON');
  });
  it('コードから読み取れない $behavior は、描く前に断る', async () => {
    const code = 'const b = { ["$beh" + "avior"]: { enableMustache: false } }; export default { ...b, $connectedCallback() { globalThis.ran = true; } }';
    expect((await failure(renderToString(inline(code)))).reasons).toEqual([{ message: "the state's $behavior", line: null, column: null }]);
    expect((globalThis as any).ran).toBeUndefined();
  });
});

describe('location', () => {
  const read = (code: string, options: object = { url }): Promise<string> => renderToString(inline(`export default { a: ${code} }`), options).then(values);

  it('url から作ったものを、状態のモジュールが読む', async () => {
    const at = 'https://shop.test:8443/deep/page?q=1#top';
    expect(await read('[location.href, location.origin, location.protocol, location.host, location.hostname, location.port, location.pathname, location.search, location.hash].join(" ")', { url: at }))
      .toBe('https://shop.test:8443/deep/page?q=1#top https://shop.test:8443 https: shop.test:8443 shop.test 8443 /deep/page ?q=1 #top');
    expect(await read('`${location}` + Object.keys(location).includes("pathname") + typeof location.searchParams')).toBe(`${url}trueundefined`);
    // グローバルには置かない
    expect('location' in globalThis).toBe(false);
  });
  it('ファイルの状態と volume も。同時に描くページと混ざらない', async () => {
    file('place.js', `export default { a: "", async $connectedCallback() { await new Promise((r) => setTimeout(r, 5)); this.a = location.pathname; } };`);
    file('part.js', `export default { b: location.search };`);
    const page = `<wcs-state enable-ssr src="/place.js"></wcs-state><wcs-state mount="part" src="/part.js"></wcs-state>{{ a }}{{ part.b }}`;
    const draw = (at: string): Promise<string> => renderToString(page, { url: `http://localhost${at}`, resolveModule }).then(values);
    expect(await Promise.all([draw('/one?x'), draw('/two?y')])).toEqual(['/one,?x', '/two,?y']);
  });
  it('書いても、この描画の URL が変わるだけ', async () => {
    expect(await read('(location.assign("/x?y"), location.href)')).toBe('http://localhost:3000/x?y');
    expect(await read('(location.replace("z"), location.reload(), location.href)')).toBe('http://localhost:3000/deep/z');
    expect(await read('(location.href = "/w", location.search = "r", location.href)')).toBe('http://localhost:3000/w?r');
    expect(await read('location.pathname')).toBe('/deep/page');
  });
  it('自分で宣言した location は、そのまま', async () => {
    expect(values(await renderToString(inline('const location = { pathname: "own" }; export default { a: location.pathname }'), { url }))).toBe('own');
  });
  it('渡せないときは断る: url が無い、globalThis のもの、import したファイル、import するしかない状態', async () => {
    const names = async (html: string, options: object): Promise<string[]> =>
      (await checkPage(html, options)).reasons.map((r) => /"(.+)"/.exec(r.message)![1]);
    expect(await names(inline('export default { a: location.href }'), { baseUrl: 'http://localhost' })).toEqual(['location']);
    expect(await names(inline('export default { a: location.href, b: globalThis.location.href }'), { url })).toEqual(['location']);
    file('uses.js', 'export const here = () => location.href;');
    file('importer.js', 'import { here } from "./uses.js"; export default { a: here() };');
    expect(await names(src('/importer.js'), { url, resolveModule })).toEqual(['location']);
    file('imported.js', 'export default { a: location.href, b: import.meta.resolve };');
    expect(await names(src('/imported.js'), { url, resolveModule })).toEqual(['location']);
  });
});

describe('描けないページ', () => {
  it('ページのコードを動かす前に、理由と場所を付けて断る', async () => {
    const page = `<h1></h1>\n<wcs-state enable-ssr><script type="module">\nglobalThis.ran = true;\nexport default { a: document.title };</script></wcs-state>\n<p data-wcs="accessKey: a"></p>`;
    const error = await failure(renderToString(page));
    expect(error).toBeInstanceOf(UnsupportedPageError);
    expect(error.code).toBe('wcs/ssr-unsupported');
    expect(error.reasons).toEqual([
      { message: 'the property "accessKey" of <p>', line: 5, column: 1 },
      { message: `the state's code uses "document"`, line: 4, column: 21 },
    ]);
    expect((globalThis as any).ran).toBeUndefined();
    expect(await checkPage(page)).toEqual({ ok: false, reasons: error.reasons });
    expect(await checkPage(inline('export default {}'))).toEqual({ ok: true, reasons: [] });
  });
  it.each([
    ['typeof window', ['window']],
    ['globalThis.location.href', ['location']],
    ['globalThis["history"]', ['history']],
    ['() => { const { x } = document; document.y; return customElements; }', ['document', 'customElements']],
    ['{ document }', ['document']],
    ['window()', ['window']],
    ['{ $behavior: {}, f() { return this.$stateElement; } }', ['$stateElement']],
    ['{ "$behavior": { "enableMustache": false } }', []],
    ['{ $behavior: { enableMustache: !1 } }', ['$behavior']],
    ['{ $behavior: { enableMustache: "x" } }', ['$behavior']],
    ['{ $behavior: { other: true } }', ['$behavior']],
    ['{ $behavior: { ["enableMustache"]: true } }', ['$behavior']],
    ['{ $behavior: { ...{} } }', ['$behavior']],
    ['{ $behavior: { enableMustache: true, enableMustache: false } }', ['$behavior']],
    ['{ $behavior: {}, a: { $behavior: {} } }', ['$behavior']],
    ['{ $behavior: b }; const b = {}', ['$behavior']],
    ['{ "$renderedCallback"() {} }', ['$renderedCallback']],
    // the module's own names, a member's, a string's
    ['{ location: 1, f: (document) => document.x, g(o) { return o.document; } }', []],
    ['{ f() { let window = 1; return window; }, [`document`]: "document" }', []],
    ['{ Node, Text: Element, h() { return new Comment(); } }; import { Node } from "node:x"; class Element {} function Comment() {}', []],
    ['class { static x = document; [window] = 1; static { location; } get [history]() { return 1; } y; }', ['document', 'window', 'location', 'history']],
    ['{ a: new Event("x"), b: CustomEvent }', []],
  ])('状態のコード: %s', async (code, names) => {
    expect((await checkPage(inline(`export default ${code}`))).reasons.map((r) => /"(.+)"/.exec(r.message)![1])).toEqual(names);
  });
  it('構文の誤りは、その場所を言う', async () => {
    const { reasons } = await checkPage(inline('export default {\n a: 1 2 }'));
    expect(reasons).toEqual([{ message: "the state's code does not parse: Unexpected token", line: 2, column: 7 }]);
  });
  it('ファイルの状態と、そこから相対で import するもの', async () => {
    file('page.js', `import { t } from "./lib.js";\nimport "./gone.js"; import "node:fs"; import "./data.json" with { type: "json" };\nexport default { a: t, late: () => import("./late.js"), p: (n) => import(n) };`);
    file('lib.js', `import "./page.js"; import "./late.js";\nexport const t = { $behavior: 1 };\nexport const f = () => document;`);
    file('late.js', `export default document;`);
    const check = (): Promise<unknown> => checkPage(src('/page.js'), { url, resolveModule }).then((c) => c.reasons);
    const expected = [
      { message: `the state's code uses "document" (${join(dir, 'lib.js')}:3:24)`, line: null, column: null },
      { message: `the state's code uses "document" (${join(dir, 'late.js')}:1:16)`, line: null, column: null },
    ];
    expect(await check()).toEqual(expected);
    // 後から置かれたファイルは、次に読む
    file('gone.js', `window;`);
    expect(await check()).toEqual([...expected, { message: `the state's code uses "window" (${join(dir, 'gone.js')}:1:1)`, line: null, column: null }]);
  });
});
