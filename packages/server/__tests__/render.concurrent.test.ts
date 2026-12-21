import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import type { Window } from '@wcstack/happy-dom';
import { renderToString } from '../src/render';

/**
 * `concurrent: true` の描画（同時に進む描画）。グローバルは描画ごとに AsyncLocalStorage で切り替わる。
 *
 * どのページも、状態の $connectedCallback でタイマーを待ってから値を書く。同時に描くと、描画が入り混じる。
 * スナップショット（`enable-ssr`）を使わないのは、テンプレートの id の連番が、server のテストが読む
 * @wcstack/state のコミット済みの dist（リリースのときに作り直す）では、まだ描画をまたいで数えるため。
 */
const page = (name: string, wait: number): string =>
  `<wcs-state><script type="module">export default { name: "", async $connectedCallback() { ` +
  `await new Promise((r) => setTimeout(r, ${wait})); this.name = ${JSON.stringify(name)}; } };</script></wcs-state>` +
  `<p>{{ name }}</p>`;

const stateBootstrap = async (): Promise<void> => {
  const { bootstrapState } = await import('@wcstack/state');
  bootstrapState();
};

describe('renderToString — concurrent', () => {
  it('同時に進めても、1 つずつ描いたときと同じ HTML を返す', async () => {
    const pages = [page('Alice', 30), page('Bob', 5), page('Carol', 15)];
    const alone: string[] = [];
    for (const html of pages) alone.push(await renderToString(html));
    for (const [i, out] of alone.entries()) expect(out).toContain(['Alice', 'Bob', 'Carol'][i]);

    const together = await Promise.all([...pages, ...pages].map((html) => renderToString(html, { concurrent: true })));
    expect(together).toEqual([...alone, ...alone]);
  });

  it('mutex を待たない: 遅いページの描画の途中で、速いページの描画が終わる', async () => {
    const done: string[] = [];
    await Promise.all([
      renderToString(page('slow', 200), { concurrent: true }).then(() => done.push('slow')),
      renderToString(page('fast', 0), { concurrent: true }).then(() => done.push('fast')),
    ]);
    expect(done).toEqual(['fast', 'slow']);
  });

  it('描画の中のコードは自分の document を見て、描画の外のコードはプロセスの値を見る', async () => {
    const outside = (globalThis as { document?: unknown }).document;
    const seen: unknown[] = [];
    const bootstraps = [stateBootstrap, () => { seen.push(globalThis.document); }];
    let readOutside: unknown = 'not read';
    const timer = new Promise<void>((resolve) => setTimeout(() => {
      readOutside = (globalThis as { document?: unknown }).document;
      resolve();
    }, 10));
    const [a, b] = await Promise.all([
      renderToString(page('A', 40), { concurrent: true, bootstraps }),
      renderToString(page('B', 40), { concurrent: true, bootstraps }),
      timer,
    ]);
    expect(a).toContain('A');
    expect(b).toContain('B');
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
    expect(seen[0]).toBeTruthy();
    // the timer was started outside the renders: it ran while both were in progress, and saw the process's value
    expect(readOutside).toBe(outside);
    expect((globalThis as { document?: unknown }).document).toBe(outside);
  });

  it('同時に進む 2 つの描画は、それぞれの baseUrl で相対 URL を解決する', async () => {
    const hrefs: Record<string, string> = {};
    const capture = (key: string) => () => { hrefs[key] = new URL('/x').href; };
    await Promise.all([
      renderToString(page('one', 20), { concurrent: true, baseUrl: 'http://one.test', bootstraps: [stateBootstrap, capture('one')] }),
      renderToString(page('two', 20), { concurrent: true, baseUrl: 'http://two.test', bootstraps: [stateBootstrap, capture('two')] }),
    ]);
    expect(hrefs).toEqual({ one: 'http://one.test/x', two: 'http://two.test/x' });
    // outside a render, URL is the process's own: a relative path has no base
    expect(() => new URL('/x')).toThrow();
  });

  it('同時に進む描画の後も、concurrent の無い描画は正しく描け、互いに順番を待つ', async () => {
    await renderToString(page('warm', 0), { concurrent: true });
    const done: string[] = [];
    const [slow, fast] = await Promise.all([
      renderToString(page('slow', 100)).then((out) => { done.push('slow'); return out; }),
      renderToString(page('fast', 0)).then((out) => { done.push('fast'); return out; }),
    ]);
    expect(slow).toContain('slow');
    expect(fast).toContain('fast');
    expect(done).toEqual(['slow', 'fast']);
  });

  /**
   * グローバルに置く関数（`<wcs-state src>` の読み先の振り分け）を描画の中で作ると、その関数は描画の関数のスコープを
   * 閉じ込め、そこにある描画のウィンドウを持ち続ける。V4 の試作は描画のたびにそれを置き直し、次の描画がその前の値を
   * 退避した関数をスコープに持ったので、前の描画のウィンドウは次の描画が終わるまで残った。振り分けはプロセスに一度
   * だけ、描画の外で作る。
   */
  it('同時に進む描画のウィンドウは、描画が終われば回収される（グローバルに置いた関数が持ち続けない）', async () => {
    // a full GC on demand, without a command-line flag (the flag is this test file's worker's only)
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    v8.setFlagsFromString('--no-expose-gc');

    let previous: WeakRef<object> | undefined;
    let closing: Promise<void> | undefined;
    await renderToString('<p>first</p>', {
      concurrent: true,
      bootstraps: [
        stateBootstrap,
        () => {
          const window = (globalThis as unknown as { window: Window }).window;
          previous = new WeakRef(window);
          // keep the close the cleanup starts, to wait until it settled: until then happy-dom's pending timer
          // holds the window
          const api = window.happyDOM;
          const close = api.close.bind(api);
          api.close = () => (closing = close());
          // move this render's objects to the old generation, where only a full GC takes them
          gc();
        },
      ],
    });
    await closing;
    // outside any render, in a later job (new WeakRef() keeps its target until the end of the job it ran in)
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
    expect(previous!.deref()).toBeUndefined();
  });
});

/**
 * 17 個のグローバルのほかに描画が置くもの（4.35 で増えた）も、描画ごとに切り替わる: 状態のモジュールを読む口
 * （#876）、`baseUrl` で相対 URL を解決する fetch（#850）、inline の状態を data: URL から読ませる Blob と
 * `URL.createObjectURL`（#850）、Bun で書いた状態のファイルの写し（#850）。どれも、2 つの描画が同じ時に置くと、
 * 後から置いたほうの値をもう一方も読む。
 */
describe('renderToString — concurrent: 4.35 で増えた、描画が置くもの', () => {
  let dir: string;
  const text = (html: string, id: string) => html.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1];
  const wait = 'await new Promise((r) => setTimeout(r, 10));';

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wcs-concurrent-'));
    writeFileSync(join(dir, 'package.json'), '{ "type": "module" }');
    for (const name of ['one', 'two']) {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, 'state.js'), `export default { name: "", async $connectedCallback() { ${wait} this.name = ${JSON.stringify(name)}; } };\n`);
    }
    mkdirSync(join(dir, 'ts'));
    writeFileSync(join(dir, 'ts', 'state.ts'), `export default { file: import.meta.url.split("/").pop(), visits: 0 as number, async $connectedCallback() { ${wait} this.visits++; } };\n`);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('<wcs-state src> は、それぞれの描画の resolveModule で読む', async () => {
    const page = `<wcs-state src="/state.js"></wcs-state><p id="name" data-wcs="textContent: name"></p>`;
    const render = (name: string) =>
      renderToString(page, { concurrent: true, url: 'http://localhost:3000/', resolveModule: (url) => join(dir, name, url.pathname) });
    const outs = await Promise.all(['one', 'two', 'one', 'two'].map(render));
    expect(outs.map((html) => text(html, 'name'))).toEqual(['one', 'two', 'one', 'two']);
  });

  it('"/" で始まる URL の fetch は、それぞれの描画の baseUrl で解決する', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => new Response(String(input))) as typeof fetch;
    try {
      const page =
        `<wcs-state><script type="module">export default { from: "", async $connectedCallback() { ${wait} ` +
        `this.from = await (await fetch("/api")).text(); } };</script></wcs-state><p id="from" data-wcs="textContent: from"></p>`;
      const outs = await Promise.all(['http://one.test', 'http://two.test'].map((origin) => renderToString(page, { concurrent: true, url: `${origin}/` })));
      expect(outs.map((html) => text(html, 'from'))).toEqual(['http://one.test/api', 'http://two.test/api']);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('inline の状態を読ませる Blob と URL.createObjectURL は描画の中だけのもので、描画の外のコードにはプロセスのものが見える', async () => {
    const own = { Blob: globalThis.Blob, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    // a bootstrap tells when the render is under way; what awaits it here runs outside the render
    let entered!: () => void;
    const inRender = new Promise<void>((resolve) => (entered = resolve));
    const outsideRead = inRender.then(() => [globalThis.Blob, URL.createObjectURL, URL.revokeObjectURL]);
    const insideBlobs: unknown[] = [];
    const bootstraps = [stateBootstrap, () => { insideBlobs.push(globalThis.Blob); entered(); }];
    // import.meta keeps the server from evaluating the state: the state imports it from the URL createObjectURL gives
    const page =
      `<wcs-state><script type="module">export default { from: import.meta.url.slice(0, 28), async $connectedCallback() { ${wait} } };</script></wcs-state>` +
      `<p id="from" data-wcs="textContent: from"></p>`;
    const outs = await Promise.all([renderToString(page, { concurrent: true, bootstraps }), renderToString(page, { concurrent: true, bootstraps })]);
    expect(outs.map((html) => text(html, 'from'))).toEqual(['data:text/javascript;base64,', 'data:text/javascript;base64,']);
    expect(await outsideRead).toEqual([own.Blob, own.create, own.revoke]);
    expect(insideBlobs).toHaveLength(2);
    for (const Blob of insideBlobs) expect(Blob).not.toBe(own.Blob);
    expect([globalThis.Blob, URL.createObjectURL, URL.revokeObjectURL]).toEqual([own.Blob, own.create, own.revoke]);
  });

  it('Bun: 同時に進む描画が import した状態のファイルの写しは、それぞれの描画の後で消える', async () => {
    const page = `<wcs-state src="/state.ts"></wcs-state><p id="file" data-wcs="textContent: file"></p><p id="visits" data-wcs="textContent: visits"></p>`;
    (globalThis as Record<string, unknown>).Bun = { version: 'simulated' };
    try {
      const outs = await Promise.all([1, 2].map(() =>
        renderToString(page, { concurrent: true, url: 'http://localhost:3000/', resolveModule: (url) => join(dir, 'ts', url.pathname) })));
      const files = outs.map((html) => text(html, 'file'));
      for (const file of files) expect(file).toMatch(/^\.wcs-render-[0-9a-f-]{36}-state\.ts$/);
      expect(files[1]).not.toBe(files[0]);
      expect(outs.map((html) => text(html, 'visits'))).toEqual(['1', '1']);
      expect(readdirSync(join(dir, 'ts'))).toEqual(['state.ts']);
    } finally {
      delete (globalThis as Record<string, unknown>).Bun;
    }
  });
});
