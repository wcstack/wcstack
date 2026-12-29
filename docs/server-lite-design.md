# Design: server rendering without a DOM (`@wcstack/server-lite`)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

[日本語](./server-lite-design.ja.md)

- **Status**: in 5.2. Built on the author's go-ahead (2026-12-28), by the recommendations of §9. The four steps of §8 are done: §10 to §13 have what they settled. It needs 5.2: on 5.1.0 it cannot run, as `@wcstack/state` 5.1.0 has no `./string`.
- **In one line**: it writes the HTML `@wcstack/server` writes, as a string, with no happy-dom. A page it cannot draw is an error that says why, never different HTML in silence.
- **Based on**: a prototype of 2026-12-28. Every number here was measured on it, not on product code.

---

## 1. What each package is for

| | `@wcstack/server` | `@wcstack/server-lite` |
|---|---|---|
| Promise | Draws every page (as today) | Draws the pages it can. Any other is an error |
| happy-dom | Used (about 20 MB) | Not a dependency |
| Dependencies | `@wcstack/state`, `@wcstack/happy-dom`, `parse5`, `acorn` (§12) | `@wcstack/state`, `parse5`, `acorn` |
| For | Pages with elements of your own, or when anything must be drawn | Pages written with state, router and fetch, drawn fast and light |

With an option, `server` uses `server-lite` inside and hands only the pages it cannot draw to happy-dom (§6). The string renderer exists once.

Measured on the prototype:

| What | happy-dom | String |
|---|---|---|
| A list of 1,000 rows (state only) | about 55 ms | about 1 ms |
| The 5 pages of `examples/ssr-news` (with the wait for the API) | 8–18 ms | 1.4–3.2 ms |
| 2,000 random pages, state only | — | The HTML is the same, byte for byte |

## 2. Usage

```js
import { renderToString, checkPage } from "@wcstack/server-lite";
import { fetchElements } from "@wcstack/fetch/server-lite";
import { routerElements } from "@wcstack/router/server-lite";

const elements = [fetchElements, routerElements];
const body = await renderToString(html, { url: request.url, elements, resolveModule });
```

| Option | Meaning |
|---|---|
| `url` / `baseUrl` / `baseHref` / `resolveModule` / `timeoutMs` | As in `@wcstack/server` |
| `elements` | The tags that run on the server. Those of a package not given are written as they are, and the client runs them (as `server` does without their bootstrap) |

- `bootstraps` is not taken: it is an opaque function that defines DOM classes. Passing it is a `TypeError`.
- There is no `concurrent`. No global `document` is replaced, so renders always run side by side.
- The preparation of each HTML text (parsing it and building its bindings) is kept, so later renders only fill in values. How many are kept is limited. The text of a `<script type="application/json">` is set apart before the page is parsed and put back in the output, so a page whose data differs on each request is prepared once too (`dataBlocks.ts`). When a block is not where that can be done — in a comment, in an element with a binding — the page is read whole.

### A page it cannot draw

```js
try { await renderToString(html, options); }
catch (e) { if (e.code === "wcs/ssr-unsupported") console.error(e.reasons); }
// [{ message: 'the property "volume" of <audio>', line: 12, column: 5 }]
```

**The first request in production is too late to learn this**, so a function makes the same decision without running the page's code.

```js
const { ok, reasons } = await checkPage(html, { url, elements, resolveModule });
```

`checkPage` does not stop at the first reason: it returns every one it finds, with its line. The README will recommend a CI test that calls it for each page.

## 3. The decision

Whether a page can be drawn is decided **before any of its code runs**. Learned later, it could mean calling `$connectedCallback`'s API twice.

1. **The template**: it is parsed and its bindings are built. Anything the renderer does not know how to draw is refused there.
2. **The state's code**: it is read with `acorn`, and refused if it uses a DOM name (`document`, `window`, …) as a variable; `location` is given to it where that can be done (§15). Files it imports by a relative path are read too.
3. **Once it runs**: the only thing the first two do not see is code inside an imported package that reads a DOM name. In `server-lite` that is Node's ordinary `ReferenceError`. §6 says what `server` does.

The principle is to **refuse what is not known**. A property missing from the table that maps properties to attributes is refused, not ignored.

## 4. What can be drawn

The prototype draws:

- state: `{{ }}`, `for:`, `if:` (`elseif:` / `else:`), `class.` / `attr.` / `style.`, `html:` / `textContent:`, the main form controls, filters, getters, `$connectedCallback`, `$listKeys`, `$recursion`
- router: nested routes, params, the fallback, layouts (a `<template>` in the page), `<wcs-link>`, and the marks the client adopts
- fetch: `<wcs-fetch>` with its headers and body, and bindings to its result

Of the repository's example pages, `server` drew 64, and 30 of those were drawn as strings. Why the other 34 were not:

| Reason | Pages | Plan |
|---|---|---|
| A component's definition or a shadow root | 9 | Refuse |
| The state's code uses `document` / `location` / `customElements` | 10 | Refuse. Since 5.3 `location` is drawn (§15) |
| A binding to `<wcs-router>`'s `leaveConfirm` | 5 | **Draw in the first version** (it does nothing on a server) |
| `value` of `<progress>` / `<meter>`, `valueAsNumber` | 3 | **Draw in the first version** |
| A bound `<select>` built with `for:` or `<optgroup>` | 2 | **Draw in the first version** |
| A volume, or a component's state | 2 | Consider later |
| A comment binding, `<wcs-infinite-scroll>` | 2 | **Draw in the first version** |
| The state's `$behavior` | 1 | Consider later |

The 12 pages marked for the first version may have another reason behind the one listed (the prototype stops at the first). At most 42 pages will be drawn.

The prototype also refuses a second `<wcs-state>`, `#init=`, a spread, and a layout read from a file. They can be added after the first version, by how the package is used.

## 5. Where the code goes

| Place | What it holds |
|---|---|
| `@wcstack/state/string` (a new entry) | Builds the bindings from a template, and writes the engine's values as a string |
| `@wcstack/fetch/server-lite`, `@wcstack/router/server-lite` (new entries) | How each one's tags are drawn, with `FetchCore`, `RouteCore` and `matchRoutes` as they are |
| `protocol/string-elements.ts` | The type of what `elements` takes, copied into each package by the sync script |
| `@wcstack/server-lite` | Parsing the HTML (parse5), loading and checking the state's code (acorn), the time limit, `checkPage` |

**Why state's drawing is in state**: how the engine reads rows and paths is internal. In `server-lite` it would need those internals published, or a copy of them. In state, the tests of a PR that changes the engine check it too.

- It is a bundle of its own, like `dist/headless.js`: as an entry of the split build it would make the browser's core larger ([headless-state-design](./headless-state-design.md) §4). It is about 32 KB gzipped in the prototype, and never reaches a browser.
- **The browser's files do not change by one byte.** The size gate checks it.
- parse5 does not go into state. `server-lite` hands over the parsed tree.
- `stateModule.ts`, which evaluates the state's code, moves from `server` to `server-lite`. `server` uses it from there (as a generated copy: §12).
- The contract of `elements` is wcstack's own at first, and the README says it is not a public API. It is published for elements of your own once its shape has settled.

All packages share one version, but an app can mix them. `elements` carry theirs, and when its major.minor differs from `server-lite`'s, an error names both before anything is drawn.

## 6. In `@wcstack/server`

```js
await renderToString(html, { url, renderer: "auto", elements });
```

| `renderer` | What it does |
|---|---|
| `"dom"` (the default in the first version) | As today |
| `"auto"` | Draws as a string where it can, and with happy-dom elsewhere |

- `elements` carry a `bootstrap` besides their string drawing. A happy-dom render defines the elements with it, so the same `elements` serve both.
- A page given `bootstraps` is always drawn with happy-dom.
- `onDecision` receives which one drew the page, and why.
- happy-dom is loaded by the first page that needs it.
- **It switches only before the page's code has started anything.** If a DOM name is read while the state is evaluated, happy-dom draws the page again. Once `$connectedCallback` or an element's work has started, it is an error that points to `renderer: "dom"`, so that nothing runs twice.
- An `"auto"` render goes through the same accessors as `concurrent`, so that it does not see the `document` or `fetch` of a happy-dom render running beside it.

## 7. How it is checked

**The reference is `@wcstack/server`'s output.** Only these differences count as the same: the order of attributes, an empty `class`, and the numbers of the templates.

1. Individual cases (starting from the 27 of the prototype's `pages-el.mjs`)
2. Random pages (fast-check, reporting the smallest page that fails)
3. The repository's example pages
4. In a real browser, `examples/ssr-news` drawn both ways, comparing the takeover and the navigation (e2e)

1–3 go in `packages/server`'s tests: `server` has both renderers, so `server-lite` needs no happy-dom. They read the sibling packages' `src`, not the committed dist.

**Whoever adds a binding to state has to add it to the string side too, or have it refused.** Forgetting would write different HTML in silence, so a test compares the string side with the list of binding kinds and fails when one is missing.

In the prototype, 535 of the 536 random pages drawn as strings were the same. The one that differed is on happy-dom's side (a bound header missing from the request), and will be handled as a separate defect during the implementation.

## 8. Steps

One PR each.

1. `@wcstack/state/string`, and an `@wcstack/server-lite` that draws pages with state only
2. `@wcstack/fetch/server-lite` and `@wcstack/router/server-lite`
3. `renderer: "auto"` in `@wcstack/server`, with the comparison tests
4. Guides (the READMEs, `docs/server-frameworks/hono`), and its use in `examples/ssr-news`

For publishing: the new package's first npm publish and its Trusted Publishing registration are done by the author by hand, as for `@wcstack/turbo`. `release.yml` builds it after state, fetch and router, and before server.

**Not in this design**: running outside Node (Cloudflare Workers and the like). Loading the state uses `node:vm` today, and whether it runs on Workers has not been checked. Streaming is not covered either.

## 9. To decide

| | Question | Recommendation |
|---|---|---|
| 1 | When `"auto"` becomes `server`'s default | `"dom"` in the first version. Decide after it has been used for at least one minor release |
| 2 | Which release it goes into | Do not hold 5.2 for it: 5.3 if it is not ready |
| 3 | Whether the state's code sees a read-only `location` made from `url` | Not in the first version. Added in 5.3 (§15) |

## 10. What step 1 settled

- **The browser is right where happy-dom differs from it.** Four places were found: a `<select>` bound to a number, options of the same value, `null` in a `<textarea>`, and HTML elements in a `<foreignObject>`. Both are drawn as the browser does, and the tests hold them apart from the pages that must be equal (`DOM_DIFFERS`). They are fixed in the fork (21.0.4-wcs.6), and the list is empty now.
- **Also not counted as a difference**: the form of a style's value. A DOM rewrites `url(a.png)` with quotes; here it stays as the state gives it.
- **`stateModule.ts` is a copy for now.** Step 3 replaced the copy kept by hand with a generated one (§12).
- **The browser's files**: `index.esm.js`, `auto.min.js`, `headless.js` and `core.min.js` are byte for byte those of a build without this change. The split files differ in the names of their chunks, which follow `package.json`, and in the short identifiers that follow those: the sizes are the same. `string.js` is about 35 KB gzipped.
- **The repository's examples**: of 78 pages with a `<wcs-state>`, 40 are drawn, but 4 of those fail on both renderers because the page's own state cannot start there. The other 36 are the same HTML, one of them but for values the page makes at random.

## 11. What step 2 settled

- **Elements are drawn in three ways.** `<wcs-fetch>` is its real Shell class, on a base that has no DOM (`StringElement`). `<wcs-router>` is a small class with only what bindings see, and the route is chosen by `RouteCore` and `matchRoutes`. `<wcs-link>` does not run: its `<a>` is written from its bound attributes.
- **Whoever changes the HTML the router, a layout or a link writes in SSR changes `packages/router/src/server-lite.ts` too.** Fetch needs nothing: the same class runs. The comparison in `packages/server`'s tests finds what was forgotten.
- **The route is known from `url` alone, before the page's code runs**, and so is a URL that no route matches: it is one of the reasons. What was built for a page is kept per HTML and route.
- **Only elements that are in the page once run.** A `<wcs-fetch>` in a `for:` / `if:` is refused: it would mean making and running an element per row, which is another way of drawing.
- **What shows only while it runs** is an ordinary error, not an `UnsupportedPageError`: a value for `target`, a navigation during the render, an element to draw in the value of `html:`. Requests have gone out by then, so `server`'s `"auto"` will not draw the page again either.
- **`attr.aria-*` of a `<wcs-link>` in a row**: in the DOM the first value written may stay. Here the last one is written.
- **The repository's examples**: with `enable-ssr` added to the 78 pages with a `<wcs-state>`, 40 are accepted with `elements` (41 without). The 5 kinds of page of `examples/ssr-news` are the same HTML. Drawing them went from 7.6–16.3 ms to 2.8–4.4 ms (medians on one machine, the wait for the API included).
- **Size**: `string.js` is about 38 KB gzipped. The browser's files do not change.

## 12. What step 3 settled

- **`server` carries a copy of `server-lite`'s code, and does not depend on the package** (this differs from §1 and §5 as first written). `scripts/sync-server-lite.mjs` writes `packages/server/src/lite/` from `packages/server-lite/src/`, as the other shared sources are copied, and a test in `packages/server` compares them. A dependency would tie every release of `server` to the first npm publish of `server-lite`, and the build, the tests and the e2e of `server` to a second package's build. For a user nothing changes: the packages installed are the same (`parse5`, `acorn`, state). It can become a dependency later without a change to the API.
- **`dist/text.js` is a file of its own**, which the first `"auto"` render loads: a process that never uses it reads neither `parse5` nor `string.js`. The first render of a process took about 22 ms, and about 180 with happy-dom.
- **`bootstrap` of `elements` loads the package's own `dist/index.esm.js`.** The classes in `dist/server-lite.js` extend no `HTMLElement`, so they are not the ones a DOM needs.
- **How a DOM name is noticed**: `concurrent`'s accessors on `globalThis` give `undefined` for it in a render without a DOM, and write it down. So `typeof document`, a read inside `try` and one inside a package are all seen.
- **It also draws again when nothing had started**: a name read by a getter, on a page with no `$connectedCallback` and no element that runs.
- **A package whose import fails without a DOM fails in the happy-dom render after it too**, as Node keeps the failed module. The error is the import's own; the README says to pass `renderer: "dom"`.
- **The repository's examples** are compared in a test: of the 78 pages, those `"auto"` draws as text are the same HTML.

## 13. What step 4 settled

- **`examples/ssr-news` draws with `renderer: "auto"`**, on the repository's builds (`WCS_LOCAL=1`) and on the npm install (5.2.1 or later) alike. `RENDERER=dom` draws with happy-dom.
- **Its whole e2e spec runs with both renderers** (13 tests each), and one more compares the HTML of the five kinds of page. The one difference is an empty `class=""`, which happy-dom leaves on a link whose class was taken off.
- **A page with `mount=` is not drawn as text.** The guides for other servers hand over their data that way (`seed`), so `"auto"` gives those pages to happy-dom. They were added in 5.3 (§14).
- **Found on the way**: a hydrated `for:` / `if:` inside an element of a branch or a row was called a cached copy (`[wcs/rendered-copy]`), whichever renderer drew it. Fixed in the `ssr` add-on.

## 14. Volumes and `$behavior` (5.3)

- **They came together.** The examples for other servers use both: the data under `mount="page"`, and `$behavior: { enableMustache: false }` because `{{ }}` is the server's.
- **The code that grafts is the browser's** (`scopes/volume.ts`): each volume is handed to `claimVolume` with a small stand-in for its element. What it refuses in a volume, and its words, are the same.
- **`{{ }}` or not is known before the page is read.** `$behavior` is read from the state's code (or its JSON) where it is written as a value. If the state turns out to say otherwise once it is evaluated, nothing has started, and the page is refused then.
- **A volume that does not load is no failure of the page**: it is reported, and the page is drawn without it. A name of the DOM in its code is a reason, as in the root's.
- **One order**: every volume is grafted before the root's `$connectedCallback` runs. In a page it depends on which file arrives first.
- **Size**: `string.js` grows by about 1.9 KB gzipped. The browser's files do not change in what they do.

## 15. `location` (5.3)

- **A variable of the module, not a global.** The state's module is already rewritten into a function; `location` is one more parameter of it. Renders at the same time do not meet, and `renderer: "auto"` still sees every read of the real global.
- **Only where it can be given**: with a `url`, in the state's own module (the root's or a volume's). A file the state imports is evaluated once per process, so no request's URL can be its `location`; it is refused there, and so is a module that has to be imported because it cannot be rewritten.
- **Written to, it changes for this render alone**, as with happy-dom, instead of being read-only as §9 first put it: a page that assigns `location.href` in `$connectedCallback` is then drawn the same by both.
- **`globalThis.location` stays refused**: a page that guards with `globalThis.location?.…` expects to find none on a server.
- **Pages**: five more of the examples are drawn without a DOM.

## 16. `dist/embedded.js` (5.4)

- **One file for every language**, instead of a gem, a crate and a module that each bundle the renderer: the studies of [Rails](./rails-integration-study.md) and of Laravel, Rust and Go needed the same one.
- **Only strings and booleans cross the border**, and the result is left on a global: a promise or a callback is what engines hand to their hosts most differently.
- **The page and its data come apart (`slots`)**, because a page is read once for each text. A slot's place is held by a text made at random when the script is evaluated, so no data can name one.
- **What the engine lacks is an error where the result would differ from a browser's.** `URL` is core-js's. `Intl` is too large to carry.
- **`import()` is compiled out**: goja does not parse it.
- **Not public**: what else is on `WcsServerLite`, and the text of errors.
