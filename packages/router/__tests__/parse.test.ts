import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import type { Router } from '../src/components/Router';
import { addRouter, closePage, shown } from './navigationPage';

/**
 * <wcs-router> の <template> に書いたものが、ページでどうなるか（parse.ts）。本物の router で立ち上げ、
 * outlet に出たものと、router の公開の `routeChildNodes` を見る。
 */

/** レイアウトの見本 */
beforeEach(() => {
  document.body.innerHTML = '<template id="frame"><section class="frame"><slot></slot></section></template>';
});

afterEach(() => {
  closePage();
  vi.restoreAllMocks();
});

/** どの URL でも立ち上がるように、最後に fallback のルートを足す */
async function open(markup: string, url = '/'): Promise<{ router: Router; outlet: Element }> {
  history.replaceState(null, '', url);
  const router = await addRouter({ routes: `${markup}<wcs-route fallback></wcs-route>` });
  return { router, outlet: router.nextElementSibling! };
}

const texts = (nodes: Iterable<Node>): string[] =>
  [...nodes].filter((node) => node.nodeType !== Node.COMMENT_NODE).map((node) => node.textContent!.trim()).filter(Boolean);
const placeholders = (parent: Element): Comment[] =>
  [...parent.childNodes].filter((node): node is Comment => node.nodeType === Node.COMMENT_NODE && (node as Comment).data.startsWith('@@route:'));

describe('ルートの外に書いたもの', () => {
  it('要素もテキストも、書いた順のまま outlet に出ること', async () => {
    const { outlet } = await open('Text before<div class="box">Element</div>Text after');
    expect(texts(outlet.childNodes)).toEqual(['Text before', 'Element', 'Text after']);
    expect(outlet.querySelector('div.box')).not.toBeNull();
  });

  it('<wcs-layout> は <wcs-layout-outlet> に置き換わること（並んでいても、要素の中でも）', async () => {
    const { outlet } = await open(`
      <wcs-layout layout="frame">one</wcs-layout>
      <wcs-layout layout="frame">two</wcs-layout>
      <div class="container">
        <wcs-layout layout="frame">three</wcs-layout>
        <footer>Footer</footer>
      </div>
    `);
    expect(outlet.querySelectorAll(':scope > wcs-layout-outlet')).toHaveLength(2);
    expect(outlet.querySelectorAll('.container > wcs-layout-outlet')).toHaveLength(1);
    expect(outlet.querySelector('.container > footer')?.textContent).toBe('Footer');
    expect(outlet.querySelector('wcs-layout')).toBeNull();
  });

  it('<wcs-layout> の中身は、レイアウトのスロットに入ること（中のレイアウトも）', async () => {
    const { outlet } = await open(
      '<wcs-layout layout="frame"><p>outer</p><wcs-layout layout="frame"><span>Deep content</span></wcs-layout></wcs-layout>',
    );
    await vi.waitFor(() => expect(outlet.querySelector('.frame .frame span')?.textContent).toBe('Deep content'));
    expect(outlet.querySelector('.frame > p')?.textContent).toBe('outer');
  });
});

describe('ルート', () => {
  it('<wcs-route> は目印のコメントに置き換わり、当たったルートの中身だけがその場所に出ること', async () => {
    const { router, outlet } = await open(
      '<wcs-route path="/"><h1>home</h1></wcs-route><wcs-route path="/test"><h1>test</h1></wcs-route>',
      '/test',
    );
    expect(outlet.querySelector('wcs-route')).toBeNull();
    const [home, test] = placeholders(outlet);
    expect(home.nextSibling).toBe(test);
    expect(test.nextSibling).toBe(outlet.querySelector('h1'));
    expect(shown(router)).toBe('test');
    expect(outlet.querySelectorAll('h1')).toHaveLength(1);
  });

  it('入れ子の <wcs-route> の目印は、親のルートの中身にあること', async () => {
    const markup = `
      <wcs-route path="/parent">
        <section></section>
        <wcs-route path="child"><h1>Child</h1></wcs-route>
      </wcs-route>
    `;
    const { router, outlet } = await open(markup, '/elsewhere');
    expect(placeholders(outlet)).toHaveLength(2); // 親と fallback
    expect(router.routeChildNodes[0].routeChildNodes.map((route) => route.absolutePath)).toEqual(['/parent/child']);
    await router.navigate('/parent/child');
    expect(shown(router)).toBe('Child');
    expect(outlet.querySelector('section')).not.toBeNull();
  });

  it('ルート内の <template>（state の for/if）の content を破壊しないこと', async () => {
    // <template> の子は childNodes ではなく .content に居る。汎用の再構築
    // （innerHTML = "" → appendChild）に通すと content が空になり、state の
    // 構造テンプレートを黙って破壊していた（SSR の orchestrated e2e が露出させた
    // 既存バグ — docs/ssr-router-design.md §5）
    const { outlet } = await open(`
      <wcs-route path="/">
        <ul>
          <template data-wcs="for: items">
            <li data-wcs="textContent: .name"></li>
          </template>
        </ul>
      </wcs-route>
    `);
    const inner = outlet.querySelector<HTMLTemplateElement>('ul > template')!;
    expect(inner.getAttribute('data-wcs')).toBe('for: items');
    expect(inner.content.querySelector('li')?.getAttribute('data-wcs')).toBe('textContent: .name');
  });
});

describe('同じパスのルートの警告', () => {
  const warnings = async (markup: string): Promise<string[]> => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await open(markup);
    return warn.mock.calls.map((call) => String(call[0]));
  };

  it('重複するルートごとに、2 つめから 1 回ずつ警告すること', async () => {
    const duplicate = "Duplicate route path detected: '/items' (defined as '/items')";
    const route = '<wcs-route path="/items"></wcs-route>';
    expect(await warnings(route + route + route)).toEqual([duplicate, duplicate]);
  });

  it('親子で同じパスになるもの（index。何階層でも）には警告しないこと', async () => {
    expect(await warnings(`
      <wcs-route path="/users">
        <wcs-route index>
          <wcs-route index></wcs-route>
        </wcs-route>
      </wcs-route>
    `)).toEqual([]);
  });
});
