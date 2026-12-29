# Laravel Go で wcstack を使う
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [laravel-go.md](./laravel-go.md) · ほかのサーバー: [server-frameworks.ja.md](../server-frameworks.ja.md)

ルート、セッション、検証、HTML は Laravel が受け持ったままです。wcstack は、利用者が見ている間に変わるところを足します。テンプレートに `data-wcs` 属性を書くだけで、加えるのは `<script>` タグ 1 つ、ビルドは要りません。

ここのコードは、動くアプリ [examples/server-frameworks/laravel-go](../../examples/server-frameworks/laravel-go/) から抜き出して短くしたものです。動かし方は [README](../../examples/server-frameworks/README.ja.md) にあります。

Laravel Go はベータ版です。このガイドは 0.7.0 で確かめたもので、正式版までに書き方が変わることがあります。PHP の Laravel のガイドは[こちら](./laravel.ja.md)です。

画面は 2 つで、それぞれがサーバーのページで wcstack を使う 2 つの形です。

- **サーバーが描いたフォーム**（手順 3 と 4）。HTML は最初からそろっていて、JavaScript が無くてもフォームは使えます。wcstack は小計と合計を足します。
- **wcstack が描く一覧**（手順 5）。サーバーは JSON を送ります。行は wcstack が読み込まれてから出て、その場で変わります。

## 1. wcstack を読み込む

レイアウト（`resources/views/layout.html`）に書きます。

```html
<!doctype html>
<html lang="en">
  <head>
    <title>{{block "title" .}}{{end}}</title>
    <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
  </head>
  <body>{{block "content" .}}{{end}}</body>
</html>
```

本番では版を最後まで書き、`integrity` を付けます（[sri.ja.md](../sri.ja.md)）。ファイルを自分のサーバーから配ってもかまいません。Content-Security-Policy を使うときは [csp.ja.md](../csp.ja.md) を見てください。

## 2. ページのデータを渡す

ページの振る舞いは静的なファイル `order.js` に書きます。値はサーバーが JSON で渡します。JSON、それを `page` に置く `<wcs-state>`、ページ自身の状態の順に並べます。

```go
return web.View("orders.create", createPage{
	Items: items, // what the view draws
	Seed:  map[string]any{"items": seed}, // id, price and quantity of each
})
```

```html
<script type="application/json" id="seed">{{.Seed}}</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="/order.js"></wcs-state>
```

これでページから `page.items.0.price` を読めます。`<script type="application/json">` の中に値を書くと、`html/template` が JSON にして `<` をエスケープします。

- **`json` 関数は使いません。** 属性のための関数で、`<script>` の中では JSON 全体が引用符の付いた 1 つの文字列になります。
- **名前は構造体のタグで決めます**（`json:"id"`）。タグが無いと、`ID` のように大文字で始まる名前で届きます。
- **空の一覧は `[]Order{}` で始めます。** nil のスライスは `null` になり、一覧として読めません。

## 3. フォームに足す

ループが各行を書き、パスに行の番号を入れます。

```html
{{range $i, $item := .Items}}
<tr>
  <td><label for="{{.ID}}">{{.Name}}</label></td>
  <td><input type="number" id="{{.ID}}" name="quantities[]" value="{{.Quantity}}" min="0" max="{{.Stock}}"
             data-wcs="value#init=none: page.items.{{$i}}.quantity"></td>
  <td>¥<span data-wcs="textContent: page.items.{{$i}}.subtotal|locale(en-US)">{{comma .Subtotal}}</span></td>
</tr>
{{end}}
```

`comma` は 3 桁ごとにコンマを入れる関数で、使用例が `bootstrap/app.go` で足しています。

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

```go
func Create(r *web.Request) *web.Response {
	entered := []any{}
	if old, ok := r.Session().OldInput("quantities"); ok {
		entered, _ = old.([]any)
	}
	// … the view, as above
}

func Store(r *web.Request) *web.Response {
	var form struct {
		Name       string `json:"name"`
		Quantities []int  `json:"quantities"` // in the order of the menu
	}
	err := r.ValidateInto(&form,
		rule.Field(&form.Name, rule.Required, rule.Max(50)),
		rule.Field(&form.Quantities, rule.Size(len(menu)), rule.Each(rule.Min(0))),
	)
	if err != nil {
		return web.Fail(err)
	}
	// … save
	return web.Redirect("/orders")
}
```

`web.Fail(err)` はブラウザーをフォームへ戻します。ハンドラーは数量を `OldInput` から、ビューは名前を `old`、エラーを `errors` から読みます。フォームには `{{csrfField}}` を書きます。

## 5. 一覧を描き、書き戻す

注文は手順 2 と同じように渡し、1 件ごとに、それを変えるための `url` を入れます。ページの状態は `orders.js` です。

```html
<wcs-fetch-defaults>
  <wcs-fetch-header name="Accept" value="application/json"></wcs-fetch-header>
  <wcs-fetch-header name="X-CSRF-TOKEN" value="{{csrfToken}}"></wcs-fetch-header>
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

```go
func Update(r *web.Request) *web.Response {
	// … find the order
	var body struct {
		Collected *bool `json:"collected"`
	}
	if err := r.ValidateInto(&body, rule.Field(&body.Collected, rule.Required)); err != nil {
		return web.Fail(err)
	}
	// … save it
	return web.JSON(map[string]any{"id": id, "collected": *body.Collected})
}
```

wcstack が読み込まれるまで一覧は空です。サーバーに行も描かせるには、[`@wcstack/server` を横で動かす](../server-markup-format.ja.md#b-wcstackserver-を横で動かす)か、5.2 からは[自分のテンプレートで描きます](../server-markup-format.ja.md#a-自分のテンプレートで描く)。

## Laravel Go での注意

- 状態のファイルは `public/` に置きます。Vite は要りません。
- **ビューに書いた HTML のコメントは、出力に残りません。** サーバーが描いた行を wcstack に引き継がせる印（[server-markup-format.ja.md](../server-markup-format.ja.md)）はコメントなので、値として出します。`bootstrap/app.go` の `ViewFuncs` に関数を足し、`{{mark "wcs-rows"}}` と書きます。

  ```go
  "mark": func(name string) template.HTML { return template.HTML("<!--" + name + "-->") },
  ```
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

```go
// tests/lint_test.go
package tests

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"go.laravel.com/laraveltest"

	"app/bootstrap"
)

func TestTheLintPassesOnTheOrderPage(t *testing.T) {
	client := laraveltest.New(t, bootstrap.Options())
	page := filepath.Join(t.TempDir(), "order.html")
	if err := os.WriteFile(page, []byte(client.Get("/").AssertOK().Body), 0o644); err != nil {
		t.Fatal(err)
	}
	public, _ := filepath.Abs("../public")
	out, err := exec.Command("npx", "@wcstack/lint", "--strict", "--root="+public, page).CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
}
```
