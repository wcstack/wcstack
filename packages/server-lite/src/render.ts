import { drawPage, UnsupportedPageError, type Reason } from '@wcstack/state/string';
import { Budget, DEFAULT_TIMEOUT_MS } from './budget';
import { loadStates } from './loadState';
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
    const { state, volumes } = await loadStates(prepared, url);
    return drawPage(prepared.page, state, {
      url: url === undefined ? null : new URL(url), base: origin, baseHref, requests: prepared.requests, volumes, wait: budget.wait,
    });
  };
  return budget.within(withRequestFetch(origin, draw));
}

/** ページを描けるかを、ページのコードを動かさずに調べる。理由は見つけた分をすべて返す（CI でページごとに呼ぶためのもの） */
export async function checkPage(html: string, options: PageOptions = {}): Promise<PageCheck> {
  const { reasons } = await prepare(html, options);
  return { ok: reasons.length === 0, reasons };
}
