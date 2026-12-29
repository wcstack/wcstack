# wcstack on Rails
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [rails.ja.md](./rails.ja.md) · Other servers: [server-frameworks.md](../server-frameworks.md)

Rails keeps the routes, the sessions, the validation and the HTML. wcstack adds what changes while the user looks at the page, from `data-wcs` attributes in the templates. There is one `<script>` tag to add and nothing to build.

The code here is from a working app, [examples/server-frameworks/rails](../../examples/server-frameworks/rails/), shortened. To run it, see its [README](../../examples/server-frameworks/README.md).

It has two pages, and they are the two ways to use wcstack on a server's page:

- **A form the server rendered** (steps 3 and 4). The HTML is complete, and the form works without JavaScript. wcstack adds the subtotals and the total.
- **A list wcstack draws** (step 5). The server sends JSON. The rows appear once wcstack has loaded, and change in place.

## 1. Load wcstack

In the layout, `app/views/layouts/application.html.erb`:

```erb
<head>
  <title><%= yield :title %></title>
  <%= csrf_meta_tags %>
  <meta name="turbo-cache-control" content="no-cache">
  <%= javascript_importmap_tags %>
  <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
</head>
```

Put the tag after `javascript_importmap_tags`. The `turbo-cache-control` line is for Turbo, which a new Rails app has on: from its page cache, Back shows a copy that no longer updates. With the line, Back asks the server.

In production, name the full version and add its `integrity` ([sri.md](../sri.md)), or serve the file yourself. With a Content-Security-Policy, see [csp.md](../csp.md).

## 2. Hand over the page's data

The page's behaviour is a static file, `order.js`. Its values come from the server as JSON, in this order: the JSON, the `<wcs-state>` that mounts it under `page`, and the page's own state.

```erb
<script type="application/json" id="seed"><%= raw json_escape({ items: @order.items.map { _1.slice(:id, :price, :quantity) } }.to_json) %></script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="<%= asset_path "order.js" %>"></wcs-state>
```

The page can now read `page.items.0.price`. `json_escape` writes `<` as `\u003c`. Without it, a value holding `</script>` can end the block. `raw` keeps ERB from turning the quotes into `&quot;`.

## 3. Add to the form

The loop writes each row with its index in the path:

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

`order.js` computes the subtotals and the total. `<output data-wcs="textContent: total|locale(en-US)">` shows the total anywhere on the page.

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

- **What was typed before wcstack arrived is kept.** By default the state would write its own value over it. `#init=none` leaves the field alone, and `$connectedCallback` takes its value. A value the browser restores on Back is covered too.
- **The submit is the browser's.** With no `onsubmit:`, the server's redirect and error page work as they always did.
- **The total is for the reader.** The server computes the price again from its own data.

## 4. When validation fails

The server draws the form again with what was entered, and wcstack starts from those fields. The page has no error handling of its own.

```ruby
def create
  @order = Order.new(params.permit(:name, quantities: {}))
  return render :new, status: :unprocessable_content if @order.invalid?
  # … save
  redirect_to orders_path, status: :see_other
end
```

Both statuses matter to Turbo: it ignores an error page sent with 200. `form_with` writes the CSRF field.

## 5. Draw a list and write back

The orders are handed over as in step 2, each with the `url` that changes it, and the page's state is `orders.js`.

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

`<wcs-fetch-defaults>` gives its header to every request the page makes to its own origin, and to no other. Rails reads the token from `X-CSRF-Token`, and answers 422 without it.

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

The server answers with the changed values:

```ruby
def update
  # … find the order, check params[:collected], save it
  render json: { id: order["id"], collected: }
end
```

The list is empty until wcstack has loaded. The server can draw its rows too: [with `@wcstack/server` beside the app](../server-markup-format.md#b-wcstackserver-beside-the-app), or, since 5.2, [with your own templates](../server-markup-format.md#a-your-own-templates).

## Notes for Rails

- `asset_path` puts a digest in the file name, and `<wcs-state src>` takes it. An `import` from one state file to another is not rewritten: keep each state in one file, or pin what it imports.
- Do not put `<wcs-state>` in a `data-turbo-permanent` part. The old page's state would stay, and the new page would not be bound.
- Turbo Frames, Streams and morphing replace part of a page, and need more: [islands.md](../islands.md). Since 5.2, [`@wcstack/turbo`](../../packages/turbo/README.md) does it with one script, and the `turbo-cache-control` line above is not needed with it.

## Check the pages

Give the lint the HTML the server sends, not the templates: it cannot follow a template's loop.

```bash
mkdir -p site
curl -s localhost:3000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- Put the state file where the page names it: here, `site/assets/order-<digest>.js`.
- Use a page whose lists have a row. An empty list has no shape, and every path under it is reported.
- Open the page with the console in view. wcstack's development warnings are printed there.

**In your tests.** The same check, so that a misspelt path fails the build. CI needs Node.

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

## Use Rails' types to check the pages

If a serializer writes the JSON of the page, its type can find misspelt paths in the ERB. [Typelizer](https://github.com/skryukov/typelizer) makes TypeScript types from the database's columns. There is no build step. The example is a page that gives a quote to `<wcs-state mount="saved">`.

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

Give the type to the state file. `mount=` puts the value there, so it stays `undefined`.

```js
export default {
  /** @type {import("./types/serializers").Quote} */ saved: undefined,
  // …
};
```

A `tsconfig.json` lets the types be read.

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

Write the types, make the `wcstack.manifest.json` the lint reads, and check the ERB.

```bash
bin/rails typelizer:generate
npx -p @wcstack/typescript -p typescript wcs-schema emit app/javascript/quote.js --out=app/views/wcstack.manifest.json
npx @wcstack/lint app/views/quotes/show.html.erb
```

- `saved.titel` in the ERB, and `.prise` in a row, are errors, for an empty list too.
- **In CI, run `wcs-schema check app/javascript/quote.js --manifest=app/views/wcstack.manifest.json`.** It fails when a column was renamed in Rails and the manifest was not made again.
- **Write out the other volumes too**: in the state file, as `saved`, or with `wcs-schema emit <file> --mount=<name> --merge`. Without that, right paths under them are errors.
- Up to 5.3, take the `stateSource` line out of the manifest. With it, the manifest does not apply to a page whose `src` is written with `asset_path`. Since 5.4 (not released yet) it can stay.
- To find misspelt paths in the state's code as well, put the manifest in the `site` of the test above too.
