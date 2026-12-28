import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPage, renderToString, UnsupportedPageError, VERSION } from '../src/exports';
import { StringElement, type StringElements, type StringPage } from '../../state/src/protocol/stringElements';

// 要素のパッケージの受け取り方。本物の fetch と router は packages/server/__tests__/string.elements.* が DOM と比べる
class Late extends StringElement {
  static readonly hasPendingPromise = true;
  static readonly wcBindable = { protocol: 'wc-bindable', version: 1, properties: [{ name: 'value', event: 'late-value' }] };
  pendingPromise: Promise<void> | null = null;
  value: string | null = null;

  connectedCallback(): void {
    const ms = Number(this.getAttribute('ms'));
    this.pendingPromise = new Promise<void>((resolve) => void setTimeout(resolve, ms)).then(() => {
      this.pendingPromise = null;
      this.value = 'late';
      this.dispatchEvent(new CustomEvent('late-value', { detail: 'late' }));
    });
  }
}

const drawn = vi.fn();
const pack = (over: Partial<StringElements> = {}): StringElements => ({
  protocol: 'wcstack-string-elements', package: 'x', release: VERSION, tagNames: ['x-late', 'x-path'],
  draw(n, d, reading) {
    drawn();
    if (n.tagName === 'x-late') d.live(n, () => new Late(), {});
    else d.html(({ request }) => `<x-path>${reading}|${request}</x-path>`);
  },
  ...over,
});
const page = (body: string, json = '{"a":"seed"}'): string => `<wcs-state enable-ssr json='${json}'></wcs-state>${body}`;
const body = (html: string): string => html.slice(html.indexOf('</wcs-state>') + 12);

afterEach(() => {
  vi.restoreAllMocks();
  drawn.mockClear();
});

describe('elements', () => {
  it('渡したパッケージのタグだけを描く。渡さなければ書いてあるまま', async () => {
    expect(body(await renderToString(page('<x-path></x-path>')))).toBe('<x-path></x-path>');
    expect(body(await renderToString(page('<x-path></x-path>'), { elements: [pack()] }))).toBe('<x-path>undefined|undefined</x-path>');
  });

  it('prepare が読んだものを渡す。描き方は鍵ごとに一度だけ作る', async () => {
    const prepare = vi.fn((_page: unknown, { url, baseHref }: StringPage) => ({ key: url!.pathname, reading: `${url!.pathname}${baseHref}`, request: url!.search }));
    const elements = [pack({ prepare })];
    const html = page('<x-path></x-path><!-- keys -->');
    const at = async (path: string): Promise<string> => body(await renderToString(html, { url: `http://h${path}`, baseHref: '/b/', elements }));
    expect(await at('/1?a')).toBe('<x-path>/1/b/|?a</x-path><!-- keys -->');
    expect(await at('/1?b')).toBe('<x-path>/1/b/|?b</x-path><!-- keys -->');
    expect(await at('/2')).toBe('<x-path>/2/b/|</x-path><!-- keys -->');
    expect([prepare.mock.calls.length, drawn.mock.calls.length]).toEqual([3, 2]);
  });

  it('prepare が投げたことは、描けない理由になる', async () => {
    const elements = [pack({ prepare: () => { throw new Error('no route'); } })];
    expect(await checkPage(page('<x-path></x-path>'), { elements })).toEqual({ ok: false, reasons: [{ message: 'no route', line: null, column: null }] });
    await expect(renderToString(page('<x-path></x-path>'), { elements })).rejects.toBeInstanceOf(UnsupportedPageError);
  });

  it('知らないものと、違う版のものは受け取らない', async () => {
    for (const wrong of [undefined, {}, () => {}]) await expect(renderToString('', { elements: [wrong as never] })).rejects.toThrow(TypeError);
    await expect(checkPage('', { elements: [pack({ release: '4.0.0' })] })).rejects.toThrow(`x is 4.0.0 and @wcstack/server-lite is ${VERSION}`);
    await expect(checkPage(page(''), { elements: [pack({ release: `${VERSION.split('.', 2).join('.')}.99-rc.1` })] })).resolves.toEqual({ ok: true, reasons: [] });
  });
});

describe('要素が始めた仕事', () => {
  const late = (ms: number): string => page(`<x-late ms="${ms}" data-wcs="value: a"></x-late>{{ a }}`);

  it('終わるのを待つ。時間の上限が無くても', async () => {
    for (const timeoutMs of [undefined, 0]) expect(await renderToString(late(5), { elements: [pack()], timeoutMs })).toContain('<!--wcs-t:a-->late<!--wcs-/t-->');
  });

  it('時間を使い切ったら、警告して、それ抜きで描く', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await renderToString(late(60_000), { elements: [pack()], timeoutMs: 20 })).not.toContain('late<!--');
    expect(warn.mock.calls.map(([m]) => m)).toEqual([expect.stringContaining('[wcs/ssr-pending-timeout]')]);
    expect(warn.mock.calls[0][0]).toContain('within 20 ms');
  });
});
