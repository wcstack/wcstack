# サーバーが描いた一覧を wcstack が引き継ぐ
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [server-markup-format.md](./server-markup-format.md)

`for:` の一覧は、スクリプトが届くまで空です。サーバーが行も描けば、最初の画面に一覧があり、JavaScript が無くても読め、あとから画面がずれません。方法は 2 つあります。

| | 行を描くもの | 向いている場面 |
|---|---|---|
| **A. 自分のテンプレートで描く**（このページの書式） | ERB、Django のテンプレート、Blade など | 行が単純で、Node を動かしたくない |
| **B. `@wcstack/server` に描かせる**（[下](#b-wcstackserver-を横で動かす)） | アプリの横で動かす Node のプロセス | 行に getter、条件、フィルタが多く、同じ計算を 2 つの言語で書きたくない |

Node のサーバーなら B をそのまま使えます（[`@wcstack/server`](../packages/server/README.ja.md)）。5.4（未リリース）からは、Node を動かさずに、アプリの中の JavaScript エンジンでも描けます（[`embedded.js`](../packages/server-lite/README.ja.md#node-を使わずに描く)）。

## A. 自分のテンプレートで描く

5.2 から。ルートに `enable-ssr="markup-1"` を付け、`for:` のテンプレートのすぐ後ろに、描いた行を印で挟んで並べます。Rails では次のように書きます。

```erb
<script type="application/json" id="seed"><%= raw json_escape({ items: @items }.to_json) %></script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="<%= asset_path "cart.js" %>" enable-ssr="markup-1"></wcs-state>

<ul>
  <template data-wcs="for: page.items"><%= render "item", item: {} %></template>
  <!--wcs-rows-->
  <% @items.each do |item| %>
    <!--wcs-row-->
    <%= render "item", item: item %>
  <% end %>
  <!--wcs-end-->
</ul>
```

```erb
<%# _item.html.erb: 行にもテンプレートにも使う %>
<li>
  <b data-wcs="textContent: .name"><%= item[:name] %></b>
  <input type="number" data-wcs="value: .quantity" value="<%= item[:quantity] %>">
</li>
```

wcstack は行の要素をそのまま使い、束縛だけを付けます。Rails、Django、Laravel で違うのはループと部品の書き方だけです。

### 印

| 印 | 置く場所 |
|---|---|
| `<!--wcs-rows-->` … `<!--wcs-end-->` | `for:` のテンプレートのすぐ後ろ。一覧が空でも書く |
| `<!--wcs-row-->` | 各行の前 |
| `<!--wcs-branch:N-->` … `<!--wcs-end-->` | `if:` のすぐ後ろ。`elseif:` / `else:` が続くときは最後のテンプレートの後ろ。`N` は描いた枝の番号で、`if:` が 0。どの枝も描かないときは書かない |

行や枝の中にさらに `for:` / `if:` があるときは、その中にもテンプレートを書き、続けて印を書きます。

```html
<template data-wcs="if: page.open"><p>受付中</p></template>
<template data-wcs="else:"><p>終了</p></template>
<!--wcs-branch:1--><p>終了</p><!--wcs-end-->
```

印とテンプレートの間、行の前後の空白と改行は、あってもかまいません。

### 約束

- **行は、テンプレートと同じ要素の並びにします。** 1 つの部品から両方を描けば、ずれません。行の側の `data-wcs` は有っても無くてもかまいません。
- **束縛は `data-wcs` で書きます。** テンプレートの中の `{{ }}` とコメントの束縛は、サーバーが描いた文字と形が合わず、その行は描き直されます。
- **行の元になったデータも、同じページに入れます。** 上の `seed` です。一覧を後から取りに行くと、ページを束縛する時点では空なので、サーバーの行は消えます。
- **値は状態が正です。** サーバーが書いた文字が状態の値と違えば、状態の値に直します。警告は出ません。日付や金額の書式は、サーバーと `|locale` などのフィルタで揃えてください。
- **数や形が違えば、描き直して警告します。** 行の数、要素の並び、描いた枝が合わないところは wcstack が描き直し、コンソールに `[wcs/server-markup]` を 1 度出します。
- **印の対応が崩れていれば、初期化を止めます。** サーバーの HTML はそのまま残り、コンソールのエラーが場所を示します。
- **届く前の入力は残ります。** スクリプトの前に入力された値は、状態にも入ります。
- **`$connectedCallback` は動きます。** `@wcstack/server` の出力では動きません（サーバーで済んでいるため）。
- **コメントを消す圧縮をかけないでください。** 印が消えます。Go の `html/template` は、テンプレートの中のコメントを消します。値として出してください（[書き方](./server-frameworks/laravel-go.ja.md#laravel-go-での注意)）。
- **Light DOM のコンポーネントの中では使えません。**
- `/core` のページは `ssr` アドオンを入れます（`@wcstack/state/features/ssr`）。`/auto` には入っています。

5.1 までの wcstack はこの書式を読まず、サーバーの行の横に自分の行を描きます。読み込む版を 5.2 以上にしてください。

### 書式の版

`markup-1` は書式の版で、wcstack の版とは別です。同じ版の意味は変えません。変えるときは `markup-2` になり、`markup-1` はそのメジャーの間は読み続けます。知らない版を見つけた wcstack は、初期化を止めてそう伝えます。

`@wcstack/server` が出力に付ける印は別のもので、公開の約束ではありません。そちらをまねて書かないでください。

### Turbo を使うとき

5.2 からの [`@wcstack/turbo`](../packages/turbo/README.ja.md) も読み込むと、「戻る」と morph がこの書式でも働きます。使わないときは、ページのキャッシュを切り、束縛のある所で morph を使わないでください（[islands.ja.md](./islands.ja.md#差し込んだマークアップを渡す)）。

## B. `@wcstack/server` を横で動かす

行の書き方を増やさず、今のテンプレートのままで一覧を描かせる方法です。5.2 を待たずに使えます。アプリが描いたページの `<body>` の中身を Node のプロセスに渡し、描き終えたものを受け取ります。

```js
// render.mjs — npm install @wcstack/server
import { createServer } from "node:http";
import { join } from "node:path";
import { renderToString } from "@wcstack/server";

const { ORIGIN, PUBLIC } = process.env;   // https://shop.example と /app/public

createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    const html = await renderToString(Buffer.concat(chunks).toString(), {
      url: ORIGIN + request.url,
      // <wcs-state src="/cart.js"> はディスクから読む
      resolveModule: (url) => (url.origin === ORIGIN ? join(PUBLIC, url.pathname) : null),
    });
    response.setHeader("content-type", "text/html; charset=utf-8").end(html);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(8787, "127.0.0.1");
```

ページのルートには、値の無い `enable-ssr` を付けます。Rails の側は次のとおりです。

```ruby
require "net/http"

class CartsController < ApplicationController
  after_action :draw_lists, only: :show

  private

  # 描いてもらえなければ、元のページを返す。一覧はブラウザーが描く
  def draw_lists
    before, body, after = response.body.partition(%r{(?<=<body>).*(?=</body>)}m)
    answer = Net::HTTP.post(URI("http://127.0.0.1:8787#{request.path}"), body, "content-type" => "text/html")
    raise "status #{answer.code}" unless answer.is_a?(Net::HTTPSuccess)
    response.body = before + answer.body.force_encoding("UTF-8") + after
  rescue StandardError => error
    logger.warn "wcstack renderer: #{error.message}"
    response.body = response.body.sub(/(<wcs-state\b[^>]*) enable-ssr/, '\1')
  end
end
```

- **渡すのは `<body>` の中身だけです。** `renderToString()` が返すのは断片で、`<!doctype>` や `<html>` は残りません。
- **失敗したときは `enable-ssr` を外します。** 付いたままだと、ブラウザーは `$connectedCallback` をサーバーで済んだものとして飛ばします。
- **`@wcstack/server` とブラウザーの `@wcstack/state` は、同じ major.minor にします。**
- **`renderer: "auto"`**（5.2 から）を渡すと、描けるページを DOM を使わずに速く描きます。5.3 からは、上の `seed` のようにデータを `mount=` で受け取るページも含みます。[どのページが描けるか](../packages/server/README.ja.md#dom-を使わない描画)。
- **外から届かない所で動かします。** このプロセスは、渡された HTML の状態のコードを実行します。上の例は `127.0.0.1` だけで待ち受けます。
- **`$connectedCallback` は Node の側で動きます。** そこから API を呼ぶときは、利用者の Cookie が付かないことに気をつけてください。値は、上の `seed` のように HTML に入れて渡すのが簡単です。`document` に触る処理もここには書けないので、ページのスクリプトへ移します。
- **開発中の Rails には、`public/assets` にファイルがありません。** `resolveModule` で `/assets/cart-1a2b3c4d.js` から印を外し、`app/javascript/cart.js` を返してください。
- **[`@wcstack/turbo`](../packages/turbo/README.ja.md) と一緒に使うときは、5.3.0 より後の版にします。** 5.3.0 までは、morph の後に、同じ一覧がページの終わりにもう 1 つ現れます。

小さな Rails のアプリ（一覧 3 行、Rails 8.1、`@wcstack/server` 5.1.0、1 台の開発機）では、1 ページあたり約 15 ミリ秒増えました。DOM を使わない描画では約 3 ミリ秒です（別のアプリ、`@wcstack/server-lite` 5.3.0）。1,000 行では、行を ERB で描く A より速くなりました（[測定](./rails-integration-study.ja.md#6-行を二度書かずに一覧をサーバーで描く)）。

## 確かめたこと

A と B のどちらも、上の Rails のアプリと Chromium で、スクリプトの前に一覧が見えること、レイアウトのずれが 0 になること（一覧をブラウザーが描くと 0.106）、同じ要素のまま動き出すことを確かめました。A は表の行を含めて [ブラウザーテスト](../e2e/tests/server-markup.spec.ts) にあり、Chromium と Firefox で動きます。Safari は確かめていません。
