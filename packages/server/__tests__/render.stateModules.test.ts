import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

// コードを実行できないランタイム（workerd）の道を、Node で通す
const support = vi.hoisted(() => ({ vm: true }));
vi.mock('../src/runtimeSupport', () => ({ vmRunsCode: () => support.vm, importsDataUrls: async () => support.vm }));

import { renderToString } from '../src/render';
import { SSR_MODULE_RESOLVER_KEY, SSR_STATE_LOADER_KEY } from '../src/protocol/ssrSnapshot';

/**
 * 状態のモジュールは描画の後に残らず、リクエストの間で何も共有しない（#876）。ランタイムは import したモジュールを
 * プロセスの終わりまで持つので、描画ごとに import していた 4.34 までは、描画のたびにモジュールが 1 つと、描画が状態に
 * 書いた値（取得した利用者のデータ）が残った。
 */
describe('renderToString — 状態のモジュール（#876）', () => {
  let dir: string;
  const resolveModule = (url: URL) => join(dir, url.pathname);
  // 状態の読み込みを渡すのは state の側もなので、コミットされた dist（前のリリース）ではなく src を使う
  const bootstraps = [async () => (await import('../../state/src/exports')).bootstrapState()];
  const render = (html: string, path = '/') => renderToString(html, { url: `http://localhost:3000${path}`, bootstraps, resolveModule });
  const shown = (html: string) => html.replace(/<wcs-ssr[\s\S]*?<\/wcs-ssr>/g, '').match(/<p[^>]*>[^<]*(?=<\/p>)/g)!.map((p) => p.replace(/^<p[^>]*>/, ''));
  const p = (...paths: string[]) => paths.map((path) => `<p data-wcs="textContent: ${path}"></p>`).join('');

  const REQUEST_STATE = `
    let nextId = 1;
    const seen = [];
    export default {
      path: location.pathname,
      id: crypto.randomUUID(),
      ids: "",
      $connectedCallback() { seen.push(this.path); this.ids = [nextId++, nextId++, ...seen].join(" "); },
    };`;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wcs-state-modules-'));
    writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
    writeFileSync(join(dir, 'request.js'), REQUEST_STATE);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    support.vm = true;
    vi.restoreAllMocks();
  });

  const sources: [string, string][] = [
    ['src', `<wcs-state enable-ssr src="/request.js"></wcs-state>`],
    ['inline', `<wcs-state enable-ssr><script type="module">${REQUEST_STATE}</script></wcs-state>`],
  ];

  it.each(sources)('%s: 評価時に決まる値も、トップレベルの変数も、前のリクエストのものにならない', async (_name, state) => {
    const page = state + p('path', 'ids', 'id');
    const alice = shown(await render(page, '/user/alice'));
    const bob = shown(await render(page, '/user/bob'));
    expect(alice.slice(0, 2)).toEqual(['/user/alice', '1 2 /user/alice']);
    expect(bob.slice(0, 2)).toEqual(['/user/bob', '1 2 /user/bob']);
    expect(bob[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(bob[2]).not.toBe(alice[2]);
  });

  describe('描画が状態に書いた値', () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const LOADS_USER = `export default { user: null, $connectedCallback() { this.user = globalThis.__wcsUser; } };`;

    /** 20 回描いて、描画ごとの「利用者」のうち、まだ生きているものの数 */
    async function alive(state: string): Promise<number> {
      const users: WeakRef<object>[] = [];
      for (let i = 0; i < 20; i++) {
        let user: object | null = { name: `user ${i}` };
        (globalThis as any).__wcsUser = user;
        users.push(new WeakRef(user));
        user = null;
        expect(shown(await render(state + p('user.name')))).toEqual([`user ${i}`]);
      }
      delete (globalThis as any).__wcsUser;
      for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        gc();
      }
      return users.filter((ref) => ref.deref() !== undefined).length;
    }

    // 最後の描画のものは、文書の後始末が残っている間は生きていてよい
    it('src: 描画の後に回収される', async () => {
      writeFileSync(join(dir, 'user.js'), LOADS_USER);
      expect(await alive(`<wcs-state enable-ssr src="/user.js"></wcs-state>`)).toBeLessThanOrEqual(1);
    });

    it('inline: 描画の後に回収される', async () => {
      expect(await alive(`<wcs-state enable-ssr><script type="module">${LOADS_USER}</script></wcs-state>`)).toBeLessThanOrEqual(1);
    });

    it('import する src（TypeScript、コードを実行できないランタイム）でも、状態の一番上の層に書いた値は回収される', async () => {
      writeFileSync(join(dir, 'user.ts'), LOADS_USER.replace('user: null', 'user: null as unknown'));
      expect(await alive(`<wcs-state enable-ssr src="/user.ts"></wcs-state>`)).toBeLessThanOrEqual(1);
      support.vm = false;
      expect(await alive(`<wcs-state enable-ssr src="/user.js"></wcs-state>`)).toBeLessThanOrEqual(1);
    });
  });

  it('コードを実行できないランタイム（workerd）でも、src の状態は描画ごとに別のモジュールになる', async () => {
    support.vm = false;
    const page = sources[0][1] + p('path', 'ids');
    expect(shown(await render(page, '/user/alice'))).toEqual(['/user/alice', '1 2 /user/alice']);
    expect(shown(await render(page, '/user/bob'))).toEqual(['/user/bob', '1 2 /user/bob']);
  });

  it.each([true, false])('1 つの描画で同じ src を 2 度読んでも、別の状態になる（実行できる: %s）', async (vm) => {
    support.vm = vm;
    writeFileSync(join(dir, 'twice.js'), `export default { list: [], $connectedCallback() { this.list = [...this.list, "x"]; }, get size() { return this.list.length; } };`);
    const html = await render(
      `<wcs-state src="/twice.js"></wcs-state><wcs-state mount="a" src="/twice.js"></wcs-state><wcs-state mount="b" src="/twice.js"></wcs-state>${p('size', 'a.size', 'b.size')}`,
    );
    expect(shown(html)).toEqual(['1', '1', '1']);
  });

  it('state 属性・json 属性・.json の src は、これまでどおり state が読む', async () => {
    const fetched: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => { fetched.push(String(url)); return new Response('{ "msg": "fetched" }'); });
    const asked = vi.fn(resolveModule);
    const one = (state: string) => renderToString(state + p('msg'), { url: 'http://localhost:3000/', bootstraps, resolveModule: asked });
    expect(shown(await one(`<script type="application/json" id="data">{ "msg": "by id" }</script><wcs-state state="data" src="/request.js"></wcs-state>`))).toEqual(['by id']);
    expect(shown(await one(`<wcs-state json='{ "msg": "attribute" }'><script type="module">export default { msg: "inline" };</script></wcs-state>`))).toEqual(['attribute']);
    expect(shown(await one(`<wcs-state src="/data.json?v=1"></wcs-state>`))).toEqual(['fetched']);
    expect(fetched).toEqual(['http://localhost:3000/data.json?v=1']);
    expect(asked).not.toHaveBeenCalled();
  });

  it('file: の src も評価する', async () => {
    const src = pathToFileURL(join(dir, 'request.js')).href;
    const page = `<wcs-state src="${src}"></wcs-state>${p('ids')}`;
    expect(shown(await render(page))).toEqual(['1 2 /']);
    expect(shown(await render(page))).toEqual(['1 2 /']);
  });

  it('ファイルを書き換えると、次の描画から新しい本文になる', async () => {
    const page = `<wcs-state src="/edited.js"></wcs-state>${p('msg')}`;
    writeFileSync(join(dir, 'edited.js'), `export default { msg: "before" };`);
    expect(shown(await render(page))).toEqual(['before']);
    writeFileSync(join(dir, 'edited.js'), `export default { msg: "after" };`);
    expect(shown(await render(page))).toEqual(['after']);
  });

  it('Bun でも、ファイルの写しを作らずに評価する', async () => {
    (globalThis as any).Bun = { version: 'simulated' };
    const before = readdirSync(dir);
    try {
      writeFileSync(join(dir, 'during.js'), `import { readdirSync } from "node:fs"; export default { copies: readdirSync(${JSON.stringify(dir)}).filter((f) => f.startsWith(".wcs-render-")).length };`);
      expect(shown(await render(`<wcs-state src="/during.js"></wcs-state>${p('copies')}`))).toEqual(['0']);
      expect(readdirSync(dir).sort()).toEqual([...before, 'during.js'].sort());
    } finally {
      delete (globalThis as any).Bun;
    }
  });

  describe('失敗', () => {
    const failing = async (html: string) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      return render(html).then(() => { throw new Error('rendered'); }, (error: Error) => error);
    };

    it('評価で投げたものは、描画の失敗になる。src はそのまま、inline はどのスクリプトかを言って', async () => {
      writeFileSync(join(dir, 'throws.js'), `throw new RangeError("at the top"); export default {};`);
      expect(await failing(`<wcs-state src="/throws.js"></wcs-state>`)).toMatchObject({ name: 'RangeError', message: 'at the top' });
      const inline = await failing(`<wcs-state><script type="module">throw new RangeError("at the top"); export default {};</script></wcs-state>`);
      expect(inline.message).toBe('[@wcstack/server] Failed to evaluate the inline <script type="module"> of <wcs-state>: at the top');
      expect(inline.cause).toMatchObject({ name: 'RangeError' });
    });

    it('構文の誤りと、無いファイルは、これまでどおりランタイムの言葉で', async () => {
      expect((await failing(`<wcs-state><script type="module">export default { msg: };</script></wcs-state>`)).message).toMatch(/^\[@wcstack\/state\] Failed to evaluate the inline <script> of <wcs-state>: .*Unexpected token/);
      expect((await failing(`<wcs-state src="/missing.js"></wcs-state>`)).message).toMatch(/missing\.js/);
    });

    it('失敗した後の描画は、ふつうに描ける', async () => {
      await failing(`<wcs-state src="/throws.js"></wcs-state>`);
      expect(shown(await render(`<wcs-state src="/request.js"></wcs-state>${p('ids')}`))).toEqual(['1 2 /']);
    });
  });

  it('描画の後は、置いた 2 つの口が元に戻っている', async () => {
    const g = globalThis as Record<symbol, unknown>;
    await render(`<wcs-state json="{}"></wcs-state>`);
    expect(SSR_STATE_LOADER_KEY in g || SSR_MODULE_RESOLVER_KEY in g).toBe(false);
    const mine = () => null;
    g[SSR_STATE_LOADER_KEY] = mine;
    try {
      await render(`<wcs-state json="{}"></wcs-state>`);
      expect(g[SSR_STATE_LOADER_KEY]).toBe(mine);
    } finally {
      delete g[SSR_STATE_LOADER_KEY];
    }
  });
});
