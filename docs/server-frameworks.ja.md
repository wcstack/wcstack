# Hono・Django・Rails・Laravel で wcstack を使う

**English**: [server-frameworks.md](./server-frameworks.md)

ページを描き、フォームを検証し、誰がログインしているかを知っているのは、すでにサーバーです。このガイドは、それを変えずに wcstack を足す手順です。`<script>` タグ 1 つで始まり、ビルドに Node は要らず、2 つ目のルーターも要りません。同じ小さなアプリ（コーヒー豆の注文）を 4 つのサーバーで同じように作り、同じブラウザーテストに通したものをもとに書いています: [examples/server-frameworks](../examples/server-frameworks/README.ja.md)。

| 部分 | 担当 |
|---|---|
| ルート、セッション、権限、検証、価格 | これまでどおりサーバー |
| ページの HTML | サーバーのテンプレート |
| 利用者が見ている間に変わるところ | wcstack。テンプレートに書いた `data-wcs` 属性から動く |

## どちらの形を使うか

| | サーバーが描いたフォーム | wcstack が描く一覧 |
|---|---|---|
| 使用例では | 注文の画面（`/`） | 注文の一覧（`/orders`） |
| 向いている場面 | 行が決まっていて、JavaScript が届く前や無いときにも動かしたい | 行をその場で足す、消す、変える |
| 最初の HTML にあるもの | 全部 | JSON のデータ。行は wcstack が読み込まれてから出る |
| 送信 | ブラウザーの普通のフォーム送信 | `<wcs-fetch>`。サーバーは JSON で答える |

1 つのページで両方を使えます。後者の代償は最初の一瞬です。スクリプトが届くまで一覧は空です。これらのサーバーが一覧の行も描けるようにする方法は、[#1038](https://github.com/wcstack/wcstack/issues/1038) で検討しています。

## 1. wcstack を読み込む

レイアウトの `<head>` に書きます。

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
```

本番では版を最後まで書き、`integrity` を付けます（[sri.ja.md](./sri.ja.md)）。ファイルを自分のサーバーから配ってもかまいません。Content-Security-Policy を使うときは [csp.ja.md](./csp.ja.md) を見てください。

## 2. ページのデータを渡す

振る舞いは静的なファイルに書き、誰に対しても同じものを返します。ページごとの値は JSON のブロックに入れ、この順に並べます。

```html
<script type="application/json" id="seed">{"items":[{"id":"ethiopia","price":1380,"quantity":0}]}</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="/order.js"></wcs-state>
```

これでページから `page.items.0.price` を読めます。JSON は、`<` をエスケープするヘルパーで書きます。そうしないと、値の中の `</script>` がブロックを終わらせます。

| サーバー | JSON のブロック |
|---|---|
| Hono | `<script>` の中に `${raw(JSON.stringify(data).replace(/</g, "\\u003c"))}` |
| Django | `{{ seed\|json_script:"seed" }}`。`<script>` も一緒に書かれる |
| Rails | `<script>` の中に `<%= raw json_escape(data.to_json) %>` |
| Laravel | `<script>` の中に `@json($seed)`。渡すのは変数 1 つだけ |

`{{ }}` は wcstack の文字の構文でもあります。Django と Blade では状態の側で切り、サーバーが出した値が束縛として読まれないようにします。

```js
export default {
  $behavior: { enableMustache: false },
};
```

## 3. サーバーが描いたフォームに足す

テンプレートのループが各行を書き、パスに行の番号を入れます。

```html
<!-- Django の例。ほかのサーバーとの違いはループの書き方だけ -->
{% for item in items %}
<tr>
  <td><input type="number" id="{{ item.id }}" name="quantity_{{ item.id }}" value="{{ item.quantity }}"
             data-wcs="value#init=none: page.items.{{ forloop.counter0 }}.quantity"></td>
  <td>¥<span data-wcs="textContent: page.items.{{ forloop.counter0 }}.subtotal|locale(en-US)">{{ item.subtotal }}</span></td>
</tr>
{% endfor %}
```

```js
export default {
  $connectedCallback() {
    this["page.items"].forEach((item, row) => {
      this[`page.items.${row}.quantity`] = Number(document.getElementById(item.id).value);
    });
  },
  get "page.items.*.subtotal"() {
    return this["page.items.*.price"] * (this["page.items.*.quantity"] ?? 0);
  },
};
```

- **wcstack が届く前の入力を残します。** フォームは最初から使えるので、スクリプトの読み込み中に入力されることがあります。既定では、その値を状態の値が上書きします。`#init=none` で入力欄に手を付けず、`$connectedCallback` で入力欄の値を受け取ります。「戻る」でブラウザーが復元した値も、同じ書き方で受け取れます。（普通の `<input>` では `#init=element` はこの役をしません。入力欄の値は残りますが、状態には伝わりません。）
- **wcstack が使わない欄は束縛しません。** 使用例の名前の欄は、サーバーだけが使います。
- **送信はブラウザーに任せます。** `onsubmit:` を書かなければ、サーバーのリダイレクト、エラーの画面、CSRF の欄がこれまでどおり働きます。
- **合計を信用しません。** ページが計算する値は、読む人のためのものです。価格はサーバーが自分のデータから計算し直します。

### 検証に失敗したとき

サーバーが入力された値を入れてページを描き直し、wcstack はその欄から始めます。ページの側でエラーを扱う必要はありません。

| サーバー | 使用例の書き方 |
|---|---|
| Hono | ステータス 422 でフォームを描く |
| Django | 値の入った `Form` をステータス 422 で描く |
| Rails | `render :new, status: :unprocessable_content`。200 で返したエラーの画面を Turbo は無視する |
| Laravel | `$request->validate()` が元のページへ戻す。ビューは `old()` と `$errors` を読む |

## 4. 一覧を描き、書き戻す

```html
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

```js
toggle() {
  this.$command.save.emit(this["page.orders.*.url"], {
    method: "PATCH",
    body: { collected: !this["page.orders.*.collected"] },
  });
},
```

`<wcs-fetch-defaults>` のヘッダーは、ページが自分のオリジンへ出すすべての要求に付き、ほかのオリジンへは付きません。各行の `url` はサーバーが JSON に入れます。ルートを書く場所が 1 つで済みます。

| サーバー | フォームの CSRF | `<wcs-fetch>` の CSRF | 断るとき |
|---|---|---|---|
| Hono | 不要。`csrf()` が送信元を調べる | 不要。`csrf()` が調べるのはフォームの Content-Type だけで、よそのサイトからの JSON の要求には、こちらの CORS ヘッダーが要る | 403 |
| Django | `{% csrf_token %}` | `X-CSRFToken`: `{{ csrf_token }}` | 403 |
| Rails | `form_with` が書く | `X-CSRF-Token`: `<%= form_authenticity_token %>` | 422 |
| Laravel | `@csrf` | `X-CSRF-TOKEN`: `{{ csrf_token() }}` | 419 |

Laravel では、上の `Accept` ヘッダーも要ります。無いと検証の失敗にリダイレクトで答え、それが成功として届きます。

## サーバーごとの注意

### Hono

- 使用例は `@hono/node-server` を使って Node で動かし、`hono/html` の `html` で描きます。JSX もビルドも使いません。Workers と Bun では動かしていません。
- `html` は埋め込んだ値をエスケープします。`raw` が要るのは JSON のブロックだけで、上のように `<` をエスケープします。
- JavaScript のサーバーなので、4 つの中でこれだけは、Node 上の `@wcstack/server` を使って `for:` の行を今でもサーバーで描けます: [examples/ssr](../examples/ssr/README.ja.md)。

### Django

- 状態のファイルは `{% static 'shop/order.js' %}` で指します。
- `USE_THOUSAND_SEPARATOR` を有効にすると、テンプレートは属性の中でも 1000 を `1,000` と書きます。`json_script` は影響を受けません。1,000 以上になりうる `id` や `value` には `|unlocalize` を付けます（`{% load l10n %}`）。

### Rails

- 状態のファイルは `asset_path "order.js"` で指します。ファイル名にダイジェストが付いても動きます。ただし、状態のファイルどうしの `import` は書き換わりません。1 つのファイルにまとめるか、読み込むものを pin します。
- wcstack のタグは `javascript_importmap_tags` の後に置きます。
- **新しい Rails アプリでは Turbo が有効です。** 状態は `data-turbo-permanent` の中ではなくページに置き、ページのキャッシュを切ります。切らないと、「戻る」でもう更新されない写しが出ます。

  ```html
  <meta name="turbo-cache-control" content="no-cache">
  ```

  Frame と morph にはさらに手当てが要ります: [islands.ja.md](./islands.ja.md)。まとめて使える橋渡しは [#1040](https://github.com/wcstack/wcstack/issues/1040) で検討しています。

### Laravel

- 状態のファイルは `public/` に置き、`asset('order.js')` で指します。Vite は要りません。
- `@json($seed)` に渡す値はコントローラーで作ります。`@json([...])` の中にコンマがあると、エスケープが効かなくなります。
- Livewire と Inertia のページは [islands.ja.md](./islands.ja.md#livewire-のページで) を見てください。

### ほかのサーバー

サーバーごとに違うのは 3 つです。`<` をエスケープする JSON のヘルパー、CSRF トークンの読み方と送り方、静的なファイルの指し方です。残りはこのガイドのとおりです。

## ページを検査する

lint はサーバーのテンプレートをたどれません。テンプレート自身の `{{ }}` を指摘し、ループが書くものは見落とします。代わりに、サーバーが返した HTML を渡します。

```bash
curl -s localhost:8000/ > site/order.html          # site/ には order.js も、ページが指すパスに置く
npx @wcstack/lint --strict --root=site site/order.html
```

- 一覧に行があるページを使います。空の一覧には形が無いので、その下のパスがすべて指摘されます。
- lint は完全な URL を読みません。Laravel の `asset()` は完全な URL を書くので、先にオリジンを取り除きます（`sed 's#http://localhost:8000##g'`）。
- コンソールを開いてページを見ます。wcstack の開発時の警告はそこに出ます。
