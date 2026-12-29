# 設計: DOM を使わないサーバー描画（`@wcstack/server-lite`）
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

[English](./server-lite-design.md)

- **状態**: 5.2 に入った（2026-12-28、著者の「すすめて」により、§9 は勧めのとおり）。§8 の 1〜4 は済んだ。そこで決まったことは §10〜§13。`@wcstack/server-lite` は 5.2 から使える（5.1.0 では動かない。`@wcstack/state` 5.1.0 に `./string` が無いため）。
- **一言で**: happy-dom を使わずに、`@wcstack/server` と同じ HTML を文字列で組み立てる。描けないページは、黙って違う HTML を出さず、理由を言うエラーにする。
- **根拠**: 2026-12-28 の試作。数字はすべてその実測で、製品のコードの数字ではない。

---

## 1. 2 つのパッケージの役割

| | `@wcstack/server` | `@wcstack/server-lite` |
|---|---|---|
| 約束 | どのページも描く（今と同じ） | 描けるページだけを描く。ほかはエラー |
| happy-dom | 使う（約 20 MB） | 依存に無い |
| 依存 | `@wcstack/state`、`@wcstack/happy-dom`、`parse5`、`acorn`（§12） | `@wcstack/state`、`parse5`、`acorn` |
| 向き | 自作の要素を使うページ、何でも描きたいとき | state・router・fetch で書いたページを速く軽く描きたいとき |

`server` は、オプションを付けると中で `server-lite` を使い、描けないページだけを happy-dom に回す（§6）。文字列で描く実装は 1 つだけになる。

試作で測ったこと:

| 測ったもの | happy-dom | 文字列 |
|---|---|---|
| 1,000 行の一覧（state だけ） | 約 55 ms | 約 1 ms |
| `examples/ssr-news` の 5 ページ（API の待ちを含む） | 8〜18 ms | 1.4〜3.2 ms |
| state だけの無作為の 2,000 ページ | — | HTML はバイト単位で同じ |

## 2. 使い方

```js
import { renderToString, checkPage } from "@wcstack/server-lite";
import { fetchElements } from "@wcstack/fetch/server-lite";
import { routerElements } from "@wcstack/router/server-lite";

const elements = [fetchElements, routerElements];
const body = await renderToString(html, { url: request.url, elements, resolveModule });
```

| オプション | 意味 |
|---|---|
| `url` / `baseUrl` / `baseHref` / `resolveModule` / `timeoutMs` | `@wcstack/server` と同じ |
| `elements` | サーバーで動かすタグ。渡さないパッケージのタグは書いたまま出力し、クライアントが動かす（`server` で bootstrap しないのと同じ） |

- `bootstraps` は受け取らない。中身の見えない関数で、DOM のクラスを定義するものだから。渡すと `TypeError`。
- `concurrent` は無い。グローバルの `document` を差し替えないので、いつも同時に描ける。
- HTML ごとの準備（解析と、束縛の組み立て）は覚えておき、2 回目からは値を入れるだけにする。覚える数には上限を置く。`<script type="application/json">` の中身は、解析の前に外し、出力に戻す。だから、データがリクエストごとに違うページも、準備は 1 度で済む（`dataBlocks.ts`）。それができない所（コメントや、束縛のある要素の中）にあるページは、そのまま読む。

### 描けないページ

```js
try { await renderToString(html, options); }
catch (e) { if (e.code === "wcs/ssr-unsupported") console.error(e.reasons); }
// [{ message: 'the property "volume" of <audio>', line: 12, column: 5 }]
```

**本番の最初のリクエストで知るのでは遅い**ので、ページのコードを動かさずに同じ判定をする関数を付ける。

```js
const { ok, reasons } = await checkPage(html, { url, elements, resolveModule });
```

`checkPage` は、最初の 1 つで止まらず、見つけた理由をすべて行番号付きで返す。README では、CI でページごとに呼ぶテストを勧める。

## 3. 判定

描けるかどうかは、**ページのコードを動かす前に**決める。後から分かると、`$connectedCallback` の API 呼び出しが 2 回になり得るため。

1. **テンプレート**: 解析して束縛を組み立てる。描き方を知らないものがあれば、そこで断る。
2. **状態のコード**: `acorn` で読み、`document`・`window` など DOM の名前を変数として使っていれば断る。`location` は、渡せる所には渡す（§15）。相対パスで import したファイルも読む。
3. **動かしてから**: 上の 2 つで見えないのは、import したパッケージの中で DOM の名前を読むコードだけ。`server-lite` では Node の普通の `ReferenceError` になる。`server` の中で使うときの扱いは §6。

**知らないものは断る**、が原則である。たとえばプロパティを属性に写す表に無いプロパティは、無視せず断る。

## 4. 何が描けるか

試作で描けるもの:

- state: `{{ }}`、`for:`、`if:`（`elseif:` / `else:`）、`class.` / `attr.` / `style.`、`html:` / `textContent:`、フォームの主な部品、フィルター、getter、`$connectedCallback`、`$listKeys`、`$recursion`
- router: 入れ子のルート、パラメータ、fallback、レイアウト（ページの中の `<template>`）、`<wcs-link>`、クライアントが引き取るための目印
- fetch: `<wcs-fetch>` とヘッダー、本文、結果の束縛

リポジトリの例のうち、`server` が描けた 64 ページで、文字列で描けたのは 30 ページだった。残り 34 ページの理由:

| 理由 | ページ数 | 方針 |
|---|---|---|
| コンポーネントの定義や shadow root がある | 9 | 断る |
| 状態のコードが `document` / `location` / `customElements` を使う | 10 | 断る。`location` は 5.3 から描く（§15） |
| `<wcs-router>` の `leaveConfirm` の束縛 | 5 | **最初の版で描く**（サーバーでは何もしない） |
| `<progress>` / `<meter>` の `value`、`valueAsNumber` | 3 | **最初の版で描く** |
| `for:` や `<optgroup>` で作る `<select>` の束縛 | 2 | **最初の版で描く** |
| volume、コンポーネントの状態 | 2 | 後で検討 |
| 束縛のコメント、`<wcs-infinite-scroll>` | 2 | **最初の版で描く** |
| 状態の `$behavior` | 1 | 後で検討 |

「最初の版で描く」の 12 ページは、書いた理由の次に別の理由が見つかることもある（試作は最初の 1 つで止まる）。描けるページは最大で 42 になる。

このほか、2 つ目の `<wcs-state>`、`#init=`、スプレッド、ファイルから読むレイアウトも試作では断っている。最初の版の後、使われ方を見て足す。

## 5. コードの置き場所

| 置き場所 | 中身 |
|---|---|
| `@wcstack/state/string`（新しい入口） | テンプレートから束縛を組み立て、エンジンの値で文字列にする |
| `@wcstack/fetch/server-lite`、`@wcstack/router/server-lite`（新しい入口） | それぞれのタグの描き方。`FetchCore`、`RouteCore`、`matchRoutes` をそのまま使う |
| `protocol/string-elements.ts` | `elements` に渡すものの型。同期スクリプトで各パッケージに写す |
| `@wcstack/server-lite` | HTML の解析（parse5）、状態のコードの読み込みと判定（acorn）、時間の上限、`checkPage` |

**state の描画を state に置く理由**: エンジンの行や経路の読み方は公開していない内部で、`server-lite` に置くと内部を公開するか写しを持つことになる。state に置けば、エンジンを変えた PR のテストで一緒に確かめられる。

- `dist/headless.js` と同じく、単独で束ねたファイルにする。分割ビルドの入口にすると、ブラウザのコアの大きさが増えるため（[headless-state-design](./headless-state-design.ja.md) §4）。大きさは試作で gzip 約 32 KB。ブラウザには届かない。
- **ブラウザ用のファイルは 1 バイトも変えない。** 大きさのゲートで確かめる。
- parse5 は state に入れない。解析した木は `server-lite` が渡す。
- 状態のコードを評価する `stateModule.ts` は、`server` から `server-lite` へ移す。`server` はそれを（生成した写しとして）使う（§12）。
- `elements` の契約は、最初は wcstack の中だけのものとし、README に「公開の API ではない」と書く。自作の要素のために公開するのは、形が落ち着いてから。

版は全パッケージで揃っているが、利用者が別の版を混ぜることはある。`elements` は自分の版を持ち、`server-lite` と major.minor が違えば、描く前に両方の版を言うエラーにする。

## 6. `@wcstack/server` への組み込み

```js
await renderToString(html, { url, renderer: "auto", elements });
```

| `renderer` | 動き |
|---|---|
| `"dom"`（最初の版の既定） | 今と同じ |
| `"auto"` | 文字列で描けるページは文字列で、ほかは happy-dom で描く |

- `elements` は、文字列での描き方に加えて `bootstrap` を持つ。happy-dom で描くときはそれで要素を定義するので、同じ `elements` で両方が動く。
- `bootstraps` が渡されたページは、いつも happy-dom で描く。
- `onDecision` で、どちらで描いたかと理由を受け取れる。
- happy-dom は、必要になった最初のページで読み込む。
- **切り替えは、ページのコードが何かを始める前だけ。** 状態の評価の間に DOM の名前が読まれたら、happy-dom で描き直す。`$connectedCallback` や要素の仕事が始まった後なら、二重に実行しないようエラーにし、`renderer: "dom"` を案内する。
- `"auto"` の描画は、`concurrent` と同じアクセサを通す。隣で happy-dom の描画が進んでいても、その `document` や `fetch` が見えないようにするため。

## 7. 正しさの確かめ方

**基準は `@wcstack/server` の出力である。** 次の違いだけを同じとみなす: 属性の順、空の `class`、テンプレートの番号。

1. 個別の場合の比較（試作の `pages-el.mjs` の 27 件から始める）
2. 無作為に作ったページの比較（fast-check。失敗した最小のページを出す）
3. リポジトリの例のページの比較
4. 実ブラウザで、`examples/ssr-news` を両方の描画で開き、引き取りと画面遷移の結果を比べる（e2e）

1〜3 は `packages/server` のテストに置く。`server` は両方を持っているので、`server-lite` に happy-dom を入れずに済む。比較はコミット済みの dist ではなく、兄弟パッケージの `src` を使う。

**state の束縛を 1 つ足したら、文字列の側にも足すか、断るかを決める必要がある。** 忘れると黙って違う HTML になるので、束縛の種類の一覧と突き合わせるテストを置き、足りなければ落とす。

試作では、無作為のページのうち文字列で描いた 536 ページ中 535 ページが同じだった。違った 1 ページは happy-dom 側のもの（束縛したヘッダーが要求に入らない）で、実装のときに別の不具合として扱う。

## 8. 進め方

1 つずつ PR にする。

1. `@wcstack/state/string` と、state だけのページを描く `@wcstack/server-lite`
2. `@wcstack/fetch/server-lite` と `@wcstack/router/server-lite`
3. `@wcstack/server` の `renderer: "auto"` と、比較のテスト
4. 案内（README、`docs/server-frameworks/hono`）と、`examples/ssr-news` での使用

公開の準備: 新しいパッケージの最初の npm 公開と Trusted Publishing の登録は、`@wcstack/turbo` と同じく著者が手で行う。`release.yml` では、state・fetch・router の後、server の前にビルドする。

**この設計に入れないもの**: Node 以外（Cloudflare Workers など）での動作。今の状態の読み込みは `node:vm` を使っており、Workers で動くかは確かめていない。少しずつ送り出す描画（ストリーミング）も扱わない。

## 9. 決めてほしいこと

| | 問い | 勧め |
|---|---|---|
| 1 | `server` の既定をいつ `"auto"` にするか | 最初の版は `"dom"`。1 つ以上のマイナー版で使われた後に決める |
| 2 | どの版に入れるか | 5.2 を待たせず、間に合わなければ 5.3 |
| 3 | 状態のコードに、`url` から作った読み取り専用の `location` を見せるか | 最初の版では見せない。5.3 で足した（§15） |

## 10. 1 本目で決まったこと

- **happy-dom とブラウザが違うところでは、ブラウザを正とする。** 見つかったのは 4 つ: 数を束縛した `<select>`、同じ値の `<option>`、`<textarea>` への `null`、`<foreignObject>` の中の HTML 要素。どれもブラウザと同じに描き、同じでなければならないページとは分けてテストに置いた（`DOM_DIFFERS`）。fork の側で直す（21.0.4-wcs.6 で直り、いまは 0 件）。
- **違いに数えないものを 1 つ足した**: スタイルの値の書き方。DOM は `url(a.png)` に引用符を付けるが、ここでは状態の値のまま書く。
- **`stateModule.ts` は、いまは写し。** 3 で、手で持つ写しをやめ、生成した写しにした（§12）。
- **ブラウザ用のファイル**: `index.esm.js`・`auto.min.js`・`headless.js`・`core.min.js` は、この変更の無いビルドとバイト単位で同じ。分割ビルドのファイルは、`package.json` から決まるチャンクの名前と、それに続く短い識別子だけが変わり、大きさは同じ。`string.js` は gzip で約 35 KB。
- **リポジトリの例**: `<wcs-state>` のある 78 ページのうち、40 ページを受け付ける。そのうち 4 ページは、ページの状態がサーバーで始められず、どちらの描き方でも失敗する。残りの 36 ページは同じ HTML（1 ページは、ページが乱数で決める値を除く）。

## 11. 2 本目で決まったこと

- **要素の描き方は 3 通り。** `<wcs-fetch>` は、本物の Shell の class を DOM の無い土台（`StringElement`）の上で動かす。`<wcs-router>` は、束縛に見せる値だけの小さな class を動かし、ルートの選択に `RouteCore` と `matchRoutes` を使う。`<wcs-link>` は動かさず、束縛した属性から `<a>` を書く。
- **router・レイアウト・リンクが SSR で書く HTML を変えたら、`packages/router/src/server-lite.ts` も変える。** fetch は同じ class が動くので、要らない。`packages/server` の比較のテストが、忘れたことを見つける。
- **ルートは、ページのコードを動かす前に `url` だけで決まる。** 当たるルートが無いことも、描けない理由として先に分かる。1 度作った描き方は、HTML と出すルートの組ごとに覚えておく。
- **動く要素は、ページに 1 つずつのものだけ。** `for:` / `if:` の中の `<wcs-fetch>` は断る。行ごとに要素を作って動かすことになり、描き方がまったく変わるため。
- **動かして初めて分かるもの**は、`UnsupportedPageError` ではなく普通のエラーにする。`target` に値が来たとき、描く間に移動したとき、`html:` の値の中に描く要素があったとき。要求が既に出ているので、`server` の `"auto"` も描き直さない。
- **行の中の `<wcs-link>` の `attr.aria-*`** は、DOM では最初に書いた値が残ることがある。ここでは最後の値を書く。
- **リポジトリの例**: `<wcs-state>` のある 78 ページに `enable-ssr` を付けて調べると、`elements` ありで 40 ページを受け付ける（無しでは 41）。`examples/ssr-news` の 5 種類のページは、どれも同じ HTML になる。描画の時間は 7.6〜16.3 ms から 2.8〜4.4 ms になった（1 台で測った中央値。API の応答を待つ時間を含む）。
- **大きさ**: `string.js` は gzip で約 38 KB。ブラウザ用のファイルは変わらない。

## 12. 3 本目で決まったこと

- **`server` は `server-lite` のコードの写しを持ち、パッケージには依存しない**（§1 と §5 の最初の案と違う）。`scripts/sync-server-lite.mjs` が、ほかの共有の元と同じように `packages/server-lite/src/` から `packages/server/src/lite/` を書き、`packages/server` のテストが突き合わせる。依存にすると、`server` のどのリリースも `server-lite` の最初の npm 公開を待つことになり、`server` のビルド・テスト・e2e にもう 1 つのパッケージのビルドが要る。利用者から見た違いは無い: 入るパッケージは同じ（`parse5`、`acorn`、state）。API を変えずに、後から依存へ変えられる。
- **`dist/text.js` は別のファイル**で、最初の `"auto"` の描画が読み込む。使わないプロセスは `parse5` も `string.js` も読まない。プロセスの最初の描画は約 22 ms で、happy-dom では約 180 ms だった。
- **`elements` の `bootstrap` は、パッケージ自身の `dist/index.esm.js` を読み込む。** `dist/server-lite.js` の class は `HTMLElement` を継がないので、DOM で使うものとは別になる。
- **DOM の名前が読まれたことの知り方**: `globalThis` に置く `concurrent` のアクセサが、DOM の無い描画では `undefined` を返し、名前を控える。`typeof document` も、`try` の中も、パッケージの中も分かる。
- **何も始まっていなければ、描き直す。** `$connectedCallback` も動く要素も無いページで、getter が読んだとき。
- **DOM の無い所で import に失敗したパッケージは、続く happy-dom の描画でも失敗する。** Node が失敗したモジュールを持ち続けるため。エラーは import のもので、README が `renderer: "dom"` を渡すよう書いている。
- **リポジトリの例**は、テストで比べる。78 ページのうち、`"auto"` が文字列で描くページは同じ HTML になる。

## 13. 4 本目で決まったこと

- **`examples/ssr-news` は `renderer: "auto"` で描く。** リポジトリのビルドでも（`WCS_LOCAL=1`）、npm から入れたとき（5.2.1 以降）でも同じ。`RENDERER=dom` なら happy-dom で描く。
- **その e2e は全部、両方の描き方で通す**（13 件ずつ）。もう 1 件が、5 種類のページの HTML を比べる。違いは、クラスを外したリンクに happy-dom が残す空の `class=""` だけ。
- **`mount=` のあるページは、文字列では描かない。** ほかのサーバーの案内は、データをこの形（`seed`）で渡すので、`"auto"` はそのページを happy-dom に回す。文字列の描画をそこへ広げるなら、最初に足すのはボリューム。5.3 で足した（§14）。
- **途中で見つけたもの**: 引き取ったページで、枝や行の中の要素にある `for:` / `if:` が、キャッシュの写しと言われていた（`[wcs/rendered-copy]`）。どちらの描き方でも出る。`ssr` add-on で直した。

## 14. volume と `$behavior`（5.3）

- **2 つは一緒に入れた。** ほかのサーバーの使用例は両方を使う。データは `mount="page"` に置き、`{{ }}` はサーバーのテンプレートのものなので `$behavior: { enableMustache: false }` を書く。
- **接ぎ木するコードはブラウザーと同じ**（`scopes/volume.ts`）。volume ごとに、要素の代わりになる小さなものを作って `claimVolume` に渡す。volume で断るものも、その言葉も同じになる。
- **`{{ }}` を読むかどうかは、ページを読む前に決まる。** `$behavior` は、状態のコード（か JSON）に値で書いてあれば読み取る。評価した状態が違うことを言っていたら、まだ何も始まっていないので、そこで断る。
- **volume が読めなくても、ページの失敗にはしない。** 知らせて、それ抜きで描く。volume のコードにある DOM の名前は、ルートと同じく断る理由になる。
- **順は 1 つ**: どの volume も、ルートの `$connectedCallback` より前に接ぎ木する。ページでは、どのファイルが先に届くかで変わる。
- **大きさ**: `string.js` は gzip で約 1.9 KB 増える。ブラウザーのファイルの動きは変わらない。

## 15. `location`（5.3）

- **グローバルではなく、モジュールの変数。** 状態のモジュールは、もともと 1 つの関数に書き換えている。`location` は、その引数を 1 つ増やしたもの。同時に描くページと混ざらず、`renderer: "auto"` は本物のグローバルが読まれたことを、これまでどおり知る。
- **渡せる所だけ**: `url` があり、状態のモジュール自身（ルートか volume）のとき。状態が import するファイルは、プロセスで 1 度だけ評価されるので、どのリクエストの URL も渡せない。そこでは断る。書き換えられず import するしかないモジュールでも断る。
- **書くと、この描画の URL だけが変わる。** happy-dom と同じ。§9 では読み取り専用としていたが、`$connectedCallback` で `location.href` に代入するページも、両方で同じに描けるようにした。
- **`globalThis.location` は断ったまま**: `globalThis.location?.…` と書いて守っているページは、サーバーには無いものと思っている。
- **ページ**: 例のうち、DOM なしで描けるものが 5 つ増えた。

## 16. `dist/embedded.js`（5.4）

- **どの言語にも同じファイル 1 つ**にした。gem、クレート、モジュールがそれぞれ描画を束ねる形にはしない。[Rails](./rails-integration-study.ja.md) の研究も、Laravel・Rust・Go の研究も、同じものを必要とした。
- **受け渡すのは文字列と真偽値だけ**で、結果はグローバルに置く。Promise とコールバックは、エンジンごとに渡し方がいちばん違う。
- **ページとデータを分けて受け取る（`slots`）。** ページは、文字ごとに 1 度だけ読むため。埋める場所には、スクリプトを評価したときに乱数で作った文字を置くので、データがその場所を名指すことはできない。
- **エンジンに無いもののせいでブラウザーと違う結果になるなら、エラーにする。** `URL` は core-js のもの。`Intl` は大きすぎて入れられない。
- **`import()` は、組み立てるときに取り除く。** goja が構文として読めない。
- **公開しないもの**: `WcsServerLite` にあるほかの名前と、エラーの文。
