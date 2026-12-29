# Hono で wcstack を使う
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [hono.md](./hono.md) · ほかのサーバー: [server-frameworks.ja.md](../server-frameworks.ja.md)

ルート、セッション、検証、HTML は Hono が受け持ったままです。wcstack は、利用者が見ている間に変わるところを足します。テンプレートに `data-wcs` 属性を書くだけで、加えるのは `<script>` タグ 1 つ、ビルドは要りません。

ここのコードは、動くアプリ [examples/server-frameworks/hono](../../examples/server-frameworks/hono/) から抜き出して短くしたものです。動かし方は [README](../../examples/server-frameworks/README.ja.md) にあります。

画面は 2 つで、それぞれがサーバーのページで wcstack を使う 2 つの形です。

- **サーバーが描いたフォーム**（手順 3 と 4）。HTML は最初からそろっていて、JavaScript が無くてもフォームは使えます。wcstack は小計と合計を足します。
- **wcstack が描く一覧**（手順 5）。サーバーは JSON を送ります。行は wcstack が読み込まれてから出て、その場で変わります。

## 1. wcstack を読み込む

レイアウト（`views.js`）に書きます。

```js
const layout = (title, body) => html`<!doctype html>
<html lang="en">
  <head>
    <title>${title}</title>
    <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
  </head>
  <body>${body}</body>
</html>`;
```

本番では版を最後まで書き、`integrity` を付けます（[sri.ja.md](../sri.ja.md)）。ファイルを自分のサーバーから配ってもかまいません。Content-Security-Policy を使うときは [csp.ja.md](../csp.ja.md) を見てください。

## 2. ページのデータを渡す

ページの振る舞いは静的なファイル `order.js` に書きます。値はサーバーが JSON で渡します。JSON、それを `page` に置く `<wcs-state>`、ページ自身の状態の順に並べます。

```js
// views.js
const seed = (data) => html`
  <script type="application/json" id="seed">${raw(JSON.stringify(data).replace(/</g, "\\u003c"))}</script>
  <wcs-state mount="page" state="seed"></wcs-state>`;

// in the page
html`
  ${seed({ items: items.map(({ id, price, quantity }) => ({ id, price, quantity })) })}
  <wcs-state src="/order.js"></wcs-state>`
```

これでページから `page.items.0.price` を読めます。`html` は埋め込んだ値をエスケープしますが、`<script>` の中の JSON は JSON のまま書く必要があります。そこで `raw` でそのまま書き、`replace` で `<` を `\u003c` にします。これを省くと、値の中の `</script>` がブロックを終わらせます。

## 3. フォームに足す

ループが各行を書き、パスに行の番号を入れます。

```js
${items.map((item, i) => html`
<tr>
  <td><label for="${item.id}">${item.name}</label></td>
  <td><input type="number" id="${item.id}" name="quantity_${item.id}" value="${item.quantity}" min="0" max="${item.stock}"
             data-wcs="value#init=none: page.items.${i}.quantity"></td>
  <td>¥<span data-wcs="textContent: page.items.${i}.subtotal|locale(en-US)">${yen(subtotal(item))}</span></td>
</tr>`)}
```

小計と合計は `order.js` が計算します。合計は、ページのどこにでも `<output data-wcs="textContent: total|locale(en-US)">` で出せます。

```js
export default {
  // The form works before wcstack arrives: take what its fields hold by then
  $connectedCallback() {
    this["page.items"].forEach((item, row) => {
      this[`page.items.${row}.quantity`] = Number(document.getElementById(item.id).value);
    });
  },
  get "page.items.*.subtotal"() {
    return this["page.items.*.price"] * (this["page.items.*.quantity"] ?? 0);
  },
  get total() {
    return this.$getAll("page.items.*.subtotal", []).reduce((total, n) => total + n, 0);
  },
};
```

- **wcstack が届く前の入力は残ります。** 既定では、状態が自分の値で上書きします。`#init=none` で入力欄に手を付けず、`$connectedCallback` で入力欄の値を受け取ります。「戻る」でブラウザーが復元した値も受け取れます。
- **送信はブラウザーに任せます。** `onsubmit:` を書かなければ、サーバーのリダイレクトもエラーの画面もこれまでどおり働きます。
- **合計は読む人のためのものです。** 価格はサーバーが自分のデータから計算し直します。

## 4. 検証に失敗したとき

サーバーが入力された値を入れてフォームを描き直し、wcstack はその欄から始めます。ページの側にエラーの処理は要りません。

```js
app.post("/orders", async (c) => {
  // … read the form, collect errors
  if (errors.length) return c.html(orderPage({ name, quantities, errors }), 422);
  // … save
  return c.redirect("/orders", 303);
});
```

最初の画面もエラーの画面も、同じ関数で描きます。

## 5. 一覧を描き、書き戻す

注文は手順 2 と同じように渡し、1 件ごとに、それを変えるための `url` を入れます。ページの状態は `orders.js` です。

```html
<wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>

<template data-wcs="for: page.orders">
  <tr>
    <td data-wcs="textContent: .name"></td>
    <td><button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button></td>
  </tr>
</template>
```

`hono/csrf` の `app.use(csrf())` は、要求の送信元を調べて、よそのサイトから送られたフォームを断ります。書き出すトークンも、送るトークンもありません。調べるのはフォームの Content-Type だけです。よそのサイトからの JSON の要求は、CORS ヘッダーで許可しないかぎりブラウザーが止めます。

```js
export default {
  $commandTokens: ["save"],
  $eventTokens: ["saved"],
  saving: false,
  error: null,

  get "page.orders.*.action"() {
    return this["page.orders.*.collected"] ? "Mark as waiting" : "Mark as collected";
  },
  toggle() {
    this.$command.save.emit(this["page.orders.*.url"], {
      method: "PATCH",
      body: { collected: !this["page.orders.*.collected"] },
    });
  },
  $on: {
    saved(state, event) {
      const { status, value } = event.detail;
      if (status !== 200) return; // the failure is in `error`
      const row = state["page.orders"].findIndex((order) => order.id === value.id);
      if (row >= 0) state[`page.orders.${row}.collected`] = value.collected;
    },
  },
};
```

サーバーは変えた後の値を返します。

```js
app.patch("/orders/:id", async (c) => {
  // … find the order
  const { collected } = await c.req.json();
  // … check it, save it
  return c.json({ id: order.id, collected });
});
```

## 6. 一覧をサーバーでも描く（任意）

手順 5 の一覧は、wcstack が読み込まれるまで空です。Hono は JavaScript で動くので、Node の上なら、同じテンプレートから [`@wcstack/server`](../../packages/server/README.ja.md) で行を描けます。ページに `enable-ssr` を付け、本文を `renderToString()` に通します。

```js
// views.js — npm install @wcstack/server
import { join } from "node:path";
import { raw } from "hono/html";
import { renderToString } from "@wcstack/server";

// アプリに届く origin。設定に書き、リクエストからは取らない
const ORIGIN = process.env.ORIGIN ?? "http://localhost:3000";

export const drawLists = async (path, body) => raw(await renderToString(String(await (await body).toString()), {
  url: ORIGIN + path,
  // <wcs-state src="/orders.js"> is read from the disk
  resolveModule: ({ pathname }) => join("public", pathname),
}));

export async function ordersPage(path, orders) {
  return layout("Your orders", await drawLists(path, html`
    ${seed({ orders })}
    <wcs-state enable-ssr src="/orders.js"></wcs-state>
    …手順 5 と同じマークアップ`));
}

// server.js
app.get("/orders", async (c) => c.html(await ordersPage(c.req.path, await readOrders(c))));
```

行は最初の HTML に入り、wcstack はその要素をそのまま引き取ります。描き直しません。

- **渡すのは本文だけで、ページ全体ではありません。** `renderToString()` が返すのは断片で、`<!doctype>` と `<html>` は残りません。
- **`url` に `c.req.url` を渡しません。** そのホスト名はリクエストの `Host` ヘッダーで、送る側が決められます。描画の間の `fetch("/…")` は `url` の origin へ行くので、サーバーがよそへ要求を送り、その答えをページに書くことになります。
- **ブラウザーの wcstack は、`@wcstack/server` と同じ major.minor にします。** 手順 1 の `<script>` には、`@5` の代わりにその版を書きます。
- **`$connectedCallback` はサーバーで動き、ブラウザーでは動きません。** 注文一覧のページにはありません。手順 3 のフォームはそこで `document` を読むので、今のままにします。HTML はもともと揃っています。
- **DOM を使わない描画**は 5.2 から。`renderer: "auto"` は、描けるページを文字列で短い時間で描き、ほかは今までどおり描きます。このページは、手順 2 の `mount=` があるので、5.2 までは後者です。5.3 からは文字列で描きます。[どのページが描けるか](../../packages/server/README.ja.md#dom-を使わない描画)。その描き方のサイトの例は [examples/ssr-news](../../examples/ssr-news/README.md) です。
- **ページを 1 度だけ読む**こともできます。5.4（未リリース）から。[`@wcstack/server-lite`](../../packages/server-lite/README.ja.md#ページを-1-度だけ読む-compile) の `compile()` が、このページと状態を起動時に読み、`page.render({ … })` にはリクエストごとのデータだけを渡します。ページの中の値は、テンプレートではなく状態から出します。import した状態の何がリクエストの間で共有されるかを、そこで読んでください。
- 5.1 までは、このページでコンソールに `[wcs/rendered-copy]` が出ます。誤った警告で、ページは動きます。

使用例に組み込み、Chromium で確かめました。リポジトリの使用例には入れていません。

## Hono での注意

- 使用例は `@hono/node-server` を使って Node で動かし、状態のファイルは `serveStatic` が `public/` から配ります。Workers と Bun では動かしていません。

## ページを検査する

lint にはテンプレートではなく、サーバーが返した HTML を渡します。テンプレートのループはたどれません。

```bash
mkdir -p site
curl -s localhost:3000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- 状態のファイルを、ページが指すとおりの場所に置きます。ここでは `site/order.js` です。
- 一覧に行があるページを使います。空の一覧には形が無いので、その下のパスがすべて指摘されます。
- コンソールを開いてページを見ます。wcstack の開発時の警告はそこに出ます。
