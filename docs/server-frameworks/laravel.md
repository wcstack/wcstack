# wcstack on Laravel
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [laravel.ja.md](./laravel.ja.md) · Other servers: [server-frameworks.md](../server-frameworks.md)

Laravel keeps the routes, the sessions, the validation and the HTML. wcstack adds what changes while the user looks at the page, from `data-wcs` attributes in the templates. There is one `<script>` tag to add and nothing to build.

The code here is from a working app, [examples/server-frameworks/laravel](../../examples/server-frameworks/laravel/), shortened. To run it, see its [README](../../examples/server-frameworks/README.md).

It has two pages, and they are the two ways to use wcstack on a server's page:

- **A form the server rendered** (steps 3 and 4). The HTML is complete, and the form works without JavaScript. wcstack adds the subtotals and the total.
- **A list wcstack draws** (step 5). The server sends JSON. The rows appear once wcstack has loaded, and change in place.

## 1. Load wcstack

In the layout, `resources/views/components/layout.blade.php`:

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

In production, name the full version and add its `integrity` ([sri.md](../sri.md)), or serve the file yourself. With a Content-Security-Policy, see [csp.md](../csp.md).

## 2. Hand over the page's data

The page's behaviour is a static file, `order.js`. Its values come from the server as JSON, in this order: the JSON, the `<wcs-state>` that mounts it under `page`, and the page's own state.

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

The page can now read `page.items.0.price`. Build the value in the controller and give `@json` that one variable. It escapes `<`; an array written inside it, `@json([...])`, loses the escaping at its first comma, and then a value can break the page.

## 3. Add to the form

The loop writes each row with its index in the path:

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

`validate()` sends the browser back to the form. The controller reads the quantities from `old()`, the view reads `$errors`. Put `@csrf` in the form as usual.

## 5. Draw a list and write back

The orders are handed over as in step 2, each with the `url` that changes it, and the page's state is `orders.js`.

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

`<wcs-fetch-defaults>` gives its headers to every request the page makes to its own origin, and to no other. Laravel reads the token from `X-CSRF-TOKEN`, and answers 419 without it. `Accept` matters too: without it a failed validation is answered with a redirect, which arrives as a success.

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

```php
public function update(Request $request, int $id): JsonResponse
{
    // … find the order
    $collected = $request->validate(['collected' => ['required', 'boolean']])['collected'];
    // … save it
    return response()->json(['id' => $id, 'collected' => $collected]);
}
```

The list is empty until wcstack has loaded. The server can draw its rows too: [with `@wcstack/server` beside the app](../server-markup-format.md#b-wcstackserver-beside-the-app), or, since 5.2, [with your own templates](../server-markup-format.md#a-your-own-templates).

## Notes for Laravel

- The state files are in `public/` and need no Vite.
- Livewire redraws its components, and Inertia draws the page in React or Vue. Both need more: [Livewire](../islands.md#on-a-livewire-page), [React and Vue](../islands.md#an-island-in-a-react-or-vue-component).

## Check the pages

Give the lint the HTML the server sends, not the templates: it cannot follow a template's loop.

```bash
mkdir -p site
curl -s localhost:8000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- Put the state file where the page names it: here, `site/order.js`.
- Use a page whose lists have a row. An empty list has no shape, and every path under it is reported.
- `asset()` writes the full URL, which the lint does not read. Take the origin out first: `curl -s localhost:8000/ | sed 's#http://localhost:8000##g' > site/order.html`.
- Open the page with the console in view. wcstack's development warnings are printed there.

**In your tests.** The same check, so that a misspelt path fails the build. CI needs Node.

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
