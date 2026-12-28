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

/** `ms` を過ぎたら、`message` で失敗する */
async function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  if (!(ms > 0 && ms <= MAX_TIMEOUT_MS)) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * ページの HTML（`<body>` の中身）を描く。`@wcstack/server` の `renderToString` と同じ HTML を、DOM を作らずに書く。
 *
 * 描けないページは、ページのコードを動かす前に {@link UnsupportedPageError}（`code: "wcs/ssr-unsupported"`、
 * `reasons` に理由と場所）で断る。グローバルの `document` などを置かないので、いくつでも同時に描ける。
 */
export async function renderToString(html: string, options: RenderOptions = {}): Promise<string> {
  if ('bootstraps' in options && options.bootstraps !== undefined) {
    throw new TypeError('[@wcstack/server-lite] "bootstraps" define elements in a DOM, and there is none here: use @wcstack/server for a page whose elements run on the server.');
  }
  const { url, baseUrl, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const origin = baseUrl ?? (url === undefined ? undefined : new URL(url).origin);
  const draw = async (): Promise<string> => {
    const prepared = await prepare(html, options);
    if (prepared.reasons.length > 0) throw new UnsupportedPageError(prepared.reasons);
    return drawPage(prepared.page, await loadState(prepared));
  };
  return within(
    withRequestFetch(origin, draw), timeoutMs,
    `[@wcstack/server-lite] renderToString timed out after ${timeoutMs} ms: the state did not load, or its $connectedCallback did not end. ` +
    'Raise or disable the limit with the "timeoutMs" option.',
  );
}

/** ページを描けるかを、ページのコードを動かさずに調べる。理由は見つけた分をすべて返す（CI でページごとに呼ぶためのもの） */
export async function checkPage(html: string, options: PageOptions = {}): Promise<PageCheck> {
  const { reasons } = await prepare(html, options);
  return { ok: reasons.length === 0, reasons };
}
