# @wcstack/server-lite

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`<wcs-state>` のあるページを、サーバーで **DOM を作らずに** 描きます。HTML は [`@wcstack/server`](https://github.com/wcstack/wcstack/tree/main/packages/server) と同じもので、クライアントも同じように引き取ります。

5.2 から。

| | `@wcstack/server` | `@wcstack/server-lite` |
|---|---|---|
| 描くもの | どのページも | 描き方を知っているページ。ほかは、理由を言うエラー |
| サーバーで動くカスタム要素 | どれでも（`bootstraps`） | `<wcs-fetch>` と `<wcs-router>` のパッケージのもの（`elements`）。ほかは書いたまま出力し、クライアントが動かす |
| 使うもの | happy-dom（インストールすると約 20 MB） | `parse5` と `acorn` |
| 1,000 行の一覧（Node 22、1 台で測った値） | 約 68 ms | 約 1.2 ms |

```bash
npm install @wcstack/server-lite
```

```js
import { renderToString } from "@wcstack/server-lite";

const ORIGIN = "https://shop.example"; // 設定から。リクエストからは取らない
const { pathname, search } = new URL(request.url);

const body = await renderToString(`
  <wcs-state enable-ssr>
    <script type="module">
      export default {
        items: [],
        async $connectedCallback() { this.items = await (await fetch("/api/items")).json(); },
      };
    </script>
  </wcs-state>
  <ul><template data-wcs="for: items"><li>{{ .name }}</li></template></ul>
`, { url: ORIGIN + pathname + search });
```

渡すのは `<body>` の中身です。結果は、クライアントのスクリプトを読み込むページの中に置いてください（`@wcstack/server` と同じです）。

## 自分のページは描けるか

**利用者より先に、テストで聞いてください。** `checkPage()` は、ページのコードを何も動かさずに答え、理由をすべて場所付きで返します。

```js
import { checkPage } from "@wcstack/server-lite";

const { ok, reasons } = await checkPage(html, { url, resolveModule });
// { ok: false, reasons: [{ message: 'the property "volume" of <audio>', line: 12, column: 5 }] }
```

`renderToString()` も、ページのコードを動かす前に同じ判定をし、描けなければ `UnsupportedPageError`（`code: "wcs/ssr-unsupported"`、`reasons`）で失敗します。黙って違う HTML を出すことはありません。

**描けるもの**: `{{ }}` とコメントの束縛、`for:`、`if:` / `elseif:` / `else:`、`class.` / `attr.` / `style.`、`html:` / `textContent:`、フォームの部品、HTML の要素のよく使うプロパティ、フィルター、getter、`$listKeys`、`$recursion`、`$connectedCallback`、`$errorCallback`。5.3 から、volume（`<wcs-state mount="p">`）と状態の `$behavior` も描きます。サーバーがデータを JSON で書くページ（[docs/server-frameworks](https://github.com/wcstack/wcstack/blob/main/docs/server-frameworks.ja.md)）も描けます。`$behavior` は、コードに値で書いてください: `{ enableMustache: false }`。

**`location`**: 5.3 から、`url` を渡せば、状態のコード自身が読めます。その `url` だけから、描画ごとに作ります。渡すのは、ブラウザーに見えている URL にしてください。プロキシの後ろでは `request.url` が内側のホスト名や `http:` になっていることが多く、`location.origin` を使うとそれがページに書かれます。`#…` はブラウザーが送らないので、サーバーの `location.hash` は空です。`url` が無いとき、状態が import するファイルの中、`globalThis.location` / `window.location` の形は、5.2 までと同じく断ります。

**断るもの**:

- `document`・`window`・`history` など、DOM の名前を使う状態のコード。状態のモジュールと、そこから相対パスで import するファイルを見ます。イベントからだけ呼ばれるメソッドの中でも断ります。クライアントだけのスクリプトか要素へ移してください
- コンポーネントの定義、マークアップの中の shadow root、`mount=` の無い 2 つ目の `<wcs-state>`、`bind-component`（5.2 までは volume も）
- `state` 以外の `#init=`、ネイティブの要素のスプレッド（`...:`）、コードが計算する `$behavior`（5.2 まではどれも）、`$features`、`$renderedCallback`、`this.$stateElement`
- 知らないプロパティ（`attr.` で同じことが書ける場合が多い）と、DOM でないと分からないもの（`<select multiple>` に束縛した値など）
- ページの書き間違い。クライアントと同じ言葉で言います

状態が import するパッケージの中は見ません。そこで DOM を使っていれば、Node の `document is not defined` で描画が失敗します。

## `<wcs-fetch>` と `<wcs-router>`

サーバーで描く要素のパッケージを渡します。渡さないパッケージのタグは書いたまま出力し、ブラウザで動き始めます。

```js
import { renderToString } from "@wcstack/server-lite";
import { fetchElements } from "@wcstack/fetch/server-lite";
import { routerElements } from "@wcstack/router/server-lite";

const body = await renderToString(html, { url: ORIGIN + pathname + search, elements: [fetchElements, routerElements] });
```

- `<wcs-fetch>` はサーバーで要求を出し、返ってきた値でページを書きます。ある応答から次の `url` が決まる要求も同じです。`timeoutMs` を使い切ったときは、警告（`[wcs/ssr-pending-timeout]`）を出してそれ抜きで書き、クライアントが読み込みます。
- `<wcs-router enable-ssr>` は `url` のルートを描きます。入れ子のルート、パラメータ、レイアウト、fallback、`<wcs-link>` も描きます。guard のあるルートはクライアントに任せます。
- **断るもの**: `for:` / `if:` の中の `<wcs-fetch>` と、`target=` のあるもの。ファイルから読むレイアウト（`<wcs-layout src>`）と shadow root のレイアウト。2 つ目の router。fallback が無く、どのルートにも当たらない URL
- 動かして初めて分かるものは、描画が失敗します。束縛した `target` や、描く間に移動するページ（`navigateUrl`、`navigate()`）です。移動はサーバーのリダイレクトにしてください。
- 3 つのパッケージは同じ版（major.minor）にしてください。違えば、描画がそう言います。`elements` が受け取るものは、まだ公開の API ではありません。自作の要素はここでは描けません。

ほかの要素をサーバーで動かしたいときは、`@wcstack/server` を使ってください。`renderer: "auto"` にすると、同じ `elements` を受け取り、上のページはこの描き方で、[ほかのページは DOM で](https://github.com/wcstack/wcstack/blob/main/packages/server/README.ja.md#dom-を使わない描画)描きます。

## ページを 1 度だけ読む: `compile()`

5.4（未リリース）から。データのほかはどのリクエストでも同じページは、起動時に読んでおけます。リクエストごとに渡すのはデータだけです。

```js
import { compile } from "@wcstack/server-lite";
import orders from "./public/state/orders.js"; // ブラウザーが読むのと同じファイル

const page = compile(`
  <script type="application/json" id="seed"></script>
  <wcs-state mount="page" state="seed"></wcs-state>
  <wcs-state enable-ssr src="/state/orders.js"></wcs-state>
  <ul><template data-wcs="for: page.orders"><li>{{ .name }}</li></template></ul>
`, { states: { "/state/orders.js": orders } });

// リクエストごとに
const body = await page.render({ seed: { orders: await readOrders() } });
```

**import した状態は起動時に 1 度だけ評価され、そのモジュールはリクエストの間で共有されます。** 描画は、状態のオブジェクトの写し（ただのオブジェクトと配列は中まで）を使います。写しの届かない次の所は、すべての利用者で共有になります。リクエストのものを置かないでください。

- ファイルの一番上の変数に、メソッドが書くもの: `let user;`
- 状態が持つ `Map`・`Set`・`Date`・クラスのインスタンス。`$connectedCallback` で作るか、ただのデータにします
- 自分の名前で指したオブジェクト。`const state = { … }; export default state;` のメソッドで `state.count` と書くと、写しではなく元のオブジェクトを読みます。`this.count` と書きます

`renderToString()` はモジュールを描画ごとに評価するので、どれも共有しません。

- HTML は、同じデータを書いたページを `renderToString()` に渡したときと同じで、ブラウザーの動きも同じです。
- `data` は、空の `<script type="application/json" id="…">` の id ごとの値です。`<` をエスケープした JSON で書きます。データの無いブロックも、ページにブロックの無いデータも `TypeError` です。ブロックは、`<template>`・`<svg>`・束縛のある要素の外に置きます。
- `states` のキーは `src=` に書いた文字列そのもの、値はそのファイルが `export default` するものです。ファイルは読まないので、`resolveModule` はありません。inline の `<script type="module">` は断ります。状態はファイルに書いてください。
- 描けないページは、`compile()` が `UnsupportedPageError` を投げるので、起動時に分かります。`render()` で分かるのは 2 つだけです。`<wcs-router>` のルートで変わる所と、ルートの状態がデータブロックのページの `{{ }}` です。
- 状態のコードは読みません。そこには `location` も DOM の名前もありません。`document.title` は描画が失敗し、`typeof document` と `this.$stateElement` は `undefined` です。先に知りたいときは、テストでページとファイルを `checkPage()` に渡します。
- `render(data, options)` は `url`・`baseUrl`・`baseHref`・`timeoutMs` を、`compile(html, options)` は `states` と `elements` を受け取ります。

### ページを保存する（Workers 向け）

5.4（未リリース）から。Cloudflare Workers のように何度も起動する所では、ビルドのときにページを読んで保存しておけます。

```js
// build.js
import { writeFile } from "node:fs/promises";
import { compile } from "@wcstack/server-lite";
await writeFile("orders.page.json", JSON.stringify(compile(html, { states })));

// server.js
import { revive } from "@wcstack/server-lite/compiled";
import saved from "./orders.page.json" with { type: "json" };
const page = revive(saved, { states }); // page.render(…) は上と同じ
```

`@wcstack/server-lite/compiled` は、HTML の解析器もコードの解析器も読み込みません。`@wcstack/state/string` と合わせて、最小化と gzip の後で約 45 KB です（パッケージ全体では約 129 KB）。HTML は同じです。

- `html:` か `innerHTML:` の束縛があるページは断ります。値を描画のたびに HTML として解析するからです。そのページには `compile()` を使ってください。
- ファイルを読めるのは、保存したのと同じ版（major.minor）だけです。更新したら保存し直してください。
- `states` と `elements` は両方に渡します。ファイルに入るのはページだけで、そこから読んだものは入りません。
- Workers では、互換フラグの `nodejs_als` か `nodejs_compat` を付けてください。workerd・Bun・Deno で動かしました。

## オプション

| オプション | |
|---|---|
| `url` | リクエストの URL。状態の `fetch("/…")` はその origin へ行き、相対の `src=` は `/` から解決する。origin は設定から取ってください。`request.url` のホスト名は `Host` ヘッダーで、送る側が決められるので、`fetch("/…")` がよそへ行きます |
| `baseUrl` | `fetch("/…")` を別の origin へ向ける。`url` が無ければ `src=` にも使う |
| `baseHref` | ページの `<base href>`。相対の `src=` に使う（既定は `/`） |
| `elements` | サーバーで描く要素のパッケージ: `fetchElements`、`routerElements` |
| `resolveModule` | `(url) => path`: `<wcs-state src>` のローカルのファイル |
| `timeoutMs` | 1 回の描画の上限。既定は 30,000、`0` で無制限 |

- `bootstraps` はありません（渡すと `TypeError`）。DOM に要素を定義するものだからです（`elements` を使います）。`concurrent` もありません。ページのものを `globalThis` に置かないので、いつも同時に描けます。
- 状態のモジュールは描画ごとに評価し直すので、リクエストの間でデータは共有されません。`.js` / `.mjs` のファイルは、変われば次の描画で読み直します。
- `url` か `baseUrl` を渡した最初の描画で、`globalThis.fetch` にアクセサを置きます。描画の外のコードには、元の `fetch` が見えます。
- Node 22 以降。Cloudflare Workers では、[保存したページ](#ページを保存するworkers-向け)を使ってください。

## Node を使わずに描く

5.4（未リリース）から、`dist/embedded.js` は同じ描画を 1 つのスクリプトにしたものです。ほかの言語のサーバーの中で動く JavaScript エンジン（Ruby の `mini_racer`、Rust や PHP の QuickJS、Go の goja）で使います。Node もファイルも通信も要りません。テストは、Node の無い V8 と QuickJS で動かしています。

ファイルを 1 度だけ評価すると、`WcsServerLite` ができます。

```js
WcsServerLite.start(page, optionsAsJson);
// エンジンに残っているジョブを動かしてから（V8 と goja は、呼び出しが戻るときに済んでいる）、読む
WcsServerLite.done      // false なら、状態が来ないものを待っている
WcsServerLite.html      // ページ
WcsServerLite.error     // "" か、描けなかった理由
WcsServerLite.warnings  // 失敗した束縛。1 行に 1 つ
```

| オプション | |
|---|---|
| `url` | リクエストの完全な URL。必須 |
| `files` | `<wcs-state src>` の `.js` と `.json` のファイル: `{ "/assets/cart.js": "export default { … }" }` |
| `slots` | ページの `%%名前%%` を埋めるもの: `{ "seed": { "items": [] }, "token": "…" }` |

```html
<script type="application/json" id="seed">%%seed%%</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state enable-ssr src="/assets/cart.js"></wcs-state>
<input type="hidden" name="token" value="%%token%%">
```

- **リクエストごとに違うものは `slots` に入れてください。** ページは、文字が同じなら 1 度しか読みません。読むのが仕事の大半です。`<script>` の中身がそれだけなら JSON として、ほかの所ではエスケープした文字として書きます。データの中にある `%%名前%%` は、そのまま残ります。
- **`error` のときも、`html` をそのまま返せます。** `slots` を埋めて `enable-ssr` を外した元のページで、ブラウザーが描きます。
- **1 つのエンジンで描くのは、一度に 1 ページです。** 同時に描くには、エンジンを増やしてください。
- **状態のファイルは、ほかのファイルを import できません。** 1 つにまとめてください。`fetch` と、時間を指定した `setTimeout` はエラーになります。データは渡してください。`<wcs-fetch>` と `<wcs-router>` は、書いてあるまま出します。
- **`Intl` の無いエンジン**（QuickJS、goja）で書式を付けられるのは、英語・日本語・中国語・韓国語のただの数だけです。ほかの言語、通貨、日付は `error` になり、ブラウザーが描きます。

Rails での例は [docs/research/rails-integration/in-process](https://github.com/wcstack/wcstack/tree/main/docs/research/rails-integration/in-process) にあります。

## `@wcstack/server` と違ってよいところ

属性の順、空の `class`、スタイルの値の書き方（`url(a.png)` に引用符を付けない）、残したテンプレートの id です。どれもクライアントには影響しません。

設計は [docs/server-lite-design.ja.md](https://github.com/wcstack/wcstack/blob/main/docs/server-lite-design.ja.md) にあります。
