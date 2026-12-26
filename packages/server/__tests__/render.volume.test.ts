import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToString } from '../src/render';

/**
 * ボリューム（`<wcs-state mount="p">`）の `$connectedCallback` を描画が待つ。ルートとコンポーネントのものは
 * connectedCallbackPromise で待っていたが、ボリュームのそれは接ぎ木が済んだ合図なので、callback が読むデータは
 * HTML に入らなかった。実行中の callback は、`<wcs-fetch>` の要求と同じ pendingPromise で知らせる。
 *
 * state をソースから読むのは、コミット済みの dist が前のリリースのものだから（render.stateSrc.test.ts と同じ）。
 */
const g = globalThis as Record<string, any>;
const bootstraps = [async () => (await import('../../state/src/exports')).bootstrapState()];
const state = (attrs: string, body: string) => `<wcs-state ${attrs}><script type="module">export default { ${body} };</script></wcs-state>`;
const load = (key: string, ms: number) => `async $connectedCallback() { this.${key} = await globalThis.volumeTestLoad(${ms}); }`;
const volume = state('mount="cart"', `items: [], ${load('items', 30)}`);
const list = '<ul><template data-wcs="for: cart.items"><li>{{ .name }}</li></template></ul>';
/** 描かれた行の文字（`<template>` の中のひな形は数えない） */
const rows = (html: string) => (html.replace(/<template.*?<\/template>/gs, '').match(/<li>.*?<\/li>/gs) ?? []).map((li) => li.replace(/<[^>]*>/g, ''));

beforeAll(() => {
  g.volumeTestLoad = (ms: number) => new Promise((resolve) => setTimeout(() => resolve([{ name: 'tea' }, { name: 'cup' }]), ms));
});
afterAll(() => { delete g.volumeTestLoad; });

describe('renderToString — ボリュームの $connectedCallback を待つ', () => {
  it.each([
    ['ルートの後', `${state('enable-ssr', '')}${volume}`],
    ['ルートの前', `${volume}${state('enable-ssr', '')}`],
  ])('そこで読んだデータが HTML とスナップショットに入る: %s', async (_name, states) => {
    const html = await renderToString(`${states}${list}`, { bootstraps });
    expect(rows(html)).toEqual(['tea', 'cup']);
    expect(html).toContain('"cart":{"items":[{"name":"tea"},{"name":"cup"}]}');
  });

  it('同時に描いても、それぞれのページのものを待つ', async () => {
    const page = (ms: number) => `${state('enable-ssr', '')}${state('mount="cart"', `ms: ${ms}, items: [], ${load('items', ms)}`)}<b>{{ cart.ms }}</b>${list}`;
    const outs = await Promise.all([40, 5, 20].map((ms) => renderToString(page(ms), { bootstraps, concurrent: true })));
    expect(outs.map((html) => [html.match(/<b[^>]*>(.*?)<\/b>/s)![1].replace(/<[^>]*>/g, ''), rows(html).length])).toEqual([['40', 2], ['5', 2], ['20', 2]]);
  });

  it('ルートの $connectedCallback が、ボリュームの接ぎ木を待ってから呼ぶ形（README）は、互いを待って止まらない', async () => {
    const root = state('enable-ssr id="root"', `seen: '', async $connectedCallback() {
      await document.querySelector('wcs-state[mount="cart"]').connectedCallbackPromise;
      this.seen = 'items: ' + this['cart.items'].length;
    }`);
    const html = await renderToString(`${root}${volume}<p data-wcs="textContent: seen"></p>${list}`, { bootstraps, timeoutMs: 2000 });
    expect(html).toContain('>items: 0</p>'); // grafted, its own callback still running
    expect(rows(html)).toEqual(['tea', 'cup']);
  });

  it('失敗は報告して描き、終わらないものは時間切れで、それ抜きで描いて警告する', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const page = (body: string) => `${state('enable-ssr', '')}${state('mount="cart"', `items: [{ name: 'own' }], async $connectedCallback() { ${body} }`)}${list}`;
      expect(rows(await renderToString(page('throw new Error("no cart");'), { bootstraps }))).toEqual(['own']);
      expect(error.mock.calls.flat().map(String)).toContain('Error: no cart');
      expect(warn).not.toHaveBeenCalled();
      expect(rows(await renderToString(page('await new Promise(() => {});'), { bootstraps, timeoutMs: 200 }))).toEqual(['own']);
      const said = warn.mock.calls.map((c) => String(c[0]));
      expect(said).toHaveLength(1);
      expect(said[0]).toContain('[wcs/ssr-pending-timeout]');
      expect(said[0]).toContain("a volume's $connectedCallback");
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
  });
});
