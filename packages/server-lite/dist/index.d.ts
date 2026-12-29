import { StringElements, Reason } from '@wcstack/state/string';
export { Reason, StringElements, UnsupportedPageError } from '@wcstack/state/string';

/** どの描き方にも共通の、リクエストのこと */
interface RequestOptions {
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

interface RenderOptions extends PageOptions, Pick<RequestOptions, 'timeoutMs'> {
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

interface CompileOptions {
    /**
     * `<wcs-state src>` に書いた文字列ごとの、状態のオブジェクト（そのファイルが `export default` するもの）。
     * 描画ごとに写しを使うので、渡したものは変わらない
     */
    states?: Record<string, object>;
    /** サーバーで描く要素のパッケージ（`renderToString` と同じ） */
    elements?: readonly StringElements[];
}
/** 先に読んでおいたページ */
interface Page {
    /** `data` は、ページに空で書いた `<script type="application/json" id="…">` の id ごとの値 */
    render(data?: Record<string, unknown>, options?: RequestOptions): Promise<string>;
    /** `JSON.stringify(page)` で保存するもの。`@wcstack/server-lite/compiled` の `revive` が読む */
    toJSON(): SavedPage;
}
/** 保存したページ。`root` の形は公開の約束ではなく、同じ版（major.minor）の `revive` だけが読む */
interface SavedPage {
    release: string;
    root: unknown;
}

/**
 * ページの HTML（`<body>` の中身）を 1 度だけ読み、リクエストごとにはデータだけを渡して描くページを作る。
 *
 * 出す HTML は、同じデータを書いたページを `renderToString` に渡したときと同じ。描けないページは、ここで
 * `UnsupportedPageError` になる（`<wcs-router>` のページは、ルートが決まる `render` で）。
 */
declare function compile(html: string, options?: CompileOptions): Page;

declare const VERSION: string;

export { VERSION, checkPage, compile, renderToString };
export type { CompileOptions, Page, PageCheck, PageOptions, RenderOptions, RequestOptions, SavedPage };
