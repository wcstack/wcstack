# wcstack on Hono, Django, Rails and Laravel

**日本語版**: [server-frameworks.ja.md](./server-frameworks.ja.md)

Your server already renders the pages, checks the forms and knows who is logged in. This guide adds wcstack to such an app without changing that: one `<script>` tag, no Node in the build, no second router. It is written from one small app, a coffee order, built the same way on four servers and run through the same browser tests: [examples/server-frameworks](../examples/server-frameworks/README.md).

| Part | Whose job |
|---|---|
| Routes, sessions, permissions, validation, prices | The server, as before |
| The HTML of the page | The server's templates |
| What changes while the user looks at the page | wcstack, from `data-wcs` attributes in those templates |

## Which form to use

| | A form the server rendered | A list wcstack draws |
|---|---|---|
| In the example | The order page (`/`) | The order list (`/orders`) |
| Use it when | The rows are fixed, and it must work before or without JavaScript | Rows are added, removed or changed in place |
| The first HTML has | Everything | The data as JSON. The rows appear once wcstack has loaded |
| Sending | The browser's own form submit | `<wcs-fetch>`, answered with JSON |

A page can use both. What the second form costs is the first moment: the list is empty until the script arrives. A way for these servers to draw the list's rows themselves is being decided in [#1038](https://github.com/wcstack/wcstack/issues/1038).

## 1. Load wcstack

In the layout's `<head>`:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
```

In production, name the full version and add its `integrity` ([sri.md](./sri.md)), or serve the file yourself. With a Content-Security-Policy, see [csp.md](./csp.md).

## 2. Hand over the page's data

The behaviour is a static file, the same for every visitor. The page's own values go in a JSON block, in this order:

```html
<script type="application/json" id="seed">{"items":[{"id":"ethiopia","price":1380,"quantity":0}]}</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="/order.js"></wcs-state>
```

The page now reads `page.items.0.price`. Write the JSON with a helper that escapes `<`: otherwise a value holding `</script>` ends the block.

| Server | The JSON block |
|---|---|
| Hono | `${raw(JSON.stringify(data).replace(/</g, "\\u003c"))}` inside the `<script>` |
| Django | `{{ seed\|json_script:"seed" }}`, which writes the `<script>` too |
| Rails | `<%= raw json_escape(data.to_json) %>` inside the `<script>` |
| Laravel | `@json($seed)` inside the `<script>`, with one variable and nothing else |

`{{ }}` is also wcstack's text syntax. In Django and Blade, turn that off in the state, so that a value the server prints is never read as a binding:

```js
export default {
  $behavior: { enableMustache: false },
};
```

## 3. Add to a form the server rendered

The template's loop writes each row, with its index in the path:

```html
<!-- Django; the others differ only in how they write the loop -->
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

- **Keep what was typed before wcstack arrived.** The form works from the first moment, so a user can fill it in while the script loads. By default the state then writes its own value over theirs. `#init=none` leaves the field alone, and `$connectedCallback` takes its value. The same two lines cover a value the browser restores on Back. (`#init=element` does not do this on an ordinary `<input>`: the field keeps its value, and the state does not hear of it.)
- **A field wcstack has no use for stays unbound.** The name in the example is only the server's.
- **The submit is the browser's.** Leave `onsubmit:` out, and the server's redirect, its error page and its CSRF field work as they always did.
- **Do not trust the total.** What the page computes is for the reader. The server computes the price again from its own data.

### When validation fails

The server renders the page again with what was entered, and wcstack starts from those fields. Nothing on the page has to handle errors.

| Server | What the example does |
|---|---|
| Hono | Renders the form with status 422 |
| Django | Renders the bound `Form` with status 422 |
| Rails | `render :new, status: :unprocessable_content`. Turbo ignores an error page sent with 200 |
| Laravel | `$request->validate()` redirects back; the view reads `old()` and `$errors` |

## 4. Draw a list and write back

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

`<wcs-fetch-defaults>` gives its headers to every request the page makes to its own origin, and to no other. Let the server put each row's `url` in the JSON, so that routes are written in one place.

| Server | CSRF in a form | CSRF for `<wcs-fetch>` | Refused with |
|---|---|---|---|
| Hono | Nothing: `csrf()` checks where the request came from | Nothing: `csrf()` checks form content types only, and a JSON request from another site needs your CORS headers | 403 |
| Django | `{% csrf_token %}` | `X-CSRFToken`: `{{ csrf_token }}` | 403 |
| Rails | `form_with` writes it | `X-CSRF-Token`: `<%= form_authenticity_token %>` | 422 |
| Laravel | `@csrf` | `X-CSRF-TOKEN`: `{{ csrf_token() }}` | 419 |

Laravel also needs the `Accept` header above. Without it, a failed validation is answered with a redirect, which arrives as a success.

## Server by server

### Hono

- The example runs on Node with `@hono/node-server` and renders with `html` from `hono/html`: no JSX and no build. It was not run on Workers or Bun.
- `html` escapes what you interpolate. Only the JSON block needs `raw`, with `<` escaped as above.
- Being JavaScript, this is the one of the four that can draw the `for:` rows on the server today, with `@wcstack/server` on Node: [examples/ssr](../examples/ssr/README.md).

### Django

- Name the state file with `{% static 'shop/order.js' %}`.
- With `USE_THOUSAND_SEPARATOR` on, templates print 1000 as `1,000`, in attributes too. `json_script` is not affected. For an `id` or a `value` that can reach 1,000, write `|unlocalize` (`{% load l10n %}`).

### Rails

- Name the state file with `asset_path "order.js"`. A digest in the file name is fine; an `import` between two state files is not rewritten by it, so keep each state in one file or pin what it imports.
- Put the wcstack tag after `javascript_importmap_tags`.
- **Turbo is on in a new Rails app.** Keep the state in the page, not in a `data-turbo-permanent` part, and turn its page cache off, or Back shows a copy that no longer updates:

  ```html
  <meta name="turbo-cache-control" content="no-cache">
  ```

  Frames and morphing need more: [islands.md](./islands.md). A ready-made bridge is being decided in [#1040](https://github.com/wcstack/wcstack/issues/1040).

### Laravel

- Keep the state files in `public/` and name them with `asset('order.js')`. They need no Vite.
- In `@json($seed)`, build the value in the controller. `@json([...])` with a comma in it loses the escaping.
- For Livewire and Inertia pages, see [islands.md](./islands.md#on-a-livewire-page).

### Another server

Three things differ from server to server: a JSON helper that escapes `<`, how the CSRF token is read and sent, and how a static file is named. The rest of this guide holds as written.

## Check the pages

The lint cannot follow a server's template: on these it reports the template's own `{{ }}` and misses what the loop writes. Give it the HTML the server sends instead:

```bash
curl -s localhost:8000/ > site/order.html          # site/ also holds order.js, at the path the page names
npx @wcstack/lint --strict --root=site site/order.html
```

- Use a page whose lists have a row. An empty list has no shape, and every path under it is reported.
- The lint does not read a full URL. Laravel's `asset()` writes one: take the origin out first (`sed 's#http://localhost:8000##g'`).
- Open the page with the console in view. wcstack's development warnings are printed there.
