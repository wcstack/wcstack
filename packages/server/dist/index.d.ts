import { Reason, StringElements } from '@wcstack/state/string';
export { Reason, StringElements } from '@wcstack/state/string';

declare const GLOBALS_KEYS: string[];
/**
 * `installGlobals` に渡せる window。happy-dom のもの（どの版でも）でも `@wcstack/happy-dom` のものでもよい —
 * 読むのは {@link GLOBALS_KEYS} の値だけ。Window のクラスで書くと、非公開のメンバーがあるので、描画に使う
 * 版のものしか受け付けない型になる。
 */
interface GlobalsWindow {
    readonly window: unknown;
    readonly document: unknown;
    readonly customElements: unknown;
}
declare function installGlobals(window: GlobalsWindow): () => void;
/**
 * `"/"` で始まる URL を `baseUrl` で解決させる。`URL` のコンストラクタ（`new URL("/x")`）と `fetch("/x")` の
 * 両方 — `URL` を差し替えるだけでは、それを内部で使う Node の fetch（undici）にしか効かず、Bun と Deno の
 * fetch は相対 URL で失敗していた（#850）。fetch は文字列の URL だけを解決して渡す（`URL` と `Request` は
 * そのまま）。
 */
declare function installBaseUrl(baseUrl: string): () => void;
/**
 * 同期の bootstrap 関数、または非同期ローダー。
 * `HTMLElement` を継承するクラスはモジュール評価時にグローバルの `HTMLElement` を
 * 参照するため、純 Node 環境ではトップレベル import できないパッケージがある。
 * その場合は `async () => (await import('@wcstack/router')).bootstrapRouter()` の
 * ように非同期ローダーを渡す — 呼び出しは installGlobals の後なので、モジュール
 * 評価時にはグローバルが揃っている（docs/ssr-router-design.md §3.1）。
 */
type BootstrapFunction = () => void | Promise<void>;
/** `renderer: "auto"` が、ページをどちらで描いたか */
interface RenderDecision {
    /** `"string"`: DOM を作らずに描いた。`"dom"`: happy-dom で描く */
    renderer: 'string' | 'dom';
    /** happy-dom で描く理由（`"string"` なら空）。`line` / `column` は渡した HTML の中の位置（HTML の外のことなら null） */
    reasons: Reason[];
}
interface RenderOptions {
    /** 相対 URL を解決するベース URL (例: "http://localhost:3001")。省略時は `url` の origin */
    baseUrl?: string;
    /** bootstrap 関数の配列。省略時は @wcstack/state を自動ロード */
    bootstraps?: BootstrapFunction[];
    /**
     * このリクエストの完全 URL (例: "http://localhost:3000/products/1")。
     * `window.location` / `document.baseURI` に反映される。ルーティングする
     * コンポーネント（@wcstack/router 等）のサーバーレンダリングに必要
     * （docs/ssr-router-design.md §3.1）。
     */
    url?: string;
    /**
     * `<head>` へ注入する `<base href>` の値。`url` 指定時の既定は "/"。
     * ブラウザで `<base>` を置く SPA と同じ条件をサーバー内に再現する
     * （深い URL でも、相対 URL と router の basename はここから決まる）。サブパス配備では明示する。
     */
    baseHref?: string;
    /**
     * ページが ready になるのを待つ上限（ミリ秒・既定 30,000）。
     *
     * **無効（無制限）になる値**: `0` 以下・`NaN`・`2,147,483,647`（2^31−1）より大きい値
     * （`Infinity` を含む）。上限を外したいときは `0` を渡すのが正規の書き方。
     * 大きすぎる値を無制限に倒しているのは Node の都合で、`setTimeout` は 2^31−1 を超える
     * delay（`Infinity` も）を **1 ms に丸める** — 「上限を上げたつもり」が即時タイムアウトに
     * 反転するため（実測: `Infinity` で 13 ms で reject）。
     *
     * **プロセス毒性の防波堤**（サイクル 4 の指摘 3）。`renderToString` は `globalThis` を
     * 差し替えるため `renderMutex` で直列化しており、解放は `finally` にある。1 ページの
     * 不具合で `waitForReady` が永久 pending になると `finally` に到達せず、**以後そのプロセスの
     * 健全なページまで永久に返らなくなる**（実測済み）。上限を超えたら reject して `finally` へ
     * 抜け、mutex を必ず解放する。既定は十分長く取ってあり、正常なページは触れない。
     *
     * 実時間の最悪値は `timeoutMs + CLEANUP_MIN_TIMEOUT_MS`。ready 待ちと `finally` の
     * 後始末（バインディング構築の drain）は**同じ予算を共有**し、後始末は残り時間、
     * 残っていなければ最低 {@link CLEANUP_MIN_TIMEOUT_MS} だけ待つ（0 にすると
     * 「上限なし」と同義になり mutex が漏れるため）。`0`（無制限）では後始末も無制限。
     */
    timeoutMs?: number;
    /**
     * `<wcs-state src>` のモジュールを読むローカルのファイル。ページが名指す URL（`baseUrl` / `url` で解決した
     * 絶対 URL）を受け取り、ファイルのパスか `file:` URL を返す（例: `(url) => join(publicDir, url.pathname)`）。
     * Node のモジュールローダは `file:` と `data:` しか読まないので、これが無いと `src` の状態は
     * サーバーで描けない — 厳しい CSP の下で文書が勧める形なのに（docs/seam-apps.md、ssr-news。著者の決定は
     * docs/v4-direction-2026-10.md §5.1）。`null` / `undefined` を返した URL と、この選択肢の無い描画は、
     * 理由を言う例外で状態の初期化を失敗させる。モジュールは描画ごとに評価し直す（inline の状態と同じく、状態の
     * オブジェクトをリクエストの間で共有しない）。`.js` / `.mjs` は import せずに評価するので、描画の後に残らない
     * （lite/stateModule.ts、#876）。ほかの形式（`.ts` など）は import する。`.json` の `src` は従来どおり fetch で読む。
     */
    resolveModule?: (url: URL) => string | URL | null | undefined;
    /**
     * `true` のとき、この描画は mutex を待たず、ほかの描画と同時に進む。API を待つページを多く返すサーバーでは、
     * 待つ間にほかの描画を進められる。描画が置くもの — `GLOBALS_KEYS` の 17 個、`baseUrl` で解決する `URL` と
     * `fetch`、inline の状態を読ませる `Blob` と `URL.createObjectURL` / `revokeObjectURL`、状態のモジュールを読む
     * 2 つの口（ssr-snapshot プロトコル）— は、プロセスに一度だけ置くアクセサが、いまの描画の値を返す
     * （`AsyncLocalStorage`。描画の中で始まった Promise やタイマーの続きにも、その描画の値が見える）。描画の外の
     * コードには、プロセスのもとの値が見える。
     * - 一度でも使うと、以後そのプロセスの描画はすべてこのアクセサを通る。`concurrent` の無い描画は、mutex で
     *   互いに順番を待つ。アクセサを置くのは最初の `concurrent` の描画で、そのときだけ、進んでいる
     *   `concurrent` の無い描画が終わるのを待つ（グローバルを差し替えている最中に置かない）。
     * - `@wcstack/state` の設定は、ssr アドオンが描画の `document` ごとに持つ（packages/state/src/ssr/config.ts）。
     *   `/core` でそのアドオンを入れないときと、ほかのパッケージの設定は、モジュールに 1 つで、bootstrap のたびに
     *   書き換わる。同時に描くページには同じものを渡すこと。
     * - Node のもの（タイマー、`crypto` など）は、今と同じく、どの描画にも同じものが見える。
     */
    concurrent?: boolean;
    /**
     * - `"dom"`（既定）: happy-dom で描く。
     * - `"auto"`: DOM が要らないページは、DOM を作らずに描く（`@wcstack/server-lite` と同じ描き方で、同じ HTML）。ほかは
     *   happy-dom で描き、その理由を {@link RenderOptions.onDecision} に渡す。`bootstraps` を渡したページは、いつも happy-dom。
     *
     * 描き方は、ページのコードが動き出す前に決まる。状態のモジュールを評価する間に DOM の名前（`document` など）が
     * 読まれたら、happy-dom で描き直す（モジュールは 2 度評価される）。`$connectedCallback` や要素の仕事が始まった後に
     * 読まれたら、その仕事を 2 度しないよう、`renderer: "dom"` を案内するエラーになる。
     */
    renderer?: 'dom' | 'auto';
    /**
     * サーバーで動かす要素のパッケージ: `@wcstack/fetch/server-lite` の `fetchElements`、`@wcstack/router/server-lite` の
     * `routerElements`。どちらの描き方でも使う — happy-dom では、`bootstraps`（省略時は @wcstack/state）の後に、
     * それぞれのパッケージの bootstrap を呼ぶ。
     */
    elements?: readonly StringElements[];
    /** `renderer: "auto"` のとき、描き方が決まるたびに 1 回呼ばれる（どのページが、なぜ happy-dom で描かれるかを記録するため） */
    onDecision?: (decision: RenderDecision) => void;
}
interface WaitForReadyOptions {
    /**
     * 安定化ループの上限。`$connectedCallback` が動的に追加した要素を拾うため、
     * 新しい要素が見つからなくなるまで走査を繰り返す（既定 10）。
     */
    maxIterations?: number;
}
/**
 * `root`（document / ShadowRoot）配下のカスタム要素が readiness プロトコルに従って
 * 初期化を終えるまで待つ。renderToString がシリアライズ前に行う待機と同じ手順で、
 * `@wcstack/testing` の `mount()` もこれを呼ぶ（docs/app-testing-and-typescript-impl-plan.md D11）。
 *
 * 1. `static hasConnectedCallbackPromise = true` を持つ全要素の `connectedCallbackPromise`
 *    を待つ。待っている間に追加された要素も拾う（安定化ループ）。
 *    `<wcs-router>` の初期ルート適用・`<wcs-state>` の状態ロードはここで完了する。
 * 2. `static getBindingsReady(root)` を持つクラス（`<wcs-state>`）の、この root に対する
 *    バインディング構築完了を待つ。Promise の取得はループの後 — 実体は各要素の
 *    connectedCallback 内・最初の await より後に登録されるため、先に掴むと「まだ
 *    登録前」の即時解決 Promise を取り逃す。
 *
 * バインディング初期化の失敗は reject として伝わる（state v1.26+）。
 */
declare function waitForReady(root: ParentNode & Node, options?: WaitForReadyOptions): Promise<void>;
/**
 * HTML 文字列を SSR レンダリングして返す。
 *
 * ## 入力 HTML のルール
 * - `<body>` の中身だけを渡す（`<html>`, `<head>`, `<body>` タグは含めない）
 * - `<script>` / `<link>` による外部リソース読み込みは実行されない
 *   → 必要なパッケージは `options.bootstraps` で明示的に渡す
 *
 * ## SSR でできること
 *
 * ### 状態の初期化とデータ取得
 * - `<wcs-state>` の状態ロード（json 属性, src 属性 — `resolveModule` でローカルのファイルへ写す —, inline `<script type="module">`）
 * - `$connectedCallback` でのサーバーサイド fetch（API 呼び出し、DB 問い合わせ等）
 *
 * ```html
 * <!-- JSON 直接指定 -->
 * <wcs-state enable-ssr json='{"title":"Hello"}'></wcs-state>
 *
 * <!-- $connectedCallback で API からデータ取得 -->
 * <!-- $connectedCallback は状態オブジェクトのメソッドとして定義し、this が state proxy -->
 * <wcs-state enable-ssr>
 *   <script type="module">
 *     export default {
 *       async $connectedCallback() {
 *         const res = await fetch('/api/users');
 *         this.users = await res.json();
 *       }
 *     };
 *   </script>
 * </wcs-state>
 * ```
 *
 * ### wcs-fetch を使ったサーバー通信
 * - `<wcs-fetch>` の auto-fetch（`manual` なし）はサーバーでも実行される
 * - `manual` + `$connectedCallback` で明示的に制御する場合:
 *
 * ```html
 * <wcs-fetch id="api" url="/api/users" manual></wcs-fetch>
 * <wcs-state enable-ssr>
 *   <script type="module">
 *     export default {
 *       async $connectedCallback() {
 *         const el = document.getElementById('api');
 *         this.users = await el.fetch();
 *       }
 *     };
 *   </script>
 * </wcs-state>
 * ```
 * ※ `bootstraps` に `bootstrapFetch` を含める必要あり
 *
 * ### バインディングと構造レンダリング
 * - `data-wcs` バインディングの適用（text, attribute, class, style, property）
 * - `<template data-wcs="for:">` / `if:` / `elseif:` / `else:` の構造レンダリング
 *   （表の中の `<template>` — `<tbody>` の行の for: など — も。happy-dom が表の外へ追い出すのを setInnerHTML が置き直す）
 *
 * ```html
 * <ul>
 *   <template data-wcs="for: users">
 *     <li data-wcs="textContent: .name"></li>
 *   </template>
 * </ul>
 * <template data-wcs="if: isAdmin">
 *   <div class="admin-panel">...</div>
 * </template>
 * ```
 *
 * ### ハイドレーション
 * - `enable-ssr` 付き `<wcs-state>` の `<wcs-ssr>` メタデータ自動生成
 * - クライアント側でのハイドレーション（再レンダリングなしでバインディング復元）
 * - `enable-ssr` を外した `<wcs-state>` はクライアントのみで動作（部分 CSR）
 *
 * ### カスタム要素の待機
 * - `static hasConnectedCallbackPromise = true` プロトコル準拠の全カスタム要素を自動待機
 * - `$connectedCallback` 中に動的追加されたカスタム要素も安定化ループで検出・待機（最大 10 回）
 *
 * ### router SSR
 * - `<wcs-router enable-ssr>` + `url` オプションで初期ルートをサーバー描画。
 *   クライアント側 router は描画済み DOM を採用（adopt）する。
 *   詳細は README「Router SSR」/ docs/ssr-router-design.md
 *
 * ## SSR でできないこと
 * - `<head>` 内の `<script src="...">` や `<link>` の自動実行
 * - ブラウザ固有 API（localStorage, sessionStorage, navigator 等）
 * - Shadow DOM のレンダリング（Declarative Shadow DOM 非対応）
 * - イベントハンドラの登録（クライアント側のハイドレーションで復元）
 * - `<wcs-autoloader>` による動的コンポーネント読み込み
 * - data: URL を import しないランタイム（Cloudflare Workers）での inline の状態（`src` のファイルにする — README「Cloudflare Workers」）
 * - guard 付きルートのサーバー描画（設計上・クライアントで guard 実行）、
 *   `<wcs-layout>` ルートの採用（クライアント描画へフォールバック）、
 *   `<wcs-head>` のサーバー反映（body のみの出力に head は載らない）
 *
 * ## HTML の分割パターン
 * ```
 * // server.js
 * const ssrBody = await renderToString(template, { ... });
 * const page = `<!DOCTYPE html>
 * <html lang="ja">
 * <head>
 *   <script type="module" src="/packages/state/dist/auto.min.js"></script>
 * </head>
 * <body>${ssrBody}</body>
 * </html>`;
 * ```
 * `renderToString` には `<body>` の中身だけを渡し、
 * `<head>` や `<script>` タグは外側のテンプレートで囲む。
 */
declare function renderToString(html: string, options?: RenderOptions): Promise<string>;

/**
 * 表の中の `<template>` を、ブラウザと同じ所に置く innerHTML。
 *
 * happy-dom（21.0.4 で確認）のパーサは、`<table>` / `<thead>` / `<tbody>` / `<tfoot>` / `<tr>` /
 * `<colgroup>` の直下の `<template>` を「表に置けない要素」として表の前へ追い出し、空のまま残す。その中身
 * （`<tr>` / `<td>` / `<col>`）は表の中に残る。ブラウザは HTML の仕様どおり、そこに `<template>` を置き、
 * 中身をその content に入れる — `<tbody>` の中の `<template data-wcs="for: rows">` は表の行の一覧の典型の
 * 形なのに、happy-dom の上では行の束縛（`.name`）が囲む for を失い、`renderToString` は投げ、
 * `@wcstack/testing` の `mount()` は `[wcs/wildcard-rank]` で失敗していた（seam app lending-desk）。
 * 表の外でも、通常のパースでは `<template>` の中の `<tr>` / `<td>` が落ちる（template.innerHTML なら残る）。
 *
 * 回避: 危ない `<template>` — 表の要素の中にあるもの、または中身に表の要素を持つもの — を、パーサに
 * 渡す前に文字列から抜き、表の中でも動かされないコメントを代わりに置く。パースの後、そのコメントを
 * 本物の `<template>` に置き換える。開始タグは happy-dom 自身に読ませ（属性の読みが変わらない）、中身は
 * `template.innerHTML`（template の中身として読む。`<tr>` / `<td>` / `<col>` を最上位に置ける）で、
 * 入れ子の `<template>` にも同じことをする。置き換えはパースと同じ同期の区間で終わる（要素の
 * connectedCallback の続き — マイクロタスク — より前）。
 *
 * 表の要素を 1 つも含まない HTML と、危ない `<template>` の無い HTML は、そのまま innerHTML に渡す —
 * 結果はこれまでと 1 バイトも変わらない。
 */
/**
 * `target.innerHTML = html` と同じ（`target` の子を `html` をパースしたものに置き換える）。ただし、表の
 * 中の `<template>` は happy-dom が動かさずに、ブラウザと同じ所に置く（このファイルの冒頭を参照）。
 * `target` が `<template>` なら、その中身を置き換える。`renderToString` が body に、`@wcstack/testing` の
 * `mount()` がページに使う。
 */
declare function setInnerHTML(target: Element | ShadowRoot, html: string): void;

declare const VERSION: string;

/**
 * Observation semantics of a `properties` entry.
 *
 *   "state"  — current value. A snapshot may cache it, and equality-based dedupe is safe.
 *   "event"  — occurrence. Repeated identical payloads are distinct occurrences; never dedupe.
 *   "handle" — live / opaque resource with its own lifecycle (e.g. MediaStream). Not
 *              snapshot-safe and not necessarily serializable; consumers need an explicit
 *              ref / callback surface rather than a value slot.
 */
type WcBindableSemantics = "state" | "event" | "handle";
interface IWcBindableProperty {
    readonly name: string;
    readonly event: string;
    readonly getter?: (event: Event) => any;
    /**
     * Optional, additive, forward-compatible. An absent value means **unspecified**, NOT
     * "state": a reader that finds no `semantics` MUST keep the behavior it had before this
     * field existed (deliver the update as-is; do not start deduping, caching or serializing
     * on assumption). Only an explicit value licenses a reader to change its handling.
     */
    readonly semantics?: WcBindableSemantics;
}
interface IWcBindableInput {
    readonly name: string;
    readonly attribute?: string;
    /**
     * Which side holds the input's value when a binding to it is established — meaningful only for an input also
     * declared in `properties` (a two-way member). `"source"` (the meaning of an absent field): the binding's source.
     * `"target"`: the element — it may already hold a value an application must not overwrite (one it loaded,
     * restored, or is producing). A binding applier that honors it does not apply the first evaluation while the
     * element's value is not `undefined`, and takes the element's value as the previous evaluation (writing it to the
     * source of a two-way binding); while it is `undefined`, it applies the first evaluation as for `"source"`.
     * Later evaluations are applied as usual. Proposed upstream as wc-bindable-protocol#67 (not part of the
     * specification yet: a reader that does not know it skips it).
     */
    readonly initial?: "target" | "source";
}
interface IWcBindableCommand {
    readonly name: string;
    readonly async?: boolean;
    /**
     * The declared members — entries of `properties` or of `inputs` — whose current value must be
     * truthy for the command to be carried out (wc-bindable 0.11, SPEC-extensions § The `requires`
     * hint). A declaration for tooling, documentation and diagnostics: the element still settles a
     * call made anyway as it documents, and an applier must not skip or drop a call because of it.
     * Do not list a member whose legitimate values include a falsy one (`0`, `""`, `false`), and
     * keep an input listed here readable.
     */
    readonly requires?: readonly string[];
}
interface IWcBindable {
    readonly protocol: "wc-bindable";
    /** Integer protocol version. All versions >= 1 are core-compatible. */
    readonly version: number;
    readonly properties: readonly IWcBindableProperty[];
    readonly inputs?: readonly IWcBindableInput[];
    readonly commands?: readonly IWcBindableCommand[];
}

/**
 * Value types for RenderCore (headless) — the 3 async state properties.
 * Use with `bind()` from `a wc-bindable binding core` for compile-time type checking.
 *
 * @example
 * ```typescript
 * const core = new RenderCore();
 * bind(core, (name: keyof WcsRenderValues, value) => { ... });
 * ```
 */
interface WcsRenderValues {
    html: string | null;
    loading: boolean;
    error: Error | null;
}

declare class RenderCore extends EventTarget {
    static wcBindable: IWcBindable;
    private _html;
    private _loading;
    private _error;
    get html(): string | null;
    get loading(): boolean;
    get error(): Error | null;
    private _setLoading;
    private _setHtml;
    private _setError;
    render(html: string): Promise<string | null>;
}

export { GLOBALS_KEYS, RenderCore, VERSION, installBaseUrl, installGlobals, renderToString, setInnerHTML, waitForReady };
export type { BootstrapFunction, GlobalsWindow, IWcBindable, IWcBindableProperty, RenderDecision, RenderOptions, WaitForReadyOptions, WcsRenderValues };
