# wcstack on Hono
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [hono.ja.md](./hono.ja.md) · Other servers: [server-frameworks.md](../server-frameworks.md)

Hono keeps the routes, the sessions, the validation and the HTML. wcstack adds what changes while the user looks at the page, from `data-wcs` attributes in the templates. There is one `<script>` tag to add and nothing to build.

The code here is from a working app, [examples/server-frameworks/hono](../../examples/server-frameworks/hono/), shortened. To run it, see its [README](../../examples/server-frameworks/README.md).

It has two pages, and they are the two ways to use wcstack on a server's page:

- **A form the server rendered** (steps 3 and 4). The HTML is complete, and the form works without JavaScript. wcstack adds the subtotals and the total.
- **A list wcstack draws** (step 5). The server sends JSON. The rows appear once wcstack has loaded, and change in place.

## 1. Load wcstack

In the layout, `views.js`:

```js
const layout = (title, body) => html`<!doctype html>
<html lang="en">
  <head>
    <title>${title}</title>
    <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
  </head>
  <body>${body}</body>
</html>`;
```

In production, name the full version and add its `integrity` ([sri.md](../sri.md)), or serve the file yourself. With a Content-Security-Policy, see [csp.md](../csp.md).

## 2. Hand over the page's data

The page's behaviour is a static file, `order.js`. Its values come from the server as JSON, in this order: the JSON, the `<wcs-state>` that mounts it under `page`, and the page's own state.

```js
// views.js
const seed = (data) => html`
  <script type="application/json" id="seed">${raw(JSON.stringify(data).replace(/</g, "\\u003c"))}</script>
  <wcs-state mount="page" state="seed"></wcs-state>`;

// in the page
html`
  ${seed({ items: items.map(({ id, price, quantity }) => ({ id, price, quantity })) })}
  <wcs-state src="/order.js"></wcs-state>`
```

The page can now read `page.items.0.price`. `html` escapes what you interpolate, but inside a `<script>` the JSON has to stay JSON: `raw` writes it as it is, and the `replace` writes `<` as `\u003c`. Without it, a value holding `</script>` ends the block.

## 3. Add to the form

The loop writes each row with its index in the path:

```js
${items.map((item, i) => html`
<tr>
  <td><label for="${item.id}">${item.name}</label></td>
  <td><input type="number" id="${item.id}" name="quantity_${item.id}" value="${item.quantity}" min="0" max="${item.stock}"
             data-wcs="value#init=none: page.items.${i}.quantity"></td>
  <td>¥<span data-wcs="textContent: page.items.${i}.subtotal|locale(en-US)">${yen(subtotal(item))}</span></td>
</tr>`)}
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

```js
app.post("/orders", async (c) => {
  // … read the form, collect errors
  if (errors.length) return c.html(orderPage({ name, quantities, errors }), 422);
  // … save
  return c.redirect("/orders", 303);
});
```

The same function renders the first page and the page with errors.

## 5. Draw a list and write back

The orders are handed over as in step 2, each with the `url` that changes it, and the page's state is `orders.js`.

```html
<wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>

<template data-wcs="for: page.orders">
  <tr>
    <td data-wcs="textContent: .name"></td>
    <td><button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button></td>
  </tr>
</template>
```

`app.use(csrf())` from `hono/csrf` refuses a form sent from another site by looking at where the request came from, so there is no token to print or send. It checks form content types only: a JSON request from another site is stopped by the browser unless you allow that site with CORS headers.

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

```js
app.patch("/orders/:id", async (c) => {
  // … find the order
  const { collected } = await c.req.json();
  // … check it, save it
  return c.json({ id: order.id, collected });
});
```

## 6. Draw the list on the server too (optional)

The list of step 5 is empty until wcstack has loaded. Hono runs JavaScript, so on Node it can draw the rows from the same template, with [`@wcstack/server`](../../packages/server/README.md). The page gets `enable-ssr`, and its body goes through `renderToString()`:

```js
// views.js — npm install @wcstack/server
import { join } from "node:path";
import { raw } from "hono/html";
import { renderToString } from "@wcstack/server";

// where the app is reached: from its configuration, never from the request
const ORIGIN = process.env.ORIGIN ?? "http://localhost:3000";

export const drawLists = async (path, body) => raw(await renderToString(String(await (await body).toString()), {
  url: ORIGIN + path,
  // <wcs-state src="/orders.js"> is read from the disk
  resolveModule: ({ pathname }) => join("public", pathname),
}));

export async function ordersPage(path, orders) {
  return layout("Your orders", await drawLists(path, html`
    ${seed({ orders })}
    <wcs-state enable-ssr src="/orders.js"></wcs-state>
    …the same markup as in step 5`));
}

// server.js
app.get("/orders", async (c) => c.html(await ordersPage(c.req.path, await readOrders(c))));
```

The rows are in the first HTML, and wcstack takes over those elements: it does not draw them again.

- **Give it the body, not the whole page.** `renderToString()` returns a fragment: `<!doctype>` and `<html>` do not survive it.
- **Do not pass `c.req.url` as the `url`.** Its host is the request's `Host` header, which the sender chooses. A `fetch("/…")` during the render goes to the origin of `url`: the server would send its request elsewhere and write the answer into the page.
- **The browser's wcstack must be of the same major.minor as `@wcstack/server`.** Name the version in the `<script>` of step 1 in place of `@5`.
- **`$connectedCallback` runs on the server, and the browser skips it.** The orders page has none. The form of step 3 reads `document` there: leave that page as it is; its HTML is complete already.
- **Without a DOM**, since 5.2: `renderer: "auto"` draws a page as text where it can, in a fraction of the time, and the others as before. This page is one of the others up to 5.2, because of the `mount=` of step 2; since 5.3 it is drawn as text. [Which pages](../../packages/server/README.md#rendering-without-a-dom), and a site drawn that way: [examples/ssr-news](../../examples/ssr-news/README.md).
- **Read the page once**, since 5.4 (not released yet): `compile()` of [`@wcstack/server-lite`](../../packages/server-lite/README.md#read-the-page-once-compile) reads this page and its state at start, and `page.render({ … })` gives each request its data. A value in the page then comes from the state, not from the template. Read there what an imported state shares between requests.
- Up to 5.1, the console says `[wcs/rendered-copy]` on this page. It is a false warning, and the page works.

This was tried in the example, with Chromium; the example in the repository does not have it.

## Notes for Hono

- The example runs on Node with `@hono/node-server`, and `serveStatic` serves the state files from `public/`. It was not run on Workers or Bun.

## Check the pages

Give the lint the HTML the server sends, not the templates: it cannot follow a template's loop.

```bash
mkdir -p site
curl -s localhost:3000/ > site/order.html
npx @wcstack/lint --strict --root=site site/order.html
```

- Put the state file where the page names it: here, `site/order.js`.
- Use a page whose lists have a row. An empty list has no shape, and every path under it is reported.
- Open the page with the console in view. wcstack's development warnings are printed there.
