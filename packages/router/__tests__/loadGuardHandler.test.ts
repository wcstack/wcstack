import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadGuardHandler } from '../src/loadGuardHandler';
import type { Router } from '../src/components/Router';
import type { Route } from '../src/components/Route';
import { IRoute } from '../src/components/types';
import { addRouter, closePage, shown } from './navigationPage';

const page = (path: string): string => `<wcs-route path="${path}"><h1>${path}</h1></wcs-route>`;
const script = (code: string): string => `<wcs-guard-handler><script type="module">${code}</script></wcs-guard-handler>`;

/** `/`・`/login` と、`handler` を中に持つ `/protected` のページを `/` で開く */
const openProtected = (handler: string, attributes = 'guard="/login"'): Promise<Router> =>
  addRouter({ routes: `${page('/')}${page('/login')}<wcs-route path="/protected" ${attributes}>${handler}<h1>/protected</h1></wcs-route>` });

/** /protected へ行き、最後に表示されたものを返す（断られたときのリダイレクトは navigate() の後に始まる） */
async function visitProtected(router: Router): Promise<string | null> {
  await router.navigate('/protected');
  await vi.waitFor(() => expect(shown(router)).not.toBe('/'));
  return shown(router);
}

describe('wcs-guard-handler', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });
  afterEach(() => {
    closePage();
    delete (globalThis as any).guardSaw;
    vi.restoreAllMocks();
  });

  it('中のスクリプトの default export がガードになり、true なら通し、false なら guard の行き先へ送ること', async () => {
    expect(await visitProtected(await openProtected(script('export default () => true;')))).toBe('/protected');
    closePage();
    expect(await visitProtected(await openProtected(script('export default async () => false;')))).toBe('/login');
  });

  it('ガードは行き先と今のパスを受け取ること', async () => {
    const router = await openProtected(script('export default (to, from) => { globalThis.guardSaw = [to, from]; return true; };'));
    await visitProtected(router);
    expect((globalThis as any).guardSaw).toEqual(['/protected', '/']);
  });

  it('<wcs-guard-handler> はページに出ず、隣の要素は出ること', async () => {
    const router = await openProtected(script('export default () => true;') + '<div class="content">Test</div>');
    await visitProtected(router);
    const outlet = router.nextElementSibling!;
    expect(outlet.querySelector('.content')?.textContent).toBe('Test');
    expect(outlet.querySelector('wcs-guard-handler, script')).toBeNull();
  });

  it('スクリプトの無い <wcs-guard-handler> は、読み込めなかったハンドラと同じく閉じる側に倒すこと', async () => {
    // （以前は guard を有効にせずルートを開けていた — バンドラがスクリプトを取り去ると守るページが見えた）
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await visitProtected(await openProtected('<wcs-guard-handler></wcs-guard-handler>'))).toBe('/login');
  });

  it('guard 属性の無いルートでも <wcs-guard-handler> があれば、最初の表示からハンドラを待って守ること', async () => {
    // （属性が無いと、読み込みを待たずに最初の表示だけ素通りしていた）
    history.replaceState(null, '', '/protected');
    const router = await openProtected(script('export default () => false;'), '');
    await vi.waitFor(() => expect(shown(router)).toBe('/'));
    expect(router.path).toBe('/');
  });

  it('default export が関数でなければ、知らせてルートを閉じること', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await visitProtected(await openProtected(script('export default "not a function";')))).toBe('/login');
    expect(String(errorSpy.mock.calls[0][0])).toContain('the <script type="module"> has no default-exported function');
  });

  it('importModuleがrejectした場合にnotifyGuardHandlerLoadFailedを呼ぶこと', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifyMock = vi.fn();
    const mockRoute: Partial<IRoute> = {
      notifyGuardHandlerLoadFailed: notifyMock,
    };

    // 構文エラーのある script を渡して importModule の data: URL 経由でも reject させる
    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    script.text = 'this is not valid JavaScript @#$%';

    loadGuardHandler(script, mockRoute as IRoute);
    await vi.waitFor(() => {
      expect(notifyMock).toHaveBeenCalled();
    });

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('URL.createObjectURL が無い環境で data: URL のみで失敗した場合にもエラー処理されること', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifyMock = vi.fn();
    const mockRoute: Partial<IRoute> = {
      notifyGuardHandlerLoadFailed: notifyMock,
    };

    // URL.createObjectURL を一時的に無効化（firstError === null 経路をテスト）
    const original = URL.createObjectURL;
    (URL as any).createObjectURL = undefined;

    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    script.text = 'this is not valid JavaScript @#$%';

    try {
      loadGuardHandler(script, mockRoute as IRoute);
      await vi.waitFor(() => {
        expect(notifyMock).toHaveBeenCalled();
      });

      expect(errorSpy).toHaveBeenCalled();
    } finally {
      (URL as any).createObjectURL = original;
      errorSpy.mockRestore();
    }
  });

  it('CSP 違反が観測された場合は nonce か blob: 許可を促すメッセージで失敗すること', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifyMock = vi.fn();
    const mockRoute: Partial<IRoute> = {
      notifyGuardHandlerLoadFailed: notifyMock,
    };

    // createObjectURL は購読開始後・import 前に呼ばれるので、ここで違反を発火させれば
    // 実ブラウザで CSP がブロックしたのと同じ順序を再現できる
    const original = URL.createObjectURL;
    (URL as any).createObjectURL = vi.fn(() => {
      const violation = new Event('securitypolicyviolation');
      (violation as any).effectiveDirective = 'script-src-elem';
      document.dispatchEvent(violation);
      return `data:application/javascript;base64,${btoa('export default {')}`;
    });

    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    script.text = 'export default {';

    try {
      loadGuardHandler(script, mockRoute as IRoute);
      await vi.waitFor(() => {
        expect(notifyMock).toHaveBeenCalled();
      });

      const error = errorSpy.mock.calls[0][1] as Error;
      expect(error.message).toMatch(/blocked by Content-Security-Policy/);
      // blob: の import は router を読み込んだ <script> の nonce を引き継ぐ（docs/csp.md §5）
      expect(error.message).toMatch(/give the page's nonce to the <script> that loads @wcstack\/router/);
      expect(error.message).toMatch(/allow blob: in script-src/);
      // blob: を経由しない逃げ道（外部ファイル）も示す
      expect(error.message).toMatch(/<wcs-guard-handler src="\.\/guard\.js">/);
    } finally {
      (URL as any).createObjectURL = original;
      errorSpy.mockRestore();
    }
  });

  it('違反が import の失敗より後に来ても（Firefox の順。次のタスクまでに届く）CSP と断定すること', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifyMock = vi.fn();
    const mockRoute: Partial<IRoute> = {
      notifyGuardHandlerLoadFailed: notifyMock,
    };

    const original = URL.createObjectURL;
    (URL as any).createObjectURL = vi.fn(() => `data:application/javascript;base64,${btoa('export default {')}`);
    // 両 import が失敗した後の待ちは、この経路で唯一の遅延なしの setTimeout。
    // そこで違反を発火させれば「失敗の後、判定の前」に届く Firefox の順を再現できる
    const timeout = globalThis.setTimeout;
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === undefined) {
        const violation = new Event('securitypolicyviolation');
        (violation as any).effectiveDirective = 'script-src-elem';
        document.dispatchEvent(violation);
      }
      return timeout(fn, ms);
    }) as typeof setTimeout);

    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    script.text = 'export default {';

    try {
      loadGuardHandler(script, mockRoute as IRoute);
      await vi.waitFor(() => {
        expect(notifyMock).toHaveBeenCalled();
      });

      const error = errorSpy.mock.calls[0][1] as Error;
      expect(error.message).toMatch(/blocked by Content-Security-Policy/);
    } finally {
      (URL as any).createObjectURL = original;
      timeoutSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('CSP 以外の失敗では CSP 断定をせず参照先のみ添えること', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifyMock = vi.fn();
    const mockRoute: Partial<IRoute> = {
      notifyGuardHandlerLoadFailed: notifyMock,
    };

    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    script.text = 'this is not valid JavaScript @#$%';

    loadGuardHandler(script, mockRoute as IRoute);
    // script-src 以外の違反は判定に使わない（誤って CSP 断定しない）
    const unrelated = new Event('securitypolicyviolation');
    (unrelated as any).effectiveDirective = 'style-src';
    document.dispatchEvent(unrelated);

    await vi.waitFor(() => {
      expect(notifyMock).toHaveBeenCalled();
    });

    const error = errorSpy.mock.calls[0][1] as Error;
    expect(error.message).toMatch(/failed to import guard script/);
    expect(error.message).not.toMatch(/blocked by Content-Security-Policy/);
    expect(error.message).toMatch(/docs\/csp\.md/);
    errorSpy.mockRestore();
  });

  // ガードは blob: URL から評価されるので、相対パスの import は解決できない。CSP は関係しないのに
  // CSP を案内していた（docs/seam-apps.md、ekiden-entry）
  it('解決できない import の失敗では、blob: が基準であることと書き方を言い、CSP を案内しないこと', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifyMock = vi.fn();
    const mockRoute: Partial<IRoute> = {
      notifyGuardHandlerLoadFailed: notifyMock,
    };

    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    // （ブラウザの文面を投げて代える: Chromium は "Failed to resolve module specifier …" と言う）
    script.text = 'throw new TypeError(\'Failed to resolve module specifier "./guards.js"\');';

    loadGuardHandler(script, mockRoute as IRoute);

    await vi.waitFor(() => {
      expect(notifyMock).toHaveBeenCalled();
    });

    const error = errorSpy.mock.calls[0][1] as Error;
    expect(error.message).toMatch(/failed to import guard script/);
    expect(error.message).toMatch(/blob: URL, against which a relative or root-relative import/);
    expect(error.message).toMatch(/new URL\("\/js\/x\.js", location\.href\)/);
    expect(error.message).not.toMatch(/docs\/csp\.md/);
    errorSpy.mockRestore();
  });

  it('default exportが関数でない場合にnotifyGuardHandlerLoadFailedを呼ぶこと', async () => {
    const notifyMock = vi.fn();
    const guardHandlerSetter = vi.fn();
    const mockRoute: Partial<IRoute> = {
      notifyGuardHandlerLoadFailed: notifyMock,
    };
    Object.defineProperty(mockRoute, 'guardHandler', {
      set: guardHandlerSetter,
    });

    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    script.text = 'export default "not a function";';

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    loadGuardHandler(script, mockRoute as IRoute);
    await vi.waitFor(() => {
      expect(notifyMock).toHaveBeenCalled();
    });

    expect(guardHandlerSetter).not.toHaveBeenCalled();
    // 黙ってリダイレクトに倒さず、理由を知らせる
    expect(String(errorSpy.mock.calls[0]?.[0])).toMatch(/no default-exported function/);
    errorSpy.mockRestore();
  });

  // the data: URL fallback (where the Blob URL import fails, as here in happy-dom) turned the bytes into a string by
  // spreading them all into one call: past the engine's argument limit it threw a RangeError (docs/es20xx-adoption-study.md §2.4)
  it('大きなガードスクリプト（1 MB を超える）も data: URL の経路で読み込めること（引数の上限で RangeError にならない）', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifyMock = vi.fn();
    const route: Partial<IRoute> = { notifyGuardHandlerLoadFailed: notifyMock };
    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    // multibyte text too: the bytes, not the characters, are what is encoded
    script.text = `// ${'あx'.repeat(400_000)}\nexport default function() { return "loaded"; }`;

    loadGuardHandler(script, route as IRoute);

    await vi.waitFor(() => {
      expect(typeof (route as any).guardHandler === 'function' || notifyMock.mock.calls.length > 0).toBe(true);
    });
    expect(notifyMock).not.toHaveBeenCalled();
    expect((route as any).guardHandler()).toBe('loaded');
    errorSpy.mockRestore();
  });

  it('uuid が未設定の partial route mock でも loadGuardHandler が動作すること', async () => {
    // partial mock では uuid undefined だが、フォールバックの空文字列で動作する
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const notifyMock = vi.fn();
    const mockRoute: Partial<IRoute> = {
      notifyGuardHandlerLoadFailed: notifyMock,
    };

    const script = document.createElement('script');
    script.setAttribute('type', 'module');
    script.text = 'export default function() { return true; }';

    loadGuardHandler(script, mockRoute as IRoute);

    // 正常に import 完了するのを待つ。handler が取得できれば guardHandler に
    // 代入されるが、mockRoute に setter が無いと通常代入される（throw しない）。
    await vi.waitFor(() => {
      expect((mockRoute as any).guardHandler !== undefined || notifyMock.mock.calls.length > 0).toBe(true);
    });

    errorSpy.mockRestore();
  });

  describe('src（外部ファイルのガード、#1003）', () => {
    const RESOLVER = Symbol.for('wcstack.ssr.resolveModule');
    const dataUrl = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;

    async function parseRoute(handler: string): Promise<Route> {
      const router = await openProtected(handler);
      return router.routeChildNodes[2] as Route;
    }
    const loaded = (route: Route) => vi.waitFor(() => { expect(() => route.guardHandler).not.toThrow(); });

    afterEach(() => {
      delete (globalThis as any)[RESOLVER];
    });

    it('src のモジュールの default export がガードになること', async () => {
      const route = await parseRoute(`<wcs-guard-handler src="${dataUrl('export default (to) => to === "/protected"')}"></wcs-guard-handler>`);
      await loaded(route);
      expect(await (route.guardHandler as any)('/protected', '/')).toBe(true);
      expect(await (route.guardHandler as any)('/other', '/')).toBe(false);
    });

    it('src とスクリプトの両方があれば src を使うこと', async () => {
      const route = await parseRoute(`<wcs-guard-handler src="${dataUrl('export default () => "/from-src"')}"><script type="module">export default () => "/inline";</script></wcs-guard-handler>`);
      await loaded(route);
      expect((route.guardHandler as any)()).toBe('/from-src');
    });

    it('相対の src は文書の基準 URL で解決し、サーバーではレンダラーのリゾルバーが当てたモジュールを読むこと', async () => {
      const asked: string[] = [];
      (globalThis as any)[RESOLVER] = (url: string) => {
        asked.push(url);
        return dataUrl('export default () => "/resolved"');
      };
      const route = await parseRoute('<wcs-guard-handler src="./guards/a.js"></wcs-guard-handler>');
      await loaded(route);
      expect(asked).toEqual([new URL('./guards/a.js', document.baseURI).href]);
      expect((route.guardHandler as any)()).toBe('/resolved');
    });

    it('読み込めない src は、ファイル名を挙げて報告し、ルートを閉じること', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const bad = dataUrl('export default {');
      const route = await parseRoute(`<wcs-guard-handler src="${bad}"></wcs-guard-handler>`);
      await vi.waitFor(() => { expect(errorSpy).toHaveBeenCalled(); });
      const error = errorSpy.mock.calls[0][1] as Error;
      expect(error.message).toContain(`failed to import "${bad}"`);
      expect(error.cause).toBeDefined();
      await expect(route.guardCheck({ path: '/protected', lastPath: '/', params: {}, typedParams: {} } as any)).rejects.toThrow(/guard handler failed to load/);
    });

    it('Error でない値で失敗した src も報告すること', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      await parseRoute(`<wcs-guard-handler src="${dataUrl('throw "plain"; export default 1')}"></wcs-guard-handler>`);
      await vi.waitFor(() => { expect(errorSpy).toHaveBeenCalled(); });
      expect((errorSpy.mock.calls[0][1] as Error).message).toContain('plain');
    });

    it('default export が関数でない src は、ファイル名を挙げて知らせること', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const url = dataUrl('export const guard = 1');
      await parseRoute(`<wcs-guard-handler src="${url}"></wcs-guard-handler>`);
      await vi.waitFor(() => { expect(errorSpy).toHaveBeenCalled(); });
      expect(errorSpy.mock.calls[0][0]).toContain(`"${url}" has no default-exported function`);
    });

    it('空の src は無いのと同じで、中のスクリプトを使うこと', async () => {
      const route = await parseRoute('<wcs-guard-handler src=""><script type="module">export default () => "/inline";</script></wcs-guard-handler>');
      await loaded(route);
      expect((route.guardHandler as any)()).toBe('/inline');
    });
  });
});
