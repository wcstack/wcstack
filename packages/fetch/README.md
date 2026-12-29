# @wcstack/fetch

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/fetch` is a headless fetch component for the wcstack ecosystem.

It is not a visual UI widget.
It is an **I/O node** that connects HTTP requests to reactive state.

With `@wcstack/state`, `<wcs-fetch>` can be bound directly through path contracts:

- **input / command surface**: `url`, `body`, `trigger`
- **output state surface**: `value`, `loading`, `error`, `status`

This means async communication can be expressed declaratively in HTML, without writing `fetch()`, `async/await`, or loading/error glue code in your UI layer.

`@wcstack/fetch` follows the [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md) (Core / Shell / Binding Contract) architecture:

- **Core** (`FetchCore`) handles HTTP, abort, and async state
- **Shell** (`<wcs-fetch>`) connects that state to the DOM
- **Binding Contract** (`static wcBindable`) declares observable `properties`, writable `inputs`, and callable `commands`

## Why this exists

In many frontend apps, the hardest part to migrate is not the template — it is the async logic:
HTTP requests, loading flags, errors, retries, and lifecycle cleanup.

`@wcstack/fetch` moves that async logic into a reusable component and exposes the result as bindable state.

With `@wcstack/state`, the flow becomes:

1. state computes `url`
2. `<wcs-fetch>` executes the request
3. async results return as `value`, `loading`, `error`, `status`
4. UI binds to those paths with `data-wcs`

This turns async communication into **state transitions**, not imperative UI code.

## Install

```bash
npm install @wcstack/fetch
```

## Quick Start

### 1. Reactive fetch from state

When `url` changes, `<wcs-fetch>` automatically runs a new request.
If another request is already in flight, it aborts the previous one.

```html
<script type="module" src="https://esm.run/@wcstack/fetch/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      users: [],
      get usersUrl() {
        return "/api/users";
      },
    };
  </script>
</wcs-state>

<wcs-fetch data-wcs="url: usersUrl; value: users"></wcs-fetch>

<ul>
  <template data-wcs="for: users">
    <li data-wcs="textContent: users.*.name"></li>
  </template>
</ul>
```

`value` is `null` until the first response, and the binding writes it into the state when it attaches, so the seed `users: []` is replaced at once. `for:` renders nothing for `null`; a getter that reads the list writes `this.users ?? []`.

This is the default mode:

- connect `url`
- receive `value`
- optionally bind `loading`, `error`, and `status`

### 2. Reactive URL example

A computed URL can drive data fetching automatically:

```html
<wcs-state>
  <script type="module">
    export default {
      filterRole: "",
      users: [],

      get usersUrl() {
        const role = this.filterRole;
        return role ? "/api/users?role=" + role : "/api/users";
      },
    };
  </script>
</wcs-state>

<select data-wcs="value: filterRole">
  <option value="">All</option>
  <option value="admin">Admin</option>
  <option value="staff">Staff</option>
</select>

<wcs-fetch
  data-wcs="url: usersUrl; value: users; loading: listLoading; error: listError">
</wcs-fetch>

<template data-wcs="if: listLoading">
  <p>Loading...</p>
</template>
<template data-wcs="if: listError">
  <p>Failed to load users.</p>
</template>

<ul>
  <template data-wcs="for: users">
    <li data-wcs="textContent: users.*.name"></li>
  </template>
</ul>
```

### 3. Manual execution with `trigger`

Use `manual` when you want to prepare inputs first and execute later.

```html
<wcs-state>
  <script type="module">
    export default {
      users: [],
      shouldRefresh: false,

      reload() {
        this.shouldRefresh = true;
      },
    };
  </script>
</wcs-state>

<wcs-fetch
  url="/api/users"
  manual
  data-wcs="trigger: shouldRefresh; value: users; loading: listLoading">
</wcs-fetch>

<button data-wcs="onclick: reload">Refresh</button>
```

`trigger` is a **one-way command surface**:

- writing `true` starts `fetch()`
- it resets itself to `false` after completion
- the reset emits `wcs-fetch:trigger-changed`

```
external write:  false → true   No event (triggers fetch)
auto-reset:      true  → false  Dispatches wcs-fetch:trigger-changed
```

If `url` is empty when `true` is written (e.g. a state-driven computed url not yet
resolved), the write is **ignored**: no fetch runs, `trigger` stays `false`,
and no event fires — since 4.5 it warns (`[wcs/command-not-ready]`, see [Design Notes](#design-notes)).
Set the `url` first, then write `true` again to execute.

**A `trigger` sends what the element has when the trigger is applied**: its `url`, `method`
and `body`, and the `<wcs-fetch-header>` / `<wcs-fetch-body>` inside it, as they are at that
moment. Within one update, `@wcstack/state` applies the bindings in the order their paths were
written — across elements too, and a getter's bindings where the first path it reads was written
([timing contract §4.4](../../docs/timing-and-firing-contract.md#44-within-one-update-bindings-apply-in-the-order-their-paths-were-written)). So the order of the writes in a handler decides
what goes out. A logout must still carry the token it ends — write the trigger first:

```js
// <wcs-fetch url="/api/logout" method="POST" manual data-wcs="trigger: logoutTrigger">
//   <wcs-fetch-header name="Authorization" data-wcs="value: authHeader"></wcs-fetch-header>
// </wcs-fetch>
// with get authHeader() { const t = this["session.token"]; return t ? "Bearer " + t : null; }
logout() {
  this.logoutTrigger = true; // the request goes out with the header…
  this.session = null;       // …and then the header is removed
},
```

Written the other way round (`this.session = null; this.logoutTrigger = true;`), the header is
removed first and the logout goes out without it: the server cannot end the session, and nothing
says so. The opposite case is a request that needs what the handler writes — write `body` (or
`url`) first, then `trigger`, as `submit()` does below.

### 4. POST with a body

```html
<wcs-state>
  <script type="module">
    export default {
      newUser: {
        name: "",
        email: "",
      },
      submitBody: null,
      submitRequest: false,
      submitResult: null,
      submitError: null,
      submitLoading: false,

      submit() {
        // A new object on every submit (a retry included): <wcs-fetch> resets
        // `body` to null after each request.
        this.submitBody = { name: this["newUser.name"], email: this["newUser.email"] };
        this.submitRequest = true;
      },
    };
  </script>
</wcs-state>

<input data-wcs="value: newUser.name" placeholder="Name">
<input data-wcs="value: newUser.email" placeholder="Email">

<button data-wcs="onclick: submit">Create</button>

<wcs-fetch
  url="/api/users"
  method="POST"
  manual
  data-wcs="
    body: submitBody;
    trigger: submitRequest;
    value: submitResult;
    error: submitError;
    loading: submitLoading
  ">
  <wcs-fetch-header name="Content-Type" value="application/json"></wcs-fetch-header>
</wcs-fetch>

<template data-wcs="if: submitLoading">
  <p>Submitting...</p>
</template>
<template data-wcs="if: submitError">
  <p>Submit failed.</p>
</template>
```

`body` is a **one-shot** input: `<wcs-fetch>` sends it and resets it to `null` (see [Design Notes](#design-notes)). So build the body in the handler that starts the request, and assign a new object every time. Binding the form object itself (`body: newUser`) sends it once: typing writes `newUser.name`, a path *below* the bound one, which never re-applies the binding, so the second submit goes without a body — no error. `wcs-validate` reports that form as `wcs/input-nested-write`.

**One element is one request at a time.** A new request on the same `<wcs-fetch>` aborts the one in flight, and a `trigger` that is still `true` drops a second `true` (the same value). So give each request that can overlap its own element — one per kind of change (create / update / delete), not one shared by every mutation — or two quick changes lose one of them. When the request it aborts is a change (any method but `GET`, `HEAD` and `OPTIONS`), the element warns `[wcs/fetch-request-superseded]`, naming it: it was aborted on the client, the server may have applied it, and its response is dropped.

**Field errors from the server** (a `422` with `{ errors: { name: "…" } }`) arrive in `error`: on an HTTP error `error` is `{ status, statusText, body }`, with the response body as text. Read them with a getter:

```js
get fieldErrors() {
  const e = this.submitError;
  if (!e?.body) return {};
  try { return JSON.parse(e.body).errors ?? {}; } catch { return {}; }
},
```

and bind `textContent: fieldErrors.name` next to the field. `error` goes back to `null` when the next request succeeds.

### 5. Infinite scroll with `<wcs-infinite-scroll>`

`<wcs-infinite-scroll>` is a sentinel placed after a list: it runs an existing `<wcs-fetch>` when it comes on screen.
Keep page numbers, next URLs, and response append behavior in `@wcstack/state`; this tag owns when the next page is asked for.

```html
<style>
  /* the sentinel needs a box of its own to be observed */
  wcs-infinite-scroll { display: block; min-height: 1px; }
</style>

<wcs-state>
  <script type="module">
    export default {
      pageSize: 20,
      page: 1, // the next page to ask for
      users: [],
      noMore: false,
      listLoading: false,
      listError: null,
      $eventTokens: ["pageArrived"],
      get nextUsersUrl() {
        return "/api/users?page=" + this.page + "&limit=" + this.pageSize;
      },
      $on: {
        pageArrived(state, event) {
          const { status, value } = event.detail;
          if (status < 200 || status >= 300) return; // a failure: the page number stays where it is
          state.users = state.users.concat(value);
          state.page = state.page + 1;
          if (value.length < state.pageSize) state.noMore = true; // a short page is the last one
        },
      },
    };
  </script>
</wcs-state>

<wcs-fetch
  id="next-page-fetch"
  manual
  data-wcs="url: nextUsersUrl; loading: listLoading; error: listError; eventToken.value: pageArrived">
</wcs-fetch>

<ul>
  <template data-wcs="for: users">
    <li data-wcs="textContent: users.*.name"></li>
  </template>
</ul>

<wcs-infinite-scroll
  target="next-page-fetch"
  root-margin="240px 0px"
  data-wcs="disabled: noMore">
</wcs-infinite-scroll>
```

Behavior rules:

- The sentinel coming on screen runs the target's request — also for the `url` it ran last: a user who scrolls away and back tries a failed request again.
- It does not run a request while the target `<wcs-fetch>` is `loading`.
- **With the sentinel still on screen, it runs the next request by itself** (since 4.24):
  - when the target's `url` is written or changed while no request is in flight — the first page (the sentinel usually reports before state has written `url`) and a filter that empties the list;
  - when a request ends and the `url` changed while it was in flight — a filter typed meanwhile — or it ended with no answer (aborted) and the `url` is another one;
  - when a request ends, the page has added rows and moved the `url` on — a tall window, a zoomed-out page, a short page: it goes on until the sentinel is off screen.

  It never runs a `url` again from there, so a failed request is not repeated: it waits for the user to scroll away and back, or for your retry (`trigger`). And a response that added no row ends it, whatever the page does to the `url` — a page that counts its page number up on an empty answer does not ask for ever. Up to 4.23 the element acted only on the sentinel coming on screen: the first page was often never loaded (the sentinel reported before state had written `url`, and the request was refused with `[wcs/command-not-ready]`), and a page that left the sentinel on screen was the last one.
- **Write the target's `url` from state**, as above, not as a static attribute for page 1: a static `url` lets the first request start before state has bound the element, and its answer can arrive before your `eventToken.value` handler is attached (Firefox).
- **When a filter changes, abort the page on its way.** A `manual` `<wcs-fetch>` does not abort on a new `url`: a page asked for the old filter still arrives, and its rows land in the new list. Bind `command.abort: $command.cancelPage` on the `<wcs-fetch>` and emit it first in the handler that changes the filter (a command runs at once), then empty the list and reset the page number — the element asks for the new list's first page:

  ```javascript
  setFilter(event) {
    this.$command.cancelPage.emit(); // the page on its way is another list's
    this.filter = event.target.value;
    this.users = [];
    this.page = 1;
    this.noMore = false;
  },
  ```
- **Put the sentinel right after the list, above a spinner or a message shown while a page loads**, so that only rows move it. A spinner inserted above it when a request starts pushes it down — out of its margin — and a scroll that goes on brings it back: to the element that is the sentinel coming on screen again, and it asks again for a request that failed in between.
- `once` is strict: after the first execution, changing attributes does not re-arm observation
- if `target` does not resolve, or resolves to a non-`<wcs-fetch>` element, nothing is loaded, and it warns `[wcs/infinite-scroll-target]` once per `target` value

Attributes:

- `target`: `id` of the `<wcs-fetch>` to run
- `root`: the scroll container — its `id`, or (since 4.24) a selector, as `<wcs-intersect root>` takes. Defaults to the viewport. Since 4.24, a root that is not found, or one that does not scroll (`overflow: visible` — everything inside it counts as on screen, and page after page is loaded), warns `[wcs/infinite-scroll-root]` once per value; before, the viewport took the place of a root that was not found without a word
- `root-margin`: preload distance. Passed to `IntersectionObserver.rootMargin`: each length with `px` or `%`. A length with no unit (`200`, `0 0 900 0` — a bare `0` too) is refused by the browser and nothing is loaded: since 4.24 the element warns `[wcs/root-margin-unit]` (the lint's code); before, the browser's exception came out of the element uncaught
- `threshold`: intersection threshold, `0` to `1`. Defaults to `0`
- `disabled`: stops observing
- `once`: disconnects after the first execution and does not re-arm afterwards

## State Surface vs Command Surface

`<wcs-fetch>` exposes two different kinds of properties.

### Output state (bindable async state)

These properties represent the result of the current request and are the main observable surface:

| Property | Type | Description |
|----------|------|-------------|
| `value` | `any` | Response data. **Reset to `null` on HTTP error** (status >= 400) |
| `loading` | `boolean` | `true` while a request is in flight |
| `error` | `WcsFetchHttpError \| Error \| null` | HTTP or network error |
| `status` | `number` | HTTP status code |
| `objectURL` | `string \| null` | Managed object URL for a `response-type="blob"` response; `null` otherwise. The previous URL is revoked on each new response and, since 5.3 (not released yet), when the element leaves the document (up to 5.2 it lived on until the next response), so it can be bound straight into `<img src>`. Show it where the element is |
| `errorInfo` | `WcsIoErrorInfo \| null` | Serializable failure taxonomy (stable `code` / `phase` / `recoverable`), or `null`. Additive — the `error` shape is unchanged; fires `wcs-fetch:error-info-changed` |

> **Note:** On an HTTP error, `value` is reset to `null` and `status` carries the
> error code. If you bind only `value` (without observing `error`), the previous
> successful value disappears when a request fails. Bind `error` to handle the
> failure case explicitly.

**Which response `value` holds, and when a request finished.** `value` is the last response until the next one lands: a new `url` does not clear it while the new request is in flight, and neither does an empty `url` (a route left, a getter that returned `null` meanwhile) — on the way back, the previous item's response is there until the new one arrives. A page that reads `value` as "the item this page shows" checks that it is (`v && v.id === this.entryId`). And `value` and `status` are state outputs: the same value written again fires no binding and no `$watch`, so a `$watch` on `status` sees the first `DELETE` that answers `204` and not the second. To act on every response, take the response event — `eventToken.value: done` with `$on: { done(state, event) { … } }`: `event` is `wcs-fetch:response`, whose `detail` is `{ value, status, objectURL }`, dispatched for every response, an HTTP error included, before `loading` turns `false` — or watch `loading` going from `true` to `false` and read `error`.

### Input / command surface

These properties control request execution from HTML, JS, or `@wcstack/state` bindings:

| Property | Type | Description |
|----------|------|-------------|
| `url` | `string` | Request URL |
| `body` | `any` | Request body (resets to `null` after `fetch()`) |
| `trigger` | `boolean` | One-way execution trigger |
| `manual` | `boolean` | Disables auto-fetch on connect / URL change |

**`null` and `undefined`.** The inputs backed by an attribute (`url`, `method`, `target`, `manual`, `responseType`) take `null` as "clear": the attribute is removed and the input falls back to its default. `undefined` means "no value supplied": the attribute goes back to what it was before the first write — the value written in the markup, or none. Neither is ever written as the string `"null"` / `"undefined"`. (`@wcstack/state` writes `undefined` after a value since 5.0, as React 19 does when a prop that had a value is removed; a direct assignment can too.) `body` takes both as "no JS body"; `trigger` ignores both.

### A url with the command

`fetch(url, init)` runs one request with what it is given, and leaves the element's attributes as they are. It is what a command token carries (since 4.24):

```html
<wcs-fetch manual data-wcs="command.fetch: $command.loadUsers; value: users"></wcs-fetch>
```

```javascript
loadPage(event, page) {
  this.$command.loadUsers.emit("/api/users?page=" + page);
},
save() {
  this.$command.saveUser.emit("/api/users/" + this.user.id, { method: "PUT", body: this.user });
},
```

- `url` is this request's: a string, or (since 4.26) a `URL`. With none — or with something else in its place — the element's own `url` is fetched (with none, nothing), and `init` is ignored. The event an `onclick: $command.x` binding emits first, and an empty string, are ignored silently. Since 4.26, any other value — a number, an object: the id of a row emitted where the url goes — warns `[wcs/fetch-url-argument]`, once per element for each kind of value, saying what was given; up to 4.25 nothing was said, and with no `url` on the element nothing happened.
- `init.method` replaces the element's `method`; `init.headers` are added to the `<wcs-fetch-header>` ones (a same name replaces it); `init.body` is sent in place of the element's `body`, which is then kept for the next request.
- **Why it exists.** Up to `@wcstack/state` 4.x a command ran before the bindings of its update. With `url: pageUrl; command.fetch: $command.load`, a handler that changed what `pageUrl` reads and emitted `load` in the same breath fetched the url **before** the change — the list was one page behind, and nothing said so. Since 5.0 the state applies the element's inputs written before the emit first, so that form fetches the new url too; giving the url to the command works on every release. Up to 4.23 `fetch()` ignored its arguments.
- A url given this way counts as the last one fetched: the binding that writes the same url to the element afterwards does not fetch it again.

## CSS styling with `:state()`

`<wcs-fetch>` reflects two boolean output states onto its
[`ElementInternals` `CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet),
so you can style it directly from CSS with the `:state()` pseudo-class — no
`data-wcs` binding or extra class toggling required.

| State | On when |
|-------|---------|
| `loading` | `wcs-fetch:loading-changed` fires with `true` (cleared on `false`) |
| `error` | `wcs-fetch:error` fires with a non-`null` detail (cleared on `null`) |

```css
wcs-fetch:state(loading) ~ .spinner { display: block; }
wcs-fetch:state(loading) ~ .spinner { display: none; } /* default */

form:has(wcs-fetch:state(error)) .banner { display: block; }
```

Unlike attributes or classes, `:state()` cannot be written from outside the
element, so there is no risk of confusing this output state with an input.

**Browser support** (`:state(x)` syntax): Chrome/Edge 125+, Safari 17.4+,
Firefox 126+. In older browsers the states are simply never set — `:state()`
selectors never match, but `<wcs-fetch>` itself keeps working normally
(graceful degradation, never-throw).

**SSR**: `:state()` cannot be serialized into HTML, so server-rendered markup
never carries these states on first paint (`@wcstack/server` is unaffected).
If you need to style the pre-hydration gap, pair your rule with
`wcs-fetch:not(:defined)` instead.

### Debugging

Custom states are invisible in DevTools' Elements panel and `attachInternals()`
cannot be called twice, so there is no console way to inspect them directly.
Two debug-only aids are provided for that:

- `el.debugStates` — a **snapshot** array of the currently-on state names
  (e.g. `["loading"]`). It is not part of `wc-bindable` (not a bind target)
  and its shape is not a guaranteed contract — use it for debugging only.
- The `debug-states` attribute (opt-in, default off) mirrors state changes
  onto `data-wcs-state-loading` / `data-wcs-state-error` attributes on the
  element, so the Elements panel highlights them as they toggle:

  ```html
  <wcs-fetch url="/api/users" debug-states></wcs-fetch>
  ```

**Write your CSS against `:state()`, not `data-wcs-state-*`.** The mirrored
attributes exist purely to make state changes visible while debugging with
DevTools open; they are not a supported styling hook.

## Architecture

`@wcstack/fetch` follows the CSBC architecture.

### Core: `FetchCore`

`FetchCore` is a pure `EventTarget` class.
It contains:

- HTTP execution
- abort control
- async state transitions
- `wc-bindable-protocol` declaration for observable state and callable commands

It can run headlessly in any runtime that supports `EventTarget` and `fetch`.

### Shell: `<wcs-fetch>`

`<wcs-fetch>` is a thin `HTMLElement` wrapper around `FetchCore`.
It adds:

- attribute / property mapping
- DOM lifecycle integration
- declarative execution helpers such as `trigger`
- `wc-bindable-protocol` inputs for DOM-facing configuration and command properties

This split keeps the async logic portable while allowing DOM-based binding systems such as `@wcstack/state` to interact with it naturally.

### Target injection

The Core dispatches events directly on the Shell via **target injection**, so no event re-dispatch is needed.

## Headless Usage (Core only)

`FetchCore` can be used standalone without the DOM. Since it declares `static wcBindable`, you can use `@wc-bindable/core`'s `bind()` to subscribe to its state — the same way framework adapters work:

```typescript
import { FetchCore } from "@wcstack/fetch";
import { bind } from "@wc-bindable/core";

const core = new FetchCore();

const unbind = bind(core, (name, value) => {
  console.log(`${name}:`, value);
});

await core.fetch("/api/users");

unbind();
```

This works in Node.js, Deno, Cloudflare Workers — anywhere `EventTarget` and `fetch` are available.

The structural Core surface is normative across wcstack IO nodes ([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.md)); to bind it into signals with no element at all, see [@wcstack/signals — Binding a Core directly](../signals/README.md#binding-a-core-directly-no-element).

## Capability & error taxonomy

**`errorInfo`** is an additive wc-bindable property (see the property tables
above): the existing `error` property/event shape is **unchanged**, and `errorInfo`
projects the last failure's serializable taxonomy (`WcsIoErrorInfo`, shape under
[TypeScript Types](#typescript-types)) so DevTools and adopters can classify
failures without any breaking change.

Two related signals are **Core-only opt-in getters** on `FetchCore` (not
`wc-bindable` properties, so not `data-wcs` bind targets):

| Getter | Type | Description |
|--------|------|-------------|
| `supported` | `boolean` | Whether the required capability (`web.fetch`) is available **now** — call-time feature detection, not User-Agent |
| `platformAssessment` | `PlatformAssessment` | Full capability assessment (availability / readiness / preconditions), probed at call time |

Feature detection runs just before a request starts, never at module load (so
importing `FetchCore` stays safe under SSR / workers):

- If `web.fetch` is **missing** (old runtime / some SSR / headless), `fetch()`
  does **not** start — it surfaces `errorInfo.code === "capability-missing"` and
  sets `error` to a matching message (no generic network-error path).
- If `web.abort-controller` is **missing**, the request runs **degraded** (no
  native abort signal); supersede / dispose still work, and
  `platformAssessment.readiness` becomes `"degraded"`.

## URL Observation

By default, `<wcs-fetch>` automatically executes a request when:

1. it is connected to the DOM and `url` is set
2. the `url` changes — back to the url it fetched last as well, once the url was empty in between (a route left and entered again, a getter that returned `null` meanwhile), whether that request succeeded or failed

Rewriting the url it fetched last, with nothing in between, is not a change (a re-evaluation writes every input again): use `trigger` or `fetch()` to send it again.

The method stays what it is set to, and a `body` is sent once. So an element that loads by url and posts by `method` + `body` + `trigger` sends the next url change as a `POST` with no body. It warns when it does (`[wcs/fetch-auto-unsafe]`): give loading and each change its own `<wcs-fetch>`.

A second send needs its body written again. A binding does not write a value equal to the one it wrote last, so a retry that writes the same JSON string never reaches the element, and the `POST` goes out with no body. Write a new object each time (`this.payload = { ...entry }`) — an object is always a change — or `null` between two sends. Since 4.23 a `POST`, `PUT` or `PATCH` that a `trigger` or `fetch()` sends with no body, after a request of the same element that had one, warns once (`[wcs/fetch-body-gone]`); up to 4.22 it said nothing.

**Moved, not removed.** Since 4.23 a `<wcs-fetch>` the browser moves with `moveBefore()` — in a list row `@wcstack/state` reorders, in Chromium 133+ and Firefox 144+ — keeps its request in flight; up to 4.22 the move aborted it without a word and, with a url, sent it again. Where the element is taken out and put back (Safari, `insertBefore`), it is disconnected, as before ([docs/timing-and-firing-contract.md §25](../../docs/timing-and-firing-contract.md)).

If a request is already in flight when the URL changes, the previous request is automatically aborted before the new one starts.

Set the `manual` attribute to disable auto-fetch and control execution explicitly via `fetch()` or `trigger`.

> **Note (since v1.13):** Auto-fetch is deferred to a microtask instead of firing
> synchronously. Multiple input writes in the same tick (e.g. a `...:` spread
> writing `url` and `manual` in sequence) collapse into a single decision made
> against the final element state, and rewriting an unchanged `url` does not
> refetch. To await the connect-time fetch, use `connectedCallbackPromise` —
> reading `promise` synchronously right after `appendChild` returns the initial
> resolved promise, not the auto-fetch. Explicit triggers (`fetch()`, `trigger`,
> the `fetch` command) are unaffected and still run immediately.

To await a request the element started later — a `url` a binding wrote after it connected — read `pendingPromise`: the request in flight (or about to start), settled whether it succeeds or fails, or `null` when there is none. Since 4.3, [`@wcstack/server`](../server/README.md#custom-element-waiting) waits for it before it serializes a page (the class declares `static hasPendingPromise = true`). Since 5.2, [`@wcstack/server-lite`](../server-lite/README.md#wcs-fetch-and-wcs-router) does the same without a DOM, with `fetchElements` from `@wcstack/fetch/server-lite`.

## Programmatic Usage

```javascript
const fetchEl = document.querySelector("wcs-fetch");

// Set body via JS API (takes priority over <wcs-fetch-body>)
fetchEl.body = { name: "Tanaka" };
await fetchEl.fetch();
// Note: body is automatically reset to null after fetch().
// Set it again before each call if needed.

console.log(fetchEl.value);   // response data
console.log(fetchEl.status);  // HTTP status code
console.log(fetchEl.loading); // boolean
console.log(fetchEl.error);   // error info or null
console.log(fetchEl.body);    // null (reset after fetch)
```

## HTML Replace Mode

`<wcs-fetch>` can also replace a target element's `innerHTML` when `target` is set.

```html
<div id="content">Initial content</div>
<wcs-fetch url="/api/partial" target="content"></wcs-fetch>
```

This mode is useful for simple fragment loading, but it is separate from the main **state-driven** usage with `@wcstack/state`.

> **Security note:** The response is assigned directly to `targetElement.innerHTML`
> without sanitization. Only use `target` with fragments from a trusted endpoint
> you control. Untrusted HTML can carry XSS payloads (e.g. event-handler
> attributes). For untrusted or user-influenced content, bind `value` into state
> and render through `@wcstack/state` text bindings instead.

To sanitize the response, install a Trusted Types policy — it is applied on every
engine, not only where Trusted Types is enforced:

```js
import { setTrustedTypesPolicy } from "@wcstack/fetch";

// RETURN_TRUSTED_TYPE returns a TrustedHTML where Trusted Types exists and a plain
// string elsewhere. A policy that returns a bare string is rejected under enforcement.
setTrustedTypesPolicy({
  createHTML: (html) => DOMPurify.sanitize(html, { RETURN_TRUSTED_TYPE: true }),
});
```

Under `require-trusted-types-for 'script'` this mode **requires** such a policy:
`@wcstack/fetch` never signs a response with an identity policy, because that would
disable the very rule the page asked for. See [csp.md](../../docs/csp.md) section 7.

## Optional DOM Triggering

If `autoTrigger` is enabled (default), clicking an element with `data-fetchtarget` triggers the corresponding `<wcs-fetch>` element:

```html
<button data-fetchtarget="user-fetch">Load Users</button>
<wcs-fetch id="user-fetch" url="/api/users"></wcs-fetch>
```

Event delegation is used — works with dynamically added elements. The `closest()` API handles nested elements (e.g., icon inside a button).

A matched click calls `event.preventDefault()` before triggering the fetch, so the
element's default action is suppressed. This is intentional for the common case of
firing a request without navigating. Avoid putting `data-fetchtarget` on an element
whose default action you also want (e.g. a real `<a href>` link or a form-`submit`
button) — the navigation/submit will be cancelled. Use a plain `<button type="button">`.

If the target id does not match any element, or the matched element is not a `<wcs-fetch>`, the click is silently ignored.

This is a convenience feature.
In wcstack applications, **state-driven triggering via `trigger`** is usually the primary pattern.

## Elements

### `<wcs-fetch>`

| Attribute | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | `string` | — | Request URL |
| `method` | `string` | `GET` | HTTP method |
| `target` | `string` | — | DOM element id for HTML replace mode |
| `manual` | `boolean` | `false` | Disable auto-fetch |
| `response-type` | `"auto" \| "json" \| "text" \| "blob" \| "arrayBuffer"` | `auto` | How to read the response body. `auto` sniffs Content-Type; `blob` additionally publishes a managed `objectURL`. `target` (HTML-replace) overrides this A `HEAD` request and a `204` / `205` response have no body: `value` is `null` and `status` is set, whatever the type. Since 4.26 that holds for `204` / `205` under `auto` and `json` too — up to 4.25 a `204` labelled `Content-Type: application/json` was read as JSON and reported as a network failure (`status` 0, `errorInfo.code` `network`); set `response-type="text"` on a page pinned to 4.25 or earlier. |

| Property | Type | Description |
|----------|------|-------------|
| `value` | `any` | Response data |
| `loading` | `boolean` | `true` while request is in flight |
| `error` | `WcsFetchHttpError \| Error \| null` | Error info |
| `status` | `number` | HTTP status code |
| `objectURL` | `string \| null` | Managed object URL for a `response-type="blob"` response; `null` otherwise |
| `errorInfo` | `WcsIoErrorInfo \| null` | Serializable failure taxonomy (stable `code` / `phase` / `recoverable`), or `null` |
| `responseType` | `"auto" \| "json" \| "text" \| "blob" \| "arrayBuffer"` | Response body interpretation (backs the `response-type` attribute) |
| `body` | `any` | Request body (resets to `null` after `fetch()`) |
| `trigger` | `boolean` | Set to `true` to execute fetch |
| `manual` | `boolean` | Explicit execution mode |

| Method | Description |
|--------|-------------|
| `fetch(url?, init?)` | Execute the HTTP request. With no argument, the element's own. Since 4.24, `url` and `init` (`{ method?, headers?, body? }`) are for that request only — see [A url with the command](#a-url-with-the-command) |
| `abort()` | Cancel the in-flight request |

### `<wcs-fetch-header>`

Defines a request header. Place it as a child of `<wcs-fetch>`. It is read when a request starts.

| Attribute / property | Type | Description |
|-----------|------|-------------|
| `name` | `string` | Header name |
| `value` | `string` | Header value. Without a `value` attribute the header is not sent (an empty `value=""` is) |

`name` and `value` are also properties, reflected to the attributes (`null` removes the attribute, `undefined` restores the one in the markup), so a header can come from state:

```html
<wcs-fetch url="/api/me" data-wcs="...: me">
  <wcs-fetch-header name="Authorization" data-wcs="value: authHeader"></wcs-fetch-header>
</wcs-fetch>
<!-- get authHeader() { return this.token ? `Bearer ${this.token}` : null; } -->
```

While `authHeader` is `null` the request goes out with no `Authorization` header at all. **A request that needs state — a token, an id — should also get its `url` from state** (`data-wcs="url: meUrl"` with a getter that is `null` until the token is there): the I/O packages load before `@wcstack/state`, so a `<wcs-fetch>` with a literal `url` fetches on a page load before state has set the header — inside route content too.

### `<wcs-fetch-defaults>`

Since 5.1. Headers for every `<wcs-fetch>` request of the page to its own origin: an `Accept` the server decides its answer by, a CSRF token. Put the `<wcs-fetch-header>`s directly in it, near the start of `<body>`:

```html
<wcs-fetch-defaults>
  <wcs-fetch-header name="Accept" value="application/json"></wcs-fetch-header>
  <wcs-fetch-header name="X-CSRF-Token" data-wcs="value: csrfToken"></wcs-fetch-header>
</wcs-fetch-defaults>
```

- **Same origin only.** A request to another scheme, host or port gets none of them, so a token does not reach a third party because a `url` changed. The URL is resolved as the browser resolves it (`<base href>` included). Give such a request its headers in its own `<wcs-fetch>`. A redirect is the browser's: it carries a request's headers on, to another origin too (except `Authorization`), as it does for any header.
- It covers the whole document, elements inside a shadow root and `<wcs-infinite-scroll>`'s requests included. `<wcs-upload>` does not read it: use `<wcs-upload-header>`.
- A `<wcs-fetch>`'s own `<wcs-fetch-header>` replaces the default of the same name, and a command's `init.headers` replaces both. Names are compared without case.
- It is read when a request starts, so a bound value is the one of that moment, and a header without a `value` is not sent. With several `<wcs-fetch-defaults>`, the one connected last wins.
- It does not retry: a 401 or a 419 comes back in `error` as before.

Laravel answers a failed validation with a redirect, not a 422, when `Accept` does not ask for JSON; without the header above the page it leads to arrives as a success.

### `<wcs-fetch-body>`

Defines the request body. Place it as a child of `<wcs-fetch>`.

| Attribute | Type | Default | Description |
|-----------|------|---------|-------------|
| `type` | `string` | `application/json` | Content-Type |

The body content is taken from the element's text content.

Example:

```html
<wcs-fetch url="/api/users" method="POST">
  <wcs-fetch-header name="Authorization" value="Bearer token123"></wcs-fetch-header>
  <wcs-fetch-header name="Accept" value="application/json"></wcs-fetch-header>
  <wcs-fetch-body type="application/json">
    {"name": "Tanaka", "email": "tanaka@example.com"}
  </wcs-fetch-body>
</wcs-fetch>
```

**Defining the tags yourself.** `@wcstack/fetch/auto` defines all its tags. A page that defines them itself — an autoloader's wrapper module, a scoped registry — has to define the helper tags too: since 4.6 the package exports their classes, `WcsFetchHeader` and `WcsFetchBody` (and `WcsFetchDefaults` since 5.1), beside `WcsFetch` and `WcsInfiniteScroll`. An undefined `<wcs-fetch-header>` or `<wcs-fetch-body>` is a plain element, and its header or body is not sent; `<wcs-fetch>` then warns once (`[wcs/fetch-helper-undefined]`). For the autoloader, a wrapper that imports `/auto` defines every tag at once ([autoloader README](../autoloader/README.md#loading-wcstacks-own-tags)).

## wc-bindable-protocol

Both `FetchCore` and `<wcs-fetch>` declare `wc-bindable-protocol` compliance, making them interoperable with any framework or component that supports the protocol.

The declaration follows the full wc-bindable interface model — three independent surfaces:

- **`properties`** — observable outputs that `bind()` subscribes to (`value`, `loading`, `error`, `status`, `objectURL`, `errorInfo`, and the Shell's `trigger`)
- **`inputs`** — the settable surface (`url`, `method`, …); declarative metadata that tooling, codegen, and remote proxying read
- **`commands`** — invocable methods (`fetch`, `abort`); a binding system such as `@wcstack/state` can invoke them by name

Per the protocol, only `properties` is interpreted by core `bind()`; `inputs` / `commands` (and the `attribute` / `async` hints) are descriptive. They do **not** create implicit two-way data flow.

### Core (`FetchCore`)

`FetchCore` declares the bindable async state that any runtime can subscribe to, plus its portable input/command surface:

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "value",   event: "wcs-fetch:response",
      getter: (e) => e.detail.value },
    { name: "loading", event: "wcs-fetch:loading-changed" },
    { name: "error",   event: "wcs-fetch:error" },
    { name: "status",  event: "wcs-fetch:response",
      getter: (e) => e.detail.status },
    { name: "objectURL", event: "wcs-fetch:response",
      getter: (e) => e.detail.objectURL },
    { name: "errorInfo", event: "wcs-fetch:error-info-changed" },
  ],
  inputs: [
    { name: "url" },
    { name: "method" },
  ],
  commands: [
    { name: "fetch", async: true },
    { name: "abort" },
  ],
};
```

Headless consumers call `core.fetch(url)` directly — no `trigger` needed.

### Shell (`<wcs-fetch>`)

The Shell extends the Core declaration with the `trigger` output and the DOM-driven input surface; `commands` (`fetch` / `abort`) are inherited unchanged:

```typescript
static wcBindable = {
  ...FetchCore.wcBindable,
  properties: [
    ...FetchCore.wcBindable.properties,
    { name: "trigger", event: "wcs-fetch:trigger-changed" },
  ],
  inputs: [
    { name: "url" },
    { name: "method" },
    { name: "target" },
    { name: "manual" },
    { name: "body" },
    { name: "responseType" },
    { name: "trigger" },
  ],
};
```

The Shell's inputs intentionally carry no `attribute` hint: each setter (`url`, `method`, `target`, `manual`, `responseType`) already reflects to its attribute, so a binding system that mirrors `inputs[].attribute` would set the attribute twice.

## TypeScript Types

```typescript
import type {
  WcsFetchHttpError, WcsFetchCoreValues, WcsFetchValues, WcsIoErrorInfo
} from "@wcstack/fetch";
```

```typescript
// HTTP error (status >= 400)
interface WcsFetchHttpError {
  status: number;
  statusText: string;
  body: string;
}

// Serializable failure taxonomy (value of the `errorInfo` property)
interface WcsIoErrorInfo {
  code: string; // stable: "capability-missing" | "invalid-argument" | "network" | "http-error" | "timeout" | "aborted"
  phase: "probe" | "start" | "execute" | "decode" | "commit" | "dispose";
  recoverable: boolean;
  capabilityId?: string;
  message: string;
}

// Core (headless) — 6 async state properties
// T defaults to unknown; pass a type argument for typed `value`
interface WcsFetchCoreValues<T = unknown> {
  value: T;
  loading: boolean;
  error: WcsFetchHttpError | Error | null;
  status: number;
  objectURL: string | null; // managed object URL for a responseType:"blob" response, else null
  errorInfo: WcsIoErrorInfo | null; // last failure's serializable taxonomy, else null
}

// Shell (<wcs-fetch>) — extends Core with trigger
interface WcsFetchValues<T = unknown> extends WcsFetchCoreValues<T> {
  trigger: boolean;
}
```

## Why this works well with `@wcstack/state`

`@wcstack/state` uses path strings as the only contract between UI and state.
`<wcs-fetch>` fits this model naturally:

- state computes `url`
- `<wcs-fetch>` executes the request
- async results return as `value`, `loading`, `error`, `status`
- UI binds to those paths without writing fetch glue code

This makes async processing look like ordinary state updates.

## Framework Integration

Since `<wcs-fetch>` exposes a CSBC `wc-bindable-protocol` contract, it works with any framework through thin adapters from `@wc-bindable/*`.

### React

```tsx
import { useWcBindable } from "@wc-bindable/react";
import type { WcsFetchValues } from "@wcstack/fetch";

interface User { id: number; name: string; }

function UserList() {
  const [ref, { value: users, loading, error }] =
    useWcBindable<HTMLElement, WcsFetchValues<User[]>>();

  return (
    <>
      <wcs-fetch ref={ref} url="/api/users" />
      {loading && <p>Loading...</p>}
      {error && <p>Error</p>}
      <ul>
        {users?.map((user) => (
          <li key={user.id}>{user.name}</li>
        ))}
      </ul>
    </>
  );
}
```

### Vue

```vue
<script setup lang="ts">
import { useWcBindable } from "@wc-bindable/vue";
import type { WcsFetchValues } from "@wcstack/fetch";

interface User { id: number; name: string; }

const { ref: users, values } = useWcBindable<HTMLElement, WcsFetchValues<User[]>>();
</script>

<template>
  <wcs-fetch ref="users" url="/api/users" />
  <p v-if="values.loading">Loading...</p>
  <p v-else-if="values.error">Error</p>
  <ul v-else>
    <li v-for="user in values.value" :key="user.id">{{ user.name }}</li>
  </ul>
</template>
```

Name the template ref statically (`ref="users"`): in `<script setup>` a `:ref="…"` binding gets the ref unwrapped, `null`, and the adapter never binds.

### Svelte

```svelte
<script>
import { wcBindable } from "@wc-bindable/svelte";

let users = $state(null);
let loading = $state(false);
</script>

<wcs-fetch url="/api/users"
  use:wcBindable={{ onUpdate: (name, v) => {
    if (name === "value") users = v;
    if (name === "loading") loading = v;
  }}} />

{#if loading}
  <p>Loading...</p>
{:else if users}
  <ul>
    {#each users as user (user.id)}
      <li>{user.name}</li>
    {/each}
  </ul>
{/if}
```

### Solid

```tsx
import { createWcBindable } from "@wc-bindable/solid";
import type { WcsFetchValues } from "@wcstack/fetch";

interface User { id: number; name: string; }

function UserList() {
  const [values, directive] = createWcBindable<WcsFetchValues<User[]>>();

  return (
    <>
      <wcs-fetch ref={directive} url="/api/users" />
      <Show when={!values.loading} fallback={<p>Loading...</p>}>
        <ul>
          <For each={values.value}>{(user) => <li>{user.name}</li>}</For>
        </ul>
      </Show>
    </>
  );
}
```

### Vanilla — `bind()` directly

```javascript
import { bind } from "@wc-bindable/core";

const fetchEl = document.querySelector("wcs-fetch");

bind(fetchEl, (name, value) => {
  console.log(`${name} changed:`, value);
});
```

## Configuration

```javascript
import { bootstrapFetch } from "@wcstack/fetch";

bootstrapFetch({
  autoTrigger: true,
  triggerAttribute: "data-fetchtarget",
  tagNames: {
    fetch: "wcs-fetch",
    fetchHeader: "wcs-fetch-header",
    fetchBody: "wcs-fetch-body",
    fetchDefaults: "wcs-fetch-defaults",
  },
});
```

`bootstrapFetch()` throws on an option it does not have, on a value whose type differs from the option's default (`null`, or an array where an object is expected, included), and on a `tagNames` key it does not define or a tag name that is not a string. It checks every option before applying any, so nothing is applied when it throws. An option whose value is `undefined` is skipped.

## Design Notes

- `value`, `loading`, `error`, `status`, `objectURL`, and `errorInfo` are **output state**
- `url`, `body`, `response-type`, and `trigger` are **input / command surface**
- `response-type` (default `auto`) selects how the response body is read; `blob` additionally publishes a managed `objectURL` (revoked on each new response / dispose). `target` (HTML-replace mode) overrides it
- `trigger` is intentionally one-way: writing `true` executes, reset emits completion. Writing `true` while `url` is empty is ignored (no fetch, no event, flag stays `false`); since 4.5 it warns (`[wcs/command-not-ready]`), once until a request is sent again (since 4.8; before, once per element) — in one `data-wcs`, write `trigger` after `url`, since bindings apply in the order written. On an update the order is the one the paths were written in, across elements too, and a `trigger` sends the inputs, headers and body the element has when it is applied ([Manual execution with `trigger`](#3-manual-execution-with-trigger))
- on an HTTP error (status >= 400), `value` is reset to `null` while `status` carries the error code — a `value`-only binding loses its previous value, so bind `error` to detect failures
- on a network error (no HTTP response — DNS failure, offline, CORS, etc.), `value` is reset to `null` and `status` to `0`; `error` holds the thrown `Error`. Like HTTP errors, a previous successful value/status does not linger
- `method="HEAD"` skips response-body reading by spec (no body); `value` stays `null` and only `status` is surfaced
- `body` is reset to `null` after each `fetch()` call — set it again before each submission
- `manual` is useful when execution timing should be controlled explicitly
- HTML replace mode is optional; the primary wcstack pattern is state-driven binding

## License

MIT
