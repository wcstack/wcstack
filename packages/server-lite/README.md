# @wcstack/server-lite

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

Draws a page with `<wcs-state>` on the server **without a DOM**: the same HTML as [`@wcstack/server`](https://github.com/wcstack/wcstack/tree/main/packages/server), written as text. The client takes it over in the same way.

Since 5.2.

| | `@wcstack/server` | `@wcstack/server-lite` |
|---|---|---|
| Draws | every page | the pages it knows how to draw; the others are an error that says why |
| Custom elements on the server | any (`bootstraps`) | `<wcs-fetch>` and `<wcs-router>` with theirs (`elements`); the others are written as they are, and the client runs them |
| Runs on | happy-dom (about 20 MB installed) | `parse5` and `acorn` |
| A list of 1,000 rows (Node 22, one machine) | about 68 ms | about 1.2 ms |

```bash
npm install @wcstack/server-lite
```

```js
import { renderToString } from "@wcstack/server-lite";

const ORIGIN = "https://shop.example"; // from your configuration, never from the request
const { pathname, search } = new URL(request.url);

const body = await renderToString(`
  <wcs-state enable-ssr>
    <script type="module">
      export default {
        items: [],
        async $connectedCallback() { this.items = await (await fetch("/api/items")).json(); },
      };
    </script>
  </wcs-state>
  <ul><template data-wcs="for: items"><li>{{ .name }}</li></template></ul>
`, { url: ORIGIN + pathname + search });
```

Pass what goes in `<body>`, and put the result in a page that loads the client's scripts, as with `@wcstack/server`.

## Is my page one of them?

**Ask in a test, before a user does.** `checkPage()` answers without running any of the page's code, and gives every reason with its place:

```js
import { checkPage } from "@wcstack/server-lite";

const { ok, reasons } = await checkPage(html, { url, resolveModule });
// { ok: false, reasons: [{ message: 'the property "volume" of <audio>', line: 12, column: 5 }] }
```

`renderToString()` decides the same way before the page's code runs, and rejects with `UnsupportedPageError` (`code: "wcs/ssr-unsupported"`, `reasons`). It never draws a page differently without a word.

**Drawn**: `{{ }}` and comment bindings, `for:`, `if:` / `elseif:` / `else:`, `class.` / `attr.` / `style.`, `html:` / `textContent:`, form controls, the common properties of HTML elements, filters, getters, `$listKeys`, `$recursion`, `$connectedCallback` and `$errorCallback`. Since 5.3, volumes (`<wcs-state mount="p">`) and the state's `$behavior` too, so also a page whose data another part of the server writes as JSON ([docs/server-frameworks](https://github.com/wcstack/wcstack/blob/main/docs/server-frameworks.md)). `$behavior` has to be written in the code as a value: `{ enableMustache: false }`.

**`location`**: since 5.3, the state's own code may read it when you pass `url` — it is made from that `url` alone, for this render alone. Pass the URL the browser shows: behind a proxy, `request.url` often has the inner host and `http:`, and `location.origin` would write those into the page. A browser never sends `#…`, so `location.hash` is empty on the server. Refused, as up to 5.2: `location` without a `url`, in a file the state imports, or written `globalThis.location` / `window.location`.

**Refused**:

- code of the state that names `document`, `window`, `history` or another name of the DOM — in the state's module or in a file it imports by a relative path, even in a method only an event calls. Move such code to a client-only script or an element
- a component's definition, a shadow root in the markup, a second `<wcs-state>` without `mount=`, `bind-component` (up to 5.2, a volume too)
- `#init=` other than `state`, a spread (`...:`) on a native element, a `$behavior` whose value the code computes (up to 5.2, any), `$features`, `$renderedCallback`, `this.$stateElement`
- a property it does not know (`attr.` often does the same), and what only a DOM can tell, as the bound value of a `<select multiple>`
- mistakes in the page, which the message names as the client does

A package the state imports is not read: if it uses the DOM, the render fails with Node's `document is not defined`.

## `<wcs-fetch>` and `<wcs-router>`

Pass the packages whose elements the server draws. The tags of a package you do not pass stay as written, and start in the browser.

```js
import { renderToString } from "@wcstack/server-lite";
import { fetchElements } from "@wcstack/fetch/server-lite";
import { routerElements } from "@wcstack/router/server-lite";

const body = await renderToString(html, { url: ORIGIN + pathname + search, elements: [fetchElements, routerElements] });
```

- `<wcs-fetch>` sends its request on the server, and the page is written with what came back — also a request whose `url` comes from the answer of another. When `timeoutMs` is used up, the page is written without it, with a warning (`[wcs/ssr-pending-timeout]`), and the client loads it.
- `<wcs-router enable-ssr>` draws the route of `url`, with nested routes, params, layouts, the fallback and `<wcs-link>`. A route with a guard is left to the client.
- **Refused**: `<wcs-fetch>` in a `for:` / `if:`, or with `target=`; a layout from a file (`<wcs-layout src>`) or in a shadow root; a second router; a URL no route matches, without a fallback.
- What shows only while the page runs fails the render: a bound `target`, or a page that navigates (`navigateUrl`, `navigate()`). Redirect on the server instead.
- All three packages must be of the same version (major.minor), or the render says so. What `elements` takes is not a public API yet: elements of your own cannot be drawn here.

For any other element that must run on the server, use `@wcstack/server`: with `renderer: "auto"` it takes the same `elements`, draws the pages above in this way, and [the others with a DOM](https://github.com/wcstack/wcstack/tree/main/packages/server#rendering-without-a-dom).

## Read the page once: `compile()`

Since 5.4 (not released yet). A page whose HTML is the same for every request, but for its data, can be read at start. Each request then gives only the data:

```js
import { compile } from "@wcstack/server-lite";
import orders from "./public/state/orders.js"; // the file the browser reads

const page = compile(`
  <script type="application/json" id="seed"></script>
  <wcs-state mount="page" state="seed"></wcs-state>
  <wcs-state enable-ssr src="/state/orders.js"></wcs-state>
  <ul><template data-wcs="for: page.orders"><li>{{ .name }}</li></template></ul>
`, { states: { "/state/orders.js": orders } });

// for each request
const body = await page.render({ seed: { orders: await readOrders() } });
```

**An imported state is evaluated once, at start, and its module is shared between requests.** Every render works on a copy of the object, with its plain objects and arrays at every depth. What the copy does not reach is shared by every user, so keep nothing of a request there:

- a variable at the top of the file, written by a method: `let user;`
- a `Map`, a `Set`, a `Date` or an instance of a class held in the state. Make it in `$connectedCallback`, or give plain data
- the object by its own name: in `const state = { … }; export default state;`, a method that says `state.count` reads the original, not the copy. Say `this.count`

`renderToString()` evaluates the module for each render and shares none of these.

- The HTML is the one `renderToString()` gives for the page with the data written in it, and the browser does the same with it.
- `data` has a value for each empty `<script type="application/json" id="…">`, by its id. It is written as JSON, with its `<` escaped. A block without data, or data whose block the page lacks, is a `TypeError`. Put the blocks outside `<template>`, `<svg>` and elements with a binding.
- A key of `states` is the text of `src=` as written, and its value what the file exports as default. No file is read, so there is no `resolveModule`. An inline `<script type="module">` is refused: write the state in a file.
- `compile()` throws the `UnsupportedPageError` of a page it cannot draw, so a mistake shows at start. Two things show at `render()`: what depends on the route of a `<wcs-router>`, and the `{{ }}` of a page whose root state is a data block.
- The code of the state is not read. `location` and the names of the DOM do not exist there: `document.title` fails the render, while `typeof document` and `this.$stateElement` are `undefined`. To be told first, give the page and the file to `checkPage()` in a test.
- `render(data, options)` takes `url`, `baseUrl`, `baseHref` and `timeoutMs`; `compile(html, options)` takes `states` and `elements`.

### Save the page, for Workers

Since 5.4 (not released yet). Where a server starts often, as on Cloudflare Workers, read the page while you build and save it:

```js
// build.js
import { writeFile } from "node:fs/promises";
import { compile } from "@wcstack/server-lite";
await writeFile("orders.page.json", JSON.stringify(compile(html, { states })));

// server.js
import { revive } from "@wcstack/server-lite/compiled";
import saved from "./orders.page.json" with { type: "json" };
const page = revive(saved, { states }); // page.render(…) as above
```

`@wcstack/server-lite/compiled` loads neither the HTML parser nor the code parser: with `@wcstack/state/string` it is about 45 KB minified and gzipped, where the whole package is about 129. The HTML is the same.

- A page with an `html:` or `innerHTML:` binding is refused: its value is parsed as HTML on every render. Use `compile()` for it.
- The file is read only by the version (major.minor) that saved it: save it again when you update.
- Give `states` and `elements` to both. The file holds the page alone, not what it read from them.
- On Workers, set the compatibility flag `nodejs_als` or `nodejs_compat`. It was run on workerd, Bun and Deno.

## Options

| Option | |
|---|---|
| `url` | The request's URL. A `fetch("/…")` of the state goes to its origin, and a relative `src=` is resolved from `/`. Take the origin from your configuration: the host of `request.url` is the `Host` header, which the sender chooses, and a `fetch("/…")` would go there |
| `baseUrl` | Another origin for `fetch("/…")`; without `url`, for `src=` too |
| `baseHref` | The page's `<base href>`, for a relative `src=` (`/` by default) |
| `elements` | The packages whose elements are drawn: `fetchElements`, `routerElements` |
| `resolveModule` | `(url) => path`: the local file of a `<wcs-state src>` |
| `timeoutMs` | How long a render may take: 30,000 by default, `0` for no limit |

- There are no `bootstraps` (a `TypeError`): they define elements in a DOM; see `elements`. There is no `concurrent` either: renders always run side by side, because nothing of the page is put on `globalThis`.
- The state's module is evaluated anew for each render, so requests share no data. A `.js` / `.mjs` file is read again when it changes.
- `renderToString` puts an accessor on `globalThis.fetch` at the first render with `url` or `baseUrl`. Code outside a render sees the original.
- Node 22 or later. On Cloudflare Workers, use [a saved page](#save-the-page-for-workers).

## Without Node

Since 5.4 (not released yet), `dist/embedded.js` is the same renderer as one script, for a JavaScript engine inside a server written in another language: V8 in Ruby (`mini_racer`), QuickJS in Rust or PHP, goja in Go. It needs no Node, no files and no network. The tests run it in a V8 without Node and in QuickJS.

Evaluate the file once. It defines `WcsServerLite`:

```js
WcsServerLite.start(page, optionsAsJson);
// run the engine's pending jobs (V8 and goja do it when the call returns), then read:
WcsServerLite.done      // false: the state waits for what never comes
WcsServerLite.html      // the page
WcsServerLite.error     // "" or why it was not drawn
WcsServerLite.warnings  // the bindings that failed, one per line
```

| Option | |
|---|---|
| `url` | The request's full URL. Required |
| `files` | The `.js` and `.json` files of `<wcs-state src>`: `{ "/assets/cart.js": "export default { … }" }` |
| `slots` | What fills `%%name%%` in the page: `{ "seed": { "items": [] }, "token": "…" }` |

```html
<script type="application/json" id="seed">%%seed%%</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state enable-ssr src="/assets/cart.js"></wcs-state>
<input type="hidden" name="token" value="%%token%%">
```

- **Put what differs between requests in `slots`.** A page is read once as long as its text is the same, and reading it is most of the work. Alone in a `<script>`, a value is written as JSON; anywhere else, as escaped text. A `%%name%%` inside the data stays as it is.
- **After an `error`, `html` can still be sent.** It is your page with the slots filled and `enable-ssr` taken off, and the browser draws it.
- **One render at a time in an engine.** For more at once, make more engines.
- **A state file cannot import another**: bundle them. `fetch` and `setTimeout` with a delay are errors: pass the data. `<wcs-fetch>` and `<wcs-router>` are written as they are.
- **Without `Intl`** (QuickJS, goja), only plain numbers in English, Japanese, Chinese and Korean are formatted. Another locale, a currency or a date is an `error`, and the browser draws the page.

An example for Rails is in [docs/research/rails-integration/in-process](https://github.com/wcstack/wcstack/tree/main/docs/research/rails-integration/in-process).

## What may differ from `@wcstack/server`

The order of attributes, an empty `class`, the form of a style's value (`url(a.png)` is not rewritten with quotes) and the ids of the kept templates. None of them matters to the client.

The design is in [docs/server-lite-design.md](https://github.com/wcstack/wcstack/blob/main/docs/server-lite-design.md).
