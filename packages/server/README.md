# @wcstack/server

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

**What if Web Components rendered on the server?**

Imagine a future where your `<wcs-state>` templates are fully rendered before they reach the browser — data is fetched, bindings are resolved, lists are expanded, conditionals are evaluated. The user sees content instantly, and the client picks up exactly where the server left off.

That's what `@wcstack/server` explores. It runs your existing `@wcstack/state` templates through happy-dom, produces fully-rendered HTML with embedded hydration data, and lets the client resume reactivity with zero flicker. No special template syntax, no server-specific markup — just the same HTML you already write.

## Features

### Basic Features
- **Full Template Rendering**: Runs `@wcstack/state` bindings server-side — text, attributes, `for` loops, `if`/`elseif`/`else` conditionals, filters, and mustache `{{ }}` syntax.
- **Automatic Hydration Data**: Generates `<wcs-ssr>` elements containing the state's data and the page-level templates, and marks rows, branches and text bindings with comments, for seamless client-side hydration.
- **Async Data Fetching**: Supports `$connectedCallback` with `fetch()` — the server waits for `$connectedCallback` and the elements that report readiness before it serializes, and — since 4.3 — for a request a binding started (see [Server Communication with wcs-fetch](#server-communication-with-wcs-fetch)).
- **RenderCore**: A headless, event-driven rendering class that follows the `wc-bindable` protocol for observable `html` / `loading` / `error` state.
- **Zero Browser Dependencies**: Runs in Node.js. Its runtime dependencies are a DOM — happy-dom, and since 5.1 a faster fork of it: [The DOM Library](#the-dom-library) — since 4.35, acorn (it reads a state's module: [Long-lived processes](#rendertostringhtml-string-options-renderoptions-promisestring)), and parse5, which only [`renderer: "auto"`](#rendering-without-a-dom) loads. Since 4.35, in Bun and Deno as well — up to 4.34 a `<wcs-state src>` shared one state object across every render on Bun, a relative `fetch()` during a render failed on Bun and Deno, and most inline states failed to initialize on Bun (#850). Since 4.35, in Cloudflare Workers too — see [Cloudflare Workers](#cloudflare-workers).

### Unique Features
- **Drop-in SSR**: No changes to your client-side templates. Add `enable-ssr` to `<wcs-state>` and render with `renderToString()`.
- **Template Fragment Preservation**: Page-level `for`/`if` templates are kept in `<wcs-ssr>` under the ids their anchor comments name, so the client can put them back and keep rendering from them.
- **Form Values in the Markup**: An input's `value` / `checked`, the options a select has selected and a textarea's text are written into the HTML, so the page shows them before the client binds it. Other DOM properties (e.g., `innerHTML`) are in the rendered HTML as they are, and the client applies every binding to the nodes it adopts.
- **wc-bindable Protocol**: `RenderCore` exposes rendering state via the standard protocol, enabling the same `bind()` pattern on both server and client.

## Installation

```bash
npm install @wcstack/server
```

Since 5.0 the package declares Node 22 or later (`engines`).

## Quick Start

### `renderToString()` — One-shot rendering

```javascript
import { renderToString } from "@wcstack/server";

const html = await renderToString(`
  <wcs-state json='{"items":["Apple","Banana","Cherry"]}' enable-ssr>
  </wcs-state>
  <ul>
    <template data-wcs="for: items">
      <li data-wcs="textContent: items.*"></li>
    </template>
  </ul>
`);

console.log(html);
// Fully rendered HTML with <wcs-ssr> hydration data
```

The same call doubles as a **snapshot test** for a page: `expect(await renderToString(html)).toMatchSnapshot()` in vitest pins the rendered markup without a browser. For headless DOM tests that also exercise writes and handlers, `installGlobals()` (below) is the globals swap to reuse — see [Testing Your Page](../state/README.md#testing-your-page) in the state README.

### `RenderCore` — Observable rendering with caching

```javascript
import { RenderCore } from "@wcstack/server";

const renderer = new RenderCore();

// Listen to state changes via wc-bindable protocol
renderer.addEventListener("wcs-render:loading-changed", (e) => {
  console.log("loading:", e.detail);
});

renderer.addEventListener("wcs-render:html-changed", (e) => {
  console.log("rendered:", e.detail.length, "bytes");
});

// Render and cache
await renderer.render(templateHtml);

// Subsequent reads use the cached result
console.log(renderer.html);
```

## API Reference

### `renderToString(html: string, options?: RenderOptions): Promise<string>`

Renders an HTML string containing `@wcstack/state` templates. Returns fully-rendered HTML with hydration data for any `<wcs-state enable-ssr>` elements.

**Options:**

| Option | Description |
|--------|-------------|
| `url` | Full URL of the request (e.g. `"http://localhost:3000/products/1"`). Reflected in `window.location` / `document.baseURI`. Required for server-rendering components that route on the URL. Take the origin from your configuration: the host of `request.url` is the `Host` header, which the sender chooses, and a `fetch("/…")` would go there. |
| `baseHref` | Value for the `<base href>` injected into `<head>`. Defaults to `"/"` when `url` is given. Set it explicitly for sub-path deployments. |
| `baseUrl` | Base URL for resolving relative fetch URLs. Defaults to the origin of `url`. |
| `bootstraps` | Array of bootstrap functions (defaults to `bootstrapState`). Async loaders are allowed — packages whose classes extend `HTMLElement` at module scope cannot be imported top-level in plain Node, so pass e.g. `async () => (await import('@wcstack/fetch')).bootstrapFetch()`; the loader runs after DOM globals are installed. |
| `timeoutMs` | How long to wait for the page to become ready, in milliseconds. Default `DEFAULT_RENDER_TIMEOUT_MS` (**30 000**). Exceeding it rejects with a message naming the cause. **Pass `0` to disable the limit.** Values that cannot work as a limit are treated as "no limit" too: `NaN`, anything `≤ 0`, and anything above `MAX_RENDER_TIMEOUT_MS` (2 147 483 647) **including `Infinity`** — Node's `setTimeout` rounds a delay past 2³¹−1 down to 1 ms, so "raising" the limit that way would otherwise invert into an immediate timeout. |
| `resolveModule` | Since 4.3. `(url: URL) => string \| URL \| null` — the local file a `<wcs-state src>` module is read from on the server: it gets the URL the page names (resolved against `baseUrl` / `url`) and returns a path or a `file:` URL, e.g. `(url) => join(publicDir, url.pathname)`. Node's module loader reads `file:` and `data:` URLs only. Without it, or when it returns nothing, the state fails to initialize with a message saying so. The module is evaluated anew for each render, as an inline state is, so no state object, and no top-level variable of the module, is shared between requests. Since 4.35 a `.js` / `.mjs` file is evaluated without being imported, and nothing of it stays in the process (see **Long-lived processes** below); another file (a `.ts` one) is imported, once per render. Since 4.35 this holds on Bun too, which loads a module once per file whatever its query: there such an import reads a copy written next to the file (`.wcs-render-…`, so its relative imports resolve the same), removed after the render — the folder has to be writable, or the state fails to initialize saying so. A `.json` `src` is fetched, as before. |
| `concurrent` | Since 4.36. `true` renders without waiting for the mutex, alongside other renders — for a server whose pages wait for an API, which can render other pages meanwhile. What a render installs — the globals in `GLOBALS_KEYS`, the `URL` and `fetch` that resolve against `baseUrl`, the `Blob` and `URL.createObjectURL` that hand an inline state to the runtime, and the two keys `@wcstack/state` reads a state's module through — becomes accessors on `globalThis` that give each render its own values (`AsyncLocalStorage`, so a promise or timer a render started sees that render's values); code outside a render sees the process's own. The first `concurrent` render puts the accessors in place, once, after any render without `concurrent` in progress has ended. From then on every render goes through them, and a render without `concurrent` still waits for the others without it. Each render has its own `@wcstack/state` configuration, so pages may pass `bootstrapState()` different options (`locale`, say). The `ssr` add-on does that: with `/core` and without it, the configuration is the process's, and pages rendered at the same time must give the same one. So are the options of the other packages (`bootstrapRouter()`, `bootstrapFetch()`, …): give every page the same ones. `@wcstack/state`'s add-ons must be installed before renders run at the same time (the full entry's `bootstrapState()` installs them on its first call): an add-on is installed in the process, so one installed later takes effect partway through the renders in progress too. Node's timers and `crypto` are shared by every render, as before. |
| `renderer` | Since 5.2. `"dom"` (the default) renders with happy-dom. `"auto"` draws a page that needs no DOM as text, many times faster, and the others with happy-dom: [Rendering Without a DOM](#rendering-without-a-dom). |
| `elements` | Since 5.2. The packages whose elements run on the server: `fetchElements` of `@wcstack/fetch/server-lite`, `routerElements` of `@wcstack/router/server-lite`. They work with both renderers, and take the place of `bootstraps` for those packages; with happy-dom, each defines its elements after the `bootstraps`. |
| `onDecision` | Since 5.2. `({ renderer, reasons }) => void`, called once for each page `"auto"` renders: `renderer` is `"string"` or `"dom"`, `reasons` why it took happy-dom (`message`, and `line` / `column` in the HTML). |

> **Why there is a limit at all.** `renderToString` swaps `globalThis`, so renders are serialised through one mutex, released in a `finally`. Before the limit, a page that never became ready never reached that `finally` — one bad page left **every later render on the process hanging forever**. The limit guarantees the mutex comes back.
>
> The budget is shared between waiting for readiness and the cleanup drain in `finally`; the drain gets whatever is left, but never less than `CLEANUP_MIN_TIMEOUT_MS` (1 000 ms), since a zero budget would mean "no limit" again. Worst-case wall time is therefore `timeoutMs + 1 000 ms`. With `timeoutMs: 0` the cleanup is unbounded as well — that is what disabling the limit means.

> **Long-lived processes.** Since 4.35, the cleanup closes the render's window (`window.happyDOM.close()`) before it puts the globals back, and the render yields to the event loop once after the bootstraps. Up to 4.34, the window of every render stayed in the process with the page it had rendered, and memory grew with each render — measured at about 250 KB a render for a minimal page and about 22 MB for a list of 1 000 rows: the cleanup called `window.close()`, which happy-dom carries out only for a window a script opened. Up to 4.34, a closed window could also be held for a while: `@wcstack/state`, defining its tags, read every registry it had been defined in through a `WeakRef`, which V8 keeps alive until the job that read it ends — without the yield, the end of the render, so no collection during a render could take the windows of the renders before it, and with small pages rendered one after another, closed windows could fill much of the heap. Since 4.35, `@wcstack/state` no longer reads them, and forgets them at the end of each render. On 4.34 and earlier, add two bootstrap functions after yours — one that keeps `globalThis.window`, then `() => new Promise((resolve) => setImmediate(resolve))` — and call `await window.happyDOM.close()` after `renderToString()` has returned. The render does not wait for the close to settle: happy-dom settles it on a 1 ms timer, and up to 4.34 every render waited for such a timer once while it held the mutex (up to 15.6 ms on Windows, where timers fire on the tick of the system clock).
>
> A state's module does not stay either, since 4.35. Node, Bun and Deno keep every module they imported until the process ends, with the object it exports, and up to 4.34 each render imported its state — inline, or `src` — under a URL of its own: each left a module behind, about four times the size of the file (4 KB for a one-line state, 77 KB for an 18 KB one), **and what the render had written into the state**, such as the data it fetched for that request. The server now compiles the module once, as a function, and runs it for each render. What that means for a state file:
>
> - It is evaluated for each render, as before: `location.pathname` read at the top, `crypto.randomUUID()` or a top-level `let` belong to that request. What it imports is loaded once per process, as before: a module shared by two requests must not keep a request's data.
> - The server reads the file itself, so a loader hook (`module.registerHooks()`, `--import tsx`) does not see it. `import.meta.url` is the file's URL, without the `?wcs-render=` of 4.34.
> - Importing a package by its name (`import x from "pkg"`, `"#name"`) makes Node 22 print an `ExperimentalWarning` once per process (`vm.USE_MAIN_CONTEXT_DEFAULT_LOADER`); a relative path, a URL and `node:` do not.
> - A module the server cannot compile so is imported as in 4.34, and stays: a file other than `.js` / `.mjs`, one without a default export, one that uses `import.meta` beyond `url`, `filename` and `dirname`; and any in Cloudflare Workers, which refuses `eval`. Of these, what a render assigns to the state's own keys (`this.user = …`) goes with the render; what it writes into an object the module itself made (`this["form.name"] = …`) stays.
>
> This needs `@wcstack/state` 4.35 or later (the server depends on the state of its own version). With an older one in your `bootstraps`, the state imports its module itself, as before.

> The last cleanup step asks the state provider to drop what it kept for that render (`reset()` on the ssr-snapshot builder). `@wcstack/state` 4.0 restarts its template ids there, so each render numbers its templates from `wcs-t0` again instead of counting up across renders. It runs after the window is closed, and it is optional: a provider without it is simply not asked. A snapshot is always scoped to its own document either way.

**Rendering pipeline:**
1. Creates a happy-dom window and installs browser globals
2. Parses HTML and triggers `connectedCallback` on all `<wcs-state>` elements
3. Awaits all `$connectedCallback` promises (including `fetch()` calls)
4. Waits for `buildBindings` to complete
5. Calls the snapshot builder of `@wcstack/state`, which writes form values into the markup and generates `<wcs-ssr>` elements for states with `enable-ssr`
6. Restores globals and returns the rendered HTML

### Rendering Without a DOM

Since 5.2.

```javascript
import { renderToString } from "@wcstack/server";
import { fetchElements } from "@wcstack/fetch/server-lite";
import { routerElements } from "@wcstack/router/server-lite";

const { pathname, search } = new URL(request.url);
const body = await renderToString(html, {
  url: ORIGIN + pathname + search, // ORIGIN is from your configuration
  renderer: "auto",
  elements: [fetchElements, routerElements],
  onDecision: ({ renderer, reasons }) => { if (renderer === "dom") console.log(request.url, reasons); },
});
```

`renderer: "auto"` writes the page's HTML as text, as [`@wcstack/server-lite`](../server-lite/README.md) does, when it knows how to draw all of it: the same HTML, without the time a DOM takes. The five kinds of page of `examples/ssr-news` took 2.8–5.1 ms in place of 8.3–21.3 (medians on one machine, the wait for the API included). A page it does not know how to draw is rendered with happy-dom, which is loaded by the first page that needs it. [Which pages](../server-lite/README.md#is-my-page-one-of-them) is in that README; `onDecision` tells the reasons for yours.

- **Nothing runs twice.** The choice is made from the page and its state's code, before either runs. When the code still reads a name of the DOM (`document`, `window`, …) — in a package it imports, say:
  - while the state's module is evaluated: happy-dom renders the page, and the module is evaluated again;
  - once `$connectedCallback` or the request of an element has started: the render fails, and the error says to pass `renderer: "dom"` for that page. A `typeof document` counts, as what follows from it may be drawn differently.
- **A package that cannot be imported without a DOM** (`class X extends HTMLElement` at its top) needs `renderer: "dom"` from the first render on: Node remembers that its import failed, and fails it again with a DOM.
- **A page given `bootstraps` is always rendered with happy-dom**: pass `elements` in their place. Elements of your own on the server need happy-dom.
- These renders run side by side, with `concurrent` or not, and do not wait for one that happy-dom is rendering.
- `@wcstack/fetch`, `@wcstack/router` and this package must be of the same version (major.minor).

### `RenderCore`

Headless rendering class extending `EventTarget`. Implements the `wc-bindable` protocol.

| Property | Type | Description |
|----------|------|-------------|
| `html` | `string \| null` | Rendered HTML (cached after `render()`) |
| `loading` | `boolean` | `true` while rendering is in progress |
| `error` | `Error \| null` | Error from the last `render()` call, if any |

| Method | Returns | Description |
|--------|---------|-------------|
| `render(html)` | `Promise<string \| null>` | Renders the template and caches the result. Returns `null` on error. |

| Event | Detail | Description |
|-------|--------|-------------|
| `wcs-render:html-changed` | `string` | Fired when rendering completes successfully |
| `wcs-render:loading-changed` | `boolean` | Fired when loading state changes |
| `wcs-render:error` | `Error` | Fired when rendering fails |

**wc-bindable declaration:**

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "html", event: "wcs-render:html-changed" },
    { name: "loading", event: "wcs-render:loading-changed" },
    { name: "error", event: "wcs-render:error" },
  ],
};
```

### Helper Functions

| Function | Description |
|----------|-------------|
| `installGlobals(window)` | Installs the globals of a happy-dom window — your `happy-dom`'s or `@wcstack/happy-dom`'s — on `globalThis`, and a `URL.createObjectURL` that gives a JavaScript `Blob` a base64 `data:` URL (since 4.35; up to 4.34 it removed `URL.createObjectURL`). Returns a restore function. |
| `waitForReady(root, { maxIterations? })` | Awaits every custom element under `root` (a `document` or a `ShadowRoot`) that follows the readiness protocols — `static hasConnectedCallbackPromise` elements' `connectedCallbackPromise` (re-scanning while new elements appear, e.g. `<wcs-router>`'s initial route), then `static getBindingsReady(root)` (`<wcs-state>`'s binding construction). This is the wait `renderToString` performs before serializing; [`@wcstack/testing`](../testing/README.md)'s `mount()` reuses it. Rejects if binding initialization fails. |
| `setInnerHTML(target, html)` | Since 4.26. `target.innerHTML = html` (on an element, a `ShadowRoot`, or a `<template>`'s content), except that a `<template>` written in a table stays where browsers put it — happy-dom's parser moves it out of the table (see [Bindings & Structural Rendering](#bindings--structural-rendering)). HTML with no table markup is handed to `innerHTML` unchanged. `renderToString` parses the page with it, and `@wcstack/testing`'s `mount()` inserts the page with it; use it for HTML a test inserts under happy-dom itself. |

### Constants

| Name | Description |
|------|-------------|
| `GLOBALS_KEYS` | Array of browser global keys installed during SSR (`document`, `HTMLElement`, `Node`, etc.) |
| `VERSION` | Package version string from `package.json` |
| `DEFAULT_RENDER_TIMEOUT_MS` | Default of `RenderOptions.timeoutMs` (30 000) |
| `MAX_RENDER_TIMEOUT_MS` | Largest delay Node's `setTimeout` honours (2 147 483 647); anything above is treated as "no limit" |
| `CLEANUP_MIN_TIMEOUT_MS` | Floor for the cleanup drain's share of the budget (1 000) |

## SSR Output Structure

When a `<wcs-state>` has the `enable-ssr` attribute, `renderToString()` inserts a `<wcs-ssr>` element immediately before it, holding the version of `@wcstack/state` that rendered the page, the state's data and the page-level templates. The rendered content stays where it is, marked with comments:

```html
<!-- Generated by renderToString() -->
<wcs-ssr version="4.0.0">

  <!-- State snapshot -->
  <script type="application/json">{"items":["Apple","Banana","Cherry"]}</script>

  <!-- Page-level templates, by the id their anchor comment names -->
  <template id="wcs-t0" data-wcs="for: items">
    <li data-wcs="textContent: items.*"></li>
  </template>

</wcs-ssr>

<wcs-state json='...' enable-ssr></wcs-state>

<!-- Rendered output (visible immediately) -->
<ul>
  <!--wcs-p:wcs-t0--><!--wcs-[--><!--wcs-|--><li>Apple</li><!--wcs-|--><li>Banana</li><!--wcs-|--><li>Cherry</li><!--wcs-]-->
</ul>
```

| Marker | Meaning |
|--------|---------|
| `<!--wcs-p:ID-->` | Where a page-level `for:` / `if:` / `elseif:` / `else:` template was. The template is in `<wcs-ssr>` as `<template id="ID">` (`wcs-t0`, `wcs-t1`, … in each render) |
| `<!--wcs-[-->` … `<!--wcs-]-->` | A list's rows, right after its anchor; each row starts with `<!--wcs-\|-->` |
| `<!--wcs-[:i-->` … `<!--wcs-]-->` | The branch an `if:` / `elseif:` / `else:` chain rendered (`i` is its position in the chain, from 0), right after the chain's last anchor. No region when no branch is rendered |
| `<!--wcs-t:EXPR-->value<!--wcs-/t-->` | A text binding at page level (`{{ }}` or `<!--@@: -->`). `EXPR` is its whole expression, filters included, URI-encoded |
| `<!--wcs-s-->` / `<!--wcs-e-->` | Separates two adjacent text nodes / stands for an empty one, so that parsing the HTML gives back the same text nodes |
| `data-wcs-raw="…"` | On a text-only element (`<textarea>`, `<title>`) with `{{ }}` in it: its content as written, which the client puts back |

Inside a row or a branch, a nested `for:` / `if:` keeps its own anchor comment, and its region follows it in the same way.

- **Keep the comments in the output.** Removing them in a later minification step (`removeComments` and the like) breaks hydration. Their format is not an API either: do not post-process the output based on it.
- There is no property value table: what a binding rendered (`innerHTML` included) is in the HTML as it is, and the client applies every binding to the nodes it adopts. 3.x's `data-wcs-ssr-id` attributes and `<script type="application/json" data-wcs-ssr-props>` are gone.
- Form values go into the markup where they differ from it, on any page with a `<wcs-state>` (with or without `enable-ssr`): an input's `value` and `checked` attributes, `selected` on the options a select has selected, a textarea's text. A password's value is left out (the client's binding fills it in), and so is a textarea value that contains `{{`.
- What a reader types before the client binds the page is kept — the HTML is usable at once, the bundles may take seconds. Since 4.3, a form control whose value is not the one its markup gives when the client starts (a browser restoring a form on reload counts too) gets that value back once the page is bound, with an `input` and a `change`, as the reader's own edit would: a two-way binding (`value:`, `checked:`, `radio:`) writes it to the state. Before, binding the page wrote the state's value over it without a word. A control in a row the client renders anew (a snapshot it discarded) is not kept.
- `<wcs-ssr>` is generated for a root `<wcs-state enable-ssr>` only, not for a volume (`mount="…"`) or a component's `<wcs-state bind-component>`. A volume's data is in its root's snapshot.

The client-side `@wcstack/state` reads the `<wcs-ssr>` element during hydration, restores state and templates, and resumes reactivity without re-rendering.

### Server and client versions

`<wcs-ssr version>` is the version of `@wcstack/state` that rendered the page, and the client hydrates only a snapshot of its own major.minor. **Deploy `@wcstack/server` and the client together**, of the same major.minor.

- **The server renders with the `@wcstack/state` of its own version.** The engine that renders the page — the version `<wcs-ssr version>` names — is the `@wcstack/state` npm installs. Since 4.3, `@wcstack/server` depends on it at exactly its own version, so pinning the server pins the engine. Up to 4.2 it depended on it with a caret (`^4.2.0`), and a fresh install after a release rendered with the new minor: pin `@wcstack/state` next to the server there. Take the client's version from `<wcs-ssr version>` in the output (as [`examples/ssr`](../../examples/ssr/) does), so the client cannot drift from the engine.
- **Never serve a client older than the server's minor.** It discards the snapshot, and a binding written for the newer minor (a filter argument it does not know, for example) fails its initialization. Since 4.4 the client plans the page before it takes the server's rows and branches away, so the page stays as the server rendered it — readable, but nothing in it responds. A client up to 4.3 fails after it took them away: the page is left without them. A client of a newer minor discards the snapshot too and renders the page again, so everything `$connectedCallback` loads is fetched again in the browser.
- A 4.0 client discards the output of a 3.x server. It warns `<wcs-ssr version="3.5.0"> does not match 4.0.0: its snapshot is discarded, and the page renders on the client from its own state.` and renders the page on the client as if there were no server: the state loads from its own source, `$connectedCallback` runs on the client, and the server's rows, branches and markers give way to the templates they were rendered from. With the output of a 3.x server up to 3.5.2, a text binding outside templates also loses its filters (the warning says so). Purge HTML cached from a 3.x server when you switch.
- A 4.0 server with a 3.x client is not supported: the 3.x client does not read the 4.0 markers.

The details are in the [migration guide §3.6](https://github.com/wcstack/wcstack/blob/main/docs/migration-v4.md#36-ssr).

## Server Integration Example

```javascript
import { createServer } from "node:http";
import { RenderCore } from "@wcstack/server";

const renderer = new RenderCore();

const template = `
  <wcs-state enable-ssr>
    <script type="module">
      export default {
        async $connectedCallback() {
          const res = await fetch("http://localhost:3000/api/data");
          this.items = await res.json();
        },
        items: []
      };
    </script>
  </wcs-state>
  <ul>
    <template data-wcs="for: items">
      <li data-wcs="textContent: items.*"></li>
    </template>
  </ul>
`;

createServer(async (req, res) => {
  if (!renderer.html) {
    await renderer.render(template);
  }
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(renderer.html);
}).listen(3000);
```

## Input HTML Rules

- Pass only the contents of `<body>` — do not include `<html>`, `<head>`, or `<body>` tags.
- `<script>` / `<link>` external resource loading is not executed.
  → Provide required packages via `options.bootstraps`.
  Since 4.11 this holds for stylesheets too: the server runs on happy-dom 21, which loads no CSS file and no iframe page. Up to 4.10, on happy-dom 20, a `<link rel="stylesheet">` in the HTML was fetched by the server — a request to any URL the HTML names, when it renders HTML it does not trust (GHSA-c8p4-j97h-3vg8).

## What SSR Can Do

### State Initialization & Data Fetching

- Load `<wcs-state>` from a `json` attribute, an inline `<script type="module">`, or a `src` attribute — the form the documents prefer under a strict CSP. For `src`, since 4.3, pass `resolveModule` to map the URL the page names to a local file (Node's module loader reads only `file:` and `data:` URLs). Up to 4.2 a `src` state could not be server-rendered, and the render failed with `ERR_UNSUPPORTED_ESM_URL_SCHEME`
- Execute `$connectedCallback` for server-side fetch (API calls, etc.)

```html
<!-- Direct JSON -->
<wcs-state enable-ssr json='{"title":"Hello"}'></wcs-state>

<!-- Fetch data from API in $connectedCallback -->
<!-- $connectedCallback is defined as a method on the state object; `this` is the state proxy -->
<wcs-state enable-ssr>
  <script type="module">
    export default {
      async $connectedCallback() {
        const res = await fetch('/api/users');
        this.users = await res.json();
      }
    };
  </script>
</wcs-state>
```

### Server Communication with wcs-fetch

- `<wcs-fetch>` auto-fetch (without `manual`) also executes on the server. A `url` written in the markup is waited for; a `url` that a binding sets from state (`data-wcs="url: articleUrl"`) starts its request during the render. Since 4.3, **the render waits for it too**, within `timeoutMs`: its value is in the page and in the snapshot, and so is what it renders — a `<wcs-fetch>` in those rows is waited for in turn. A request that has not finished when the limit runs out is left out with a warning (`[wcs/ssr-pending-timeout]`), and loads on the client; the render does not fail for it. Up to 4.2 the render did not wait for it, and the page was served without its value.
- When the render is done, the server takes the page's elements out of the document before it puts the globals back, so that each element's own cleanup (a `<wcs-fetch>` aborting its request, a `<wcs-timer>` stopping) runs inside the render. A request or a timer that outlived the render used to throw into the process (fixed in 4.3).
- On the client, a `<wcs-fetch>` sends its request when it connects or when hydration writes its `url`: it does not know what the snapshot holds, so data the server loaded is fetched again. To load it once, give the element `manual` and send it with `trigger` when the page needs it, or return `null` from its `url` getter while the state already holds the data for that url (keep the id the data belongs to).
- Use `manual` + `$connectedCallback` for explicit control:

```html
<wcs-fetch id="api" url="/api/users" manual></wcs-fetch>
<wcs-state enable-ssr>
  <script type="module">
    export default {
      async $connectedCallback() {
        const el = document.getElementById('api');
        this.users = await el.fetch();
      }
    };
  </script>
</wcs-state>
```

> Note: `bootstrapFetch` must be included in the `bootstraps` option.

### Bindings & Structural Rendering

- `data-wcs` binding application (text, attribute, class, style, property)
- `<template data-wcs="for:">` / `if:` / `elseif:` / `else:` structural rendering

```html
<ul>
  <template data-wcs="for: users">
    <li data-wcs="textContent: .name"></li>
  </template>
</ul>
<template data-wcs="if: isAdmin">
  <div class="admin-panel">...</div>
</template>
```

- Templates in a table, since 4.26: a `for:` over the rows of a `<tbody>` / `<thead>` / `<tfoot>` (or a `<table>`), a `for:` over the cells of a `<tr>`, an `if:` among the rows, nested ones included. happy-dom's parser moves a `<template>` out of a `<table>`, `<thead>`, `<tbody>`, `<tfoot>`, `<tr>` or `<colgroup>` and leaves its rows or cells in the table, where browsers keep it; the server now puts it back before the page starts (`setInnerHTML`), so the rows render in the table and the client finds their anchor there. Up to 4.25 such a page failed to render: `renderToString` threw `[wcs/wildcard-rank] ".name" is relative: it needs an enclosing "for" template`.

```html
<table>
  <tbody>
    <template data-wcs="for: users">
      <tr><td data-wcs="textContent: .name"></td><td data-wcs="textContent: .email"></td></tr>
    </template>
  </tbody>
</table>
```

### Hydration

- Automatic `<wcs-ssr>` metadata generation for `<wcs-state enable-ssr>`
- Client-side hydration restores bindings without re-rendering: the server's rows and branches, nested ones included, are adopted where they are
- A `<wcs-state>` without `enable-ssr` is still rendered on the server, but it gets no `<wcs-ssr>` and is not hydrated: on the client only its `data-wcs` attribute bindings outside templates follow the state, while its `{{ }}` text, rows and branches stay as the server rendered them
- The client of a hydrated page does not run `$connectedCallback` (the server did). What only the browser can read — `localStorage`, the viewport, a media query — is not read there on the client, and a guarded read in it on the server finds nothing: read it through an element (`<wcs-storage>`, `<wcs-media-query>`), whose value reaches the state on the client, or in a `$watch` handler, which runs on the client only.
- `date`, `time` and `datetime` format in the time zone of the runtime: the server's on the server and the reader's on the client, so the text can change at hydration. For one text, format in a getter with an explicit `timeZone` (`new Intl.DateTimeFormat(locale, { timeZone })`).

### Custom Element Waiting

- Automatically awaits all custom elements with `static hasConnectedCallbackPromise = true`
- Uses a stabilization loop: after awaiting, re-scans the DOM for newly added custom elements (up to 10 iterations), ensuring elements dynamically inserted during `$connectedCallback` are also awaited
- Then waits for the work an element started after it connected, since 4.3: an element whose class has `static hasPendingPromise = true` reports it as its `pendingPromise` (`null` when there is none; `<wcs-fetch>` reports its request, settled whether it succeeds or fails; since 4.36, a `<wcs-layout src>` the loading of its file; since 5.0, a volume, `<wcs-state mount="…">`, its `$connectedCallback`, whose data was missing from the HTML before). This is waited for within what is left of `timeoutMs`, and what it rendered is waited for in turn. When the limit runs out, the page is rendered without it, with a warning. `waitForReady()` (and `@wcstack/testing`'s `mount()`) does not take this step

### Router SSR

Put `enable-ssr` on `<wcs-router>` and pass the request `url` (design: [docs/ssr-router-design.md](https://github.com/wcstack/wcstack/blob/main/docs/ssr-router-design.md) (ja)):

```javascript
const body = await renderToString(template, {
  url: `http://localhost:3000${req.url}`,
  bootstraps: [
    // classes extending HTMLElement cannot be imported top-level in plain
    // Node — the async loader runs after DOM globals are installed
    async () => (await import('@wcstack/state')).bootstrapState(),
    async () => (await import('@wcstack/router')).bootstrapRouter(),
  ],
});
```

- The initial route of the request URL is rendered on the server — typed params, nested routes, and structural templates (`for:` / `if:`) inside route content included.
- The client-side router **adopts** the server-rendered DOM instead of re-rendering it; state bindings hydrated on those nodes stay live. If anything about the server output doesn't verify (URL mismatch, edited templates), the client silently falls back to normal client-side rendering.
- `<wcs-ssr>` snapshots are built as a server-orchestrated final pass (the ssr-snapshot protocol), so hydration data always includes route content regardless of load order.
- `<wcs-link>` anchors are server-rendered (with `active` / `aria-current`) and adopted on the client — in `for:` rows and `if:` branches too.
- Sub-path deployments: pass `baseHref` and serve a matching `<base href>` to the client.

## What SSR Cannot Do

- Execute `<script src="...">` or `<link>` in `<head>`
- Access browser-specific APIs (localStorage, sessionStorage, navigator, etc.)
- Render Shadow DOM (Declarative Shadow DOM not supported)
- Register event handlers (restored via client-side hydration)
- Load components dynamically via `<wcs-autoloader>`
- Apply `outerHTML:` / `outerText:` (they are applied on the client: the server output contains the element as written, so the value is not in the HTML that search engines or no-JS views see)
- Render the children that a Light DOM custom element bound at page level renders from a value (the client renders them; children you wrote stay in the output)
- Run `$watch` handlers or `$stream` sources (on the server, streams keep their `initial` value; both start on the client)
- Server-render guarded routes (by design — the guard is an authorization point that runs client-side; the outlet is left empty)
- Adopt `<wcs-layout>` routes: the server renders them, and the client renders them again — the server's nodes are replaced, so what a reader typed into them before the client loaded is lost
- Put `<wcs-head>` contents in the output's `<head>` (the output is the body only): they stay in the route's markup, where the client applies them to `document.head` when it adopts the route. Write the `<title>` and description a crawler should see in the HTML you wrap the output in
- Evaluate an inline `<script type="module">` state in a runtime that imports no `data:` URL, such as Cloudflare Workers: put the state in a file (see [Cloudflare Workers](#cloudflare-workers))

## HTML Splitting Pattern

`renderToString` receives only the `<body>` contents. Wrap the result with `<head>` and `<script>` tags on the outside:

```javascript
// server.js
const ssrBody = await renderToString(template, {
  baseUrl: 'http://localhost:3001',
});
const page = `<!DOCTYPE html>
<html lang="en">
<head>
  <script type="module" src="/packages/state/dist/auto.min.js"></script>
</head>
<body>${ssrBody}</body>
</html>`;
```

### Using Multiple Packages

```javascript
const ssrBody = await renderToString(template, {
  baseUrl: 'http://localhost:3001',
  // async loaders: these packages cannot be imported top-level in plain Node
  bootstraps: [
    async () => (await import('@wcstack/state')).bootstrapState(),
    async () => (await import('@wcstack/fetch')).bootstrapFetch(),
  ],
});
```

## The DOM Library

Since 5.1, the server renders on [`@wcstack/happy-dom`](https://github.com/wcstack/happy-dom), a fork of happy-dom 21.0.4 with fixes for rendering; up to 5.0, on `happy-dom` itself. A page's HTML is the same, but where happy-dom reads a `<template>` differently from browsers: a table's `<template>` without its end tag, or in the HTML an `innerHTML:` binding sets, is now read as they read it. A list of 1 000 rows renders about 1.8 times as fast, one of 10 000 rows about 9 times, a minimal page 1.3 times. What else differs is listed in [its README](https://github.com/wcstack/happy-dom/blob/wcs/v21.0.4/wcstack/README.md).

- **`happy-dom` no longer comes with the server.** A project that imports `happy-dom` itself — `new Window()` for `installGlobals()`, vitest's `environment: "happy-dom"` — has to list it: `npm install -D happy-dom`. `installGlobals()`, `waitForReady()` and `setInnerHTML()` work on its window as before.
- **A process that already has a happy-dom window renders on that window's library** — under vitest's `environment: "happy-dom"`, or after `installGlobals()`. An element class extends the `HTMLElement` that is there when its package is evaluated, and a document of another library cannot construct it (`TypeError: Illegal constructor`). The first render decides, for the process: a test that renders a page and then hydrates it in its own window sets up the window first.
- **The first render loads it**, not the import of `@wcstack/server`: a few hundred milliseconds, which are not counted in `timeoutMs`. Render a page before the server listens if the first visitor should not wait.
- The dependency is an exact version, so a security fix of happy-dom reaches the server in a release of `@wcstack/server`, and `npm audit` does not match the fork with happy-dom's advisories.

## Cloudflare Workers

Since 4.35, `renderToString()` renders in Cloudflare Workers' runtime, workerd, with the `nodejs_compat` compatibility flag — happy-dom and the server import Node's built-ins. Up to 4.34 every render threw there, in happy-dom's `new Window()` (`The "contextifiedObject" argument must be an vm.Context`, #852).

- **The window is set up without `node:vm` where it cannot run code.** happy-dom puts the realm's built-ins (`Array`, `JSON`, `Promise`, …) on each window by running a script in a `node:vm` context. workerd's `node:vm` is a stub that cannot run code, so there the server copies the same built-ins itself — what happy-dom's own `GlobalWindow` does. In Node, Bun and Deno the window is made as before.
- **A `<wcs-state src>` module goes up with the Worker.** workerd imports only the modules uploaded with the Worker, and puts them in the bundle's file system, under `/bundle`. Upload the state file as a module of its own (with wrangler: `find_additional_modules` and an `ESModule` rule for it) and return its path from `resolveModule`, e.g. `(url) => "/bundle" + url.pathname`. Each render imports it anew, so no state object is shared between requests; workerd refuses the `eval` that would keep a module from staying, so one stays in the isolate per render, without what the render assigned to the state's own keys ([Long-lived processes](#rendertostringhtml-string-options-renderoptions-promisestring)).
- **An inline `<script type="module">` state cannot run.** workerd imports no `data:` URL and refuses `eval`, so nothing can turn the script's text into a module: the render fails, saying to move the state into a file. Up to 4.34 the state's own message ("Module not found: data:…") pointed at a Content-Security-Policy.
- A relative `fetch("/…")` during a render resolves against `baseUrl`, as in Bun and Deno.

Checked locally with `wrangler dev` (compatibility date 2026-12-01). A deployment, and whether a bundle with happy-dom in it starts within the platform's limits, were not tried.

## How It Works

### Rendering Pipeline

1. **Global Setup**: Creates a happy-dom `Window` (of [The DOM Library](#the-dom-library)) and temporarily installs browser globals (`document`, `HTMLElement`, `MutationObserver`, etc.) on `globalThis`. Since 4.35 the server also installs a loader (the ssr-snapshot protocol) that `@wcstack/state` asks for a state written as a module, inline or `src`, and evaluates it for the render. An inline state the loader leaves to `@wcstack/state` is imported from the URL `URL.createObjectURL` gives its `Blob`: during the render that is a base64 `data:` URL, unique per load, since 4.35. Up to 4.34 `URL.createObjectURL` was removed, and the state fell back to a percent-encoded `data:` URL, which Bun does not read as JavaScript when its text has a `.`. A URL starting with `/` resolves against `baseUrl` (default: the origin of `url`) in `new URL()` and, since 4.35, in `fetch()` — up to 4.34 only Node's `fetch` saw the patched `URL`. Since 4.35, where `node:vm` cannot run code (Cloudflare Workers) the window gets its built-ins without it, and in a runtime that imports no `data:` URL an inline state fails, saying so, instead of being handed a URL it cannot load (see [Cloudflare Workers](#cloudflare-workers)).

2. **SSR Mode**: Sets `data-wcs-server` attribute on the `<html>` element. `@wcstack/state` detects this attribute to enable SSR behavior.

3. **Bootstrap**: Calls user-provided bootstrap functions (defaults to `bootstrapState()` if omitted).

4. **HTML Parse & Callback**: Parses the HTML into `document.body` (with `setInnerHTML`, which keeps a `<template>` in a table where browsers put it), which triggers happy-dom's element lifecycle. Each `<wcs-state>` loads its data source and runs `$connectedCallback`. Awaits all custom elements with `hasConnectedCallbackPromise` via a stabilization loop — after each await, re-scans the DOM for newly added elements (up to 10 iterations).

5. **Ready**: Awaits `getBindingsReady()` of every custom element class that has it (`<wcs-state>`'s binding construction, see `waitForReady`) — text interpolation, attribute mapping, list expansion, conditional evaluation.

6. **SSR Metadata**: Calls the snapshot builder that `@wcstack/state` installed (the ssr-snapshot protocol) as a final pass. It writes form values into the markup, moves each list's rows and the rendered branch into a marked region right after its anchor, and inserts a `<wcs-ssr>` element before each root `<wcs-state enable-ssr>`.

7. **Cleanup**: Restores original globals and closes the happy-dom window.

### Client-Side Hydration

The client-side `@wcstack/state` detects `<wcs-ssr>` elements and, when the version has the client's major.minor:
1. Loads the state from its own source and takes the snapshot's data over it (getters, setters and methods stay), and skips `$connectedCallback`, which the server ran
2. Puts the templates back at their anchors (`<!--wcs-p:ID-->`) and turns the text markers back into bindings
3. Adopts the server's rows and branches where they are and applies every binding to them — a custom element in them is connected once and never disconnected. A server row that no longer fits its template is rendered again in its place; rows and branches the client does not render go as soon as the page is bound
4. Resumes normal reactive binding

The rendered DOM is visible immediately — hydration only wires up interactivity. A snapshot of another major.minor is discarded and the page renders on the client ([Server and client versions](#server-and-client-versions)).

## License

MIT
