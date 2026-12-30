import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Router } from '../src/components/Router';
import { createOutlet } from '../src/components/Outlet';
import { config, setConfig } from '../src/config';
import { joinInternalPath, normalizeBasename, normalizePathname } from '../src/normalizePathname';
import * as applyRouteModule from '../src/applyRoute';
import * as parseModule from '../src/parse';
import { upgradeProperties } from '../src/protocol/upgradeProperties';
import { addRouter, closePage } from './navigationPage';
import './setup';

describe('Router', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    delete (window as any).navigation;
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
    it('routeChildNodesを取得できること', () => {
      const router = document.createElement('wcs-router') as Router;
      const list = router.routeChildNodes;
      expect(Array.isArray(list)).toBe(true);
      expect(list).toBe((router as any)._routeChildNodes);
    });

    it('pathのgetter/setterが動作すること', () => {
      const router = document.createElement('wcs-router') as Router;
      router.path = '/current';
      expect(router.path).toBe('/current');
    });
  });

  describe('private helpers', () => {
    it('normalizePathnameがパスを正規化すること', () => {
      // 先頭スラッシュ付与、連続スラッシュ削除、末尾スラッシュ削除
      expect(normalizePathname('foo/bar')).toBe('/foo/bar');
      expect(normalizePathname('//foo//bar')).toBe('/foo/bar');
      // ルートパスは "/" のまま
      expect(normalizePathname('/')).toBe('/');
      // 末尾の .html は削除
      expect(normalizePathname('/app/index.html')).toBe('/app');
    });

    it('_getBasenameがbaseタグのパスを返すこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const base = document.createElement('base');
      base.setAttribute('href', 'http://localhost/app/');
      document.head.appendChild(base);

      // normalizeBasenameにより末尾スラッシュは削除される
      const basename = (router as any)._getBasename();
      expect(basename).toBe('/app');
    });

    it('_getBasenameがルートの場合、空文字列を返すこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const base = document.createElement('base');
      base.setAttribute('href', 'http://localhost/');
      document.head.appendChild(base);

      const basename = (router as any)._getBasename();
      expect(basename).toBe('');
    });

    it('_getBasenameがpathname空文字列の場合、空文字列を返すこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const originalURL = (globalThis as any).URL;
      class MockURL {
        pathname = '';
        constructor(_: string) {}
      }
      (globalThis as any).URL = MockURL as any;

      const basename = (router as any)._getBasename();
      expect(basename).toBe('');

      (globalThis as any).URL = originalURL;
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

    it('_getOutletが隣接する既存のOutletを返すこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const outlet = createOutlet();
      document.body.appendChild(router);
      // Router の直後に Outlet を挿入
      router.after(outlet);

      const found = (router as any)._getOutlet();
      // 同一インスタンスが返されること（新規作成されないこと）
      expect(found.tagName.toLowerCase()).toBe('wcs-outlet');
      expect(found).toBe(outlet);
    });

    it('_getOutletがOutletを生成してRouter直後に追加すること', () => {
      const router = document.createElement('wcs-router') as Router;
      document.body.appendChild(router);

      const found = (router as any)._getOutlet();
      expect(found.tagName.toLowerCase()).toBe('wcs-outlet');
      expect(router.nextElementSibling).toBe(found);
    });

    it('_getOutletがparentNodeなしの場合document.bodyに追加すること', () => {
      const router = document.createElement('wcs-router') as Router;
      // DOMに未接続の状態で呼ぶ

      const found = (router as any)._getOutlet();
      expect(found.tagName.toLowerCase()).toBe('wcs-outlet');
      expect(document.body.contains(found)).toBe(true);
    });

    describe('離れた位置の <wcs-outlet> の警告（docs/router-outlet-placement.md）', () => {
      it('直後に outlet が無く、別の場所に outlet があれば、その outlet を名指して 1 回警告し、挙動は変えないこと', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        document.body.innerHTML = '<wcs-router></wcs-router><header></header><main><wcs-outlet></wcs-outlet></main>';
        const router = document.querySelector('wcs-router') as Router;
        const placed = document.querySelector('main wcs-outlet')!;

        const found = (router as any)._getOutlet();
        // 挙動は従来どおり: 直後に作り、置かれた outlet は使わない
        expect(found).not.toBe(placed);
        expect(router.nextElementSibling).toBe(found);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain('[wcs/router-outlet-misplaced]');
        expect(warn.mock.calls[0][0]).toContain('Move the <wcs-outlet> right after the <wcs-router>');
        expect(warn.mock.calls[0][1]).toBe(placed);

        // 同じ outlet について 2 度は言わない
        const second = document.createElement('wcs-router') as Router;
        document.body.prepend(second);
        (second as any)._getOutlet();
        expect(warn).toHaveBeenCalledTimes(1);
      });

      it('別の router の直後にある outlet は、その router のものなので警告しないこと（マルチ Router）', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        document.body.innerHTML = '<wcs-router basename="/a"></wcs-router><section><wcs-router basename="/b"></wcs-router><wcs-outlet></wcs-outlet></section>';
        const first = document.querySelector('wcs-router[basename="/a"]') as Router;

        (first as any)._getOutlet();
        expect(warn).not.toHaveBeenCalled();
      });

      it('outlet がどこにも無い（router に作らせる）ページでは警告しないこと', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        document.body.innerHTML = '<wcs-router></wcs-router><main></main>';
        (document.querySelector('wcs-router') as any)._getOutlet();
        expect(warn).not.toHaveBeenCalled();
      });

      it('直後に outlet があれば、ほかに outlet があっても警告しないこと', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        document.body.innerHTML = '<wcs-router></wcs-router><wcs-outlet></wcs-outlet><main><wcs-outlet></wcs-outlet></main>';
        (document.querySelector('wcs-router') as any)._getOutlet();
        expect(warn).not.toHaveBeenCalled();
      });

      it('見るのは router と同じ root だけであること（shadow root の中の router は文書の outlet を見ない）', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        document.body.innerHTML = '<div id="host"></div><main><wcs-outlet></wcs-outlet></main>';
        const shadow = document.getElementById('host')!.attachShadow({ mode: 'open' });
        shadow.innerHTML = '<wcs-router></wcs-router><p></p>';
        (shadow.querySelector('wcs-router') as any)._getOutlet();
        expect(warn).not.toHaveBeenCalled();

        shadow.innerHTML = '<wcs-router></wcs-router><p><wcs-outlet></wcs-outlet></p>';
        (shadow.querySelector('wcs-router') as any)._getOutlet();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][1]).toBe(shadow.querySelector('p wcs-outlet'));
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
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/base';
      const navigation = {
        navigate: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      };
      (window as any).navigation = navigation;

      await router.navigate('/path');

      expect(navigation.navigate).toHaveBeenCalledWith('/base/path');
    });

    it('navigation.navigate が {finished} を返した場合、navigate() は finished を await すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/base';

      let resolveFinished!: () => void;
      const finishedPromise = new Promise<void>((resolve) => {
        resolveFinished = resolve;
      });
      const navigateMock = vi.fn().mockReturnValue({
        committed: Promise.resolve(),
        finished: finishedPromise,
      });
      const navigation = {
        navigate: navigateMock,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      (window as any).navigation = navigation;

      let resolved = false;
      const navPromise = router.navigate('/path').then(() => {
        resolved = true;
      });

      // finished 未解決の状態では navigate() も未解決
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(resolved).toBe(false);

      // finished を解決すれば navigate() も解決する
      resolveFinished();
      await navPromise;
      expect(resolved).toBe(true);
    });

    it('navigation.navigate が undefined を返しても navigate() は解決すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/base';
      const navigation = {
        // polyfill 等で戻り値が undefined のケース
        navigate: vi.fn().mockReturnValue(undefined),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      (window as any).navigation = navigation;

      await expect(router.navigate('/path')).resolves.toBeUndefined();
    });

    it('navigation APIがない場合、applyRouteを呼ぶこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/base';
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      router.path = '/prev';

      const pushStateSpy = vi.spyOn(history, 'pushState');
      const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);

      await router.navigate('/path');

      expect(pushStateSpy).toHaveBeenCalledWith(null, '', '/base/path');
      expect(applySpy).toHaveBeenCalledWith(router, router.outlet, '/base/path', '/prev', '');
    });

    it('フォールバック経路: commit 後にページ先頭へスクロールすること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/base';
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;

      vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

      await router.navigate('/path');

      expect(scrollSpy).toHaveBeenCalledWith(0, 0);
    });

    it('フォールバック経路: guard 拒否 (committed=false) ではスクロールしないこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/base';
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;

      vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(false);
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

      await router.navigate('/blocked');

      expect(scrollSpy).not.toHaveBeenCalled();
    });

    // docs/router-state-contract-design.md §4.1 — クエリ / ハッシュ込みターゲットの受理
    describe('クエリ / ハッシュ込みターゲット (§4.1)', () => {
      it('Navigation API: クエリ付きターゲットは basename を pathname にのみ結合して渡すこと', async () => {
        const router = document.createElement('wcs-router') as Router;
        (router as any)._basename = '/base';
        const navigation = {
          navigate: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        (window as any).navigation = navigation;

        await router.navigate('/products?page=2');

        expect(navigation.navigate).toHaveBeenCalledWith('/base/products?page=2');
      });

      it('フォールバック: クエリ付きターゲットで applyRoute にはクエリを渡さないこと（欠陥 6 の修理）', async () => {
        const router = document.createElement('wcs-router') as Router;
        (router as any)._basename = '/base';
        (router as any)._outlet = createOutlet();
        (router as any)._outlet.routesNode = router;
        router.path = '/prev';

        const pushStateSpy = vi.spyOn(history, 'pushState');
        const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
        vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

        await router.navigate('/products?page=2');

        // URL にはクエリを保つ
        expect(pushStateSpy).toHaveBeenCalledWith(null, '', '/base/products?page=2');
        // セグメントマッチにはクエリを渡さない（search は明示引数で渡る — §3.6）
        expect(applySpy).toHaveBeenCalledWith(router, router.outlet, '/base/products', '/prev', '?page=2');
      });

      it('クエリのみターゲット（"?page=2"）は現在の pathname を維持すること', async () => {
        const router = document.createElement('wcs-router') as Router;
        (router as any)._basename = '';
        const navigation = {
          navigate: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        (window as any).navigation = navigation;

        const originalLocation = window.location;
        delete (window as any).location;
        (window as any).location = { pathname: '/current', href: 'http://localhost/current' };
        try {
          await router.navigate('?page=2');
        } finally {
          (window as any).location = originalLocation;
        }

        expect(navigation.navigate).toHaveBeenCalledWith('/current?page=2');
      });

      it('`?` 単独はクエリの全消去（pathname 維持・クエリ無し URL）になること', async () => {
        const router = document.createElement('wcs-router') as Router;
        (router as any)._basename = '';
        const navigation = {
          navigate: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        (window as any).navigation = navigation;

        const originalLocation = window.location;
        delete (window as any).location;
        (window as any).location = { pathname: '/current', href: 'http://localhost/current?page=2' };
        try {
          await router.navigate('?');
        } finally {
          (window as any).location = originalLocation;
        }

        expect(navigation.navigate).toHaveBeenCalledWith('/current');
      });

      it('ハッシュは分解時に温存して URL に渡すこと', async () => {
        const router = document.createElement('wcs-router') as Router;
        (router as any)._basename = '/base';
        (router as any)._outlet = createOutlet();
        (router as any)._outlet.routesNode = router;
        router.path = '/prev';

        const pushStateSpy = vi.spyOn(history, 'pushState');
        const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
        vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

        await router.navigate('/docs?q=x#section');

        expect(pushStateSpy).toHaveBeenCalledWith(null, '', '/base/docs?q=x#section');
        expect(applySpy).toHaveBeenCalledWith(router, router.outlet, '/base/docs', '/prev', '?q=x');
      });

      it('navigate("") は従来どおりルート扱いになること', async () => {
        const router = document.createElement('wcs-router') as Router;
        (router as any)._basename = '/base';
        const navigation = {
          navigate: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        (window as any).navigation = navigation;

        await router.navigate('');

        expect(navigation.navigate).toHaveBeenCalledWith('/base/');
      });
    });
  });

  describe('_onPopState', () => {
    it('basename配下でないURLはapplyRouteを呼ばないこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/app';
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      (router as any)._path = '/prev';

      const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);

      const originalLocation = window.location;
      delete (window as any).location;
      (window as any).location = {
        pathname: '/other',
        href: 'http://localhost/other',
      };

      await (router as any)._onPopState();

      expect(applySpy).not.toHaveBeenCalled();

      (window as any).location = originalLocation;
    });
  });

  describe('_initialize', () => {
    // 5.0: with neither the attribute nor a <base href> the basename is empty, whatever the page's URL — the error 4.x threw
    // there, and the derivation from the URL, are gone (the next describe)
    it('basenameが空でbaseタグがなくパスが"/"以外でも、初期化でき、ルートを根から当てること', async () => {
      history.replaceState(null, '', '/other/page');
      try {
        const router = document.createElement('wcs-router') as Router;
        const template = document.createElement('template');
        template.innerHTML = '<div>content</div>';
        router.appendChild(template);
        vi.spyOn(parseModule, 'parse').mockImplementation(async (r) => {
          (r as any).routeChildNodes.push({ path: '/' });
          return document.createDocumentFragment();
        });
        const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
        await (router as any)._initialize();
        expect(router.basename).toBe('');
        expect(applySpy.mock.calls[0][2]).toBe('/other/page');
        // the hint appended to the error of a first URL that no route matches
        expect(applySpy.mock.calls[0][5]).toContain('5.0 derives none (docs/migration-v5.md#base-href)');
      } finally {
        history.replaceState(null, '', '/');
      }
    });

    it('templateとoutletを設定し初期化できること', async () => {
      const router = document.createElement('wcs-router') as Router;
      router.setAttribute('basename', '/app');

      const template = document.createElement('template');
      template.innerHTML = '<div>content</div>';
      router.appendChild(template);

      const fragment = document.createDocumentFragment();
      fragment.appendChild(document.createElement('div'));
      const parseSpy = vi.spyOn(parseModule, 'parse').mockImplementation(async (r) => {
        // mock side effect: add a dummy route so it passes limit check
        (r as any).routeChildNodes.push({ path: '/' }); 
        return fragment;
      });
      const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);

      await (router as any)._initialize();

      expect(parseSpy).toHaveBeenCalledWith(router);
      expect(router.outlet).toBeDefined();
      expect(router.template).toBe(template);
      expect(applySpy).toHaveBeenCalled();
    });

    it('basename プロパティへの代入は属性に書かれ、初期化がそれを読むこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      router.basename = '/app/';
      expect(router.getAttribute('basename')).toBe('/app/');
      // 使われている basename は初期化で確定する
      expect(router.basename).toBe('');

      const template = document.createElement('template');
      template.innerHTML = '<div>content</div>';
      router.appendChild(template);
      vi.spyOn(parseModule, 'parse').mockImplementation(async (r) => {
        (r as any).routeChildNodes.push({ path: '/' });
        return document.createDocumentFragment();
      });
      vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);

      await (router as any)._initialize();
      expect(router.basename).toBe('/app');
    });

    describe('basename は URL から導かない（5.0）', () => {
      async function initAt(path: string, setup: (router: Router) => void = () => {}): Promise<{ router: Router; warned: boolean; hint: string | undefined }> {
        history.replaceState(null, '', path);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const router = document.createElement('wcs-router') as Router;
        setup(router);
        const template = document.createElement('template');
        template.innerHTML = '<div>content</div>';
        router.appendChild(template);
        vi.spyOn(parseModule, 'parse').mockImplementation(async (r) => {
          (r as any).routeChildNodes.push({ path: '/' });
          return document.createDocumentFragment();
        });
        const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
        try {
          await (router as any)._initialize();
          return { router, warned: warn.mock.calls.length > 0, hint: applySpy.mock.calls[0][5] as string | undefined };
        } finally {
          warn.mockRestore();
          history.replaceState(null, '', '/');
        }
      }

      it('basename の属性も <base href> も無いディープリンクでは、basename は空で、何も警告しないこと（4.x は URL から導いた）', async () => {
        const { router, warned, hint } = await initAt('/products/3');
        expect(router.basename).toBe('');
        expect(warned).toBe(false);
        expect(hint).toContain('an app served from a folder names it');
      });

      it('basename の属性があればそれを使い、ヒントは出ないこと', async () => {
        const { router, hint } = await initAt('/app/products/3', (router) => router.setAttribute('basename', '/app'));
        expect(router.basename).toBe('/app');
        expect(hint).toBe('');
      });

      it('<base href> があればそれから導き、ヒントは出ないこと（"/" なら空）', async () => {
        const base = document.createElement('base');
        base.setAttribute('href', '/app/');
        document.head.appendChild(base);
        try {
          const { router, hint } = await initAt('/app/products/3');
          expect(router.basename).toBe('/app');
          expect(hint).toBe('');
        } finally {
          base.remove();
        }
      });

      it('根で開いたときはヒントを出さないこと', async () => {
        const { hint } = await initAt('/');
        expect(hint).toBe('');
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

      let errorThrown = false;
      try {
        await (router as any)._initialize();
      } catch (error) {
        errorThrown = true;
        expect((error as Error).message).toBe('[@wcstack/router] wcs-router should have a <template> child element.');
      }
      expect(errorThrown).toBe(true);
    });
  });

  describe('a11y live region (docs/a11y-design.md §3-4)', () => {
    it('_initializeで<wcs-router>直下に空のrole="status"リージョンを生成すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      router.setAttribute('basename', '/app');
      const template = document.createElement('template');
      template.innerHTML = '<div>content</div>';
      router.appendChild(template);

      const fragment = document.createDocumentFragment();
      vi.spyOn(parseModule, 'parse').mockImplementation(async (r) => {
        (r as any).routeChildNodes.push({ path: '/' });
        return fragment;
      });
      vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);

      await (router as any)._initialize();

      const region = router.a11yRegion;
      expect(region).not.toBeNull();
      expect(region!.parentElement).toBe(router);
      expect(region!.getAttribute('role')).toBe('status');
      expect(region!.textContent).toBe('');
      // display:none は live region を殺すため使わない — sr-only クリップで隠す
      expect(region!.style.display).not.toBe('none');
      expect(region!.style.position).toBe('absolute');
    });

    it('disconnectedCallbackでリージョンを撤去し、再接続で回復すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._initialized = true;
      (router as any)._ensureA11yRegion();
      const first = router.a11yRegion;
      expect(first!.parentElement).toBe(router);

      router.disconnectedCallback();
      expect(router.a11yRegion).toBeNull();
      expect(first!.parentElement).toBeNull();

      await router.connectedCallback();
      expect(router.a11yRegion).not.toBeNull();
      expect(router.a11yRegion!.parentElement).toBe(router);
      router.disconnectedCallback();
    });
  });

  it('announce の未知値は announcePolicy として null に正規化されること', () => {
    const router = document.createElement('wcs-router') as Router;
    router.setAttribute('announce', 'tittle');
    expect(router.announcePolicy).toBeNull();

    router.setAttribute('announce', 'title');
    expect(router.announcePolicy).toBe('title');
  });

  describe('connected/disconnected', () => {
    it('connectedCallbackで初期化しnavigateイベントを登録すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._initialize = vi.fn().mockResolvedValue(undefined);

      const navigation = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
      (window as any).navigation = navigation;

      await router.connectedCallback();

      expect((router as any)._initialize).toHaveBeenCalled();
      expect(navigation.addEventListener).toHaveBeenCalledWith('navigate', (router as any)._onNavigate);
    });

    it('初期化済みの場合、初期化を再実行しないこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._initialized = true;
      (router as any)._initialize = vi.fn().mockResolvedValue(undefined);

      const navigation = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
      (window as any).navigation = navigation;

      await router.connectedCallback();

      expect((router as any)._initialize).not.toHaveBeenCalled();
      expect(navigation.addEventListener).toHaveBeenCalledWith('navigate', (router as any)._onNavigate);
    });

    it('disconnectedCallbackでnavigateイベントを解除すること', () => {
      const router = document.createElement('wcs-router') as Router;
      // 登録済みフラグを立てた状態で disconnect すると removeEventListener が呼ばれる
      (router as any)._listeningNavigate = true;
      const navigation = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
      (window as any).navigation = navigation;

      router.disconnectedCallback();

      expect(navigation.removeEventListener).toHaveBeenCalledWith('navigate', (router as any)._onNavigate);
      expect((router as any)._listeningNavigate).toBe(false);
    });

    it('Navigation APIがない場合にpopstateを登録すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._initialized = true;

      const addSpy = vi.spyOn(window, 'addEventListener');
      delete (window as any).navigation;

      await router.connectedCallback();

      expect(addSpy).toHaveBeenCalledWith('popstate', (router as any)._onPopState);
      expect((router as any)._listeningPopState).toBe(true);
    });

    it('popstateリスナー登録済みの場合に解除すること', () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._listeningPopState = true;

      const removeSpy = vi.spyOn(window, 'removeEventListener');

      router.disconnectedCallback();

      expect(removeSpy).toHaveBeenCalledWith('popstate', (router as any)._onPopState);
      expect((router as any)._listeningPopState).toBe(false);
    });

    it('_initialize中にdisconnectされた場合にリスナを登録しないこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      // _initialize の awaiter として「initializing 中に切断」を再現
      (router as any)._initialize = vi.fn().mockImplementation(async () => {
        (router as any)._initialized = true;
        (router as any)._initializing = true;
        // initialize 中に disconnectedCallback を呼ぶ
        router.disconnectedCallback();
      });
      const navigation = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
      (window as any).navigation = navigation;

      await router.connectedCallback();

      expect(navigation.addEventListener).not.toHaveBeenCalledWith('navigate', expect.anything());
      expect((router as any)._disconnectedDuringInit).toBe(true);
    });
  });

  describe('_onPopState', () => {
    it('popstateでapplyRouteと通知を実行すること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      (router as any)._path = '/prev';

      const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

      const originalLocation = window.location;
      delete (window as any).location;
      (window as any).location = {
        pathname: '/next',
        href: 'http://localhost/next',
      };

      await (router as any)._onPopState();

      expect(applySpy).toHaveBeenCalledWith(router, router.outlet, '/next', '/prev', '');
      expect(dispatchSpy).toHaveBeenCalledWith(expect.any(CustomEvent));

      (window as any).location = originalLocation;
    });

    it('popstateではスクロールしないこと (traverse の復元は history.scrollRestoration が正解)', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      (router as any)._path = '/prev';

      vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

      const originalLocation = window.location;
      delete (window as any).location;
      (window as any).location = {
        pathname: '/next',
        href: 'http://localhost/next',
      };

      await (router as any)._onPopState();

      expect(scrollSpy).not.toHaveBeenCalled();

      (window as any).location = originalLocation;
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
    history.replaceState(null, '', '/products');
    try {
      const router = await addRouter();
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      await router.navigate('?page=2');
      expect(router.searchParams).toEqual({ page: '2' });
      expect(scrollSpy).not.toHaveBeenCalled();
    } finally {
      closePage();
    }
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
    it('Navigation API がある場合、history: "replace" 付きで navigation.navigate を呼ぶこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/base';
      const navigation = {
        navigate: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      (window as any).navigation = navigation;

      await router.replace('/path?q=1');

      expect(navigation.navigate).toHaveBeenCalledWith('/base/path?q=1', { history: 'replace' });
    });

    it('フォールバックでは replaceState を使い履歴を増やさないこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/base';
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      router.path = '/prev';

      const pushStateSpy = vi.spyOn(history, 'pushState');
      const replaceStateSpy = vi.spyOn(history, 'replaceState');
      const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
      vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

      await router.replace('/path?q=1');

      expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '/base/path?q=1');
      expect(pushStateSpy).not.toHaveBeenCalled();
      expect(applySpy).toHaveBeenCalledWith(router, router.outlet, '/base/path', '/prev', '?q=1');
    });

    it('`?` での全消去を受理すること（pathname 維持・クエリ無し URL）', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '';
      const navigation = {
        navigate: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
      (window as any).navigation = navigation;

      const originalLocation = window.location;
      delete (window as any).location;
      (window as any).location = { pathname: '/list', href: 'http://localhost/list?page=3' };
      try {
        await router.replace('?');
      } finally {
        (window as any).location = originalLocation;
      }

      expect(navigation.navigate).toHaveBeenCalledWith('/list', { history: 'replace' });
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
