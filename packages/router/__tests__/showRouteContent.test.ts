import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { showRouteContent } from '../src/showRouteContent';
import { Router } from '../src/components/Router';
import { GuardCancel } from '../src/GuardCancel';
import type { IRoute, IRouteMatchResult } from '../src/components/types';
import './setup';

// モックルートを作成するヘルパー関数
function createMockRoute(overrides: Partial<IRoute> = {}): IRoute {
  const placeholder = document.createComment('@@route:mock');
  const params: Record<string, string> = {};
  const typedParams: Record<string, any> = {};
  
  return {
    clearParams: vi.fn(() => {
      Object.keys(params).forEach(key => delete params[key]);
      Object.keys(typedParams).forEach(key => delete typedParams[key]);
    }),
    setParams: vi.fn((newParams: Record<string, string>, newTypedParams: Record<string, any>) => {
      Object.assign(params, newParams);
      Object.assign(typedParams, newTypedParams);
    }),
    childNodeArray: [],
    paramNames: [],
    params,
    typedParams,
    placeHolder: placeholder,
    endMarker: document.createComment('@@wcs-route-end:mock'),
    held: null,
    routeChildNodes: [],
    guardCheck: vi.fn().mockResolvedValue(undefined),
    shouldChange: vi.fn().mockReturnValue(false),
    ...overrides,
  } as any;
}

const createMatchResult = (
  routes: IRoute[],
  params: Record<string, string> = {},
  path = '/',
  lastPath = ''
): IRouteMatchResult => ({
  routes,
  params,
  typedParams: params,
  path,
  lastPath,
});

describe('showRouteContent', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('showRouteContent関数が存在すること', () => {
    expect(showRouteContent).toBeDefined();
    expect(typeof showRouteContent).toBe('function');
  });

  it('ガードが例外を投げたら、報告して guard のパスへ移り、前のルートを触らないこと', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const redirect = vi.spyOn(router, 'guardRedirect').mockResolvedValue(undefined as any);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const thrown = new TypeError('x');
    const last = createMockRoute();
    const refusing = createMockRoute({ guardCheck: vi.fn().mockRejectedValue(new GuardCancel('failed', '/recipes', { error: thrown })) });

    expect(await showRouteContent(router, createMatchResult([refusing], {}, '/recipes/1'), [last])).toBe(false);
    await router.connectedCallbackPromise.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve));
    expect(redirect).toHaveBeenCalledWith('/recipes');
    expect(last.clearParams).not.toHaveBeenCalled();
    const told = error.mock.calls.filter(([m]) => String(m).includes('[wcs/guard-failed]'));
    expect(told).toHaveLength(1);
    expect(told[0][0]).toContain('"/recipes/1"');
    expect(told[0][1]).toBe(thrown);
    vi.restoreAllMocks();
  });

  it('前のルートを非表示にすること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const container = document.createElement('div');
    const placeholder2 = document.createComment('@@route:mock2');
    container.appendChild(placeholder2);
    document.body.appendChild(container);

    const route1 = createMockRoute();
    const route2 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(false),
      placeHolder: placeholder2,
    });

    const matchResult = createMatchResult([route2]);

    await showRouteContent(router, matchResult, [route1]);

    // route1 should be hidden (not in current routes)
    expect(route1.clearParams).toHaveBeenCalled();
    // route2 should not be shown because shouldChange returns false and it's in lastRoutes
    // But since route2 is NOT in lastRoutes, it should be shown
  });

  it('すべてのルートに対してガードチェックを実行すること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const route1 = createMockRoute({ shouldChange: vi.fn().mockReturnValue(true) });
    const route2 = createMockRoute({ shouldChange: vi.fn().mockReturnValue(true) });

    const matchResult = createMatchResult([route1, route2]);

    await showRouteContent(router, matchResult, []);

    expect(route1.guardCheck).toHaveBeenCalledWith(matchResult);
    expect(route2.guardCheck).toHaveBeenCalledWith(matchResult);
  });

  it('guard が返したデータを親→子の順で浅くマージし matchResult.data に載せること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const parent = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      guardCheck: vi.fn().mockResolvedValue({ site: 'wcstack', title: 'parent' }),
    });
    const middle = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      guardCheck: vi.fn().mockResolvedValue(null),
    });
    const leaf = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      guardCheck: vi.fn().mockResolvedValue({ title: 'leaf', user: { id: 5 } }),
    });
    const matchResult = createMatchResult([parent, middle, leaf]);

    await showRouteContent(router, matchResult, []);

    expect(matchResult.data).toEqual({ site: 'wcstack', title: 'leaf', user: { id: 5 } });
  });

  it('guard を 1 つだけがデータを返した場合はそのオブジェクトを同一性を保って載せること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const loaded = { user: { id: 5 } };
    const route = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      guardCheck: vi.fn().mockResolvedValue(loaded),
    });
    const matchResult = createMatchResult([route]);

    await showRouteContent(router, matchResult, []);

    expect(matchResult.data).toBe(loaded);
  });

  it('どの guard もデータを返さなければ matchResult.data は null であること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const route1 = createMockRoute({ shouldChange: vi.fn().mockReturnValue(true) });
    const route2 = createMockRoute({ shouldChange: vi.fn().mockReturnValue(true), guardCheck: vi.fn().mockResolvedValue(null) });
    const matchResult = createMatchResult([route1, route2]);

    await showRouteContent(router, matchResult, []);

    expect(matchResult.data).toBeNull();
  });

  it('guard 拒否では matchResult.data を書かないこと', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    vi.spyOn(router, 'navigate').mockResolvedValue(undefined);
    vi.spyOn(router, 'replace').mockResolvedValue(undefined);
    const route1 = createMockRoute({ shouldChange: vi.fn().mockReturnValue(true), guardCheck: vi.fn().mockResolvedValue({ a: 1 }) });
    const route2 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      guardCheck: vi.fn().mockRejectedValue(new GuardCancel('Navigation cancelled by guard.', '/login')),
    });
    const matchResult = createMatchResult([route1, route2]);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const committed = await showRouteContent(router, matchResult, []);

    expect(committed).toBe(false);
    expect(matchResult.data).toBeUndefined();
    warnSpy.mockRestore();
  });

  it('ガードキャンセル後のフォールバックnavigateが失敗した場合、エラーをログ出力すること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const guardCancel = new GuardCancel('Guard rejected', '/fallback');

    const route1 = createMockRoute({
      guardCheck: vi.fn().mockRejectedValue(guardCancel),
      shouldChange: vi.fn().mockReturnValue(true),
    });

    const navError = new Error('navigate failed');
    router.replace = vi.fn().mockRejectedValue(navError);

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const matchResult = createMatchResult([route1]);

    await showRouteContent(router, matchResult, []);

    // 初期化（connectedCallbackPromise）の決着と rejected promise の解決を待つ
    await new Promise<void>(resolve => setTimeout(resolve, 0));

    expect(router.replace).toHaveBeenCalledWith('/fallback');
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Fallback navigation failed:',
      navError
    );

    consoleErrorSpy.mockRestore();
  });

  it('ガードキャンセル時にフォールバックパスへナビゲートすること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const guardCancel = new GuardCancel('Guard rejected', '/fallback');
    
    const route1 = createMockRoute({
      guardCheck: vi.fn().mockRejectedValue(guardCancel),
      shouldChange: vi.fn().mockReturnValue(true),
    });

    router.navigate = vi.fn().mockResolvedValue(undefined);
    router.replace = vi.fn().mockResolvedValue(undefined);

    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const matchResult = createMatchResult([route1]);

    await showRouteContent(router, matchResult, []);

    await new Promise<void>(resolve => setTimeout(resolve, 0));

    // 設計どおりのリダイレクトは何も出さず、履歴を置き換える（push だと「戻る」で同じ
    // リダイレクトへ戻される）
    expect(consoleWarnSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/fallback');
    expect(router.navigate).not.toHaveBeenCalled();

    consoleWarnSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  it('ガード以外のエラーは再スローすること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const normalError = new Error('Some other error');
    
    const route1 = createMockRoute({
      guardCheck: vi.fn().mockRejectedValue(normalError),
      shouldChange: vi.fn().mockReturnValue(true),
    });

    const matchResult = createMatchResult([route1]);

    await expect(
      showRouteContent(router, matchResult, [])
    ).rejects.toThrow('Some other error');
  });

  it('新しいルートを表示すること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const container = document.createElement('div');
    const placeholder = document.createComment('@@route:mock');
    container.appendChild(placeholder);
    document.body.appendChild(container);

    const route1 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      placeHolder: placeholder,
      paramNames: ['id'],
    });

    const matchResult = createMatchResult([route1], { id: '123' });

    await showRouteContent(router, matchResult, []);

    // setParamsが呼ばれてパラメータが設定される
    expect(route1.setParams).toHaveBeenCalled();
  });

  it('shouldChangeがtrueの場合にルートを表示すること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const container = document.createElement('div');
    const placeholder = document.createComment('@@route:mock');
    container.appendChild(placeholder);
    document.body.appendChild(container);

    const route1 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      placeHolder: placeholder,
    });

    const matchResult = createMatchResult([route1]);

    // route1 is in lastRoutes but shouldChange returns true
    await showRouteContent(router, matchResult, [route1]);

    expect(route1.shouldChange).toHaveBeenCalledWith({});
    expect(route1.setParams).toHaveBeenCalled(); // showRoute calls setParams
  });

  it('shouldChangeがfalseでforce=falseの場合、showRouteを呼ばないこと', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const route1 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(false),
    });

    const matchResult = createMatchResult([route1]);

    // route1 is in lastRoutes and shouldChange returns false
    await showRouteContent(router, matchResult, [route1]);

    expect(route1.shouldChange).toHaveBeenCalledWith({});
    // clearParams should NOT be called because showRoute is not called
    expect(route1.clearParams).not.toHaveBeenCalled();
  });

  it('showRoute後に後続ルートを強制表示すること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const container = document.createElement('div');
    const placeholder1 = document.createComment('@@route:mock1');
    const placeholder2 = document.createComment('@@route:mock2');
    container.appendChild(placeholder1);
    container.appendChild(placeholder2);
    document.body.appendChild(container);

    const route1 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      placeHolder: placeholder1,
    });

    const route2 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(false), // Would normally skip
      placeHolder: placeholder2,
    });

    const matchResult = createMatchResult([route1, route2]);

    await showRouteContent(router, matchResult, [route1, route2]);

    // Both routes should be shown because showRoute returns true, triggering force
    expect(route1.setParams).toHaveBeenCalled();
    expect(route2.setParams).toHaveBeenCalled();
  });

  it('複数のルートで前のルートセットを正しく処理すること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const container = document.createElement('div');
    const placeholder2 = document.createComment('@@route:mock2');
    const placeholder3 = document.createComment('@@route:mock3');
    container.appendChild(placeholder2);
    container.appendChild(placeholder3);
    document.body.appendChild(container);

    const route1 = createMockRoute();
    const route2 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      placeHolder: placeholder2,
    });
    const route3 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      placeHolder: placeholder3,
    });

    const matchResult = createMatchResult([route2, route3]);

    // route1 was in lastRoutes but not in current
    await showRouteContent(router, matchResult, [route1, route2]);

    expect(route1.clearParams).toHaveBeenCalled(); // hideRoute calls clearParams
  });

  it('空のルート配列を処理できること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const matchResult = createMatchResult([]);

    await expect(
      showRouteContent(router, matchResult, [])
    ).resolves.not.toThrow();
  });

  it('前のルートがないケースを処理できること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const container = document.createElement('div');
    const placeholder = document.createComment('@@route:mock');
    container.appendChild(placeholder);
    document.body.appendChild(container);

    const route1 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      placeHolder: placeholder,
    });

    const matchResult = createMatchResult([route1]);

    await showRouteContent(router, matchResult, []);

    expect(route1.setParams).toHaveBeenCalled();
  });

  it('成功時は true を返すこと', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const container = document.createElement('div');
    const placeholder = document.createComment('@@route:mock');
    container.appendChild(placeholder);
    document.body.appendChild(container);

    const route1 = createMockRoute({
      shouldChange: vi.fn().mockReturnValue(true),
      placeHolder: placeholder,
    });

    const matchResult = createMatchResult([route1]);

    const result = await showRouteContent(router, matchResult, []);
    expect(result).toBe(true);
  });

  it('GuardCancel 捕捉時は false を返すこと', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const guardCancel = new GuardCancel('Guard rejected', '/fallback');

    const route1 = createMockRoute({
      guardCheck: vi.fn().mockRejectedValue(guardCancel),
      shouldChange: vi.fn().mockReturnValue(true),
    });

    router.navigate = vi.fn().mockResolvedValue(undefined);

    router.replace = vi.fn().mockResolvedValue(undefined);

    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const matchResult = createMatchResult([route1]);

    const result = await showRouteContent(router, matchResult, []);
    expect(result).toBe(false);

    consoleWarnSpy.mockRestore();
  });
});

// binder プロトコル: 後から差し込むルート内容はバインドの持ち主へ手渡す。
// これが無いと、非活性だったルートの `data-wcs` は永久に効かない。
describe('showRouteContent — binder への受け渡し', () => {
  const globals = globalThis as Record<symbol, unknown>;
  const BINDER_KEY = Symbol.for('wcstack.binder');

  afterEach(() => {
    delete globals[BINDER_KEY];
    delete globals[Symbol.for('wcstack.binder.pending')];
    delete globals[Symbol.for('wcstack.binder.taken')];
    // 接続した router が自分の直後に作った outlet も片付ける。残すと、次のテストの router が
    // 「どの router も使わない outlet」として [wcs/router-outlet-misplaced] を警告する
    document.body.innerHTML = '';
  });

  it('後から表示されるルートの内容を binder へ渡すこと', async () => {
    const handed: Node[] = [];
    globals[BINDER_KEY] = {
      protocol: 'wcs-binder',
      version: 1,
      bind: (subtree: Node) => { handed.push(subtree); },
    };

    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const container = document.createElement('div');
    const placeholder = document.createComment('@@route:binder');
    container.appendChild(placeholder);
    document.body.appendChild(container);

    const content = document.createElement('section');
    content.innerHTML = '<span data-wcs="textContent: x"></span>';
    const previous = createMockRoute();
    const route = createMockRoute({ placeHolder: placeholder, childNodeArray: [content] });

    // lastRoutes が空でない ＝ 初回描画ではないので、渡す対象になる
    await showRouteContent(router, createMatchResult([route]), [previous]);

    expect(handed).toEqual([content]);
    router.remove();
    container.remove();
  });

  it('binder が居なければ、初回描画のルートは渡さず、報告もしないこと', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const container = document.createElement('div');
    const placeholder = document.createComment('@@route:initial');
    container.appendChild(placeholder);
    document.body.appendChild(container);

    const content = document.createElement('section');
    content.innerHTML = '<span data-wcs="textContent: x"></span>';
    const route = createMockRoute({ placeHolder: placeholder, childNodeArray: [content] });

    // lastRoutes が空 ＝ 初回描画。後から来る state の走査が拾うので、保留キューにも入れない
    await showRouteContent(router, createMatchResult([route]), []);

    expect((globals[Symbol.for('wcstack.binder.pending')] as Node[] | undefined) ?? []).toEqual([]);
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
    router.remove();
    container.remove();
  });

  // 時間のかかるガードがページを読み込むナビゲーションをリダイレクトすると、行き先の内容は
  // state の最初の走査の後に置かれる。出ているルートが無い（初回描画と同じ形）ので渡されず、
  // 何も束縛されなかった（docs/seam-apps.md、ekiden-entry）
  it('binder がもう居れば、出ているルートが無いところへ置く内容も渡すこと', async () => {
    const handed: Node[] = [];
    globals[BINDER_KEY] = {
      protocol: 'wcs-binder',
      version: 1,
      bind: (subtree: Node) => { handed.push(subtree); },
    };

    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const container = document.createElement('div');
    const placeholder = document.createComment('@@route:initial');
    container.appendChild(placeholder);
    document.body.appendChild(container);

    const content = document.createElement('section');
    content.innerHTML = '<span data-wcs="textContent: x"></span>';
    const route = createMockRoute({ placeHolder: placeholder, childNodeArray: [content] });

    await showRouteContent(router, createMatchResult([route]), []);

    expect(handed).toEqual([content]);
    router.remove();
    container.remove();
  });

  it('要素でないノードは渡さないこと', async () => {
    const handed: Node[] = [];
    globals[BINDER_KEY] = {
      protocol: 'wcs-binder',
      version: 1,
      bind: (subtree: Node) => { handed.push(subtree); },
    };

    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const container = document.createElement('div');
    const placeholder = document.createComment('@@route:textonly');
    container.appendChild(placeholder);
    document.body.appendChild(container);

    const route = createMockRoute({
      placeHolder: placeholder,
      childNodeArray: [document.createTextNode('plain text')],
    });

    await showRouteContent(router, createMatchResult([route]), [createMockRoute()]);

    expect(handed).toEqual([]);
    router.remove();
    container.remove();
  });

  // 読み込み待ちの <wcs-layout> の中のルート: placeholder が文書の外にあり、内容も文書に入らない。
  // binder（3.x）は切り離されたまま束ね、イベントの束縛が disconnected として失敗していた。
  // 置かれた後で <wcs-layout-outlet> が渡す（layoutOutlet.state3x.test.ts）
  function detachedRoute(): { route: IRoute; content: Element; router: Router } {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const layout = document.createElement('div'); // 文書に無い（<wcs-layout> に当たる）
    const placeholder = document.createComment('@@route:in-layout');
    layout.appendChild(placeholder);
    const content = document.createElement('section');
    content.innerHTML = '<span data-wcs="textContent: x"></span>';
    const route = createMockRoute({ placeHolder: placeholder, childNodeArray: [content] });
    return { route, content, router };
  }

  it('binder が居ても、文書に無いルートの内容は渡さず、保留キューにも溜めないこと', async () => {
    const handed: Node[] = [];
    globals[BINDER_KEY] = {
      protocol: 'wcs-binder',
      version: 1,
      bind: (subtree: Node) => { handed.push(subtree); },
    };
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { route, content, router } = detachedRoute();

    await showRouteContent(router, createMatchResult([route]), [createMockRoute()]);

    expect(content.isConnected).toBe(false);
    expect(handed).toEqual([]);
    expect((globals[Symbol.for('wcstack.binder.pending')] as Node[] | undefined) ?? []).toEqual([]);
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
    router.remove();
  });

  it('binder が居なければ、文書に無いルートの内容も保留キューに溜めずに警告すること', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { route, content, router } = detachedRoute();

    await showRouteContent(router, createMatchResult([route]), [createMockRoute()]);

    expect(content.isConnected).toBe(false);
    expect((globals[Symbol.for('wcstack.binder.pending')] as Node[] | undefined) ?? []).toEqual([]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0][0])).toMatch(/<section> inside a route contains data-wcs bindings/);
    warnSpy.mockRestore();
    router.remove();
  });
});

describe('showRouteContent — guard のリダイレクトと commit の時機（docs/seam-apps.md、router-auth）', () => {
  /** connectedCallbackPromise を外から決着させられる router の代役 */
  function routerWith(promise: Promise<void> = Promise.resolve()) {
    const router = document.createElement('wcs-router') as Router;
    Object.defineProperty(router, 'connectedCallbackPromise', { get: () => promise });
    router.replace = vi.fn().mockResolvedValue(undefined);
    router.navigate = vi.fn().mockResolvedValue(undefined);
    router.replace = vi.fn().mockResolvedValue(undefined);
    return router;
  }
  const cancelling = (path = '/login') => createMockRoute({
    guardCheck: vi.fn().mockRejectedValue(new GuardCancel('Navigation cancelled by guard.', path)),
    shouldChange: vi.fn().mockReturnValue(true),
  });
  const passing = () => createMockRoute({ guardCheck: vi.fn().mockResolvedValue(null), shouldChange: vi.fn().mockReturnValue(true) });
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('リダイレクトは初期化（connectedCallbackPromise）の後に行う — 初期化中の遷移は navigate リスナに捕まらず文書ごと読み直されるため', async () => {
    let finishInit!: () => void;
    const router = routerWith(new Promise<void>((resolve) => { finishInit = resolve; }));

    expect(await showRouteContent(router, createMatchResult([cancelling()]), [])).toBe(false);
    await settle();
    expect(router.replace).not.toHaveBeenCalled();

    finishInit();
    await settle();
    expect(router.replace).toHaveBeenCalledWith('/login');
  });

  it('初期化が失敗していてもリダイレクトを試みる（失敗はログに出る）', async () => {
    const failed = Promise.reject(new Error('init failed'));
    failed.catch(() => {});
    const router = routerWith(failed);

    await showRouteContent(router, createMatchResult([cancelling()]), []);
    await settle();

    expect(router.replace).toHaveBeenCalledWith('/login');
  });

  it(`guard 同士のリダイレクトが続くと、上限を超えたところで止めてエラーにする`, async () => {
    const { MAX_GUARD_REDIRECTS } = await import('../src/showRouteContent');
    const router = routerWith();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    for (let i = 0; i < MAX_GUARD_REDIRECTS; i++) {
      await showRouteContent(router, createMatchResult([cancelling('/b')], {}, '/a'), []);
    }
    await settle();
    expect(router.replace).toHaveBeenCalledTimes(MAX_GUARD_REDIRECTS);
    expect(errorSpy).not.toHaveBeenCalled();

    expect(await showRouteContent(router, createMatchResult([cancelling('/b')], {}, '/a'), [])).toBe(false);
    await settle();
    expect(router.replace).toHaveBeenCalledTimes(MAX_GUARD_REDIRECTS);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(errorSpy.mock.calls[0][0])).toMatch(/guard redirect loop .* \/a → \/b/);

    // 止めた後は数え直す: 次のリダイレクトはまた行う
    await showRouteContent(router, createMatchResult([cancelling('/b')], {}, '/a'), []);
    await settle();
    expect(router.replace).toHaveBeenCalledTimes(MAX_GUARD_REDIRECTS + 1);
    errorSpy.mockRestore();
  });

  it('guard 相を通った遷移で数え直す（上限は「続けて」のリダイレクトの数）', async () => {
    const { MAX_GUARD_REDIRECTS } = await import('../src/showRouteContent');
    const router = routerWith();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    for (let i = 0; i < MAX_GUARD_REDIRECTS; i++) {
      await showRouteContent(router, createMatchResult([cancelling()]), []);
    }
    expect(await showRouteContent(router, createMatchResult([passing()]), [])).toBe(true);
    await showRouteContent(router, createMatchResult([cancelling()]), []);
    await settle();

    expect(router.replace).toHaveBeenCalledTimes(MAX_GUARD_REDIRECTS + 1);
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('beforeChange は guard 相を通った後、ルートの中身を置く前に呼ぶ', async () => {
    const router = routerWith();
    const route = passing();
    const placedAtCall: boolean[] = [];
    const beforeChange = vi.fn(() => {
      placedAtCall.push((route.setParams as any).mock.calls.length > 0);
    });

    await showRouteContent(router, createMatchResult([route]), [], beforeChange);

    expect(beforeChange).toHaveBeenCalledTimes(1);
    expect(placedAtCall).toEqual([false]);
    expect(route.setParams).toHaveBeenCalled();
  });

  it('guard が拒否したら beforeChange は呼ばない', async () => {
    const router = routerWith();
    const beforeChange = vi.fn();

    await showRouteContent(router, createMatchResult([cancelling()]), [], beforeChange);

    expect(beforeChange).not.toHaveBeenCalled();
  });

  it('guard を待つ間に追い越されたら、通過しても commit も変更もせず false を返す', async () => {
    // 読み込み中に別のリンク: 後から当てると URL は後のナビゲーションのまま、前のルートが出た
    // （4.11 までは両方のルートが出た。docs/seam-apps.md、homeroom の取り込み）
    const router = routerWith();
    let pass!: () => void;
    const route = createMockRoute({
      guardCheck: vi.fn(() => new Promise<null>((resolve) => { pass = () => resolve(null); })),
      shouldChange: vi.fn().mockReturnValue(true),
    });
    const beforeChange = vi.fn();
    let overtaken = false;

    const result = showRouteContent(router, createMatchResult([route]), [], beforeChange, undefined, () => overtaken);
    await settle();
    overtaken = true;
    pass();

    expect(await result).toBe(false);
    expect(beforeChange).not.toHaveBeenCalled();
    expect(route.setParams).not.toHaveBeenCalled();
  });

  it('guard を待つ間に追い越されたら、拒否してもリダイレクトしない（利用者はもう別の場所へ向かっている）', async () => {
    const router = routerWith();
    let cancel!: () => void;
    const route = createMockRoute({
      guardCheck: vi.fn(() => new Promise<null>((_resolve, reject) => {
        cancel = () => reject(new GuardCancel('Navigation cancelled by guard.', '/login'));
      })),
      shouldChange: vi.fn().mockReturnValue(true),
    });
    let overtaken = false;

    const result = showRouteContent(router, createMatchResult([route]), [], undefined, undefined, () => overtaken);
    await settle();
    overtaken = true;
    cancel();

    expect(await result).toBe(false);
    await settle();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('showRouteContent — 引き継がれたフォールバックは失敗として報告しない', () => {
  it('フォールバックの replace() が AbortError（次のリダイレクトに引き継がれた）で終わっても console.error を出さない', async () => {
    const router = document.createElement('wcs-router') as Router;
    Object.defineProperty(router, 'connectedCallbackPromise', { get: () => Promise.resolve() });
    router.replace = vi.fn().mockRejectedValue(new DOMException('Navigation was aborted', 'AbortError'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const route = createMockRoute({
      guardCheck: vi.fn().mockRejectedValue(new GuardCancel('Navigation cancelled by guard.', '/login')),
      shouldChange: vi.fn().mockReturnValue(true),
    });

    await showRouteContent(router, createMatchResult([route]), []);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(router.replace).toHaveBeenCalledWith('/login');
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
