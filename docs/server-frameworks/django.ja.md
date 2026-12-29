# Django で wcstack を使う
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [django.md](./django.md) · ほかのサーバー: [server-frameworks.ja.md](../server-frameworks.ja.md)

ルート、セッション、検証、HTML は Django が受け持ったままです。wcstack は、利用者が見ている間に変わるところを足します。テンプレートに `data-wcs` 属性を書くだけで、加えるのは `<script>` タグ 1 つ、ビルドは要りません。

ここのコードは、動くアプリ [examples/server-frameworks/django](../../examples/server-frameworks/django/) から抜き出して短くしたものです。動かし方は [README](../../examples/server-frameworks/README.ja.md) にあります。

画面は 2 つで、それぞれがサーバーのページで wcstack を使う 2 つの形です。

- **サーバーが描いたフォーム**（手順 3 と 4）。HTML は最初からそろっていて、JavaScript が無くてもフォームは使えます。wcstack は小計と合計を足します。
- **wcstack が描く一覧**（手順 5）。サーバーは JSON を送ります。行は wcstack が読み込まれてから出て、その場で変わります。

## 1. wcstack を読み込む

レイアウト（`shop/templates/shop/base.html`）に書きます。

```html
{% load static %}<!doctype html>
<html lang="en">
  <head>
    <title>{% block title %}{% endblock %}</title>
    <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
  </head>
  <body>{% block content %}{% endblock %}</body>
</html>
```

本番では版を最後まで書き、`integrity` を付けます（[sri.ja.md](../sri.ja.md)）。ファイルを自分のサーバーから配ってもかまいません。Content-Security-Policy を使うときは [csp.ja.md](../csp.ja.md) を見てください。

## 2. ページのデータを渡す

ページの振る舞いは静的なファイル `order.js` に書きます。値はサーバーが JSON で渡します。JSON、それを `page` に置く `<wcs-state>`、ページ自身の状態の順に並べます。

```python
seed = {"items": [{key: item[key] for key in ("id", "price", "quantity")} for item in items]}
```

```html
{{ seed|json_script:"seed" }}
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="{% static 'shop/order.js' %}"></wcs-state>
```

これでページから `page.items.0.price` を読めます。`json_script` は `<script>` タグごと書き、中の `<` をエスケープします。JSON を `|safe` で書き出さないでください。値の中の `</script>` がブロックを終わらせます。

## 3. フォームに足す

ループが各行を書き、パスに行の番号を入れます。

```html
{% for item in items %}
<tr>
  <td><label for="{{ item.id }}">{{ item.name }}</label></td>
  <td><input type="number" id="{{ item.id }}" name="quantity_{{ item.id }}" value="{{ item.quantity }}" min="0" max="{{ item.stock }}"
             data-wcs="value#init=none: page.items.{{ forloop.counter0 }}.quantity"></td>
  <td>¥<span data-wcs="textContent: page.items.{{ forloop.counter0 }}.subtotal|locale(en-US)">{{ item.subtotal }}</span></td>
</tr>
{% endfor %}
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

```python
form = OrderForm(request.POST)
if not form.is_valid():
    return order_page(request, form, status=422)
# … save
return redirect("orders")
```

値の入った `Form` が入力を持っているので、同じテンプレートで描けます。フォームにはいつもどおり `{% csrf_token %}` を書きます。

## 5. 一覧を描き、書き戻す

注文は手順 2 と同じように渡し、1 件ごとに、それを変えるための `url` を入れます。ページの状態は `orders.js` です。

```html
<wcs-fetch-defaults>
  <wcs-fetch-header name="X-CSRFToken" value="{{ csrf_token }}"></wcs-fetch-header>
</wcs-fetch-defaults>
<wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>

<template data-wcs="for: page.orders">
  <tr>
    <td data-wcs="textContent: .name"></td>
    <td><button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button></td>
  </tr>
</template>
```

`<wcs-fetch-defaults>` のヘッダーは、ページが自分のオリジンへ出すすべての要求に付き、ほかのオリジンへは付きません。Django はトークンを `X-CSRFToken` から読み、無ければ 403 で断ります。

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

```python
@require_http_methods(["PATCH"])
def update_order(request, order_id):
    # … find the order
    collected = json.loads(request.body).get("collected")
    # … check it, save it
    return JsonResponse({"id": order_id, "collected": collected})
```

wcstack が読み込まれるまで一覧は空です。サーバーに行も描かせるには、[`@wcstack/server` を横で動かす](../server-markup-format.ja.md#b-wcstackserver-を横で動かす)か、5.2 からは[自分のテンプレートで描きます](../server-markup-format.ja.md#a-自分のテンプレートで描く)。

## Django での注意

- `USE_THOUSAND_SEPARATOR` を有効にすると、テンプレートは属性の中でも 1000 を `1,000` と書きます。`json_script` は影響を受けません。1,000 以上になりうる `id` や `value` には `|unlocalize` を付けます（`{% load l10n %}`）。

## ページを検査する

lint にはテンプレートではなく、サーバーが返した HTML を渡します。テンプレートのループはたどれません。

```bash
mkdir -p site
curl -s localhost:8000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- 状態のファイルを、ページが指すとおりの場所に置きます。ここでは `site/static/shop/order.js` です。
- 一覧に行があるページを使います。空の一覧には形が無いので、その下のパスがすべて指摘されます。
- コンソールを開いてページを見ます。wcstack の開発時の警告はそこに出ます。

**テストから確かめる。** 同じ検査をテストにすると、パスの綴り間違いで CI が落ちます。CI に Node が要ります。

```python
# shop/tests.py
import re
import subprocess
from pathlib import Path

from django.conf import settings
from django.contrib.staticfiles import finders
from django.test import SimpleTestCase
from django.urls import reverse


class LintTest(SimpleTestCase):
    def test_the_lint_passes_on_the_order_page(self):
        site = Path(settings.BASE_DIR, "lint-site")
        html = self.client.get(reverse("new_order")).content
        self.save(site / "order.html", html)
        src = re.search(rb'<wcs-state src="/([^"]+)"', html)[1].decode()
        self.save(site / src, Path(finders.find(src.removeprefix("static/"))).read_bytes())
        subprocess.run(["npx", "@wcstack/lint", "--strict", f"--root={site}", site / "order.html"], check=True)

    def save(self, file, content):
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(content)
```
