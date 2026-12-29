import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as vm from 'node:vm';

// ランタイムの答えを、テストごとに切り替える（workerd はどちらにも false と答える）
const support = vi.hoisted(() => ({ vm: true, dataUrls: true }));
vi.mock('../src/runtimeSupport', () => ({
  vmRunsCode: () => support.vm,
  importsDataUrls: async () => support.dataUrls,
}));

import { installGlobals, loadRenderWindow, renderToString, WINDOW_INTRINSICS } from '../src/render';

/**
 * Cloudflare Workers の workerd でも描く（#852）。Hono の研究で ssr-news を workerd（wrangler dev）で動かして
 * 見つかった 2 つ: `node:vm` がスタブで（`Script.runInContext` が必ず投げる）、happy-dom の `new Window()` が
 * どの描画でも投げた。data: URL を import しないので、inline の状態は評価できない。このテストは Node で走るので、
 * runtimeSupport を差し替えて workerd の答えを返させる。workerd での確かめは PR に書いた。
 */
describe('renderToString — Cloudflare Workers（workerd）でも描く（#852）', async () => {
  const RenderWindow = await loadRenderWindow();
  const text = (html: string, id: string) => html.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1];
  const asWindow = (w: InstanceType<typeof RenderWindow>) => w as unknown as Record<string, unknown>;

  afterEach(() => {
    support.vm = true;
    support.dataUrls = true;
  });

  describe('happy-dom の window', () => {
    it('node:vm がコードを実行できれば（Node・Bun・Deno）、組み込みの値を VM の文脈から写す', async () => {
      const window = new RenderWindow();
      try {
        // 文脈は、組み込みの値が初めて読まれたときに作られる（@wcstack/happy-dom。happy-dom は window ごとに作る）
        const windowArray = asWindow(window).Array;
        expect(vm.isContext(window)).toBe(true);
        expect(windowArray).toBe(vm.runInContext('Array', window as unknown as vm.Context));
        expect(windowArray).not.toBe(Array);
      } finally {
        await window.happyDOM.close();
      }
    });

    it('実行できなければ、VM の文脈にせず、組み込みの値をこの realm から写す', async () => {
      support.vm = false;
      const window = new RenderWindow();
      try {
        expect(vm.isContext(window)).toBe(false);
        expect(asWindow(window).Array).toBe(Array);
        expect(asWindow(window).JSON).toBe(JSON);
        expect(asWindow(window).Promise).toBe(Promise);
        // happy-dom が自分で置くものは、happy-dom のもの
        expect(asWindow(window).AbortController).not.toBe(AbortController);
        // VM の文脈を通しても undefined のもの（この realm の global と、書き換えられない値）
        expect(asWindow(window).global).toBeUndefined();
        expect(asWindow(window).NaN).toBeUndefined();
      } finally {
        await window.happyDOM.close();
      }
    });

    it('どの名前も、VM の文脈を通したときと同じ種類の値になる', async () => {
      const throughVm = new RenderWindow();
      support.vm = false;
      const direct = new RenderWindow();
      try {
        for (const name of WINDOW_INTRINSICS) {
          const a = asWindow(throughVm)[name];
          const b = asWindow(direct)[name];
          expect({ name, type: typeof b }).toEqual({ name, type: typeof a });
          if (typeof a === 'function') expect({ name, fn: (b as () => void).name }).toEqual({ name, fn: (a as () => void).name });
        }
      } finally {
        await throughVm.happyDOM.close();
        await direct.happyDOM.close();
      }
    });

    it('写す名前の一覧は、入っている happy-dom の VM のスクリプトと同じ', () => {
      const entry = createRequire(import.meta.url).resolve('@wcstack/happy-dom');
      const script = readFileSync(join(dirname(entry), 'window', 'VMGlobalPropertyScript.js'), 'utf8');
      const names = [...script.matchAll(/^this\.(\w+) = globalThis\.(\w+);$/gm)].map((m) => m[1]);
      expect(names.length).toBeGreaterThan(0);
      expect([...WINDOW_INTRINSICS]).toEqual(names);
    });

    it('node:vm がコードを実行できなくても、ページを描ける', async () => {
      support.vm = false;
      const html = await renderToString(
        `<wcs-state enable-ssr json='{"items":["a","b"]}'></wcs-state><ul><template data-wcs="for: items"><li data-wcs="textContent: ."></li></template></ul>`,
        { url: 'http://localhost:3000/' },
      );
      // 行は描かれ、ハイドレーションのスナップショット（<wcs-ssr>。行のテンプレートを持つ）も付く
      expect(html.replace(/<wcs-ssr[\s\S]*<\/wcs-ssr>/, '').match(/<li>[^<]*<\/li>/g)).toEqual(['<li>a</li>', '<li>b</li>']);
      expect(html).toContain('<wcs-ssr');
    });
  });

  describe('data: URL を import できないとき', () => {
    let dir: string;
    const bootstraps = () => [
      async () => (await import('../../state/src/exports')).bootstrapState(),
    ];

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'wcs-state-src-workerd-'));
      mkdirSync(join(dir, 'js'));
      writeFileSync(join(dir, 'js', 'state.js'), `export default { visits: 0, $connectedCallback() { this.visits++; } };\n`);
    });

    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('inline の状態の描画は、src に移すよう言って失敗する（読めない data: URL を渡さない）', async () => {
      support.vm = false;
      support.dataUrls = false;
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(renderToString(
          `<wcs-state><script type="module">export default { message: "inline" };</script></wcs-state><p id="message" data-wcs="textContent: message"></p>`,
          { url: 'http://localhost:3000/' },
        )).rejects.toThrow(/inline <script type="module"> state cannot be evaluated in this runtime, which imports no data: URL[\s\S]*<wcs-state src="\.\/state\.js">[\s\S]*resolveModule/);
      } finally {
        error.mockRestore();
      }
    });

    it('src の状態は描け、描画ごとに別のモジュールになる', async () => {
      support.vm = false;
      support.dataUrls = false;
      const page = `<wcs-state enable-ssr src="/js/state.js"></wcs-state><p id="visits" data-wcs="textContent: visits"></p>`;
      const options = () => ({ url: 'http://localhost:3000/', bootstraps: bootstraps(), resolveModule: (url: URL) => join(dir, url.pathname) });
      expect(text(await renderToString(page, options()), 'visits')).toBe('1');
      expect(text(await renderToString(page, options()), 'visits')).toBe('1');
    });

    it('描画の外の installGlobals は、これまでどおり JavaScript の Blob に data: URL を返す', async () => {
      support.dataUrls = false;
      // 描画を 1 回してから（その描画は inline の状態を断る）
      await renderToString(`<p>no state</p>`, { url: 'http://localhost:3000/' });
      const window = new RenderWindow();
      const restore = installGlobals(window);
      try {
        expect(URL.createObjectURL(new Blob(['export default 1'], { type: 'text/javascript' }))).toMatch(/^data:text\/javascript;base64,/);
      } finally {
        restore();
        await window.happyDOM.close();
      }
    });
  });
});
