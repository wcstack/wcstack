import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { renderToString } from '../src/render';

/**
 * workerd（Cloudflare Workers）は、`fetch`・`Event`・`CustomEvent`・`Blob` を globalThis 自身ではなく、その
 * プロトタイプに持つ。最初の `concurrent` の描画が置くアクセサは、globalThis 自身のものだけを覚えていたので、
 * そこでは最初の描画から後、描画の外でもこれらが undefined になった。アクセサはプロセスに一度だけ置かれるので、
 * ファイルを分けた。
 */
describe('renderToString — globalThis がプロトタイプから継ぐもの（workerd）', () => {
  const names = ['fetch', 'Event', 'CustomEvent', 'Blob'];
  const g = globalThis as Record<string, unknown>;
  const proto = Object.getPrototypeOf(globalThis) as object;
  const own = names.map((name) => Object.getOwnPropertyDescriptor(g, name)!);

  beforeAll(() => {
    names.forEach((name, i) => {
      delete g[name];
      Object.defineProperty(proto, name, own[i]);
    });
  });
  afterAll(() => {
    names.forEach((name, i) => {
      delete (proto as Record<string, unknown>)[name];
      Object.defineProperty(g, name, own[i]);
    });
  });

  it('concurrent の描画の後も、描画の外から同じものが読める', async () => {
    const before = names.map((name) => g[name]);
    expect(names.map((name) => Object.hasOwn(g, name))).toEqual([false, false, false, false]);
    expect(before.map((value) => typeof value)).toEqual(Array(4).fill('function'));
    const html = await renderToString(`<wcs-state json='{"n":1}'></wcs-state><p data-wcs="textContent: n"></p>`, { concurrent: true });
    expect(html).toContain('>1</p>');
    expect(names.map((name) => g[name])).toEqual(before);
  });
});
