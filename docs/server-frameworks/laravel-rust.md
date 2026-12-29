# wcstack on Laravel Rust
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [laravel-rust.ja.md](./laravel-rust.ja.md) · Other servers: [server-frameworks.md](../server-frameworks.md)

Laravel keeps the routes, the sessions, the validation and the HTML. wcstack adds what changes while the user looks at the page, from `data-wcs` attributes in the templates. There is one `<script>` tag to add and nothing to build.

The code here is from a working app, [examples/server-frameworks/laravel-rust](../../examples/server-frameworks/laravel-rust/), shortened. To run it, see its [README](../../examples/server-frameworks/README.md).

Laravel Rust is in beta. This guide was checked with 0.7.0, and what it shows may change before the stable release. For Laravel in PHP, see [its guide](./laravel.md).

It has two pages, and they are the two ways to use wcstack on a server's page:

- **A form the server rendered** (steps 3 and 4). The HTML is complete, and the form works without JavaScript. wcstack adds the subtotals and the total.
- **A list wcstack draws** (step 5). The server sends JSON. The rows appear once wcstack has loaded, and change in place.

## 1. Load wcstack

In the layout, `resources/views/layout.html`:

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

In production, name the full version and add its `integrity` ([sri.md](../sri.md)), or serve the file yourself. With a Content-Security-Policy, see [csp.md](../csp.md).

## 2. Hand over the page's data

The page's behaviour is a static file, `order.js`. Its values come from the server as JSON, in this order: the JSON, the `<wcs-state>` that mounts it under `page`, and the page's own state.

```rust
let seed = json!({ "items": seed }); // id, price and quantity of each
view("orders.create", data! { items, total, seed })
```

```jinja
<script type="application/json" id="seed">{{ seed|tojson }}</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="/order.js"></wcs-state>
```

The page can now read `page.items.0.price`. `tojson` escapes `<`. The `js` filter is not for this: it writes a JavaScript expression, ``JSON.parse(`…`)``, which is not JSON.

## 3. Add to the form

The loop writes each row with its index in the path:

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

`comma` is a filter the example adds in `src/app.rs`; it puts the commas in a number.

`order.js` computes the subtotals and the total. `<output data-wcs="textContent: total|locale(en-US)">` shows the total anywhere on the page.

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

- **What was typed before wcstack arrived is kept.** By default the state would write its own value over it. `#init=none` leaves the field alone, and `$connectedCallback` takes its value. A value the browser restores on Back is covered too.
- **The submit is the browser's.** With no `onsubmit:`, the server's redirect and error page work as they always did.
- **The total is for the reader.** The server computes the price again from its own data.

## 4. When validation fails

The server draws the form again with what was entered, and wcstack starts from those fields. The page has no error handling of its own.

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

When the validation fails, `Valid` sends the browser back to the form and `store` is not called. The handler reads the quantities from `request.old`; the view reads the name with `old` and the messages from `errors`. Put `{{ csrf_field() }}` in the form.

## 5. Draw a list and write back

The orders are handed over as in step 2, each with the `url` that changes it, and the page's state is `orders.js`.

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

`<wcs-fetch-defaults>` gives its headers to every request the page makes to its own origin, and to no other. Laravel reads the token from `X-CSRF-TOKEN`, and answers 403 when it does not match. Over HTTPS the browser's `Sec-Fetch-Site: same-origin` is enough for it; over plain HTTP browsers do not send that, so send the token too. `Accept` matters too: without it a failed validation is answered with a redirect, which arrives as a success.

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

The server answers with the changed values:

```rust
#[laravel::input]
#[validate(anyone)]
pub struct Change { collected: bool }

pub async fn update(session: Session, Params(id): Params<u32>, Valid(change): Valid<Change>) -> laravel::Result<Json<Value>> {
    // … find the order and save it
    Ok(Json(json!({ "id": id, "collected": change.collected })))
}
```

The list is empty until wcstack has loaded. The server can draw its rows too: [with `@wcstack/server` beside the app](../server-markup-format.md#b-wcstackserver-beside-the-app), or, since 5.2, [with your own templates](../server-markup-format.md#a-your-own-templates).

## Notes for Laravel Rust

- The state files are in `public/` and need no Vite.
- **A view that writes a value it was not given answers 500.** When [wcstack takes over rows the server drew](../server-markup-format.md), give the empty row inside the `for:` template every value too.
- **The views are not in the executable.** Deploy `resources/` and `public/` with it.
- Inertia draws the page in React or Vue, which needs more: [React and Vue](../islands.md#an-island-in-a-react-or-vue-component).

## Check the pages

Give the lint the HTML the server sends, not the templates: it cannot follow a template's loop.

```bash
mkdir -p site
curl -s localhost:8000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- Put the state file where the page names it: here, `site/order.js`.
- Use a page whose lists have a row. An empty list has no shape, and every path under it is reported.
- Open the page with the console in view. wcstack's development warnings are printed there.

**In your tests.** The same check, so that a misspelt path fails the build. CI needs Node.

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
