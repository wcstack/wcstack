import { StringElements, Reason } from '@wcstack/state/string';
export { Reason, StringElements, UnsupportedPageError } from '@wcstack/state/string';

/** `renderToString` と `checkPage` が共に読むもの */
interface PageOptions {
    /** 相対 URL を解決するベース URL（例: "http://localhost:3001"）。省略時は `url` の origin */
    baseUrl?: string;
    /** このリクエストの完全 URL（例: "http://localhost:3000/products/1"） */
    url?: string;
    /** 相対の `<wcs-state src>` を解決する、ページの `<base href>`。`url` 指定時の既定は "/" */
    baseHref?: string;
    /**
     * `<wcs-state src>` のモジュールを読むローカルのファイル。ページが名指す URL（絶対 URL にしたもの）を受け取り、
     * ファイルのパスか `file:` URL を返す（例: `(url) => join(publicDir, url.pathname)`）。
     */
    resolveModule?: (url: URL) => string | URL | null | undefined;
    /**
     * サーバーで描く要素のパッケージ（`@wcstack/fetch/server-lite` の `fetchElements`、`@wcstack/router/server-lite` の
     * `routerElements`）。渡さないパッケージのタグは、書いてあるまま出す（クライアントで動く）
     */
    elements?: readonly StringElements[];
}

interface RenderOptions extends PageOptions {
    /**
     * 描き終わるのを待つ上限（ミリ秒・既定 30,000）。`0` 以下・`NaN`・2^31−1 より大きい値は無制限（`setTimeout` は
     * それより大きい値を 1 ms に丸める）。
     */
    timeoutMs?: number;
}
interface PageCheck {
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
declare function renderToString(html: string, options?: RenderOptions): Promise<string>;
/** ページを描けるかを、ページのコードを動かさずに調べる。理由は見つけた分をすべて返す（CI でページごとに呼ぶためのもの） */
declare function checkPage(html: string, options?: PageOptions): Promise<PageCheck>;

declare const VERSION: string;

export { VERSION, checkPage, renderToString };
export type { PageCheck, PageOptions, RenderOptions };
