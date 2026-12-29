import { join } from 'node:path';
import vm from 'node:vm';
import { parse } from 'acorn';
import { getQuickJS } from 'quickjs-emscripten';
import { beforeAll, describe, expect, it } from 'vitest';
import { PAGES, withState } from '../../state/__tests__/string/pages';
// @ts-expect-error -- the build script has no types
import { buildEmbedded } from '../build-embedded.mjs';
import type { EmbeddedOptions } from '../src/embedded/index';
import { renderToString } from '../src/render';

interface Drawn { done: boolean; html: string; error: string; warnings: string }
type Render = (page: string, options: EmbeddedOptions) => Promise<Drawn>;

const url = 'http://shop.test/orders?page=2';
let code: string;
/** Node の V8 から、Node とブラウザーのものを除いた環境 */
let bare: Render;
/** V8 ではなく、Intl も URL も無いエンジン */
let quick: Render;

beforeAll(async () => {
  code = await buildEmbedded({ state: join(import.meta.dirname, '../../state/src/string.ts') });

  const context = vm.createContext({});
  vm.runInContext(code, context);
  const { WcsServerLite } = context;
  bare = async (page, options) => {
    WcsServerLite.start(page, JSON.stringify(options));
    await new Promise((resolve) => setTimeout(resolve));
    return { ...WcsServerLite };
  };

  const engine = (await getQuickJS()).newContext();
  engine.unwrapResult(engine.evalCode(code)).dispose();
  quick = async (page, options) => {
    engine.unwrapResult(engine.evalCode(`WcsServerLite.start(${JSON.stringify(page)}, ${JSON.stringify(JSON.stringify(options))})`)).dispose();
    engine.unwrapResult(engine.runtime.executePendingJobs());
    return JSON.parse(engine.getString(engine.unwrapResult(engine.evalCode('JSON.stringify(WcsServerLite)'))));
  };
});

const both = [['Node の無い V8', () => bare], ['QuickJS', () => quick]] as const;

const template = (rows: string): string => `
<script type="application/json" id="seed">%%seed%%</script>
<wcs-state enable-ssr src="/page.js"></wcs-state><wcs-state mount="data" state="seed"></wcs-state>
<input type="hidden" name="token" value="%%token%%">${rows}`;
const LIST = '<ul><template data-wcs="for: data.items"><li>{{ .name }} {{ .price|locale }}</li></template></ul><p>{{ total|locale }} {{ page }} {{ late }}</p>';
const files = {
  '/page.js': `export default {
  page: new URLSearchParams(location.search).get("page"), late: "",
  get total() { return this.data.items.reduce((sum, item) => sum + item.price, 0); },
  async $connectedCallback() { await null; queueMicrotask(() => { this.late = new URL("../x", location.href).pathname; }); },
};`,
};
const seed = { items: [{ name: '豆 </script><b>', price: 48000 }, { name: '%%token%% %%seed%%', price: 1234.5 }] };

describe.each(both)('embedded.js: %s', (_name, engine) => {
  it('共通のページを、renderToString と同じに描く', async () => {
    const differs: string[] = [];
    for (const page of PAGES) {
      const html = withState(page);
      const outcome = (r: Promise<string>): Promise<string> => r.catch(() => 'ERROR');
      const expected = await outcome(renderToString(html, { url }));
      const { error, html: drawn, done } = await engine()(html, { url });
      // Intl の無いエンジンは、描けないと言う（違うものを描かない）
      if (/has no Intl/.test(error)) continue;
      if (!done || (error ? 'ERROR' : drawn) !== expected) differs.push(`${page.name}: ${error}`);
    }
    expect(differs).toEqual([]);
  });

  it('ページと分けて渡したデータで描き、データの中の %%名前%% は埋めない', async () => {
    const drawn = await engine()(template(LIST), { url, files, slots: { seed, token: 'a"<&' } });
    expect(drawn).toMatchObject({ done: true, error: '', warnings: '' });
    const json = JSON.stringify(seed).replace(/</g, '\\u003c');
    expect(drawn.html).toContain(`<script type="application/json" id="seed">${json}</script>`);
    expect(drawn.html).toContain('value="a&#34;&#60;&#38;"');
    const text = drawn.html.slice(drawn.html.indexOf('<ul>')).replace(/<!--.*?-->/g, '');
    expect(text).toBe('<ul><li>豆 &lt;/script&gt;&lt;b&gt; 48,000</li><li>%%token%% %%seed%% 1,234.5</li></ul><p>49,234.5 2 /x</p>');
  });

  it('描くたびに新しい状態で、前の結果を残さない', async () => {
    const first = await engine()(template(LIST), { url, files, slots: { seed: { items: [] }, token: 1 } });
    const failed = await engine()('<wcs-state enable-ssr src="/none.js"></wcs-state>', { url });
    const second = await engine()(template(LIST), { url, files, slots: { seed: { items: [] }, token: 1 } });
    expect(failed.error).toBe('<wcs-state src="/none.js">: "files" has no /none.js');
    expect(second).toEqual(first);
  });

  it('描けないときは、埋めたページを enable-ssr を外して返す', async () => {
    const drawn = await engine()(template(LIST), { url, files: { '/page.js': 'export default { a: document.title }' }, slots: { seed: [1], token: '<' } });
    expect(drawn.error).toBe(`the state's code uses "document" (/page.js:1:21)`);
    expect(drawn.html).toBe(template(LIST).replace(' enable-ssr', '').replace('%%seed%%', '[1]').replace('%%token%%', '&#60;'));
  });

  it.each([
    ['ほかのファイルの import', 'import { a } from "./a.js"; export default { a };', '<wcs-state src="/page.js"> imports "./a.js", and there is no import here: bundle it into one file'],
    ['通信', 'export default { async $connectedCallback() { await fetch("/api"); } };', 'this JavaScript engine has no network: pass what the state fetches as data'],
    ['タイマー', 'export default { async $connectedCallback() { await new Promise((r) => setTimeout(r, 10)); } };', 'this JavaScript engine has no timers: the state waits with setTimeout()'],
    ['default の無いモジュール', 'export const a = 1;', '<wcs-state src="/page.js"> has no `export default` that can be evaluated for each render'],
  ])('できないこと（%s）は、理由を返す', async (_what, source, error) => {
    const drawn = await engine()('<wcs-state enable-ssr src="/page.js"></wcs-state>', { url, files: { '/page.js': source } });
    expect(drawn).toMatchObject({ done: true, error, html: '<wcs-state src="/page.js"></wcs-state>' });
  });

  it('終わらない状態は done にならず、次は描ける', async () => {
    const stuck = 'export default { $connectedCallback() { return new Promise(() => {}); } };';
    expect((await engine()('<wcs-state enable-ssr src="/page.js"></wcs-state>', { url, files: { '/page.js': stuck } })).done).toBe(false);
    expect((await engine()('<wcs-state enable-ssr json="{}"></wcs-state>', { url })).done).toBe(true);
  });

  it('失敗した束縛を warnings で知らせる', async () => {
    const drawn = await engine()('<wcs-state enable-ssr json=\'{"a":"x"}\'></wcs-state><p>{{ a|locale }}</p>', { url });
    expect(drawn.error).toBe('');
    expect(drawn.warnings).toContain('locale');
  });
});

it('import を 1 つも含まない（goja は import() を読めない）', () => {
  const words: string[] = [];
  parse(code, { ecmaVersion: 2022, onToken: ({ type }) => { words.push(type.label); } });
  expect(words).not.toContain('import');
});

it('Intl の無いエンジンで、違う書き方になる数と日付は、描けないと言う', async () => {
  const page = (filter: string): string => `<wcs-state enable-ssr json='{"n":1234.5}'></wcs-state><p>{{ n|${filter} }}</p>`;
  expect((await quick(page('locale(de-DE)'), { url })).error).toBe('this JavaScript engine has no Intl: it cannot format 1234.5 for "de-DE"');
  expect((await quick(page('currency(JPY)'), { url })).error).toBe('this JavaScript engine has no Intl.NumberFormat');
});
