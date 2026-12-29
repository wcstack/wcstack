# @wcstack/server

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

**Web Components がサーバーでレンダリングされたら？**

`<wcs-state>` テンプレートがブラウザに届く前に完全にレンダリングされる世界を想像してください。データは取得済み、バインディングは解決済み、リストは展開済み、条件分岐は評価済み。ユーザーは即座にコンテンツを目にし、クライアントはサーバーが中断した地点からシームレスに引き継ぎます。

`@wcstack/server` はそれを実現します。既存の `@wcstack/state` テンプレートを happy-dom 上で実行し、ハイドレーションデータを埋め込んだレンダリング済み HTML を生成。クライアントはフリッカーなしでリアクティビティを再開します。特別なテンプレート構文もサーバー専用のマークアップも不要 — いつも書いている HTML がそのまま使えます。

## 特徴

### 基本機能
- **テンプレートの完全レンダリング**: `@wcstack/state` のバインディングをサーバーサイドで実行 — テキスト、属性、`for` ループ、`if`/`elseif`/`else` 条件分岐、フィルタ、Mustache `{{ }}` 構文に対応
- **ハイドレーションデータの自動生成**: 状態のデータとページ直下のテンプレートを含む `<wcs-ssr>` 要素を生成し、行・枝・テキストバインディングをコメントで印付けして、クライアント側でシームレスにハイドレーション
- **非同期データ取得**: `$connectedCallback` 内の `fetch()` に対応 — サーバーは `$connectedCallback` と準備完了を知らせる要素、そして — 4.3 から — 束縛が始めた要求を待ってから直列化する（[wcs-fetch を使ったサーバー通信](#wcs-fetch-を使ったサーバー通信) を参照）
- **RenderCore**: `wc-bindable` プロトコルに準拠したヘッドレスのイベント駆動レンダリングクラス。`html` / `loading` / `error` の状態を監視可能
- **ブラウザ依存ゼロ**: Node.js 上で動作。ランタイム依存は DOM — happy-dom、5.1 からはそれを速くした fork（[DOM のライブラリ](#dom-のライブラリ)）— 、4.35 からの acorn（状態のモジュールを読む: [長時間動くプロセスについて](#rendertostringhtml-string-options-renderoptions-promisestring)）、[`renderer: "auto"`](#dom-を使わない描画) だけが読み込む parse5。4.35 から、Bun と Deno でも動く — 4.34 までは、Bun で `<wcs-state src>` の状態をすべての描画が共有し、Bun と Deno で描画中の相対 URL の `fetch()` が失敗し、Bun では inline の状態がほとんど初期化に失敗した（#850）。4.35 から、Cloudflare Workers でも動く（[Cloudflare Workers](#cloudflare-workers)）

### ユニークな機能
- **ドロップイン SSR**: クライアント側テンプレートの変更不要。`<wcs-state>` に `enable-ssr` を追加して `renderToString()` で呼び出すだけ
- **テンプレートフラグメントの保存**: ページ直下の `for`/`if` テンプレートを、アンカーのコメントが名指す id で `<wcs-ssr>` に残し、クライアントがそれを戻して以後の描画に使えるように
- **フォームの値をマークアップに**: input の `value` / `checked`、select で選ばれている option、textarea のテキストを HTML に書き込み、クライアントがバインドする前からページに値が見える。その他の DOM プロパティ（`innerHTML` など）は描画結果がそのまま HTML に入り、クライアントは引き取ったノードに全バインディングを当てる
- **wc-bindable プロトコル**: `RenderCore` は標準プロトコルでレンダリング状態を公開し、サーバーでもクライアントでも同じ `bind()` パターンで利用可能

## インストール

```bash
npm install @wcstack/server
```

5.0 から、パッケージは Node 22 以降を宣言します（`engines`）。

## クイックスタート

### `renderToString()` — ワンショットレンダリング

```javascript
import { renderToString } from "@wcstack/server";

const html = await renderToString(`
  <wcs-state json='{"items":["Apple","Banana","Cherry"]}' enable-ssr>
  </wcs-state>
  <ul>
    <template data-wcs="for: items">
      <li data-wcs="textContent: items.*"></li>
    </template>
  </ul>
`);

console.log(html);
// ハイドレーションデータ付きのレンダリング済み HTML
```

同じ呼び出しはページの**スナップショットテスト**にもなります。vitest で `expect(await renderToString(html)).toMatchSnapshot()` と書けば、ブラウザなしで描画結果を固定できます。書き込みやハンドラまで動かすヘッドレス DOM テストでは、後述の `installGlobals()` がそのまま再利用できるグローバル差し替えです — state README の[ページをテストする](../state/README.ja.md#ページをテストする)を参照してください。

### `RenderCore` — 監視可能なレンダリング（キャッシュ付き）

```javascript
import { RenderCore } from "@wcstack/server";

const renderer = new RenderCore();

// wc-bindable プロトコル経由で状態変更をリッスン
renderer.addEventListener("wcs-render:loading-changed", (e) => {
  console.log("loading:", e.detail);
});

renderer.addEventListener("wcs-render:html-changed", (e) => {
  console.log("rendered:", e.detail.length, "bytes");
});

// レンダリングしてキャッシュ
await renderer.render(templateHtml);

// 以降の読み取りはキャッシュを利用
console.log(renderer.html);
```

## API リファレンス

### `renderToString(html: string, options?: RenderOptions): Promise<string>`

`@wcstack/state` テンプレートを含む HTML 文字列をレンダリングします。`<wcs-state enable-ssr>` を持つ要素のハイドレーションデータ付きのレンダリング済み HTML を返します。

**オプション:**

| オプション | 説明 |
|--------|-------------|
| `url` | このリクエストの完全 URL（例 `"http://localhost:3000/products/1"`）。`window.location` / `document.baseURI` に反映される。URL でルーティングするコンポーネントのサーバーレンダリングに必要。origin は設定から取ってください。`request.url` のホスト名は `Host` ヘッダーで、送る側が決められるので、`fetch("/…")` がよそへ行きます。 |
| `baseHref` | `<head>` へ注入する `<base href>` の値。`url` 指定時の既定は `"/"`。サブパス配備では明示する。 |
| `baseUrl` | 相対 fetch URL の解決に使うベース URL。既定は `url` の origin。 |
| `bootstraps` | bootstrap 関数の配列（既定は `bootstrapState`）。非同期ローダーも渡せる — モジュールスコープで `HTMLElement` を継承するクラスを持つパッケージは純 Node でトップレベル import できないため、`async () => (await import('@wcstack/fetch')).bootstrapFetch()` のように渡す（ローダーは DOM グローバル設置後に実行される）。 |
| `timeoutMs` | ページが ready になるのを待つ上限（ミリ秒）。既定は `DEFAULT_RENDER_TIMEOUT_MS`（**30,000**）。超えると原因を名指しして reject する。**上限を外すときは `0`。** 上限として機能しえない値も「無制限」に倒す: `NaN`・`0` 以下・`MAX_RENDER_TIMEOUT_MS`（2,147,483,647）より大きい値（**`Infinity` を含む**）。Node の `setTimeout` は 2³¹−1 を超える delay を 1 ms に丸めるため、そうしないと「上限を上げたつもり」が即時タイムアウトに反転する。 |
| `resolveModule` | 4.3 から。`(url: URL) => string \| URL \| null` — サーバーで `<wcs-state src>` のモジュールを読むローカルのファイル。ページが名指す URL（`baseUrl` / `url` で解決したもの）を受け取り、パスか `file:` URL を返す（例: `(url) => join(publicDir, url.pathname)`）。Node のモジュールローダは `file:` と `data:` の URL しか読まない。これが無いか何も返さないと、状態の初期化はそう言って失敗する。モジュールは inline の状態と同じく描画ごとに評価し直すので、状態のオブジェクトも、モジュールのトップレベルの変数も、リクエストの間で共有されない。4.35 から、`.js` / `.mjs` のファイルは import せずに評価し、プロセスに何も残さない（下の**長時間動くプロセスについて**）。ほかのファイル（`.ts` など）は描画ごとに import する。4.35 から Bun でも共有されない。Bun は問い合わせに関わらずモジュールをファイルごとに 1 つ持つので、その import のたびにファイルの隣へ写し（`.wcs-render-…`）を書いてそれを読ませ（相対の import は同じに解決する）、描画の後で消す — フォルダに書けなければ、状態の初期化はそう言って失敗する。`.json` の `src` は従来どおり fetch で読む。 |
| `concurrent` | 4.36 から。`true` で、mutex を待たず、ほかのレンダリングと同時に進めます。API を待つページを返すサーバーでは、待つ間にほかのページを描けます。レンダリングが置くもの — `GLOBALS_KEYS` のグローバル、`baseUrl` で解決する `URL` と `fetch`、inline の状態をランタイムに読ませる `Blob` と `URL.createObjectURL`、`@wcstack/state` が状態のモジュールを読む 2 つの口 — は、`globalThis` のアクセサになり、それぞれのレンダリングに自分の値を返します（`AsyncLocalStorage`。レンダリングが始めた Promise やタイマーの続きにも、そのレンダリングの値が見えます）。レンダリングの外のコードには、プロセスのもとの値が見えます。アクセサを置くのは最初の `concurrent` のレンダリングで、そのとき一度だけ、進んでいる `concurrent` の無いレンダリングが終わるのを待ちます。以後そのプロセスのレンダリングはすべてこのアクセサを通り、`concurrent` の無いレンダリングは、`concurrent` の無いほかのレンダリングとの間で順番を待ちます。`@wcstack/state` の設定はレンダリングごとに持つので、`bootstrapState()` にはページごとに違うオプション（`locale` など）を渡せます。これは `ssr` アドオンの働きです。`/core` を使い、このアドオンを入れないときは、設定はプロセスに 1 つなので、同時に描くページは同じ設定を渡してください。ほかのパッケージのオプション（`bootstrapRouter()`、`bootstrapFetch()` など）もプロセスに 1 つなので、どのページにも同じものを渡してください。`@wcstack/state` のアドオンは、同時に描き始める前に入れてください（完全版の `bootstrapState()` は最初の呼び出しで入れます）。アドオンはプロセスに入るので、後から入れると、進んでいるレンダリングにも途中から効きます。Node のタイマーと `crypto` は、今までどおり、どのレンダリングにも同じものが見えます。 |
| `renderer` | 5.2 から。`"dom"`（既定）は happy-dom で描きます。`"auto"` は、DOM が要らないページを文字列として何倍も速く描き、ほかを happy-dom で描きます: [DOM を使わない描画](#dom-を使わない描画)。 |
| `elements` | 5.2 から。サーバーで動かす要素のパッケージ: `@wcstack/fetch/server-lite` の `fetchElements`、`@wcstack/router/server-lite` の `routerElements`。どちらの描き方でも使え、そのパッケージの `bootstraps` の代わりになります。happy-dom では、`bootstraps` の後にそれぞれが自分の要素を定義します。 |
| `onDecision` | 5.2 から。`({ renderer, reasons }) => void`。`"auto"` で描くページごとに 1 回呼ばれます。`renderer` は `"string"` か `"dom"`、`reasons` は happy-dom にした理由（`message` と、HTML の中の `line` / `column`）。 |

> **なぜ上限があるか。** `renderToString` は `globalThis` を差し替えるので、レンダリングは 1 本の mutex で直列化され、解放は `finally` にあります。上限が無かった頃は、ready にならないページがその `finally` に到達せず、**1 ページの不具合で以後そのプロセスの全レンダリングが永久に返らなく**なっていました。上限は mutex が必ず戻ることを保証します。
>
> 予算は「ready 待ち」と「`finally` の後始末（drain）」で共有します。後始末には残り時間を渡しますが、`CLEANUP_MIN_TIMEOUT_MS`（1,000 ms）は下回りません（0 は「上限なし」と同義になるため）。したがって実時間の最悪値は `timeoutMs + 1,000 ms` です。`timeoutMs: 0` では後始末も無制限になります — それが「上限を外す」の意味です。

> **長時間動くプロセスについて。** 4.35 から、後始末はグローバルを戻す前にレンダリングのウィンドウを閉じ（`window.happyDOM.close()`）、レンダリングは bootstrap の後にイベントループへ 1 回譲ります。4.34 までは、レンダリングのたびにそのウィンドウが描いたページごとプロセスに残り、メモリが増え続けていました（実測: 最小のページで 1 回 約 250 KB、1,000 行の一覧で 約 22 MB）。後始末が呼んでいた `window.close()` を、happy-dom はスクリプトが開いたウィンドウにしか行わないためです。4.34 までは、閉じたウィンドウも、しばらく保持されることがありました。`@wcstack/state` はタグを定義するとき、自分を定義したすべてのレジストリを `WeakRef` から読み、V8 は読んだ値をそのジョブが終わるまで回収しません。譲る前は、それがレンダリングの終わりまで続き、レンダリング中のどの GC も、それより前のレンダリングのウィンドウを回収できず、小さいページを続けてレンダリングすると、閉じたウィンドウがヒープの多くを占めることがありました。4.35 から、`@wcstack/state` はそれを読まず、レンダリングの終わりに忘れます。4.34 以前では、自分の bootstrap の後に 2 つの関数 — `globalThis.window` を取っておくものと、`() => new Promise((resolve) => setImmediate(resolve))` — を足し、`renderToString()` が返った後に `await window.happyDOM.close()` を呼んでください。レンダリングは、閉じる処理の完了を待ちません。happy-dom はそれを 1 ms のタイマーで完了させるので、4.34 まではレンダリングごとに、mutex を握ったままそのようなタイマーを 1 回待っていました（タイマーがシステムクロックの刻みで発火する Windows では、最大 15.6 ms）。
>
> 4.35 から、状態のモジュールも残りません。Node・Bun・Deno は、import したモジュールを、それが輸出するオブジェクトごとプロセスの終わりまで持ちます。4.34 まではレンダリングごとに別の URL で状態を import していた（inline も `src` も）ので、1 回ごとにモジュールが 1 つ — ファイルの大きさの約 4 倍（1 行の状態で 4 KB、18 KB の状態で 77 KB）— と、**レンダリングが状態に書いた値**（そのリクエストのために取得したデータなど）が残っていました。今は、モジュールを関数として 1 度だけコンパイルし、レンダリングごとに実行します。状態のファイルにとっては、次のようになります。
>
> - 評価はこれまでどおりレンダリングごとです。トップレベルで読む `location.pathname`、`crypto.randomUUID()`、トップレベルの `let` は、そのリクエストのものです。import するものは、これまでどおりプロセスで 1 度だけ読み込みます。2 つのリクエストが共有するモジュールに、リクエストのデータを置かないでください。
> - ファイルはサーバーが自分で読むので、ローダーのフック（`module.registerHooks()`、`--import tsx`）は通りません。`import.meta.url` はファイルの URL で、4.34 の `?wcs-render=` は付きません。
> - パッケージを名前で import する（`import x from "pkg"`、`"#name"`）と、Node 22 はプロセスで 1 回 `ExperimentalWarning`（`vm.USE_MAIN_CONTEXT_DEFAULT_LOADER`）を出します。相対パス・URL・`node:` では出ません。
> - この形にコンパイルできないモジュールは、4.34 と同じく import するので、残ります: `.js` / `.mjs` でないファイル、default の輸出が無いもの、`import.meta` の `url`・`filename`・`dirname` 以外を使うもの。`eval` を拒む Cloudflare Workers では、すべてがそうです。その場合も、レンダリングが状態の自分のキーに代入した値（`this.user = …`）はレンダリングと一緒に無くなります。モジュール自身が作ったオブジェクトの中へ書いた値（`this["form.name"] = …`）は残ります。
>
> これには `@wcstack/state` 4.35 以降（サーバーは自分と同じ版の state に依存する）が要ります。`bootstraps` で古い版を渡すと、これまでどおり state が自分でモジュールを import します。

> 後始末の最後に、state 側がそのレンダリングのために持っていたものを捨てさせます（ssr-snapshot builder の `reset()`）。`@wcstack/state` 4.0 はここでテンプレートの id を振り直すので、レンダリングをまたいで id が増え続けず、毎回 `wcs-t0` から番号が付きます。ウィンドウを閉じた後に走り、任意メンバなので、これを持たない提供側には呼ばれないだけです。どちらでもスナップショットは常に自分の文書の中で閉じています。

**レンダリングパイプライン:**
1. happy-dom ウィンドウを作成し、ブラウザグローバルをインストール
2. HTML をパースし、すべての `<wcs-state>` 要素の `connectedCallback` を発火
3. すべての `$connectedCallback` プロミス（`fetch()` 呼び出し含む）の完了を待機
4. `buildBindings` の完了を待機
5. `@wcstack/state` のスナップショットビルダーを呼び出す — フォームの値をマークアップに書き込み、`enable-ssr` を持つ状態に `<wcs-ssr>` 要素を生成
6. グローバルを復元し、レンダリング済み HTML を返却

### DOM を使わない描画

5.2 から。

```javascript
import { renderToString } from "@wcstack/server";
import { fetchElements } from "@wcstack/fetch/server-lite";
import { routerElements } from "@wcstack/router/server-lite";

const { pathname, search } = new URL(request.url);
const body = await renderToString(html, {
  url: ORIGIN + pathname + search, // ORIGIN は設定から
  renderer: "auto",
  elements: [fetchElements, routerElements],
  onDecision: ({ renderer, reasons }) => { if (renderer === "dom") console.log(request.url, reasons); },
});
```

`renderer: "auto"` は、すべての描き方が分かるページの HTML を、[`@wcstack/server-lite`](../server-lite/README.ja.md) と同じように文字列として書きます。HTML は同じで、DOM にかかる時間がありません。`examples/ssr-news` の 5 種類のページは、8.3〜21.3 ms が 2.8〜5.1 ms になりました（1 台で測った中央値。API を待つ時間を含む）。描き方が分からないページは happy-dom で描き、happy-dom は必要になった最初のページで読み込みます。[どのページが描けるか](../server-lite/README.ja.md#自分のページは描けるか)はそちらの README に、あなたのページの理由は `onDecision` にあります。

- **2 度動くことはありません。** 描き方は、ページと状態のコードを読んで、どちらも動かす前に決めます。それでもコードが DOM の名前（`document`、`window` など）を読んだとき — import したパッケージの中など — は:
  - 状態のモジュールを評価する間なら、happy-dom で描きます。モジュールはもう一度評価されます。
  - `$connectedCallback` や要素の要求が始まった後なら、描画は失敗し、エラーがそのページに `renderer: "dom"` を渡すよう言います。`typeof document` も数えます。その先の描画が変わりうるためです。
- **DOM の無い所では import できないパッケージ**（一番上に `class X extends HTMLElement` がある）は、最初の描画から `renderer: "dom"` にしてください。Node は import が失敗したことを覚えていて、DOM があっても同じ失敗を返します。
- **`bootstraps` を渡したページは、いつも happy-dom で描きます。** 代わりに `elements` を渡してください。自作の要素をサーバーで動かすには happy-dom が要ります。
- これらの描画は、`concurrent` が無くても同時に進み、happy-dom で描いている途中の描画を待ちません。
- `@wcstack/fetch`・`@wcstack/router` とこのパッケージは、同じ版（major.minor）にしてください。

### `RenderCore`

`EventTarget` を継承したヘッドレスレンダリングクラス。`wc-bindable` プロトコルを実装。

| プロパティ | 型 | 説明 |
|----------|------|-------------|
| `html` | `string \| null` | レンダリング済み HTML（`render()` 後にキャッシュ） |
| `loading` | `boolean` | レンダリング中は `true` |
| `error` | `Error \| null` | 直前の `render()` のエラー（エラーがあれば） |

| メソッド | 戻り値 | 説明 |
|--------|---------|-------------|
| `render(html)` | `Promise<string \| null>` | テンプレートをレンダリングして結果をキャッシュ。エラー時は `null` を返却 |

| イベント | Detail | 説明 |
|-------|--------|-------------|
| `wcs-render:html-changed` | `string` | レンダリング成功時に発火 |
| `wcs-render:loading-changed` | `boolean` | ローディング状態の変更時に発火 |
| `wcs-render:error` | `Error` | レンダリング失敗時に発火 |

**wc-bindable 宣言:**

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "html", event: "wcs-render:html-changed" },
    { name: "loading", event: "wcs-render:loading-changed" },
    { name: "error", event: "wcs-render:error" },
  ],
};
```

### ヘルパー関数

| 関数 | 説明 |
|----------|-------------|
| `installGlobals(window)` | happy-dom の window（自分で入れた `happy-dom` のものでも `@wcstack/happy-dom` のものでも）のグローバルを `globalThis` にインストールし、JavaScript の `Blob` には base64 の `data:` URL を返す `URL.createObjectURL` を置く（4.35 から。4.34 までは `URL.createObjectURL` を外していた）。復元関数を返す |
| `waitForReady(root, { maxIterations? })` | `root`（`document` または `ShadowRoot`）配下で readiness プロトコルに従う全カスタム要素を待つ — `static hasConnectedCallbackPromise` を持つ要素の `connectedCallbackPromise`（待機中に増えた要素も再走査。`<wcs-router>` の初期ルートなど）、次に `static getBindingsReady(root)`（`<wcs-state>` のバインディング構築）。`renderToString` がシリアライズ前に行う待機そのもので、[`@wcstack/testing`](../testing/README.ja.md) の `mount()` が再利用する。バインディング初期化に失敗すると reject |
| `setInnerHTML(target, html)` | 4.26 から。`target.innerHTML = html`（要素・`ShadowRoot`・`<template>` の中身）と同じ。ただし表の中に書いた `<template>` はブラウザと同じ所に置く — happy-dom のパーサは表の外へ追い出す（[バインディングと構造レンダリング](#バインディングと構造レンダリング) を参照）。表の要素の無い HTML は、そのまま `innerHTML` に渡す。`renderToString` はこれでページをパースし、`@wcstack/testing` の `mount()` はこれでページを挿入する。テストが happy-dom の下で自分で挿入する HTML にも使う |

### 定数

| 名前 | 説明 |
|------|-------------|
| `GLOBALS_KEYS` | SSR 中にインストールされるブラウザグローバルキーの配列（`document`、`HTMLElement`、`Node` 等） |
| `VERSION` | `package.json` から取得したパッケージバージョン文字列 |
| `DEFAULT_RENDER_TIMEOUT_MS` | `RenderOptions.timeoutMs` の既定値（30,000） |
| `MAX_RENDER_TIMEOUT_MS` | Node の `setTimeout` が受け付ける最大 delay（2,147,483,647）。これを超える値は「無制限」に倒す |
| `CLEANUP_MIN_TIMEOUT_MS` | 後始末の drain に必ず与える下限（1,000） |

## SSR 出力構造

`<wcs-state>` に `enable-ssr` 属性がある場合、`renderToString()` はその直前に `<wcs-ssr>` 要素を挿入します。中身はページを描いた `@wcstack/state` のバージョン、状態のデータ、ページ直下のテンプレートです。描画結果はその場に残り、コメントで印付けされます：

```html
<!-- renderToString() が生成 -->
<wcs-ssr version="4.0.0">

  <!-- 状態スナップショット -->
  <script type="application/json">{"items":["Apple","Banana","Cherry"]}</script>

  <!-- ページ直下のテンプレート（アンカーのコメントが名指す id 付き） -->
  <template id="wcs-t0" data-wcs="for: items">
    <li data-wcs="textContent: items.*"></li>
  </template>

</wcs-ssr>

<wcs-state json='...' enable-ssr></wcs-state>

<!-- レンダリング済み出力（即座に表示） -->
<ul>
  <!--wcs-p:wcs-t0--><!--wcs-[--><!--wcs-|--><li>Apple</li><!--wcs-|--><li>Banana</li><!--wcs-|--><li>Cherry</li><!--wcs-]-->
</ul>
```

| マーク | 意味 |
|--------|------|
| `<!--wcs-p:ID-->` | ページ直下の `for:` / `if:` / `elseif:` / `else:` テンプレートがあった位置。テンプレートは `<wcs-ssr>` の中に `<template id="ID">` として残る（`wcs-t0`, `wcs-t1`, … とレンダリングごとに採番） |
| `<!--wcs-[-->` 〜 `<!--wcs-]-->` | リストの行。アンカーの直後に置かれ、各行は `<!--wcs-\|-->` で始まる |
| `<!--wcs-[:i-->` 〜 `<!--wcs-]-->` | `if:` / `elseif:` / `else:` の連なりが描いた枝（`i` は連なりの中の位置、0 始まり）。連なりの最後のアンカーの直後に置かれる。どの枝も描かれなければ領域は無い |
| `<!--wcs-t:EXPR-->値<!--wcs-/t-->` | ページ直下のテキストバインディング（`{{ }}` または `<!--@@: -->`）。`EXPR` はフィルタも含めた式全体（URI エンコード） |
| `<!--wcs-s-->` / `<!--wcs-e-->` | 隣り合う 2 つのテキストノードの区切り / 空のテキストノードの代わり。HTML をパースし直しても同じテキストノードに戻るようにする |
| `data-wcs-raw="…"` | `{{ }}` を含むテキスト専用要素（`<textarea>`、`<title>`）に付く。書かれたままの中身で、クライアントがこれを戻す |

行や枝の中の入れ子の `for:` / `if:` は自分のアンカーのコメントをそのまま持ち、その直後に同じ形で領域が続きます。

- **出力のコメントは消さないこと。** 後段の minify（`removeComments` など）で消すとハイドレーションが壊れます。また、形式は API ではないので、これを当てにして出力を後処理しないでください。
- プロパティの値の表はありません。バインディングが描いた結果（`innerHTML` を含む）はそのまま HTML に入り、クライアントは引き取ったノードに全バインディングを当てます。3.x の `data-wcs-ssr-id` 属性と `<script type="application/json" data-wcs-ssr-props>` は無くなりました。
- フォームの値は、マークアップと違う場合にマークアップへ書き込まれます（`<wcs-state>` のあるページなら `enable-ssr` の有無を問わない）: input の `value` 属性と `checked` 属性、select で選ばれている option の `selected`、textarea のテキスト。パスワードの値は書き込まず（クライアントのバインディングが入れる）、`{{` を含む textarea の値も書き込みません。
- クライアントがページをバインドする前に読者が入力したものは残ります — HTML はすぐ使え、バンドルは数秒かかることがあります。4.3 から、クライアントが始まるときに値がマークアップの値と違うフォーム部品（再読み込みでブラウザが復元したフォームも）は、ページをバインドした後でその値に戻され、読者自身の編集と同じく `input` と `change` を受け取ります: 双方向のバインディング（`value:`・`checked:`・`radio:`）がそれを状態へ書きます。以前は、ページのバインドが状態の値を黙って上書きしていました。クライアントが描き直す行（捨てたスナップショットの行）の中の部品は残りません。
- `<wcs-ssr>` が生成されるのはルートの `<wcs-state enable-ssr>` だけで、ボリューム（`mount="…"`）やコンポーネントの `<wcs-state bind-component>` には生成されません。ボリュームのデータはルートのスナップショットに入ります。

クライアント側の `@wcstack/state` はハイドレーション時に `<wcs-ssr>` 要素を読み取り、状態とテンプレートを復元し、再レンダリングなしでリアクティビティを再開します。

### サーバーとクライアントのバージョン

`<wcs-ssr version>` はページを描いた `@wcstack/state` のバージョンで、クライアントは自分と同じ major.minor のスナップショットだけをハイドレーションします。**`@wcstack/server` とクライアントは同じ major.minor でそろえて同時にデプロイしてください。**

- **サーバーは自分と同じバージョンの `@wcstack/state` で描きます。** ページを描くエンジン — `<wcs-ssr version>` が名指すバージョン — は npm がインストールした `@wcstack/state` です。4.3 から、`@wcstack/server` はそれにちょうど自分のバージョンで依存するので、サーバーを固定すればエンジンも固定されます。4.2 までは `^`（`^4.2.0`）で依存しており、リリースの後のインストールは新しい minor で描きました — その版では `@wcstack/state` もサーバーと並べて固定してください。クライアントのバージョンは出力の `<wcs-ssr version>` から取ってください（[`examples/ssr`](../../examples/ssr/) のように）。そうすればクライアントがエンジンからずれません。
- **サーバーの minor より古いクライアントを配らないでください。** スナップショットを捨て、新しい minor 向けに書いたバインディング（知らないフィルタ引数など）で初期化に失敗します。4.4 から、クライアントはサーバーの行と枝を取り除く前にページを計画するので、ページはサーバーが描いたまま残ります — 読めますが、操作には応えません。4.3 までのクライアントは取り除いた後で失敗し、ページはそれらを失ったまま残ります。新しい minor のクライアントもスナップショットを捨ててページを描き直すので、`$connectedCallback` が読み込むものはブラウザでもう一度取得されます。
- 4.0 のクライアントは 3.x のサーバーの出力を捨てます。`<wcs-ssr version="3.5.0"> does not match 4.0.0: its snapshot is discarded, and the page renders on the client from its own state.` と警告し、サーバーが無かったものとしてクライアントでページを描きます — 状態は自分のソースから読み込まれ、`$connectedCallback` はクライアントで実行され、サーバーの行・枝・マーカーは元のテンプレートに戻されます。さらに、3.5.2 までの 3.x サーバーの出力では、テンプレートの外のテキストバインディングがフィルタを失います（警告にもそう出ます）。切り替えるときは、3.x のサーバーが描いてキャッシュされた HTML を破棄してください。
- 4.0 のサーバーと 3.x のクライアントの組み合わせはサポートしません。3.x のクライアントは 4.0 のマーカーを読めません。

詳しくは[移行ガイド §3.6](https://github.com/wcstack/wcstack/blob/main/docs/migration-v4.ja.md#36-ssr) を参照してください。

## サーバー統合の例

```javascript
import { createServer } from "node:http";
import { RenderCore } from "@wcstack/server";

const renderer = new RenderCore();

const template = `
  <wcs-state enable-ssr>
    <script type="module">
      export default {
        async $connectedCallback() {
          const res = await fetch("http://localhost:3000/api/data");
          this.items = await res.json();
        },
        items: []
      };
    </script>
  </wcs-state>
  <ul>
    <template data-wcs="for: items">
      <li data-wcs="textContent: items.*"></li>
    </template>
  </ul>
`;

createServer(async (req, res) => {
  if (!renderer.html) {
    await renderer.render(template);
  }
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(renderer.html);
}).listen(3000);
```

## 入力 HTML のルール

- `<body>` の中身だけを渡す（`<html>`, `<head>`, `<body>` タグは含めない）
- `<script>` / `<link>` による外部リソース読み込みは実行されない
  → 必要なパッケージは `options.bootstraps` で明示的に渡す
  4.11 から、スタイルシートもそう: サーバーは happy-dom 21 の上で動き、CSS ファイルも iframe のページも読まない。4.10 までは happy-dom 20 の上で、HTML の `<link rel="stylesheet">` をサーバーが取りに行っていた — 信用しない HTML を描くとき、HTML が名指すどの URL へも要求が出た（GHSA-c8p4-j97h-3vg8）。

## SSR でできること

### 状態の初期化とデータ取得

- `<wcs-state>` の状態ロード（json 属性, inline `<script type="module">`, src 属性 — 厳しい CSP の下で文書が勧める形）。src は、4.3 から、`resolveModule` を渡してページが名指す URL をローカルのファイルへ写します（Node のモジュールローダは `file:` と `data:` の URL しか読みません）。4.2 までは src の状態をサーバーで描けず、描画が `ERR_UNSUPPORTED_ESM_URL_SCHEME` で失敗しました
- `$connectedCallback` でのサーバーサイド fetch（API 呼び出し等）

```html
<!-- JSON 直接指定 -->
<wcs-state enable-ssr json='{"title":"Hello"}'></wcs-state>

<!-- $connectedCallback で API からデータ取得 -->
<!-- $connectedCallback は状態オブジェクトのメソッドとして定義、this が state proxy -->
<wcs-state enable-ssr>
  <script type="module">
    export default {
      async $connectedCallback() {
        const res = await fetch('/api/users');
        this.users = await res.json();
      }
    };
  </script>
</wcs-state>
```

### wcs-fetch を使ったサーバー通信

- `<wcs-fetch>` の auto-fetch（`manual` なし）はサーバーでも実行される。マークアップに書いた `url` は待つ。束縛が state から設定する `url`（`data-wcs="url: articleUrl"`）は描画の中で要求を始める。4.3 から、**描画はそれも待つ**（`timeoutMs` の範囲で）: その値はページとスナップショットに入り、それが描いたもの — その行の中の `<wcs-fetch>` — も続けて待つ。上限までに終わらない要求は警告（`[wcs/ssr-pending-timeout]`）とともに外され、クライアントで読み込まれる。描画はそのために失敗しない。4.2 までは待たず、ページはその値なしで配られた
- 描画が終わると、サーバーはグローバルを戻す前にページの要素を文書から外し、各要素自身の後始末（`<wcs-fetch>` の要求の中断、`<wcs-timer>` の停止）を描画の中で走らせる。描画より長く生きた要求やタイマーは、以前はプロセスに例外を投げていた（4.3 で修正）
- クライアントでは、`<wcs-fetch>` は接続したとき、またはハイドレーションが `url` を書いたときに要求を送る。スナップショットが何を持っているかを知らないので、サーバーが読み込んだデータをもう一度取得する。1 回だけにするには、要素に `manual` を付けて必要なときに `trigger` で送るか、状態がその url のデータを既に持っている間は `url` の getter が `null` を返すようにする（データがどの id のものかを持っておく）
- `manual` + `$connectedCallback` で明示的に制御する場合：

```html
<wcs-fetch id="api" url="/api/users" manual></wcs-fetch>
<wcs-state enable-ssr>
  <script type="module">
    export default {
      async $connectedCallback() {
        const el = document.getElementById('api');
        this.users = await el.fetch();
      }
    };
  </script>
</wcs-state>
```

> ※ `bootstraps` オプションに `bootstrapFetch` を含める必要あり

### バインディングと構造レンダリング

- `data-wcs` バインディングの適用（text, attribute, class, style, property）
- `<template data-wcs="for:">` / `if:` / `elseif:` / `else:` の構造レンダリング

```html
<ul>
  <template data-wcs="for: users">
    <li data-wcs="textContent: .name"></li>
  </template>
</ul>
<template data-wcs="if: isAdmin">
  <div class="admin-panel">...</div>
</template>
```

- 4.26 から、表の中のテンプレート: `<tbody>` / `<thead>` / `<tfoot>`（や `<table>`）の行の `for:`、`<tr>` のセルの `for:`、行の間の `if:`、その入れ子。happy-dom のパーサは `<table>`・`<thead>`・`<tbody>`・`<tfoot>`・`<tr>`・`<colgroup>` の中の `<template>` を表の外へ追い出し、その行やセルを表の中に残します（ブラウザはそこに置きます）。サーバーはページが動き出す前にそれを置き直す（`setInnerHTML`）ので、行は表の中に描かれ、クライアントはそのアンカーを表の中に見つけます。4.25 までは、そうしたページは描けませんでした: `renderToString` が `[wcs/wildcard-rank] ".name" is relative: it needs an enclosing "for" template` で投げました。

```html
<table>
  <tbody>
    <template data-wcs="for: users">
      <tr><td data-wcs="textContent: .name"></td><td data-wcs="textContent: .email"></td></tr>
    </template>
  </tbody>
</table>
```

### ハイドレーション

- `enable-ssr` 付き `<wcs-state>` の `<wcs-ssr>` メタデータ自動生成
- クライアント側でのハイドレーション（再レンダリングなしでバインディング復元）。サーバーの行と枝は、入れ子のものも含めてその場で引き取られる
- `enable-ssr` の無い `<wcs-state>` もサーバーでは描画されるが、`<wcs-ssr>` が付かずハイドレーションされない。クライアントで状態に追従するのはテンプレートの外の `data-wcs` 属性のバインディングだけで、`{{ }}` のテキスト・行・枝はサーバーが描いたまま残る
- ハイドレーションしたページのクライアントは `$connectedCallback` を実行しない（サーバーが実行した）。ブラウザでしか読めないもの — `localStorage`、ビューポート、メディアクエリ — はクライアントではそこで読まれず、サーバーではガードした読み取りが何も見つけない。要素（`<wcs-storage>`、`<wcs-media-query>`）を通して読むか（その値はクライアントで状態に届く）、クライアントでだけ実行される `$watch` のハンドラで読む
- `date`・`time`・`datetime` は実行環境のタイムゾーンで書式化する — サーバーではサーバーの、クライアントでは読者の。そのためハイドレーションでテキストが変わることがある。1 つのテキストにするには、getter で `timeZone` を明示して書式化する（`new Intl.DateTimeFormat(locale, { timeZone })`）

### カスタム要素の待機

- `static hasConnectedCallbackPromise = true` プロトコル準拠の全カスタム要素を自動待機
- 安定化ループ: await 後に DOM を再走査し、`$connectedCallback` 中に動的追加されたカスタム要素も待機（最大 10 回）
- その後、4.3 から、接続の後に要素が始めた仕事を待つ: クラスに `static hasPendingPromise = true` を持つ要素は、それを `pendingPromise` として知らせる（無ければ `null`。`<wcs-fetch>` は自分の要求を知らせ、成功でも失敗でも決着する。4.36 から、`<wcs-layout src>` はファイルの読み込みを知らせる。5.0 から、ボリューム `<wcs-state mount="…">` は自分の `$connectedCallback` を知らせる — それまで、そこで読んだデータは HTML に入らなかった）。`timeoutMs` の残りの範囲で待ち、それが描いたものも続けて待つ。上限を使い切ったら、それ抜きで警告とともに描く。`waitForReady()`（と `@wcstack/testing` の `mount()`）はこの段を行わない

### Router SSR

`<wcs-router>` に `enable-ssr` を付け、リクエストの `url` を渡します（設計: [docs/ssr-router-design.md](https://github.com/wcstack/wcstack/blob/main/docs/ssr-router-design.md)）:

```javascript
const body = await renderToString(template, {
  url: `http://localhost:3000${req.url}`,
  bootstraps: [
    // HTMLElement を継承するクラスは純 Node でトップレベル import できないため
    // 非同期ローダーで渡す（DOM グローバル設置後にモジュール評価される）
    async () => (await import('@wcstack/state')).bootstrapState(),
    async () => (await import('@wcstack/router')).bootstrapRouter(),
  ],
});
```

- リクエスト URL の初期ルートがサーバーで描画される — 型付きパラメータ・ネストルート・ルート内容中の構造テンプレート（`for:` / `if:`）を含む。
- クライアント側 router はサーバー描画済み DOM を再描画せずに**採用（adopt）**する。採用ノード上で state のバインディングは生きたまま。サーバー出力が検証に通らない場合（URL 不一致・template 変更等）は静かに通常のクライアント描画へフォールバックする。
- `<wcs-ssr>` スナップショットはサーバー主導の最終パス（ssr-snapshot プロトコル）で生成され、読み込み順に関係なくルート内容がハイドレーションデータに載る。
- `<wcs-link>` の anchor はサーバーで描画され（`active` / `aria-current` 付き）、クライアントが採用する — `for:` の行や `if:` の枝の中でも。
- サブパス配備は `baseHref` を渡し、クライアントにも同じ `<base href>` を配信する。

## SSR でできないこと

- `<head>` 内の `<script src="...">` や `<link>` の自動実行
- ブラウザ固有 API（localStorage, sessionStorage, navigator 等）
- Shadow DOM のレンダリング（Declarative Shadow DOM 非対応）
- イベントハンドラの登録（クライアント側のハイドレーションで復元）
- `<wcs-autoloader>` による動的コンポーネント読み込み
- `outerHTML:` / `outerText:` の適用（クライアントで適用される。サーバー出力には書かれたままの要素が入るので、検索エンジンや JS なしの表示が見る HTML にその値は載らない）
- ページ直下でバインドされた Light DOM のカスタム要素が値から描く子要素の描画（クライアントが描く。自分で書いた子要素は出力に残る）
- `$watch` ハンドラや `$stream` のソースの実行（サーバーではストリームは `initial` の値のまま。どちらもクライアントで始まる）
- guard 付きルートのサーバー描画（設計上 — guard はクライアントで実行される認可の地点なので、アウトレットは空のまま）
- `<wcs-layout>` ルートの採用: サーバーは描画し、クライアントが描き直す — サーバーのノードは置き換わるので、クライアントが読み込まれる前に読者が入力したものは失われる
- `<wcs-head>` の中身を出力の `<head>` に入れること（出力は body だけ）: ルートのマークアップの中に残り、クライアントがルートを採用するときに `document.head` へ反映する。クローラに見せる `<title>` と説明は、出力を包む HTML に書く
- `data:` URL を import しないランタイム（Cloudflare Workers など）での、inline の `<script type="module">` の状態の評価: 状態はファイルに書く（[Cloudflare Workers](#cloudflare-workers)）

## HTML の分割パターン

`renderToString` には `<body>` の中身だけを渡し、`<head>` や `<script>` タグは外側のテンプレートで囲む：

```javascript
// server.js
const ssrBody = await renderToString(template, {
  baseUrl: 'http://localhost:3001',
});
const page = `<!DOCTYPE html>
<html lang="ja">
<head>
  <script type="module" src="/packages/state/dist/auto.min.js"></script>
</head>
<body>${ssrBody}</body>
</html>`;
```

### 複数パッケージを使う場合

```javascript
const ssrBody = await renderToString(template, {
  baseUrl: 'http://localhost:3001',
  // 非同期ローダーで渡す: これらのパッケージは純 Node でトップレベル import できない
  bootstraps: [
    async () => (await import('@wcstack/state')).bootstrapState(),
    async () => (await import('@wcstack/fetch')).bootstrapFetch(),
  ],
});
```

## DOM のライブラリ

5.1 から、サーバーは [`@wcstack/happy-dom`](https://github.com/wcstack/happy-dom) の上で描く。happy-dom 21.0.4 に描画のための修正を足した fork で、5.0 までは `happy-dom` そのものだった。ページの HTML は、happy-dom がブラウザと違う読み方をする `<template>` を除いて同じ: 終了タグの無い表の中の `<template>` と、`innerHTML:` の束縛が入れる HTML の中のそれを、ブラウザと同じく読むようになる。1,000 行の一覧は約 1.8 倍、10,000 行の一覧は約 9 倍、最小のページは 1.3 倍の速さで描く。ほかの違いは[その README](https://github.com/wcstack/happy-dom/blob/wcs/v21.0.4/wcstack/README.md) にある。

- **`happy-dom` は、もうサーバーと一緒には入らない。** `happy-dom` を自分で import するプロジェクト（`installGlobals()` に渡す `new Window()`、vitest の `environment: "happy-dom"`）は、自分の依存に書く: `npm install -D happy-dom`。`installGlobals()`・`waitForReady()`・`setInnerHTML()` は、これまでどおりその window の上で動く。
- **happy-dom の window がすでにあるプロセスでは、その window のライブラリで描く。** vitest の `environment: "happy-dom"` の下と、`installGlobals()` の後がそう。要素のクラスは、パッケージが評価されたときの `HTMLElement` を継ぎ、別のライブラリの文書はそれを作れない（`TypeError: Illegal constructor`）。どちらで描くかは、プロセスの最初の描画が決める: 描画してから自分の window でハイドレーションするテストは、先に window を用意する。
- **最初の描画が読み込む。** `@wcstack/server` の import では読まない。数百ミリ秒かかり、`timeoutMs` には数えない。最初の訪問者を待たせたくなければ、サーバーが待ち受けを始める前に 1 ページ描いておく。
- 依存は 1 つの版に固定してある。happy-dom のセキュリティの修正は `@wcstack/server` のリリースで届き、`npm audit` は happy-dom の勧告を fork に当てはめない。

## Cloudflare Workers

4.35 から、`renderToString()` は Cloudflare Workers の実行環境 workerd でも描く。互換フラグ `nodejs_compat` が要る（happy-dom とサーバーは Node の組み込みを import する）。4.34 までは、どの描画も happy-dom の `new Window()` で投げた（`The "contextifiedObject" argument must be an vm.Context`、#852）。

- **`node:vm` がコードを実行できないところでは、window をそれ無しで作る。** happy-dom は、realm の組み込みの値（`Array`、`JSON`、`Promise` など）を、`node:vm` の文脈でスクリプトを実行して各 window に置く。workerd の `node:vm` はコードを実行できないスタブなので、そこではサーバーが同じ値を自分で写す（happy-dom 自身の `GlobalWindow` と同じ形）。Node・Bun・Deno では、これまでどおりに作る。
- **`<wcs-state src>` のモジュールは Worker と一緒にアップロードする。** workerd は Worker と一緒にアップロードしたモジュールしか import せず、それをバンドルのファイルシステムの `/bundle` の下に置く。状態のファイルを別のモジュールとしてアップロードし（wrangler なら `find_additional_modules` と、そのファイルの `ESModule` の規則）、`resolveModule` からそのパスを返す（例: `(url) => "/bundle" + url.pathname`）。描画ごとに import し直すので、状態のオブジェクトをリクエストの間で共有しない。モジュールを残さないための `eval` を workerd は拒むので、描画ごとに 1 つ isolate に残る — 描画が状態の自分のキーに代入した値は残らない（[長時間動くプロセスについて](#rendertostringhtml-string-options-renderoptions-promisestring)）。
- **inline の `<script type="module">` の状態は動かない。** workerd は `data:` URL を import せず、`eval` も拒むので、スクリプトの文字列をモジュールにする道が無い: 描画は、状態をファイルに移すよう言って失敗する。4.34 までは、state 自身のメッセージ（「Module not found: data:…」）が Content-Security-Policy を案内した。
- 描画中の相対 URL の `fetch("/…")` は、Bun と Deno と同じく `baseUrl` で解決する。

手元の `wrangler dev`（互換日付 2026-12-01）で確かめた。デプロイと、happy-dom を含むバンドルがプラットフォームの起動の上限に収まるかは試していない。

## 仕組み

### レンダリングパイプライン

1. **グローバルのセットアップ**: happy-dom の `Window`（[DOM のライブラリ](#dom-のライブラリ)）を作成し、ブラウザグローバル（`document`、`HTMLElement`、`MutationObserver` 等）を `globalThis` に一時的にインストール。4.35 から、サーバーはローダー（ssr-snapshot プロトコル）も置く: `@wcstack/state` は、モジュールで書かれた状態（inline と `src`）をそれに頼み、ローダーがその描画のために評価する。ローダーが `@wcstack/state` に任せた inline の状態は、その `Blob` に `URL.createObjectURL` が付けた URL から import される。4.35 から、描画の間それは読み込みごとに別の base64 の `data:` URL になる。4.34 までは `URL.createObjectURL` を外して state の percent-encoded の `data:` URL に任せていて、Bun は本文に `.` のあるそれを JavaScript として読まなかった。`/` で始まる URL は、`new URL()` でも、4.35 からは `fetch()` でも `baseUrl`（既定は `url` のオリジン）で解決する — 4.34 までは、差し替えた `URL` を使うのは Node の `fetch` だけだった。4.35 から、`node:vm` がコードを実行できないところ（Cloudflare Workers）では window の組み込みの値をそれ無しで置き、`data:` URL を import しないランタイムでは、読めない URL を渡さずに inline の状態を理由を言って失敗させる（[Cloudflare Workers](#cloudflare-workers)）。

2. **SSR モード**: `<html>` 要素に `data-wcs-server` 属性を設定。`@wcstack/state` はこの属性を検出して SSR 動作を有効化。

3. **ブートストラップ**: ユーザー提供の bootstrap 関数を呼び出す（省略時は `bootstrapState()` をデフォルト使用）。

4. **HTML パースとコールバック**: HTML を `document.body` にパースすることで（`setInnerHTML` で — 表の中の `<template>` はブラウザと同じ所に置く）、happy-dom の要素ライフサイクルが発火。各 `<wcs-state>` がデータソースをロードし `$connectedCallback` を実行。`hasConnectedCallbackPromise` を持つ全カスタム要素を安定化ループで待機 — await 後に DOM を再走査し、動的追加された要素も検出（最大 10 回）。

5. **Ready**: `getBindingsReady()` を持つ全カスタム要素クラスのそれを待機（`<wcs-state>` のバインディング構築。`waitForReady` 参照） — テキスト補間、属性マッピング、リスト展開、条件評価。

6. **SSR メタデータ**: `@wcstack/state` が設置したスナップショットビルダー（ssr-snapshot プロトコル）を最終パスとして呼び出す。フォームの値をマークアップに書き込み、各リストの行と描かれた枝をアンカー直後の印付きの領域へ移し、各ルートの `<wcs-state enable-ssr>` の直前に `<wcs-ssr>` 要素を挿入。

7. **クリーンアップ**: 元のグローバルを復元し、happy-dom ウィンドウを閉じる。

### クライアント側のハイドレーション

クライアント側の `@wcstack/state` は `<wcs-ssr>` 要素を検出し、バージョンが自分と同じ major.minor なら以下を行います：
1. 状態を自分のソースから読み込んでスナップショットのデータで上書きし（getter・setter・メソッドはそのまま）、サーバーで実行済みの `$connectedCallback` はスキップ
2. テンプレートをアンカー（`<!--wcs-p:ID-->`）の位置に戻し、テキストのマーカーをバインディングに戻す
3. サーバーの行と枝をその場で引き取り、全バインディングを当てる — その中のカスタム要素は一度だけ接続され、切断されることはない。テンプレートと形の合わなくなったサーバーの行はその場で作り直し、クライアントが描かない行や枝（行が減った、別の枝）はページのバインドが済むとすぐに取り除く
4. 通常のリアクティブバインディングを再開

レンダリング済みの DOM は即座に表示されます — ハイドレーションはインタラクティビティの復元のみを行います。別の major.minor のスナップショットは捨てられ、ページはクライアントで描かれます（[サーバーとクライアントのバージョン](#サーバーとクライアントのバージョン)）。

## ライセンス

MIT
