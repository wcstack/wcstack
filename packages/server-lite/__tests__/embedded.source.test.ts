import vm from 'node:vm';
import { afterAll, expect, it, vi } from 'vitest';

// embedded.js の元のファイルを、束ねずに動かす（束ねたものは embedded.test.ts）。束ねるときと同じく、`node:` を差し替える
for (const name of ['node:fs', 'node:fs/promises', 'node:url', 'node:vm', 'node:path', 'node:buffer']) vi.doMock(name, () => import('../src/embedded/node'));
const real = globalThis.console;
await import('../src/embedded/index');
const { complete, lacks, told } = await import('../src/embedded/engine');
globalThis.console = real;
const api = (globalThis as any).WcsServerLite;
afterAll(() => { delete (globalThis as any).WcsServerLite; });

const url = 'http://shop.test/a?b=1';
const run = async (page: string, options: object = {}): Promise<any> => {
  api.start(page, JSON.stringify({ url, ...options }));
  await vi.waitFor(() => expect(api.done).toBe(true));
  return { ...api };
};
const root = '<wcs-state enable-ssr src="/s.js"></wcs-state>';

it('状態を、モジュール・JSON のファイル・データ・inline から読む', async () => {
  const drawn = await run(
    `${root}<wcs-state mount="d" src="/d%20.json"></wcs-state><wcs-state mount="j" json="%%j%%"></wcs-state>
     <wcs-state mount="i"><script type="module">export default { v: typeof import.meta.url }</script></wcs-state>
     <wcs-state mount="broken" json="{"></wcs-state><p title="%%o%%">{{ q }}{{ d.v }}{{ j.v }}{{ i.v }}{{ dir }}</p>`,
    { files: { '/s.js': 'export default { q: location.search, dir: import.meta.dirname };', '/d .json': '{"v":"D"}' }, slots: { j: { v: 'J' }, o: { a: 1 } } },
  );
  expect(drawn.error).toBe('');
  expect(drawn.html.replace(/<!--.*?-->/g, '')).toContain('<p title="{&#34;a&#34;:1}">?b=1DJstring/</p>');
});

it('読めないものの理由を、場所と一緒に返す', async () => {
  expect((await run('<wcs-state enable-ssr src="/s.ts"></wcs-state>', { files: { '/s.ts': '' } })).error).toBe('<wcs-state src="/s.ts">: a state is a .js, .mjs or .json file here');
  expect((await run(root)).error).toBe('<wcs-state src="/s.js">: "files" has no /s.js');
  expect((await run('<wcs-state enable-ssr><script type="module">import "./a.js"; export default {};</script></wcs-state>')).error)
    .toBe(`the state's inline module imports "./a.js", and there is no import here: bundle it into one file (1:45)`);
  expect((await run(root, { files: { '/s.js': 'export const a = 1;' } })).error).toContain('has no `export default`');
  expect((await run(root, { files: { '/s.js': 'export default {' } })).error).toContain('does not parse');
  expect((await run(root, { files: { '/s.js': 'throw "stop"; export default {};' } })).error).toBe('stop');
  expect((await run(root, { files: { '/s.js': 'throw new Error("no"); export default {};' } })).error).toBe('no');
});

it('先に始めた描画は、後のものの結果を書き換えない', async () => {
  const slow = 'export default { async $connectedCallback() { await globalThis.gate; } };';
  let open!: () => void;
  (globalThis as any).gate = new Promise<void>((resolve) => { open = resolve; });
  api.start(`${root}<p>1</p>`, JSON.stringify({ url, files: { '/s.js': slow } }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(api.done).toBe(false);
  const second = await run('<wcs-state enable-ssr json="{}"></wcs-state><p>2</p>');
  open();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect({ ...api }).toEqual(second);
  expect(second.html).toContain('<p>2</p>');
  delete (globalThis as any).gate;
});

it('描けないページは、どの enable-ssr も外し、slots を場所に合う書き方で埋めて返す', async () => {
  const page = (ssr: string, json: string, text: string): string =>
    `<div><wcs-state mount="a"${ssr} src="/a.js"></wcs-state></div><SCRIPT type="application/json" id="s"> ${json} </SCRIPT><p>${text} %%none%%</p><wcs-state${ssr} src="/s.js"></wcs-state><b enable-ssr></b>`;
  const drawn = await run(page(' enable-ssr=""', '%%v%%', '%%v%% %%n%%'), { slots: { v: ['<'], n: 1 } });
  expect(drawn.error.split('\n')).toHaveLength(2);
  expect(drawn.html).toBe(page('', '["\\u003c"]', '[&#34;&#60;&#34;] 1'));
});

it('エンジンに無いものを補う', async () => {
  const context = vm.createContext({});
  const g = vm.runInContext('delete globalThis.Intl; globalThis', context);
  complete(g);
  const why = (code: string): string | null => {
    lacks.reason = null;
    try { vm.runInContext(code, context); } catch { /* 理由を読む */ }
    return lacks.reason;
  };
  const text = (code: string): string => vm.runInContext(code, context);
  expect(text('[0, -0, 999, -1234567.8915, 0.0004].map((n) => n.toLocaleString()).join(" ")')).toBe('0 -0 999 -1,234,567.892 0');
  expect(text('(1e6).toLocaleString("ja-JP")')).toBe('1,000,000');
  expect(why('(1).toLocaleString("en", { style: "percent" })')).toContain('it cannot format 1 for "en"');
  expect(why('NaN.toLocaleString()')).toContain('NaN');
  expect(why('(1).toLocaleString("en-IN")')).toContain('en-IN');
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) expect(why(`new Date(0).${name}()`)).toContain('a date');
  for (const name of ['NumberFormat', 'DateTimeFormat']) expect(why(`new Intl.${name}()`)).toContain(`Intl.${name}`);
  expect(text('Intl.getCanonicalLocales("ja")[0]')).toBe('ja');
  expect(why('fetch("/")')).toContain('network');
  expect(why('setTimeout(() => {}, 1)')).toContain('timers');
  const order: string[] = [];
  told.length = 0;
  g.told = (what: string) => order.push(what);
  text('setTimeout(() => told("timer")); queueMicrotask(() => told("micro")); clearTimeout(0); console.log("x"); console.warn("a", 1); console.error(new Error("b"))');
  expect(told).toEqual(['a 1', 'Error: b']);
  await vi.waitFor(() => expect(order).toEqual(['micro', 'timer']));
});
