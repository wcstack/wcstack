# 研究: Laravel・Go・Rust との連携
<!-- doc-status: proposal — not built or not decided; do not write code as if it were -->

[English](./server-languages-study.md)

- **状態**: 2026-12-29 の調査と試作の記録。5.3.0 で確かめた。描くためのファイルを配ることは決まり、ほかは決めていない。
- **一言で**: 3 つとも、今の wcstack のままで組み合わせられる。一覧の行を 2 度書かずに最初の画面から出すことも、Node なしでできた。
- **関連**: Laravel の基本は[ガイド](./server-frameworks/laravel.ja.md)、Rails での同じ問いは[Rails の研究](./rails-integration-study.ja.md)。

## 1. 確かめたこと

[使用例の注文アプリ](../examples/server-frameworks/README.ja.md)を、Go（標準の `net/http` と `html/template`）と Rust（axum と askama）でも書いた。`order.js`・`orders.js`・`style.css` は 1 文字も変えていない。さらに 3 つの言語で、注文の一覧を 3 つの描き方で出した。

| 描き方 | 行を描くもの | 行を書く所 | JS が届く前の行 |
|---|---|---|---|
| ブラウザー | wcstack | テンプレート | 0 |
| [`markup-1`](./server-markup-format.ja.md) | その言語のテンプレート | テンプレートと行の 2 か所（1 つの部品で共有） | 3 |
| JS エンジン | アプリの中で動く `@wcstack/server-lite` | テンプレートだけ | 3 |

使用例の e2e テスト 9 件を、3 言語 × 3 つの描き方の 9 通りに通した。81 件すべて成功した（Chromium）。サーバーが描いた行は、どの言語でも同じ要素のまま wcstack に引き継がれ、警告は出なかった。

## 2. 言語ごとの注意

### Go

- **`html/template` は、テンプレートに書いた HTML のコメントを消す。** `markup-1` の印はコメントなので、書いても出力に残らない。印は値として出す。

  ```go
  "mark": func(name string) template.HTML { return template.HTML("<!--" + name + "-->") },
  ```
  ```html
  {{mark "wcs-rows"}}{{range .Rows}}{{mark "wcs-row"}}{{template "row" .}}{{end}}{{mark "wcs-end"}}
  ```
- **空の一覧は `null` になる。** nil のスライスの JSON は `null` で、`this["page.orders"].length` が失敗する。`[]order{}` で始める。
- **JSON の名前は構造体のタグで決める。** タグが無いと `Name` のように大文字で始まる。
- JSON の埋め込みは `<script type="application/json">{{.}}</script>` だけでよい。`<` も `html/template` が書き換える。
- CSRF は標準の `http.CrossOriginProtection` で足りる。トークンを `<wcs-fetch-header>` で渡す必要が無い。
- `embed` で、テンプレートと状態のファイルを実行ファイル 1 つに入れられる。

### Rust

- **askama の JSON は `{{ seed|json|safe }}` と書く。** `json` が `<` を書き換えるので安全。`safe` が無いと引用符まで書き換わり、JSON として読めない。コメントは残るので、`markup-1` の印はそのまま書ける。
- maud にはコメントの書き方が無い。印も JSON も `Html::from_already_escaped` で出し、JSON の `<` は自分で `\u003c` にする。
- CSRF は `tower-http` 0.7 の `CsrfLayer` で足りる。

### Laravel

- 今のガイドのままで問題は無かった。`markup-1` も Blade の `@include` で書ける。
- PHP の中で描く形は FFI を使う。Web の PHP では初期設定で使えず（`ffi.enable=preload`）、許さないホスティングもありうる。

## 3. Node を使わずに、行を 1 か所だけに書いて描く

状態のファイルは JavaScript なので、行の計算まで任せるには JS エンジンが要る。`@wcstack/server-lite` を 1 つのファイル（420 KB、gzip で 127 KB）にまとめ、JS エンジンで動かした。[試作](./research/server-languages/)。

| 言語 | JS エンジン | 組み込み方 |
|---|---|---|
| Rust | QuickJS（`rquickjs`） | クレート。実行ファイル 3.5 MB |
| Go | goja（Go だけで書かれている） | モジュール。C コンパイラーは不要で、実行ファイル 17 MB |
| Laravel | QuickJS | Rust で作った共有ライブラリ（2 MB）を FFI で呼ぶ |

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
| Go | 0.3 / 9,970 | 0.7 / 6,867 | 3.3 / 471 |
| Rust | 0.1 / 19,465 | 0.1 / 22,085 | 1.8 / 1,387 |
| Laravel | 5.7 / 195 | 5.9 / 176 | 7.8 / 138 |

**数十行なら JS エンジンで足りる。数百行を超える一覧や、アクセスの多い Go・Rust のページは `markup-1` が向く。** Laravel ではページ自体に約 6 ms かかるので、差は小さい。

php-fpm では、プロセスごとに最初の 1 回だけ 51〜70 ms、その後は 1.1〜1.6 ms だった（3 行）。

### わかった 3 つの条件

配るファイルを作るなら、次の 3 つを満たす必要がある。

1. **テンプレートとデータを分けて受け取る。** 今の `renderToString()` は、データも入った HTML を 1 つ受け取る。データが違えば HTML も違うので、読んだ結果を使い回せない。試作で分けると、QuickJS の 1,000 行は 243 ms から 73 ms に、3 行は 8.6 ms から 0.9 ms になった。Node の server-lite も、同じ HTML なら 1,000 行で 6.4 ms、データが違うと 12.1 ms だった。メモリーも増えない: 3,000 回描いて 10 MB のままだった。
2. **`Intl` が無いことを前提にする。** QuickJS にも goja にも無い。何もしないと、`locale` の桁区切りは QuickJS で付かず、goja では空になった。試作は、3 桁区切りの英語・日本語などの数値だけを自分で書き、ほかの言語と日付は失敗にする。
3. **束縛の失敗を呼び出し側へ返す。** 今は、フィルターが失敗すると `console.error` に出し、そこを空にして HTML を返す。サーバーのログを見なければ気づけない。試作はこれを失敗として返し、アプリは元のページを出してブラウザーに描かせる。

## 4. 次に決めること

勧める順に並べる。

1. **Node 以外で動くファイルを `server-lite` に足す。** 作者が 2026-12-29 に、Rails の研究の問いへの答えとして選んだ。3 の条件を満たす形を勧める。
2. **Go と Rust のガイドを足すか。** アプリはできていて、テストも通る。2 の注意、とくに Go のコメントの件は、`markup-1` の文書にも要る。
3. **Laravel 用のパッケージ。** FFI を使えない環境があるので急がない。今は `markup-1` か、隣に置いた Node を勧める。

## 5. 確かめていないこと

- Firefox と Safari、Turbo や Livewire との組み合わせ
- FrankenPHP などの常駐する PHP、V8 を Go・Rust に組み込む形、Go の templ
- 終わらない状態のコードを止めること。試作には時間の上限が無い
- `<wcs-fetch>` と `<wcs-router>` をサーバーで動かすこと。試作には通信が無く、データはアプリが渡す

測ったのは 4 コアの Linux 1 台で、ほかの処理も動いていた。Go 1.27.5、Rust 1.100、PHP 8.3.6、goja 2026-12-28 版、rquickjs 0.15。
