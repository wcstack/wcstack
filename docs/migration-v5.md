# Preparing for 5.0 (from 4.x)

- **Status**: a draft. 5.0 is not released; **5.0.0-rc.2 is on npm `next`** since 2026-12-20 (rc.1 since 2026-12-06) (`npm install @wcstack/state@next`, or `https://esm.run/@wcstack/state@next/auto`), and a page can be tried on it. This is what 4.34 announces: the defaults 5.0 changes, how a page learns that it is affected, and what to write so that the page does the same before and after. The decisions are in [v5-direction-2026-11.md](./v5-direction-2026-11.md) (ja) §8; a section marked *not final* may still move.
- **日本語**: [migration-v5.ja.md](./migration-v5.ja.md)

5.0 adds no feature and does not rewrite the engine. It changes the defaults that the [mistake catalogue](./mistake-catalogue.md) shows authors fall into, so that the page as most people write it is the page that works. A page that already writes around a trap — `#prevent`, `#init=element`, `$listKeys` — is not affected by that change.

## How to prepare

1. **Run the page on 4.34 with a full entry** (`@wcstack/state` or `/auto`) and read the console. A page that does something 5.0 changes is told once, as `[wcs/v5-migration]`, when it does it; the text ends with the section of this guide. A `/core` page installs the add-on to hear them:

   ```js
   import { installFeatures } from "@wcstack/state/core";
   import v5Migration from "@wcstack/state/features/v5-migration";
   installFeatures([v5Migration]);
   ```

2. **Run the lint** (`npx @wcstack/lint`, or the VS Code extension). What can be read from the markup and the scripts alone is reported as `wcs/v5-migration` (info), and the rules that already name a trap say that 5.0 changes it.
3. **Write the form that works in both.** Every section below gives one. Nothing here needs 5.0: each form is valid on 4.x today.

The add-on changes nothing a page does and adds nothing to the core (`core.min.js` is the same size). 5.0 removes it: a page that installs it by name takes it out before it upgrades ([v5-migration-removed](#v5-migration-removed)).

What it does not see: the notices about an element's own bindings (a stored value, a `trigger`, a handle, `attr.on*:`) look at the elements of the page and of content a router or a binder hands over later, not at those inside a `for:` or an `if:`. And it tells only what a page can write differently today — the sections say where that leaves a case out (a getter's list, a path with a setter).

## What changes

| Change in 5.0 | Told at run time | Section |
|---|---|---|
| Rows are matched by `id` | an assigned list given other objects with the ids its rows had | [rows-by-id](#rows-by-id) |
| The stored value wins the first sync; a key that is not stored leaves the seed | `<wcs-storage>` overwritten at the first sync; a seed the first sync replaced by `null` | [storage-first-sync](#storage-first-sync), [storage-missing-key](#storage-missing-key) |
| An element wins the first sync of its `trigger` | a `trigger:` whose slot is true when the page is bound | [trigger-first-sync](#trigger-first-sync) |
| `onsubmit:` prevents the submission of a form with neither `action` nor `method` | a form the browser sent because nothing prevented it | [submit-default](#submit-default) |
| A `*` in `$postUpdate` is every row | `$postUpdate` called with a `*` | [post-update-wildcard](#post-update-wildcard) |
| A two-way `value:` on a number input writes a number | a number input that wrote a string over a number | [number-input](#number-input) |
| `javascript:` URLs and `attr.on*:` are refused | a bound `href` / `src` given a `javascript:` URL; an `attr.on*:` binding | [javascript-url](#javascript-url), [attr-on](#attr-on) |
| A handle is not bound to a path of the state | a `semantics: "handle"` output bound to a path | [handle-as-value](#handle-as-value) |
| A binding's failure reaches `reportError()` even with `$errorCallback` | a binding that failed in a state with `$errorCallback` | [error-callback](#error-callback) |
| A binding a custom element refuses fails alone, whenever the element's class arrives | — | [binding-fails-alone](#binding-fails-alone) |
| `$behavior`'s `sameValueGuard` and `enableDirectionalInitialSync` are removed | a state that sets one to `false` | [behavior-removed](#behavior-removed) |
| `undefined` is written to an element's input | `[wcs/input-undefined]` (since 4.17) | [undefined-input](#undefined-input) |
| An `on*:` handler listens on its element; delegation is opt-in | `[wcs/delegated-current-target]`, when a handler throws | [event-delegation](#event-delegation) |
| The router derives no basename | `[wcs/base-href-missing]` | [base-href](#base-href) |
| A form that posts under the router's basename is sent to the server (since 4.35) | — | [post-form](#post-form) |
| `<wcs-storage>` takes its key as `storage-key` only | `<wcs-storage>` given a `key` | [storage-key](#storage-key) |
| `<wcs-ws>` and `<wcs-sse>` vary the wait before a reconnect by ±50% | — | [reconnect-jitter](#reconnect-jitter) |
| An element's inputs are applied before its `trigger:` and `radio:`; a command is called with the inputs written before it | — (lint) | [inputs-before-commands](#inputs-before-commands) |
| `on…: $command.x` emits with no arguments | — (lint) | [command-event-argument](#command-event-argument) |
| A command that throws leaves a rejected promise in `emit()`'s result | — | [command-completion](#command-completion) |
| A custom element in a row or a branch gets its inputs after it connects | — | [input-after-connect](#input-after-connect) |
| `#sync=` is removed | — (lint) | [sync-removed](#sync-removed) |
| A state that is not an object fails the element's initialization | `#56`, which says what it got | [state-object](#state-object) |
| On a server, each render has its own options and layout files | — | [server-per-render](#server-per-render) |
| The packages that run on Node declare Node 22 or later | npm, on install | [node-22](#node-22) |
| The `v5-migration` add-on is removed | — (lint) | [v5-migration-removed](#v5-migration-removed) |

---

<a id="rows-by-id"></a>
## Rows are matched by `id`

- **4.x**: a row is its item, by reference. A list fetched again holds new objects, so every row is made again: what the page put in a row that no binding writes — typed text, the focus, an open `<details>` — is gone. `$listKeys: { items: "id" }` keeps the rows of a list that is *assigned* (it merges the new objects into the old ones); it does nothing for a list a getter returns.
- **5.0**: when every item of the new list is a plain object with an `id`, and no `id` repeats, a row whose item has the `id` of an old row keeps that row — its DOM, and what the page put in it — for an assigned list and for a getter's. The item in the state is the new object. A list with an item that has no `id`, a repeated `id`, or an item that is not a plain object is matched by reference, as today, without an error. An explicit `$listKeys` goes on working as it does. There is no option to turn the default off.
- **Affected**: a page that leans on rows being made again — an element that starts over in its `connectedCallback`, an animation that runs when a row is inserted. Give such a row a new `id` when it should be new.
- **Told**: `[wcs/v5-migration]` when a list that is assigned is given other objects with ids its rows had. A getter's list is not told: 4.x has nothing to write for it.
- **For both**: `$listKeys: { "<list>": "id" }` where the list is assigned. A list a getter returns has no such form — `$listKeys` on a getter does nothing (`[wcs/list-keys-getter]`): its rows are made again on 4.x and kept on 5.0. Where the getter only passes on a list that is assigned (`get orders() { return this.fetched ?? []; }`), key that list.

<a id="storage-first-sync"></a>
## The stored value wins the first sync

- **4.x**: a two-way member's first sync is won by the state unless the binding says `#init=element`. A `<wcs-storage>` has loaded its stored value by the time the page is bound; the state then writes what the path started with, and the element saves that over the stored value — on every load. The lint reports it (`wcs/storage-seed-clobber`, error).
- **5.0**: the first sync of `<wcs-storage>`'s `value` is won by the element. The element declares the input `initial: "target"` and the state reads it — a hint proposed to the wc-bindable protocol ([wc-bindable-protocol#67](https://github.com/wc-bindable-protocol/wc-bindable-protocol/issues/67); [spec-proposal-initial-authority-and-command-conditions.md](./spec-proposal-initial-authority-and-command-conditions.md) (ja)); an element of your own can declare it too. A binding that wants the state to win says `#init=state`. The lint's `wcs/storage-seed-clobber` speaks only on a page that pins the state or `@wcstack/storage` to 4.x.
- **Told** (4.34): `[wcs/v5-migration]` when the element holds a stored value other than what the path starts with — when the page is bound, or, for an element whose package loads after that, when the element is defined (the state's bindings wait for the definition, so nothing is written yet).
- **For both**: `value#init=element: <path>`, with the path started as `null`.

<a id="storage-missing-key"></a>
## A key that is not stored leaves the seed

- **4.x**: with `value#init=element`, a key that is not stored reads `null`, and the first sync puts that `null` in place of what the path started with: `cart: []` becomes `null`, a `for: cart` draws nothing, and code that reads `this.cart.length` throws. The lint reports it (`wcs/storage-init-seed`, warning).
- **5.0**: a key that is not stored reads `undefined`, which leaves the seed as it is; the first sync then writes the seed to the element, which saves it (as 4.x's default did). `remove()` and a removal in another tab read `undefined` too; a `null` written stays `null` until the next load. The lint's `wcs/storage-init-seed` speaks only on a page pinned to 4.x.
- **Told** (4.34): `[wcs/v5-migration]` when the first sync writes `null` over a seed other than `null`. A path that is a getter and a setter — several fields saved as one value, the storage README's accessor pair — is not told: its setter decides what a `null` does. One that leaves it out (`if (v) { … }`) does the same on 5.0, where no `null` arrives; look at one that does something with `null`.
- **For both**: start the path as `null` and give the default where it is read (`this.cart ?? []`).

<a id="trigger-first-sync"></a>
## An element wins the first sync of its `trigger`

- **4.x**: a `trigger:` bound to a slot that is true when the page is bound is written at the first sync: `<wcs-fetch>` sends its request on load, `manual` or not, and `<wcs-storage manual>` saves what it holds. The lint reports it (`wcs/trigger-seeded-truthy`, warning).
- **5.0**: the element wins the first sync of a `trigger`: nothing runs, and the slot becomes `false`. Every wcstack element with a `trigger` declares it `initial: "target"`, the same hint as above. The lint's `wcs/trigger-seeded-truthy` speaks only on a page that pins the state or the element's package to 4.x.
- **Affected**: a page that starts a slot `true` on purpose, to run on load — a row created with `trigger: true` in its object too (one `<wcs-upload>` per file, started as the row is made): on 5.0 it does not start.
- **Told** (4.34): `[wcs/v5-migration]` when the page is bound with such a slot true.
- **For both**: start the slot `false`, and write `true` where the run should start (`$connectedCallback`, a handler). On 5.0 a path written after the state loaded is not a seed: the run is not lost when the element's package arrives after that. For rows, make them with `trigger: false` and write each new row's `trigger` afterwards (`this["uploads.3.trigger"] = true`).

<a id="submit-default"></a>
## `onsubmit:` prevents the submission

- **4.x**: `onsubmit:` runs the handler and then the browser sends the form, unless the binding says `#prevent` or the handler calls `preventDefault()`. A form with no `action` is sent to the page's own URL: the page is loaded again, or — with a router — its fields, a password among them, go into the URL and the history. The lint reports it (`wcs/submit-without-prevent`, error).
- **5.0**: `onsubmit:` prevents the submission of a `<form>` that has neither `action` nor `method`. A form with either is sent as today (`<form method="dialog">` closes its dialog); `#prevent` goes on working for those.
- **Affected**: a form with neither attribute that the browser should send. Give it `method="get"` or an `action`.
- **The button counts too**: a submit button's `formaction` / `formmethod` names where or how as the form's attributes do — a form sent by such a button is sent (as 4.34's notice already counted it).
- **Told**: `[wcs/v5-migration]` when such a form is sent. A page that is loaded again loses its console, so the notice is also said on the next load of the tab.
- **For both**: `onsubmit#prevent:`.

<a id="post-update-wildcard"></a>
## A `*` in `$postUpdate` is every row

- **4.x**: in `$postUpdate("rows.*.label")` the `*` is the row the caller is in, as in a getter. Called from a row's handler it updates that row only; called outside a row it updates nothing, without a word.
- **5.0**: the `*` is every row. In a path with an index and a `*` (`rows.3.cells.*.text`), only the `*` level is every row.
- **Told**: `[wcs/v5-migration]` when `$postUpdate` is called with a `*`; the lint reports a literal one (`wcs/v5-migration`).
- **For both**: one row — write its index: `` this.$postUpdate(`rows.${index}.label`) ``, or, from that row's handler, the path relative to the row: `this.$postUpdate(".label")` (since 4.22; the caller's row on 4.x and on 5.0). Every row — name the list: `this.$postUpdate("rows")`.

<a id="number-input"></a>
## A number input writes a number

- **4.x**: an element's `value` is a string, so a two-way `value:` on `<input type="number">` turns the number in the state into a string at the first keystroke: `count + 1` is `"51"`, a sum is a join. The lint reports it where it can tell the path holds a number (`wcs/number-written-as-string`, warning).
- **5.0**: a two-way `value:` on `<input type="number">` writes a number, and `null` while the control holds none (empty, or text that is not a number yet). Input filters receive that number. A field that shows the value written is not written again (`1.0` being typed stays `1.0`). Other controls — a text input, a range, a `<select>` — write their string as before.
- **Affected**: a page that reads the string (`value.length`, a pattern test), or compares it with a string it loaded (`draft.price !== original.price` with `original.price` a string: a field changed and changed back still differs — the router-admin example compared them as text).
- **Told**: `[wcs/v5-migration]` when a number input writes a string over a number.
- **For both**: `valueAsNumber: <path>`, or a filter on the way in (`value|number: <path>`).

<a id="javascript-url"></a>
## `javascript:` URLs are refused

- **4.x**: `href:` and `src:` write whatever the path holds. A `javascript:` URL from a value a user can reach is script injection, unless a CSP stops it.
- **5.0**: a binding does not write a `javascript:` URL to `href` or `src` — as a property, through `attr.`, or to a custom element's input of that name — read as the browser's URL parser reads it (any case, leading spaces and control characters, a tab or a newline inside). The value counts as `undefined` (a native element's property keeps what it has, an input a custom element declares goes back to what the element started with, `attr.` removes the attribute), and the refusal is reported once per binding as written (`[wcs/javascript-url]`, through `reportError()`). It is the `script-guard` add-on, which the full entries install; a `/core` page installs `@wcstack/state/features/script-guard`, and without it writes the URL as 4.x does.
- **Told**: `[wcs/v5-migration]` when a bound `href` / `src` holds one.
- **For both**: bind the event (`onclick:` with a method of the state), or give a real URL.

<a id="attr-on"></a>
## `attr.on*:` is refused

- **4.x**: `attr.onclick: code` writes a handler as a string, which the browser runs as code.
- **5.0**: `attr.on*:` is refused when the bindings are planned: the page's initialization fails (`[wcs/template-syntax]`), inside a `for:` / `if:` too. The same `script-guard` add-on.
- **Told**: `[wcs/v5-migration]` for an element of the page that binds one; the lint reports every one (`wcs/v5-migration`; the 5.0 lint, as an error of `wcs/template-syntax`).
- **For both**: `onclick:` with a method of the state.

<a id="handle-as-value"></a>
## A handle is not bound to a path of the state

- **4.x**: an output declared `semantics: "handle"` (a live `MediaStream`, say) can be bound to a path. It works, but a snapshot, DevTools and SSR cannot carry it. The lint reports it (`wcs/handle-bound-as-value`, warning).
- **5.0**: binding such an output to a path is refused (`#55`, `[wcs/handle-bound-as-value]`): the binding fails and is reported, and the rest of the page is bound ([binding-fails-alone](#binding-fails-alone)). A spread leaves the output out. `eventToken.<output>:` receives it, as in 4.x. An output that is an input too is bound as an input. The lint's `wcs/handle-bound-as-value` is an error.
- **Affected**: a page that binds one, and a page that reads the handle a spread put in the state (`cam.streamReady`).
- **Told**: `[wcs/v5-migration]` for an element of the page that binds one — not for a spread; the lint's warning.
- **For both**: give the handle to the element that uses it, as the package's README shows (`<wcs-camera>` → `<video>`, `<wcs-recorder>`): `eventToken.streamReady:`, and a command with the stream from its `$on` handler.

<a id="error-callback"></a>
## A binding's failure reaches `reportError()` too

- **4.x**: a binding that fails is handed to `reportError()` — `window.onerror`, an `error` listener, the console — unless the state has `$errorCallback`; then the callback gets it and nothing else does.
- **5.0**: the failure goes to the callback and to `reportError()`.
- **Affected**: a page whose callback already calls `reportError(error)` will report twice. A page that used the callback as a quiet boundary is heard now: an error reporter, or a test that holds the page's uncaught errors at none, sees the failure (the street-reports example's boundary test expects it since 5.0).
- **Told**: `[wcs/v5-migration]` when a binding fails in a state with `$errorCallback`.
- **For both**: call `reportError(error)` in the callback now, and take the line out in 5.0.

<a id="binding-fails-alone"></a>
## A binding a custom element refuses fails alone

- **4.x**: a binding found wrong once the element's class is there — a member its `wcBindable` does not declare (`#38`), an `#init=` the member's shape does not allow (`#39`), a `command.`, an `eventToken.` or a spread on an element with no declaration, or without that command or property (`#1202` – `#1204`, `#1501`), a `command.` whose token the state does not declare (`#1302`) — fails the page's initialization when the class is defined before the page is bound: nothing after the element is bound, the unrelated elements included. When the class is defined after (an autoloader, a script that arrives late), and in a `for:` / `if:`, only that binding fails. The order two scripts arrive in decides whether the page is drawn.
- **5.0**: only that binding fails, in every order and everywhere — at page level, in a `for:` / `if:`, in a route's content. It is reported (`reportError()`, `$errorCallback`); the element's other bindings and the rest of the page are bound, and `connectedCallbackPromise` resolves. A handle bound to a path is refused the same way ([handle-as-value](#handle-as-value)). What the markup alone decides — a syntax error, an unknown modifier or filter — and a binding a native element refuses at page level still fail the initialization.
- **Affected**: a test that expects the page to fail for such a binding — a rejected `connectedCallbackPromise`, and what awaits it (`getBindingsReady()`, `@wcstack/testing`'s `mount()`, `@wcstack/server`'s `renderToString()`): read the reported failure instead. A page that drew nothing draws everything but what that binding fed, so the mistake is easier to miss: keep an error reporter listening, and the lint in the build.
- **For both**: fix the binding — bind a member the element declares, or, for an element someone else wrote, have its author declare the member. The lint reports it for the elements whose declaration it can read (`wcs/tag-member-unknown`).

<a id="behavior-removed"></a>
## Two `$behavior` options are removed

- **5.0** removes `sameValueGuard` and `enableDirectionalInitialSync`: both are always on. `enableMustache` stays.
- **Told**: `[wcs/v5-migration]` for a state that sets one to `false`; the lint reports it (`wcs/v5-migration`).
- **On 5.0**: a state that names either fails to initialize — one set to `true` too, which 4.34 did not tell (`#44`; with the diagnostics add-on: `… 5.0 removed it: the same-value guard is always on. Take it out.`).
- **For both**: take the option out, and check the page.

<a id="undefined-input"></a>
## `undefined` is written to an element's input

- **4.x**: the state never writes `undefined` to a custom element's input, even after a value: the element keeps what it had. `[wcs/input-undefined]` says so once per binding (since 4.17).
- **5.0**: `undefined` after a value is written as it is, and the element goes back to what it started with — the wc-bindable applier profile, which 5.0 claims. A wcstack I/O node goes back to the attribute it started with (or its documented default), a DCC to what its own state declares, an element of the page's own to what its setter does with `undefined`. An event the element dispatches as it goes back is not written to the state: the path stays `undefined`. `undefined` before any value is still not written, nor is it on a native element's property (`value:`, `href:`) or on a property a custom element does not declare. `[wcs/input-undefined]` is gone.
- **Affected**: a page that counts on the element keeping the value — a url getter that returns `undefined` on the other pages, so that `<wcs-fetch>` keeps the last one: on 5.0 its url is taken away, and the next visit fetches again (the router-spa example did this). An element of the page's own whose setter cannot take `undefined` (`set label(v) { this.textContent = v.trim(); }`): the binding fails. A DCC's bindable that code sets to `undefined` goes back to its declared value, where 4.x set it to `undefined`.
- **Told**: `[wcs/input-undefined]`, once per binding, when an input's binding gets `undefined` after a value.
- **For both**: write `null` to clear an input, and keep the value in the state where the element should keep one: the router-spa example's url is derived from the product opened last (`openedId`, kept by a `$watch`), not from the one the page shows. In an element of your own, take `undefined` as "no value": React 19 delivers it too.

<a id="event-delegation"></a>
## Handlers listen on their element; delegation is opt-in

- **4.x**: an `on*:` handler of a bubbling event is delegated — one listener on the root. So `event.currentTarget` is the root, a `stopPropagation()` of the page's own between the element and the root keeps the handler from running, and a node the page inserts into a row shifts the handlers after it. `#direct` puts the listener on the element.
- **5.0**: every `on*:` listens on its element, as `#direct` does today; `#direct` goes on being accepted. Delegation is an add-on, asked for per binding with `#delegate`.
- **Affected**: a page whose handler reads `event.currentTarget` as the root; a page that counts on a handler running after the listeners of the elements around it; a long list with handlers in every row, which takes 12–20 % longer to build (measured, 1,000 rows with two handlers each) — write `#delegate` there.
- **Told**: `[wcs/delegated-current-target]` when a delegated handler that reads `currentTarget` throws; the lint reports the handlers that read it (`wcs/delegated-current-target`, warning).
- **For both**: `on…#direct:` where the handler needs its element, and `event.target.closest(…)`. `on…#delegate:` on a long list: 4.x ignores the modifier and delegates as it always has.

<a id="base-href"></a>
## The router derives no basename

- **4.x**: with neither `<base href>` nor `basename`, the router derives a basename from the URL the page was opened at: a deep link or a reload makes the deep path the basename. `[wcs/base-href-missing]` names what it derived; the lint reports the page (`wcs/base-href-missing`, warning).
- **5.0**: nothing is derived: without either, the basename is empty, and the routes are matched from the origin's root. The warning is gone, and so is the lint's `wcs/base-href-missing`.
- **Affected**: an app served from a subfolder that counts on the derivation: no route matches its first URL, so its `fallback` route shows; without one, the error `No route matched for path: …` says that the basename is empty. An app at the origin's root gets its deep links right.
- **For both**: write `<base href="/app/">`, or `basename="/app"` on `<wcs-router>`. A page with relative URLs wants `<base href>` in any case: without it they resolve under a deep link's path.

<a id="post-form"></a>
## A form that posts is sent to the server

- **Up to 4.34**: in a browser with the Navigation API, the router takes a `<form method="post">` whose `action` is under its basename as a route change: nothing is sent, the fields are dropped, the URL becomes the `action`, and the route for that path (or the fallback) is drawn, without a word. A browser without the Navigation API sends the form.
- **Since 4.35** (so on 5.0): the form is sent to the server in every browser, and the document the server answers with replaces the page. With `leaveConfirm` set the router asks first, as for a link that leaves the page. A `method="get"` form under the basename stays an SPA navigation.
- **Affected**: a page that counted on a posting form changing the route — a handler that keeps the fields and lets the submission go on to a "thanks" route. Since 4.35 the submission reaches the server, which has to answer it.
- **For both**: prevent the submission and navigate from the handler (`onsubmit#prevent:`, then write `navigateUrl`); a form that only navigates can be `method="get"`.

<a id="storage-key"></a>
## `<wcs-storage>` takes its key as `storage-key`

- **4.x**: `key` and `storage-key` (property `storageKey`, since 4.6) name the same input. React and Vue keep `key` for themselves, so an element written `<wcs-storage key="cart">` in JSX has no key.
- **5.0**: `key` is removed; `storage-key` is the one name. An element given a `key` — the attribute, or the property — has none: it loads nothing and saves nothing, and says so once (`[wcs/storage-key-removed]`). A `key:` binding is refused (`#38`), and a spread reads `<path>.storageKey`. The lint reports these as errors (`wcs/storage-key-removed`; `wcs/tag-member-unknown` for `key:`), except on a page that pins `@wcstack/storage` to 4.x. The headless `StorageCore` still takes its `key`.
- **Affected**: every page that names its storage `key` — what it kept is still there, under the same key: write `storage-key` with the same value. A page that writes both with different values: 4.x took `key`, 5.0 takes `storage-key`.
- **Told**: `<wcs-storage>` warns once (`[wcs/v5-migration]`) when it is given a `key`; the lint reports it (`wcs/v5-migration`).
- **For both**: `storage-key="cart"`, `storageKey: <path>` in a binding, and the slot `storageKey` under a spread.

<a id="reconnect-jitter"></a>
## A reconnect waits ±50%

- **4.x**: `<wcs-ws auto-reconnect>` and `<wcs-sse auto-reconnect>` wait exactly `reconnect-interval` before each attempt. Connections that dropped together — a deploy, a proxy switching over, a restart — try again in the same instant, every time: on a deploy measured with ten tabs, every handshake arrived within 0.01 s (#856).
- **5.0**: the wait varies at random within `reconnect-interval` × (1 ± `reconnect-jitter`), `0.5` by default, the first attempt included: with the default 3000 ms, between 1.5 s and 4.5 s. Measured, the ten handshakes spread over 0.95 s and the last tab was back as soon as before (1.67 s against 1.71 s). `stale-after`'s reopen waits the same way.
- **Affected**: a test that counts the wait to the millisecond, and a page that shows a countdown to the next attempt.
- **Told**: — (a timing).
- **For both**: `reconnect-jitter="0"` waits exactly `reconnect-interval`, as in 4.x; 4.x ignores the attribute. In a test, fix `Math.random` (`0.5` gives exactly the interval).

<a id="inputs-before-commands"></a>
## Inputs before commands

- **4.x**: the bindings of one `data-wcs` are applied in the order written, and a command token calls its element at once. So `trigger: go; url: listUrl` fires before the url is there, `radio: theme; attr.value: .value` compares before the value is set, and `this.payload = entry; this.$command.post.emit()` sends the request before the update's bindings have carried the payload.
- **5.0**: an element's inputs are applied before its `trigger:`, `radio:` and `checkbox:` — as the element is bound, and in each update's pass, where they come right after the element's own bindings queued after them (another element's bindings, a helper child's included, keep the order written). A command token still calls its element at once, but first applies what the update has already written for that element: its bindings, those of what is in it (a helper child, a form's fields) and those of what it is in (a wrapper's `hidden:`). So `this.payload = entry; this.$command.post.emit()` sends the new payload. What is written after the emit is not seen, and the rest of the update — other elements, what a `for:` or an `if:` renders — waits for it as before.
- **Affected**: a page that counts on a `trigger:` running before a later binding of the same element, or, in an update, before an input written after it. A page whose handler clears what a command needs before it emits the command: `this.session = null; this.$command.logout.emit()` sent the logout with the old `Authorization` header on 4.x (the header child's binding came later), and sends it without one on 5.0.
- **Not chosen**: delivering the command after the update's bindings (the wording 4.34 announced). Then `emit()` could not return the element's result at once, and a write after the emit would be seen too — the `shift-desk` example's `close`, emitted before the trigger that reopens its stream, closed the new stream instead.
- **Told**: by the lint (`wcs/radio-before-value`, warning; `wcs/v5-migration` for a `trigger:` written before the element's other inputs — both gone from the 5.0 lint). `[wcs/command-not-ready]` says when a trigger found no url.
- **For both**: write the inputs first and `trigger:` / `radio:` last. In a handler, emit a command after the writes it needs and before the writes that take them away; to work on 4.x as well, pass what it needs as arguments (`<wcs-fetch>`'s `fetch(url, init)`) or start the request with `trigger:`.

<a id="command-event-argument"></a>
## `on…: $command.x` emits with no arguments

- **4.x**: an event binding wired straight to a command token emits `(event, ...row indexes)`, so a command that takes data is given a DOM event. The lint reports it (`wcs/command-event-argument`, warning).
- **5.0**: the direct form emits with no arguments, and the command runs as if called with none. The lint's `wcs/command-event-argument` is gone.
- **Affected**: a receiver that reads the event or the indexes.
- **For both**: emit from a method of the state, with the data the command takes.

<a id="command-completion"></a>
## A command's completion reaches the caller

- **4.x**: `emit()` calls each subscriber and returns what each returned, in subscription order; a subscriber that throws is reported, its place is `undefined`, and the others are still called.
- **5.0**: the same, but the place of a subscriber that throws holds a `Promise` rejected with what it threw: the completion reaches the caller, as the wc-bindable applier profile (A3) asks, which 5.0 claims. It is still reported, by the token's name, and marked as handled: a caller that does not look is not told twice. A returned promise is the same object.
- **Affected**: a caller that reads `undefined` there; `await Promise.all(token.emit(...))` rejects now where it resolved.
- **For both**: have the element return or reject rather than throw; handle the rejection where you await the results.

<a id="input-after-connect"></a>
## Custom elements in rows and branches get their inputs after they connect

- **4.x**: a `for:` row or an `if:` branch is bound before it is inserted, so a custom element in it receives its inputs before its `connectedCallback` runs — an element of the page is connected first. An element that renders from its defaults in `connectedCallback` shows the defaults in a row, and loses an entry it held but had not accepted yet. `#sync=call` reads a row's element before it connects; `#sync=connect` waits.
- **5.0**: the inputs of a custom element in a row or a branch — its property bindings and its spread — are applied once the row or branch is in the page: after its `connectedCallback`, in the same update and before `$renderedCallback`, as for an element of the page. A member the element holds (`initial: "target"`) takes what it loaded as it connected, in a row too, and `#init=element` reads the connected element — `#sync=` has nothing left to choose, and is removed ([sync-removed](#sync-removed)). Its other bindings (`attr.`, `class.`, events, `command.`) are made as before, as the row is built.
- **Affected**: an element that reads its inputs in `connectedCallback` only, and does not render them in its setters: it worked in a row on 4.x and shows its defaults there on 5.0, as it does on the page on both. A row element read (`#init=element`, an output) for the value it had before it connected.
- **For both**: render from the current properties, in the setters as well as in `connectedCallback` — what an element of the page needs on both.

<a id="sync-removed"></a>
## `#sync=` is removed

- **4.x**: `#sync=` chose when a binding that takes the element's value (`#init=element`, `#init=auto`, an output) read it: `call` (the default) as the binding was made, `connect` once the element was connected — which a row's element was not yet. `#sync=connect` on a member that is not an output was refused (`#40`).
- **5.0**: an element is connected when its bindings are made, in a row and a branch too ([input-after-connect](#input-after-connect)), and is read then: there is no moment left to choose. The modifier is removed, and `#40` with it.
- **Affected**: a page that writes `#sync=call` or `#sync=connect`. The binding is refused as an unknown modifier (`#33`; with the diagnostics add-on: `… 5.0 removed it: … Take it out.`), and the page fails to initialize.
- **Told**: the 5.0 lint reports it (`wcs/template-syntax`, error). 4.34 does not tell it: the removal was decided after it.
- **For both**: take it out. `#sync=call` was the default, so the page does the same on 4.x. Without `#sync=connect`, 4.x reads a row's element before it connects: there is no form for that row on both — an element that has its value before it connects (in its constructor), or dispatches it once it has it, is read the same on both without one.

<a id="state-object"></a>
## A state is an object

- **4.x**: a state that is not an object failed or loaded wrong, depending on where it was. `null` — what a server sends for nobody signed in — failed with a TypeError that named `$stream` (a volume) or `$features` (a root), not the `null`. A number or a string failed on a root (`Invalid value used as weak map key`) and loaded without a word in a volume. An array loaded as an object, with the keys `0`, `1` … and `length`: `for: user` said it was not an array, and `user.name` was missing.
- **5.0**: the element fails to initialize with `#56` — `the state must be an object, got null: …`, `got an array: …` — whatever the source: `json=`, the JSON script `state=` names, a `src` (`.json`, or a module's `export default`), an inline module's `export default`. A volume reports it and its `connectedCallbackPromise` resolves, so the root and the rest of the page are bound, as for any volume that fails; a root fails the page's initialization, as `null` did.
- **Affected**: a page whose server sends `null` for a missing value, a list as the whole state (`[…]`), or a bare value.
- **Told**: `#56` at run time; the 5.0 lint reports a JSON source it can read (`wcs/state-not-object`, error). 4.34 does not tell it: this was decided after it.
- **For both**: send an object. Give the keys with empty values when there is nothing (`{"name": "", "roles": []}` rather than `null`), and wrap a list (`{"items": […]}`). It does the same on 4.x.

<a id="server-per-render"></a>
## On a server, each render has its own options and layout files

- **4.x** (up to 4.35): with `@wcstack/server`, the options given to `bootstrapState()` stay in the process, so a page rendered without options takes those of the page rendered before it. The router reads the file of a `<wcs-layout src>` once per process and gives it to every later page, another host's included; it does not wait for it, so the first page is sent with an empty outlet.
- **5.0**: a render starts from the defaults and takes only the options its own `bootstraps` pass (the `ssr` add-on does this; it is in the full entries). It reads its layout's file itself, and the server waits for it.
- **Affected**: a server that passes its options in one render only (the first, say): its other pages are rendered with the defaults. A server that cannot reach the layout's file at the page's own origin: the render waits until the request fails, or `timeoutMs` runs out, and then sends the empty outlet 4.x sent at once. A page in a browser is not affected.
- **For both**: pass the options in every render's `bootstraps`. Put the layout's template in the page (`layout="id"`), which needs no request.

<a id="node-22"></a>
## The packages that run on Node declare Node 22 or later

- **4.x**: `@wcstack/server`, `@wcstack/lint`, `@wcstack/typescript` and `@wcstack/testing` declared no Node version.
- **5.0**: they declare Node 22 or later (`engines`); their code may use what Node 22 has. The packages for the browser are not affected.
- **Affected**: a server, a CI or a test run on Node 20 or older (Node 20 left its support in April 2026).
- **Told**: npm warns when it installs them on an older Node.
- **For both**: Node 22 or later.

<a id="v5-migration-removed"></a>
## The `v5-migration` add-on is removed

- **4.34**: the add-on that tells a page what 5.0 changes is in the full entries; a `/core` page installs it by name — `@wcstack/state/features/v5-migration`, the `v5Migration` export of `@wcstack/state`, or `v5-migration` in `features=` / `$features`.
- **5.0**: it is gone, as it announced, with nothing left to tell: the module, the export and the name.
- **Affected**: a page that installs it by name. An import of the module or of the export fails, and the page's module with it. The name fails like any name that is not an add-on: in `features=` the split auto entry fails before it defines `<wcs-state>` (`[wcs/feature-unknown]`), and in `$features` its state fails (`[wcs/feature-unknown]` on the split auto entry, `[wcs/feature-not-installed]` elsewhere). A page on a full entry has nothing to take out.
- **Told**: the 5.0 lint reports the name in `features=` / `$features` (`wcs/feature-unknown`, error), and says that 5.0 removed it.
- **For both**: take it out once 4.34 has nothing more to say about the page.

---

## Not decided yet

- **One object in two lists** (#401): told at run time first — since 5.0 the `diagnostics` add-on says so at the first write that does not reach the other list (`[wcs/shared-object-two-arrays]`). Whether a later release closes it or refuses the shape is decided later. It is not a condition of 5.0.
