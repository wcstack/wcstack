import { StringElements } from '@wcstack/state/string';
export { UnsupportedPageError } from '@wcstack/state/string';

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
 * 保存したページ（`JSON.stringify(compile(html, …))` を読み直したもの）を、もう 1 度描けるようにする。HTML の解析器も、
 * コードの解析器も読み込まない。`html:` の束縛は描くときに HTML を解析するので、そのあるページは断る。
 */
declare function revive(saved: SavedPage, options?: CompileOptions): Page;

export { revive };
export type { CompileOptions, Page, RequestOptions, SavedPage };
