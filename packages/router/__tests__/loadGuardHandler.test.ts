import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parse } from '../src/parse';
import { loadGuardHandler } from '../src/loadGuardHandler';
import { Router } from '../src/components/Router';
import { Route } from '../src/components/Route';
import { IRoute } from '../src/components/types';
import './setup';

describe('wcs-guard-handler', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('wcs-guard-handler内のscriptからguardHandlerが設定されること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/protected" guard="/login">
        <wcs-guard-handler>
          <script type="module">
            export default function(toPath, fromPath) {
              return true;
            }
          </script>
        </wcs-guard-handler>
        <span>Protected Content</span>
      </wcs-route>
    `;
    (router as any)._template = template;

    await parse(router);

    const route = router.routeChildNodes[0] as Route;
    // guardHandlerのPromise解決を待つ
    await vi.waitFor(() => {
      expect(() => route.guardHandler).not.toThrow();
    });

    expect(route.guardHandler).toBeDefined();
    expect(typeof route.guardHandler).toBe('function');
  });

  it('guardHandlerがtoPathとfromPathを受け取ること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/dashboard" guard="/">
        <wcs-guard-handler>
          <script type="module">
            export default async function(toPath, fromPath) {
              return toPath === '/dashboard';
            }
          </script>
        </wcs-guard-handler>
      </wcs-route>
    `;
    (router as any)._template = template;

    await parse(router);

    const route = router.routeChildNodes[0] as Route;
    await vi.waitFor(() => {
      expect(() => route.guardHandler).not.toThrow();
    });

    const result = await route.guardHandler('/dashboard', '/');
    expect(result).toBe(true);
  });

  it('wcs-guard-handlerがフラグメントに含まれないこと', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/test" guard="/">
        <wcs-guard-handler>
          <script type="module">
            export default function() { return true; }
          </script>
        </wcs-guard-handler>
        <div class="content">Test</div>
      </wcs-route>
    `;
    (router as any)._template = template;

    const result = await parse(router);

    // wcs-guard-handlerはDOMに残らない
    const guardHandlerEl = result.querySelector('wcs-guard-handler');
    expect(guardHandlerEl).toBeNull();
  });

  it('wcs-guard-handlerの兄弟要素は正常にパースされること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/page" guard="/login">
        <wcs-guard-handler>
          <script type="module">
            export default function() { return false; }
          </script>
        </wcs-guard-handler>
        <div class="page-content">Page</div>
      </wcs-route>
    `;
    (router as any)._template = template;

    await parse(router);

    const route = router.routeChildNodes[0] as Route;
    // childNodeArrayにwcs-guard-handlerが含まれていないこと
    const hasGuardHandler = route.childNodeArray.some(
      node => node.nodeType === Node.ELEMENT_NODE &&
              (node as HTMLElement).tagName?.toLowerCase() === 'wcs-guard-handler'
    );
    expect(hasGuardHandler).toBe(false);
  });

  it('scriptタグがない場合、guardHandlerが設定されないこと', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/test" guard="/">
        <wcs-guard-handler></wcs-guard-handler>
      </wcs-route>
    `;
    (router as any)._template = template;

    await parse(router);

    const route = router.routeChildNodes[0] as Route;
    // scriptタグが無い場合は loadGuardHandler 自体が呼ばれず非同期処理も発生しない。
    // guardHandlerが設定されていないのでエラーになる
    expect(() => route.guardHandler).toThrow();
  });

  it('guardCheckでwcs-guard-handlerから設定されたハンドラが使われること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/secure" guard="/home">
        <wcs-guard-handler>
          <script type="module">
            export default function() { return false; }
          </script>
        </wcs-guard-handler>
      </wcs-route>
    `;
    (router as any)._template = template;

    await parse(router);

    const route = router.routeChildNodes[0] as Route;
    // ハンドラのロードを待つ
    await vi.waitFor(() => {
      expect(() => route.guardHandler).not.toThrow();
    });

    // guardCheckがGuardCancelをthrowすること
    await expect(
      route.guardCheck({ path: '/secure', routes: [], params: {}, typedParams: {}, lastPath: '/' })
    ).rejects.toThrow('Navigation cancelled by guard.');
  });

  it('guard 属性の無いルートでも <wcs-guard-handler> があれば guard を有効にし、最初の guard 相からハンドラを待つ', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);
    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/members">
        <wcs-guard-handler>
          <script type="module">
            export default () => false;
          </script>
        </wcs-guard-handler>
      </wcs-route>
      <wcs-route path="/open">
        <wcs-guard-handler></wcs-guard-handler>
      </wcs-route>
    `;
    (router as any)._template = template;

    await parse(router);

    const [members, open] = router.routeChildNodes as Route[];
    expect(members.hasGuard).toBe(true);
    // ハンドラの読み込みを待たずに呼んでも、通さずに待つ（属性が無いと最初の表示だけ素通りしていた）
    await expect(
      members.guardCheck({ path: '/members', routes: [], params: {}, typedParams: {}, lastPath: '' })
    ).rejects.toMatchObject({ fallbackPath: '/' });
    // script の無い <wcs-guard-handler> は、読み込めなかったハンドラと同じく閉じる側に倒す: 待たずにリダイレクト
    // （以前は guard を有効にせずルートを開けていた — バンドラがスクリプトを取り去ると守るページが見えた）
    expect(open.hasGuard).toBe(true);
    await expect(
      open.guardCheck({ path: '/open', routes: [], params: {}, typedParams: {}, lastPath: '' })
    ).rejects.toMatchObject({ fallbackPath: '/' });
  });

  it('default exportが関数でない場合、guardHandlerが設定されないこと', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/test" guard="/">
        <wcs-guard-handler>
          <script type="module">
            export default "not a function";
          </script>
        </wcs-guard-handler>
      </wcs-route>
    `;
    (router as any)._template = template;

    await parse(router);

    const route = router.routeChildNodes[0] as Route;
    // 関数でない default export の場合、loadGuardHandler は notifyGuardHandlerLoadFailed を
    // 呼んで pending を解除する。guardHandler は未設定のままになることを待つ。
    await vi.waitFor(() => {
      expect((route as any)._core._guardHandlerLoadFailed).toBe(true);
    });
    expect(() => route.guardHandler).toThrow();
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

  it('uuid が設定された route で loadGuardHandler が正常に動作すること（sourceURL 識別子付き）', async () => {
    // sourceURL 自体は devtools 用で副作用無しのため、route.uuid 経路が
    // 正常実行されることのみを確認する。
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-route path="/with-uuid" guard="/">
        <wcs-guard-handler>
          <script type="module">
            export default function() { return true; }
          </script>
        </wcs-guard-handler>
      </wcs-route>
    `;
    (router as any)._template = template;

    await parse(router);
    const route = router.routeChildNodes[0] as Route;
    // uuid は constructor で常に設定される
    expect(route.uuid).toBeTruthy();
    await vi.waitFor(() => {
      expect(() => route.guardHandler).not.toThrow();
    });
    expect(typeof route.guardHandler).toBe('function');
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

  it('ルートの外にあるwcs-guard-handlerは無視されること', async () => {
    const router = document.createElement('wcs-router') as Router;
    document.body.appendChild(router);

    const template = document.createElement('template');
    template.innerHTML = `
      <wcs-guard-handler>
        <script type="module">
          export default function() { return true; }
        </script>
      </wcs-guard-handler>
      <wcs-route path="/test">
        <span>Content</span>
      </wcs-route>
    `;
    (router as any)._template = template;

    // エラーなくパースが完了すること
    const result = await parse(router);
    expect(result).toBeInstanceOf(DocumentFragment);

    // wcs-guard-handlerはDOMに残らない
    const guardHandlerEl = result.querySelector('wcs-guard-handler');
    expect(guardHandlerEl).toBeNull();
  });

  describe('src（外部ファイルのガード、#1003）', () => {
    const RESOLVER = Symbol.for('wcstack.ssr.resolveModule');
    const dataUrl = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;

    async function parseRoute(handler: string): Promise<Route> {
      const router = document.createElement('wcs-router') as Router;
      document.body.appendChild(router);
      const template = document.createElement('template');
      template.innerHTML = `<wcs-route path="/protected" guard="/login">${handler}</wcs-route>`;
      (router as any)._template = template;
      await parse(router);
      return router.routeChildNodes[0] as Route;
    }
    const loaded = (route: Route) => vi.waitFor(() => { expect(() => route.guardHandler).not.toThrow(); });

    afterEach(() => {
      delete (globalThis as any)[RESOLVER];
      vi.restoreAllMocks();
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
