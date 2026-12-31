import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Router } from '../src/components/Router';
import { config, setConfig } from '../src/config';
import { joinInternalPath, normalizeBasename, normalizePathname } from '../src/normalizePathname';
import { upgradeProperties } from '../src/protocol/upgradeProperties';
import { ROUTES, addRouter, closePage, currentUrl, guarded, openPage, shown } from './navigationPage';
import './setup';

/**
 * <wcs-router> の公開の面（プロパティ、初期化、navigate() / replace()、接続と切断）と、Navigation API の無い
 * ブラウザの経路。本物の router をページの上で動かし、ページに出るものだけを見る（navigationPage.ts）。
 * navigate イベントの経路は navigateEvent.test.ts。
 */

/** 答えの出ないガード */
const PENDING = '() => new Promise(() => {})';
/** ガードの答えをテストが `decide(…)` で出す */
const DECIDED_LATER = '() => new Promise((resolve) => { globalThis.decide = resolve; })';
const asked = () => vi.waitFor(() => expect((globalThis as any).decide).toBeTypeOf('function'));
/** 渡された行き先と今のパスを残すガード */
const RECORDS = '(to, from) => { globalThis.guardSaw = [to, from]; return true; }';

const ROUTER = `<wcs-router><template>${ROUTES}</template></wcs-router>`;

/** Navigation API の無いブラウザで `url` を開く */
async function openWithoutNavigationApi(url: string, init: Parameters<typeof addRouter>[0] = {}): Promise<Router> {
  history.replaceState(null, '', url);
  return addRouter(init);
}

/** 書いたままのマークアップを置き、中の router がどれも立ち上がるまで待つ */
async function place(root: Element | ShadowRoot, html: string): Promise<void> {
  root.innerHTML = html;
  for (const router of root.querySelectorAll('wcs-router')) await (router as Router).connectedCallbackPromise;
}

/** <base href> を置く */
function baseHref(href: string): void {
  const base = document.createElement('base');
  base.setAttribute('href', href);
  document.head.appendChild(base);
}

/** 履歴の移動（戻る / 進む）: URL が変わってから popstate が来る */
function traverseTo(url: string): void {
  history.replaceState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** popstate の遷移が終わると router は wcs:navigate で知らせる */
const locationNotice = () =>
  new Promise<void>((resolve) => window.addEventListener('wcs:navigate', () => resolve(), { once: true }));
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Router', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    closePage();
    delete (globalThis as any).decide;
    delete (globalThis as any).guardSaw;
    document.head.querySelectorAll('base').forEach((base) => base.remove());
    vi.restoreAllMocks();
  });

  it('Routerクラスが存在すること', () => {
    expect(Router).toBeDefined();
    expect(typeof Router).toBe('function');
  });

  it('HTMLElementを継承していること', () => {
    expect(Object.getPrototypeOf(Router.prototype)).toBe(HTMLElement.prototype);
  });

  it('インスタンスを作成できること', () => {
    const router = document.createElement('wcs-router') as Router;
    expect(router).toBeInstanceOf(Router);
    expect(router).toBeInstanceOf(HTMLElement);
  });

  it('複数インスタンスを作成できること', () => {
    const router1 = document.createElement('wcs-router') as Router;
    const router2 = document.createElement('wcs-router') as Router;
    expect(router1).toBeInstanceOf(Router);
    expect(router2).toBeInstanceOf(Router);
    expect(router1).not.toBe(router2);
  });

  it('basenameプロパティを持つこと', () => {
    const router = document.createElement('wcs-router') as Router;
    expect(router.basename).toBeDefined();
    expect(typeof router.basename).toBe('string');
  });

  describe('properties', () => {
    it('routeChildNodesを取得できること', async () => {
      const router = await addRouter({ routes: '<wcs-route path="/"></wcs-route><wcs-route path="/about"></wcs-route>' });
      expect(router.routeChildNodes.map((route) => route.path)).toEqual(['/', '/about']);
    });

    it('pathのgetter/setterが動作すること', () => {
      const router = document.createElement('wcs-router') as Router;
      router.path = '/current';
      expect(router.path).toBe('/current');
    });
  });

  describe('パスの正規化', () => {
    it('normalizePathnameがパスを正規化すること', () => {
      // 先頭スラッシュ付与、連続スラッシュ削除、末尾スラッシュ削除
      expect(normalizePathname('foo/bar')).toBe('/foo/bar');
      expect(normalizePathname('//foo//bar')).toBe('/foo/bar');
      // ルートパスは "/" のまま
      expect(normalizePathname('/')).toBe('/');
      // 末尾の .html は削除
      expect(normalizePathname('/app/index.html')).toBe('/app');
    });

    it('normalizePathnameが空文字列やhtmlを正規化すること', () => {
      expect(normalizePathname('')).toBe('/');
      expect(normalizePathname('foo/bar')).toBe('/foo/bar');
      expect(normalizePathname('/index.html')).toBe('/');
      expect(normalizePathname('/app/index.html')).toBe('/app');
      expect(normalizePathname('/foo/')).toBe('/foo');
    });

    it('normalizePathnameがconfig.basenameFileExtensionsに従うこと', () => {
      const originalExts = [...config.basenameFileExtensions];

      // .php を追加
      setConfig({ basenameFileExtensions: ['.html', '.php'] });
      expect(normalizePathname('/app/index.php')).toBe('/app');
      expect(normalizePathname('/app/page.PHP')).toBe('/app'); // 大文字小文字を区別しない

      // .html のみ
      setConfig({ basenameFileExtensions: ['.html'] });
      expect(normalizePathname('/app/index.php')).toBe('/app/index.php'); // .php は削除されない

      // 空配列の場合、何も削除しない
      setConfig({ basenameFileExtensions: [] });
      expect(normalizePathname('/app/index.html')).toBe('/app/index.html');

      setConfig({ basenameFileExtensions: originalExts });
    });

    it('normalizeBasenameがconfig.basenameFileExtensionsに従うこと', () => {
      const originalExts = [...config.basenameFileExtensions];

      // .php を追加
      setConfig({ basenameFileExtensions: ['.html', '.php'] });
      expect(normalizeBasename('/app/index.php')).toBe('/app');

      // 空配列の場合、何も削除しない
      setConfig({ basenameFileExtensions: [] });
      expect(normalizeBasename('/app/index.html')).toBe('/app/index.html');

      setConfig({ basenameFileExtensions: originalExts });
    });

    it('normalizeBasenameが正規化されること', () => {
      expect(normalizeBasename('')).toBe('');
      expect(normalizeBasename('/')).toBe('');
      expect(normalizeBasename('app')).toBe('/app');
      expect(normalizeBasename('/app/')).toBe('/app');
      expect(normalizeBasename('/app/index.html')).toBe('/app');
    });

    it('joinInternalPathがベースとパスを結合すること', () => {
      expect(joinInternalPath('', '/about')).toBe('/about');
      expect(joinInternalPath('/app', '/')).toBe('/app/');
      expect(joinInternalPath('/app', 'about')).toBe('/app/about');
    });

  });

  describe('outlet', () => {
    it('直後に置かれた <wcs-outlet> を使うこと（新しく作らない）', async () => {
      await place(document.body, `${ROUTER}<wcs-outlet id="placed"></wcs-outlet>`);
      const router = document.querySelector('wcs-router') as Router;
      expect(router.outlet).toBe(document.getElementById('placed'));
      expect(document.querySelectorAll('wcs-outlet')).toHaveLength(1);
      expect(shown(router)).toBe('/');
    });

    it('サーバーが描いた印（data-wcs-ssr）の無い outlet に書いてある中身は、消さないこと', async () => {
      await place(document.body, `${ROUTER}<wcs-outlet><p id="authored">written by hand</p></wcs-outlet>`);
      expect(shown(document.querySelector('wcs-router') as Router)).toBe('/');
      expect(document.querySelector('wcs-outlet > #authored')).not.toBeNull();
    });

    it('直後に無ければ、作って直後に置くこと', async () => {
      await place(document.body, `${ROUTER}<p id="after"></p>`);
      const router = document.querySelector('wcs-router') as Router;
      expect(router.nextElementSibling).toBe(router.outlet);
      expect(router.nextElementSibling!.tagName.toLowerCase()).toBe('wcs-outlet');
      expect(router.nextElementSibling!.nextElementSibling).toBe(document.getElementById('after'));
      expect(shown(router)).toBe('/');
    });

    it('親の無い router は、document.body に作ること', async () => {
      const router = document.createElement('wcs-router') as Router;
      router.innerHTML = `<template>${ROUTES}</template>`;
      await router.connectedCallback();
      expect((router.outlet as unknown as Element).parentNode).toBe(document.body);
      expect(document.querySelector('wcs-outlet h1')!.textContent).toBe('/');
      router.disconnectedCallback();
    });

    describe('離れた位置の <wcs-outlet> の警告（docs/router-outlet-placement.md）', () => {
      it('直後に outlet が無く、別の場所に outlet があれば、その outlet を名指して 1 回警告し、挙動は変えないこと', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await place(document.body, `${ROUTER}<header></header><main><wcs-outlet></wcs-outlet></main>`);
        const router = document.querySelector('wcs-router') as Router;
        const placed = document.querySelector('main wcs-outlet')!;

        // 挙動は従来どおり: 直後に作り、置かれた outlet は使わない
        expect(router.outlet).not.toBe(placed);
        expect(shown(router)).toBe('/');
        expect(placed.childNodes).toHaveLength(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain('[wcs/router-outlet-misplaced]');
        expect(warn.mock.calls[0][0]).toContain('Move the <wcs-outlet> right after the <wcs-router>');
        expect(warn.mock.calls[0][1]).toBe(placed);

        // 同じ outlet について 2 度は言わない
        await addRouter();
        expect(warn).toHaveBeenCalledTimes(1);
      });

      it('別の router の直後にある outlet は、その router のものなので警告しないこと（マルチ Router）', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await place(document.body, `${ROUTER}<section>${ROUTER}<wcs-outlet></wcs-outlet></section>`);
        expect(warn).not.toHaveBeenCalled();
      });

      it('outlet がどこにも無い（router に作らせる）ページでは警告しないこと', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await place(document.body, `${ROUTER}<main></main>`);
        expect(warn).not.toHaveBeenCalled();
      });

      it('直後に outlet があれば、ほかに outlet があっても警告しないこと', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await place(document.body, `${ROUTER}<wcs-outlet></wcs-outlet><main><wcs-outlet></wcs-outlet></main>`);
        expect(warn).not.toHaveBeenCalled();
      });

      it('見るのは router と同じ root だけであること（shadow root の中の router は文書の outlet を見ない）', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        document.body.innerHTML = '<div id="host"></div><main><wcs-outlet></wcs-outlet></main>';
        const shadow = document.getElementById('host')!.attachShadow({ mode: 'open' });
        await place(shadow, `${ROUTER}<p></p>`);
        expect(warn).not.toHaveBeenCalled();

        await place(shadow, `${ROUTER}<p><wcs-outlet></wcs-outlet></p>`);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][1]).toBe(shadow.querySelector('p wcs-outlet'));
        shadow.innerHTML = '';
      });
    });

    it('outlet未設定の場合、エラーになること', () => {
      const router = document.createElement('wcs-router') as Router;
      expect(() => router.outlet).toThrow('[@wcstack/router] wcs-router has no outlet.');
    });

    it('template未設定の場合、エラーになること', () => {
      const router = document.createElement('wcs-router') as Router;
      expect(() => router.template).toThrow('[@wcstack/router] wcs-router has no template.');
    });
  });

  describe('navigate', () => {
    it('navigation APIがある場合、navigation.navigateを呼ぶこと', async () => {
      const { router, navigation } = await openPage('/base/', { basename: '/base' });
      const navigate = vi.spyOn(navigation, 'navigate');

      await router.navigate('/edit');

      expect(navigate.mock.calls).toEqual([['/base/edit']]);
      expect(shown(router)).toBe('/edit');
    });

    it('navigate() は、そのナビゲーションの表示が終わるまで解決しないこと', async () => {
      const { router } = await openPage('/', { routes: ROUTES + guarded('/admin', DECIDED_LATER) });
      let resolved = false;
      const navigated = router.navigate('/admin').then(() => { resolved = true; });
      await asked();
      await nextTask();
      expect(resolved).toBe(false);

      (globalThis as any).decide(true);
      await navigated;
      expect(shown(router)).toBe('/admin');
    });

    it('navigation.navigate が undefined を返しても（polyfill）navigate() は解決すること', async () => {
      const { router, navigation } = await openPage('/');
      vi.spyOn(navigation, 'navigate').mockReturnValue(undefined as any);
      await expect(router.navigate('/edit')).resolves.toBeUndefined();
    });

    it('navigation APIがない場合、履歴に積み、そのルートを表示して wcs:navigate で知らせること', async () => {
      const router = await openWithoutNavigationApi('/base/edit', {
        basename: '/base',
        routes: ROUTES + guarded('/admin', RECORDS),
      });
      const pushState = vi.spyOn(history, 'pushState');
      const notice = locationNotice();

      await router.navigate('/admin');

      expect(pushState.mock.calls).toEqual([[null, '', '/base/admin']]);
      expect((globalThis as any).guardSaw).toEqual(['/admin', '/edit']);
      expect(shown(router)).toBe('/admin');
      expect(router.path).toBe('/admin');
      await notice;
    });

    it('フォールバック経路: commit 後にページ先頭へスクロールすること', async () => {
      const router = await openWithoutNavigationApi('/base/', { basename: '/base' });
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      await router.navigate('/edit');
      expect(scrollSpy.mock.calls).toEqual([[0, 0]]);
    });

    it('フォールバック経路: guard に断られて表示が変わらない間は、スクロールしないこと', async () => {
      const router = await openWithoutNavigationApi('/edit', {
        routes: ROUTES.replace('path="/login"', 'path="/unused"') + guarded('/blocked', '() => false') + guarded('/login', PENDING),
      });
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      await router.navigate('/blocked');
      expect(shown(router)).toBe('/edit');
      expect(scrollSpy).not.toHaveBeenCalled();
    });

    // docs/router-state-contract-design.md §4.1 — クエリ / ハッシュ込みターゲットの受理
    describe('クエリ / ハッシュ込みターゲット (§4.1)', () => {
      it.each([
        ['クエリ付きは basename を pathname にのみ結合する', '/products?page=2', '/base/products?page=2'],
        ['クエリだけ（"?page=2"）は現在の pathname を維持する', '?page=2', '/base/list?page=2'],
        ['`?` 単独はクエリの全消去（pathname 維持・クエリ無し URL）', '?', '/base/list'],
        ['ハッシュは分解時に温存する', '/edit?q=x#section', '/base/edit?q=x#section'],
        ['navigate("") はルート扱い', '', '/base/'],
      ])('Navigation API に渡す URL: %s', async (_, target, url) => {
        const { router, navigation } = await openPage('/base/list?page=9', { basename: '/base' });
        const navigate = vi.spyOn(navigation, 'navigate');
        await router.navigate(target);
        expect(navigate.mock.calls).toEqual([[url]]);
      });

      it('フォールバック: クエリとハッシュは URL に残し、ルートはパスだけで当てること（欠陥 6 の修理）', async () => {
        const router = await openWithoutNavigationApi('/base/', { basename: '/base' });
        vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

        await router.navigate('/products?page=2');
        expect(currentUrl()).toBe('/base/products?page=2');
        expect(shown(router)).toBe('/products');
        expect(router.path).toBe('/products');
        // search は明示引数で渡る — §3.6
        expect(router.searchParams).toEqual({ page: '2' });

        await router.navigate('/edit?q=x#section');
        expect(currentUrl()).toBe('/base/edit?q=x#section');
        expect(shown(router)).toBe('/edit');
        expect(router.searchParams).toEqual({ q: 'x' });
      });
    });
  });

  describe('戻る / 進む（Navigation API の無いブラウザ: popstate）', () => {
    it('その URL のルートとクエリを表示して、wcs:navigate で知らせること', async () => {
      const router = await openWithoutNavigationApi('/edit', { routes: ROUTES + guarded('/admin', RECORDS) });
      const notice = locationNotice();
      traverseTo('/admin?page=2');
      await notice;
      expect((globalThis as any).guardSaw).toEqual(['/admin', '/edit']);
      expect(shown(router)).toBe('/admin');
      expect(router.path).toBe('/admin');
      expect(router.searchParams).toEqual({ page: '2' });
    });

    it('スクロールしないこと (traverse の復元は history.scrollRestoration が正解)', async () => {
      const router = await openWithoutNavigationApi('/edit');
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      const notice = locationNotice();
      traverseTo('/products');
      await notice;
      expect(shown(router)).toBe('/products');
      expect(router.searchParams).toEqual({}); // クエリの無い URL
      expect(scrollSpy).not.toHaveBeenCalled();
    });

    it('basename 配下でない URL へのものには動かないこと', async () => {
      const router = await openWithoutNavigationApi('/app/edit', { basename: '/app' });
      const noticed = vi.fn();
      window.addEventListener('wcs:navigate', noticed);
      traverseTo('/products');
      await nextTask();
      window.removeEventListener('wcs:navigate', noticed);
      expect(noticed).not.toHaveBeenCalled();
      expect(shown(router)).toBe('/edit');
      expect(router.path).toBe('/edit');
    });
  });

  describe('初期化', () => {
    it('basename プロパティへの代入は属性に書かれ、初期化がそれを読むこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      router.basename = '/app/';
      expect(router.getAttribute('basename')).toBe('/app/');
      // 使われている basename は初期化で確定する
      expect(router.basename).toBe('');

      history.replaceState(null, '', '/app/edit');
      router.innerHTML = `<template>${ROUTES}</template>`;
      document.body.appendChild(router);
      await router.connectedCallbackPromise;
      expect(router.basename).toBe('/app');
      expect(router.template).toBe(router.querySelector('template'));
      expect(shown(router)).toBe('/edit');
    });

    // noBasename.test.ts が本筋。ここは、最初の URL に合うルートが無いエラーに basename のヒントが付くかどうか
    describe('basename は URL から導かない（5.0）', () => {
      /** どの URL にも合わないルートだけの router を `url` で立ち上げて、そのエラーを見る */
      async function failAt(url: string, basename?: string): Promise<{ router: Router; message: string }> {
        history.replaceState(null, '', url);
        const router = document.createElement('wcs-router') as Router;
        if (basename !== undefined) router.setAttribute('basename', basename);
        router.innerHTML = '<template><wcs-route path="/never"></wcs-route></template>';
        const error = await router.connectedCallback().then(() => null, (e: Error) => e);
        return { router, message: error!.message };
      }

      it('basename の属性も <base href> も無いディープリンクでは、basename は空で、ルートを根から当てること', async () => {
        const { router, message } = await failAt('/other/page');
        expect(router.basename).toBe('');
        expect(message).toContain('No route matched for path: /other/page — the basename is empty');
        expect(message).toContain('an app served from a folder names it');
        expect(message).toContain('5.0 derives none (docs/migration-v5.md#base-href)');
      });

      it('basename の属性があればそれを使い、ヒントは出ないこと', async () => {
        const { router, message } = await failAt('/app/products/3', '/app');
        expect(router.basename).toBe('/app');
        expect(message).toMatch(/No route matched for path: \/products\/3$/);
      });

      it.each([
        ['そのパス（末尾のスラッシュは落とす）', '/app/', '/app', '/products/3'],
        ['"/" なら空', '/', '', '/app/products/3'],
        ['パスの無い URL（独自スキームのアプリ）なら空', 'app://shell', '', '/app/products/3'],
      ])('<base href> があればそれから導き、ヒントは出ないこと: %s', async (_, href, basename, path) => {
        baseHref(href);
        const { router, message } = await failAt('/app/products/3');
        expect(router.basename).toBe(basename);
        expect(message.endsWith(`No route matched for path: ${path}`)).toBe(true);
      });

      it('根で開いたときはヒントを出さないこと', async () => {
        const { message } = await failAt('/');
        expect(message).toMatch(/No route matched for path: \/$/);
      });
    });

    it('basename の undefined は最初の属性へ戻し、null は属性を外すこと', () => {
      const host = document.createElement('div');
      host.innerHTML = '<wcs-router basename="/authored"></wcs-router>';
      const router = host.firstElementChild as Router;
      router.basename = '/bound';
      expect(router.getAttribute('basename')).toBe('/bound');
      router.basename = undefined;
      expect(router.getAttribute('basename')).toBe('/authored');
      router.basename = null;
      expect(router.hasAttribute('basename')).toBe(false);
    });

    it('upgrade 前に代入された basename を取り込み直しても TypeError にならないこと', () => {
      const router = document.createElement('wcs-router') as Router;
      // upgrade 前の代入を再現（accessor を own データプロパティが隠している状態）
      Object.defineProperty(router, 'basename', { value: '/early', writable: true, configurable: true, enumerable: true });
      expect(() => upgradeProperties(router)).not.toThrow();
      expect(router.getAttribute('basename')).toBe('/early');
    });

    it('templateがない場合にエラーになること', async () => {
      const router = document.createElement('wcs-router') as Router;
      router.setAttribute('basename', '/app');
      await expect(router.connectedCallback()).rejects.toThrow('[@wcstack/router] wcs-router should have a <template> child element.');
    });
  });

  describe('a11y live region (docs/a11y-design.md §3-4)', () => {
    it('立ち上がった<wcs-router>の直下に、空のrole="status"リージョンがあること', async () => {
      const router = await addRouter();
      const region = router.a11yRegion;
      expect(region).not.toBeNull();
      expect(region!.parentElement).toBe(router);
      expect(region!.getAttribute('role')).toBe('status');
      expect(region!.textContent).toBe('');
      // display:none は live region を殺すため使わない — sr-only クリップで隠す
      expect(region!.style.display).not.toBe('none');
      expect(region!.style.position).toBe('absolute');
    });

    it('リージョンは最初の表示より前から文書にあること（後から足すとスクリーンリーダーに読まれない）', async () => {
      history.replaceState(null, '', '/admin');
      const opening = addRouter({ routes: ROUTES + guarded('/admin', DECIDED_LATER) });
      await asked();
      const router = document.querySelector('wcs-router') as Router;
      expect(shown(router)).toBeNull();
      expect(router.a11yRegion?.isConnected).toBe(true);
      (globalThis as any).decide(true);
      await opening;
      expect(shown(router)).toBe('/admin');
    });

    it('切断でリージョンを撤去し、再接続で回復すること', async () => {
      const router = await addRouter();
      const host = router.parentElement!;
      const first = router.a11yRegion;

      router.remove();
      expect(router.a11yRegion).toBeNull();
      expect(first!.parentElement).toBeNull();

      host.prepend(router);
      expect(router.a11yRegion).not.toBeNull();
      expect(router.a11yRegion!.parentElement).toBe(router);
      expect(router.querySelectorAll('[role="status"]')).toHaveLength(1);
    });
  });

  it('announce の未知値は announcePolicy として null に正規化されること', () => {
    const router = document.createElement('wcs-router') as Router;
    router.setAttribute('announce', 'tittle');
    expect(router.announcePolicy).toBeNull();

    router.setAttribute('announce', 'title');
    expect(router.announcePolicy).toBe('title');
  });

  describe('接続と切断', () => {
    it('接続している間だけナビゲーションを受け、つなぎ直しても初期化はやり直さないこと', async () => {
      const { router, navigation } = await openPage('/edit');
      const host = router.parentElement!;
      const outlet = router.outlet;
      await navigation.follow('/products').finished;
      expect(shown(router)).toBe('/products');

      router.remove();
      expect(navigation.follow('/orders').leavesPage).toBe(true);

      host.prepend(router);
      expect(shown(router)).toBe('/products'); // 初期化（今の URL の表示）を繰り返さない
      expect(router.outlet).toBe(outlet);
      expect(router.routeChildNodes).toHaveLength(8);
      await navigation.follow('/list').finished;
      expect(shown(router)).toBe('/list');
    });

    it('Navigation API の無いブラウザでは、接続している間だけ popstate を受けること', async () => {
      const router = await openWithoutNavigationApi('/edit');
      const host = router.parentElement!;
      router.remove();
      traverseTo('/products');
      await nextTask();
      expect(router.path).toBe('/edit');

      host.prepend(router);
      const notice = locationNotice();
      traverseTo('/orders');
      await notice;
      expect(shown(router)).toBe('/orders');
    });

    it('Navigation API のあるブラウザでは popstate を受けないこと（navigate イベントと二重になる）', async () => {
      const { router } = await openPage('/edit');
      traverseTo('/products');
      await nextTask();
      expect(router.path).toBe('/edit');
    });

    it('初期化の途中（ガードの答えを待つ間）に切断された router は、ナビゲーションを受けないこと', async () => {
      const opening = openPage('/admin', { routes: ROUTES + guarded('/admin', DECIDED_LATER) });
      await asked();
      const router = document.querySelector('wcs-router') as Router;
      const host = router.parentElement!;
      router.remove();
      (globalThis as any).decide(true);
      const { navigation } = await opening;
      expect(navigation.follow('/products').intercepted).toBeNull();

      // つなぎ直せば受ける
      host.prepend(router);
      await navigation.follow('/orders').finished;
      expect(shown(router)).toBe('/orders');
    });
  });

  describe('wcBindable', () => {
    it('wcBindableが正しく定義されていること', () => {
      expect(Router.wcBindable.protocol).toBe('wc-bindable');
      expect(Router.wcBindable.version).toBe(1);
      expect(Router.wcBindable.properties).toHaveLength(9);
      expect(Router.wcBindable.properties[0].name).toBe('navigateUrl');
      expect(Router.wcBindable.properties[0].event).toBe('wcs-router:navigate-url-changed');
      expect(Router.wcBindable.properties[1].name).toBe('replaceUrl');
      expect(Router.wcBindable.properties[1].event).toBe('wcs-router:replace-url-changed');
      expect(Router.wcBindable.properties[2].name).toBe('path');
      expect(Router.wcBindable.properties[2].event).toBe('wcs-router:path-changed');
    });

    // docs/router-state-contract-design.md §3.1 — 観測面は output-only
    // （properties のみ・inputs に無い → state 側の既定 authority=element）
    it('観測面 params/typedParams/searchParams/routeName が properties に宣言されていること', () => {
      const names = Router.wcBindable.properties.map(p => p.name);
      expect(names).toContain('params');
      expect(names).toContain('typedParams');
      expect(names).toContain('searchParams');
      expect(names).toContain('routeName');

      const byName = (n: string) => Router.wcBindable.properties.find(p => p.name === n)!;
      expect(byName('params').event).toBe('wcs-router:params-changed');
      expect(byName('typedParams').event).toBe('wcs-router:params-changed');
      expect(byName('searchParams').event).toBe('wcs-router:search-changed');
      expect(byName('routeName').event).toBe('wcs-router:route-name-changed');

      // detail は { params, typedParams } — 両プロパティとも getter で分派する
      const detail = { params: { id: '5' }, typedParams: { id: 5 } };
      const ev = new CustomEvent('wcs-router:params-changed', { detail });
      expect(byName('params').getter!(ev)).toBe(detail.params);
      expect(byName('typedParams').getter!(ev)).toBe(detail.typedParams);

      // 観測面は inputs に無い（output-only）
      const inputNames = (Router.wcBindable.inputs ?? []).map(i => i.name);
      for (const name of ['params', 'typedParams', 'searchParams', 'routeName', 'data']) {
        expect(inputNames).not.toContain(name);
      }
    });

    it('ロード済みデータ data が output-only の properties に宣言されていること', () => {
      const prop = Router.wcBindable.properties.find(p => p.name === 'data')!;
      expect(prop.event).toBe('wcs-router:data-changed');
      expect(prop.semantics).toBe('state');
      // getter 省略 = detail がデータそのもの
      expect(prop.getter).toBeUndefined();
    });
  });

  // docs/router-state-contract-design.md §3.4 — 発火規範 / §4.4 — same-match 判定
  describe('commitNavigation / isSameMatch', () => {
    const COMMIT = {
      params: { id: '5' },
      typedParams: { id: 5 },
      routeName: 'detail',
      search: '?q=x',
      path: '/products/5',
    };

    it('holdPath なら path-changed だけを releasePath() まで保留する（値は先にコミット済み）', () => {
      const router = document.createElement('wcs-router') as Router;
      const order: string[] = [];
      for (const ev of ['wcs-router:params-changed', 'wcs-router:path-changed']) {
        router.addEventListener(ev, (e) => order.push(`${ev}:${ev.endsWith('path-changed') ? (e as CustomEvent).detail : ''}`));
      }

      router.commitNavigation(COMMIT, true);
      expect(order).toEqual(['wcs-router:params-changed:']);
      expect(router.path).toBe('/products/5');

      router.releasePath();
      expect(order).toEqual(['wcs-router:params-changed:', 'wcs-router:path-changed:/products/5']);

      // 保留が無ければ何もしない
      router.releasePath();
      expect(order.length).toBe(2);
    });

    it('path が変わらない commit は holdPath でも保留せず、releasePath() は何も発火しない', () => {
      const router = document.createElement('wcs-router') as Router;
      router.commitNavigation(COMMIT);
      const pathListener = vi.fn();
      router.addEventListener('wcs-router:path-changed', pathListener);

      router.commitNavigation({ ...COMMIT, search: '?q=1' }, true);
      router.releasePath();

      expect(pathListener).not.toHaveBeenCalled();
    });

    it('発火順序が params → route-name → search → path であること', () => {
      const router = document.createElement('wcs-router') as Router;
      const order: string[] = [];
      for (const ev of [
        'wcs-router:params-changed',
        'wcs-router:route-name-changed',
        'wcs-router:search-changed',
        'wcs-router:path-changed',
      ]) {
        router.addEventListener(ev, () => order.push(ev));
      }

      router.commitNavigation(COMMIT);

      expect(order).toEqual([
        'wcs-router:params-changed',
        'wcs-router:route-name-changed',
        'wcs-router:search-changed',
        'wcs-router:path-changed',
      ]);
    });

    it('どのイベントのリスナーからも遷移後スナップショットの一貫した値が見えること（イベント前に全値コミット）', () => {
      const router = document.createElement('wcs-router') as Router;
      const seen: Array<Record<string, unknown>> = [];
      for (const ev of [
        'wcs-router:params-changed',
        'wcs-router:route-name-changed',
        'wcs-router:search-changed',
        'wcs-router:path-changed',
      ]) {
        router.addEventListener(ev, () => {
          seen.push({
            params: router.params,
            typedParams: router.typedParams,
            routeName: router.routeName,
            searchParams: router.searchParams,
            path: router.path,
          });
        });
      }

      router.commitNavigation(COMMIT);

      expect(seen).toHaveLength(4);
      for (const snapshot of seen) {
        expect(snapshot.params).toEqual({ id: '5' });
        expect(snapshot.typedParams).toEqual({ id: 5 });
        expect(snapshot.routeName).toBe('detail');
        expect(snapshot.searchParams).toEqual({ q: 'x' });
        expect(snapshot.path).toBe('/products/5');
      }
    });

    it('data は commit 省略で null、オブジェクトを渡すと data-changed が params-changed より先に発火し detail はそのオブジェクトであること', () => {
      const router = document.createElement('wcs-router') as Router;
      expect(router.data).toBeNull();
      const loaded = { user: { id: 5 } };
      const order: string[] = [];
      let detail: unknown = undefined;
      router.addEventListener('wcs-router:data-changed', (e) => { order.push('data'); detail = (e as CustomEvent).detail; });
      router.addEventListener('wcs-router:params-changed', () => order.push('params'));
      router.addEventListener('wcs-router:path-changed', () => order.push('path'));

      router.commitNavigation({ ...COMMIT, data: loaded });

      expect(order).toEqual(['data', 'params', 'path']);
      expect(detail).toBe(loaded);
      expect(router.data).toBe(loaded);
      // params と違い frozen にしない（作者所有のオブジェクトをそのまま露出する）
      expect(Object.isFrozen(router.data)).toBe(false);
    });

    it('data は同一性で比較する — 同じ参照なら無発火、data 省略は null へ戻して発火する', () => {
      const router = document.createElement('wcs-router') as Router;
      const loaded = { user: { id: 5 } };
      router.commitNavigation({ ...COMMIT, data: loaded });
      const listener = vi.fn();
      router.addEventListener('wcs-router:data-changed', listener);

      router.commitNavigation({ ...COMMIT, data: loaded });
      expect(listener).not.toHaveBeenCalled();

      router.commitNavigation({ ...COMMIT, data: { user: { id: 5 } } });
      expect(listener).toHaveBeenCalledTimes(1);

      router.commitNavigation({ ...COMMIT });
      expect(listener).toHaveBeenCalledTimes(2);
      expect(router.data).toBeNull();
      expect(listener.mock.calls[1][0].detail).toBeNull();
    });

    it('params-changed の detail は { params, typedParams } であること', () => {
      const router = document.createElement('wcs-router') as Router;
      let detail: any = null;
      router.addEventListener('wcs-router:params-changed', (e) => {
        detail = (e as CustomEvent).detail;
      });

      router.commitNavigation(COMMIT);

      expect(detail.params).toEqual({ id: '5' });
      expect(detail.typedParams).toEqual({ id: 5 });
    });

    it('変化しなかった面のイベントは発火しないこと（同一 commit の再適用は全て無発火）', () => {
      const router = document.createElement('wcs-router') as Router;
      router.commitNavigation(COMMIT);

      const listeners = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
      router.addEventListener('wcs-router:params-changed', listeners[0]);
      router.addEventListener('wcs-router:route-name-changed', listeners[1]);
      router.addEventListener('wcs-router:search-changed', listeners[2]);
      router.addEventListener('wcs-router:path-changed', listeners[3]);

      router.commitNavigation({ ...COMMIT });

      for (const listener of listeners) {
        expect(listener).not.toHaveBeenCalled();
      }
    });

    it('変化しなかった面は同一性を保つこと（不変の面のオブジェクトは差し替えない）', () => {
      const router = document.createElement('wcs-router') as Router;
      router.commitNavigation(COMMIT);
      const prevParams = router.params;
      const prevSearch = router.searchParams;

      // search だけ変える
      router.commitNavigation({ ...COMMIT, search: '?q=y' });

      expect(router.params).toBe(prevParams);
      expect(router.searchParams).not.toBe(prevSearch);
      expect(router.searchParams).toEqual({ q: 'y' });
    });

    it('isSameMatch は最初の成功 commit より前は常に false であること（初回ガード）', () => {
      const router = document.createElement('wcs-router') as Router;
      // path setter は commit ではない
      router.path = '/products';
      expect(router.isSameMatch('/products')).toBe(false);

      router.commitNavigation({ ...COMMIT, path: '/products' });
      expect(router.isSameMatch('/products')).toBe(true);
      expect(router.isSameMatch('/about')).toBe(false);
    });
  });

  // docs/router-state-contract-design.md §4.4 / D6b
  it('フォールバック経路: same-match（クエリのみ遷移）では commit してもスクロールしないこと', async () => {
    const router = await openWithoutNavigationApi('/products');
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    await router.navigate('?page=2');
    expect(router.searchParams).toEqual({ page: '2' });
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  describe('wcBindable (inputs / commands)', () => {
    it('inputsにbasenameが宣言されていること', () => {
      expect(Router.wcBindable.inputs).toHaveLength(5);
      expect(Router.wcBindable.inputs![0].name).toBe('basename');
      expect(Router.wcBindable.inputs![0].attribute).toBe('basename');
    });

    // navigateUrl を properties にだけ置くと、方向認識初期同期を持つ binding core が
    // output-only と判定して state → element の書き込みを止めてしまい、state からの
    // プログラム遷移が成立しなくなる。settable な面であることを宣言で固定する。
    it('inputsにnavigateUrlが宣言されていること（settableな書き込み面）', () => {
      const navigateUrl = Router.wcBindable.inputs!.find(input => input.name === 'navigateUrl');
      expect(navigateUrl).toBeDefined();
      expect(navigateUrl!.attribute).toBeUndefined();
    });

    // path の setter は navigate せず内部値を反映するだけなので、書き込み面としては
    // 宣言しない（state から書いても URL は動かず、router と乖離するだけになる）。
    it('inputsにpathを宣言しないこと（observable outputのみ）', () => {
      expect(Router.wcBindable.inputs!.some(input => input.name === 'path')).toBe(false);
    });

    it('commandsにnavigateとreplaceが宣言されていること', () => {
      expect(Router.wcBindable.commands).toHaveLength(4);
      expect(Router.wcBindable.commands![0].name).toBe('navigate');
      expect(Router.wcBindable.commands![0].async).toBe(true);
      expect(Router.wcBindable.commands![1].name).toBe('replace');
      expect(Router.wcBindable.commands![1].async).toBe(true);
      // leaveHold の答え（§5.28）
      expect(Router.wcBindable.commands!.slice(2)).toEqual([{ name: 'proceed', async: true }, { name: 'stay' }]);
    });

    // docs/router-state-contract-design.md §4.2 — replaceUrl は navigateUrl と完全同型
    it('inputsにreplaceUrlが宣言されていること（settableな書き込み面）', () => {
      const replaceUrl = Router.wcBindable.inputs!.find(input => input.name === 'replaceUrl');
      expect(replaceUrl).toBeDefined();
      expect(replaceUrl!.attribute).toBeUndefined();
    });
  });

  describe('navigateUrl', () => {
    it('navigateUrlの初期値がnullであること', () => {
      const router = document.createElement('wcs-router') as Router;
      expect(router.navigateUrl).toBeNull();
    });

    it('navigateUrl設定でnavigateが呼ばれること', async () => {
      const router = document.createElement('wcs-router') as Router;
      const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(undefined);

      router.navigateUrl = '/dashboard';

      expect(navigateSpy).toHaveBeenCalledWith('/dashboard');
      // navigate完了を待つ
      await vi.waitFor(() => {
        expect(router.navigateUrl).toBeNull();
      });
    });

    it('navigate完了後にリセットイベントが発火すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      vi.spyOn(router, 'navigate').mockResolvedValue(undefined);

      const events: any[] = [];
      router.addEventListener('wcs-router:navigate-url-changed', (e) => {
        events.push((e as CustomEvent).detail);
      });

      router.navigateUrl = '/dashboard';
      await vi.waitFor(() => {
        expect(events).toEqual([null]);
      });
    });

    it('nullを設定しても何も起きないこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(undefined);

      router.navigateUrl = null;
      expect(navigateSpy).not.toHaveBeenCalled();
    });

    it('空文字列を設定しても何も起きないこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(undefined);

      router.navigateUrl = '';
      expect(navigateSpy).not.toHaveBeenCalled();
    });

    it('同一 navigate 中に同じ URL を再代入しても navigate を再起動しないこと', () => {
      const router = document.createElement('wcs-router') as Router;
      // navigate を pending Promise にしてリセットを保留
      let resolveNavigate!: () => void;
      const navigateSpy = vi.spyOn(router, 'navigate').mockReturnValue(
        new Promise<void>((resolve) => { resolveNavigate = resolve; })
      );

      router.navigateUrl = '/same';
      // navigate 中（_navigateUrl === '/same'）に同値を再代入
      router.navigateUrl = '/same';

      expect(navigateSpy).toHaveBeenCalledTimes(1);
      resolveNavigate();
    });

    it('navigateがrejectしてもnavigateUrlがクリアされ通知されること', async () => {
      const router = document.createElement('wcs-router') as Router;
      vi.spyOn(router, 'navigate').mockRejectedValue(new Error('boom'));
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const events: any[] = [];
      router.addEventListener('wcs-router:navigate-url-changed', (e) => {
        events.push((e as CustomEvent).detail);
      });

      router.navigateUrl = '/bad';

      await vi.waitFor(() => {
        expect(router.navigateUrl).toBeNull();
        expect(events).toEqual([null]);
      });
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('別のナビゲーションに引き継がれた（AbortError — guard のリダイレクトなど）ものは失敗として報告しない（docs/seam-apps.md、router-auth）', async () => {
      const router = document.createElement('wcs-router') as Router;
      const abort = new DOMException('Navigation was aborted', 'AbortError');
      vi.spyOn(router, 'navigate').mockRejectedValue(abort);
      vi.spyOn(router, 'replace').mockRejectedValue(abort);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      router.navigateUrl = '/guarded';
      router.replaceUrl = '/guarded';

      await vi.waitFor(() => {
        expect(router.navigateUrl).toBeNull();
        expect(router.replaceUrl).toBeNull();
      });
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  // docs/router-state-contract-design.md §4.2 — null-idle transient（navigateUrl と完全同型）
  describe('replaceUrl', () => {
    it('replaceUrlの初期値がnullであること', () => {
      const router = document.createElement('wcs-router') as Router;
      expect(router.replaceUrl).toBeNull();
    });

    it('replaceUrl設定でreplaceが呼ばれ、完了後に自己リセットすること', async () => {
      const router = document.createElement('wcs-router') as Router;
      const replaceSpy = vi.spyOn(router, 'replace').mockResolvedValue(undefined);

      router.replaceUrl = '?q=abc';

      expect(replaceSpy).toHaveBeenCalledWith('?q=abc');
      await vi.waitFor(() => {
        expect(router.replaceUrl).toBeNull();
      });
    });

    it('replace完了後にリセットイベント（detail: null）が発火すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      vi.spyOn(router, 'replace').mockResolvedValue(undefined);

      const events: any[] = [];
      router.addEventListener('wcs-router:replace-url-changed', (e) => {
        events.push((e as CustomEvent).detail);
      });

      router.replaceUrl = '?q=abc';
      await vi.waitFor(() => {
        expect(events).toEqual([null]);
      });
    });

    it('null / undefined / 空文字列の書き込みはno-opであること', () => {
      const router = document.createElement('wcs-router') as Router;
      const replaceSpy = vi.spyOn(router, 'replace').mockResolvedValue(undefined);

      router.replaceUrl = null;
      router.replaceUrl = undefined as any;
      router.replaceUrl = '';

      expect(replaceSpy).not.toHaveBeenCalled();
    });

    it('同一 replace 中に同じ URL を再代入しても再起動しないこと', () => {
      const router = document.createElement('wcs-router') as Router;
      let resolveReplace!: () => void;
      const replaceSpy = vi.spyOn(router, 'replace').mockReturnValue(
        new Promise<void>((resolve) => { resolveReplace = resolve; })
      );

      router.replaceUrl = '?q=same';
      router.replaceUrl = '?q=same';

      expect(replaceSpy).toHaveBeenCalledTimes(1);
      resolveReplace();
    });

    it('replaceがrejectしてもreplaceUrlがクリアされ通知されること', async () => {
      const router = document.createElement('wcs-router') as Router;
      vi.spyOn(router, 'replace').mockRejectedValue(new Error('boom'));
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const events: any[] = [];
      router.addEventListener('wcs-router:replace-url-changed', (e) => {
        events.push((e as CustomEvent).detail);
      });

      router.replaceUrl = '/bad';

      await vi.waitFor(() => {
        expect(router.replaceUrl).toBeNull();
        expect(events).toEqual([null]);
      });
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  // docs/router-state-contract-design.md §4.2 — replace() の履歴セマンティクス
  describe('replace', () => {
    it.each([
      ['クエリ付き', '/edit?q=1', '/base/edit?q=1'],
      ['`?` での全消去（pathname 維持・クエリ無し URL）', '?', '/base/list'],
    ])('Navigation API がある場合、history: "replace" 付きで navigation.navigate を呼ぶこと: %s', async (_, target, url) => {
      const { router, navigation } = await openPage('/base/list?page=3', { basename: '/base' });
      const navigate = vi.spyOn(navigation, 'navigate');
      await router.replace(target);
      expect(navigate.mock.calls).toEqual([[url, { history: 'replace' }]]);
    });

    it('フォールバックでは replaceState を使い履歴を増やさないこと', async () => {
      const router = await openWithoutNavigationApi('/base/', { basename: '/base' });
      const pushStateSpy = vi.spyOn(history, 'pushState');
      const replaceStateSpy = vi.spyOn(history, 'replaceState');
      vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

      await router.replace('/edit?q=1');

      expect(replaceStateSpy.mock.calls).toEqual([[null, '', '/base/edit?q=1']]);
      expect(pushStateSpy).not.toHaveBeenCalled();
      expect(shown(router)).toBe('/edit');
      expect(router.searchParams).toEqual({ q: '1' });
    });
  });

  describe('path変更イベント', () => {
    it('pathが変更されたときにイベントが発火すること', () => {
      const router = document.createElement('wcs-router') as Router;
      const events: string[] = [];
      router.addEventListener('wcs-router:path-changed', (e) => {
        events.push((e as CustomEvent).detail);
      });

      router.path = '/new-path';
      expect(events).toEqual(['/new-path']);
    });

    it('同じpathを設定してもイベントが発火しないこと', () => {
      const router = document.createElement('wcs-router') as Router;
      router.path = '/same';

      const events: string[] = [];
      router.addEventListener('wcs-router:path-changed', (e) => {
        events.push((e as CustomEvent).detail);
      });

      router.path = '/same';
      expect(events).toEqual([]);
    });

    it('pathイベントがバブルすること', () => {
      const router = document.createElement('wcs-router') as Router;
      document.body.appendChild(router);

      const events: string[] = [];
      document.body.addEventListener('wcs-router:path-changed', (e) => {
        events.push((e as CustomEvent).detail);
      });

      router.path = '/bubbled';
      expect(events).toEqual(['/bubbled']);
      router.remove();
    });
  });

  describe('error handling', () => {
    it('ルート定義が1つもない場合、詳細なエラーを投げること', async () => {
      const router = document.createElement('wcs-router') as Router;
      const template = document.createElement('template');
      template.innerHTML = `<div>No routes here</div>`;
      router.appendChild(template);

      // parse自体は実際のDOMパースを行うため、template内にwcs-routeがなければrouteChildNodesは空になる
      await expect(router.connectedCallback()).rejects.toThrow('[@wcstack/router] wcs-router has no route definitions.');
    });
  });
});
