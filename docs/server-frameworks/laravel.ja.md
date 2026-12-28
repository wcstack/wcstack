# Laravel で wcstack を使う
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [laravel.md](./laravel.md) · ほかのサーバー: [server-frameworks.ja.md](../server-frameworks.ja.md)

ルート、セッション、検証、HTML は Laravel が受け持ったままです。wcstack は、利用者が見ている間に変わるところを足します。テンプレートに `data-wcs` 属性を書くだけで、加えるのは `<script>` タグ 1 つ、ビルドは要りません。

ここのコードは、動くアプリ [examples/server-frameworks/laravel](../../examples/server-frameworks/laravel/) から抜き出して短くしたものです。動かし方は [README](../../examples/server-frameworks/README.ja.md) にあります。

画面は 2 つで、それぞれがサーバーのページで wcstack を使う 2 つの形です。

- **サーバーが描いたフォーム**（手順 3 と 4）。HTML は最初からそろっていて、JavaScript が無くてもフォームは使えます。wcstack は小計と合計を足します。
- **wcstack が描く一覧**（手順 5）。サーバーは JSON を送ります。行は wcstack が読み込まれてから出て、その場で変わります。

## 1. wcstack を読み込む

レイアウト（`resources/views/components/layout.blade.php`）に書きます。

```blade
@props(['title'])
<!doctype html>
<html lang="en">
  <head>
    <title>{{ $title }}</title>
    <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
  </head>
  <body>{{ $slot }}</body>
</html>
```

本番では版を最後まで書き、`integrity` を付けます（[sri.ja.md](../sri.ja.md)）。ファイルを自分のサーバーから配ってもかまいません。Content-Security-Policy を使うときは [csp.ja.md](../csp.ja.md) を見てください。

## 2. ページのデータを渡す

ページの振る舞いは静的なファイル `order.js` に書きます。値はサーバーが JSON で渡します。JSON、それを `page` に置く `<wcs-state>`、ページ自身の状態の順に並べます。

```php
return view('orders.create', [
    'items' => $items,
    'seed' => ['items' => $items->select(['id', 'price', 'quantity'])],
]);
```

```blade
<script type="application/json" id="seed">@json($seed)</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="{{ asset('order.js') }}"></wcs-state>
```

これでページから `page.items.0.price` を読めます。値はコントローラーで作り、`@json` には変数 1 つだけを渡します。`@json` は `<` をエスケープしますが、`@json([...])` のように中に配列を書くと、最初のコンマでエスケープが効かなくなり、値によってはページが壊れます。

## 3. フォームに足す

ループが各行を書き、パスに行の番号を入れます。

```blade
@foreach ($items as $i => $item)
<tr>
  <td><label for="{{ $item['id'] }}">{{ $item['name'] }}</label></td>
  <td><input type="number" id="{{ $item['id'] }}" name="quantities[{{ $item['id'] }}]" value="{{ $item['quantity'] }}" min="0" max="{{ $item['stock'] }}"
             data-wcs="value#init=none: page.items.{{ $i }}.quantity"></td>
  <td>¥<span data-wcs="textContent: page.items.{{ $i }}.subtotal|locale(en-US)">{{ number_format($item['subtotal']) }}</span></td>
</tr>
@endforeach
```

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

```php
public function create(Request $request): View
{
    $items = $this->items($request->old('quantities', []));
    // … the view, as above
}

public function store(Request $request): RedirectResponse
{
    $input = $request->validate($rules);
    // … save
    return to_route('orders.index');
}
```

`validate()` はブラウザーをフォームへ戻します。コントローラーは数量を `old()` から、ビューはエラーを `$errors` から読みます。フォームにはいつもどおり `@csrf` を書きます。

## 5. 一覧を描き、書き戻す

注文は手順 2 と同じように渡し、1 件ごとに、それを変えるための `url` を入れます。ページの状態は `orders.js` です。

```blade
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

`<wcs-fetch-defaults>` のヘッダーは、ページが自分のオリジンへ出すすべての要求に付き、ほかのオリジンへは付きません。Laravel はトークンを `X-CSRF-TOKEN` から読み、無ければ 419 で断ります。`Accept` も必要です。無いと検証の失敗にリダイレクトで答え、それが成功として届きます。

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

```php
public function update(Request $request, int $id): JsonResponse
{
    // … find the order
    $collected = $request->validate(['collected' => ['required', 'boolean']])['collected'];
    // … save it
    return response()->json(['id' => $id, 'collected' => $collected]);
}
```

wcstack が読み込まれるまで一覧は空です。サーバーに行も描かせるには、[`@wcstack/server` を横で動かす](../server-markup-format.ja.md#b-wcstackserver-を横で動かす)か、5.2 からは[自分のテンプレートで描きます](../server-markup-format.ja.md#a-自分のテンプレートで描く)。

## Laravel での注意

- 状態のファイルは `public/` に置きます。Vite は要りません。
- Livewire はコンポーネントを描き直し、Inertia は React や Vue でページを描きます。どちらもさらに手当てが要ります: [Livewire](../islands.ja.md#livewire-のページで)、[React と Vue](../islands.ja.md#react-や-vue-のコンポーネントの中のアイランド)。

## ページを検査する

lint にはテンプレートではなく、サーバーが返した HTML を渡します。テンプレートのループはたどれません。

```bash
mkdir -p site
curl -s localhost:8000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- 状態のファイルを、ページが指すとおりの場所に置きます。ここでは `site/order.js` です。
- 一覧に行があるページを使います。空の一覧には形が無いので、その下のパスがすべて指摘されます。
- `asset()` は完全な URL を書きますが、lint はそれを読みません。先にオリジンを取り除きます: `curl -s localhost:8000/ | sed 's#http://localhost:8000##g' > site/order.html`。
- コンソールを開いてページを見ます。wcstack の開発時の警告はそこに出ます。

**テストから確かめる。** 同じ検査をテストにすると、パスの綴り間違いで CI が落ちます。CI に Node が要ります。

```php
// tests/Feature/LintTest.php
namespace Tests\Feature;

use Illuminate\Support\Facades\Process;
use Tests\TestCase;

class LintTest extends TestCase
{
    public function test_the_lint_passes_on_the_order_page(): void
    {
        $page = storage_path('app/order.html');
        // asset() writes the full URL, which the lint does not read
        file_put_contents($page, str_replace(url('/').'/', '/', $this->get('/')->getContent()));
        $lint = Process::run(['npx', '@wcstack/lint', '--strict', '--root='.public_path(), $page]);
        $this->assertTrue($lint->successful(), $lint->output());
    }
}
```
