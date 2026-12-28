# 研究: Rails との連携

[English](./rails-integration-study.md)

- **状態**: 研究課題の整理。2026-12-28 時点の提案で、優先順位も実装もまだ決めていない。
- **一言で**: 最初に取り組む課題は「ERB が描いた一覧を、そのまま wcstack が引き継ぐ形」を勧める。並行して、Turbo の morph で画面と state が黙って食い違う問題に警告を足す。
- **動機**: Rails + wcstack の小さな注文アプリ（コーヒー豆の数量を選び、`form_with` で送る）を作った感想で、3 点が気になった。Turbo のキャッシュを切るので「戻る」で入力が消える。部分更新で束縛し直す管理が要る。一覧を `for:` で描くので、ERB の初期描画を活かせない。

## 課題と優先順位

| 順 | 研究課題 | 今わかっていること | 最初の成果物 |
| --- | --- | --- | --- |
| 1 | ERB が描いた一覧の引き継ぎ（[#1038](https://github.com/wcstack/wcstack/issues/1038)） | ERB に印を手書きすると引き継げた。ただし印の形式は公開の約束ではない | 他言語のサーバー向けの最小形式の設計メモ |
| 2 | Turbo との橋渡し（戻る・Stream・morph、[#1040](https://github.com/wcstack/wcstack/issues/1040)）。morph の警告は [#1039](https://github.com/wcstack/wcstack/issues/1039) | 小さな試作で 3 つとも動いた。morph は何もしないと黙って食い違う | morph の警告と、橋渡しの置き場所の判断 |
| 3 | seed の型を lint に伝える（[#1041](https://github.com/wcstack/wcstack/issues/1041)） | ERB のままでは `cart` の下の綴り間違いが素通りする | Rails のテストから lint を回す手順 |
| 4 | Stimulus との比較と、初見の作者による Rails アプリ（[#1042](https://github.com/wcstack/wcstack/issues/1042)） | 「宣言的で短い」はまだ測っていない | 同じ画面の 2 実装と、間違いの記録 |
| 5 | Laravel・Django への展開 | 1 の形式が決まれば、ヘルパーの移植で済む見込み | 1 が決まってから判断 |

## 1. ERB が描いた一覧の引き継ぎ

注文画面を 3 通りに書き、JS の到着を 1.2 秒遅らせて比べた。

| 書き方 | JS が届く前の商品 | レイアウトのずれ（CLS） | JS 無効時の商品カード | 束縛後の DOM |
| --- | --- | --- | --- | --- |
| `for:` | 0 件、合計 ¥0 | 0.106 | 0 件（`<noscript>` の入力欄は出る） | 新しく作る |
| ERB + 引き継ぎの印 | 3 件、合計 ¥3,380 | 0 | 3 件 | ERB の要素をそのまま使う |
| ERB + 添字のパス | 3 件、合計 ¥3,380 | 0 | 3 件 | ERB の要素をそのまま使う |

**引き継ぎの印**は、`@wcstack/server` が出力に付けるコメントと `<wcs-ssr>` を ERB で書いたもの。1 つのパーシャルから、行とテンプレートの両方を描けた。

```html
<script type="application/json" id="menu">{"items": …}</script>
<wcs-state mount="cart" state="menu"></wcs-state>
<wcs-ssr>
  <script type="application/json">{"cart": {"items": …}}</script>
  <template id="wcs-t0" data-wcs="for: cart.items">（空の行）</template>
</wcs-ssr><wcs-state src="/order.js" enable-ssr></wcs-state>
…
<!--wcs-p:wcs-t0--><!--wcs-[--><!--wcs-|-->（行 1）<!--wcs-|-->（行 2）<!--wcs-]-->
```

**添字のパス**は `textContent: cart.items.0.quantity` のように書く方法。公開済みの機能だけで済み、行数が変わらない画面なら今すぐ使える。行の追加や削除はできず、ボタンの処理は行番号を自分で読む。

研究で答える問い:

- **何を約束するか。** state の README は、印の形式を API ではないと書いている。また、`<wcs-ssr>` の `version` を省くと、版の照合をせずに引き継ぐ。他言語向けに固定する最小の形が要る。
- **ずれをどう知らせるか。** ERB の行をテンプレートとわざと違えると、行は作り直され、値も直ったが、ずれの警告は出なかった。開発中は知らせたい。
- **計算を二重に書かずに済むか。** 小計、合計、ボタンの無効化、桁区切りを、ERB と JS の両方に書いた。初期値だけサーバーが書くと割り切るか、Node で描くかの選択になる。
- **Node で描く案の費用。** `@wcstack/server` では、同じ画面が 1 回平均約 9 ms、初回は約 200 ms だった。二重の計算は消えるが、Rails の横に Node が要る。

**決定（2026-12-28）。** 作者は、独自の版を持つ小さな書式を `ssr` アドオンで読む案を選び、Node で描く方法も案内することにした。どちらも [server-markup-format.ja.md](./server-markup-format.ja.md) にある。行の形や数のずれは、警告が出るようになった。上で手書きした印は `@wcstack/server` のもので、使わない。

## 2. Turbo との橋渡し

**決定（2026-12-28）。** 作者は小さなパッケージを選んだ: [`@wcstack/turbo`](../packages/turbo/README.ja.md)。「戻る」では seed の volume のデータと欄を運び、ほかは最初から始める。morph では混ぜる: 前に送ったときからサーバーが変えた値はサーバーのもの、ほかは利用者のもの。

試作は [bridge.js](./research/rails-integration/bridge.js)。

### 戻る操作で入力が消える

[islands.ja.md](./islands.ja.md) は Turbo のキャッシュを切るよう勧めている。必須ではなくせそうである。試作は、束縛前の HTML を覚えておき、キャッシュ時の `cart` を seed に書き戻す。数量と挽き方を変えて履歴へ移動し、戻ると、通信なしで両方が残った。その後の増減、2 度目の「戻る」、注文の確定も通った。

残る問い: `cart` の外にある state、`<wcs-ws>` などの再開、Turbo のプレビュー表示、注文確定後に古い画面へ戻った場合。

### Frame と Stream の再束縛

Frame の手順は islands.ja.md にある。同じ seed を 2 度読む問題は [#870](https://github.com/wcstack/wcstack/issues/870) で扱っている。Stream の手順は載っていない。試作では、`turbo:before-stream-render` の `render` を包み、append と replace で入れた中身を自動で束縛できた。

### morph で画面と state が食い違う

[Turbo の morph](https://turbo.hotwired.dev/handbook/page_refreshes) は選んで使う機能で、Rails では `broadcasts_refreshes` と組み合わせる。ページを morph で更新すると、次のようになった。

| 書き方 | 何もしない場合 | 警告 |
| --- | --- | --- |
| `for:` | 商品一覧が消える | 出る（`[wcs/inserted-unbound]`） |
| ERB で描いた 2 通り | 数量はサーバーの値に戻るが、state は前の値のまま。次に増やすと、表示は 3・0・1 袋なのに合計は 3・1・1 袋分の ¥5,660 になる | この食い違いについては出ない |

1 を進めるほど、この黙った食い違いに出会いやすくなる。試作では、島を morph から外し、新しい seed を state に書くと揃った。ただし入力途中の数量はサーバーの値で上書きされる。どちらを残すかを決める規則が研究の中心になる。

### 置き場所

案は、文書のレシピ、`@wcstack/turbo` のような小さなパッケージ、gem に同梱する JS の 3 つ。手順の組み合わせが多く、レシピでは写し間違えやすいので、小さなパッケージを勧める。

## 3. seed の型を lint に伝える

`count` を `cuont` と書き違えると、ERB のままでも lint が見つけた。`.notes` を `.notez` と書き違えた場合は、ERB では何も出ず、Rails が描いた HTML では見つかった。Rails の結合テストで描いた HTML を lint に渡す手順が、いちばん安い解決である。サーバー側の seed の定義から `stateSchema` を作る案は、その次に比べる。

**決定（2026-12-28、[#1041](https://github.com/wcstack/wcstack/issues/1041)）。** 3 つのサーバーの案内に、この検査をサーバーのテストとして載せた。どれも例のアプリで、綴りを誤ったパスで落ちることを確かめた。ERB の隣に手で書いた `stateSchema` があれば、テンプレートのままで `cart.notez` が見つかる。無いときは、seed の下のパスを検査していないと lint が言う。

## 4. Stimulus との比較と Rails アプリ

「Stimulus より宣言的」は、普及の主張の中心になる。同じ注文画面を Stimulus でも作り、行数、変更時に触る箇所、初見の作者の間違いを比べる。題材は、明細行の追加と削除があり、他の人の更新が届く画面が向いている。1 と 2 の弱点が両方出るからである。

## 調査中に見つけた不具合

2 件とも、この記録と同じ変更で直した。

- **誤った警告**: 引き継いだ行に `data-wcs` が残っていると、`[wcs/kept-binding]`（Turbo などが残した要素）と警告していた。`@wcstack/server` の出力は `data-wcs` を消すので出なかった。
- **文書と動作の違い**: `renderToString` の `resolveModule` は `baseUrl` でも URL を解決すると README にあるが、`baseUrl` だけを渡すと `<wcs-state src="/order.js">` が `Invalid URL` で失敗していた。`url` を渡せば動いた。

## 確かめた条件

2026-12-28。アプリは `@wcstack/state` 4.37.0 で作られたもので、5.1.0 に替えて確かめた。Rails 8.1.4.1、Turbo 8.0.23、Chromium。商品は 3 行。アプリ本体と確認スクリプトは、このリポジトリに入れていない。Firefox と Safari、本番相当の回線、行数の多い一覧はまだ確かめていない。
