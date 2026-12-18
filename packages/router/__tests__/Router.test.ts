import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Router } from '../src/components/Router';
import { createOutlet } from '../src/components/Outlet';
import { config, setConfig } from '../src/config';
import * as applyRouteModule from '../src/applyRoute';
import * as parseModule from '../src/parse';
import { upgradeProperties } from '../src/protocol/upgradeProperties';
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
    it('_normalizePathnameがパスを正規化すること', () => {
      const router = document.createElement('wcs-router') as Router;
      // 先頭スラッシュ付与、連続スラッシュ削除、末尾スラッシュ削除
      const normalized = (router as any)._normalizePathname('foo/bar');
      expect(normalized).toBe('/foo/bar');

      const normalizedWithSlashes = (router as any)._normalizePathname('//foo//bar');
      expect(normalizedWithSlashes).toBe('/foo/bar');

      // ルートパスは "/" のまま
      const rootPath = (router as any)._normalizePathname('/');
      expect(rootPath).toBe('/');

      // 末尾の .html は削除
      const htmlPath = (router as any)._normalizePathname('/app/index.html');
      expect(htmlPath).toBe('/app');
    });

    it('_getBasenameがbaseタグのパスを返すこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const base = document.createElement('base');
      base.setAttribute('href', 'http://localhost/app/');
      document.head.appendChild(base);

      // _normalizeBasenameにより末尾スラッシュは削除される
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

    it('_normalizePathnameが空文字列やhtmlを正規化すること', () => {
      const router = document.createElement('wcs-router') as Router;
      const normalize = (router as any)._normalizePathname.bind(router);

      expect(normalize('')).toBe('/');
      expect(normalize('foo/bar')).toBe('/foo/bar');
      expect(normalize('/index.html')).toBe('/');
      expect(normalize('/app/index.html')).toBe('/app');
      expect(normalize('/foo/')).toBe('/foo');
    });

    it('_normalizePathnameがconfig.basenameFileExtensionsに従うこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const normalize = (router as any)._normalizePathname.bind(router);
      const originalExts = [...config.basenameFileExtensions];

      // .php を追加
      setConfig({ basenameFileExtensions: ['.html', '.php'] });
      expect(normalize('/app/index.php')).toBe('/app');
      expect(normalize('/app/page.PHP')).toBe('/app'); // 大文字小文字を区別しない

      // .html のみ
      setConfig({ basenameFileExtensions: ['.html'] });
      expect(normalize('/app/index.php')).toBe('/app/index.php'); // .php は削除されない

      // 空配列の場合、何も削除しない
      setConfig({ basenameFileExtensions: [] });
      expect(normalize('/app/index.html')).toBe('/app/index.html');

      setConfig({ basenameFileExtensions: originalExts });
    });

    it('_normalizeBasenameがconfig.basenameFileExtensionsに従うこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const normalize = (router as any)._normalizeBasename.bind(router);
      const originalExts = [...config.basenameFileExtensions];

      // .php を追加
      setConfig({ basenameFileExtensions: ['.html', '.php'] });
      expect(normalize('/app/index.php')).toBe('/app');

      // 空配列の場合、何も削除しない
      setConfig({ basenameFileExtensions: [] });
      expect(normalize('/app/index.html')).toBe('/app/index.html');

      setConfig({ basenameFileExtensions: originalExts });
    });

    it('_normalizeBasenameが正規化されること', () => {
      const router = document.createElement('wcs-router') as Router;
      const normalize = (router as any)._normalizeBasename.bind(router);

      expect(normalize('')).toBe('');
      expect(normalize('/')).toBe('');
      expect(normalize('app')).toBe('/app');
      expect(normalize('/app/')).toBe('/app');
      expect(normalize('/app/index.html')).toBe('/app');
    });

    it('_joinInternalPathがベースとパスを結合すること', () => {
      const router = document.createElement('wcs-router') as Router;
      const join = (router as any)._joinInternalPath.bind(router);

      expect(join('', '/about')).toBe('/about');
      expect(join('/app', '/')).toBe('/app/');
      expect(join('/app', 'about')).toBe('/app/about');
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

  describe('leaveConfirm（離脱の確認 — docs/seam-apps.md、router-admin）', () => {
    /** commit 済みの router（今は /edit）。navigation の mock を入れる */
    function committedRouter(path = '/edit') {
      const router = document.createElement('wcs-router') as Router;
      router.commitNavigation({ params: {}, typedParams: {}, routeName: '', search: '', path });
      const navigation = { navigate: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
      (window as any).navigation = navigation;
      return { router, navigation };
    }
    /** happy-dom に window.confirm は無いので入れる（返す値を順に。最後の値を繰り返す） */
    function stubConfirm(...answers: boolean[]) {
      let i = 0;
      const fn = vi.fn(() => answers[Math.min(i++, answers.length - 1)]);
      (window as any).confirm = fn;
      return fn;
    }
    afterEach(() => {
      delete (window as any).confirm;
    });
    const navEventTo = (url: string, extra: Record<string, unknown> = {}) => ({
      canIntercept: true, hashChange: false, downloadRequest: null,
      destination: { url }, intercept: vi.fn(), preventDefault: vi.fn(), ...extra,
    });

    it('入力として宣言し、属性 leave-confirm へ反映する（null は外す）', () => {
      expect(Router.wcBindable.inputs!.find((i) => i.name === 'leaveConfirm')?.attribute).toBe('leave-confirm');
      const router = document.createElement('wcs-router') as Router;
      expect(router.leaveConfirm).toBeNull();
      router.leaveConfirm = 'Discard?';
      expect(router.getAttribute('leave-confirm')).toBe('Discard?');
      router.leaveConfirm = null;
      expect(router.hasAttribute('leave-confirm')).toBe(false);
    });

    it('真偽値: true は既定の文言で聞き、false は聞かない（"false" という文言にしない — family-ledger）', () => {
      const { router } = committedRouter();
      router.leaveConfirm = false;
      expect(router.hasAttribute('leave-confirm')).toBe(false);
      expect(router.leaveConfirm).toBeNull();
      const confirm = stubConfirm(false);
      (router as any)._onNavigateFunc(navEventTo('http://localhost/products'));
      expect(confirm).not.toHaveBeenCalled();

      router.leaveConfirm = true;
      expect(router.leaveConfirm).toBe('Leave this page? Changes you made may not be saved.');
      const ev = navEventTo('http://localhost/products');
      (router as any)._onNavigateFunc(ev);
      expect(confirm).toHaveBeenCalledWith('Leave this page? Changes you made may not be saved.');
      expect(ev.preventDefault).toHaveBeenCalled();

      router.leaveConfirm = false;
      expect(router.hasAttribute('leave-confirm')).toBe(false);
    });

    it('別のルートへ出るナビゲーションで confirm を出し、断られたら取り消して intercept しない', () => {
      const { router } = committedRouter();
      router.leaveConfirm = 'Discard your changes?';
      const confirm = stubConfirm(false);
      const ev = navEventTo('http://localhost/products');
      (router as any)._onNavigateFunc(ev);
      expect(confirm).toHaveBeenCalledWith('Discard your changes?');
      expect(ev.preventDefault).toHaveBeenCalled();
      expect(ev.intercept).not.toHaveBeenCalled();
    });

    it('受け入れたら intercept する。その遷移の続き（guard のリダイレクト）では聞き直さず、commit で元に戻る', () => {
      const { router } = committedRouter();
      router.leaveConfirm = 'Discard?';
      const confirm = stubConfirm(true);
      const ev = navEventTo('http://localhost/products');
      (router as any)._onNavigateFunc(ev);
      expect(ev.intercept).toHaveBeenCalled();
      (router as any)._onNavigateFunc(navEventTo('http://localhost/login'));
      expect(confirm).toHaveBeenCalledTimes(1);
      router.commitNavigation({ params: {}, typedParams: {}, routeName: '', search: '', path: '/login' });
      (router as any)._onNavigateFunc(navEventTo('http://localhost/other'));
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    it('同じルート（クエリだけ）・leaveConfirm なし・取り消せないナビゲーション・最初の表示の前は聞かない', () => {
      const confirm = stubConfirm(false);
      const { router } = committedRouter();
      router.leaveConfirm = 'Discard?';
      (router as any)._onNavigateFunc(navEventTo('http://localhost/edit?tab=2'));
      (router as any)._onNavigateFunc(navEventTo('http://localhost/products', { cancelable: false }));
      router.leaveConfirm = null;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/products'));
      const fresh = document.createElement('wcs-router') as Router;
      fresh.leaveConfirm = 'Discard?';
      (fresh as any)._onNavigateFunc(navEventTo('http://localhost/products'));
      expect(confirm).not.toHaveBeenCalled();
    });

    it('navigate() は確かめてから navigation.navigate を呼び、navigate イベントで二度聞かない。断られたら呼ばない', async () => {
      const { router, navigation } = committedRouter();
      router.leaveConfirm = 'Discard?';
      const confirm = stubConfirm(false, true);
      await router.navigate('/products');
      expect(navigation.navigate).not.toHaveBeenCalled();
      navigation.navigate.mockImplementation((url: string) => {
        (router as any)._onNavigateFunc(navEventTo(`http://localhost${url}`));
      });
      await router.navigate('/products');
      expect(navigation.navigate).toHaveBeenCalledWith('/products');
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    it('navigate() と同じ流れで leaveConfirm が外れたら聞かない（保存のハンドラが両方を書く形）', async () => {
      const { router, navigation } = committedRouter();
      router.leaveConfirm = 'Discard?';
      const confirm = stubConfirm(false);
      const done = router.navigate('/products/3');
      router.leaveConfirm = null; // the binding that clears it applied after navigateUrl's
      await done;
      expect(confirm).not.toHaveBeenCalled();
      expect(navigation.navigate).toHaveBeenCalledWith('/products/3');
    });

    it('ページを離れる取り消せるナビゲーション（basename の外・別オリジン）でも文言で聞き、断られたら取り消す', () => {
      const { router } = committedRouter();
      (router as any)._basename = '/en';
      router.leaveConfirm = 'Discard your changes?';
      const confirm = stubConfirm(false);
      const out = navEventTo('http://localhost/ja/products/3/edit');
      (router as any)._onNavigateFunc(out);
      const away = navEventTo('https://other.example/', { canIntercept: false });
      (router as any)._onNavigateFunc(away);
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(confirm).toHaveBeenCalledWith('Discard your changes?');
      expect(out.preventDefault).toHaveBeenCalled();
      expect(away.preventDefault).toHaveBeenCalled();
      expect(out.intercept).not.toHaveBeenCalled();
    });

    it('受け入れたら、そのナビゲーションの beforeunload では聞かない（次のタスクで元に戻る）', () => {
      vi.useFakeTimers();
      try {
        const { router } = committedRouter();
        (router as any)._basename = '/en';
        document.body.appendChild(router);
        router.leaveConfirm = 'Discard?';
        const confirm = stubConfirm(true);
        const out = navEventTo('http://localhost/ja/');
        (router as any)._onNavigateFunc(out);
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(out.preventDefault).not.toHaveBeenCalled();
        const unload = new Event('beforeunload', { cancelable: true });
        (router as any)._onBeforeUnload(unload);
        expect(unload.defaultPrevented).toBe(false);
        // the same navigation reaching the router again does not ask twice
        (router as any)._onNavigateFunc(navEventTo('http://localhost/ja/'));
        expect(confirm).toHaveBeenCalledTimes(1);
        vi.runAllTimers();
        const later = new Event('beforeunload', { cancelable: true });
        (router as any)._onBeforeUnload(later);
        expect(later.defaultPrevented).toBe(true);
        router.remove();
      } finally {
        vi.useRealTimers();
      }
    });

    it('ページを離れるナビゲーションでも、leaveConfirm なし・取り消せない・最初の表示の前・別の router が受ける URL では聞かない', () => {
      const confirm = stubConfirm(false);
      const { router } = committedRouter();
      (router as any)._basename = '/en';
      router.leaveConfirm = 'Discard?';
      (router as any)._onNavigateFunc(navEventTo('http://localhost/ja/', { cancelable: false }));
      expect(confirm).not.toHaveBeenCalled();
      // (control: without the other router, /ja/ leaves the page)
      (router as any)._onNavigateFunc(navEventTo('http://localhost/ja/'));
      expect(confirm).toHaveBeenCalledTimes(1);
      confirm.mockClear();
      const other = document.createElement('wcs-router') as Router;
      other.setAttribute('basename', '/ja');
      document.body.append(other);
      (other as any)._basename = '/ja'; // (its initialization is asynchronous)
      (router as any)._onNavigateFunc(navEventTo('http://localhost/ja/'));
      router.leaveConfirm = null;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/fr/'));
      const fresh = document.createElement('wcs-router') as Router;
      (fresh as any)._basename = '/en';
      fresh.leaveConfirm = 'Discard?';
      (fresh as any)._onNavigateFunc(navEventTo('http://localhost/fr/'));
      expect(confirm).not.toHaveBeenCalled();
      other.remove();
    });

    // #829: Navigation API のあるブラウザで、basename の内側への POST のフォームを router が受けて、本文が
    // サーバーへ送られなかった（URL だけが action に変わり、そのパスのルートが描かれた）
    describe('POST のフォーム送信（navigate イベントの formData）はページを離れる — basename の内側でも受けない', () => {
      const posted = (): FormData => {
        const data = new FormData();
        data.set('title', 'hello');
        return data;
      };

      it('formData を持つ navigate は intercept せず、取り消しもしない（ブラウザがサーバーへ送る）', () => {
        const { router } = committedRouter();
        const confirm = stubConfirm(false);
        const post = navEventTo('http://localhost/save', { formData: posted() });
        (router as any)._onNavigateFunc(post);
        expect(post.intercept).not.toHaveBeenCalled();
        expect(post.preventDefault).not.toHaveBeenCalled();
        // (no leaveConfirm: nothing is asked)
        expect(confirm).not.toHaveBeenCalled();
        // 同じ URL への送信（action の無いフォーム）も同じ
        const same = navEventTo('http://localhost/edit', { formData: posted() });
        (router as any)._onNavigateFunc(same);
        expect(same.intercept).not.toHaveBeenCalled();
      });

      it('GET のフォーム（formData が null）と、formData の無い navigate は、今までどおり SPA の遷移として受ける', () => {
        const { router } = committedRouter();
        const get = navEventTo('http://localhost/search?q=a', { formData: null });
        (router as any)._onNavigateFunc(get);
        expect(get.intercept).toHaveBeenCalledTimes(1);
        const link = navEventTo('http://localhost/products');
        (router as any)._onNavigateFunc(link);
        expect(link.intercept).toHaveBeenCalledTimes(1);
      });

      it('leaveConfirm があれば文言で聞き、断られたら取り消す。受け入れたら送り、その beforeunload では聞き直さない', () => {
        vi.useFakeTimers();
        try {
          const { router } = committedRouter();
          document.body.appendChild(router);
          router.leaveConfirm = 'Discard your changes?';
          const confirm = stubConfirm(false, true);
          const declined = navEventTo('http://localhost/save', { formData: posted() });
          (router as any)._onNavigateFunc(declined);
          expect(confirm).toHaveBeenCalledWith('Discard your changes?');
          expect(declined.preventDefault).toHaveBeenCalledTimes(1);
          expect(declined.intercept).not.toHaveBeenCalled();

          const accepted = navEventTo('http://localhost/save', { formData: posted() });
          (router as any)._onNavigateFunc(accepted);
          expect(confirm).toHaveBeenCalledTimes(2);
          expect(accepted.preventDefault).not.toHaveBeenCalled();
          expect(accepted.intercept).not.toHaveBeenCalled();
          const unload = new Event('beforeunload', { cancelable: true });
          (router as any)._onBeforeUnload(unload);
          expect(unload.defaultPrevented).toBe(false);
          vi.runAllTimers();
          router.remove();
        } finally {
          vi.useRealTimers();
        }
      });

      it('取り消せない送信・最初の表示の前・ページが取り消した送信では聞かない（どれも受けない）', () => {
        const confirm = stubConfirm(false);
        const { router } = committedRouter();
        router.leaveConfirm = 'Discard?';
        const fixed = navEventTo('http://localhost/save', { formData: posted(), cancelable: false });
        (router as any)._onNavigateFunc(fixed);
        const prevented = navEventTo('http://localhost/save', { formData: posted(), defaultPrevented: true });
        (router as any)._onNavigateFunc(prevented);
        const fresh = document.createElement('wcs-router') as Router;
        fresh.leaveConfirm = 'Discard?';
        const early = navEventTo('http://localhost/save', { formData: posted() });
        (fresh as any)._onNavigateFunc(early);
        expect(confirm).not.toHaveBeenCalled();
        for (const ev of [fixed, prevented, early]) expect(ev.intercept).not.toHaveBeenCalled();
      });

      it('マルチ Router: 別の router の basename の内側への送信も、どの router も受けない。聞くのは leaveConfirm を持つ router だけ（basename の外へのリンクと同じ）', () => {
        const { router } = committedRouter();
        (router as any)._basename = '/en';
        router.leaveConfirm = 'Discard?';
        const other = document.createElement('wcs-router') as Router;
        other.setAttribute('basename', '/ja');
        document.body.append(other);
        (other as any)._basename = '/ja'; // (its initialization is asynchronous)
        other.commitNavigation({ params: {}, typedParams: {}, routeName: '', search: '', path: '/' });
        const confirm = stubConfirm(true);
        // (control: a link to /ja/save is the other router's route change — this router does not ask)
        const link = navEventTo('http://localhost/ja/save');
        (router as any)._onNavigateFunc(link);
        expect(confirm).not.toHaveBeenCalled();
        // the same URL as a POST leaves the page for both
        const post = navEventTo('http://localhost/ja/save', { formData: posted() });
        (router as any)._onNavigateFunc(post);
        (other as any)._onNavigateFunc(post);
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledWith('Discard?');
        expect(post.intercept).not.toHaveBeenCalled();
        expect(post.preventDefault).not.toHaveBeenCalled();
        other.remove();
      });
    });

    it('beforeunload は leaveConfirm がある間だけ聞き、その間は取り消す', () => {
      const router = document.createElement('wcs-router') as Router;
      const add = vi.spyOn(window, 'addEventListener');
      const remove = vi.spyOn(window, 'removeEventListener');
      router.leaveConfirm = 'Discard?'; // not connected yet: nothing
      expect(add).not.toHaveBeenCalledWith('beforeunload', expect.anything());
      document.body.appendChild(router);
      expect(add).toHaveBeenCalledWith('beforeunload', expect.any(Function));
      const handler = add.mock.calls.find((c) => c[0] === 'beforeunload')![1] as (e: Event) => void;
      const ev = new Event('beforeunload', { cancelable: true });
      handler(ev);
      expect(ev.defaultPrevented).toBe(true);
      router.leaveConfirm = null;
      expect(remove).toHaveBeenCalledWith('beforeunload', handler);
      const ev2 = new Event('beforeunload', { cancelable: true });
      handler(ev2);
      expect(ev2.defaultPrevented).toBe(false);
      router.leaveConfirm = 'Again';
      router.remove();
      expect(remove).toHaveBeenCalledTimes(2);
    });
  });

  describe('leaveHold（ページが答える「留まる」— docs/seam-apps.md の street-reports、v4-direction §5.28）', () => {
    /** commit 済みの router（今は /edit）。navigation の mock を入れる（navigate / traverseTo は navigate イベントを返す形にできる） */
    function committedRouter(path = '/edit') {
      const router = document.createElement('wcs-router') as Router;
      router.commitNavigation({ params: {}, typedParams: {}, routeName: '', search: '', path });
      const navigation: any = { navigate: vi.fn(), traverseTo: vi.fn(), currentEntry: { key: 'k-edit' }, addEventListener: vi.fn(), removeEventListener: vi.fn() };
      (window as any).navigation = navigation;
      const leaving: (string | null)[] = [];
      router.addEventListener('wcs-router:leaving-changed', (e) => leaving.push((e as CustomEvent).detail));
      return { router, navigation, leaving };
    }
    const navEventTo = (url: string, extra: Record<string, unknown> = {}) => ({
      canIntercept: true, hashChange: false, downloadRequest: null, navigationType: 'push',
      destination: { url }, intercept: vi.fn(), preventDefault: vi.fn(), ...extra,
    });
    afterEach(() => {
      delete (window as any).confirm;
      delete (window as any).navigation;
    });

    it('表面: 入力 leaveHold（属性 leave-hold、真偽値）・出力 leaving・コマンド proceed / stay', () => {
      expect(Router.wcBindable.inputs!.find((i) => i.name === 'leaveHold')?.attribute).toBe('leave-hold');
      expect(Router.wcBindable.properties.find((p) => p.name === 'leaving')?.event).toBe('wcs-router:leaving-changed');
      const router = document.createElement('wcs-router') as Router;
      expect(router.leaveHold).toBe(false);
      expect(router.leaving).toBeNull();
      router.leaveHold = true;
      expect(router.getAttribute('leave-hold')).toBe('');
      router.leaveHold = false;
      expect(router.hasAttribute('leave-hold')).toBe(false);
    });

    it('別のルートへのナビゲーションを止め（取り消し、intercept しない）、行き先を leaving に出す', () => {
      const { router, leaving } = committedRouter();
      router.leaveHold = true;
      const ev = navEventTo('http://localhost/products?page=2#top');
      (router as any)._onNavigateFunc(ev);
      expect(ev.preventDefault).toHaveBeenCalled();
      expect(ev.intercept).not.toHaveBeenCalled();
      expect(router.leaving).toBe('/products?page=2#top');
      expect(leaving).toEqual(['/products?page=2#top']);
    });

    it('leaveConfirm より先: 両方あっても confirm() は出さない', () => {
      const { router } = committedRouter();
      router.leaveHold = true;
      router.leaveConfirm = 'Discard?';
      const confirm = vi.fn(() => true);
      (window as any).confirm = confirm;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/products'));
      expect(confirm).not.toHaveBeenCalled();
      expect(router.leaving).toBe('/products');
    });

    it('同じルート（クエリだけ）・leaveHold なし・最初の表示の前は止めない', () => {
      const { router } = committedRouter();
      router.leaveHold = true;
      const query = navEventTo('http://localhost/edit?tab=2');
      (router as any)._onNavigateFunc(query);
      expect(query.intercept).toHaveBeenCalled();
      router.leaveHold = false;
      const off = navEventTo('http://localhost/products');
      (router as any)._onNavigateFunc(off);
      expect(off.intercept).toHaveBeenCalled();
      const fresh = document.createElement('wcs-router') as Router;
      fresh.leaveHold = true;
      const first = navEventTo('http://localhost/products');
      (fresh as any)._onNavigateFunc(first);
      expect(first.intercept).toHaveBeenCalled();
      expect(router.leaving).toBeNull();
      expect(fresh.leaving).toBeNull();
    });

    it('今の URL と同じパスへのもの（前のナビゲーションの guard を待つ間のクエリ）は、ルートが前のままでも止めない', () => {
      const { router } = committedRouter('/edit');
      history.replaceState(null, '', '/products');
      try {
        router.leaveHold = true;
        const query = navEventTo('http://localhost/products?q=1');
        (router as any)._onNavigateFunc(query);
        expect(query.intercept).toHaveBeenCalled();
        expect(router.leaving).toBeNull();
      } finally {
        history.replaceState(null, '', '/');
      }
    });

    it('止めている間の次のナビゲーションは行き先を置き換える。同じ行き先なら知らせない', () => {
      const { router, leaving } = committedRouter();
      router.leaveHold = true;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/products'));
      (router as any)._onNavigateFunc(navEventTo('http://localhost/products'));
      (router as any)._onNavigateFunc(navEventTo('http://localhost/orders'));
      expect(router.leaving).toBe('/orders');
      expect(leaving).toEqual(['/products', '/orders']);
    });

    it('stay() は捨てる（URL も画面もそのまま）。止めていなければ proceed() も stay() も何もしない', async () => {
      const { router, navigation, leaving } = committedRouter();
      router.stay();
      await router.proceed();
      expect(leaving).toEqual([]);
      router.leaveHold = true;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/products'));
      router.stay();
      expect(router.leaving).toBeNull();
      expect(leaving).toEqual(['/products', null]);
      expect(navigation.navigate).not.toHaveBeenCalled();
    });

    it('navigate() / replace() も止める。proceed() は同じ種類（push / replace）で行い、その navigate イベントは止めない', async () => {
      const { router, navigation } = committedRouter();
      router.leaveHold = true;
      const events: any[] = [];
      navigation.navigate.mockImplementation((url: string) => {
        const ev = navEventTo(`http://localhost${url}`);
        events.push(ev);
        (router as any)._onNavigateFunc(ev);
      });
      await router.navigate('/products');
      expect(navigation.navigate).not.toHaveBeenCalled();
      expect(router.leaving).toBe('/products');
      await router.proceed();
      expect(navigation.navigate).toHaveBeenLastCalledWith('/products');
      expect(events[0].intercept).toHaveBeenCalled();
      expect(router.leaving).toBeNull();
      // replace: proceed() is a replace too
      router.commitNavigation({ params: {}, typedParams: {}, routeName: '', search: '', path: '/products' });
      await router.replace('/orders');
      expect(router.leaving).toBe('/orders');
      await router.proceed();
      expect(navigation.navigate).toHaveBeenLastCalledWith('/orders', { history: 'replace' });
    });

    it('proceed() の遷移は次の commit まで止めない（その guard のリダイレクトも）。commit の後はまた止める', async () => {
      const { router, navigation } = committedRouter();
      router.leaveHold = true;
      await router.navigate('/admin');
      await router.proceed();
      // the guard redirects to /login before anything commits
      const redirect = navEventTo('http://localhost/login', { navigationType: 'replace' });
      (router as any)._onNavigateFunc(redirect);
      expect(redirect.intercept).toHaveBeenCalled();
      router.commitNavigation({ params: {}, typedParams: {}, routeName: '', search: '', path: '/login' });
      const next = navEventTo('http://localhost/products');
      (router as any)._onNavigateFunc(next);
      expect(next.preventDefault).toHaveBeenCalled();
      expect(navigation.navigate).toHaveBeenCalledTimes(1);
    });

    it('guard のリダイレクト（guardRedirect）は止めない: 通したナビゲーションの続き。replace() を通る', async () => {
      const { router, navigation } = committedRouter();
      router.leaveHold = true;
      const replace = vi.spyOn(router, 'replace');
      await router.guardRedirect('/login');
      expect(replace).toHaveBeenCalledWith('/login');
      expect(router.leaving).toBeNull();
      expect(navigation.navigate).toHaveBeenCalledWith('/login', { history: 'replace' });
      // a replace() of the page is held
      await router.replace('/orders');
      expect(router.leaving).toBe('/orders');
    });

    it('navigate() と同じ流れで leaveHold が外れたら止めない（保存のハンドラが両方を書く形）', async () => {
      const { router, navigation } = committedRouter();
      router.leaveHold = true;
      const done = router.navigate('/products/3');
      router.leaveHold = false;
      await done;
      expect(router.leaving).toBeNull();
      expect(navigation.navigate).toHaveBeenCalledWith('/products/3');
    });

    it('replace の navigate イベント（ガードの外からの replace）を止めたら、proceed() も replace で行う', async () => {
      const { router, navigation } = committedRouter();
      router.leaveHold = true;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/orders', { navigationType: 'replace' }));
      await router.proceed();
      expect(navigation.navigate).toHaveBeenCalledWith('/orders', { history: 'replace' });
    });

    it('basename の下: leaving は basename を除いた形で、proceed() は basename を付けて行う', async () => {
      const { router, navigation } = committedRouter();
      (router as any)._basename = '/app';
      router.leaveHold = true;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/app/products?x=1'));
      expect(router.leaving).toBe('/products?x=1');
      await router.proceed();
      expect(navigation.navigate).toHaveBeenCalledWith('/app/products?x=1');
    });

    it('戻る / 進む（取り消せる）: 止め、proceed() はその項目へ辿り直す（その遷移は止めない）', async () => {
      const { router, navigation } = committedRouter();
      router.leaveHold = true;
      const back = navEventTo('http://localhost/list', { navigationType: 'traverse', destination: { url: 'http://localhost/list', key: 'k-list' } });
      (router as any)._onNavigateFunc(back);
      expect(back.preventDefault).toHaveBeenCalled();
      expect(router.leaving).toBe('/list');
      const again = navEventTo('http://localhost/list', { navigationType: 'traverse', destination: { url: 'http://localhost/list', key: 'k-list' } });
      navigation.traverseTo.mockImplementation(() => {
        (router as any)._onNavigateFunc(again);
        return { finished: Promise.resolve() };
      });
      await router.proceed();
      expect(navigation.traverseTo).toHaveBeenCalledWith('k-list');
      expect(again.intercept).toHaveBeenCalled();
      expect(again.preventDefault).not.toHaveBeenCalled();
    });

    it('戻る / 進む（取り消せない）: 描かずに受け、止めた項目へ戻る。その戻る遷移も描かない', async () => {
      vi.useFakeTimers();
      try {
        const { router, navigation } = committedRouter();
        router.leaveHold = true;
        const back = navEventTo('http://localhost/list', { navigationType: 'traverse', cancelable: false, destination: { url: 'http://localhost/list', key: 'k-list' } });
        (router as any)._onNavigateFunc(back);
        expect(back.preventDefault).not.toHaveBeenCalled();
        expect(router.leaving).toBe('/list');
        const options = back.intercept.mock.calls[0][0];
        expect([options.scroll, options.focusReset]).toEqual(['manual', 'manual']);
        navigation.traverseTo.mockReturnValue({ finished: Promise.reject(new Error('aborted')) });
        await options.handler();
        vi.runAllTimers();
        await Promise.resolve();
        expect(navigation.traverseTo).toHaveBeenCalledWith('k-edit');
        // the router's own return reaches it as a traverse to k-edit
        const ret = navEventTo('http://localhost/edit', { navigationType: 'traverse', cancelable: false, destination: { url: 'http://localhost/edit', key: 'k-edit' } });
        (router as any)._onNavigateFunc(ret);
        expect(ret.intercept.mock.calls[0][0].scroll).toBe('manual');
        await ret.intercept.mock.calls[0][0].handler();
        expect(router.leaving).toBe('/list');
        expect((router as any)._revertingTo).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('取り消せない戻る / 進むで、戻る先が分からない（currentEntry の無い）ときは止めずに通す', () => {
      const { router, navigation } = committedRouter();
      navigation.currentEntry = null;
      router.leaveHold = true;
      const back = navEventTo('http://localhost/list', { navigationType: 'traverse', cancelable: false, destination: { url: 'http://localhost/list', key: 'k-list' } });
      (router as any)._onNavigateFunc(back);
      expect(router.leaving).toBeNull();
      expect(back.intercept.mock.calls[0][0].scroll).toBe('after-transition');
    });

    it('別のルートへ移る commit で、止めていた行き先は捨てる（クエリだけの commit では残す）', () => {
      const { router, leaving } = committedRouter();
      router.leaveHold = true;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/products'));
      router.commitNavigation({ params: {}, typedParams: {}, routeName: '', search: 'tab=2', path: '/edit' });
      expect(router.leaving).toBe('/products');
      router.commitNavigation({ params: {}, typedParams: {}, routeName: '', search: '', path: '/list' });
      expect(router.leaving).toBeNull();
      expect(leaving).toEqual(['/products', null]);
    });

    it('戻る / 進むの行き先を、Navigation API の無いブラウザの proceed() は navigate で行う', async () => {
      const { router, navigation } = committedRouter();
      router.leaveHold = true;
      (router as any)._onNavigateFunc(navEventTo('http://localhost/list', { navigationType: 'traverse', destination: { url: 'http://localhost/list', key: 'k-list' } }));
      delete navigation.traverseTo;
      await router.proceed();
      expect(navigation.navigate).toHaveBeenCalledWith('/list');
    });
  });

  describe('_onNavigateFunc', () => {
    it('canInterceptがfalseの場合、何もしないこと', () => {
      const router = document.createElement('wcs-router') as Router;
      const navEvent = {
        canIntercept: false,
        hashChange: false,
        downloadRequest: null,
        destination: { url: 'https://other.example/' },
        intercept: vi.fn(),
      };

      (router as any)._onNavigateFunc(navEvent);
      expect(navEvent.intercept).not.toHaveBeenCalled();
    });

    it('ページ側が取り消した（defaultPrevented）ナビゲーションには intercept しないこと（呼ぶと InvalidStateError — docs/seam-apps.md、router-admin）', () => {
      const router = document.createElement('wcs-router') as Router;
      const navEvent = {
        canIntercept: true,
        defaultPrevented: true,
        hashChange: false,
        downloadRequest: null,
        destination: { url: 'http://localhost/next' },
        intercept: vi.fn(),
      };

      (router as any)._onNavigateFunc(navEvent);
      expect(navEvent.intercept).not.toHaveBeenCalled();
    });

    it('interceptハンドラー内部でapplyRouteを呼ぶこと', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      (router as any)._path = '/prev';

      const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
      let capturedHandler: (() => Promise<void>) | null = null;

      const navEvent = {
        canIntercept: true,
        hashChange: false,
        downloadRequest: null,
        destination: { url: 'http://localhost/next' },
        intercept: ({ handler }: { handler: () => Promise<void> }) => {
          capturedHandler = handler;
        },
      };

      (router as any)._onNavigateFunc(navEvent);
      expect(capturedHandler).not.toBeNull();

      await capturedHandler!.call({ _path: '/prev' });
      expect(applySpy).toHaveBeenCalledWith(router, router.outlet, '/next', '/prev', '');
    });

    it('basename配下でないURLはinterceptしないこと', () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/app';

      const navEvent = {
        canIntercept: true,
        hashChange: false,
        downloadRequest: null,
        destination: { url: 'http://localhost/other/page' },
        intercept: vi.fn(),
      };

      (router as any)._onNavigateFunc(navEvent);
      expect(navEvent.intercept).not.toHaveBeenCalled();
    });

    it('basenameと完全一致するURLをinterceptすること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '/app';
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      (router as any)._path = '/prev';

      const applySpy = vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
      let capturedHandler: (() => Promise<void>) | null = null;

      const navEvent = {
        canIntercept: true,
        hashChange: false,
        downloadRequest: null,
        destination: { url: 'http://localhost/app' },
        intercept: ({ handler }: { handler: () => Promise<void> }) => {
          capturedHandler = handler;
        },
      };

      (router as any)._onNavigateFunc(navEvent);
      expect(capturedHandler).not.toBeNull();

      await capturedHandler!();
      expect(applySpy).toHaveBeenCalledWith(router, router.outlet, '/app', '/prev', '');
    });

    it('interceptハンドラ内でapplyRouteが例外を投げた場合、console.errorで通知して再スローすること', async () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      (router as any)._path = '/prev';

      const applyErr = new Error('apply boom');
      vi.spyOn(applyRouteModule, 'applyRoute').mockRejectedValue(applyErr);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      let capturedHandler: (() => Promise<void>) | null = null;
      const navEvent = {
        canIntercept: true,
        hashChange: false,
        downloadRequest: null,
        destination: { url: 'http://localhost/next' },
        intercept: ({ handler }: { handler: () => Promise<void> }) => {
          capturedHandler = handler;
        },
      };

      (router as any)._onNavigateFunc(navEvent);
      await expect(capturedHandler!()).rejects.toThrow('apply boom');
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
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

  describe('focusReset の切り替え (docs/a11y-design.md §3-5)', () => {
    function interceptOptionsOf(router: Router): any {
      const captured: any[] = [];
      const navEvent = {
        canIntercept: true,
        hashChange: false,
        downloadRequest: null,
        destination: { url: 'http://localhost/path' },
        intercept: (options: any) => { captured.push(options); },
      };
      (router as any)._onNavigateFunc(navEvent);
      return captured[0];
    }

    it('focus属性なしでは仕様既定 "after-transition" を渡すこと', () => {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '';

      const options = interceptOptionsOf(router);
      expect(options.scroll).toBe('after-transition');
      expect(options.focusReset).toBe('after-transition');
    });

    it('focus属性があるときは "manual" を渡すこと（ブラウザ既定リセットとの二重処理防止）', () => {
      const router = document.createElement('wcs-router') as Router;
      router.setAttribute('focus', 'heading');
      (router as any)._basename = '';

      const options = interceptOptionsOf(router);
      expect(options.focusReset).toBe('manual');
      // scroll 側は focus= の影響を受けない
      expect(options.scroll).toBe('after-transition');
    });

    it('focus="" では仕様既定 "after-transition" のままにすること（manual だけ渡して何もしない状態を作らない）', () => {
      const router = document.createElement('wcs-router') as Router;
      router.setAttribute('focus', '');
      (router as any)._basename = '';

      const options = interceptOptionsOf(router);
      expect(options.focusReset).toBe('after-transition');
      expect(router.focusPolicy).toBeNull();
    });

    it('focus の未知値（タイポ）では仕様既定 "after-transition" のままにすること', () => {
      const router = document.createElement('wcs-router') as Router;
      router.setAttribute('focus', 'headding');
      (router as any)._basename = '';

      const options = interceptOptionsOf(router);
      expect(options.focusReset).toBe('after-transition');
      expect(router.focusPolicy).toBeNull();
    });

    it('announce の未知値は announcePolicy として null に正規化されること', () => {
      const router = document.createElement('wcs-router') as Router;
      router.setAttribute('announce', 'tittle');
      expect(router.announcePolicy).toBeNull();

      router.setAttribute('announce', 'title');
      expect(router.announcePolicy).toBe('title');
    });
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

  // docs/router-state-contract-design.md §4.4 / D6b — intercept オプションの same-match 分岐
  describe('_onNavigateFunc の same-match オプション', () => {
    function setupCommittedRouter(): Router {
      const router = document.createElement('wcs-router') as Router;
      (router as any)._basename = '';
      (router as any)._outlet = createOutlet();
      (router as any)._outlet.routesNode = router;
      router.commitNavigation({
        params: {}, typedParams: {}, routeName: '', search: '', path: '/products',
      });
      return router;
    }

    function makeNavEvent(url: string, navigationType?: string) {
      return {
        canIntercept: true,
        hashChange: false,
        downloadRequest: null,
        navigationType,
        destination: { url },
        intercept: vi.fn(),
      };
    }

    it('same-match の push では scroll / focusReset が manual になること', () => {
      const router = setupCommittedRouter();
      const navEvent = makeNavEvent('http://localhost/products?page=2', 'push');

      (router as any)._onNavigateFunc(navEvent);

      const options = navEvent.intercept.mock.calls[0][0];
      expect(options.scroll).toBe('manual');
      expect(options.focusReset).toBe('manual');
    });

    it('same-match の replace でも scroll が manual になること', () => {
      const router = setupCommittedRouter();
      const navEvent = makeNavEvent('http://localhost/products?q=a', 'replace');

      (router as any)._onNavigateFunc(navEvent);

      const options = navEvent.intercept.mock.calls[0][0];
      expect(options.scroll).toBe('manual');
    });

    it('same-match の traverse では scroll が仕様既定（ブラウザ復元）のままであること (D6b)', () => {
      const router = setupCommittedRouter();
      const navEvent = makeNavEvent('http://localhost/products?page=1', 'traverse');

      (router as any)._onNavigateFunc(navEvent);

      const options = navEvent.intercept.mock.calls[0][0];
      expect(options.scroll).toBe('after-transition');
      // focusReset は same-match で常に manual
      expect(options.focusReset).toBe('manual');
    });

    it('読み直し（navigationType "reload"）は受けず、文書の読み直しをブラウザに任せること', () => {
      const router = setupCommittedRouter();
      const navEvent = makeNavEvent('http://localhost/products', 'reload');

      (router as any)._onNavigateFunc(navEvent);

      expect(navEvent.intercept).not.toHaveBeenCalled();
    });

    it('パス遷移（same-match でない）では従来既定のままであること', () => {
      const router = setupCommittedRouter();
      const navEvent = makeNavEvent('http://localhost/about', 'push');

      (router as any)._onNavigateFunc(navEvent);

      const options = navEvent.intercept.mock.calls[0][0];
      expect(options.scroll).toBe('after-transition');
      expect(options.focusReset).toBe('after-transition');
    });

    it('フォールバック経路: same-match（クエリのみ遷移）では commit してもスクロールしないこと', async () => {
      const router = setupCommittedRouter();
      router.path = '/products';

      vi.spyOn(applyRouteModule, 'applyRoute').mockResolvedValue(true);
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      vi.spyOn(history, 'pushState').mockImplementation(() => {});

      const originalLocation = window.location;
      delete (window as any).location;
      (window as any).location = { pathname: '/products', href: 'http://localhost/products' };
      try {
        await router.navigate('?page=2');
      } finally {
        (window as any).location = originalLocation;
      }

      expect(scrollSpy).not.toHaveBeenCalled();
    });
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
