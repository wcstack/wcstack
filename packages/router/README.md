# @wcstack/router

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

**What if routing was just HTML tags?**

Imagine a future where you define your app's navigation structure in markup — nested routes, layouts, typed parameters — all as native HTML elements. No router config objects, no JavaScript ceremony. Just tags that describe where things go.

That's what `<wcs-router>`, `<wcs-route>`, and friends explore. One CDN import, zero dependencies, pure HTML syntax.

## Features

### Basic Features
* **Declarative Routing**: Simply list `<wcs-route>` tags within an HTML `<template>`. No JS configuration object required.
* **Nested Route Definitions**: Intuitively express nested structures like `/products/:id`.
* **Parameter Support**: Supports path parameters (`:id`).
* **Fallback (404)**: Handle undefined paths with `<wcs-route fallback>`.
* **Navigation API Based**: Built on the modern standard Navigation API, offering high affinity with native browser behavior.
* **Zero Config / Buildless**: Works directly in the browser without bundling.

### Unique Features
* **Light DOM Layout System**: Defines layout templates in normal DOM (Light DOM) without forcing Shadow DOM. Makes global CSS application and `<slot>` insertion easy.
* **Typed Parameters**: Specify type constraints like `:id(int)`. Automatically converts values to `number` type.
* **Mixed Layouts & Routes**: Freely nest `<wcs-layout>` within the routing tree, managing layout switching per area purely through HTML structure.
* **Auto-Binding**: Automatically injects URL parameters into components using `data-bind` attribute (supports `props`, `states`, `attr`, and direct property modes).
* **Declarative `<head>` Management**: Declaratively switch `title` and `meta` tags for each page using `<wcs-head>`.

## Usage

```html
<wcs-router>
	<template>
		<!-- When path is "/" -->
		<wcs-route path="/">
			<!-- Apply the "main-layout" layout -->
			<wcs-layout layout="main-layout">
				<main-header slot="header"></main-header>
				<main-body>
					<!-- When path is "/" -->
					<wcs-route index>
						<wcs-head>
							<title>Main Page</title>
						</wcs-head>
						<main-dashboard></main-dashboard>
					</wcs-route>

					<!-- When path is "/products" (relative paths below top-level) -->
					<wcs-route path="products">
						<wcs-head>
							<title>Product Page</title>
						</wcs-head>
						<!-- When path is "/products" -->
						<wcs-route index>
							<product-list></product-list>
						</wcs-route>
						<!-- When path is "/products/:productId" -->
						<wcs-route path=":productId">
							<!-- productItem.props.productId = productId -->
							<product-item data-bind="props"></product-item>
						</wcs-route>
					</wcs-route>
				</main-body>
			</wcs-layout>
		</wcs-route>

		<!-- When path is "/admin" -->
		<wcs-route path="/admin">
			<!-- Apply the "admin-layout" layout -->
			<wcs-layout layout="admin-layout">
				<wcs-head>
					<title>Admin Page</title>
				</wcs-head>
				<admin-header slot="header"></admin-header>
				<admin-body></admin-body>
			</wcs-layout>
		</wcs-route>

		<!-- When no path matches -->
		<wcs-route fallback>
			<error-404></error-404>
		</wcs-route>
	</template>
</wcs-router>

<wcs-outlet>
	<!-- Build a DOM tree according to the route path and layout and render it here -->
</wcs-outlet>

<!-- "main-layout" layout -->
<template id="main-layout">
	<section>
		<h1> Main </h1>
		<slot name="header"></slot>
	</section>
	<section>
		<slot></slot>
	</section>
</template>

<!-- "admin-layout" layout -->
<template id="admin-layout">
	<section>
		<h1> Admin Main </h1>
		<slot name="header"></slot>
	</section>
	<section>
		<slot></slot>
	</section>
</template>

```

* <main-header><main-body><main-dashboard><product-list><product-item><admin-header><admin-body><error-404> are custom components in your app.
* The custom elements above must be defined separately (via an autoloader or manual registration).

## Where route content lives

Two shapes work since 1.32, and they are not interchangeable. Pick per page, not per project.

**Default: put the content inside `<wcs-route>`.** The router stamps it on entry and removes it on exit. `data-wcs` bindings inside it are bound when it is stamped (the binder protocol), so state-rendered markup — `for:`, `if:`, text — works there like anywhere else. Everything the router offers is keyed to the route body: `<wcs-head>` per route, the `focus="heading"` / `announce=` policies (they look for the heading *in the stamped content*), and a view transition per route swap. The router hands state only the route body's elements, so a `{{ }}` in text directly under `<wcs-route>` (not inside an element) is bound only on the landing route, by state's first scan — not when the route is entered by navigation (@wcstack/state 3.x and 4.0 alike). Wrap such text in an element (`<p>{{ title }}</p>`).

```html
<wcs-route path="/products/:productId(int)">
  <wcs-head><title data-wcs="textContent: product.name"></title></wcs-head>
  <article>
    <h2 data-wcs="textContent: product.name"></h2>
    <ul><template data-wcs="for: product.variants"><li data-wcs="textContent: .name"></li></template></ul>
  </article>
</wcs-route>
```

Put a structural template (`for:` / `if:`) inside an element of the route body, as the `<ul>` above does: that works with every version of @wcstack/state. One directly under `<wcs-route>` depends on the version:

- **@wcstack/state 4.0** renders it whether the route is the landing one or entered by navigation, and its rows or branch (with its `elseif:` / `else:`) leave and come back with the route. The router tells state's binder that it carries the route's range (`bind(subtree, { range: true })`, the binder protocol), and only then does 4.0 render a template handed over at the top of the content; handed over without it (an older router) it reports `[wcs/template-syntax]` #204.
- **@wcstack/state 3.x** renders it only in state's first scan of the page — the landing route, when state finishes loading after the router stamped it. A route entered by navigation hands its content to state, and 3.x does not render a structural template handed over itself: it reports that the binding failed to apply. Up to 3.5.0, a top-level element that carries `data-wcs` itself must not come before the element that holds the template either (an `<h2 data-wcs="…">` directly under `<wcs-route>`, followed by the `<ul>`): 3.5.0 and earlier bind such an element by walking from its parent, which reaches the later template before it is set up, and report the same failure on navigation; 3.5.1 and later bind only the element handed over. Wrapping the body in one element, as the `<article>` above does, avoids both.

The router marks where a stamped route body ends with a comment, `<!--@@wcs-route-end:<path>-->` (the same marker SSR uses), and on exit takes everything from the route's placeholder up to it along — the route's own nodes and whatever was rendered among them since, such as the rows or branch a top-level template rendered — and puts it all back on the next entry. A node your own code inserts between those two comments goes and comes back with the route; one you moved out of the route body (a dialog moved to `<body>`) is taken back into it on exit, as before. What comes back is what was taken out: a top-level node your code removed from the route body (a dismissed notice) stays removed on the next entry. The marker is a comment, so `wcs-outlet:empty` is unaffected.

**Exception: switch it with state (`<template data-wcs="if: …">`) when the DOM must stay in the document across the navigation.** Leaving a route removes its body from the document, and entering puts the same nodes back. What the nodes hold survives (a half-filled form keeps its input), but what needs them to stay connected does not: a `<video>` stops playing (one already in Picture-in-Picture plays on in Chromium's small window, and not in every browser — a video that must go on across pages lives outside the router, with its `<wcs-pip>`), an element that is fullscreen or holds the pointer lock leaves both, a scrolled list loses its scroll position (in Chromium and WebKit), and a component that tears down in `disconnectedCallback` starts over — on a parameter-only navigation too (`/node/1` → `/node/2`), so a page drawn as thousands of components (a tree of them) is disconnected and connected again on every change of the parameter. Keep such content outside the router, bound to a state flag that the router's `routeName` / `typedParams` outputs set, and leave the route element empty (or holding only `<wcs-head>`).

**The state outlives the route.** A route's body is taken out and put back, and `@wcstack/state` keeps one state for the document: the keys a page wrote — its selection, its search text, the record it last showed — are still there when the user comes back, and while the next record loads the previous one is still in the state (on `/reports/51`, report 50 until 51 arrives). Nothing reports it. A framework whose pages unmount forgets all of this by itself; here the page resets what it should forget, where it is entered or left — bind the router's `routeName` into the state and watch it:

```html
<wcs-router data-wcs="routeName: routeName; params: routeParams">
  <template>
    <wcs-route path="/reports" name="list"> … </wcs-route>
    <wcs-route path="/reports/:id" name="detail"> … </wcs-route>
  </template>
</wcs-router>
```

```javascript
export default {
  routeName: "",
  selected: [],
  report: null,
  $watch: {
    routeName(now, before) {
      if (before === "list") this.selected = [];      // what the list forgets when it is left
      if (now === "detail") this.report = null;       // never the last report under a new URL
    },
    "routeParams.id"() { this.report = null; },        // another record of the same route
  },
};
```

Writing `null` first also rebuilds an `if:` branch around the record — which is how a part inside it (a comment box with its own text) starts again, as `key={id}` does in React. See [Coming from React](../../docs/coming-from-react.md).

```html
<wcs-router data-wcs="routeName: routeName">
  <template>
    <wcs-route path="/editor" name="editor"><wcs-head><title>Editor</title></wcs-head></wcs-route>
    <wcs-route path="/help" name="help"><wcs-head><title>Help</title></wcs-head></wcs-route>
  </template>
</wcs-router>
<template data-wcs="if: isEditor">
  <my-editor></my-editor>   <!-- keeps its DOM across /editor → /help → /editor -->
</template>
```

What the exception costs: `focus="heading"` finds no heading in an empty route body and falls back to the browser-default reset (`announce=` still works — it reads `document.title`), and a view transition, if `<wcs-view-transition>` is on the page, wraps the state branch update rather than the route swap. `examples/router-spa` shows both: its About page is the default shape, its product pages are the exception.

**Coming back to a place in content kept this way.** The browser's Back restores the scroll position by itself. A link of your own back to the list (`navigateUrl = "/"`, a `<wcs-link to="/">`) is a push navigation, and the browser scrolls to the top **when the navigation has finished** — after your `$watch` on `routeName` ran, so a `scrollIntoView()` from there is undone. Navigate to the element instead: give the row an `id` and go to its fragment — `navigateUrl = "/#photo-" + id`, or `<wcs-link data-wcs="attr.to: backHref">`. The browser scrolls to that element once the navigation is done, and focus moves to it when it can take focus (a link, a button, an element with `tabindex`); `scroll-margin-top` keeps it clear of a sticky header. The element has to be in the document by then — a list that has its rows.

## Reference

### Router (wcs-router)

Define routes and layout slots inside a child template tag. A direct child template tag is required. Outputs according to definitions to the `<wcs-outlet>` **right after it** (see Outlet below). Multiple routers can coexist in the same document when each has a distinct `basename`.

| Attribute | Description |
|------|------|
| `basename` | When routing in a subfolder URL, specify the subfolder. Not required if you don’t run in a subfolder. The attribute does not change what relative URLs resolve against — `<wcs-fetch url="api/…">`, `<wcs-state src>`, the import map, the autoloader's `@components/` — so on a deep link they resolve under the page's URL. An app in a subfolder wants `<base href="/subfolder/">`, which also gives the router its basename. |
| `focus` | Opt-in focus policy applied after a committed navigation. `"heading"` focuses the first heading of the leaf route's content. See "Accessibility contract". |
| `announce` | Opt-in route announcement. `"title"` writes the commit-time `document.title` snapshot into the router-owned live region. See "Accessibility contract". |

#### State binding (wc-bindable)

`<wcs-router>` is the live-DOM element that exposes the whole navigation state over the wc-bindable protocol, so `@wcstack/state` (or any binding core) wires it with a single `data-wcs`:

```html
<wcs-router data-wcs="path: path; typedParams: routeParams; searchParams: query;
                      routeName: routeName; data: routeData;
                      navigateUrl: navigateUrl; replaceUrl: replaceUrl">
```

| Member | Direction | Description |
|------|------|------|
| `path` | output only | Current route path (basename already sliced), in the URL's form: percent-encoded as `location.pathname` is ([§3.6](#36-characters-and-percent-encoding)). Fires `wcs-router:path-changed`. |
| `params` | output only | Merged params of the matched route chain, as strings (`Record<string, string>`). Since 4.24.2 the values are percent-decoded ([§3.6](#36-characters-and-percent-encoding)). `{}` on a fallback match or before initialization. |
| `typedParams` | output only | The same params, type-converted (`:id(int)` → `number`). Shares `wcs-router:params-changed` with `params` (the event detail is `{ params, typedParams }`). |
| `searchParams` | output only | Current URL query as `Record<string, string>`. Duplicate keys (`?tag=a&tag=b`) are **last-wins** (`<wcs-link>` compares every value of a repeated key — see its active state); values are decoded by `URLSearchParams` (including `+` → space). `{}` when there is no query. Fires `wcs-router:search-changed`. |
| `routeName` | output only | `name` attribute of the deepest matched route. On a fallback match, the fallback route's `name` (so a 404 view can key off `routeName` too). `""` when unnamed or before initialization. Fires `wcs-router:route-name-changed`. |
| `data` | output only | Data the current navigation's guard functions loaded — a guard that returns an object instead of `true` (see [Loading data before a route commits](#loading-data-before-a-route-commits)). `null` when no guard returned data, including before initialization; a query-only (same-match) navigation keeps the previous value. Unlike the members above it is **not** frozen: it is the object your guard returned, passed through as-is. Fires `wcs-router:data-changed`. |
| `navigateUrl` | write surface (null-idle transient) | Write a target to push-navigate. `null` means idle; writing a string starts `navigate()`, and the property resets itself to `null` when the navigation finishes. `null` / `""` writes are no-ops. The target is a **route path** — the basename is added for you: write `/products/3`, not the `href` of a link (`/ja/products/3` under the basename `/ja` lands on `/ja/ja/products/3`). |
| `replaceUrl` | write surface (null-idle transient) | Identical contract to `navigateUrl`, but the navigation **replaces** the current history entry. |
| `leaveConfirm` | input (attribute `leave-confirm`) | While it is a non-empty string, a navigation to **another route** — a link, Back / Forward, `navigate()` — first asks `confirm(leaveConfirm)` and stays when it is declined. So does a navigation that **leaves the page** and the page may cancel — a link outside the router's `basename` (a language switch, with the locale in the basename) or to another site, a form submission — where the Navigation API is (elsewhere it gets the browser's prompt); when it is accepted, the browser does not ask again. Closing or reloading the page gets the browser's own prompt (`beforeunload`). The one switch covers both: to guard only what a reload loses but a route change keeps (uploads still running in a page-level element), leave `leaveConfirm` unset for them and add your own `beforeunload` listener in `$connectedCallback`. Bind it to unsaved changes: `data-wcs="leaveConfirm: discardPrompt"` with `get discardPrompt() { return this.dirty ? "Discard your changes?" : null; }`. A query-only navigation does not ask, nor does the redirect of a navigation already confirmed. A save handler may clear it and write `navigateUrl` in the same update: the router checks after that update. A Back / Forward the browser does not let a page cancel is not asked. `null` removes the attribute. Since 4.9, a boolean works too: `true` asks with a default message in English (`Leave this page? Changes you made may not be saved.`; bind a string to ask in the page's language) and `false` asks nothing — before, the router turned it into the text, and `leaveConfirm: dirty` asked `confirm("false")` on every navigation. |
| `leaveHold` | input (attribute `leave-hold`) | Since 4.32. While it is `true`, a navigation to **another route** — a link, Back / Forward, `navigate()` / `replace()`, `navigateUrl` / `replaceUrl` — is **held**: not made, its destination put in `leaving`, so the page can ask in its own dialog and answer with `proceed()` or `stay()` (React's `useBlocker`). Bind it to unsaved changes: `leaveHold: dirty`. It takes precedence over `leaveConfirm` for those navigations; a navigation that **leaves the page** (outside the basename, a reload, closing the tab) cannot wait for a page's dialog, and still gets `leaveConfirm` / the browser's prompt — set both. Not held: a query-only navigation, a navigation to the path already in the URL, the first route, the navigation `proceed()` makes and its guard's redirects. A save handler may clear it and write `navigateUrl` in the same update. Back / Forward the browser does not let a page cancel are taken back to the entry the page was on (the URL changes for a moment; the screen does not); in a browser without the Navigation API they are not held. See [A page's own "leave?" dialog](#a-pages-own-leave-dialog-leavehold). |
| `leaving` | output only | Since 4.32. The destination of the navigation `leaveHold` holds, in the form `navigate()` takes (the path under the basename, with its query and hash), or `null`. A second held navigation replaces it; a navigation to another route that goes through (one made after `leaveHold` turned `false`, or a Back / Forward in a browser without the Navigation API) drops it. Fires `wcs-router:leaving-changed`. |
| `basename` | input | Writes the `basename` attribute, which the router reads once, when it initializes: set it before then (a later write does not move the routing base, as with the attribute). Reading it returns the basename in effect (`""` before initialization). `null` removes the attribute; `undefined` restores the attribute the element started with. |

Commands `navigate(path)` and `replace(path)` (both async) are also declared, so they can be invoked through the command-token protocol — and, since 4.32, `proceed()` (async) and `stay()`, the answers to `leaving`: `proceed()` makes the held navigation as it was (a push, a replace, or a step through the history to that entry), `stay()` drops it. Neither does anything when nothing is held.

Output-only members are **read** when a binding attaches and streamed through their change events afterwards — the value is read, not awaited, so a binding that attaches after the router already resolved its first route misses nothing.

**Firing contract**: on a committed navigation the router commits *all* internal values first and only then fires events, in the order `data-changed` → `params-changed` → `route-name-changed` → `search-changed` → `path-changed`, each only when its value actually changed (`data` compares by identity — a guard returns a fresh object per navigation). Any listener that reads the element's properties sees the consistent post-navigation snapshot; `path` fires last and doubles as the "navigation finished" signal. The first four fire **before** the route's content is placed and `path` after it, so the bindings inside the new content read the new params and data from their first evaluation. With `<wcs-view-transition>` on the page the content is placed in the transition's update callback, a frame later, so `path` comes a frame after the other four: for that frame the state's `path` is still the page being left. Code that runs then for another reason — a response, a timer — and needs where the reader is now reads `routeName` / `params` / `searchParams` or `location`, not `path` (a 401 handled in that frame sent the reader back to the page being left after the login). A guard-rejected navigation updates nothing and fires nothing.

The exposed objects are **frozen snapshots** owned by the router: a new object per navigation, never mutated in place. Mutating them throws — copy into your own state instead. `data` is the one exception — it is owned by the guard that returned it, and the router neither copies nor freezes it.

**Choosing a write surface**:

- Pagination, tabs — the back button should step through them: `navigateUrl = "?page=2"`.
- Search boxes, filters — the history should not record every keystroke: `replaceUrl = "?q=" + …`, with `<wcs-debounce>` in front of high-frequency input.

Two things a search page with its query in the URL gets wrong without a word:

- **What the reader is typing, while the URL catches up.** With the box bound to the URL's query (`searchParams.q`) and `<wcs-debounce>` between the box and `replaceUrl`, the URL — and so the box — lags the keys: a settle writes the URL, the router commits it a moment later, and in between the box is written back with the older query, under the reader's fingers. Show what is typed while it is being typed: keep the box's own `draft` and a `typing` flag, set on `input` and cleared when the debounce has settled and the URL has what it settled on, and show the URL's query only when the flag is clear (so Back / Forward still fills the box). And write the URL only from a settle of something typed: the debounce settles once for the value it starts with too, and on a deep link (`/search?q=a&page=2`) that settle would write the query back over the URL — `?q=` or `?q=a`, without the `page`.
- **Announcing the result count.** Write the sentence ("12 books found") from the response of the request — the `<wcs-fetch>`'s response event, `eventToken.value: results` with `$on: { results(state, event) { … } }` ([which response `value` holds](../fetch/README.md#output-state-bindable-async-state)) — not from `value` and the current query in a getter: `value` keeps the previous response while the new query's request is in flight, so the region first said the new query with the previous total. Put the region outside the route content (see [Accessibility contract](#accessibility-contract)).

**Multiple routers**: `params` / `routeName` reflect each router's own match, but the page URL has a single query string — a query written through *any* router replaces the query for the whole page. Reads, however, are per-router: a router commits `searchParams` only when it processes a navigation under its own `basename`, so its value is "the query as of the last navigation this router processed".

#### A page's own "leave?" dialog (`leaveHold`)

Since 4.32. `leaveConfirm` asks with the browser's `confirm()`; `leaveHold` lets the page ask in its own dialog:

```html
<wcs-router data-wcs="leaveHold: dirty; leaving: leaving; leaveConfirm: dirty;
                      command.proceed: $command.leave; command.stay: $command.stay">…</wcs-router>

<template data-wcs="if: asking">
  <div role="dialog" aria-label="Unsaved changes">
    <p>Leave for <output data-wcs="textContent: leaving"></output>? Your changes will be lost.</p>
    <button data-wcs="onclick: keepEditing">Keep editing</button>
    <button data-wcs="onclick: discard">Discard and leave</button>
  </div>
</template>
```

```javascript
export default {
  $commandTokens: ["leave", "stay"],
  draft: "", saved: "", leaving: null,
  get dirty() { return this.draft !== this.saved; },
  get asking() { return this.leaving !== null; },
  keepEditing() { this.$command.stay.emit(); },
  discard() { this.draft = this.saved; this.$command.leave.emit(); },
};
```

- `leaveConfirm: dirty` beside it covers what no page can hold: a reload, closing the tab, a link out of the app.
- `proceed()` goes even if `leaveHold` is still `true` — the handler need not clear the draft first.
- A save that ends with `navigateUrl` is not held when the same update clears `dirty`: the router checks after that update.
- Up to 4.31 the page could only hold a route with its guards — the same guard on every other route, the links of the nav built by hand, Back undone with `history.go(1)` (docs/seam-apps.md, street-reports).

#### Query strings in navigation targets

`navigate()` / `replace()` / `navigateUrl` / `replaceUrl` / `<wcs-link to>` accept:

| Form | Meaning |
|------|------|
| `/path` | Path navigation. The current query is **not** carried over (assemble it from `searchParams` if you want to keep it). |
| `/path?k=v` | Path navigation with a query. |
| `?k=v` | Query-only navigation: the pathname keeps its current value. |
| `?` | Clears the query (pathname stays). |

`basename` joining and pathname normalization apply to the pathname only; query and hash are re-attached verbatim (the hash is passed through untouched — the router never routes on it). Queries never participate in route matching.

A query-only navigation lands on the same matched route (**same-match**): route guards do not re-run (guards protect route *entry*, and a query change is not an entry), the route content is not restamped, no view transition is requested, no announcement is made, and focus / scroll stay where they are (browser scroll restoration still applies when traversing history). Only `searchParams` — and the URL — change.

### Route (wcs-route)

Displays children when the route path matches. Match priority is static paths over parameters.

| Attribute | Description |
|------|------|
| `path` | For top-level routes, specify an absolute path starting with `/`. Otherwise, specify a relative path. For parameters, use `:paramName`. For catch-all, use `*`. Top-level routes cannot use relative paths. A route's parent is the `<wcs-route>` it is inside: elements and `<wcs-layout>` around it do not change that, and neither do the routes before it. |
| `index` | Inherits the upper path. |
| `fallback` | Displayed when no route matches the path. |
| `fullpath` | Path including parent routes (read-only). |
| `name` | Identifier. |
| `guard` | The full path to redirect to when the guard handler returns a falsy value (default `/`). A route with a `<wcs-guard-handler>` has a guard without it; a route whose handler is set from JS (`guardHandler`) needs it to enable guard handling. |

| Property | Description |
|------|------|
| `guardHandler` | Sets the guard decision function. |

> **Where are `params` / `typedParams`?** On `<wcs-router>` — see "State binding (wc-bindable)". After parsing, the route elements are detached controllers: they are not part of the live DOM, so they cannot be found with `querySelector` and cannot be bound with `data-wcs`. The router element is the observation surface for match results.

Guard decision function type:

```ts
(toPath: string, fromPath: string, context: IGuardContext) => GuardResult | Promise<GuardResult>

interface IGuardContext {          // frozen snapshot of the match being entered — the same
  params: Record<string, string>;  // vocabulary <wcs-router> exposes after the commit,
  typedParams: Record<string, any>;// readable *before* it
  searchParams: Record<string, string>;
  routeName: string;
}
```

| Return value | Effect |
|---|---|
| `true` | Enter the route. |
| an object | Enter the route **and** commit the object as `<wcs-router>.data` (a loader — see below). When several guards on the chain return objects they are shallow-merged parent → child. |
| a non-empty string | Cancel and redirect to that absolute path — a **dynamic** redirect target. It wins over the `guard` attribute. |
| `false` (or any other falsy value: `undefined`, `null`, `""`) | Cancel and redirect to the path in the `guard` attribute. |
| it throws, or its promise rejects | Since 5.0: as `false`, and what was thrown is reported with `console.error` (`[wcs/guard-failed]`). Up to 4.x the navigation failed: the URL had changed, and the page before stayed (a blank page on a direct load). |

A cancelled navigation commits nothing and fires nothing, whichever way it was cancelled.

#### GuardHandler (wcs-guard-handler)

Place as a child of `<wcs-route>` to declaratively define a guard decision function. Export the function as the `default export` from a `<script type="module">` — or, since 5.0, from a file named by `src`. The `<wcs-guard-handler>` element itself is removed from the DOM after parsing.

```html
<wcs-route path="/dashboard" guard="/login">
  <wcs-guard-handler>
    <script type="module">
      export default function(toPath, fromPath) {
        return document.cookie.includes('session=');
      }
    </script>
  </wcs-guard-handler>
  <dashboard-page></dashboard-page>
</wcs-route>
```

- **In a file** — since 5.0: `<wcs-guard-handler src="./guard.js"></wcs-guard-handler>`, with the function as the file's `default export`. `src` resolves against the document's base URL (`<base href>`, else the page), as `<wcs-state src>` does, and the file's own relative `import`s resolve against the file. With both, `src` is used. A file that cannot be loaded is reported with `console.error` and closes the route, as an inline guard does
- The handler enables guard handling by itself, and every navigation into the route waits for it — the first one included. The `guard` attribute is the redirect for a falsy result (default `/`)
- If the function returns `false`, navigation is cancelled and the user is redirected to the `guard` path; a non-empty string redirects there instead (e.g. `` return `/login?next=${encodeURIComponent(toPath)}` ``). `toPath` has no query string: rebuild it from the third argument's `searchParams` when the target needs it (`new URLSearchParams(searchParams)`)
- A redirect **replaces** the history entry of the cancelled navigation, so Back does not lead to the guarded URL (and straight back to the redirect). It is not logged — it is what the guard is for. Guards that keep redirecting each other are stopped after 10 redirects in a row, with an error naming the last one. A `navigate()` / `replace()` whose navigation is redirected rejects with an `AbortError`
- A navigation overtaken by another while its guard runs — a link clicked while a loader fetches — is dropped when the guard settles: whatever the guard returned, nothing is placed and nothing redirects. Since 4.11.2; up to 4.11.0 its route was shown too, under the other navigation's URL, and a refusing guard redirected after the reader had gone elsewhere
- The module is evaluated **once**; the function runs on every navigation. Read anything that changes — a session — inside the function, not at the module's top level
- A guard does not see the `<wcs-state>` tree, and on a page load the landing route's guard can run before `@wcstack/state` has loaded. Read what the session is kept in directly — `localStorage`, under the key a `<wcs-storage>` saves it to — which is also current in every tab. `<wcs-storage>` stores an object or an array as JSON, but a string as it is ([Auto JSON serialization](../storage/README.md#auto-json-serialization)): `JSON.parse(localStorage.getItem(key))` reads a saved session object, and throws on a saved token string — read that with `getItem` alone
- The function can return a `Promise` for async checks — the route is not committed until it settles
- The third argument carries the match being entered (`params` / `typedParams` / `searchParams` / `routeName`); `toPath` / `fromPath` are basename-sliced paths
- It guards the `<wcs-route>` it is inside, wherever it sits there — before or after the nested routes, or inside an element. A parent's guard runs for every navigation into its child routes too
- Outside any `<wcs-route>` it is reported with `console.error` (`[wcs/guard-handler-ignored]`). If it follows a route at the same level, it keeps guarding that route, as it did before 4.3 — move it inside. Otherwise it guards nothing
- If there is no `src` and no `<script type="module">` — a bundler that processes the HTML may have taken it out — the guard cannot run, and every navigation into the route is redirected to the `guard` path (default `/`), as when the script fails to load: reported with `console.error` (`[wcs/guard-handler-ignored]`). Up to 4.6 the route was shown unguarded — or, with a `guard` attribute, never shown — since 4.7 it is closed
- An inline script is evaluated from a `blob:` URL, against which a relative or root-relative `import` (`"./guards.js"`, `"/js/guards.js"`) does not resolve. To share code with the page, move the guard to a file (`src`, above), import a full URL inside the function — `const { check } = await import(new URL("/js/guards.js", location.href).href)` — or a name the page's import map gives (`{ "imports": { "@app/": "/js/" } }`, then `import { check } from "@app/guards.js"`). A guard whose import fails is reported with `console.error` and closes its route (every navigation into it is redirected); since 4.23 the report names the `blob:` base and these two ways — before, it pointed at the Content-Security-Policy
- On a page load, a guard that takes time (an `await import()`, a `fetch`) and then redirects places the route it redirects to after `@wcstack/state` has walked the page. Since 4.23 that route's content is bound like any other; up to 4.22 nothing bound it (its `data-wcs` did nothing, and a second later the console said `[wcs/inserted-unbound]`) — a guard that answered at once was not affected
- **Under a Content-Security-Policy**, an inline guard script is evaluated through a `blob:` URL, so it needs either the page's nonce on the `<script>` that loads router (the blob: import inherits it) or `script-src blob:`. (Router retries through a `data:` URL when the blob: import fails, so `script-src data:` would also pass — do not open it; it is the riskier source.) A guard in a file (`src`, since 5.0) needs neither: `script-src` has to allow the file only. See [docs/csp.md](../../docs/csp.md)
- **Under `require-trusted-types-for 'script'`**, `<wcs-layout>` expands its template through a Trusted Types policy named `wcstack`, so the CSP needs `trusted-types wcstack;` (or your own policy, injected as described in [docs/csp.md](../../docs/csp.md) section 7)

#### Loading data before a route commits

A guard is already the one asynchronous step that runs *before* the route content is swapped in. Return an **object** from it and the router commits that object as `<wcs-router>.data` together with the params — so the page never shows the new route with empty content, and a `<wcs-view-transition>` animates real content instead of a blank frame.

```html
<wcs-router data-wcs="data: routeData; typedParams: routeParams">
  <wcs-route path="/users/:id(int)" name="user" guard="/users">
    <wcs-guard-handler>
      <script type="module">
        export default async function (toPath, fromPath, { typedParams }) {
          const res = await fetch(`/api/users/${typedParams.id}`);
          if (res.status === 404) return "/users";          // dynamic redirect
          if (!res.ok) return false;                          // → guard="/users"
          return { user: await res.json() };                  // loaded: enter the route
        }
      </script>
    </wcs-guard-handler>
    <h1 data-wcs="textContent: routeData.user.name"></h1>
  </wcs-route>
</wcs-router>
```

- `data` is `null` on every navigation whose guards return no object, so a page can gate on it (`<template data-wcs="if: routeData">`).
- Nested routes: each guard may return an object; they are shallow-merged parent → child into one `data`.
- A query-only navigation (same-match) does not re-run guards and keeps `data`.
- The router does not cache. Navigating to the same route with other params loads again; keep anything you want to reuse in your own state.
- Under SSR the same rule as every guard applies: a route chain with a guard is not rendered on the server, so `data` is always produced on the client.

#### Typed Parameters

By specifying types for path parameters, you can perform value validation and automatic conversion.

**Syntax**: `:paramName(typeName)`

```html
<!-- Integer parameter -->
<wcs-route path="/users/:userId(int)">
  <user-detail></user-detail>
</wcs-route>

<!-- Complex parameters -->
<wcs-route path="/posts/:date(isoDate)/:slug(slug)">
  <post-detail></post-detail>
</wcs-route>
```

**Built-in Types**:

| Type Name | Description | Example | Converted Type |
|------|------|------|------|
| `int` | Integer | `123`, `-45` | `number` |
| `float` | Floating point number | `3.14`, `-2.5` | `number` |
| `bool` | Boolean | `true`, `false`, `0`, `1` | `boolean` |
| `uuid` | UUID v1-5 | `550e8400-e29b-41d4-a716-446655440000` | `string` |
| `slug` | Slug (lowercase alphanumeric and hyphens) | `my-post-title` | `string` |
| `isoDate` | ISO 8601 Date | `2024-01-23` | `Date` |
| `any` | Any string (default) | Any | `string` |

**Retrieving Values**:

The match result is exposed on the `<wcs-router>` element (the route elements themselves are detached controllers and cannot be queried from the live DOM):

```html
<!-- Declarative: bind the parsed result straight into state -->
<wcs-router data-wcs="typedParams: routeParams"></wcs-router>
```

```javascript
// Imperative: read from the router element
const router = document.querySelector('wcs-router');
console.log(router.params.userId);       // "123"
console.log(router.typedParams.userId);  // 123 (number)
```

**Behavior**:
- If the value does not match the type, the route will not match (it does not result in an error).
- If no type is specified, it is treated as `any` (same as previous behavior).
- Specifying an unknown type name also falls back to `any`.

### Layout (wcs-layout)

Loads a template, inserts children into `<slot>`, and writes to `<wcs-layout-outlet>`. Light DOM supported. External file supported.

The template needs a default `<slot>` (one without `name`) for what the layout holds outside its named slots — the routes nested in it and their pages. Without one they are not shown, and the outlet warns `[wcs/layout-slot-missing]` (`wcs-validate` reports it too). A `<wcs-outlet>` does not go in the template: no router uses it (`[wcs/router-outlet-misplaced]`); the nested routes fill the default slot.

With @wcstack/state, the outlet hands the elements it places — and with them the `data-wcs` / `{{ }}` inside elements of the layout template and of the route content in its slots — to state's binder once they are in the page (the template loads asynchronously), so both are bound on the very first navigation into the layout, not only on the landing route. Only elements are handed over: a `{{ }}` in text directly under the layout template (not inside an element) is not bound on a navigation — wrap it in an element, as for a route body (see "Where route content lives"). With `enable-shadow-root`, the template lives in the outlet's shadow root, which the page's state does not bind (the route content in the light DOM is bound). The outlet hands its content over the way the router hands over a route body, declaring the range (`bind(subtree, { range: true })`), so with **@wcstack/state 4.0** a `for:` / `if:` template at the top of the layout template renders as well — on the landing route and on navigation — and its rows or branch leave and come back with the route; @wcstack/state 3.x does not render it on a navigation (wrap it in an element there, as for a route body).

| Attribute | Description |
|------|------|
| `layout` | The id attribute of the template tag used as the template. |
| `src` | URL of an external template file. |
| `name` | Identifier passed to `wcs-layout-outlet`. |
| `enable-shadow-root` | Use Shadow DOM in `<wcs-layout-outlet>`. |
| `disable-shadow-root` | Use Light DOM in `<wcs-layout-outlet>`. |

### Outlet (wcs-outlet)

Displays a DOM tree according to the routing and layout settings. **Place it right after its `<wcs-router>`** (whitespace, text and comments may sit between them; another element may not), or leave it out and the router creates one there. A router uses only the element right after it: a `<wcs-outlet>` anywhere else — inside `<main>` while the router sits at the top of `<body>`, or inside the router — stays empty while the routes render right after the router. The router warns about such an outlet at runtime, and `wcs-validate` reports it, as `[wcs/router-outlet-misplaced]`. Why the rule is what it is: [docs/router-outlet-placement.md](../../docs/router-outlet-placement.md).

```html
<main>
  <wcs-router><template>…</template></wcs-router>
  <wcs-outlet></wcs-outlet>
  <aside>…</aside>
</main>
```

### LayoutOutlet (wcs-layout-outlet)

Displays a DOM tree into `<wcs-outlet>` according to the layout (`<wcs-layout>`) settings. Inherits the name attribute from `<wcs-layout>`. Use the name attribute to identify styling targets.

| Attribute | Description |
|------|------|
| `name` | The name attribute of `<wcs-layout>`. Use it to identify styling targets. |

#### Light DOM Limitations

When utilizing `disable-shadow-root` (Light DOM), slot replacement targets **only direct children** of `<wcs-layout>`. Elements with `slot` attributes inside `<wcs-route>` will not be placed in the slot.

```html
<!-- NG: <div slot="header"> is not a direct child of wcs-layout, so it doesn't go into the slot -->
<wcs-layout layout="main" disable-shadow-root>
  <wcs-route path="/page">
    <div slot="header">Header Content</div>
  </wcs-route>
</wcs-layout>

<!-- OK: Make the element with slot attribute a direct child of wcs-layout -->
<wcs-layout layout="main" disable-shadow-root>
  <div slot="header">Header Content</div>
  <wcs-route path="/page">
    <!-- Page content -->
  </wcs-route>
</wcs-layout>
```

In the case of `enable-shadow-root` (Shadow DOM), this limitation does not apply because the native `<slot>` function is used.

### Head (wcs-head)

Manages document `<head>` elements per route. Uses a stack-based system where the most recently connected Head is prioritized.

```html
<wcs-route path="/about">
  <wcs-head>
    <title>About Us</title>
    <meta name="description" content="About our company">
  </wcs-head>
  <about-page></about-page>
</wcs-route>
```

**Supported elements**: `<title>`, `<meta>`, `<link>`, `<base>`, `<script>`, `<style>`

**Behavior**:
- Captures the initial `<head>` state on first connection
- When multiple `<wcs-head>` elements are active, the last connected one takes priority
- When all `<wcs-head>` elements disconnect, the initial state is restored
- Elements are identified by key (e.g., `<meta>` by `name`/`property`/`http-equiv`, `<link>` by `rel`/`href`)

### Link (wcs-link)

Link. Converted to an `<a>`, and the route path in the `to` attribute is converted to a URL. When the link path matches the current URL, the `active` CSS class is automatically added to the generated `<a>` element.

| Attribute | Description |
|------|------|
| `to` | Destination path or URL. Paths starting with `/` are treated as internal paths (basename is prepended to the pathname; a `?query` / `#hash` suffix is kept as-is). A value starting with `?` is a **query-only** link: the href is assembled as "current pathname + that query" and tracks location changes. Other values are treated as external URLs. While `to` is empty — bound with `attr.to:` and not written yet, as when the router loads before state — the `<a>` has no `href` and is never active; it takes the `to` when it arrives. |
| `match` | `exact` (default) or `prefix`. With `prefix` the link is also active on the paths under it — a side navigation's "Products" on `/products/3` — with `aria-current="true"` there (`"page"` on the path itself). A link to a path under it is marked as well: on `/products/new`, a `prefix` "Products" and a "New product" are both active, with `aria-current="true"` and `"page"`; to show one mark, style `[aria-current="page"]`. Since 4.10.1, a `prefix` link with a query is also active (`"true"`) where the URL's query has the link's parameters and more. |
| `query-keys` | Since 4.12. The query keys the link compares, separated by spaces or commas. The link is also active, with `aria-current="true"`, where the URL's query has the same values for these keys, whatever else it has; a key on neither side counts as equal (`aria-current="page"` still needs the whole query to equal `to`'s). For tabs over a paged list, `to="/notices?" query-keys="cat"` ("All") and `to="/notices?cat=event" query-keys="cat"` are each current on every page of their category (`?page=2`, `?cat=event&page=2`), one tab at a time; without it, "All" is current on page 1 only, and with `match="prefix"` on every category. A `to` without a query is compared by the keys too. With `match="prefix"`, the keys are compared on the paths under it as well. |
| `current` | Since 4.30. The `aria-current` value the anchor gets wherever the link is active — `page`, `step`, `location`, `date`, `time` or `true`. Without it the rule above holds: `page` on the path itself, `true` under it (`match="prefix"`) or through `query-keys`. `<wcs-link to="/reports" match="prefix" current="page">` makes a list's link the current page on `/reports/12` too — a navigation whose items are sections, not pages. A bound `aria-current` does not reach the anchor (the element sets it): this attribute is the way to choose the value, and it may be bound (`attr.current:`). |

**Active state**: The generated `<a>` receives the `active` class when its path matches the current location, and `aria-current="page"` alongside it — the same fact, expressed in ARIA, so screen readers announce the current page in navigation. A `to` without a query compares the **pathname only** — the page's query does not matter, so `to="/products"` stays active on `/products?page=2`. Since 4.10, a `to` with a query compares the query too: `to="?q=a&page=2"` ("Next page") is not the current page on `/search?q=a`, and is on `/search?q=a&page=2`. Since 4.10.1, it is the current page only when the URL's query equals `to`'s — the same parameters with the same values, in any order: a page-1 link that leaves `page` out (`to="?q=a"`, the clean URL of a new search) is not the current page on `/search?q=a&page=2`. 4.10.0 allowed parameters the link does not name, so that link was the current page on every page. A repeated key (`?tag=a&tag=b`) needs the same set of values, in any order, and values are compared decoded (`+` and `%20` are the same). The router's `searchParams` reads a repeated key another way — the last value, `{ tag: "b" }` — so on `?tag=a&tag=b` a link to `?tag=b` is not current while `searchParams.tag` is `"b"`: where state reads a key through `searchParams`, give it one value in the links too. With `match="prefix"`, a link with a query is also active, with `aria-current="true"`, where the URL's query has its parameters and more — a facet link `to="?type=book"` on `?type=book&sort=-year` — as it is on the paths under it (with its parameters there too). Up to 4.9 the query was ignored on both sides, so every pagination link on a page was its "current page" and a screen reader read "Next page, current page". Since 4.11, a `to` that ends with `?` — an explicit, empty query — is a `to` with a query, and that query is empty: `to="/notices?"` is the current page only where the URL has no query. An "All" tab beside category tabs (`to="/notices?cat=event"`) is then not marked on `/notices?cat=event`, as a bare `to="/notices"` is, and one tab at a time is current. The `?` is left out of the `href` (`href="/notices"`), as it is when the router navigates. With `match="prefix"` it is active on any query of its path and on the paths under it, with `aria-current="true"` (`"page"` on its path without a query). `to="?"`, the query-only link that clears the query, follows the same rule. Up to 4.10 both compared the pathname only, as a `to` without `?` still does. Tracking is updated on navigation events (`currententrychange`, `wcs:navigate`, `popstate`), query-only navigations included.

```css
/* Style active links */
a.active { font-weight: bold; color: blue; }
```

**Attribute forwarding**: when the `<a>` is generated, all `aria-*` attributes plus seven fixed names (`title`, `rel`, `target`, `download`, `hreflang`, `lang`, `dir`) are copied from the host to the anchor (`lang` / `dir` matter to screen readers — they set the announcement language and direction of the link text). `to`, `style`, and `class` are never forwarded (the host is `display:none`, and `class` carries the `active` contract). After connection, only the seven fixed names keep tracking changes; **an `aria-*` value is copied once, when the anchor is created**, and a later change never reaches the anchor. With a `data-wcs` binding (`<wcs-link data-wcs="attr.aria-label: ...">`) it depends on when the value is written: a `<wcs-link>` in a `for:` row or an `if:` branch is bound before it is connected, so its first value is on the host when the anchor is created and is copied — but a later change of that value is not; a `<wcs-link>` in the page markup may have its anchor before state binds it, and then the value never arrives. Write `aria-*` that does not change as static attributes, and give a link a name that changes through its content: the host's children are moved into the anchor, so a bound `<span data-wcs="textContent: …">` inside `<wcs-link>` keeps updating.

**In a list**, the row's own path is the destination:

```html
<template data-wcs="for: recipes">
  <wcs-link data-wcs="to: .detailUrl"><span data-wcs="textContent: .name"></span></wcs-link>
</template>
<!-- state: get "recipes.*.detailUrl"() { return `/recipes/${this["recipes.*.id"]}`; } -->
```

The attribute is `to`, not `href`: a link given only `href` — `href="/x"`, `data-wcs="href: .detailUrl"` — makes an `<a>` with no `href`, and a click does nothing. Since 5.0 the router warns once (`[wcs/link-href]`), and the lint reports it.

**`to` as a property** (since 4.24): `to` is also a property that writes the attribute, so `data-wcs="to: .href"` works as `attr.to: .href` does (`null` removes the attribute). Up to 4.23 a binding that wrote the property left the `<a>` with no `href`, and nothing said so.

**Handlers go inside the link, not on it.** `<wcs-link>` itself is `display: none`, and the click happens on the `<a>` it generates beside itself: an `on*:` binding on the host (`<wcs-link data-wcs="attr.to: .href; onclick: opened">`) never runs, with no message at run time (`@wcstack/lint` reports it: `wcs/link-handler`). Bind the handler on an element inside the link — its children move into the `<a>` — or on one around it. In a `for:` row, a button beside a `<wcs-link>` (the ★ on a card that is a link) keeps its own handler; up to `@wcstack/state` 4.23 that button's `onclick:` did not run — or the next button's did.

**Plain `<a>` note**: in browsers with the Navigation API, a plain `<a href="/about">` under the basename also becomes an SPA navigation (the router intercepts it). This does not hold in fallback browsers, where only `<wcs-link>`'s click handler provides SPA navigation — so `<wcs-link>` remains the recommendation. Since 4.10, a plain `<a href="#main">` (a bare fragment) is never a route change: it moves within the current page, on both paths — see [In-page links](#in-page-links-skip-links).

**Reload note**: since 4.7, a reload the page asks for — `location.reload()`, `history.go(0)`, `navigation.reload()` — reloads the document, and with `leaveConfirm` set it gets the browser's own prompt. Up to 4.6 the router took it as a route change in the same document, so an "update available — reload" button or a service worker's update flow did nothing. Besides that and a form that posts (next), every navigation under the basename, `location.replace(location.href)` included, stays an SPA navigation.

**Form note**: since 4.35, a form that posts — `<form method="post">` — is sent to the server, also when its `action` is under the basename. The router does not take that navigation: the document the server answers with replaces the page, and with `leaveConfirm` set the router asks first. Up to 4.34, in a browser with the Navigation API, the router took a POST under its basename as a route change: nothing was sent, the fields were dropped, the URL became the `action`, and the route for that path (or the fallback) was drawn — while a browser without the Navigation API sent it, so the two differed. A `method="get"` form is a navigation to a URL, so under the basename it stays an SPA navigation (its fields become the query). To handle a form in the page, prevent its submission (`@wcstack/state`'s `onsubmit:`) and send it with `<wcs-fetch>`.

## Auto-Binding (`data-bind`)

Two mechanisms deliver route params, with different destinations:

| You want params… | Use |
|------|------|
| …in state (reactive rendering, derived values) | Bind `typedParams` / `params` on `<wcs-router>` — see "State binding (wc-bindable)" |
| …directly on elements inside the route (pages without state, generic components) | `data-bind` below |

Elements with the `data-bind` attribute automatically receive matched route parameters. Four binding modes are available:

| `data-bind` value | Target | Description |
|------|------|------|
| `"props"` | `element.props` | Merges params into the `props` property |
| `"states"` | `element.states` | Merges params into the `states` property |
| `"attr"` | HTML attributes | Sets params as HTML attributes via `setAttribute()` |
| `""` (empty) | Direct properties | Sets params directly on the element (e.g., `element.id = value`) |

```html
<wcs-route path="/users/:userId(int)">
  <!-- element.props = { userId: 123 } -->
  <user-detail data-bind="props"></user-detail>

  <!-- element.setAttribute("userId", 123) -->
  <div data-bind="attr"></div>
</wcs-route>
```

For elements that are already defined (built-in elements and custom elements defined before the route renders), parameters are assigned before `connectedCallback` fires. For custom elements that are not yet defined, assignment is deferred until `customElements.whenDefined()` resolves — that happens *after* the upgrade, so the `connectedCallback` run by the upgrade does not see the parameters yet. Read them in the `props` / `states` / attribute setter (or in `attributeChangedCallback`) instead, or make sure the element is defined before the route is rendered (e.g. load its script before `@wcstack/router`). A navigation that changes only a parameter (`/users/1` → `/users/2`) takes the route's content out and puts it back in place, so `connectedCallback` runs again — once, in a nested route too — and sees the new parameters.

## Configuration

Initialize the router with optional configuration via `bootstrapRouter()`:

```javascript
import { bootstrapRouter } from '@wcstack/router';

bootstrapRouter({
  // Custom tag names (all optional)
  tagNames: {
    router: 'wcs-router',       // default
    route: 'wcs-route',         // default
    outlet: 'wcs-outlet',       // default
    layout: 'wcs-layout',       // default
    layoutOutlet: 'wcs-layout-outlet', // default
    link: 'wcs-link',           // default
    head: 'wcs-head'            // default
  },
  // Use Shadow DOM for outlets (default: false)
  enableShadowRoot: false,
  // File extensions stripped from basename (default: [".html"])
  basenameFileExtensions: [".html"]
});
```

`bootstrapRouter()` throws on an option it does not have, on a value whose type differs from the option's default (`null`, or an array where an object is expected, included), and on a `tagNames` key it does not define or a tag name that is not a string. It checks every option before applying any, so nothing is applied when it throws. An option whose value is `undefined` is skipped.

## Route transition animations

Route swaps are a plain `removeChild` / `insertBefore` pair, so the outgoing view cannot animate out on its own. Adding [`@wcstack/view-transition`](https://github.com/wcstack/wcstack/tree/main/packages/view-transition) to the page makes the swap run inside a View Transition, which you then style in CSS:

```html
<script type="module" src="https://esm.run/@wcstack/view-transition/auto"></script>
<wcs-view-transition for="router"></wcs-view-transition>

<style>
  ::view-transition-old(root) { animation: fade-out 0.2s both; }
  ::view-transition-new(root) { animation: fade-in 0.2s both; }
</style>
```

The router runs its guards first and hands only the hide/show pair to the transition, so a guard that awaits does not hold the transition open. The first route application — the one that paints the page on load — is always synchronous: there is no previous route to animate against, and an entrance is `@starting-style`'s job. Without the tag nothing changes at all; the swap stays synchronous. See [docs/view-transition-design.md](https://github.com/wcstack/wcstack/blob/main/docs/view-transition-design.md) §7.1.

## Server-side rendering (SSR)

`<wcs-router enable-ssr>` opts the router into [`@wcstack/server`](https://github.com/wcstack/wcstack/tree/main/packages/server)'s SSR: `renderToString({ url })` renders the initial route of the request URL on the server, and the client-side router **adopts** the server-rendered DOM on boot instead of re-rendering it — state bindings hydrated on those nodes stay live. Without the attribute the router never initializes on the server and the page renders client-side as usual (partial CSR).

- If the server output does not verify against the current URL and route definitions, the client silently falls back to normal client-side rendering.
- Guarded routes are never rendered on the server — a guard is an authorization point and runs client-side; the outlet is served empty.
- Routes using `<wcs-layout>` are rendered on the server but not adopted: the client renders the route again, so the server's nodes are replaced — what a reader typed into them before the client loaded is lost.
- A layout's file (`<wcs-layout src>`) is read once per render, since 4.36, and the server waits for it. A file that cannot be loaded leaves the outlet empty. A template in the page (`layout="id"`) needs no request.
- `<wcs-link>` renders its anchor on the server (with `active` / `aria-current`) and adopts it on the client — in a `for:` row or an `if:` branch too.
- `<wcs-head>` keeps its children on the server (the output is the body only, so the server's `<head>` is not in it): the client applies them to `document.head` when it adopts the route. Write the `<title>` and description a crawler should see in the HTML you wrap the output in.

Since 5.2 (not released yet), [`@wcstack/server-lite`](https://github.com/wcstack/wcstack/tree/main/packages/server-lite) draws the same without a DOM, with `routerElements` from `@wcstack/router/server-lite`. It refuses `<wcs-layout src>`, a layout in a shadow root, and a second router.

See the `@wcstack/server` README for the server-side setup and [docs/ssr-router-design.md](https://github.com/wcstack/wcstack/blob/main/docs/ssr-router-design.md) (ja) for the design.

## Accessibility contract

The router delegates scroll and focus handling to the browser wherever the platform already does the right thing.

**Navigation API path** (Chromium and other supporting browsers): the router calls `event.intercept()` with the spec defaults written out explicitly — `scroll: "after-transition"` and `focusReset: "after-transition"`:

- a push navigation scrolls to the top; a traverse (back/forward) restores the previous scroll position;
- after the transition, focus moves to the first `[autofocus]` element of the new content, or to `<body>` when there is none.

These are the specification defaults; writing them out records the delegation as intent. Changing either to `"manual"` is a change to this contract, not a refactor.

**Fallback path** (browsers without the Navigation API): navigation runs through `history.pushState` plus a `popstate` listener. After a committed push navigation the router scrolls to the top, matching the Navigation API default; a navigation rejected by a route guard does not scroll. Back/forward scroll restoration is the browser's `history.scrollRestoration` (default `auto`), so the router never scrolls on `popstate`.

**Opt-in policies** — `<wcs-router focus="heading" announce="title">`. Both default to off; with no attribute, the browser behavior above is all there is. Both run right after a committed navigation, never on the first route application (page load belongs to the browser), and never on a guard-rejected navigation.

- `focus="heading"`: moves focus to the first **visible** `h1`–`h6` of the **leaf** route's inserted content, adding `tabindex="-1"` when the heading has none (hidden headings — `hidden`, `display:none` — are skipped, since focusing them is a no-op). While set, the router passes `focusReset: "manual"` on the Navigation API path so the browser's reset does not double-handle. If the new content has no visible heading, the router reproduces the spec-default reset itself: focus moves to the first `[autofocus]` element, or to `<body>` when there is none — the previously focused element (say, a persistent nav link) would otherwise keep focus on the old screen. Still: give every route a heading when you opt in, and put it near the top of the route content — focusing a heading scrolls it into view, but the scroll-to-top that follows a push navigation wins, so a heading far down the page ends up focused off-screen. Only the exact value `"heading"` activates the policy; an empty or unknown value falls back to the browser default.
- `announce="title"`: writes the commit-time `document.title` snapshot into a router-owned live region (`role="status"`, visually clipped, direct child of `<wcs-router>`, one per router). Known limits: a bound title (`<title data-wcs>`) may still be stale at commit, a title change outside navigation is not re-announced, and navigating between routes that share the same title may not be re-announced by some screen reader / browser combinations (the live region text does not change).

See [docs/a11y-design.md](https://github.com/wcstack/wcstack/blob/main/docs/a11y-design.md) §3 for the design record.

### In-page links (skip links)

Since 4.10, a link whose `href` as written is a bare fragment — a skip link, `<a href="#main">`, and `href="#"` for the top of the page — moves within the current page, and is never a route change:

```html
<head><base href="/"></head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <wcs-router>
    <template>
      <wcs-route path="/search"><main id="main">…</main></wcs-route>
      …
    </template>
  </wcs-router>
```

- The URL becomes the current path and query plus that hash (`/search?q=a#main`), with a history entry as any fragment link makes (the same fragment again replaces it). The browser scrolls to the target — the element with that `id`, or an `<a name>` — and the router moves focus to it, adding `tabindex="-1"` when it does not take focus itself, as `focus="heading"` does. `#` and `#top` scroll to the top and leave focus where it is.
- Nothing about the route changes: no guard runs, nothing is rendered again, `leaveConfirm` does not ask. Back / Forward between the two entries are fragment navigations as well — the route stays and the browser restores the scroll position.
- Why: under `<base href="/">`, which every SPA has, `#main` resolves to `/#main`. Up to 4.9 a skip link on `/search?q=a` therefore took the reader to the home route (under `<base href="/ja/">`, to `/ja/`).
- It works on both paths. With the Navigation API the router reads the link from the `navigate` event (`sourceElement`, which current Chromium, Firefox and Safari give); without it, or where the event has no `sourceElement`, it listens for the click on `window`, after the page's own listeners — a click the page cancelled is left alone.
- Unchanged: a click with a modifier (Ctrl / ⌘ / Shift / Alt) or the middle button, a link with a `target` other than `_self` or with `download`, a link to another page's fragment (`/faq#x`, `?q=b#x`), and a page outside every router's `basename`.

### What the router leaves to the page

- **A message meant to be heard after a navigation does not belong in the route content.** The route content is inserted together with its text, so a `role="status"` / `aria-live` region in it arrives with its message already there, and a screen reader announces changes to a region it already knows: the message is never read. With `<wcs-view-transition>`, even a region filled from a response after the route was placed can be inserted with its text (the swap runs inside the transition). Keep one region for the page, outside the router and its `<wcs-outlet>`; empty it when a navigation commits (a `$watch` on the router's `path`), and write the new page's sentence after that, when the page has it. For the page title, `announce="title"` does this already, in the router's own region.

  ```html
  <wcs-router data-wcs="path: route"><template>…</template></wcs-router>
  <wcs-outlet></wcs-outlet>
  <p class="visually-hidden" role="status" data-wcs="textContent: status"></p>
  ```

  ```js
  $eventTokens: ["results"],
  $watch: {
    route() { this.status = ""; },              // a navigation empties it…
  },
  $on: {
    results(state, event) {                     // …and the new page writes when it has something to say
      state.status = `${event.detail.value.length} books found`;
    },
  },
  ```

- **Focus after a dialog closes.** A modal `<dialog>` gives focus back to the element that opened it when it closes. When that element is gone — the dialog deleted the row whose button opened it — focus falls to `<body>`, and a keyboard or screen-reader user starts again from the top of the page. Move it yourself after such a removal, to the list or its heading: `<h2 tabindex="-1" data-wcs="command.focus: $command.focusList">` and `this.$command.focusList.emit()` once the row is gone (a native element's `command.` methods come with the `native-commands` add-on, in the full entries).

## Path Specification (Router / Route / Link)

### Terminology

* **URL Pathname**: `location.pathname` (e.g. `/app/products/42`)
* **basename**: The app mount path (e.g. `/app`)
* **internalPath**: The routing path inside the app after removing basename (e.g. `/products/42`)

---

## 1) basename specification

### 1.1 basename resolution order

1. The `basename` attribute on `<wcs-router basename="/app">`
2. If `<base href="/app/">` exists, derive from `new URL(document.baseURI).pathname`
3. If neither exists, the basename is the **empty string** `""`, whatever URL the page was opened at: the app's root is the origin's root, and a deep link (`/products/3`) is routed as it is. Since 5.0. Up to 4.x it was derived from `location.pathname`: a direct load of `/products/3` made `/products/3` the basename, showed the root route and resolved links under it (the router warned `[wcs/base-href-missing]`)

An app in a subfolder names the folder: `<base href="/app/">`, or the attribute. An app at the root needs neither for its routes — but a page's **relative URLs** (`<wcs-state src="state.js">`, `<wcs-fetch url="api/…">`, an image, the import map) resolve under the URL it was opened at, so on a deep link they miss: write `<base href="/">`, or root-absolute URLs.

### 1.2 basename normalization (important)

basename is always normalized as follows:

* Add leading `/` (except empty string)
* Collapse multiple slashes into one
* Remove trailing `/` (except `/` itself, which is treated as empty)
* Treat `.../index.html` or `.../*.html` as files and remove them
* If the result is `/`, basename becomes `""`

Examples:

* `"/"` → `""`
* `"/app/"` → `"/app"`
* `"/app/index.html"` → `"/app"`

### 1.3 basename and direct links

* If basename is `""`, every path of the origin is the app's, and `/index.html` is its root. An app in a subfolder that names no basename has no route for its first URL: its `fallback` route shows, or without one the error `No route matched for path: /app`, which says that the basename is empty. Since 5.0; up to 4.x an empty basename with no `<base>`, opened at another path than `/`, was an error by itself
* If basename is `"/app"`:

	* `"/app"` and `"/app/"` are **the same** (app root)
	* `"/app"` matches only `"/app"` or `"/app/..."` (does not match `"/appX"`)

### 1.4 basename as the locale segment (multilingual sites)

For a site served at `/en/…` and `/ja/…`, put the locale **in the basename**,
not in a route pattern. Write `<base href="/ja/">` from a synchronous `<head>`
script once the locale is known, and the router picks it up through resolution
order 1.2.

This is not a stylistic preference — a `/:lang` route parameter breaks the
language switch:

> `<wcs-router>` hands **every** same-origin navigation under its basename to
> `intercept()`, plain `<a>` clicks included. With the locale inside the
> basename, a link to another language is handled client-side: the page never
> reloads, so anything the app loaded per-locale (a dictionary module, `Intl`
> formatters) is never re-evaluated and **the language silently does not
> change** — no error, nothing visibly broken.

With basename `/ja`, a link to `/en/orders` falls outside `_isOwnPath`, the
router declines to intercept, and the browser performs a real navigation. The
"just a link" language switch works *because* of the basename.

It also leaves the page, so with `leaveConfirm` set it asks first — and the page
cannot tell whether the reader accepted: a click listener runs before the
question, and a declined switch stays on the page in the old language. Record
the chosen language on the next page, not on the click: mark it in
`sessionStorage` on click, and let the next page's head script commit it (to
`localStorage`) when the URL carries that language, and drop the mark otherwise.

Two consequences worth having:

* **Route patterns carry no locale** — `path="/"`, `path="/about"`. In-app links
  stay locale-free too (`<wcs-link to="/about">` prepends the basename).
* **Every URL on the page must be absolute**, since `<base>` now changes what
  relative URLs resolve against. A link to a bare fragment (`href="#main"`) is
  the exception since 4.10: the router keeps it on the current page
  ([In-page links](#in-page-links-skip-links)). Inline-SVG fragment references
  (`url(#gradient)`, `clip-path`) are not links, and still resolve against the base.

Repairing a URL that carries no locale, or an unknown one, belongs in that same
head script (`location.replace`) rather than a route guard: a guard's redirect
target is the static `guard="…"` attribute, so it cannot preserve the rest of
the path. Doing it before the DOM is parsed also wastes no render and no fetch.

See [`examples/router-i18n`](../../examples/router-i18n/) for the whole shape,
and [docs/i18n-design.md](../../docs/i18n-design.md) for why the dictionary is
an ES module rather than reactive state.

---

## 2) internalPath specification

### 2.1 internalPath normalization

internalPath is always treated as an **absolute path**.

* Add leading `/`
* Collapse multiple slashes
* Remove trailing `/` (except root `/`)
* If empty, become `/`
* In Router normalization, remove trailing `*.html` when present

Examples:

* `""` → `/`
* `"products"` → `/products`
* `"/products/"` → `/products`
* `"///a//b/"` → `/a/b`

### 2.2 Get internalPath from URL

Obtain `internalPath` by matching `URL Pathname` with `basename`.

* If `pathname === basename`, then `internalPath = "/"`
* If `pathname` starts with `basename + "/"`, then `internalPath = pathname.slice(basename.length)`
* Otherwise `internalPath = pathname`
* If the slice result is `""`, then `internalPath = "/"`

Examples (basename=`/app`):

* pathname=`/app` → internalPath=`/`
* pathname=`/app/` → internalPath=`/`
* pathname=`/app/products/42` → internalPath=`/products/42`

---

## 3) `<wcs-route path="...">` specification

### 3.1 path notation

`path` follows **internalPath rules**.

* Root (top-level) is `"/"`
* Child routes allow **relative** paths (recommended)

	* Example: parent `/products`, child `":id"` → `/products/:id`

> In implementation, paths are converted to absolute during parsing.

### 3.2 Matching rules

* **Exact match** by segment
* Parameter `:id` matches a single segment
* Catch-all `*` matches the remaining path (accessible via `params['*']`)

### 3.3 Priority (longest match definition)

If multiple candidates exist, pick the higher priority:

1. **More segments**
2. If same, **more static segments** (`"users"` > `":id"` > `"*"`)
3. If still same, **definition order**

> Catch-all `*` has the lowest priority, so more specific routes always take precedence.

Example:

* `/admin/users/:id` (static2 + param1)
* `/admin/users/profile` (static3)
	→ latter wins

### 3.4 Trailing slash

* Matching is done after internal normalization, so

	* `/products` and `/products/` are treated the same (either URL is OK)

### 3.5 Catch-all (`*`)

Specify `*` at the end of a path to match the entire remaining path.

```html
<wcs-route path="/admin/profile"></wcs-route>  <!-- Priority -->
<wcs-route path="/admin/*"></wcs-route>        <!-- Fallback for /admin/xxx -->
<wcs-route path="/*"></wcs-route>              <!-- Last resort -->
```

| Path | Match | Reason |
|------|-------|--------|
| `/admin/profile` | `/admin/profile` | More segments |
| `/admin/setting` | `/admin/*` | `*` matches `setting` |
| `/admin/a/b/c` | `/admin/*` | `*` matches `a/b/c` |
| `/other` | `/*` | Top-level catch-all |

The matched remaining path is accessible via `params['*']`.

### 3.6 Characters and percent-encoding

Since 4.24.2:

* **A static segment is the characters as written.** `path="/v1.0"` matches `/v1.0` and nothing else; `.`, `+`, `(`, `[`, `|`, `?` and the like have no special meaning. Up to 4.24.1 a static segment was compiled as a regular expression as written: `/v1.0` also matched `/v1x0`, and `path="/c++"` threw a `SyntaxError` that stopped the whole router.
* **The URL's segments are percent-decoded before they are compared.** The browser writes `/café` as `/caf%C3%A9` in `location.pathname`. `path="/café"` matches it, and so does `path="/caf%C3%A9"`. Up to 4.24.1 a route with a character outside ASCII, or a space, matched no URL, and a `<wcs-link>` to such a path was never the current page.
* **`params` holds the decoded strings.** At `/users/%E2%82%AC`, `path="/users/:id"` gives `params.id === "€"` (it was `"%E2%82%AC"`). Do not decode a param again: `decodeURIComponent("100%")` throws.
	* The path is split into segments first and each is decoded after, so an encoded slash stays inside the value: `/users/a%2Fb` gives `id: "a/b"`.
	* `params['*']` is the remaining segments, each decoded, joined with `/`.
	* A typed param (`:id(int)`) is checked against the decoded value.
	* A segment whose escapes are not valid UTF-8 (`%E0%A4%A`) is passed as it is.
* **`path` stays in the URL's form** — the router's `path` output, and the `toPath` / `fromPath` a guard receives: `/users/%E2%82%AC`, whichever way the page got there (a load, a link, `navigate()`, with or without the Navigation API), so it can be given back to `navigate()`. Up to 4.24.1, without the Navigation API, `navigate("/users/€")` left `path` as it was written.
* `navigate()` / `replace()`, `<wcs-link to>` and the `basename` attribute take a path written either way: `"/users/€"` or `"/users/%E2%82%AC"`.

---

## 4) `<wcs-link to="...">` specification

### 4.1 When `to` starts with `/`

`to` is treated as **internalPath**.

* The actual `href` is created by joining `basename + internalPath`
* Join: `"/app" + "/products"` → `"/app/products"` (no `//`)

### 4.2 When `to` does not start with `/`

Treated as an external URL (`new URL(to)` is expected to succeed).

* Example: `https://example.com/`

---

## 5) “Drop HTML files” is limited

Dropping `.html` only applies when the pathname **actually looks like a file**.

* `"/app/index.html"` → `"/app"` (OK)
* `"/products"` → `"/"` is **NG** (do not drop segments)
