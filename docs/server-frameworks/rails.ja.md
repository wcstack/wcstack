# Rails で wcstack を使う
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**English**: [rails.md](./rails.md) · ほかのサーバー: [server-frameworks.ja.md](../server-frameworks.ja.md)

ルート、セッション、検証、HTML は Rails が受け持ったままです。wcstack は、利用者が見ている間に変わるところを足します。テンプレートに `data-wcs` 属性を書くだけで、加えるのは `<script>` タグ 1 つ、ビルドは要りません。

ここのコードは、動くアプリ [examples/server-frameworks/rails](../../examples/server-frameworks/rails/) から抜き出して短くしたものです。動かし方は [README](../../examples/server-frameworks/README.ja.md) にあります。

画面は 2 つで、それぞれがサーバーのページで wcstack を使う 2 つの形です。

- **サーバーが描いたフォーム**（手順 3 と 4）。HTML は最初からそろっていて、JavaScript が無くてもフォームは使えます。wcstack は小計と合計を足します。
- **wcstack が描く一覧**（手順 5）。サーバーは JSON を送ります。行は wcstack が読み込まれてから出て、その場で変わります。

## 1. wcstack を読み込む

レイアウト（`app/views/layouts/application.html.erb`）に書きます。

```erb
<head>
  <title><%= yield :title %></title>
  <%= csrf_meta_tags %>
  <meta name="turbo-cache-control" content="no-cache">
  <%= javascript_importmap_tags %>
  <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
</head>
```

タグは `javascript_importmap_tags` の後に置きます。`turbo-cache-control` の行は、新しい Rails アプリで有効になっている Turbo のためのものです。Turbo のページのキャッシュから戻ると、もう更新されない写しが出ます。この行があれば、「戻る」でサーバーに取りに行きます。

本番では版を最後まで書き、`integrity` を付けます（[sri.ja.md](../sri.ja.md)）。ファイルを自分のサーバーから配ってもかまいません。Content-Security-Policy を使うときは [csp.ja.md](../csp.ja.md) を見てください。

## 2. ページのデータを渡す

ページの振る舞いは静的なファイル `order.js` に書きます。値はサーバーが JSON で渡します。JSON、それを `page` に置く `<wcs-state>`、ページ自身の状態の順に並べます。

```erb
<script type="application/json" id="seed"><%= raw json_escape({ items: @order.items.map { _1.slice(:id, :price, :quantity) } }.to_json) %></script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="<%= asset_path "order.js" %>"></wcs-state>
```

これでページから `page.items.0.price` を読めます。`json_escape` は `<` を `\u003c` と書きます。これが無いと、値の中の `</script>` がブロックを終わらせることがあります。`raw` は、ERB が引用符を `&quot;` に変えるのを防ぎます。

## 3. フォームに足す

ループが各行を書き、パスに行の番号を入れます。

```erb
<% @order.items.each_with_index do |item, i| %>
  <tr>
    <td><label for="<%= item[:id] %>"><%= item[:name] %></label></td>
    <td><%= number_field_tag "quantities[#{item[:id]}]", item[:quantity], id: item[:id], min: 0, max: item[:stock],
              data: { wcs: "value#init=none: page.items.#{i}.quantity" } %></td>
    <td>¥<span data-wcs="textContent: page.items.<%= i %>.subtotal|locale(en-US)"><%= number_with_delimiter item[:subtotal] %></span></td>
  </tr>
<% end %>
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

```ruby
def create
  @order = Order.new(params.permit(:name, quantities: {}))
  return render :new, status: :unprocessable_content if @order.invalid?
  # … save
  redirect_to orders_path, status: :see_other
end
```

どちらのステータスも Turbo に必要です。200 で返したエラーの画面を Turbo は無視します。CSRF の欄は `form_with` が書きます。

## 5. 一覧を描き、書き戻す

注文は手順 2 と同じように渡し、1 件ごとに、それを変えるための `url` を入れます。ページの状態は `orders.js` です。

```erb
<wcs-fetch-defaults>
  <wcs-fetch-header name="X-CSRF-Token" value="<%= form_authenticity_token %>"></wcs-fetch-header>
</wcs-fetch-defaults>
<wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>

<template data-wcs="for: page.orders">
  <tr>
    <td data-wcs="textContent: .name"></td>
    <td><button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button></td>
  </tr>
</template>
```

`<wcs-fetch-defaults>` のヘッダーは、ページが自分のオリジンへ出すすべての要求に付き、ほかのオリジンへは付きません。Rails はトークンを `X-CSRF-Token` から読み、無ければ 422 で断ります。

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

```ruby
def update
  # … find the order, check params[:collected], save it
  render json: { id: order["id"], collected: }
end
```

wcstack が読み込まれるまで一覧は空です。サーバーに行も描かせるには、[`@wcstack/server` を横で動かす](../server-markup-format.ja.md#b-wcstackserver-を横で動かす)か、5.2 からは[自分のテンプレートで描きます](../server-markup-format.ja.md#a-自分のテンプレートで描く)。

## Rails での注意

- `asset_path` はファイル名にダイジェストを付けますが、`<wcs-state src>` はそのまま読めます。状態のファイルどうしの `import` は書き換わりません。1 つのファイルにまとめるか、読み込むものを pin します。
- `<wcs-state>` を `data-turbo-permanent` の中に置かないでください。前のページの状態が残り、新しいページは束縛されません。
- Turbo の Frame・Stream・morph はページの一部を入れ替えるので、さらに手当てが要ります: [islands.ja.md](../islands.ja.md)。5.2 からは [`@wcstack/turbo`](../../packages/turbo/README.ja.md) がスクリプト 1 つでこれを行い、上の `turbo-cache-control` の行も要らなくなります。

## ページを検査する

lint にはテンプレートではなく、サーバーが返した HTML を渡します。テンプレートのループはたどれません。

```bash
mkdir -p site
curl -s localhost:3000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- 状態のファイルを、ページが指すとおりの場所に置きます。ここでは `site/assets/order-<digest>.js` です。
- 一覧に行があるページを使います。空の一覧には形が無いので、その下のパスがすべて指摘されます。
- コンソールを開いてページを見ます。wcstack の開発時の警告はそこに出ます。

**テストから確かめる。** 同じ検査をテストにすると、パスの綴り間違いで CI が落ちます。CI に Node が要ります。

```ruby
# test/integration/lint_test.rb
require "test_helper"

class LintTest < ActionDispatch::IntegrationTest
  test "the lint passes on the order page" do
    site = Rails.root.join("tmp/lint")
    get root_path
    save site, "order.html"
    get css_select("wcs-state[src]").first["src"]
    save site, path.delete_prefix("/")
    assert system("npx", "@wcstack/lint", "--strict", "--root=#{site}", site.join("order.html").to_s)
  end

  private

  def save(site, name)
    file = site.join(name)
    file.dirname.mkpath
    file.binwrite(response.body)
  end
end
```

## Rails の型を画面の検査に使う

画面に渡す JSON をシリアライザーで書けば、その型で ERB の綴り間違いを見つけられます。[Typelizer](https://github.com/skryukov/typelizer) が、DB の列から TypeScript の型を作ります。ビルドは要りません。例は、見積書を `<wcs-state mount="saved">` に渡すページです。

```ruby
# Gemfile: gem "alba", gem "typelizer"
class QuoteResource
  include Alba::Resource
  helper Typelizer::DSL
  typelize_from Quote
  attributes :title, :discount
  many :items, resource: ItemResource
end
```

状態のファイルに、その型を付けます。値は `mount=` が入れるので、`undefined` のままにします。

```js
export default {
  /** @type {import("./types/serializers").Quote} */ saved: undefined,
  // …
};
```

型が読めるように、`tsconfig.json` を置きます。

```json
{
  "compilerOptions": {
    "allowJs": true, "checkJs": true, "noEmit": true,
    "target": "esnext", "module": "esnext", "moduleResolution": "bundler",
    "paths": { "@/types": ["./app/javascript/types/serializers"] }
  },
  "include": ["app/javascript/quote.js"]
}
```

型を書き出し、検査用の `wcstack.manifest.json` を作って、ERB を検査します。

```bash
bin/rails typelizer:generate
npx -p @wcstack/typescript -p typescript wcs-schema emit app/javascript/quote.js --out=app/views/wcstack.manifest.json
npx @wcstack/lint app/views/quotes/show.html.erb
```

- ERB の `saved.titel` と、行の `.prise` が error になります。空の一覧でも見つかります。
- **CI では `wcs-schema check app/javascript/quote.js --manifest=app/views/wcstack.manifest.json` を動かします。** Rails で列の名前を変えて manifest を作り直していないと、失敗します。
- **ほかの volume も書き出します。** `saved` のように状態のファイルに書くか、`wcs-schema emit <ファイル> --mount=<名前> --merge` で足します。無いと、その下の正しいパスが error になります。
- 5.3 までは、manifest の `stateSource` の行を消してください。残すと、`src` を `asset_path` で書いたページに当たりません。5.4（未リリース）からは消さなくて済みます。
- 状態のコードの綴り間違いも見つけるには、上のテストの `site` にも manifest を置きます。
