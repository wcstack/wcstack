# wcstack on Django
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [django.ja.md](./django.ja.md) · Other servers: [server-frameworks.md](../server-frameworks.md)

Django keeps the routes, the sessions, the validation and the HTML. wcstack adds what changes while the user looks at the page, from `data-wcs` attributes in the templates. There is one `<script>` tag to add and nothing to build.

The code here is from a working app, [examples/server-frameworks/django](../../examples/server-frameworks/django/), shortened. To run it, see its [README](../../examples/server-frameworks/README.md).

It has two pages, and they are the two ways to use wcstack on a server's page:

- **A form the server rendered** (steps 3 and 4). The HTML is complete, and the form works without JavaScript. wcstack adds the subtotals and the total.
- **A list wcstack draws** (step 5). The server sends JSON. The rows appear once wcstack has loaded, and change in place.

## 1. Load wcstack

In the layout, `shop/templates/shop/base.html`:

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

In production, name the full version and add its `integrity` ([sri.md](../sri.md)), or serve the file yourself. With a Content-Security-Policy, see [csp.md](../csp.md).

## 2. Hand over the page's data

The page's behaviour is a static file, `order.js`. Its values come from the server as JSON, in this order: the JSON, the `<wcs-state>` that mounts it under `page`, and the page's own state.

```python
seed = {"items": [{key: item[key] for key in ("id", "price", "quantity")} for item in items]}
```

```html
{{ seed|json_script:"seed" }}
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="{% static 'shop/order.js' %}"></wcs-state>
```

The page can now read `page.items.0.price`. `json_script` writes the whole `<script>` tag and escapes `<` in it. Do not print JSON with `|safe`: a value holding `</script>` would end the block.

## 3. Add to the form

The loop writes each row with its index in the path:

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

```python
form = OrderForm(request.POST)
if not form.is_valid():
    return order_page(request, form, status=422)
# … save
return redirect("orders")
```

The bound `Form` keeps what was entered, and the same template draws it. Put `{% csrf_token %}` in the form as usual.

## 5. Draw a list and write back

The orders are handed over as in step 2, each with the `url` that changes it, and the page's state is `orders.js`.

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

`<wcs-fetch-defaults>` gives its header to every request the page makes to its own origin, and to no other. Django reads the token from `X-CSRFToken`, and answers 403 without it.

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

```python
@require_http_methods(["PATCH"])
def update_order(request, order_id):
    # … find the order
    collected = json.loads(request.body).get("collected")
    # … check it, save it
    return JsonResponse({"id": order_id, "collected": collected})
```

The list is empty until wcstack has loaded. The server can draw its rows too: [with `@wcstack/server` beside the app](../server-markup-format.md#b-wcstackserver-beside-the-app), or, since 5.2, [with your own templates](../server-markup-format.md#a-your-own-templates).

## Notes for Django

- With `USE_THOUSAND_SEPARATOR` on, templates print 1000 as `1,000`, in attributes too. `json_script` is not affected. For an `id` or a `value` that can reach 1,000, write `|unlocalize` (`{% load l10n %}`).

## Check the pages

Give the lint the HTML the server sends, not the templates: it cannot follow a template's loop.

```bash
mkdir -p site
curl -s localhost:8000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- Put the state file where the page names it: here, `site/static/shop/order.js`.
- Use a page whose lists have a row. An empty list has no shape, and every path under it is reported.
- Open the page with the console in view. wcstack's development warnings are printed there.

**In your tests.** The same check, so that a misspelt path fails the build. CI needs Node.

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
