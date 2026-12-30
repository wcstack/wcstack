import { vi } from 'vitest';
import type { Router } from '../src/components/Router';
import './setup';

/**
 * Navigation API のあるブラウザのページを、テストの中に作る。
 *
 * `openPage()` がマークアップの <wcs-router> を本物の初期化で立ち上げ、`navigation.follow()` などが利用者の操作
 * （リンク・フォーム・戻る / 進む・読み直し）を navigate イベントとして届ける。偽物はブラウザの側だけ。テストが
 * 見るのは、ブラウザが受け取るもの（取り消し、intercept() の設定、beforeunload）と、ページに出るもの（URL、
 * outlet の中身、router の公開プロパティとイベント）— router の内部の名前には触れない。
 *
 * ブラウザに合わせてあるところ:
 * - intercept() は、取り消された後なら InvalidStateError、別のオリジンへのナビゲーションなら SecurityError を投げる
 * - intercept されたら URL と currentEntry が進んでから handler が走る
 * - どこも受けなければ文書を離れる（フラグメントの移動を除く）。その前に beforeunload が来る
 * - 取り消されたナビゲーションの finished は AbortError で拒否される
 * 合わせていないところ: 後のナビゲーションが前のものを abort しない（追い越しは navigation.exhaustive.test.ts）。
 */

export interface InterceptOptions {
  handler: () => Promise<void>;
  scroll?: string;
  focusReset?: string;
}

/** 1 回のナビゲーションが、ブラウザから見てどうなったか */
export interface Visit {
  /** preventDefault() された */
  readonly canceled: boolean;
  /** router が intercept() に渡した設定。受けていなければ null */
  readonly intercepted: InterceptOptions | null;
  /** どこも受けず、ブラウザが文書を読み込む（ページを離れる・読み直す） */
  readonly leavesPage: boolean;
  /** 離れる前の beforeunload が取り消された = ブラウザ自身の確認が出る */
  readonly browserAsks: boolean;
  /** NavigationResult.finished と同じ */
  readonly finished: Promise<void>;
}

/** 操作ごとの違い。書かなければ、ふつうのリンク */
export interface VisitInit {
  navigationType?: 'push' | 'replace' | 'reload';
  cancelable?: boolean;
  formData?: FormData | null;
  downloadRequest?: string | null;
  sourceElement?: Element | null;
}

interface Entry {
  readonly key: string;
  readonly url: string;
}

interface VisitRequest extends Omit<VisitInit, 'navigationType'> {
  navigationType: 'push' | 'replace' | 'reload' | 'traverse';
  url: string;
  key?: string;
}

const withoutFragment = (url: string): string => url.split('#')[0];

export class PageNavigation {
  private readonly listeners = new Set<(event: Event) => void>();
  private entries: Entry[] = [{ key: 'entry-0', url: location.href }];
  private index = 0;
  private keys = 0;
  /** これまでのナビゲーション（router が自分で始めたものも）と、その navigate イベント */
  readonly visits: Array<Visit & { readonly url: string; readonly navigationType: string }> = [];

  // --- ブラウザの window.navigation ---

  addEventListener(type: string, listener: (event: Event) => void): void {
    if (type === 'navigate') this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    if (type === 'navigate') this.listeners.delete(listener);
  }

  get currentEntry(): Entry | null {
    return this.entries[this.index];
  }

  navigate(url: string, options?: { history?: string }): { committed: Promise<void>; finished: Promise<void> } {
    const { finished } = this.request({
      url: new URL(url, document.baseURI).href,
      navigationType: options?.history === 'replace' ? 'replace' : 'push',
    });
    return { committed: finished, finished };
  }

  traverseTo(key: string): { committed: Promise<void>; finished: Promise<void> } {
    const { finished } = this.traverse(this.entries.findIndex((entry) => entry.key === key));
    return { committed: finished, finished };
  }

  // --- 利用者の操作 ---

  /** リンク・フォームの送信など。`url` はブラウザと同じく文書の基準 URL で解決する */
  follow(url: string, init: VisitInit = {}): Visit {
    return this.request({ navigationType: 'push', ...init, url: new URL(url, document.baseURI).href });
  }

  /** リンクを押す（書いたままの href、download、sourceElement を運ぶ） */
  followLink(link: Element): Visit {
    return this.follow(link.getAttribute('href')!, {
      sourceElement: link,
      downloadRequest: link.getAttribute('download'),
    });
  }

  /** 戻る（ブラウザによっては取り消せない: cancelable が false） */
  back(init: Pick<VisitInit, 'cancelable'> = {}): Visit {
    return this.traverse(this.index - 1, init);
  }

  reload(): Visit {
    return this.request({ navigationType: 'reload', url: location.href });
  }

  private traverse(to: number, init: Pick<VisitInit, 'cancelable'> = {}): Visit {
    const entry = this.entries[to];
    return this.request({ ...init, navigationType: 'traverse', url: entry.url, key: entry.key });
  }

  private request(request: VisitRequest): Visit {
    const { url, key, navigationType, cancelable = true } = request;
    const here = location.href;
    const samePage = withoutFragment(url) === withoutFragment(here) && navigationType !== 'reload' && !request.formData;
    const inPage = samePage && (navigationType === 'traverse' || url.includes('#'));
    const canIntercept = new URL(url).origin === location.origin;
    let intercepted: InterceptOptions | null = null;

    const event = new Event('navigate', { cancelable });
    Object.assign(event, {
      canIntercept,
      navigationType,
      hashChange: inPage && url !== here,
      destination: { url, key },
      formData: request.formData ?? null,
      downloadRequest: request.downloadRequest ?? null,
      sourceElement: request.sourceElement ?? null,
      intercept: (options: InterceptOptions) => {
        if (event.defaultPrevented) throw new DOMException('intercept() after preventDefault()', 'InvalidStateError');
        if (!canIntercept) throw new DOMException('intercept() of a cross-origin navigation', 'SecurityError');
        intercepted = options;
      },
    });
    for (const listener of [...this.listeners]) listener(event);

    const canceled = event.defaultPrevented;
    const leavesPage = !canceled && intercepted === null && !inPage && event.downloadRequest === null;
    let browserAsks = false;
    if (leavesPage) {
      const unload = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(unload);
      browserAsks = unload.defaultPrevented;
    }
    let finished: Promise<void>;
    if (canceled) {
      finished = Promise.reject(new DOMException('The navigation was canceled', 'AbortError'));
    } else if (intercepted !== null || inPage) {
      this.commit(url, navigationType, key);
      finished = (intercepted as InterceptOptions | null)?.handler() ?? Promise.resolve();
    } else {
      finished = Promise.resolve();
    }
    finished.catch(() => {}); // (待たないテストで「未処理の拒否」にしない。待つ側には届く)
    const visit = { url, navigationType, canceled, intercepted, leavesPage, browserAsks, finished };
    this.visits.push(visit);
    return visit;
  }

  private commit(url: string, navigationType: string, key?: string): void {
    if (navigationType === 'traverse') {
      this.index = this.entries.findIndex((entry) => entry.key === key);
    } else {
      if (navigationType === 'push') this.index += 1;
      this.entries = [...this.entries.slice(0, this.index), { key: `entry-${++this.keys}`, url }];
    }
    history.replaceState(null, '', url);
  }
}

/** navigate イベントが持つ sourceElement を、今のブラウザの NavigateEvent は宣言している */
class NavigateEventInterface {
  get sourceElement(): Element | null { return null; }
}

export interface RouterInit {
  basename?: string;
  /** <wcs-router> のほかの属性（`leave-confirm="…"` など） */
  attributes?: string;
  /** ルートの定義。書かなければ ROUTES */
  routes?: string;
}

const page = (path: string): string => `<wcs-route path="${path}"><h1>${path}</h1></wcs-route>`;

/** どのルートも、自分のパスを見出しに出す。どれにも当たらなければ "not found" */
export const ROUTES = [
  ...['/', '/edit', '/products', '/orders', '/list', '/login', '/search'].map(page),
  '<wcs-route fallback><h1>not found</h1></wcs-route>',
].join('');

/** ガードのあるルート。`body` はガードの関数の式、`to` は断ったときの行き先 */
export const guarded = (path: string, body: string, to = '/login'): string => `
  <wcs-route path="${path}" guard="${to}">
    <wcs-guard-handler><script type="module">export default ${body};</script></wcs-guard-handler>
    <h1>${path}</h1>
  </wcs-route>`;

/** 開いているページに <wcs-router> を足し、最初の表示まで待つ */
export async function addRouter({ basename, attributes = '', routes = ROUTES }: RouterInit = {}): Promise<Router> {
  const host = document.createElement('div');
  const base = basename === undefined ? '' : `basename="${basename}"`;
  host.innerHTML = `<wcs-router ${base} ${attributes}><template>${routes}</template></wcs-router>`;
  document.body.appendChild(host);
  const router = host.querySelector('wcs-router') as Router;
  await router.connectedCallbackPromise;
  return router;
}

/** `url` でページを開く。`beforeRouter` は、router より先に navigate を聞くページのスクリプトの場所 */
export async function openPage(
  url: string,
  init: RouterInit & { beforeRouter?: (navigation: PageNavigation) => void } = {},
): Promise<{ router: Router; navigation: PageNavigation }> {
  history.replaceState(null, '', url);
  const navigation = new PageNavigation();
  (window as any).navigation = navigation;
  (globalThis as any).NavigateEvent = NavigateEventInterface;
  // フラグメントへの移動（happy-dom の location.assign は文書を読み直しに行く）
  vi.spyOn(window.location, 'assign').mockImplementation((to) => { navigation.follow(String(to)); });
  init.beforeRouter?.(navigation);
  return { router: await addRouter(init), navigation };
}

/** ページを片づける（afterEach で呼ぶ） */
export function closePage(): void {
  document.querySelectorAll('wcs-router').forEach((router) => router.remove());
  document.body.innerHTML = '';
  delete (window as any).navigation;
  delete (globalThis as any).NavigateEvent;
  history.replaceState(null, '', '/');
}

/** router の outlet に出ている見出し */
export const shown = (router: Router): string | null =>
  (router.nextElementSibling as Element | null)?.querySelector('h1')?.textContent ?? null;

/** 今の URL（オリジンの下） */
export const currentUrl = (): string => location.pathname + location.search + location.hash;
