# wcstack takes over a list the server drew
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [server-markup-format.ja.md](./server-markup-format.ja.md)

A `for:` list is empty until the script arrives. If the server draws the rows too, the list is on the first screen, it can be read without JavaScript, and nothing shifts later. There are two ways.

| | What draws the rows | When |
|---|---|---|
| **A. Your own templates** (the format on this page) | ERB, Django templates, Blade, … | The rows are simple, and you do not want to run Node |
| **B. `@wcstack/server` draws them** ([below](#b-wcstackserver-beside-the-app)) | A Node process beside the app | The rows have many getters, conditions and filters, and you do not want to write the same computation in two languages |

On a Node server, B needs no second process: [`@wcstack/server`](../packages/server/README.md). Since 5.4 (not released yet) a JavaScript engine inside the app can draw too, without Node ([`embedded.js`](../packages/server-lite/README.md#without-node)).

## A. Your own templates

Since 5.2. Put `enable-ssr="markup-1"` on the root, and the rows you drew right after the `for:` template, between marks. In Rails:

```erb
<script type="application/json" id="seed"><%= raw json_escape({ items: @items }.to_json) %></script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state src="<%= asset_path "cart.js" %>" enable-ssr="markup-1"></wcs-state>

<ul>
  <template data-wcs="for: page.items"><%= render "item", item: {} %></template>
  <!--wcs-rows-->
  <% @items.each do |item| %>
    <!--wcs-row-->
    <%= render "item", item: item %>
  <% end %>
  <!--wcs-end-->
</ul>
```

```erb
<%# _item.html.erb: for the rows and for the template %>
<li>
  <b data-wcs="textContent: .name"><%= item[:name] %></b>
  <input type="number" data-wcs="value: .quantity" value="<%= item[:quantity] %>">
</li>
```

wcstack uses the rows' elements as they are and only binds them. Between Rails, Django and Laravel, only the loop and the partial are written differently.

### The marks

| Mark | Where |
|---|---|
| `<!--wcs-rows-->` … `<!--wcs-end-->` | Right after the `for:` template, for an empty list too |
| `<!--wcs-row-->` | Before each row |
| `<!--wcs-branch:N-->` … `<!--wcs-end-->` | Right after the `if:` template, or after the last one where `elseif:` / `else:` follow. `N` is the branch you drew; `if:` is 0. Leave it out when no branch is drawn |

Where a row or a branch has a `for:` / `if:` of its own, write the template in it again, followed by its marks.

```html
<template data-wcs="if: page.open"><p>Open</p></template>
<template data-wcs="else:"><p>Closed</p></template>
<!--wcs-branch:1--><p>Closed</p><!--wcs-end-->
```

Spaces and line breaks between the marks and the template, and around a row, do no harm.

### The rules

- **A row has the same elements as the template, in the same order.** Draw both from one partial and they stay the same. The rows may have `data-wcs` or not.
- **Bind with `data-wcs`.** A `{{ }}` or a comment binding in the template does not have the shape of the text the server drew, and the row is drawn again.
- **Put the data the rows came from in the page too**: the `seed` above. A list that is fetched later is empty when the page is bound, and the server's rows go.
- **The state's values win.** Text that differs from the state's value is corrected, without a warning. Have the server and the filters (`|locale`, …) format dates and prices alike.
- **Where the number or the shape differs, wcstack draws again and says so**: the number of rows, the elements in them, the branch. `[wcs/server-markup]` is printed once.
- **Marks that do not pair stop the initialization.** The server's HTML stays as it was, and the error names the mark.
- **What was typed before the script arrived stays**, and goes to the state.
- **`$connectedCallback` runs.** With `@wcstack/server`'s output it does not, because the server ran it.
- **Do not minify comments away.** The marks are comments. Go's `html/template` drops the ones in a template: write them as values there ([how](./server-frameworks/laravel-go.md#notes-for-laravel-go)).
- **Not inside a Light DOM component.**
- A `/core` page installs the `ssr` add-on (`@wcstack/state/features/ssr`). `/auto` has it.

wcstack up to 5.1 does not read this format and draws its own rows beside the server's. Load 5.2 or later.

### The format's version

`markup-1` is the version of the format, not wcstack's. What it means does not change. A change would be `markup-2`, and `markup-1` stays readable for the rest of the major version. A wcstack that does not know the version stops the initialization and says so.

The marks in `@wcstack/server`'s output are others, and are not a promise. Do not write those by hand.

### With Turbo

Load [`@wcstack/turbo`](../packages/turbo/README.md) too, since 5.2: Back and morphing work with this format. Without it, turn the page cache off and do not morph where there are bindings ([islands.md](./islands.md#handing-over-inserted-markup)).

## B. `@wcstack/server` beside the app

This draws the lists from the templates you have, with no rows to write, and it works today. The app hands what is inside the `<body>` it drew to a Node process, and gets it back with the lists in it.

```js
// render.mjs — npm install @wcstack/server
import { createServer } from "node:http";
import { join } from "node:path";
import { renderToString } from "@wcstack/server";

const { ORIGIN, PUBLIC } = process.env;   // https://shop.example and /app/public

createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    const html = await renderToString(Buffer.concat(chunks).toString(), {
      url: ORIGIN + request.url,
      // <wcs-state src="/cart.js"> is read from the disk
      resolveModule: (url) => (url.origin === ORIGIN ? join(PUBLIC, url.pathname) : null),
    });
    response.setHeader("content-type", "text/html; charset=utf-8").end(html);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(8787, "127.0.0.1");
```

The page's root has `enable-ssr`, without a value. On the Rails side:

```ruby
require "net/http"

class CartsController < ApplicationController
  after_action :draw_lists, only: :show

  private

  # Without an answer, the page as it was: the browser draws the lists
  def draw_lists
    before, body, after = response.body.partition(%r{(?<=<body>).*(?=</body>)}m)
    answer = Net::HTTP.post(URI("http://127.0.0.1:8787#{request.path}"), body, "content-type" => "text/html")
    raise "status #{answer.code}" unless answer.is_a?(Net::HTTPSuccess)
    response.body = before + answer.body.force_encoding("UTF-8") + after
  rescue StandardError => error
    logger.warn "wcstack renderer: #{error.message}"
    response.body = response.body.sub(/(<wcs-state\b[^>]*) enable-ssr/, '\1')
  end
end
```

- **Hand over only what is inside `<body>`.** `renderToString()` returns a fragment: `<!doctype>` and `<html>` do not survive it.
- **Take `enable-ssr` off when it fails.** With it, the browser skips `$connectedCallback`, as if the server had run it.
- **`@wcstack/server` and the browser's `@wcstack/state` are of the same major.minor.**
- **`renderer: "auto"`**, since 5.2, draws a page without a DOM where it can, which is faster. Since 5.3 that includes a page whose data comes through `mount=`, as the `seed` above. [Which pages](../packages/server/README.md#rendering-without-a-dom).
- **Keep it out of reach.** The process runs the state code of the HTML it is given. The example listens on `127.0.0.1` only.
- **`$connectedCallback` runs in Node.** An API it calls does not get the user's cookies. It is simpler to put the values in the HTML, as the `seed` above. Code that touches `document` cannot be there either: move it to a script of the page.
- **In development, Rails has no files in `public/assets`.** Have `resolveModule` take the digest off `/assets/cart-1a2b3c4d.js` and return `app/javascript/cart.js`.
- **With [`@wcstack/turbo`](../packages/turbo/README.md), use a version after 5.3.0.** Up to 5.3.0, a second copy of the list appears at the end of the page after a morph.

In a small Rails app (a list of 3 rows, Rails 8.1, `@wcstack/server` 5.1.0, one development machine) it added about 15 ms a page. Drawing without a DOM adds about 3 ms (another app, `@wcstack/server-lite` 5.3.0), and with 1,000 rows it was faster than A, where ERB draws the rows ([measurements](./rails-integration-study.md#6-drawing-the-list-on-the-server-without-writing-the-rows-twice)).

## What was checked

Both ways were tried in that Rails app with Chromium: the list is there before the script, the layout shift is 0 (0.106 when the browser draws the list), and the same elements come alive. A, with table rows, is in a [browser test](../e2e/tests/server-markup.spec.ts) and works in Chromium and Firefox. Safari was not checked.
