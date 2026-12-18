import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToString, installBaseUrl } from '../src/render';

/**
 * Bun と Deno でも Node と同じに描く（#850）。Hono の研究で ssr-news を Bun 1.4.5 と Deno 2.9.6 で動かして
 * 見つかった 3 つ: Bun では `<wcs-state src>` の状態がすべての描画で共有された、描画中の相対 URL の fetch が
 * Node でしか解決されなかった、Bun では本文に `.` のある inline の状態が初期化に失敗した。このテストは Node で
 * 走るので、Bun の分は `globalThis.Bun` を置いて Bun の道を通す。3 つのランタイムでの確かめは PR に書いた。
 */
describe('renderToString — Bun と Deno でも Node と同じに描く（#850）', () => {
  const text = (html: string, id: string) => html.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1];

  describe('inline の状態', () => {
    it('本文に "." があっても描け、base64 の data: URL から読まれる', async () => {
      const html = await renderToString(
        `<wcs-state><script type="module">export default { message: "a dot.", from: import.meta.url.slice(0, 28) };</script></wcs-state>` +
        `<p id="message" data-wcs="textContent: message"></p><p id="from" data-wcs="textContent: from"></p>`,
        { url: 'http://localhost:3000/' },
      );
      expect(text(html, 'message')).toBe('a dot.');
      expect(text(html, 'from')).toBe('data:text/javascript;base64,');
    });

    it('同じ inline の状態を 2 回描いても、状態のオブジェクトを共有しない', async () => {
      const page =
        `<wcs-state><script type="module">export default { visits: 0, $connectedCallback() { this.visits = this.visits + 1; } };</script></wcs-state>` +
        `<p id="visits" data-wcs="textContent: visits"></p>`;
      expect(text(await renderToString(page, { url: 'http://localhost:3000/' }), 'visits')).toBe('1');
      expect(text(await renderToString(page, { url: 'http://localhost:3000/' }), 'visits')).toBe('1');
    });

    it('描画の後は、URL.createObjectURL と Blob が元に戻っている', async () => {
      const before = { create: URL.createObjectURL, Blob: globalThis.Blob };
      await renderToString(`<wcs-state><script type="module">export default { a: "b.c" };</script></wcs-state>`, { url: 'http://localhost:3000/' });
      expect(URL.createObjectURL).toBe(before.create);
      expect(globalThis.Blob).toBe(before.Blob);
    });
  });

  describe('描画中の相対 URL の fetch', () => {
    const originalFetch = globalThis.fetch;
    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('"/" で始まる URL は、描画の URL のオリジンで解決してから fetch に渡す（Bun と Deno の fetch は相対 URL を読まない）', async () => {
      const calls: unknown[] = [];
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        calls.push(input);
        return new Response(JSON.stringify({ message: 'from the API' }), { headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;
      const html = await renderToString(
        `<wcs-state><script type="module">export default { message: "", async $connectedCallback() { this.message = (await (await fetch("/api/greeting")).json()).message; } };</script></wcs-state>` +
        `<p id="message" data-wcs="textContent: message"></p>`,
        { url: 'http://localhost:3000/articles/3' },
      );
      expect(text(html, 'message')).toBe('from the API');
      expect(calls).toEqual(['http://localhost:3000/api/greeting']);
    });

    it('installBaseUrl は fetch を包み、restore で元の fetch に戻す。URL と絶対 URL の文字列はそのまま渡す', async () => {
      const calls: unknown[] = [];
      const stub = vi.fn(async (input: RequestInfo | URL) => {
        calls.push(input);
        return new Response('ok');
      }) as typeof fetch;
      globalThis.fetch = stub;
      const restore = installBaseUrl('http://localhost:3001');
      try {
        expect(globalThis.fetch).not.toBe(stub);
        await fetch('/a');
        await fetch('http://example.com/b');
        const url = new URL('http://example.com/c');
        await fetch(url);
        expect(calls).toEqual(['http://localhost:3001/a', 'http://example.com/b', url]);
      } finally {
        restore();
      }
      expect(globalThis.fetch).toBe(stub);
    });
  });

  // `.js` は import せずに評価する（stateModule.ts、#876）ので、写しが要るのは、ランタイムに任せるファイル（`.ts` など）だけ
  describe('Bun: import する <wcs-state src> のモジュール（TypeScript）', () => {
    let dir: string;
    const bootstraps = () => [
      async () => (await import('../../state/src/exports')).bootstrapState(),
    ];
    const page = `<wcs-state enable-ssr src="/js/state.ts"></wcs-state><p id="title" data-wcs="textContent: title"></p><p id="evaluation" data-wcs="textContent: evaluation"></p><p id="visits" data-wcs="textContent: visits"></p><p id="file" data-wcs="textContent: file"></p>`;

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'wcs-state-src-bun-'));
      mkdirSync(join(dir, 'js'));
      writeFileSync(join(dir, 'js', 'format.js'), `export const shout = (s) => s.toUpperCase();\n`);
      writeFileSync(join(dir, 'js', 'state.ts'), [
        `import { shout } from "./format.js";`,
        `globalThis.__wcsBunEvaluations = (globalThis.__wcsBunEvaluations ?? 0) + 1;`,
        `export default {`,
        `  title: shout("from a copy"),`,
        `  evaluation: globalThis.__wcsBunEvaluations,`,
        `  file: import.meta.url.split("/").pop(),`,
        `  visits: 0 as number,`,
        `  $connectedCallback() { this.visits++; },`,
        `};`,
        ``,
      ].join('\n'));
    });

    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
      delete (globalThis as Record<string, unknown>).__wcsBunEvaluations;
    });

    async function asBun<T>(run: () => Promise<T>): Promise<T> {
      (globalThis as Record<string, unknown>).Bun = { version: 'simulated' };
      try {
        return await run();
      } finally {
        delete (globalThis as Record<string, unknown>).Bun;
      }
    }

    it('描画ごとに、隣に作った写しから読み直す（相対 import は同じに解決し、写しは描画の後に消える）', async () => {
      const options = () => ({ url: 'http://localhost:3000/', bootstraps: bootstraps(), resolveModule: (url: URL) => join(dir, url.pathname) });
      const first = await asBun(() => renderToString(page, options()));
      expect(readdirSync(join(dir, 'js')).filter((name) => name.startsWith('.wcs-render-'))).toEqual([]);
      const second = await asBun(() => renderToString(page, options()));
      expect(readdirSync(join(dir, 'js')).sort()).toEqual(['format.js', 'state.ts']);

      // 問い合わせ（?wcs-render=）ではなく、別のパスの写しから読んだ — Bun はパスごとにモジュールを 1 つ持つ
      expect(text(first, 'file')).toMatch(/^\.wcs-render-[0-9a-f-]{36}-state\.ts$/);
      expect(text(second, 'file')).toMatch(/^\.wcs-render-[0-9a-f-]{36}-state\.ts$/);
      expect(text(second, 'file')).not.toBe(text(first, 'file'));
      expect(text(first, 'title')).toBe('FROM A COPY');
      expect(text(first, 'visits')).toBe('1');
      expect(text(second, 'visits')).toBe('1');
      expect(Number(text(second, 'evaluation'))).toBe(Number(text(first, 'evaluation')) + 1);
      // src は出力に書いたまま（クライアントはブラウザの URL で読む）
      expect(second).toContain('src="/js/state.ts"');
    });

    it('写しを書けなければ、理由を言って失敗する', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(asBun(() => renderToString(page, {
          url: 'http://localhost:3000/',
          bootstraps: bootstraps(),
          resolveModule: (url) => join(dir, 'missing', url.pathname),
        }))).rejects.toThrow(/Bun loads a module once per file, so each render of <wcs-state src> imports a copy of .*state\.ts written next to it .*failed/);
      } finally {
        error.mockRestore();
      }
    });
  });
});
