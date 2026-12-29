import { drawPage, type CompiledPage, type VolumeState } from '@wcstack/state/string';
import { Budget, DEFAULT_TIMEOUT_MS } from './budget';
import { withRequestFetch } from './requestFetch';

/** どの描き方にも共通の、リクエストのこと */
export interface RequestOptions {
  /** このリクエストの完全 URL（例: "http://localhost:3000/products/1"） */
  url?: string;
  /** 相対 URL を解決するベース URL（例: "http://localhost:3001"）。省略時は `url` の origin */
  baseUrl?: string;
  /** ページの `<base href>` */
  baseHref?: string;
  /**
   * 描き終わるのを待つ上限（ミリ秒・既定 30,000）。`0` 以下・`NaN`・2^31−1 より大きい値は無制限（`setTimeout` は
   * それより大きい値を 1 ms に丸める）。
   */
  timeoutMs?: number;
}

/** 描くもの: ページと、この描画だけの状態 */
export interface Drawing {
  page: CompiledPage;
  requests: unknown[];
  state: Record<string, any>;
  volumes: VolumeState[];
}

/** `prepare` が用意したものを、時間の上限と、リクエストの origin へ向けた `fetch` の中で描く */
export function draw({ url, baseUrl, baseHref, timeoutMs = DEFAULT_TIMEOUT_MS }: RequestOptions, prepare: () => Promise<Drawing>): Promise<string> {
  const origin = baseUrl ?? (url === undefined ? undefined : new URL(url).origin);
  const budget = new Budget(timeoutMs);
  return budget.within(withRequestFetch(origin, async () => {
    const { page, state, requests, volumes } = await prepare();
    return drawPage(page, state, { url: url === undefined ? null : new URL(url), base: origin, baseHref, requests, volumes, wait: budget.wait });
  }));
}
