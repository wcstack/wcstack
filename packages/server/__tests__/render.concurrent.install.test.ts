import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToString } from '../src/render';
import { SSR_MODULE_RESOLVER_KEY, SSR_STATE_LOADER_KEY } from '../src/protocol/ssrSnapshot';

/**
 * プロセスで最初の `concurrent` の描画（アクセサはまだ無い）。アクセサはプロセスに一度だけ置かれるので、
 * render.concurrent.test.ts と分けた。
 *
 * `concurrent` の無い描画はグローバルを差し替えるので、その途中でアクセサを置くと、その描画の値をプロセスの値と
 * して覚える。さらにその描画の後始末は、状態のモジュールを読む口を defineProperty と delete で戻すので、置いた
 * アクセサを消し、以後の `concurrent` の描画は `<wcs-state src>` を読めなくなる。
 */
describe('renderToString — 最初の concurrent の描画', () => {
  let dir: string;
  const g = globalThis as Record<string | symbol, unknown>;
  const text = (html: string, id: string) => html.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1];
  const page = (name: string, wait: number): string =>
    `<wcs-state><script type="module">export default { name: "", async $connectedCallback() { ` +
    `await new Promise((r) => setTimeout(r, ${wait})); this.name = ${JSON.stringify(name)}; } };</script></wcs-state>` +
    `<p id="name" data-wcs="textContent: name"></p>`;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wcs-concurrent-install-'));
    writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
    writeFileSync(join(dir, 'state.js'), `export default { name: "from a file" };\n`);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('進んでいる concurrent の無い描画が終わるのを待ってから、アクセサを置く', async () => {
    expect(g.document).toBeUndefined();
    const done: string[] = [];
    const [serial, concurrent] = await Promise.all([
      renderToString(page('serial', 50)).then((out) => { done.push('serial'); return out; }),
      renderToString(page('concurrent', 0), { concurrent: true }).then((out) => { done.push('concurrent'); return out; }),
    ]);
    expect(done).toEqual(['serial', 'concurrent']);
    expect(text(serial, 'name')).toBe('serial');
    expect(text(concurrent, 'name')).toBe('concurrent');

    // the accessors are there, and outside a render they give the process's values
    for (const key of [SSR_MODULE_RESOLVER_KEY, SSR_STATE_LOADER_KEY, 'document']) {
      expect(typeof Object.getOwnPropertyDescriptor(g, key)?.get).toBe('function');
      expect(g[key]).toBeUndefined();
    }
    // and a later render reads its <wcs-state src> through them
    const later = await renderToString(`<wcs-state src="/state.js"></wcs-state><p id="name" data-wcs="textContent: name"></p>`, {
      concurrent: true,
      url: 'http://localhost:3000/',
      resolveModule: (url) => join(dir, url.pathname),
    });
    expect(text(later, 'name')).toBe('from a file');
  });
});
