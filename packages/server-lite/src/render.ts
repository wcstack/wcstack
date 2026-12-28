import { drawPage, UnsupportedPageError, type Reason } from '@wcstack/state/string';
import { loadState } from './loadState';
import { prepare, type PageOptions } from './page';
import { withRequestFetch } from './requestFetch';

export interface RenderOptions extends PageOptions {
  /**
   * 描き終わるのを待つ上限（ミリ秒・既定 30,000）。`0` 以下・`NaN`・2^31−1 より大きい値は無制限（`setTimeout` は
   * それより大きい値を 1 ms に丸める）。
   */
  timeoutMs?: number;
}

export interface PageCheck {
  /** `renderToString` がこのページを描けるか */
  ok: boolean;
  /** 描けない理由のすべて。`line` / `column` は渡した HTML の中の位置（1 から。HTML の外のことなら null） */
  reasons: Reason[];
}

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

/** 描画の時間の上限 */
class Budget {
  private readonly ends: number;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly ms: number) {
    this.ends = ms > 0 && ms <= MAX_TIMEOUT_MS ? Date.now() + ms : Infinity;
  }

  /** `promise` が時間の内に終わらなければ失敗する。{@link wait} が呼ばれた後は、止めない */
  async within<T>(promise: Promise<T>): Promise<T> {
    if (this.ends === Infinity) return promise;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          this.timer = setTimeout(() => reject(new Error(
            `[@wcstack/server-lite] renderToString timed out after ${this.ms} ms: the state did not load, or its $connectedCallback did not end. ` +
            'Raise or disable the limit with the "timeoutMs" option.',
          )), this.ms);
          this.timer.unref?.();
        }),
      ]);
    } finally {
      clearTimeout(this.timer);
    }
  }

  /** 要素が始めた仕事を、残りの時間だけ待つ。使い切ったら、それ抜きで描く（`@wcstack/server` と同じ） */
  readonly wait = async (work: Promise<unknown>): Promise<boolean> => {
    clearTimeout(this.timer);
    if (this.ends === Infinity) return work.then(() => true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = await Promise.race([
      work.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), Math.max(1, this.ends - Date.now()));
      }),
    ]);
    clearTimeout(timer);
    if (!done) {
      console.warn(
        `[@wcstack/server-lite] [wcs/ssr-pending-timeout] Work an element started during the render (the request of a <wcs-fetch>) did not finish within ${this.ms} ms: ` +
        'the page is rendered without its result, which loads on the client. Raise or disable the limit with the "timeoutMs" option.',
      );
    }
    return done;
  };
}

/**
 * ページの HTML（`<body>` の中身）を描く。`@wcstack/server` の `renderToString` と同じ HTML を、DOM を作らずに書く。
 *
 * 描けないページは、ページのコードを動かす前に {@link UnsupportedPageError}（`code: "wcs/ssr-unsupported"`、
 * `reasons` に理由と場所）で断る。グローバルの `document` などを置かないので、いくつでも同時に描ける。
 */
export async function renderToString(html: string, options: RenderOptions = {}): Promise<string> {
  if ('bootstraps' in options && options.bootstraps !== undefined) {
    throw new TypeError('[@wcstack/server-lite] "bootstraps" define elements in a DOM, and there is none here: pass "elements" (fetchElements of @wcstack/fetch/server-lite, routerElements of @wcstack/router/server-lite), or use @wcstack/server.');
  }
  const { url, baseUrl, baseHref, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const origin = baseUrl ?? (url === undefined ? undefined : new URL(url).origin);
  const budget = new Budget(timeoutMs);
  const draw = async (): Promise<string> => {
    const prepared = await prepare(html, options);
    if (prepared.reasons.length > 0) throw new UnsupportedPageError(prepared.reasons);
    return drawPage(prepared.page, await loadState(prepared), {
      url: url === undefined ? null : new URL(url), base: origin, baseHref, requests: prepared.requests, wait: budget.wait,
    });
  };
  return budget.within(withRequestFetch(origin, draw));
}

/** ページを描けるかを、ページのコードを動かさずに調べる。理由は見つけた分をすべて返す（CI でページごとに呼ぶためのもの） */
export async function checkPage(html: string, options: PageOptions = {}): Promise<PageCheck> {
  const { reasons } = await prepare(html, options);
  return { ok: reasons.length === 0, reasons };
}
