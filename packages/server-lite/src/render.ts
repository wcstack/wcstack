import { UnsupportedPageError, type Reason } from '@wcstack/state/string';
import { draw, type RequestOptions } from './draw';
import { loadStates } from './loadState';
import { prepare, type PageOptions } from './page';

export interface RenderOptions extends PageOptions, Pick<RequestOptions, 'timeoutMs'> {}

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
  return draw(options, async () => {
    const { page, requests, reasons, ...sources } = await prepare(html, options);
    if (reasons.length > 0) throw new UnsupportedPageError(reasons);
    return { page, requests, ...(await loadStates(sources, options.url)) };
  });
}

/** ページを描けるかを、ページのコードを動かさずに調べる。理由は見つけた分をすべて返す（CI でページごとに呼ぶためのもの） */
export async function checkPage(html: string, options: PageOptions = {}): Promise<PageCheck> {
  const { reasons } = await prepare(html, options);
  return { ok: reasons.length === 0, reasons };
}
