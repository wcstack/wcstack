# router + state + fetch demo (SPA product catalog)

A demo combining `@wcstack/router`, `@wcstack/state`, and `@wcstack/fetch` into a
small single-page app: a product list, a detail page per product, a static About
page, and a 404 — with real URLs, working deep links and browser history.

The point of the demo: **the URL is just another piece of reactive state.**
`<wcs-router>` speaks the wc-bindable protocol, so one `data-wcs` line is the
entire router⇄state bridge:

```html
<wcs-router data-wcs="path: path; typedParams: routeParams; searchParams: query;
                      routeName: routeName; navigateUrl: navigateUrl; replaceUrl: replaceUrl">
```

- `typedParams` / `searchParams` / `routeName` / `path` — router → state. Every
  navigation streams the router's **parsed** results into state: the
  `:productId(int)` value arrives as a number, the query as a plain record, the
  matched route by name. State never interprets a path string — there is no
  regex anywhere in this demo.
- `navigateUrl` / `replaceUrl` — state → router. A state method assigns a target
  (`this.navigateUrl = "/products/3"`, `this.replaceUrl = "?category=audio"`)
  and the router navigates (push / replace respectively); the property resets
  itself to `null` when the navigation finishes.

## Getting Started

The packages load from a CDN ([esm.run](https://esm.run)), so no local build is
needed — Node.js alone is enough.

```bash
node examples/router-spa/server.js
```

Open http://localhost:3000 in your browser. Deep links work too:
http://localhost:3000/products/3, http://localhost:3000/about.

To run it against the repository's local build instead of the CDN:

```bash
WCS_LOCAL=1 node examples/router-spa/server.js
```

`WCS_LOCAL=1` rewrites the `esm.run` one-liners to `/packages/<pkg>/dist/…` and
serves them from the repo, the same trick `e2e/serve.mjs` uses (the e2e suite
runs the demo this way).

## Features

- **Declarative routes with typed parameters**: `/products/:productId(int)` only
  matches integers — `/products/abc` falls through to `<wcs-route fallback>`
  (the 404 page), while `/products/999` matches the route but gets a 404 from
  the API. Two different "not found"s, each handled by the right layer.
- **The query string is state too**: the category filter lives in the URL
  (`/?category=audio`). It is read from `searchParams` and written through
  `replaceUrl`, so filtering never grows the history stack — and a query-only
  navigation is a *same-match*: the router re-runs no guards, restamps nothing,
  and moves neither focus nor scroll. Deep links and back/forward restore the
  filter for free.
- **Per-page `<title>`**: each route carries a `<wcs-head>`; the document title
  switches on navigation and restores on fallback.
- **Active nav links**: `<wcs-link>` renders an `<a>` and toggles its `active`
  class as the location changes.
- **Fetch driven by navigation**: the detail `<wcs-fetch>`'s url is a state
  getter derived from `routeParams` — navigating IS what triggers the fetch.
- **Instant revisits**: re-opening the same product does not refetch (same-value
  url guard); the cached value renders immediately.

## Data Flow

```
address bar / <wcs-link> / history        this.navigateUrl = "/products/3"
                 │                        this.replaceUrl  = "?category=audio"
                 ▼                                        ▲
            <wcs-router> ──typedParams──▶ state.routeParams   (openProduct /
                 ▲       ──searchParams─▶ state.query          selectCategory)
                 │       ──routeName────▶ state.routeName
       navigateUrl / replaceUrl               │
                 └────────────────  getters consume parsed results:
                                    productId / isList / category /
                                    products (filtered) / "productFetch.url"
                                       │
                                       ▼
                        <wcs-fetch>  (auto-fetches when url changes)
                                       │  value / loading / error / status
                                       ▼
                        state.productFetch.*  ──▶  detail page (if: blocks)
```

## Division of labor (why the page DOM lives in state templates)

- **The router owns** the URL, history, per-page `<title>`, and the fully
  static pages: the About and 404 content is written inside `<wcs-route>` and
  stamped into `<wcs-outlet>` on match.
- **State owns** every data-bound page: the list and detail DOM live in
  `<template data-wcs="if: ...">` blocks that are always in the document.

This split is deliberate. The router hands what it stamps to `@wcstack/state`
for binding (the binder protocol), so route content may carry `data-wcs` too —
with router 3.5+ and state 4.0 even a `for:` / `if:` template at the top of a
route renders (see the state 4.0 migration guide, §3.9). This demo still keeps
the data-bound pages in state-managed structural templates that are always in
the document, so the routes stay purely about the URL and each page is one
`if:` on state the router writes. Each side does what it is best at, and the
wc-bindable binding on `<wcs-router>` is the only coupling.

## Key Points

- **`<base href="/">` pins the app's root for deep links**: a relative URL
  resolves from it at `/products/3` too. Up to 4.x the router also derived its
  basename from `document.baseURI`, which without it is the deep path itself on
  a direct load of `/products/3` — every deep link resolved to the app root.
  Since 5.0 (not released yet) it derives none, and the app would be at the
  origin's root without it. (See the router README, "basename resolution
  order".)
- **The server needs an SPA fallback**: `server.js` serves `index.html` for any
  extension-less non-API GET (`/products/3`, `/about`, …) so reloads and direct
  links reach the client-side router.
- **The initial load needs no seed**: the observation members (`typedParams`,
  `searchParams`, `routeName`, `path`) are output-only `wcBindable` members, so
  the router is their authority — state reads the router's current values when
  the binding attaches and takes later changes from the `*-changed` events. A
  deep link renders correctly even though the router resolves its first route
  before the binding exists, because those first values are *read*, not
  awaited. State never writes them back, so there is no echo to suppress either.
- **`navigateUrl` / `replaceUrl` are declared as both outputs and inputs**, which
  is what makes `this.navigateUrl = "/products/3"` navigate: a member declared
  only under `properties` is output-only, and state would never write to it.
- **`navigateUrl` / `replaceUrl` are self-resetting**: the router sets them back
  to `null` (and emits the `*-url-changed` event) when navigation completes, so
  assigning the same target later still triggers a navigation.
- **A `/path` target never carries the current query**: keeping the category
  across pages is an explicit choice — `openProduct()` / `goToProducts()`
  append a suffix assembled from `searchParams` (`get categorySuffix()`).
- **Off-page fetch stays quiet**: `get "productFetch.url"()` is derived from the
  product opened last (`openedId`, kept by a `$watch` on `productId`), so it does
  not change outside the detail page — `<wcs-fetch>` does nothing there, and a
  re-visit of the same product shows the value it has. A url that went back to
  `undefined` would be taken from the element since 5.0 (not released yet), and
  the next visit would fetch again; up to 4.x the element kept it.
- **No stale flash**: `detailReady` requires `value.id === productId`, so
  navigating from product A to product B shows the spinner, never A's data
  under B's URL.
