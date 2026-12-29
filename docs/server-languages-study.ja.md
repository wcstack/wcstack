# 研究: Laravel（PHP・Go・Rust）との連携
<!-- doc-status: proposal — not built or not decided; do not write code as if it were -->

[English](./server-languages-study.md)

- **状態**: 2026-12-29 の調査と試作の記録。5.3.0 で確かめた。描くためのファイルを配ることは決まり、ほかは決めていない。
- **対象**: PHP の Laravel と、Laravel が 2026 年 12 月に公開した公式の [Laravel Go と Laravel Rust](https://laravel.com/docs)（どちらもベータ、0.7.0）。
- **一言で**: 3 つとも、今の wcstack のままで組み合わせられる。一覧の行を 2 度書かずに最初の画面から出すことも、Node なしでできた。サーバーの型を画面の検査に使うこともできる。
- **関連**: Laravel の基本は[ガイド](./server-frameworks/laravel.ja.md)、Rails での同じ問いは[Rails の研究](./rails-integration-study.ja.md)。

## 1. 確かめたこと

[使用例の注文アプリ](../examples/server-frameworks/README.ja.md)を、Laravel Go と Laravel Rust でも書いた。どちらも新しいアプリの初期設定は Inertia と React だが、ここではビューで HTML を出す。`order.js`・`orders.js`・`style.css` は 1 文字も変えていない。さらに 3 つの Laravel で、注文の一覧を 3 つの描き方で出した。

| 描き方 | 行を描くもの | 行を書く所 | JS が届く前の行 |
|---|---|---|---|
| ブラウザー | wcstack | ビュー | 0 |
| [`markup-1`](./server-markup-format.ja.md) | Laravel のビュー | ビューと行の 2 か所（1 つの部品で共有） | 3 |
| JS エンジン | アプリの中で動く `@wcstack/server-lite` | ビューだけ | 3 |

使用例の e2e テスト 9 件を、3 つの Laravel × 3 つの描き方の 9 通りに通した。81 件すべて成功した（Chromium）。サーバーが描いた行は、どの Laravel でも同じ要素のまま wcstack に引き継がれ、警告は出なかった。

## 2. Laravel ごとの注意

テンプレートの言語が 3 つとも違うので、Blade の書き方はそのまま移せない。

| | PHP | Go | Rust |
|---|---|---|---|
| ビュー | Blade | Go の `html/template` | MiniJinja |
| JSON の埋め込み | `@json($seed)` | `{{.Seed}}` | `{{ seed\|tojson }}` |
| `markup-1` の印（コメント） | そのまま書ける | **消える** | そのまま書ける |
| CSRF のトークン | `{{ csrf_token() }}` | `{{csrfToken}}` | `{{ csrf_token() }}` |
| トークンが合わないとき | 419 | 403 | 403 |

### 3 つに共通

- **CSRF のトークンは、PHP のガイドと同じく `<wcs-fetch-header name="X-CSRF-TOKEN">` で渡す。** Laravel Go と Laravel Rust は `Sec-Fetch-Site: same-origin` のリクエストをトークンなしでも通す。ただし、公式の文書によると、暗号化していない HTTP ではブラウザーがこのヘッダーを送らない。渡しておけば、どちらでも動く。
- **`Accept: application/json` も渡す。** 検証の失敗が、リダイレクトでなく 422 の JSON で返る。

### Laravel Go

- **ビューに書いた HTML のコメントは消える。** `markup-1` の印はコメントなので、書いても出力に残らない。`bootstrap/app.go` の `ViewFuncs` に関数を足し、値として出す。

  ```go
  "mark": func(name string) template.HTML { return template.HTML("<!--" + name + "-->") },
  ```
  ```html
  {{mark "wcs-rows"}}{{range .Rows}}{{mark "wcs-row"}}{{template "row" .}}{{end}}{{mark "wcs-end"}}
  ```
- **`<script type="application/json">` の中では、`json` を使わず値をそのまま書く。** `json` は属性のための関数で、`<script>` の中では引用符の付いた文字列になる。
- **空の一覧は `null` になる。** nil のスライスの JSON は `null` で、`this["page.orders"].length` が失敗する。`[]Order{}` で始める。
- **JSON の名前は構造体のタグで決める。** タグが無いと `Name` のように大文字で始まる。

### Laravel Rust

- **`<script type="application/json">` の中では、`js` でなく `tojson` を使う。** `js` は JavaScript のための書き方で、``JSON.parse(`…`)`` という式を出す。JSON として読めないので、状態が空のままになり、小計が出ない。`tojson` も `<` を書き換えるので安全。
- **渡していない値を書くと 500 になる。** `markup-1` で `for:` の中に置く空の行には、`{'id': '', 'name': '', 'total': 0}` のように全部の値を渡す。
- **ビューは実行ファイルに入らない。** `resources/` も一緒に配る。Laravel Go では入る。

### Laravel（PHP）

- 今の[ガイド](./server-frameworks/laravel.ja.md)のままで問題は無かった。`markup-1` も Blade の `@include` で書ける。
- PHP の中で描く形は FFI を使う。Web の PHP では初期設定で使えず（`ffi.enable=preload`）、許さないホスティングもありうる。

## 3. Node を使わずに、行を 1 か所だけに書いて描く

状態のファイルは JavaScript なので、行の計算まで任せるには JS エンジンが要る。`@wcstack/server-lite` を 1 つのファイル（420 KB、gzip で 127 KB）にまとめ、JS エンジンで動かした。[試作](./research/server-languages/)。

| | JS エンジン | 組み込み方 |
|---|---|---|
| Laravel Rust | QuickJS（`rquickjs`） | クレート。アプリ全体の実行ファイルは 28 MB |
| Laravel Go | goja（Go だけで書かれている） | モジュール。C コンパイラーは不要で、アプリ全体の実行ファイルは 57 MB |
| Laravel（PHP） | QuickJS | Rust で作った共有ライブラリ（2 MB）を FFI で呼ぶ |

Go では wasm の QuickJS（`qjs`）も動いた。速さは goja とほぼ同じで、起動は約 0.8 秒と遅い。

### 速さ

一覧 1 回を描く時間（ミリ秒）。QuickJS はデータを毎回変え、Node と goja は同じデータで測った。

| 行数 | Node（V8）を隣に置く | QuickJS（Rust） | goja（Go） |
|---|---|---|---|
| 3 | 0.6 | 0.9 | 2.1 |
| 100 | 1.4 | 8.4 | 17 |
| 1,000 | 9.3 | 73 | 156 |

Node の値は、HTTP で往復した時間を含む。エンジンの起動は QuickJS が約 40 ms、goja が約 120 ms で、1 度だけかかる。

注文 10 件のページ全体（中央値、ミリ秒）と、8 並列での毎秒のページ数:

| | ブラウザーが描く | `markup-1` | JS エンジン |
|---|---|---|---|
| Laravel Go | 1.2 / 3,016 | 1.3 / 2,297 | 4.2 / 351 |
| Laravel Rust | 1.7 / 2,701 | 1.8 / 2,554 | 3.6 / 762 |
| Laravel（PHP） | 5.8 / 186 | 6.1 / 183 | 7.7 / 148 |

どれも本番の設定で測った。セッションは、Go と Rust ではファイルに置いた。PHP は組み込みのサーバー（1 プロセス）なので、毎秒のページ数はほかの 2 つと比べられない。

**数十行なら JS エンジンで足りる。数百行を超える一覧や、アクセスの多い Go・Rust のページは `markup-1` が向く。** PHP ではページ自体に約 6 ms かかるので、差は小さい。

php-fpm では、プロセスごとに最初の 1 回だけ 51〜70 ms、その後は 1.1〜1.6 ms だった（3 行）。

### わかった 3 つの条件

配るファイルを作るなら、次の 3 つを満たす必要がある。5.4（未リリース）から、3 つを満たすファイルが `@wcstack/server-lite` に入る（[使い方](../packages/server-lite/README.ja.md#node-を使わずに描く)）。

1. **テンプレートとデータを分けて受け取る。** 今の `renderToString()` は、データも入った HTML を 1 つ受け取る。データが違えば HTML も違うので、読んだ結果を使い回せない。試作で分けると、QuickJS の 1,000 行は 243 ms から 73 ms に、3 行は 8.6 ms から 0.9 ms になった。Node の server-lite も、同じ HTML なら 1,000 行で 6.4 ms、データが違うと 12.1 ms だった。メモリーも増えない: 3,000 回描いて 10 MB のままだった。
2. **`Intl` が無いことを前提にする。** QuickJS にも goja にも無い。何もしないと、`locale` の桁区切りは QuickJS で付かず、goja では空になった。試作は、3 桁区切りの英語・日本語などの数値だけを自分で書き、ほかの言語と日付は失敗にする。
3. **束縛の失敗を呼び出し側へ返す。** 今は、フィルターが失敗すると `console.error` に出し、そこを空にして HTML を返す。サーバーのログを見なければ気づけない。試作はこれを失敗として返し、アプリは元のページを出してブラウザーに描かせる。

## 4. 型情報を共有する

**サーバーの型を 1 か所に書き、画面の束縛と状態のコードの間違いを、実行する前に見つけられる。** wcstack に足すものは無く、今の `@wcstack/typescript` と `@wcstack/lint` でできる。注文の一覧で試した。

```text
サーバーの型 → TypeScript の型 → 状態のファイルの JSDoc → wcstack.manifest.json → HTML の検査
             生成の道具                                 wcs-schema          wcs-validate
```

### サーバーの型を書き出す

Laravel Go と Laravel Rust の 0.7.0 の文書には、TypeScript の型を書き出す機能が無い。その言語の道具を使う。試したのは次の 3 つ。

| | 試した道具 | 型の元 | 注意 |
|---|---|---|---|
| PHP | `spatie/laravel-typescript-transformer` 3.4.0 | `#[TypeScript]` を付けたクラス | 画面へもそのクラスを渡す。配列を渡すと、型と中身が離れても気づけない |
| Go | `tygo` 0.2.21 | 構造体と `json` タグ | 埋め込んだ構造体は、JSON と違って入れ子の型になる。`omitempty` は `?` になる |
| Rust | `ts-rs` 12 | `#[derive(TS)]` を付けた構造体 | `u64` は `bigint` になり、検査から外れる。`#[ts(type = "number")]` を付ける |

ほかに、Laravel 公式の Wayfinder（PHP）がモデルや検証の規則の型も出す版をベータで公開している。Laravel Rust には `laravel-rust-typegen`、Laravel Go には `laravel-go-typescript-transformer` という、個人が作った道具がある。この 3 つは動かしていない。

### 状態のファイルに付ける

ビルドは要らない。型は JSDoc に書き、実行時には何も読み込まない。

```js
const defineState = /** @type {typeof import("@wcstack/state/define").defineState} */ ((state) => state);

export default defineState({
  /** サーバーが `page` に入れるもの。 @type {import("../gen/app").OrdersPage} */
  page: /** @type {any} */ (undefined),

  /** @returns {string} */
  get "page.orders.*.action"() {
    return this["page.orders.*.collected"] ? "Mark as waiting" : "Mark as collected";
  },
});
```

`page` の値は `<wcs-state mount="page">` が入れるので、`undefined` のままでよい。

### 検査する

```bash
npx tsc --noEmit                                    # 状態のコード
npx wcs-schema check public/orders.js               # サーバーの型が変わったのに、manifest が古い
npx wcs-validate --strict --root=site site/*.html   # 画面の束縛（サーバーが返した HTML）
```

| 間違い | 見つけたもの |
|---|---|
| 束縛の打ち間違い（`.sumary`） | `wcs-validate` の error。一覧が空のページでも見つかる |
| サーバーで `summary` の名前を変えた | `wcs-schema check` が終了コード 1。manifest を作り直すと、束縛が error |
| 状態のコードの打ち間違い（`this["page.orders.*.colected"]`） | `tsc` のエラー |

manifest が無いと、空の一覧では正しい束縛にも警告が出て、打ち間違いと区別できない。型を付けた `orders.js` は、3 つの Laravel × 3 つの描き方で e2e 81 件に通った。

### 気をつけること

- **`tsc` を先に動かし、`wcs-schema` の警告を読む。** 型のファイルが見つからないと `page` は「何でもよい」になり、検査は通ってしまう。5.3 までの `wcs-schema` は何も言わず、5.4（未リリース）からは警告する。
- **5.3 までは、Blade などのテンプレートを直接検査するとき、manifest の `stateSource` を消す。** `src="{{ asset('orders.js') }}"` と比べられず、manifest が当たらなかった（検査していないという info だけが出る）。5.4（未リリース）からは中に書かれた名前と比べるので、消さなくてよい。行の番号などをテンプレートで作るパスは error になるので、確かなのはサーバーが返した HTML の検査。
- **`this` を読む getter には `@returns` を書く。** 書かないと型が `any` になり、中の打ち間違いが見つからない。
- **組み立てたパスは型が付かない。** `` state[`page.orders.${row}.collected`] `` は `strict` でエラーになる。`state.$resolve("page.orders.*.collected", [row], value)` と書く。
- `$getAll` に渡すパスと、`<wcs-fetch>` の応答（`event.detail`）は検査されない。

## 5. 次に決めること

勧める順に並べる。

1. **Node 以外で動くファイルを `server-lite` に足す。** 作者が 2026-12-29 に、Rails の研究の問いへの答えとして選んだ。3 の条件を満たす形を勧める。
2. **Laravel Go と Laravel Rust のガイド。** 作者が 2026-12-29 に選び、足した（[Go](./server-frameworks/laravel-go.ja.md)、[Rust](./server-frameworks/laravel-rust.ja.md)）。どちらもベータなので、正式版が出たら見直す。
3. **PHP の Laravel 用のパッケージ。** FFI を使えない環境があるので急がない。今は `markup-1` か、隣に置いた Node を勧める。

## 6. 確かめていないこと

- Firefox と Safari、Turbo や Livewire との組み合わせ
- Inertia のページの中で wcstack を使う形、データベースを使うアプリ、`laravel new` の対話（ひな形は配布物から使った）
- FrankenPHP などの常駐する PHP、V8 を Go・Rust に組み込む形
- 終わらない状態のコードを止めること。試作には時間の上限が無い
- `<wcs-fetch>` と `<wcs-router>` をサーバーで動かすこと。試作には通信が無く、データはアプリが渡す

測ったのは 4 コアの Linux 1 台で、ほかの処理も動いていた。Laravel Go 0.7.0、Laravel Rust 0.7.0、Go 1.27.5、Rust 1.100、PHP 8.3.6、goja 2026-12-28 版、rquickjs 0.15。
