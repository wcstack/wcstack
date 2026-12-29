# 設計: 先に読んでおくページ（`@wcstack/server-lite` の `compile`）
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

[English](./server-lite-page-design.md)

- **状態**: §8 は、2026-12-29 に勧めのとおり決まった。すべて作った（5.4、未リリース。使い方は [README](../packages/server-lite/README.ja.md#ページを-1-度だけ読む-compile)）。
- **一言で**: ページの HTML と状態を起動時に 1 度だけ読み、リクエストごとにはデータだけを渡して描く。読んだ結果はファイルに保存でき、保存したものからは HTML の解析器もコードの解析器も使わずに描ける。
- **根拠**: 2026-12-29 の試作。数字はその実測（Node 22）で、製品のコードの数字ではない。

---

## 1. 何のためか

`renderToString(html, options)` は、描くたびにページ全体の HTML を受け取る。データの JSON を外して解析を使い回すようにしたので、描く速さの差は、もう小さい。残っているのは、次の 3 つ。

| | `renderToString` | この設計 |
|---|---|---|
| 起動から最初の描画まで | 約 50 ms | 約 26 ms |
| サーバーのコード（最小化して gzip） | 131 KB | 45 KB |
| 1 回の描画（20 行 / 1,000 行） | 0.18 / 4.8 ms | 0.12 / 4.8 ms |
| Workers で、状態のモジュール | 描画ごとに 1 つ残る | 残らない（描画の中で import しない） |

- 起動と大きさは、Workers のように、短い寿命で何度も起動する所で効く。右の列の 2 つは、保存したページ（§4）を使ったときの値。
- 長く動く Node のサーバーでは、`renderToString` のままでよい。
- 上の表は試作の数字。作ったものでは（2026-12-29、別の小さなページ）、起動から最初の描画までが 29 ms（`renderToString` は 36 ms）、コードが 45 KB（同 129 KB）、1 回の描画が 0.09 / 2.7 ms。
- workerd では、20 行のページを 15,000 回描いても、メモリは約 290 MB で止まった（起動時は 155 MB）。`./compiled` と `@wcstack/state/string` のコードに `import()` は無い。

`<wcs-state>` の要素（Shell）を外して中のエンジン（Core）だけで描くことは、`server-lite` がすでにしている。この設計で変わるのは、その手前だけ。

## 2. 使い方

```js
import { compile } from "@wcstack/server-lite";
import orders from "./public/state/orders.js"; // ブラウザーが読むのと同じファイル

const page = compile(`
  <script type="application/json" id="seed"></script>
  <wcs-state mount="page" state="seed"></wcs-state>
  <wcs-state enable-ssr src="/state/orders.js"></wcs-state>
  <ul><template data-wcs="for: page.orders"><li data-wcs="textContent: .name"></li></template></ul>
`, { states: { "/state/orders.js": orders } });

app.get("/orders", async (c) => c.html(layout(await page.render({ seed: { orders: await db.orders() } }))));
```

- `compile(html, { states, elements })` は同期で、描けないページなら、`renderToString` と同じ `UnsupportedPageError`（理由と場所つき）を投げる。起動時に分かる。`render` まで分からないのは 2 つ: URL から準備するパッケージ（router）のあるページは、描き方がルートで変わる。ルートの状態がデータブロックのページの `{{ }}` は、読むかどうかをデータの `$behavior` が決める。
- `states` のキーは、`<wcs-state src>` に書いた文字列そのもの。URL の解決もファイルの読み込みもしないので、`baseUrl`・`baseHref`・`resolveModule` は要らない。`states` に無い `src` は、描けない理由になる。
- `page.render(data, { url, baseUrl, timeoutMs })` の `data` は、`<script type="application/json" id="…">` の id ごとの値。HTML には空で書いておく。JSON への変換と `<` のエスケープは `render` がするので、書き忘れが無い。`<template>`・`<svg>`・束縛のある要素の中のブロックは断る。そこでは、中身がそのまま書かれない。
- 空のブロックに `data` が無い、`data` の id がページに無い、は、どちらもエラー。片方だけ直した間違いが、空のページにならない。
- HTML のほかの所は、描くたびに変えられない。変わる値は状態から束縛する。ページの外側（`<head>` や共通の枠）は、これまでどおり呼び出し側が書く。

出す HTML は、同じデータを書いたページを `renderToString` に渡したときと同じ。ブラウザーの側は何も変わらない。

## 3. 状態は import したものの写し

状態のオブジェクトは起動時に 1 度だけ評価され、すべてのリクエストが同じものを指す。エンジンは状態へ書くので、そのまま使うと、前の利用者のデータが次のページに出る。描画ごとに写しを作る。

- 写し方は `createHeadlessState` と同じ（[headless-state-design.ja.md](./headless-state-design.ja.md)）: getter はそのまま、オブジェクトと配列は中まで写し、クラスのインスタンス・`Date`・関数は共有する。同じ関数を使い、もう 1 つは書かない。
- `data` は写さない。状態は、ページに書く JSON を読み直して作る。呼び出し側がキャッシュしたものを渡しても描画は書き換えず、`Date` や `undefined` も、ブラウザーが読むものとサーバーで同じになる。

`renderToString` は、モジュールを描画ごとに評価し直す。そこが違うので、次のものは、この使い方に向かない。

| 状態のコード | `renderToString` | `compile` |
|---|---|---|
| 一番上の変数（`let n = 0`）に書く | 描画ごとに新しい | **リクエストの間で共有される** |
| 評価のときに `crypto.randomUUID()` や時刻を読む | 描画ごと | 起動時の 1 つ |
| `Map`・`Set`・`Date`・クラスのインスタンスを持ち、それを変える | 描画ごとに新しい | **リクエストの間で共有される** |
| 自分のオブジェクトを名前で指す（`const s = { … }` の `s.a`） | 描いているもの | 元のもの。描いている写しではない |
| `location` を読む | `url` から作ったもの | 渡せない。`ReferenceError` |
| `document` などの DOM の名前を読む | 描く前に断る | 描いている途中の `ReferenceError`（`typeof document` は `undefined`） |
| `this.$stateElement` を読む | 描く前に断る | `undefined` |

太字の行は、利用者のデータが混ざる原因になる。1 つ目は import したオブジェクトからは見つけられないので、どちらも、文書の、使い方のすぐ下に書く。下の 3 行を先に見つけたいときは、テストで `checkPage()` に同じページとファイルを渡す。`checkPage()` はこれまでどおりコードを読む。

## 4. 保存したページ

```js
// ビルド時
await writeFile("orders.page.json", JSON.stringify(compile(html, { states })));
// 実行時: parse5 も acorn も読み込まない
import { revive } from "@wcstack/server-lite/compiled";
const page = revive(saved, { states: { "/state/orders.js": orders } });
```

- 保存するのは、読んだ HTML の木（`toJSON()`）と版だけ。描き方は関数なので保存できず、`revive` が木から組み立て直す。
- 版（major.minor）が違えば `revive` はエラー。木の形は公開の約束にしない。
- `html:` の束縛は、値を描くたびに HTML として解析する。解析器の無い `revive` では描けないので、その束縛があるページは、`revive` が理由つきで断る。`compile` では描ける。
- `elements`（`fetchElements`・`routerElements`）は、`compile` と `revive` の両方で受け取る。要素の準備は木とリクエストの URL だけを見るので、変えずに済んだ。

## 5. コードの置き場所

- `packages/server-lite/src/compile.ts` に `compile`、`src/compiled.ts` に `revive`（新しい入口 `./compiled`）、共通のページは `src/compiledPage.ts`。`./compiled` が parse5 と acorn を読み込まないことを、`src` の import をたどるテストで守る。
- 描く所（`@wcstack/state/string` の `compilePage` と `drawPage`）は、そのまま使う。`packages/state` に足すのは 2 つだけ: 写しを作る関数を `./string` からも使えるようにし、`compilePage` が、解析器が無ければ `html:` の束縛を断るようにする。ブラウザーが読むファイルは変わらない。
- `@wcstack/server` の `renderer: "auto"` には入れない。あちらはどのページも描く約束で、断るページを happy-dom に回すには、HTML 全体が要る。

## 6. 正しさの確かめ方

1. 既存のページの一覧とランダムなページを、`compile` と、保存して `revive` したものでも描き、`renderToString` の HTML と比べる。
2. 1 つのページを同時に何度も描き、データが混ざらないこと、`states` と `data` に渡したものが変わらないことを見る。
3. Node・Bun・Deno・workerd で 1 本ずつ動かす。workerd では、描き続けてもモジュールが増えないことを見る。

## 7. 進め方

1. `compile` と `page.render`（README と `docs/server-frameworks/hono` に使い方）。
2. `revive` と `./compiled`、workerd での測定。

それぞれ 1 本の PR。新しい入口が増えるので、minor（5.4）に入れる。

## 8. 決まったこと（2026-12-29、勧めのとおり）

| | 勧め | 別の案 |
|---|---|---|
| 名前 | `compile` / `page.render` / `revive` | `definePage` など |
| 一番上の変数が共有されること | 文書で知らせる | `states` に `() => ({ … })` の形も受け取り、描画ごとに作る。ただし、ブラウザーが読むファイルをそのまま使えなくなる |
| 保存したページ（§4） | 作る。起動と大きさの差は、ほとんどここから出る | `compile` だけにする |
