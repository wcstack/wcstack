# Laravel Rust で wcstack を使う
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [laravel-rust.md](./laravel-rust.md) · ほかのサーバー: [server-frameworks.ja.md](../server-frameworks.ja.md)

ルート、セッション、検証、HTML は Laravel が受け持ったままです。wcstack は、利用者が見ている間に変わるところを足します。テンプレートに `data-wcs` 属性を書くだけで、加えるのは `<script>` タグ 1 つ、ビルドは要りません。

ここのコードは、動くアプリ [examples/server-frameworks/laravel-rust](../../examples/server-frameworks/laravel-rust/) から抜き出して短くしたものです。動かし方は [README](../../examples/server-frameworks/README.ja.md) にあります。

Laravel Rust はベータ版です。このガイドは 0.7.0 で確かめたもので、正式版までに書き方が変わることがあります。PHP の Laravel のガイドは[こちら](./laravel.ja.md)です。

画面は 2 つで、それぞれがサーバーのページで wcstack を使う 2 つの形です。

- **サーバーが描いたフォーム**（手順 3 と 4）。HTML は最初からそろっていて、JavaScript が無くてもフォームは使えます。wcstack は小計と合計を足します。
- **wcstack が描く一覧**（手順 5）。サーバーは JSON を送ります。行は wcstack が読み込まれてから出て、その場で変わります。

## 1. wcstack を読み込む

レイアウト（`resources/views/layout.html`）に書きます。

```jinja
<!doctype html>
<html lang="en">
  <head>
    <title>{% block title %}{% endblock %}</title>
    <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
  </head>
  <body>{% block body %}{% endblock %}</body>
</html>
```

本番では版を最後まで書き、`integrity` を付けます（[sri.ja.md](../sri.ja.md)）。ファイルを自分のサーバーから配ってもかまいません。Content-Security-Policy を使うときは [csp.ja.md](../csp.ja.md) を見てください。

## 2. ページのデータを渡す

ページの振る舞いは静的なファイル `order.js` に書きます。値はサーバーが JSON で渡します。JSON、それを `page` に置く `<wcs-state>`、ページ自身の状態の順に並べます。

```rust
let seed = json!({ "items": seed }); // id, price and quantity of each
view("orders.create", data! { items, total, seed })
```

```jinja
<script type="application/json" id="seed">{{ seed|tojson }}</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="/order.js"></wcs-state>
```

これでページから `page.items.0.price` を読めます。`tojson` は `<` をエスケープします。`js` フィルタは使いません。JavaScript の式を書くためのもので、``JSON.parse(`…`)`` が出るので JSON として読めません。

## 3. フォームに足す

ループが各行を書き、パスに行の番号を入れます。

```jinja
{% for item in items %}
<tr>
  <td><label for="{{ item.id }}">{{ item.name }}</label></td>
  <td><input type="number" id="{{ item.id }}" name="quantities[]" value="{{ item.quantity }}" min="0" max="{{ item.stock }}"
             data-wcs="value#init=none: page.items.{{ loop.index0 }}.quantity"></td>
  <td>¥<span data-wcs="textContent: page.items.{{ loop.index0 }}.subtotal|locale(en-US)">{{ item.subtotal|comma }}</span></td>
</tr>
{% endfor %}
```

`comma` は 3 桁ごとにコンマを入れるフィルタで、使用例が `src/app.rs` で足しています。

小計と合計は `order.js` が計算します。合計は、ページのどこにでも `<output data-wcs="textContent: total|locale(en-US)">` で出せます。

```js
export default {
  $behavior: { enableMustache: false }, // `{{ }}` belongs to the server's templates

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

```rust
pub async fn create(request: Request) -> View {
    let entered: Vec<Value> = request.old("quantities").unwrap_or_default();
    // … the view, as above
}

#[laravel::input]
#[validate(anyone)]
pub struct StoreOrder {
    #[validate(required, max_length(50))]
    name: String,
    /// In the order of the menu.
    #[validate(min_items(3), max_items(3))]
    quantities: Vec<Option<u32>>,
}

pub async fn store(session: Session, Valid(form): Valid<StoreOrder>) -> laravel::Result<Redirect> {
    // … save
    Ok(Redirect::to("/orders"))
}
```

`Valid` は、検証に失敗するとブラウザーをフォームへ戻し、`store` を呼びません。ハンドラーは数量を `request.old` から、ビューは名前を `old`、エラーを `errors` から読みます。フォームには `{{ csrf_field() }}` を書きます。

## 5. 一覧を描き、書き戻す

注文は手順 2 と同じように渡し、1 件ごとに、それを変えるための `url` を入れます。ページの状態は `orders.js` です。

```jinja
<wcs-fetch-defaults>
  <wcs-fetch-header name="Accept" value="application/json"></wcs-fetch-header>
  <wcs-fetch-header name="X-CSRF-TOKEN" value="{{ csrf_token() }}"></wcs-fetch-header>
</wcs-fetch-defaults>
<wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>

<template data-wcs="for: page.orders">
  <tr>
    <td data-wcs="textContent: .name"></td>
    <td><button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button></td>
  </tr>
</template>
```

`<wcs-fetch-defaults>` のヘッダーは、ページが自分のオリジンへ出すすべての要求に付き、ほかのオリジンへは付きません。Laravel はトークンを `X-CSRF-TOKEN` から読み、合わなければ 403 で断ります。HTTPS では、ブラウザーの `Sec-Fetch-Site: same-origin` だけでも通します。暗号化していない HTTP ではブラウザーがこれを送らないので、トークンも渡しておきます。`Accept` も必要です。無いと検証の失敗にリダイレクトで答え、それが成功として届きます。

```js
export default {
  $behavior: { enableMustache: false }, // `{{ }}` belongs to the server's templates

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

```rust
#[laravel::input]
#[validate(anyone)]
pub struct Change { collected: bool }

pub async fn update(session: Session, Params(id): Params<u32>, Valid(change): Valid<Change>) -> laravel::Result<Json<Value>> {
    // … find the order and save it
    Ok(Json(json!({ "id": id, "collected": change.collected })))
}
```

wcstack が読み込まれるまで一覧は空です。サーバーに行も描かせるには、[`@wcstack/server` を横で動かす](../server-markup-format.ja.md#b-wcstackserver-を横で動かす)か、5.2 からは[自分のテンプレートで描きます](../server-markup-format.ja.md#a-自分のテンプレートで描く)。

## Laravel Rust での注意

- 状態のファイルは `public/` に置きます。Vite は要りません。
- **渡していない値をビューに書くと 500 になります。** [サーバーが描いた行を wcstack に引き継がせる](../server-markup-format.ja.md)とき、`for:` の中に置く空の行にも、すべての値を渡します。
- **ビューは実行ファイルに入りません。** `resources/` と `public/` も一緒に配ります。
- Inertia は React や Vue でページを描きます。さらに手当てが要ります: [React と Vue](../islands.ja.md#react-や-vue-のコンポーネントの中のアイランド)。

## ページを検査する

lint にはテンプレートではなく、サーバーが返した HTML を渡します。テンプレートのループはたどれません。

```bash
mkdir -p site
curl -s localhost:8000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- 状態のファイルを、ページが指すとおりの場所に置きます。ここでは `site/order.js` です。
- 一覧に行があるページを使います。空の一覧には形が無いので、その下のパスがすべて指摘されます。
- コンソールを開いてページを見ます。wcstack の開発時の警告はそこに出ます。

**テストから確かめる。** 同じ検査をテストにすると、パスの綴り間違いで CI が落ちます。CI に Node が要ります。

```rust
// tests/lint.rs
use std::process::Command;

use laravel::testing::prelude::*;

fn shop() -> Application {
    app::app::configure().for_testing(env!("CARGO_MANIFEST_DIR")).create()
}

#[laravel::test(app = shop)]
async fn the_lint_passes_on_the_order_page(app: Application) {
    let page = std::env::temp_dir().join("order.html");
    std::fs::write(&page, app.get("/").await.assert_ok().text()).unwrap();
    let lint = Command::new("npx")
        .args(["@wcstack/lint", "--strict", concat!("--root=", env!("CARGO_MANIFEST_DIR"), "/public")])
        .arg(&page)
        .output()
        .unwrap();
    assert!(lint.status.success(), "{}", String::from_utf8_lossy(&lint.stdout));
}
```
