import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { fetchElements } from '../../fetch/src/server-lite';
import { routerElements } from '../../router/src/server-lite';
import { revive } from '../../server-lite/src/compiled';
import { compile, renderToString } from '../../server-lite/src/exports';

// `compile` は server-lite のもの。fetch と router の変更で動くように、ここに置く（scripts/verify.mjs の選び方）
const block = (text = ''): string => `<script type="application/json" id="seed">${text}</script>`;

it('fetch と router: どのルートも、同時に描いても renderToString と同じ', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wcs-compile-'));
  onTestFinished(() => {
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });
  vi.stubGlobal('fetch', async (input: unknown) => Response.json({ name: String(input) }));
  const elements = [fetchElements, routerElements];
  const at = (text = ''): string => `${block(text)}<wcs-state mount="page" state="seed"></wcs-state><wcs-state enable-ssr src="/r.js"></wcs-state>
    <wcs-router enable-ssr data-wcs="typedParams: p"><template><wcs-route path="/">top {{ page.a }}</wcs-route>
    <wcs-route path="/u/:id(int)"><wcs-fetch data-wcs="url: url; value: u"></wcs-fetch>{{ u.name }} {{ page.a }}</wcs-route></template></wcs-router><wcs-outlet></wcs-outlet>`;
  const code = '{ p: {}, u: null, get url() { return this.p.id ? "/api/" + this.p.id : null; } }';
  writeFileSync(join(dir, 'r.js'), `export default ${code};`);
  const states = { '/r.js': new Function(`return ${code}`)() };
  const drawn = compile(at(), { elements, states });
  const again = revive(JSON.parse(JSON.stringify(drawn)), { elements, states });
  const urls = ['http://a/', 'http://a/u/1', 'http://b/u/2'];
  const html = await Promise.all(urls.map((url, a) => drawn.render({ seed: { a } }, { url })));
  for (const [a, url] of urls.entries()) expect(html[a]).toBe(await renderToString(at(JSON.stringify({ a })), { url, elements, resolveModule: () => join(dir, 'r.js') }));
  expect(await Promise.all(urls.map((url, a) => again.render({ seed: { a } }, { url })))).toEqual(html);
  expect(html[2]).toContain('http://b/api/2');
  // ルートの中のブロックは、どの URL でも、起動時に断る
  expect(() => compile(`<wcs-state enable-ssr json="{}"></wcs-state><wcs-router><template><wcs-route path="/">${block()}</wcs-route></template></wcs-router>`, { elements })).toThrow('cannot be written there');
  // `html:` のあるルートは、保存したページでは、どの URL でも描く前に断る
  const doc = compile('<wcs-state enable-ssr json="{}"></wcs-state><wcs-router><template><wcs-route path="/doc"><p data-wcs="html: h"></p></wcs-route></template></wcs-router>', { elements });
  expect(() => revive(JSON.parse(JSON.stringify(doc)), { elements })).toThrow('<p data-wcs="html: h"> needs an HTML parser');
});
