# Design: a page read once (`compile` of `@wcstack/server-lite`)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

[日本語](./server-lite-page-design.ja.md)

- **Status**: §8 was decided on 2026-12-29, as recommended. All of it is built (5.4, not released yet; the [README](../packages/server-lite/README.md#read-the-page-once-compile) says how to use it).
- **In one line**: read the page's HTML and its state once, at start, and give each request only its data. What was read can be saved to a file, and a saved page is drawn with neither the HTML parser nor the code parser.
- **Based on**: a prototype of 2026-12-29. The numbers were measured on it (Node 22), not on product code.

---

## 1. What it is for

`renderToString(html, options)` takes the page's whole HTML on every render. Now that the JSON data is set apart and the parse is reused, little is left to gain in drawing. These differences remain:

| | `renderToString` | This design |
|---|---|---|
| From start to the first page | about 50 ms | about 26 ms |
| The server's code (minified, gzip) | 131 KB | 45 KB |
| One render (20 / 1,000 rows) | 0.18 / 4.8 ms | 0.12 / 4.8 ms |
| The state's module on Workers | one stays per render | none stays (a render imports nothing) |

- The start and the size matter where a server starts often and lives briefly, as on Workers. Those two numbers are for a saved page (§4).
- A Node server that runs for long can stay with `renderToString`.
- The table has the prototype's numbers. As built (2026-12-29, another, smaller page): 29 ms from start to first render (`renderToString`: 36), 45 KB of code (129), and 0.09 / 2.7 ms a render.
- On workerd, memory stopped at about 290 MB over 15,000 renders of a page with 20 rows (155 MB at start). Neither `./compiled` nor `@wcstack/state/string` has an `import()`.

`server-lite` already draws with the engine alone (the core), without the `<wcs-state>` element (the shell). This design changes only what comes before that.

## 2. Use

```js
import { compile } from "@wcstack/server-lite";
import orders from "./public/state/orders.js"; // the file the browser loads

const page = compile(`
  <script type="application/json" id="seed"></script>
  <wcs-state mount="page" state="seed"></wcs-state>
  <wcs-state enable-ssr src="/state/orders.js"></wcs-state>
  <ul><template data-wcs="for: page.orders"><li data-wcs="textContent: .name"></li></template></ul>
`, { states: { "/state/orders.js": orders } });

app.get("/orders", async (c) => c.html(layout(await page.render({ seed: { orders: await db.orders() } }))));
```

- `compile(html, { states, elements })` is synchronous. A page it cannot draw throws the `UnsupportedPageError` of `renderToString`, with reasons and places — at start, not at the first request. Two things wait for `render`: a page with a package that prepares from the URL (the router), whose drawing depends on the route, and the `{{ }}` of a page whose root state is a data block, whose `$behavior` says whether they are read.
- A key of `states` is the text of `<wcs-state src>` as written. No URL is resolved and no file is read, so `baseUrl`, `baseHref` and `resolveModule` are not needed here. A `src` that `states` lacks is a reason not to draw.
- In `page.render(data, { url, baseUrl, timeoutMs })`, `data` holds a value for each `<script type="application/json" id="…">`, by its id. The page has the block empty. `render` turns the value into JSON and escapes its `<`, so nobody can forget to. A block in a `<template>`, in an `<svg>` or in an element with a binding is refused: its text is not written as it is there.
- An empty block without data is an error, and so is data whose id the page lacks: a mistake made on one side does not become an empty page.
- The rest of the HTML is the same for every render. A value that changes is bound from the state. What is around the page (`<head>`, the common frame) is written by the caller, as now.

The HTML is what `renderToString` gives for the page with the same data written in it. Nothing changes in the browser.

## 3. The state is a copy of what was imported

The state's object is evaluated once, at start, and every request refers to the same one. The engine writes into its state, so using that object would show one user's data on the next user's page. Each render gets a copy.

- It is copied as `createHeadlessState` does ([headless-state-design.md](./headless-state-design.md)): accessors as they are, objects and arrays at every depth, and class instances, `Date`s and functions shared. The same function is used, not a second one.
- `data` is not copied. The state is parsed from the JSON written in the page, so a render does not change what the caller keeps in a cache, and a `Date` or an `undefined` is on the server what the browser will read.

`renderToString` evaluates the module again for each render. Because of that difference, some code does not suit this use:

| The state's code | `renderToString` | `compile` |
|---|---|---|
| writes to a top-level variable (`let n = 0`) | new for each render | **shared between requests** |
| reads `crypto.randomUUID()` or the time while evaluated | for each render | once, at start |
| holds a `Map`, a `Set`, a `Date` or a class's instance, and changes it | new for each render | **shared between requests** |
| names its own object (`const s = { … }`, then `s.a`) | the object drawn | the original, not the copy drawn |
| reads `location` | made from `url` | cannot be given: a `ReferenceError` |
| reads a DOM name such as `document` | refused before drawing | a `ReferenceError` while drawing (`typeof document` is `undefined`) |
| reads `this.$stateElement` | refused before drawing | `undefined` |

The rows in bold can mix users' data. The first cannot be seen in an imported object, so the documentation says them right under the example. To find the last three early, give the same page and file to `checkPage()` in a test: it reads the code, as now.

## 4. A saved page

```js
// at build time
await writeFile("orders.page.json", JSON.stringify(compile(html, { states })));
// at run time: neither parse5 nor acorn is loaded
import { revive } from "@wcstack/server-lite/compiled";
const page = revive(saved, { states: { "/state/orders.js": orders } });
```

- Only the tree of the HTML (`toJSON()`) and the version are saved. How to draw it is made of functions, which cannot be saved, so `revive` builds that from the tree again.
- `revive` throws when the version (major.minor) differs. The tree's shape is not a public promise.
- An `html:` binding parses its value as HTML on every render. `revive` has no parser, so it refuses a page with one, with the reason. `compile` draws it.
- `elements` (`fetchElements`, `routerElements`) are given to both `compile` and `revive`. They prepare from the tree and the request's URL alone, so they needed no change.

## 5. Where the code goes

- `compile` goes in `packages/server-lite/src/compile.ts`, `revive` in `src/compiled.ts` (a new entry, `./compiled`), and the page both make in `src/compiledPage.ts`. A test that follows the imports of `src` keeps parse5 and acorn out of `./compiled`.
- Drawing (`compilePage` and `drawPage` of `@wcstack/state/string`) is used as it is. `packages/state` gets two things only: its copying function is offered through `./string` too, and `compilePage` refuses an `html:` binding when it is given no parser. No file a browser loads changes.
- It does not go into `renderer: "auto"` of `@wcstack/server`: that one promises to draw every page, and handing a refused page to happy-dom takes the whole HTML.

## 6. How it is checked

1. The listed pages and the random ones are also drawn by `compile`, and by `revive` after saving, and compared with the HTML of `renderToString`.
2. One page is drawn many times at once: no data mixes, and what was given as `states` and `data` is unchanged.
3. One run each on Node, Bun, Deno and workerd. On workerd, the number of modules must not grow as it draws.

## 7. Steps

1. `compile` and `page.render`, with their use in the README and in `docs/server-frameworks/hono`.
2. `revive` and `./compiled`, measured on workerd.

One PR each. An entry is added, so they go in a minor (5.4).

## 8. Decided (2026-12-29: as recommended)

| | Recommended | Otherwise |
|---|---|---|
| Names | `compile` / `page.render` / `revive` | `definePage`, for one |
| Top-level variables are shared | say so in the documentation | also take `() => ({ … })` in `states` and call it for each render; the file the browser loads can then not be used as it is |
| Saved pages (§4) | build them: most of the gain in start and size is theirs | `compile` only |
