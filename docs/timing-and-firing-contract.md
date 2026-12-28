# The wcstack timing and firing contract
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

- **Audience**: authors of apps and examples that combine the `@wcstack/state` binder / `$stream` with the wc-bindable async primitive tags (`@wcstack/fetch`, `@wcstack/intersection`, and the rest)
- **Status**: reference. Each entry describes the behavior of the current reference implementation. A change in behavior means a change to this document
- **Why this exists**: the examples — [`state-search`](../examples/state-search) and [`state-intersect-scroll`](../examples/state-intersect-scroll) in particular — rely for their correctness on things no README API table states: when and how many times an event fires, what is synchronous versus a microtask, which operations are idempotent. Left implicit, a demo's long comments become a stopgap for missing documentation and a user cannot reproduce the result without reading the internals. This document collects those contracts onto one page
- **See also**: a proposed cross-cutting verification layer that maps the firing order here onto conformance vectors as test inputs and settle boundaries is [io-node-trace-conformance.md](./io-node-trace-conformance.md) (ja). Execution forms, lanes, and commit rules for I/O nodes are in [async-execution-model.md](./async-execution-model.md)
- **日本語版**: [timing-and-firing-contract.ja.md](./timing-and-firing-contract.ja.md)
- **TL;DR**: (1) `loading-changed(true)` fires once per dispatch, before the await, unconditionally. (2) auto-fetch is **deferred to a microtask and de-duplicated by url**; an explicit trigger is **immediate and unconditional (bypassing the dedupe)**. (3) a dependency change in a `$stream` entry's `args` aborts the old run at the end of the drain and restarts it (switchMap style). (4) `observe()` is **idempotent for the same target+options (it emits no new callback)**; force re-observation with `reobserve()`. (5) the initial data-wcs binding application happens before `$connectedCallback` runs (`getBindingsReady()` resolves then); a binding on a custom element that is not defined yet is attached when it is defined

---

## 0. Preliminaries: synchronous / microtask / task

The three layers this document distinguishes in the browser event loop:

| Layer | Examples | Ordering guarantee |
|---|---|---|
| **synchronous** | work that runs immediately inside a setter (`trigger=true` → starting `fetch()`) | completes on the spot |
| **microtask** | `queueMicrotask`, a Promise `.then`, immediately after an `await` | drained in full after the current task ends and **before the next task** |
| **task** | an `IntersectionObserver` callback, `setTimeout`, user input | after the microtask drain |

**The key invariant**: microtasks queued during the current task always all finish before the next task runs. Read the firing order of auto-fetch and binding initialization with that ordering in mind.

---

## 1. @wcstack/fetch — the firing and execution contract

Reference: [`packages/fetch/src/components/Fetch.ts`](../packages/fetch/src/components/Fetch.ts), [`README`](../packages/fetch/README.md)

### 1.1 `loading-changed` fires once per dispatch, before the await, unconditionally
`FetchCore.fetch()` fires `wcs-fetch:loading-changed(true)` when the request starts, **before its first `await`**. There is no value dedupe (send the same url repeatedly and it fires every time). Where a new request aborted an older one, **the aborted side emits no response**, but its `loading-changed(true)` has already fired.

→ **Consequence**: to count the requests actually sent, count the false→true edges of `loading` (counting `response`/`value` loses the aborted ones). That is what `requestCount` in `state-search` does.

### 1.2 auto-fetch is deferred to a microtask and de-duplicated by url (v1.13 onward)
A `url` change (via the attribute) and the automatic fetch on connect are collected into a `queueMicrotask` (`_scheduleAutoFetch`).

- **Several inputs in one tick collapse into one fetch, decided on the final state**: if a spread writes `manual` after `url`, the decision is taken on the state as of the microtask, so no order-dependent spurious fetch happens
- **Same-value guard**: an auto-fetch where `url === _lastFetchedUrl` is skipped. What `_lastFetchedUrl` remembers is not "the previous url" but **the last url actually fetched** (it is written only inside `fetch()`, and reset to null on disconnect). Up to 4.2 an intervening empty url did not update it, so `"abc"→""→"abc"` **was skipped** just as `"abc"→"abc"` is. Since 4.3 an auto-fetch decision that sees an empty url resets it to null, so `"abc"→""→"abc"` fetches again (an empty url and the same url again within one tick collapse into no change). To fetch the same url again with nothing in between you need an explicit trigger (§1.3's `fetch()` / `trigger=true` / the `fetch` command) or a remount that resets `_lastFetchedUrl` to null

### 1.3 An explicit trigger is immediate and unconditional (bypassing the dedupe)
A `fetch()` call, `trigger=true`, the `fetch` command, and a `data-fetchtarget` click all **run synchronously and immediately**, and do **not** pass through the `_lastFetchedUrl` same-value guard.

→ **Consequence**: "run the same url again" cannot be expressed with auto-fetch on `<wcs-fetch>` (it gets de-duplicated) — **only an explicit fetch expresses it**.

### 1.4 `response` fires on errors too; `value` is null on error
`wcs-fetch:response` (the event of the `value` property) **fires on HTTP and network errors as well** (`value=null`, an error code in `status`, `status=0` for a network error). Always look at `status` to decide success (a 2xx check). `error` is filled for both a non-2xx HTTP response and a network throw, and is null only on abort/supersede.

→ **Consequence**: a design that accumulates through `eventToken.value` plus `$on` (`packages/fetch/examples/infinite-scroll`) breaks by appending `null` unless the handler rejects on status first.

### 1.5 `trigger` is ignored when the url is empty, with a warning since 4.5
`trigger=true` while `url` is empty **does nothing** (no fetch, no event, the flag stays false). Set a url and write `true` again to run it. Up to 4.4 it was silent; since 4.5 the element warns once (`[wcs/command-not-ready]`): a `trigger` written before `url` in one `data-wcs` was the usual cause up to 4.x (bindings applied in the order written; since 5.0 an element's `trigger` comes after its other bindings, §4.4). A trigger that runs sends the `url`, `method`, `body` and helper elements the element has at that moment, and in an update `@wcstack/state` applies the bindings in the order their paths were written (§4.4).

### 1.6 `body` resets to null on every `fetch()`; `method="HEAD"` does not read the body
(Supplementary. For details see the fetch README's "Design Notes".)

### 1.7 `fetch(url, init)`: what is not a url runs the element's own request, with a warning since 4.26
`fetch(url, init)` (since 4.24, what a command token carries) takes `url` as a non-empty string or, since 4.26, a `URL` (`String(url)`). Anything else in its place runs the element's own request (its `url`; with none, nothing — `error` says `url attribute is required.`), and `init` is ignored with it. The event an `on…: $command.x` binding passes first, `undefined`, `null` and `""` do so silently. Any other value — a number, an object: the `lending-desk` seam app emitted a row's id where the url goes ([seam-apps.md](./seam-apps.md)) — also warns, once per element for each kind of value (`typeof`, with arrays apart): `[wcs/fetch-url-argument]`, naming what was given. Up to 4.25 nothing was said.

---

## 2. @wcstack/intersection — the observation and firing contract

Reference: [`packages/intersection/src/core/IntersectionCore.ts`](../packages/intersection/src/core/IntersectionCore.ts), [`README`](../packages/intersection/README.md)

### 2.1 The `IntersectionObserver` callback is a task (after layout)
Visibility notifications arrive as a task after layout. They are **not microtasks**. §3 builds on that fact.

### 2.2 `observe()` is idempotent for the same target+options (it emits no new callback)
`observe(el, opts)` early-returns for the same element with the same options; it neither rebuilds the observer nor re-sends the initial callback (a deliberate design, to avoid the create→observe→disconnect churn caused by an autoloader upgrade).

→ **Consequence**: where visibility has **not changed** but you want to re-evaluate "is it visible right now" (re-arming an edge-driven consumer), calling `observe()` again is **a no-op** and does nothing.

### 2.3 `reobserve()` forces re-observation (teardown→observe)
`reobserve(el, opts)` tears the observer down and observes again, so **a new `IntersectionObserver` emits an initial callback for the current visibility**. On success `observing` stays true (no false blip).

→ **Consequence**: self-healing after a short page (an append changed the layout but no visibility transition occurred) is expressed with `reobserve()`. That is `command.reobserve` in `state-intersect-scroll`. `<wcs-infinite-scroll>` (the high-level tag) has no such command; since 4.24 it looks again by itself (§26). Up to 4.23 it could not self-heal.

### 2.4 `change` is event-natured (no same-value guard; fires every time)
`wcs-intersect:change` always fires per callback (no same-value guard). `intersecting` / `ratio` are getters derived from that event. `visible` is a latch (true on the first intersection, released only by `reset()`).

---

## 3. A cross-cutting contract: `$stream` restart and equal-value page selection (preventing page skips)

`state-intersect-scroll` uses the switchMap-style restart of `$stream`. Incrementing `page++` on every intersection edge would be wrong there: a later edge would abort the in-flight run for page N and jump to N+1. The demo preserves ordered appends with the following combination.

1. `sentinelChanged` (an IntersectionObserver task) computes `page = floor(feed.items.length / pageSize) + 1`
2. While page N is running, or after it failed, `feed.items.length` is unchanged, so this merely re-assigns N. The primitive same-value guard (on by default) makes the enqueue itself a no-op and the stream does not restart
3. `$watch.pageResult` folds the landing of a successful chunk into `feed.items`, and `$watch.feed` calls `reobserve()` at the end of the next batch. The commit is the chunk's landing, not `done`, and a second landing of the same page is dropped by the page key inside the handler
4. On the next visibility callback the expression returns N+1. At the end of the drain that applies the `page` update, the dependency hit in the `$stream` entry's `args` aborts the old run and starts a new one with the new args

→ No hand-written exhaust guard on `!loading` / `!error` is needed, and an ordinary intersection edge never turns into an out-of-budget retry of a failed page.
Deliberately retrying the same page updates a separate dependency, `retryNonce`. That is the boundary of the current `$stream` restart API, which encodes an occurrence ("again with the same arguments") as a value difference. Besides the button, in an error state that already has items, a sentinel edge accompanied by evidence that "scrollY moved since the error was recorded" updates `retryNonce`. There are two forms of evidence: a `leave` where scrollY moved arms the following `enter` once, and an `enter` where scrollY moved qualifies on its own. The latter rescues the case where the layout shift of the error UI itself pushed the sentinel out of the band — that leave fires with scrollY unchanged and cannot arm, and no new leave edge follows however far the user then scrolls away (IntersectionObserver fires only on transitions), so making arming the sole qualification would silently void the round trip back. The former rescues the case where the returning enter lands exactly on `errorScrollY` (a fling to a clamped bottom, say). A layout-induced edge satisfies neither qualification, since scrollY did not move, so merely rendering the error never reserves a retry.

Do not call `reobserve()` on error. With the sentinel still visible, the new observer's initial callback retries immediately, producing a layout-driven infinite retry that repeats the same cycle every time the budget is exhausted. So "re-arm even on error" is rejected, and an actual `leave → enter` or the Retry button is the recovery edge. An empty feed cannot scroll, so only the button remains.
The cancel / restart / stale-drop contract for a changed dependency is normatively defined in [`packages/state/docs/streams.md`](../packages/state/docs/streams.md).

---

## 4. @wcstack/state — when bindings are applied

Reference (4.0): in `packages/state/src`, `element.ts` (`WcsState.start`, `getBindingsReady`), `dom/mount.ts`, `dom/wc.ts` (`whenDefined`) and `engine.ts` (`drain`, `report`)

### 4.1 The initial data-wcs application runs before `$connectedCallback` (a custom element not yet defined is bound when it is defined)
`connectedCallback` on `<wcs-state>` goes: (1) load the state (on the split auto entry, also the features its `$features` names) → (2) bind the page: every `data-wcs` / `{{ }}` binding under the root is built and its initial value applied, synchronously → (3) resolve `initializePromise` and `getBindingsReady()` → (4) run `$connectedCallback` → resolve `connectedCallbackPromise`. So **when `$connectedCallback` runs, the url is already on a defined element and its command tokens are wired**.

The exception is a custom element whose class is not defined yet. Its property, `command.`, `eventToken.` and spread bindings wait for `customElements.whenDefined()` and are attached then; `getBindingsReady()` does not wait for them. Native elements, and the other binding types (`attr.`, `class.`, `style.`, text, `on*:`), are bound at once.

→ **Consequence**: `$connectedCallback` can poke a defined element (emit a command, read an element property) without waiting. For an element whose package may load later, wait for its definition — state attaches the element's bindings in its own reaction to that definition, registered earlier, so they are in place when the `await` resumes:

```js
async $connectedCallback() {
  await customElements.whenDefined("wcs-fetch");
  // by here the url has been applied and the commands are wired
}
```

For a root with no `<wcs-state>`, `getBindingsReady()` resolves at once, so it cannot hang.

Since 5.0 a two-way member can be held by the element as well: an input declared `initial: "target"` (`<wcs-storage>`'s `value`, every wcstack `trigger`) takes the element's value at the first sync, and the state's only while the element has none (`undefined`) or when code has written the path since the state loaded (a run asked for in `$connectedCallback` before the element's package arrived). An element with no value does not replace the seed at an element-authority first sync either: a two-way member takes the state's value, an output-only one leaves its path. Up to 4.x the state won a two-way member's first sync unless the binding said `#init=element`.

Since 5.0 a custom element in a `for:` row or an `if:` branch gets its inputs — its property bindings and its spread — once the row or branch is in the page: after its `connectedCallback`, in the same pass of the drain (or the same bind of the page) and before `$renderedCallback`, the order an element of the page has. Its other bindings (`attr.`, `class.`, events, `command.`, `eventToken.`) are made as the row is built. Up to 4.x a row or a branch was bound before it was inserted, and its elements received their inputs before they connected (the catalogue's `element-input-before-connected`).

Note that **no wait is needed to read the initial snapshot of a monitor node**. Directional initial sync (on by default) solves that structurally, and the value arrives through the property read when the binding is established (§7.1, §10.1).

3.x: the initial application ran in `buildBindings`, a separate microtask after `initializePromise`, so nothing was guaranteed when `$connectedCallback` ran, and poking an element required `await customElements.get("wcs-state").getBindingsReady(document)` first. That wait still works in 4.0 (it is already settled).

### 4.2 `undefined` is not written before a value, and is after one (clear explicitly with `null`)
While a binding has had no value, `@wcstack/state` does not write `undefined` into the input of a custom element: there is no value yet, and the element keeps its own. Since 5.0, `undefined` after a value is written as it is — the value was taken away, and the element goes back to what it started with (wc-bindable 0.10.0's applier profile, A2). What the binding evaluated to counts, whether or not it was assigned (a value the element already held is not). `null` is an ordinary value.

→ **Consequence 1**: the I/O nodes receive `undefined` from state as they do from React 19, `@wcstack/signals`' `bindInput` and a direct assignment, and go back to the attribute they started with (producer guidance P1). A DCC goes back to what its own state declares.

→ **Consequence 2**: an event the element dispatches synchronously from that setter (a two-way member going back) is state's own write coming back, and is not written to the state: the path stays `undefined`. One dispatched later is the element's own.

What does **not** change: a native element's property, and one of a custom element that declares no `wcBindable`, are never written `undefined`. 4.x never wrote `undefined` to any input, even after a value: the element kept the last value. For details, the SPEC proposal and upstream's answer see [spec-proposal-undefined-write-skip.md](./spec-proposal-undefined-write-skip.md) (ja).


### 4.3 With `<wcs-view-transition>` on the page, the drain lands on a frame, not a microtask
The drain (`Engine.drain`) normally applies the bindings of each pass synchronously inside the microtask it was queued on. Each pass's DOM changes go through the transition-runner protocol: when a `@wcstack/view-transition` arbiter is installed **and accepts the `state` participant** (`for=` includes `state`, the default), it receives them in `run()` and, when it starts a view transition, applies them in the transition's update callback on a later frame.

→ **Consequence 1**: code that writes state and then reads the DOM after `await Promise.resolve()` sees the old DOM. Wait for the transition, or use `$renderedCallback` — it fires right after the deferred bindings are applied, inside the update callback (the binding failures reach `$errorCallback` there too), so its *position* is unchanged even though it moves a frame later along with them.

→ **Consequence 2 — the mechanism order is kept (since 4.10).** At the end of a drain the order is fixed: bindings applied → `$renderedCallback` → binding failures (`$errorCallback`, or the console) → `$watch` handlers → `$stream` restarts. While the arbiter holds a pass, what follows the drain — `$watch`, the `$stream` restarts, the diagnostics' checks — waits for the last held pass to be applied, so the order is the same with the tag as without it, one frame later. What those handlers write — a list a `$watch` copies into state, a write-back or a `$renderedCallback` write — is drained right there and applied in the same transition, as it would be in the same frame without the tag: no frame shows the loading line gone over the old rows (docs/seam-apps.md, router-admin, found landing 4.10). Up to 4.9 `$watch` and the `$stream` restart stayed on the original microtask and the order became `$watch` → `$stream` restart → `$renderedCallback`: a `$watch` that navigated after a login ran before `<wcs-storage>` had saved the session, and a route guard that read `localStorage` sent the reader back to the login form (docs/seam-apps.md, city-library); a `$watch` that moved the focus did so before the field was marked invalid.

The arbiter does not defer — the change is applied synchronously inside `run()` and the order stays as declared — when the browser has no `document.startViewTransition`, the tab is hidden, `prefers-reduced-motion: reduce` applies without `reduced-motion="animate"`, the tag is `disabled`, the page is being rendered on the server (`data-wcs-server`), or `mode="exhaust"` is set and a running transition is already past its update callback ([view-transition README](../packages/view-transition/README.md)).

Writes the deferred apply makes synchronously — an element's write-back, a synchronous `$renderedCallback` — continue the render chain of the drain that handed the change over (the 100-drain limit), so an update loop through the arbiter is still cut. Writes made after an `await` in an async `$renderedCallback` start a new chain: such a loop runs one lap per transition and is not cut.

What does **not** change: initial rendering is never wrapped (only the drain is); a drain with nothing queued to render hands nothing to the arbiter, so a write to a headless path (`$watch`-only, `$stream` internal state) neither animates nor defers. With no arbiter installed — or with `for="router"` — the changes are applied synchronously in the drain.

3.x: the apply of a drain (`Updater._applyChange`) was handed to the arbiter as one unit, state itself short-circuited to the synchronous path under SSR (`inSsr()`; 4.0 leaves that to the arbiter), and the declared order `$updatedCallback` → `$scan` → `$watch` → `$streams` restart became `$scan` → `$watch` → `$streams` restart → `$updatedCallback`.

Normative description: [view-transition-design.md](./view-transition-design.md) §7.2.

### 4.4 Within one update, bindings apply in the order their paths were written
A write queues the bindings of its path at once, and walks the getters that read it and queues theirs right after (the dirty strategy, `strategy/dirty.ts`); the drain applies the queue in that order (`Engine.drain`). So the writes of one update — one handler, one task — are applied in the order their paths were written, across elements too: a binding on one element and a binding on another follow the order of the writes, not the order of the elements in the page. A binding already queued keeps its place when its path is written again, and a getter's bindings are queued where the first path it reads was written. Two things come first in each pass: the lists, which build or move their rows, and the `if` / `elseif` conditions, so that a branch one closes takes its bindings with it. On the first binding of a page, the bindings of one `data-wcs` apply in the order they are written there (§1.5).

Since 5.0 one thing within an element is not in the order written: its `trigger`, `radio:` and `checkbox:` bindings come after its other bindings — as the element is bound, and in a pass, right after the last of its own bindings queued after them (`@wcstack/state` dom/view.ts `isLast`). Another element's bindings keep the order written, a helper child's (`<wcs-fetch-header>`) included. Up to 4.x `trigger: go; url: listUrl` fired before the url was there, and a handler had to write the url before the trigger.

Since 5.0 a command token's emit takes part in this order too: before it calls its element, it applies what the update has queued for that element — the element's bindings, those of what is in it and those of what it is in, its inputs before its `trigger:` / `radio:` / `checkbox:` (`@wcstack/state` engine.ts `applyFor`). So a command sees what the handler wrote before the emit, and not what it writes after. The rest of the update — other elements' bindings, the lists and `if` conditions — is applied by the drain as before, and a binding that failed early is applied again there (and reported there). Up to 4.x the command ran before all of the update's bindings: `this.payload = entry; this.$command.post.emit()` sent the payload of the time before.

→ **Consequence**: an element that acts when one input is written uses the other inputs as they are at that moment. `<wcs-fetch>`'s `trigger` sends the `url`, `method`, `body` and the `<wcs-fetch-header>` / `<wcs-fetch-body>` children it has when the trigger is applied (§1.5), and `<wcs-upload>`'s reads `url` and `files`. A logout handler `this.logoutTrigger = true; this.session = null;`, with the `Authorization` header bound to a getter of `session.token`, sends the logout with the header; `this.session = null; this.logoutTrigger = true;` removes the header first and sends it without one — the server cannot end the session, and nothing says so (the `homeroom` seam app, on 4.2.0 and 4.10.1; `examples/router-auth` writes the trigger first). A request that needs what the handler writes to the element itself — a `body`, a `url` — gets it in either order since 5.0 (up to 4.x, write it before the trigger); what a helper child holds still follows the order written.

---

## 5. example → the contracts it depends on (traceability)

| example | Contracts it depends on |
|---|---|
| [`state-search`](../examples/state-search) | §1.1 (counting dispatches by loading edges) / §1.2 (auto-fetch on a debounced url change) / §1.4 (no response on abort → no staleness) |
| [`users-crud`](../packages/fetch/examples/users-crud) | §1.3 (re-fetching with the `refreshList` command) / §1.4 (response fires on error too → decide success by status) / §1.5 (suppressing detail for an empty url) |
| [`infinite-scroll`](../packages/fetch/examples/infinite-scroll) | §1.2/§1.4 (appends check status) / §2.1 (the sentinel needs a box and fires on the first task) |
| [`state-intersect-scroll`](../examples/state-intersect-scroll) | §2.2+§2.3 (self-healing with reobserve) / §3 (`$stream` restart plus equal-value page selection to prevent page skips) |
| [`router-auth`](../examples/router-auth) | §4.4 (the logout's `trigger` is written before the session is cleared, so the request carries its `Authorization` header) |

---

## 6. Maintenance guidance

- A change that **alters** these contracts (how many times something fires, when, the idempotence rules) can be breaking. Update this document, the relevant READMEs, and the dependent examples together
- When adding a new async primitive tag, add a section here at the same granularity as §1/§2: when, how many times, what is synchronous
- Whenever you are tempted to explain internal behavior in a long comment in an example, check whether this document has an entry first; if not, add one and then link the comment to it

---

## 7. @wcstack/screen-orientation — the monitoring and `lock()` firing contract

Reference: [`packages/screen-orientation/src/core/ScreenOrientationCore.ts`](../packages/screen-orientation/src/core/ScreenOrientationCore.ts), [`README`](../packages/screen-orientation/README.md)

### 7.1 The initial snapshot fires synchronously and is not re-sent to a late subscriber
`observe()` reads the current `screen.orientation` synchronously as it subscribes and, if it differs from the default, dispatches `wcs-orientation:change` immediately. But `@wcstack/state`'s data-wcs binding attaches its listener on a separate microtask after `initializePromise` resolves (§4.1), so nobody is subscribed yet when that initial dispatch flies during the Shell's `connectedCallback`, and it does not arrive. From then on the binding can only get a value from the **next** `change` (an actual device rotation).

→ **Consequence**: the *event* does not arrive, but **the value does**. Every observable property of this node is output-only (in `properties`, absent from `inputs`), so the default binding authority becomes `element` and the binding reads the property directly when established (directional initial sync, on by default since v1.21.0; `BindingSession.readProducerSnapshot` / `initialSync.ts`'s `hasOutput && !hasInput ? "element" : "state"`). The initial values (`portrait`/`landscape`/`type`/`angle`) are therefore correct from the first render with no manual pull. This is not specific to screen-orientation; it holds for every monitor node. The real-browser regression test is `e2e/tests/monitor-initial-snapshot.spec.ts`.

Only in a configuration with `enableDirectionalInitialSync: false` does the old idiom (`$connectedCallback` plus `customElements.whenDefined` plus a property pull) become necessary again.

### 7.2 `lock()` is last-wins through the `_gen` generation (independent of the monitoring path)
`lock()` increments and captures `_gen` on each call and, if the generation changed while it was awaiting (another `lock()`/`unlock()`/`dispose()` happened in between), discards the resolve/reject result and does nothing. The monitoring path (`observe()` and the `change` listener) is entirely synchronous and neither consumes nor consults `_gen` — that asymmetry (monitoring: no `_gen` needed; commands: `_gen` required) is this node's design characteristic.

→ **Consequence**: with a consecutive `lock("landscape")` → `lock("portrait")`, a late resolve/reject of the earlier call does not overwrite the `error` the later one established. "The last `lock()` called wins" always holds.

### 7.3 `unlock()` / `dispose()` invalidate an in-flight `lock()` by generation
`unlock()` does `_gen++` before its main body. `dispose()` detaches the listener and invalidates an in-flight `lock()` with `_gen++` (`dispose()` is a fully synchronous block, and a stale `lock()` can only settle on a microtask or later, so where the `_gen++` sits inside the block makes no observable difference). Both make an in-flight `lock()` stale, so even if that `lock()` resolves or rejects afterwards it does not rewrite the state `unlock()`/`dispose()` established.

→ **Consequence**: both "call `unlock()` while a `lock()` is in flight" and "disconnect while a `lock()` is in flight" are safe, with no risk of the old `lock()`'s result overwriting things.

### 7.4 `error` is same-value guarded (`===` reference comparison) — `"unsupported"` dedupes through a shared constant
`_setError` does not re-dispatch when `this._error === error`. Creating a new object literal on each failure where the API is absent would change the reference every time and defeat the guard, so `"unsupported"` passes a module-scope shared constant with the same reference every time.

→ **Consequence**: calling `lock()`/`unlock()` repeatedly in an unsupported environment fires `wcs-orientation:error` only the first time. An actual failure object (a rejected `NotSupportedError`, say) is a new object per call, is not caught by the guard, and fires on every failure.

---

## 8. @wcstack/tilt — the `requestPermission()`, `change` and `heading` firing contract

Reference: [`packages/tilt/src/core/TiltCore.ts`](../packages/tilt/src/core/TiltCore.ts), [`README`](../packages/tilt/README.md), [device-orientation-tag-design.md](./device-orientation-tag-design.md) (ja)

### 8.1 `connectedCallback` does not subscribe — the "lost initial snapshot" of screen-orientation §7.1 does not arise here
`observe()` returns `_ready` (fixed at `Promise.resolve()`); it subscribes to nothing — neither `deviceorientation` nor `deviceorientationabsolute` — and reads no current value (§6 decision 4). Since 4.25 it does one thing: it dispatches `wcs-tilt:supported-changed` synchronously when `supported` differs from the value last dispatched (initially `false`). A data-wcs binding attached later misses that event and reads the property instead (§7.1); `supported` is computed at each read (§8.6). Unlike `screen.orientation`, Device Orientation has no synchronously readable "current value" at all (values arrive only through events), so the problem screen-orientation §7.1 has — a synchronous dispatch during `connectedCallback` vanishing because the data-wcs listener is not attached yet — cannot occur structurally. Until `start()` is called, no `wcs-tilt:change` fires at all.

→ **Consequence**: initial values are not something to worry about. `start()` is always called after `requestPermission()` (usually inside a user gesture handler), by which point the `@wcstack/state` data-wcs bindings are normally established (via §4.1's separate microtask), so the `$connectedCallback` pull that screen-orientation's README Quick Start needs (§7.1) is unnecessary — tilt's own README has no such pattern.

### 8.2 The post-await write in `requestPermission()` is benign — it has no `_gen`
`requestPermission()` is async (`await Ctor.requestPermission()`) but, unlike `start`/`stop`, uses no `_gen` and no `AbortController`. Its post-await writes are plain property assignments plus dispatch on `permissionState`/`error`; they create nothing whose lifetime needs managing, such as a subscription or a callback registration. Even if the element has disconnected, the write neither revives a subscription nor causes a double registration — with nobody subscribed, `dispatchEvent` simply misses harmlessly (the same shape as `requestPermission()` on `<wcs-idle>`, [idle-detection-tag-design.md](./idle-detection-tag-design.md) (ja) §4.1). Since 4.25 a rejection writes `error` only: `permissionState` is written only when the promise resolves (`"granted"`; anything else → `"denied"`), and the command resolves to `permissionState` as it then is (§8.4).

→ **Consequence**: calling `requestPermission()` repeatedly (unlikely in practice given the gesture constraint) settles `permissionState`/`error` in **resolve order rather than call order**, since there is no supersession through `_gen`. Browsers return a cached result immediately after the first permission dialog, so in practice that reordering is essentially never visible.

### 8.3 `wcs-tilt:change` is same-value guarded (all four of `alpha`/`beta`/`gamma`/`absolute` compared)
`_apply` skips the dispatch when all four fields of the new `deviceorientation` event match the previous snapshot (§3.3 MUST). The comparison is `===` (two nulls match).

→ **Consequence**: while the device is at rest, the native `deviceorientation` keeps firing at a high rate and on some platforms keeps producing identical values, but `wcs-tilt:change` only arrives when the value actually changed.

### 8.4 `wcs-tilt:error` is same-value guarded (`===` reference comparison) — a successful settle always clears it to `null`
`_setError` does not re-dispatch when `this._error === error`. A rejection from `requestPermission()` (a call outside a gesture context, say) builds a new object literal (`{ error: e }`) in each catch, so the reference changes every time and it fires on every failure. The exception is the synthetic failure for a browser with no `DeviceOrientationEvent` at all (4.25, §8.6): `requestPermission()` and `start()` pass one module-scope constant (`{ error: { name: "unsupported", message } }`, `errorInfo.code: "capability-missing"`), so it fires once however often they are called — the §7.4 shape. A call that settles without an exception (granted, a plain denied, an immediate granted in a non-gating environment) never reaches the catch, so `_setError(null)` is called first unconditionally — if the previous value was non-null, `wcs-tilt:error(null)` flies; if it was already null, the guard suppresses the dispatch.

→ **Consequence**: the inconsistency of "an old failure left in `error` while only `permissionState` updates" cannot happen — a successful settle always clears `error` before updating `permissionState` (the call order inside `TiltCore.requestPermission()`). Since 4.25 the reverse cannot happen either: a rejection leaves `permissionState` as it was. iOS rejects a call made outside a tap with `NotAllowedError` without showing its question, which is a refusal to ask, not a refusal by the user (`errorInfo`: `not-allowed`, `recoverable: true` — a call from a tap can still be granted). So `permissionState: "denied"` always means the browser answered so. Up to 4.24 the rejection set `"denied"`, and a page told a user who had never been asked that they had refused (found by the `stamp-rally` seam app, 2026-11-17, [seam-apps.md](./seam-apps.md)).

### 8.5 `wcs-tilt:heading-changed` is its own event, same-value guarded (4.25)
`heading` — degrees clockwise from north of the direction the top of the device points, `null` until known — is written per native event, in this order: a `deviceorientation` event with a finite `webkitCompassHeading` (iOS Safari, where `alpha` is relative) → that number; a `deviceorientationabsolute` event (Android Chrome, where `deviceorientation` is relative), or a `deviceorientation` event with `absolute === true`, with a finite `alpha` → `(360 - alpha) % 360`; any other event leaves it. `start()` subscribes to `deviceorientationabsolute` when `"ondeviceorientationabsolute" in window`; `stop()` / `dispose()` remove both listeners. The absolute event writes `heading` only — never `alpha`/`beta`/`gamma`/`absolute` — and dispatches no `wcs-tilt:change`. For a `deviceorientation` event the order is `wcs-tilt:change`, then `wcs-tilt:heading-changed`. `_setHeading` skips the dispatch when the value is `===` the previous one.

→ **Consequence**: an event that carries north does not always carry new angles, and the other way round, so the two outputs have two events and a binding of `heading` is not re-evaluated on every tilt change. `stop()` and a disconnect leave `heading` and the snapshot at their last values, so §22 has nothing to publish. The element does not correct `heading` for the screen's rotation or for tilt (tilt README, "A compass").

### 8.6 No `DeviceOrientationEvent` is not "granted" — and `supported` (4.25)
Where `typeof DeviceOrientationEvent !== "function"` (some desktop browsers; Playwright's WebKit on Windows), `start()` sets the shared `unsupported` error (§8.4; `errorInfo`: `capability-missing`, phase `probe`, not recoverable), subscribes to nothing and leaves itself restartable — a later `start()` decides again. `requestPermission()` there sets the same error and resolves to the unchanged `permissionState`. Up to 4.24 it answered `"granted"` there, and `start()` listened for an event that could not come, with no error. Where the class exists without `requestPermission` (Android, desktop), `"granted"` at once is unchanged. `start()` does not check `permissionState`, and does not clear `error`.

`supported` is `typeof DeviceOrientationEvent === "function"` with neither `featureUnavailable("accelerometer")` nor `featureUnavailable("gyroscope")` reporting a reason (an insecure context, or a Permissions-Policy under which Chromium sends no `deviceorientation`). It is computed at each read, never cached; `publishSupported()` — called by `observe()`, so on connect — dispatches `wcs-tilt:supported-changed` only when the value differs from the last one dispatched.

→ **Consequence**: `supported: false` means no reading can ever come and no tap changes that. `supported: true` does not say the device has a sensor: a PC has the API and none (Chromium there fires one event with `null` angles, then nothing), which a page learns only by waiting.

---

## 9. The four Generic Sensor siblings (accelerometer / gyroscope / magnetometer / ambient-light-sensor) — the `reading` and `error` firing contract

Reference: [`packages/accelerometer/src/core/AccelerometerCore.ts`](../packages/accelerometer/src/core/AccelerometerCore.ts) (all four are the same shape; gyroscope / magnetometer / ambient-light-sensor share the contract), [sensor-tag-design.md](./sensor-tag-design.md) (ja)

The four share the `Sensor` path completely, in both Core and Shell; the only difference there is the shape of the observed value (three axes x/y/z versus ambient-light-sensor's single scalar `illuminance`). Since 4.25 accelerometer and gyroscope have, in addition, a `devicemotion` fallback (§9.6) and a `requestPermission()` command with a `permissionState` output (§9.7); magnetometer and ambient-light-sensor do not. All four have `supported` (§9.8).

### 9.1 Nothing starts on connect — completely inert until the `start` command fires
The Shell's `connectedCallback` does not call `observe()` (it sets `display: none`, swaps in the SSR promise and, since 4.25, calls `publishSupported()`; sensor-tag-design.md §1.3). Merely binding leaves `x`/`y`/`z` (`illuminance`) at their initial `null` and fires no `wcs-*:reading` at all. The "lost initial snapshot" of screen-orientation §7.1 cannot arise for the readings (no reading is dispatched on connect); the one event a connect can dispatch is `wcs-*:supported-changed`, which a late binding replaces by reading the property (§9.8). `disconnectedCallback` calls `dispose()` (= `stop()`; on the fallback, unsubscribing from `devicemotion`), so **reparenting the element means stopping the sensor, with no automatic resumption** — values stay frozen at the last sample until `start` fires again.

→ **Consequence**: for the same reason as tilt §8.1, no `$connectedCallback` pull is needed. `start` normally fires after a `requestPermission`-style gesture flow, by which point the data-wcs bindings are established.

### 9.2 `reading` has **no** same-value guard (fires per sample) / `error` **does** (a composite name+message key)
`reading` is event-natured (a new sample each time) and is dispatched **every time**, even when the value happens to be identical (sensor-tag-design.md §1.1). `x`/`y`/`z` are getters derived from the single `wcs-*:reading` event (one native `reading` updates every axis at once). `error`, by contrast, is state-natured: `_setError` suppresses a re-dispatch only when **both** `error` (the name) and `message` match the previous ones — a differing name alone or a differing message alone re-dispatches. On the `devicemotion` fallback (§9.6) `wcs-*:reading` fires per event that carries values and passes the `frequency` thinning — also with no same-value guard.

### 9.3 `error` is sticky — it is not cleared by a successful (re)start or by receiving a reading
Unlike screen-orientation's `lock()`, which calls `_setError(null)` on success, the four monitoring sensors do **not** rewrite `error` on the success path of `start()`. After a failure (`unsupported`, a `SecurityError` from the constructor) followed by a successful retry, the previous `error` remains (see each README's "Notes and limitations"). Clearing and reinterpreting it is the consuming state's responsibility. Since 4.25 there is one writer of `null`, on accelerometer and gyroscope only: `requestPermission()` calls `_setError(null)` when the browser answers (granted, denied, or the immediate granted where there is nothing to ask), as tilt §8.4 — so a refusal to ask does not outlive the tap that is granted. A rejection sets `error` and leaves `permissionState` (§9.7). `start()` and readings still never clear it.

### 9.4 The trio of no `_gen`, fully synchronous paths, and never-throw
`start()`/`stop()` are synchronous subscribe/unsubscribe toggles with no async probe, so the `_gen` generation guard is unnecessary (sensor-tag-design.md §1.5, on the same grounds as network §5). The one awaited call is `requestPermission()` on accelerometer / gyroscope (4.25), whose post-await write is the benign value set of §8.2 — no `_gen` there either. never-throw is carried on four paths: (1) API absent — the class, and on accelerometer / gyroscope `DeviceMotionEvent` too — → `{ error: "unsupported", ... }`; (2) a synchronous exception from the constructor (permission refusal, a Permissions-Policy block) → caught into `error`; (3) a synchronous throw from a non-conforming `sensor.start()` → caught, then **torn down** (detaching the failed instance's listeners and returning `_sensor` to null) before going to `error` — the teardown lets the next `start()` retry with a fresh sensor; (4) since 4.25, the sensor's own `error` event: `_onError` tears the sensor down the same way **before** it publishes `error`, so the next `start()` — also one called from a `wcs-*:error` listener — builds a fresh sensor. Up to 4.24 the failed sensor stayed in `_sensor`, and `start()` was a no-op until `stop()` had been called, with nothing saying so. The teardown clears `_sensor` only when it still is that sensor: an `error` listener may have started a newer one while a non-conforming `sensor.start()` was still running. `start()` is idempotent while running (it does not create a second sensor), and `frequency` is read only at `start()`. Since 4.25 the Shell warns once per element (`[wcs/frequency-invalid]`) at `start()` when the `frequency` attribute is present, not blank, and not a positive finite number; the start goes on at the browser's default rate, as it silently did before.

### 9.5 The message fallback for an `error` event is the constant `"Sensor error"`
Where a native `error` event carries no `error` field, it is normalized to `{ error: "error", message: "Sensor error" }` (rather than storing the string `"undefined"` that `String(undefined)` would produce). The wording is identical across all four.

### 9.6 accelerometer / gyroscope: the `devicemotion` fallback is chosen at each `start()` (4.25)
Safari on an iPhone or iPad has no Generic Sensor classes, and the same data exists there as `devicemotion`. Each `start()` decides: the class (`Accelerometer` / `Gyroscope`) if it is a function — exactly the path above; else `window`'s `devicemotion` if `DeviceMotionEvent` is a function; else the `unsupported` error. The decision is not cached: a `start()` after a `stop()` decides again. `start()` is idempotent on the fallback too, and `stop()` / `dispose()` unsubscribe.

On the fallback a reading is published through the same `wcs-*:reading` event: for the accelerometer the event's `accelerationIncludingGravity` (`x`/`y`/`z` in m/s²), for the gyroscope its `rotationRate` converted from degrees per second (`x = beta·π/180`, `y = gamma·π/180`, `z = alpha·π/180`, in rad/s around the device's x / y / z axes). An event whose object is `null`, or one of whose three values is not a finite number, is skipped — a PC without the sensor fires such events. `devicemotion` has its own rate, so `frequency` thins instead of setting it: with a positive `frequency`, an event whose `timeStamp` is less than `1000 / frequency` ms after the last **published** one is dropped; a skipped event does not move that reference, and each `start()` begins afresh. Without `frequency` every event with values is published.

→ **Consequence**: the fallback has no failure path — `devicemotion` reports no error, and a device without the sensor sends nothing — so `error` there comes only from `requestPermission()` (§9.7). A page that read `unsupported` as "no sensor" no longer gets it in a browser that has `DeviceMotionEvent` and no sensor (desktop Firefox): nothing arrives, and nothing is reported. The sign of each axis on the fallback has not been verified on devices (the READMEs say so).

### 9.7 accelerometer / gyroscope: `requestPermission()` writes `permissionState` only when the browser answers (4.25)
`permissionState` is `"granted"` / `"denied"` / `"unknown"`, initially `"unknown"`, published on `wcs-accelerometer:permission-changed` / `wcs-gyroscope:permission-changed` and same-value guarded. It is the answer to iOS's `DeviceMotionEvent.requestPermission()` and nothing else: no Permissions API entry reports that answer, and the Generic Sensor's own permission stays with `<wcs-permission name="accelerometer">` / `"gyroscope"`. `requestPermission()` is async and never rejects; it resolves to `permissionState` as it is after the call. Its outcomes:

| Where | What it does | `permissionState` | `error` |
|---|---|---|---|
| The element would use the fallback, and `DeviceMotionEvent.requestPermission` is a function (Safari on an iPhone or iPad) — the promise resolves `"granted"` | calls it | `"granted"` | cleared to `null` |
| the same — it resolves with any other value | calls it | `"denied"` | cleared to `null` |
| the same — it rejects (iOS rejects with `NotAllowedError` when the call is not in a tap, without showing its question) | calls it | unchanged | `{ error: <name>, message }`; `errorInfo`: `not-allowed`, phase `start`, `recoverable: true` |
| The Generic Sensor class exists, or `DeviceMotionEvent` exists without `requestPermission` (Chromium; Firefox on Android) | calls nothing — there is no question | `"granted"` at once, synchronously | cleared to `null` |
| Neither API | calls nothing | unchanged | `{ error: "unsupported", ... }`; `errorInfo`: `capability-missing` |

A rejection with any other name goes through the family's taxonomy as usual — normally `sensor-error` (phase `execute`, not recoverable). `start()` does not check `permissionState`: it subscribes at once, and on iOS the readings begin once the user has allowed. Like tilt's (§8.2) the post-await write is a plain value set with no `_gen`, so repeated calls settle in resolve order.

→ **Consequence**: `permissionState: "denied"` means the user (or the browser for them) answered so; a refusal to ask leaves it where it was and says `recoverable: true`, because the same call from a tap can be granted. `<wcs-tilt>`'s question (`DeviceOrientationEvent.requestPermission()`) is a separate method: a page that uses both elements calls both commands in one tap handler. Nothing is remembered across page loads: after a reload `permissionState` is `"unknown"` again.

### 9.8 `supported` is computed at each read and published on connect (4.25)
`supported` says that this page can use the feature — the API is there and the page is not forbidden to use it — on all four: accelerometer: (`Accelerometer` or `DeviceMotionEvent` is a function) and `featureUnavailable("accelerometer") === null`; gyroscope: (`Gyroscope` or `DeviceMotionEvent`) and `"gyroscope"`; magnetometer: `Magnetometer` and `"magnetometer"`; ambient-light-sensor: `AmbientLightSensor` and `"ambient-light-sensor"`. `featureUnavailable` reports an insecure context, or a Permissions-Policy that turns the feature off where the browser lets a page read its policy. The getter is never cached. `publishSupported()`, which the Shell's `connectedCallback` calls, dispatches `wcs-*:supported-changed` only when the value differs from the last one dispatched (initially `false`).

→ **Consequence**: a binding reads the right value when it attaches (§7.1), and a reconnect dispatches nothing unless the value changed. `supported: true` does not say a sensor is present, nor that the user will allow it. Magnetometer and ambient-light-sensor have no fallback, so they are `supported: false` on an iPhone.

---

## 10. @wcstack/network — the monitoring firing contract

Reference: [`packages/network/src/core/NetworkCore.ts`](../packages/network/src/core/NetworkCore.ts), [`README`](../packages/network/README.md), [network-tag-design.md](./network-tag-design.md) (ja)

### 10.1 The initial snapshot fires synchronously during connect and does not reach the data-wcs binding (the same shape as screen-orientation §7.1)
The Shell's `connectedCallback` calls `observe()`, which reads `navigator.connection` synchronously as it subscribes and, if it differs from the default snapshot (every field null, `supported: false`), dispatches `wcs-network:change` immediately. In a supporting environment `supported` goes false→true, so that initial dispatch **always** happens — but per §4.1 the data-wcs listener attaches on a separate microtask, so it reaches nobody.

→ **Consequence**: the *event* does not arrive, but **the value does**. Since every observable property is output-only, the default authority is `element` and the binding reads the property directly when established (the same mechanism as §7.1). No manual pull is needed.

### 10.2 In an unsupported environment (Firefox/Safari) `change` never fires at all
With `navigator.connection` absent, `observe()`'s initial read returns `UNSUPPORTED_SNAPSHOT` — the same reference as the default — which the same-value guard suppresses. There is nothing to subscribe to afterwards either, so `wcs-network:change` never fires. Determining `supported` is therefore not a matter of waiting for an event but of **the property read when the binding is established** (the same mechanism as 10.1). Even in a supporting environment `supported` settles once on connect and never fires again, which makes that property read the only route to it (regression: `e2e/tests/monitor-initial-snapshot.spec.ts`).

### 10.3 `change` is same-value guarded on all five fields / `observe()` is idempotent / no `_gen`
`_apply` compares `effectiveType`/`downlink`/`rtt`/`saveData`/`supported` individually and does not dispatch when all five match (defence in depth against a double-fired native `change`). `observe()` is idempotent through the `_subscribed` flag (no duplicate listener), and `dispose()` resets the flag so dispose→observe revives it (the revival re-reads). The subscription is fully synchronous, so there is no `_gen` (network-tag-design.md §5). It is a pure monitor (`commands: []`) with no command surface.

---

## 11. @wcstack/permission — the monitoring firing contract

Reference: [`packages/permission/src/core/PermissionCore.ts`](../packages/permission/src/core/PermissionCore.ts), [`README`](../packages/permission/README.md)

### 11.1 A pure monitor (`commands: []`) — `state`, with four values derived from its event; `unsupportedReason` has an event of its own
`granted` / `denied` / `prompt` / `unsupported` are all getters derived from the single `wcs-permission:change` event (whose detail is the raw `state` value). `_setState` is same-value guarded and dispatches once only when `state` actually changed — the four derived values change in lockstep with `state`, so that notifies these five properties at once. Since 4.25 there is a sixth output, `unsupportedReason`, which says why `state` is `"unsupported"`. It has its own event, so a binding of `state` is not re-evaluated when only the reason changes (§11.5).

### 11.2 In a supporting environment the first value settles when `query()` resolves (asynchronously); only some unsupported cases dispatch synchronously during connect
In a supporting environment `observe(descriptor)` issues `navigator.permissions.query()` and the first `change` flies when the query resolves (not as a synchronous dispatch during connect — though the order between that resolve and the establishment of the data-wcs binding, itself on §4.1's separate microtask, is not guaranteed either). Where **the API is absent or the descriptor has no `name`**, by contrast, the transition from the initial `"prompt"` to `"unsupported"` is dispatched **synchronously** during `connectedCallback` and, as in §7.1, does not reach data-wcs (an `"unsupported"` arising from a query rejection comes at resolve time, i.e. asynchronously).

→ **Consequence**: determining `unsupported` is not a matter of waiting for an event but of **the property read when the binding is established** (the same mechanism as network §10.2; `state` / `granted` / `denied` / `prompt` / `unsupported` are all output-only, so the default authority is `element`).

### 11.3 `observe()` is a no-op while subscribed — swapping the descriptor does not re-query
After the subscription is established, `observe()` only updates the stored descriptor and **does not re-query even for a different `name`** (the v1 Shell is fixed to the descriptor from connect time). To switch permission, `dispose()` and then `observe()` with the new descriptor.

### 11.4 `_permGen` — bumped per query and on `dispose()` (a stale query attaches no listener)
An in-flight query bails at resolve time if the generation it captured has gone stale (attaching no listener and writing no state). Where a fast disconnect→reconnect leaves an earlier query to resolve later, only the current subscription holds a listener. While subscribed, `change` events from the live `PermissionStatus` (the user flipping a grant in browser settings) keep flowing in.

### 11.5 `unsupportedReason` goes first, with both values in place (4.25)
The `stamp-rally` seam app found the need (2026-11-17, [seam-apps.md](./seam-apps.md)). `"unsupported"` folds four situations — a Permissions-Policy turns the feature off for this page (`"policy-blocked"`), the context is insecure (`"insecure-context"`), the browser has no `navigator.permissions.query` (`"no-permissions-api"`), the browser rejected the name or `name` is empty (`"unknown-name"`) — and a page could not tell its user which. `unsupportedReason` is one of those four while `state` is `"unsupported"`, and `null` otherwise. `_setState(state, reason)` writes both fields before it dispatches anything, then dispatches `wcs-permission:unsupported-reason-changed` (detail: the reason; when the reason changed) and then `wcs-permission:change` (when the state changed). Each has its own same-value guard. The reason's event is dispatched alone when the reason changes while the state stays `"unsupported"` (an `observe()` with an empty `name`, then one with a policy-blocked name). A stale query (§11.4) writes neither.

→ **Consequence**: a handler of either event, and a binding of either output, reads a consistent pair — never `"unsupported"` with a `null` reason, nor a reason left beside `"granted"`. Like the other five, `unsupportedReason` is output-only, so a binding reads the property when it is established (§11.2). `"no-permissions-api"` and `"unknown-name"` say that the browser cannot answer, not that the feature is absent. Asking the page's policy logs nothing: a name the browser's policy does not list (`features()`) is not asked, where Chromium would print `Unrecognized feature`. The unit tests assert the order and the pair at both events (`packages/permission/__tests__/permissionCore.test.ts`); in real browsers `e2e/tests/io-screen-sensors.spec.ts` reads `unknown-name` in Chromium, Firefox and WebKit.

---

## 12. @wcstack/resize — the observation and firing contract

Reference: [`packages/resize/src/core/ResizeCore.ts`](../packages/resize/src/core/ResizeCore.ts), [`README`](../packages/resize/README.md)

### 12.1 Observation is command-driven (auto-observed on connect unless `manual`) / the initial size arrives as the observer's first entry
The `observe` command resolves the Shell's `target` and attaches `ResizeObserver.observe()`. Core dispatches nothing synchronously during connect; the initial size arrives as the first entry ResizeObserver itself delivers when observation begins (after layout in a real browser — normally later than the establishment of the data-wcs binding (§4.1), so §7.1's lost initial snapshot is not a practical problem here).

### 12.2 `change` has no same-value guard (fires per callback) / `observing` does
`entry` / `width` / `height` are getters derived from the single `wcs-resize:change` (event-natured, the same shape as intersection §2.4). A re-notification of the same size flows through as-is. `observing` is state-natured and same-value guarded.

### 12.3 `observe()` is idempotent for the same element and options / a change tears down and rebuilds, re-delivering the first entry
The same churn countermeasure as intersection §2.2. When the element or the options (`box` / `round`) change, the observer is rebuilt and **re-observing re-delivers the initial size** (which is why flipping `round` fires again with the new rounding). Idempotence is judged on **the requested** options (so that after a `box` fallback, re-observing does not rebuild and re-fall-back every time).

### 12.4 No `_gen` / unsupported and failures are silent no-ops (there is no error surface)
Establishing the subscription is synchronous, and a stale callback is stopped by the observer teardown in `disconnect()` itself, so no generation guard is needed. An absent `ResizeObserver` (SSR) is a silent no-op with `observing` left false. An unsupported `box` is retried once with `content-box`, and if that also fails it gives up with `observing` false — this node has no `error` property at all.

---

## 13. @wcstack/geolocation — the acquisition and monitoring firing contract

Reference: [`packages/geolocation/src/core/GeolocationCore.ts`](../packages/geolocation/src/core/GeolocationCore.ts), [`README`](../packages/geolocation/README.md)

### 13.1 Three generation counters — the one-shot is capture-only, the watch bumps
- `_permGen`: for the permission query. Bumped per query and on `dispose()` (the same shape as §11.4)
- `_acqGen`: for the one-shot. **Only `dispose()` bumps it**; `getCurrentPosition()` merely captures — so concurrent one-shots do not swallow each other's success (the same judgment as share / contacts being capture-only). Since the Geolocation API has no AbortController, the generation guard is the only means of invalidating an in-flight one-shot. `loading` is `true` while any one-shot runs (`_running` counts them; 4.37), and the outputs are what arrived last
- `_watchGen`: bumped by `watch()` / `clearWatch()` / `dispose()`. A callback from an old watch arriving after a clearWatch→watch restart cannot be rejected by a null check on `_watchId` (the new watch has re-set it), so it is rejected by generation comparison

### 13.2 `position` has no same-value guard (fires per fix) / a successful fix clears the error
`latitude` / `longitude` / `accuracy` / `coords` / `timestamp` are getters derived from the single `wcs-geo:position`, and a fix dispatches every time. On the watch path too, every successful fix calls `_setError(null)` (preventing a transient TIMEOUT from lingering; thanks to the same-value guard it is silent when error is already null). `watching` / `loading` / `permission` are same-value guarded; `error` is reference-guarded and each failure is a fresh object.

### 13.3 A watch error does not cancel the watch
The watchPosition error callback only raises `error`; `watching` stays true (the watchId is alive, and teardown is `clearWatch()`'s responsibility). To stop on a terminal error such as PERMISSION_DENIED, the consumer reacts to `error` and fires `clearWatch`.

### 13.4 `dispose()` resets `_loading`, with its event since 4.5
`dispose()` bumps all three generations and returns `_loading` to false. An in-flight callback that bailed will no longer clear loading, and leaving it set would let the same-value guard eat the loading=true edge of the next acquisition after a reconnect — hence the reset. Up to 4.4 it was **silent** (no dispatch), which left `loading: true` in the state of a page whose route came back; it is published since 4.5 (§22).

### 13.5 The permission probe starts in the constructor / `getCurrentPosition()` never rejects (every path resolves)
The first permission probe starts in Core's constructor (before connect). `getCurrentPosition()` resolves on every path — stale, success, and failure (so as not to hang the SSR connectedCallbackPromise). A non-`manual` connect auto-starts either watchPosition() or getCurrentPosition() depending on the presence of the `watch` attribute.

---

## 14. @wcstack/idle — the `start()` and `change` firing contract

Reference: [`packages/idle/src/core/IdleCore.ts`](../packages/idle/src/core/IdleCore.ts), [`README`](../packages/idle/README.md), [idle-detection-tag-design.md](./idle-detection-tag-design.md) (ja)

### 14.1 Nothing starts on connect (no auto-start)
`observe()` is a synchronous no-op. The permission is gesture-gated, so an automatic start on connect would always fail and is deliberately absent by design (idle-detection-tag-design.md §6). For the same reason as tilt §8.1 and sensor §9.1, no initial snapshot is lost structurally and the `$connectedCallback` pull idiom is unnecessary.

### 14.2 `start()` is the "stop then new generation" supersede style / dispatches the initial state on success
`start()` begins by calling `stop()` (aborting the old session, removing its listeners, bumping `_gen`) and then captures the new generation — the same "a new call overtakes the old" style as fetch, and **the opposite** of share / contacts being capture-only. After `await detector.start()` succeeds it calls `_setError(null)` → `_setState(detector.userState, detector.screenState)`, so **the initial idle state arrives when start() succeeds** (normally with the data-wcs bindings already established, since it follows a gesture flow). On failure it tears down the failed session's listeners and controller before flowing into `error` (leaving them in place would let a later `change` from the same instance write state contradicting the error just recorded).

### 14.3 An AbortError originating from stop needs no special-casing (`_gen` moves first)
`stop()` does `_gen++` **before** `abort()`, so an AbortError caused by stop is always judged stale by the time the catch is reached. The signal is private, so no AbortError of other origin exists — which is why there is no AbortError branch inside the catch.

### 14.4 `change` has a composite same-value guard / `requestPermission()` has no `_gen`
`wcs-idle:change` is suppressed only when **both** `userState` and `screenState` match the previous ones (a difference in either fires). `requestPermission()` is a benign post-await write of the same shape as tilt §8.2 (no `_gen`): a successful settle (granted, a plain denied) does `_setError(null)`, while a rejection fires every time with a fresh `{ error }`.

---

## 15. @wcstack/wakelock — the desired / actual and re-acquisition firing contract

Reference: [`packages/wakelock/src/core/WakeLockCore.ts`](../packages/wakelock/src/core/WakeLockCore.ts), [`README`](../packages/wakelock/README.md)

### 15.1 The two phases desired (`active`) and actual (`held`) — only `held` is exposed
The OS releases the lock on its own when visibility is lost and so on, so "wanted" (`_active`) and "held" (`held`) diverge. Only `held` / `error` are bindable; desired is a non-bindable plain getter (a value that does not change on an OS auto-release, so it is not made observable). `held-changed` is same-value guarded. On connect it auto-requests only when the `active` attribute is present and it is not `manual`.

### 15.2 Two routes to re-acquisition — returning through visibilitychange, and a release while still visible (lease renewal)
In addition to a hidden→visible return (re-acquiring where desired and not held), an OS release **while still visible** (battery-low, power-saver, and the like, without an accompanying `visibilitychange`) triggers a re-acquisition attempt right after held=false is reflected through the sentinel's `release` event. A failed re-acquisition records `error` and stops (it attaches no listener, so no `release` re-entry and no loop).

### 15.3 The same-value guard on `error` is the family's only **value comparison** (name plus message)
In a denied environment the rejection of every re-acquisition on a visibility return builds **a fresh Error each time**, so reference comparison would not guard. Comparing `name` plus `message` by value means that toggling hidden→visible in a permanently denied environment fires `wcs-wakelock:error` only the first time. A transition that passes through null (cleared on success, then failing again) always fires again.

### 15.4 Two stages, `_gen` plus an in-flight flag — one coalesced retry if superseded
`_gen` is bumped by `release()` and at the start of each acquisition. The `_acquiring` flag prevents a duplicate platform call from concurrent `request()`s (two rapid visibilitychanges, or a release→request overlap), and an acquisition superseded mid-await drops its sentinel and then retries **exactly once** if it is still desired, not held, and visible. A chain of retries can only lengthen with the number of external overlaps — a bounded design.

---

## 16. fullscreen / pointer-lock / picture-in-picture (the target-reference trio) — the `active` and `error` firing contract

Reference: [`packages/fullscreen/src/core/FullscreenCore.ts`](../packages/fullscreen/src/core/FullscreenCore.ts), [`packages/pointer-lock/src/core/PointerLockCore.ts`](../packages/pointer-lock/src/core/PointerLockCore.ts), [`packages/picture-in-picture/src/core/PipCore.ts`](../packages/picture-in-picture/src/core/PipCore.ts), [fullscreen-tag-design.md](./fullscreen-tag-design.md) (ja) (the archetype; the other two nodes are described as deltas from it)

### 16.1 `active` is derived by self-filtering "the document-wide value === my resolved target" (same-value guarded)
`active` is published through `wcs-fullscreen:change` / `wcs-pointer-lock:change` / `wcs-pip:change`. Each instance decides not "is something fullscreen / locked / in PiP" but "is **my** resolved target that", so several coexisting instances separate correctly (fullscreen-tag-design.md §2.1). The detail shape is `{ active }` plus getters for fullscreen and PiP, and a plain boolean for pointer-lock (a known design difference within the family).

### 16.2 `error` / `errorInfo` are bindable (event-backed, reference-guarded) — the same in all three
Both are declared in `wcBindable.properties` (`semantics: "state"`): `wcs-fullscreen:error` / `wcs-fullscreen:error-info-changed`, `wcs-pointer-lock:error` / `wcs-pointer-lock:error-info-changed`, `wcs-pip:error` / `wcs-pip:error-info-changed`. `_setError` is guarded on the reference (each failure is a fresh object and a clear passes the literal `null`, so only a redundant `null` → `null` is dropped); it commits `errorInfo` and dispatches `…:error-info-changed` first, then `…:error`. A request or an exit that succeeds clears both to `null`. They can be bound (`error: fsError; errorInfo: fsErrorInfo`) or read from the element after the command's promise settles — except a refusal that arrives as an event (§16.7), which lands after it. (Until 2026-11-17 this section said `error` was pull-only, with no event; the code and the three READMEs had already made both bindable.)

### 16.3 Where the subscription lives: document for fullscreen and pointer-lock, the `<video>` itself for PiP
fullscreen attaches `fullscreenchange` (with a webkit fallback) and pointer-lock `pointerlockchange` (same) to the document. PiP attaches `enterpictureinpicture` / `leavepictureinpicture` to the resolved `<video>` and re-wires when the target changes. PiP also re-wires through `observe(element)` inside `requestPictureInPicture()` itself, so `active` tracks a `<video>` that appeared after connect time.

### 16.4 An initial firing on connect happens only when (re)connecting in an already-active state
`observe()` and target resolution on connect re-derive `active`, but normally it is false→false, the same-value guard catches it, and there is no dispatch. Only when (re)connecting while pointing at an element that is already fullscreen / locked / in PiP does a synchronous dispatch occur during connect and, for the same reason as §7.1, fail to reach data-wcs. Since the request APIs require a user gesture, in practice this arises mainly on reparenting. Since 4.25 this is the ordinary case after a disconnect while active (§16.6). An element state already bound that comes back (a route's nodes, a moved element) delivers the `true` through its event; an element bound for the first time is read at bind.

### 16.5 Async commands are `_gen` last-wins / the no-op check in the exit commands comes before the bump / pointer-lock's exit is synchronous
`requestFullscreen()` / `requestPictureInPicture()` bump and capture `_gen` per call (the same last-wins as screen-orientation §7.2; `dispose()` bumps too). `exitFullscreen()` / `exitPictureInPicture()` perform their silent no-op checks ("already inactive", "API absent") **before** the `_gen` bump — so that a call which does nothing does not make an in-flight request stale and swallow its error / active update. pointer-lock's `exitPointerLock()` is a synchronous platform API (returning `void`), so it has no `_gen`, only a defensive try/catch. Since 4.25 a request made with a call that returns no promise (Firefox's `requestPointerLock()`, the prefixed fullscreen API) is not awaited: `error` is cleared and `active` re-derived synchronously in the call, and the request then waits for the document's events (§16.7). An `exitFullscreen()` that runs (not its no-op) drops such a waiting request, as it makes a pending promise stale.

### 16.6 A disconnect publishes `active: false`; the reconnect reads the truth (4.25)
The `stamp-rally` seam app found it (2026-11-17, [seam-apps.md](./seam-apps.md)). `dispose()` removes the listeners (document for fullscreen and pointer-lock, the `<video>` for PiP) and then sets `active` to `false` through the normal setter, so the change event fires when it was `true`: an element out of the document hears nothing and can no longer vouch for the value. Before, the browser ended the fullscreen or the lock when the target left with the element, nothing reported it, and state kept `true`. Nothing is exited by the disconnect. `connectedCallback` resolves the target again and re-derives `active`, which publishes `true` if the target is still active. A moved element (no `connectedMoveCallback` here: the target depends on where the element is) reports `false`, then `true`. A disconnect while not active fires nothing.

### 16.7 A refusal that arrives as an event sets `error` — only for a request without a promise (4.25)
While subscribed, fullscreen listens to `fullscreenerror` (`webkitfullscreenerror` where `onfullscreenerror` is absent) and pointer-lock to `pointerlockerror` (`webkitpointerlockerror` likewise). A request records whether its platform call returned a promise. One that did is answered by that promise alone: Chromium and WebKit fire the event for the same refusal as well, WebKit before it rejects when it refuses asynchronously (`WrongDocumentError: Pointer lock requires the window to have focus.`), and the rejection carries the reason. One that returned nothing — Firefox's `requestPointerLock()`, the prefixed fullscreen API — waits for the document: the change event that makes the instance active ends the wait, and the error event sets `error` to `new DOMException("The browser refused the … request.", "NotAllowedError")` (`not-allowed`, `recoverable: true`; the event carries no reason). So one refusal is reported once, in every browser. An error event with no request of this instance waiting is another instance's and is ignored. A later request, `dispose()` and (fullscreen) an exit that runs drop a waiting request. The error lands after the command's promise has settled. PiP has no such event.

### 16.8 `supported` is computed when read and published on connect (4.25)
`supported` (`wcs-fullscreen:supported-changed` / `wcs-pointer-lock:supported-changed` / `wcs-pip:supported-changed`, `detail` the boolean) is a getter that probes the browser on every read; `observe()` dispatches the event when the value differs from the last one dispatched (initially `false`). Fullscreen: not forbidden by the Permissions-Policy, `document.fullscreenEnabled ?? document.webkitFullscreenEnabled` is `true`, and `Element.prototype` has `requestFullscreen` / `webkitRequestFullscreen`. PiP: not forbidden by the policy, `document.pictureInPictureEnabled === true`, and `HTMLVideoElement.prototype.requestPictureInPicture` exists. Pointer lock: `Element.prototype` has `requestPointerLock` / `webkitRequestPointerLock` (no policy governs it). The policy is asked before `fullscreenEnabled` / `pictureInPictureEnabled` are read where the browser exposes one (Chromium); WebKit and Firefox expose none, and WebKit logs a console error on each read of `fullscreenEnabled` in a forbidding frame. Neither fullscreen nor Picture-in-Picture needs a secure context, so an insecure context alone is not `false`.

## 17. A cross-cutting contract: custom states (CustomStateSet / `:state()`) are a synchronous projection of the last event fired

Applies to: every I/O node. The canonical design is `custom-state-reflection-design.md` §3.5 (ja); the implementation rules are guidelines §4.5.

### 17.1 Reflection runs synchronously during the dispatch of that event
In its constructor (i.e. at upgrade) the Shell registers reflection listeners for its own `*-changed` / `:error` events, and never removes them. Registration happens **before Core is created (`new Core(this)`)** so as not to miss the first event Core dispatches synchronously inside the constructor (speak/listen's `unsupported-changed`, say). A user listener that did `addEventListener` after the upgrade **always sees the states already reflected** (by listener registration order). A listener registered before the upgrade may run before reflection — that order is not guaranteed.

### 17.2 The states are a projection of events, not of properties
Whether a same-value guard applies follows each event's own contract (fetch §1.1's `loading-changed` fires unconditionally, but `add`/`delete` are idempotent so there is no observable difference). Every state starts off. States are not cleared on disconnect or `dispose()` — on nodes where dispose fires a state-resetting event, the states follow automatically.

### 17.3 Where reflection is impossible it disables itself quietly
Where `attachInternals` is absent (including the happy-dom test environment) and on older Chromium (<125), which rejects state names without a dash, a probe at acquisition time makes the whole reflection path a no-op. Functionality, events, and properties are entirely unaffected. The `debug-states` attribute mirror (`data-wcs-state-*`) is disabled at the same time (it displays the states; it is not an alternative surface).

> **Remaining work**: contract sections for the monitor nodes are all written, §7 through §16 (2026-07-06). When adding a new async primitive tag, follow the guidance in §6: re-read the implementation and add a section here (do not assert anything the implementation cannot confirm).

---

## 18. @wcstack/raf — the frame delivery and paint contract (2026-07-10, partly measured)

Covers: the frame loop of `RafCore.start()`, the normalization of `dt`, the two phases of `suspended`, and the measured answer to "does making rAF the source line up with paint". The design is `raf-tag-design.md` (G1/G2/G3 decided).

### 18.1 `tick` fires per frame from the rAF callback (no same-value guard, reading style)
The only time source is the `DOMHighResTimeStamp` argument of the callback (`performance.now()` is never mixed in). The detail is `{ count, elapsed, dt, timestamp }`, with `tick`/`elapsed`/`dt` as getters derived from the same event (guidelines §4.2). The notification tick from `reset()` is not a frame, so its `timestamp = 0`. `running`/`suspended` are same-value guarded.

### 18.2 `dt` represents only the interval between frames of continuous running (G3)
`start()` / `resume()` / `visibilitychange` (both edges) discard `_lastTs`, so the `dt` of the next frame to arrive is 0. **A difference spanning an interruption never reaches an observer.** There is no upper clamp — how to handle a slow frame is the consumer's domain decision (the maze demo puts `Math.min(dt, 40)` on the physics side). `elapsed` is Σdt, so this normalization automatically makes it "active time" (there is no segment bookkeeping).

### 18.3 `running` / `suspended` are the desired / actual two phases (the same shape as §15 wakelock)
In a hidden tab, rAF **stops completely** (unlike setInterval's ~1Hz throttle). `running` is the intent that start was called, and stays true while hidden. `suspended` is derived as "running and hidden", driven by the `visibilitychange` that `observe()` (the Shell's connect) subscribes to. Before observe() and in an environment with no document it is always false. stop/pause remove the intent, so suspended goes false immediately too. Verified in a real browser: with a synthetic visibilitychange, `suspended` true/false and the CSS match of `:state(suspended)` were both confirmed (headless Chromium).

### 18.4 [Measured] A state write originating from tick reaches the DOM "by the next frame" — exactly one frame of paint delay
Measurement (headless Chromium; `<wcs-raf>` → `eventToken.tick` → `$on` incrementing a counter → a `textContent` binding):
- Within the same task as the tick dispatch (at a `setTimeout(0)` after the microtask drain), the DOM holds **the previous frame's value** (100 out of 100 runs).
- By the next frame's rAF callback it is applied (≥99 out of 100).

So `wcs-raf`'s tick lines up with vsync, but a paint that has been through `@wcstack/state`'s event → `$on` → updater pipeline is **exactly one frame late**. The updater itself is a `queueMicrotask` (per §4), which means a task boundary exists somewhere upstream (not yet identified — a candidate for investigation on the state side. Flushing within the same frame would remove one frame of visual delay from the event-driven updates of every I/O node).

Consequences: (1) this is not specific to raf but a general property of writes through event-token / two-way (the old `<wcs-timer interval="16">` loop behaved the same, so it is not a regression from the raf migration). (2) It does not affect the correctness of dt-based physics or logic. Only the visual delay of +1 frame (~16.7ms). (3) How it was verified: a Playwright probe against the maze demo in examples (reading the DOM from a tick listener via `setTimeout(0)`, and reading it on the next frame).

---

## 19. @wcstack/audio — the application-time and rebuild contract (2026-08-03)

Covers: when a value applied to `<wcs-audio>` becomes audible, and which DOM changes induce a graph rebuild. The design is [audio-tag-design.md](./audio-tag-design.md) (ja); the grounds are [ADR-14](./architecture-hardening/14-handle-graph-wiring.md) (G4/G5 adopted).

### 19.1 A node with an external clock exposes desired only and does not specify the application time (cross-cutting)

**This section is not specific to audio; it applies to every node with a clock of its own (an audio thread and the like).**

> A write to an input property is accepted synchronously and the getter returns the new value immediately (desired). **The time at which that value becomes audible (or otherwise effective) depends on the render quantum and output latency of the API in question, and this contract does not specify it.** The effective value (actual) is not exposed.

§18.4's raf could be pinned to "exactly one frame" by measurement, but audio's render quantum (128 samples) plus `outputLatency` is hardware-dependent and cannot be fixed to a value. So "not specified" is itself the contract.

Consequences:
- The same-value guard operates on the **desired value** (`param.value` is never read back).
- Parameter updates are smoothed with `setTargetAtTime(v, currentTime, 0.02)`. **Those 20ms are part of the contract**, to prevent clicks — not an implementation detail.
- It is the shape of exposing only **one side** of §15 wakelock's desired/actual pair (wakelock exposed the actual side, `held`; here it is the other way round).

### 19.2 Only the enumerated DOM changes induce a rebuild (MUST NOT extend)

| Change | Reaction |
|---|---|
| a numeric attribute or property (`frequency`, `gain`, `attack`, …) | **live update**, applied to every instance including sounding voices |
| a structural attribute (`id`, `out`, `param`, `note`, `master`, `poly`) | **rebuild** |
| adding, removing, or moving an audio tag | **rebuild** |
| any other DOM change | **nothing (MUST NOT rebuild)** |

That last row is not decoration. The root `MutationObserver` is attached with `subtree: true`, but **it filters on whether the mutated node is an audio element**. Without the filter, adding a single `<div>` for a control cuts off the sound currently playing (the actual behavior of the prototype `wcs-synth.js`).

### 19.3 A rebuild comes with an audible break

Rebuilding the graph discards every sounding voice. That is not an implementation convenience but a side effect **stated as part of the contract**, and the flip side of the design intent that structure is something you declare, not something you animate.

### 19.4 Rebuilds coalesce on a microtask, and `setPatch` is idempotent

- Consecutive DOM edits are bundled into one rebuild. On a microtask, not a task (the cross-cutting contract of §3).
- `setPatch()` distinguishes a rebuild from a live update automatically, using **a structural hash that serializes the topology alone**. Numbers are not part of the hash. So a caller may re-submit the whole patch at any time without classifying the kind of change, and a re-submission with no change costs nothing (the same shape as resize's idempotent `observe()`, §12.2).
- There are two routes by which `setPatch` actually gets called (each element's `connectedCallback`, and the `MutationObserver`'s delivery). From the second call onward, a matching structural hash means no rebuild, so **the nodes are built exactly once**.

### 19.5 `dispose()` is not terminal

`dispose()` discards the graph and unsubscribes from the shared context's `statechange`, but a later `observe()` / `setPatch()` rebuilds it. An element going silent forever just because it moved within the DOM is unacceptable (the same shape as permission's `dispose()` → `observe()` resumption, §11.3).

### 19.6 Voice reclamation is on the audio clock (not timer-dependent)

A released voice is reclaimed only once `freeAt = noteOff + release * 3 + 0.3` (on the audio clock) has passed. **No wall-clock timer is used**: in a background tab `setTimeout` is throttled to about one-minute intervals while audio keeps playing, so a timer-based approach would leak a voice per key press.

---

## 20. @wcstack/router — post-commit focus and announcement (2026-08-28)

Reference: [`packages/router/src/a11yPolicies.ts`](../packages/router/src/a11yPolicies.ts), [a11y-design.md](./a11y-design.md) §3-4

### 20.1 The opt-in policies run after commit, outside the mutation

`focus="heading"` and `announce="title"` are applied inside `applyRoute`, immediately after the committed judgment (guard passed, mutation applied, `router.path` updated). The announcement write is a plain DOM update outside `mutate()` — it is never part of a view transition. A guard-rejected navigation reaches neither policy (a11y-design D4).

### 20.2 The first route application never focuses or announces

`lastRoutes.length === 0` skips both policies — the same predicate, and the same reason, as view-transition's "never wrap the first application" (§4.3): page load belongs to the browser.

### 20.3 The announcement is a commit-time snapshot of `document.title`

`<wcs-head>`'s static title swap completes synchronously inside `mutate()`, so the snapshot always reads the new route's static title. A bound title (`<title data-wcs>`) may still be stale at commit (the binder-queue delay window), and a title change outside navigation (e.g. a locale switch) is never re-announced. Both are documented limitations, not bugs (a11y-design D2).

### 20.4 Interaction with §4.3 (view-transition frame landing)

The policies run when the transition promise awaited by `applyRoute` resolves — that is at **mutation application**, not animation completion (the transition-runner contract). Under an arbiter that accepts `router`, focus and announcement therefore land on the frame where the route content was swapped, possibly while the animation is still playing. "After the animation" is not expressible under the current protocol and is a non-goal (a11y-design D3 / §10).

## 21. @wcstack/router — the observation-surface commit and firing contract (2026-08-28)

Reference: [`packages/router/src/components/Router.ts`](../packages/router/src/components/Router.ts) `commitNavigation`, [router-state-contract-design.md](./router-state-contract-design.md) §3.4 / §4.4

### 21.1 Commit first, fire after — and the firing order

On a committed navigation, the router commits **all** internal values (`params`, `typedParams`, `searchParams`, `routeName`, `path`) synchronously, and only then fires the change events, in the fixed order `wcs-router:params-changed` → `wcs-router:route-name-changed` → `wcs-router:search-changed` → `wcs-router:path-changed` — each only when its value actually changed (params: shallow compare of string values; search: order-independent record compare; the rest: value compare). Any listener that reads the element's properties, from any of the four events, sees the consistent post-navigation snapshot; a half-committed state is not observable **on the element**. `path` fires last and doubles as the "navigation finished" signal.

The guarantee's subject is the element properties. On the state side the four events write sequentially, so a handler wired to an early event can still observe mid-sequence *state* values; anything that depends on several surfaces should key off `path`.

`path` is also sent after the route's content is placed, and the other four before it, so the new content's bindings read the new params and data from their first evaluation ([router README](../packages/router/README.md), Firing contract). Without `<wcs-view-transition>` the content is placed synchronously and nothing runs in between. With it, the content is placed in the transition's update callback, a frame later, and for that frame the state's `path` is still the page being left while `routeName`, `params` and `searchParams` are the new one. Code that runs in that frame for another reason — a response, a timer, a stream message — and needs where the reader is now reads `routeName` / `params` / `searchParams`, or `location`, not `path`: a 401 handled there sent the reader, after the login, back to the page being left ([seam-apps.md](./seam-apps.md), landing city-library). `path` keeps its meaning — the navigation has finished and its content is on the page. Decided 2026-10-31 ([v4-direction-2026-10.md](./v4-direction-2026-10.md) §5.10): the two moments are documented rather than merged. Sending all five in the update callback would take the state's reactions to `routeName` out of the router's transition (a second transition would cut its animation), and sending `path` before the content would end the signal.

### 21.2 A guard-rejected navigation fires nothing

`committed === false` updates no internal value and fires no event — the pre-existing "no `path-changed` on a rejected path" norm, extended to the whole surface.

### 21.3 Same-match navigations skip the pipeline

A navigation whose basename-sliced pathname equals the current committed `path` (never before the first successful commit) skips `matchRoutes`, the guard phase, `showRouteContent`, the transition-runner hand-off, and the a11y policies of §20. Only `search` is committed, so at most `search-changed` fires. In the Navigation API path, `scroll` stays at the spec default for traverse navigations (browser restoration) and is `"manual"` for push / replace; `focusReset` is always `"manual"` on a same-match.

### 21.4 Late-attaching bindings miss nothing

The observation members are read at binding attach, and the **first** commit's change detection compares against the internal initial values (`{}` / `""`), so a binding attached before the router's first route resolution is updated by the first commit's events, and one attached after reads the committed values directly. There is no seed and no await in either order.

## 22. A cross-cutting contract: a disconnect publishes what it changes (2026-10-19)

Applies to: every I/O node. The `state-field-report` seam app found it ([seam-apps.md](./seam-apps.md)). `@wcstack/router` takes a left route's nodes out of the document and puts the same nodes back on the next entry ([router README](../packages/router/README.md#where-route-content-lives)), and `@wcstack/state` keeps their bindings, learning an output's value only from the output's event. So an output that a disconnect changes without its event stays wrong in state after the way back. `<wcs-camera>` set `active` to `false` that way: the page said the camera was live, and a Start button disabled while `active` stayed disabled. An audit found 13 packages doing one of two things: resetting an output without its event, or dropping (through the generation guard) the completion that would have changed it.

### 22.1 Every state output a disconnect changes is published, synchronously
`disconnectedCallback` — `dispose()` and whatever the Shell calls before it — dispatches the change event of every `semantics: "state"` output whose value it changes, through the same setter and same-value guard as any other change. The reset itself stays: §13.4's reason (the next operation's `true` edge must not be eaten by the guard) still holds; only the silence is gone.

### 22.2 An operation the disconnect abandons reports its end
When the generation guard (`_gen`, or the operation lane's owner generation) will drop an operation's completion, `dispose()` ends the operation itself: `loading`, `speaking` / `pending` / `paused`, `listening`, `recording` / `paused`, `connected` / `readyState` go back, with their events. What the operation would have produced (a value, an error) is still not written — that is what the guard is for. One exception, the author's decision: `<wcs-recorder>` keeps a recording in progress. It stops, and the clip arrives as `wcs-recorder:recorded` when the browser delivers it, as when the stream's tracks end (camera README).

### 22.3 What a disconnect does not change stays, and fires nothing
An output that `dispose()` leaves alone keeps its value: a position, the transcripts, a value already fetched, `progress` where an upload stopped (as on any abort). A reparented element keeps its last state, as before. An error that `dispose()` clears (`<wcs-broadcast>`, `<wcs-worker>`) is published as `null`. Before, the next open's own `null` hit the same-value guard, and state kept the old error.

### 22.4 The nodes this changed (4.5)

| Package | Outputs published on disconnect |
|---|---|
| camera | `<wcs-camera>` `active`; `<wcs-recorder>` `recording`, `paused` (and the clip, §22.2) |
| clipboard | `loading` |
| geolocation | `loading` |
| speech | `<wcs-speak>` `speaking`, `paused`, `pending` (an utterance in flight still finishes: speechSynthesis is global); `<wcs-listen>` `listening` |
| broadcast, worker | `error`, `errorInfo` (`null`) |
| websocket | `connected`, `loading`, `readyState` (`CLOSED`) — the socket's own `close` is dropped as stale |
| contacts, credential, eyedropper, share | `loading` |
| upload | `loading` |
| audio (4.17) | `voices` (0); `state` / `running` / `suspended` (`"suspended"`, unless `"unsupported"`) — a disposed root holds no context, so it reads like one before its first gesture; the reconnect's `setPatch()` publishes the context's state again |
| midi (4.17) | `devices` (`[]`; `close()` too) — `connected` already was |
| fullscreen, pointer-lock, picture-in-picture (4.25) | `active` (`false`) — the element stops listening, so it can no longer vouch for the value; nothing is exited, and the reconnect's target resolution publishes `true` again if the target is still active (§16.6) |

The other nodes already dispatched every change their disconnect makes, or change nothing on it. Audio and midi were believed to: the `music-room` seam app found them leaving `voices`, `running` and `devices` behind (4.17, [seam-apps.md](./seam-apps.md)).

### 22.5 Testing
Each node has a test that disconnects with the operation in flight, asserts the event, and (where it applies) checks that the next operation after a reconnect still fires its `true` edge.

## 23. A cross-cutting contract: connect-time work reads the inputs of the next microtask (2026-10-25)

Applies to: every I/O node that starts work when it is connected. The `shift-desk` seam app found it ([seam-apps.md](./seam-apps.md)). On a parameter-only navigation `@wcstack/router` takes a route's content out and puts the same nodes back ([router README](../packages/router/README.md#where-route-content-lives)), after publishing the new params. `@wcstack/state` writes what depends on them — an element's `url`, `key`, `name`, `src`, a gate such as `manual` — in a microtask queued before the content goes back (§4). A node that started its work inside `connectedCallback` acted on the previous route's inputs: `<wcs-ws>` joined the previous ticket's chat and closed it again, and an audit of the family found the same in 17 packages — the previous camera device, the previous permission, a timer started against a `manual` the state was about to write. `<wcs-fetch>` never did: it decides in a microtask (§1).

### 23.1 The decision is taken in one microtask, with the inputs then
`connectedCallback` takes the steps that read no input at once (upgrading properties, hiding the element, registering the auto-trigger) and queues the decision: whether to start (`manual`, `autostart`, `auto`, `monitor`, `active`), and with what. The microtask reads the inputs as they are, and does nothing if the element left the document meanwhile. Input changes in the same task — a spread writing `url` and then `manual`, an upgrade's `attributeChangedCallback` and `connectedCallback` — fold into the same decision, so the work runs once.

### 23.2 The first connect stays synchronous where the page uses the result in the same task
`<wcs-storage>` loads, `<wcs-broadcast>` opens its channel and `<wcs-worker>` starts at once on their first connect: a binding attached in the same task (a route's content handed to `@wcstack/state` right after its insertion) pulls `<wcs-storage>`'s `value` (`#init=element`) and expects it loaded, and a post in the same task is expected to reach the channel or the worker. A reconnect — the case above — decides in the microtask.

### 23.3 An explicit command takes the decision
A start-type command called before the microtask (`connect()`, `trigger`, `start()`, `open()`, `observe()`) does the work with the inputs at that moment, and the pending decision is dropped, so the work runs once. A stop-type command (`close()`, `stop()`, `reset()`, `release()`, `stopMonitor()`, `terminate()`, `unobserve()`, `disconnect()`) drops it too, so an element appended and stopped in one task stays stopped, as it did when the start was synchronous. `pause()` (`<wcs-timer>`, `<wcs-raf>`) takes the decision now and then pauses, so the run is paused and resumable.

### 23.4 `connectedCallbackPromise`
Where the promise stood for the connect-time work (`<wcs-permission>`'s query, `<wcs-defined>`'s watch), it is armed in `connectedCallback` and settles with the work the microtask started, or at once when the element left; `disconnectedCallback` settles it too, so awaiting never hangs. Where it was an immediately resolved readiness, it still is.

### 23.5 The nodes this changed (4.8)

| Package | What waits for the microtask |
|---|---|
| websocket | connecting (`url`, `manual`); a later `url` change reconnects in the microtask too, and since 4.26 a cleared one closes (§30.1) |
| sse | connecting (`url`, `manual`); since 4.26 a cleared `url` closes in it (§30.1) |
| storage | a reconnect's load (`key`, `manual`); the first connect loads at once (§23.2) |
| broadcast | a reconnect's open (`name`, `manual`); the first connect opens at once |
| worker | a reconnect's start (`src`, `manual`); the first connect starts at once |
| camera | `<wcs-camera>`'s auto-start (`autostart`) and the constraints it acquires with (`device-id`, `facing-mode`, `audio`, `width`, `height`) |
| speech | `<wcs-listen>`'s auto-start (`manual`) and its recognition options (`lang`, `continuous`, `interim`, `max-restarts`) |
| geolocation | the request or watch (`manual`, `watch`, `high-accuracy`, `timeout`, `maximum-age`) |
| midi | the access request (`auto`, `sysex`); since 4.17 also the re-acquisition of an access the last `request()` got, while still granted — an answer from the Permissions API that is not `granted` is published as `permission` |
| permission | the query (`name`, `user-visible-only`, `sysex`) |
| timer | the auto-start (`manual`, `interval`, `repeat`, `once`, `immediate`) |
| clipboard | monitoring (`monitor`) |
| wakelock | the auto-acquire (`manual`, `active`); a later change of `active` still acts at once |
| raf | the auto-start (`manual`, `repeat`, `once`) |
| intersection, resize | observing (`manual`, `target` and the options); a later option change re-observes in the microtask |
| defined | the watch (`tags`, `mode`, `timeout`), also after a later change |

### 23.6 What is left as it was
Nodes whose connect-time work nothing can observe before it is corrected: `<wcs-fullscreen>`, `<wcs-pip>` and `<wcs-pointer-drag>`, `<wcs-pointer-lock>` resolve their `target` again on its change, `<wcs-media-query>` evaluates the new query (its same-value guard hides the old one), and `<wcs-audio>` ramps its gains to the new values in about 20 ms. `<wcs-fetch>` already decided in a microtask. The sensors (`<wcs-accelerometer>` and the others) start only by command; their disconnect stops them (§22) and a reconnect does not start them again — recorded in [seam-apps.md](./seam-apps.md).

### 23.7 Testing
Each node has tests for: a re-insertion during which an earlier-queued microtask changes an input (the work uses only the new input), an element removed before the microtask (no work), a gate written in the same task as the append, and a stop-type command in the same task.

## 24. A cross-cutting contract: a second copy of a package warns (2026-10-31)

Applies to: every package that defines custom elements — the I/O nodes, `@wcstack/router`, `@wcstack/autoloader`, `@wcstack/view-transition`, `@wcstack/devtools`, and `@wcstack/state`'s full entries. The `homeroom` seam app found it ([seam-apps.md](./seam-apps.md)). An app upgraded from 4.2.0 to 4.10.1 kept one old `<script type="module" src=".../@wcstack/state@4.2.0/auto">` before the new one, and ran the 4.2.0 engine: the copy the page evaluates first defines the tags, and the second, finding them defined, did nothing — with no message. Every package registered its tags that way (`if (!registry.get(tag)) registry.define(tag, Cls)`).

### 24.1 Each defined class names its package and version
The classes a package defines carry `"<package>@<version>"` (`"@wcstack/fetch@4.11.0"`) under `Symbol.for("wcstack.package")`. A subclass inherits it. The version is the package's `package.json` one, embedded at build time. An older copy, from before this rule, carries none, and neither does a copy loaded through an entry that does not stamp (§24.4).

### 24.2 A copy that finds its tag defined by another copy warns once, naming both versions
When one of a package's tags is already defined by a class that is neither this copy's class nor a subclass of it, and does not carry this copy's package and version, the copy defines nothing for that tag and warns once per package per registry (not once per tag):

```
[@wcstack/fetch] [wcs/package-twice] <wcs-fetch> is already defined by @wcstack/fetch@4.2.0; this copy, @wcstack/fetch@4.11.0, does nothing. Load each package once.
```

When the other copy's class carries no version, it is named by its package alone — `another copy of @wcstack/fetch that does not name its version` — whatever version it is: an older copy, or one loaded through `/core` or `dist/split/auto.js` (§24.4).

### 24.3 What stays silent
- This copy registering again, in the same registry, and an adopter's subclass of this copy's class defined under the tag on purpose.
- Another copy of the same package and the same version: it is harmless — the `wcstack/auto` bundle beside `@wcstack/state/auto` of one release.
- Packages of different versions side by side (router 4.10 beside state 4.2): they are compatible. Only a second copy of the same package is warned about.
- An older copy, from before this rule, evaluated after a newer one: it has no code to warn with. The newer copy runs.

### 24.4 `@wcstack/state`: the full entries, not the core
`<wcs-state>` and `<wcs-ssr>` are checked by `/auto` and by `.`'s `bootstrapState`, which wrap the core's `define()`: the core does not carry the check (its 20 KiB gzip budget). `<wcs-state>` is compared with the engine's `WcsState`. `/core` (`bootstrapState` from `@wcstack/state/core`) and `dist/split/auto.js` define the tags as before, stamp nothing and say nothing: a copy loaded through them is named `another copy of @wcstack/state that does not name its version` by a full entry that loads after it. In the full entries the check costs about 250 B gzip; in `dist/split/auto.js` it would cost about 400 B, over that file's gate.

### 24.5 Implementation
One helper, `/protocol/define-element.ts` (`defineElements(registry, pkg, [[tag, Class], …])`, `warnIfAnotherCopy`, `stampPackage`), copied into each package by `scripts/sync-protocol-types.mjs`. Each package's `registerComponents()` calls `defineElements` with `` `${pkg.name}@${pkg.version}` `` read from its `package.json`; the shared rollup config inlines the two values (`config-templates/rollup.config.js`), so `dist/auto.min.js` stays self-contained.

### 24.6 Testing
Each package runs the helper's shared test and a shared registration test against its own `registerComponents()` (`__tests__/protocol.defineElement*.test.ts`): another copy's class defined first, with and without a version, the same version silent, an adopter's subclass silent, one warning per registry. `@wcstack/state` tests its wrapper in `__tests__/twice.test.ts`.

## 25. A cross-cutting contract: a move is not a disconnect (2026-11-14)

Applies to: the I/O nodes whose work does not depend on where they are in the document (§25.3). The `ekiden-entry` seam app found it ([seam-apps.md](./seam-apps.md)). A `<wcs-upload>` in a list row lost its upload when the row was reordered — `loading` false, `status` 0, no error — and a `<wcs-fetch>` aborted its request, in every browser: also where `@wcstack/state` moves a row with `moveBefore()` (since 4.14, Chromium 133+ and Firefox 144+). A custom element whose class has no `connectedMoveCallback` is given `disconnectedCallback` and then `connectedCallback` for a move, and a disconnect disposes (§22).

### 25.1 A node that does not read its surroundings defines `connectedMoveCallback`, and it does nothing
When the browser moves an element with `moveBefore()` and its class defines `connectedMoveCallback`, that callback runs instead of the disconnect / connect pair. For a node whose `connectedCallback` reads only its own attributes, properties and children, a move changes nothing it works from: a request in flight, an open connection, a running timer, an acquired lock or stream go on, no output changes, and no event is dispatched. Since 4.23.

### 25.2 What it is not
- Not for a move made by taking the element out and putting it back (`insertBefore`, `append`): a browser without `moveBefore()` (Safari as of 2026-11), or any code that moves so. That is a disconnect and a connect — §22's publication, §23's decision — as before. A page that reorders rows holding I/O nodes whose work must survive either does not reorder while they work, or keeps the nodes outside the rows ([forms.md](./forms.md)).
- Not a promise about which rows move: `@wcstack/state` moves as few rows as it can and chooses them.

### 25.3 The nodes
With the callback: `<wcs-accelerometer>`, `<wcs-ambient-light-sensor>`, `<wcs-broadcast>`, `<wcs-camera>`, `<wcs-recorder>`, `<wcs-clipboard>`, `<wcs-contacts>`, `<wcs-cookie>`, `<wcs-credential>`, `<wcs-debounce>` / `<wcs-throttle>`, `<wcs-defined>`, `<wcs-eyedropper>`, `<wcs-fetch>`, `<wcs-geo>`, `<wcs-gyroscope>`, `<wcs-idle>`, `<wcs-magnetometer>`, `<wcs-media-query>`, `<wcs-midi>`, `<wcs-network>`, `<wcs-notify>`, `<wcs-permission>`, `<wcs-raf>`, `<wcs-screen-orientation>`, `<wcs-scroll>`, `<wcs-share>`, `<wcs-listen>`, `<wcs-speak>`, `<wcs-sse>`, `<wcs-storage>`, `<wcs-tilt>`, `<wcs-timer>`, `<wcs-upload>`, `<wcs-wakelock>`, `<wcs-ws>`, `<wcs-worker>`.

Without it — a move stays a disconnect and a connect, because what they do depends on where they are: `<wcs-intersect>`, `<wcs-resize>` and `<wcs-infinite-scroll>` (the target and the root they observe are looked up from where they stand), `<wcs-fullscreen>`, `<wcs-pip>` and `<wcs-pointer-lock>` (their target likewise), `<wcs-audio>` and its node tags (nesting is the signal chain). `@wcstack/router`'s elements, `<wcs-autoloader>` and `<wcs-view-transition>` are not I/O nodes and are unchanged.

### 25.4 Testing
Each package checks that its class has the callback (`__tests__/connectedMove.test.ts`): happy-dom has no `moveBefore()`. The browser calling it is `e2e/tests/io-move-row.spec.ts` (Chromium and Firefox): four `<wcs-fetch>` in flight, two rows change places, each request arrives once.

## 26. `<wcs-infinite-scroll>`: the sentinel asks again while it stays on screen (2026-11-15)

From the `town-archive` seam app ([seam-apps.md](./seam-apps.md)). Up to 4.23 the element ran its target only when the sentinel came on screen (§2.1), and three pages did not load: the first one (the sentinel reported before `@wcstack/state` had written the target's `url`; the fetch README's own example showed its first page 4 times of 10 in Chromium and never in Firefox), one after a page that left the sentinel on screen (a tall window, a short page), and a new filter's (the `url` changed with the sentinel on screen).

### 26.1 Four more moments, with the sentinel on screen
- **The target's `url` is written or changed while no request is in flight** — the first url, a filter. At once when the element has run nothing yet; otherwise two frames later, when the emptied list is laid out and the sentinel has reported where it is.
- **A request ends and the `url` changed while it was in flight.** The new url is run, whether or not the response added rows.
- **A request ends with no answer — aborted — and the `url` is another one.** A page that aborts the request on its way when the filter changes writes the new url right after: that is its own change, not a reaction to a response. (A network failure and a timeout are answers here: `wcs-fetch:response` fires for them, with status 0.)
- **A request ends, and the response added rows and the page moved the `url` on.** The page gets three frames after the request ends (`SETTLE_FRAMES`); a `url` written in them is the page's reaction to the response. "Added rows" is the sentinel's position in what scrolls (its top plus the root's scroll offset) against the same when the request started.

A request the page started itself (`trigger`, a command) counts as any other: the element follows the target's `loading`, not its own calls.

**Where the sentinel is, at those moments, includes the reports the browser has made and not yet delivered** (`IntersectionObserver.takeRecords()`; since 4.24.1). An observer's report is a task, and while the user scrolls it waits behind the input and the frames: the report that a page pushed the sentinel out came after the third frame — 7 to 9 loads of 10 in Chromium on the package's infinite-scroll example with a few presses of ↓ as the page landed, once in Firefox, never in WebKit — and 4.24.0, which read only what had been delivered, asked for one page the window did not need. A report taken this way that says the sentinel came on screen is §2.1's edge, as if it had been delivered.

### 26.2 What it never does from there
- **It never runs a `url` that was already asked for.** A failed request leaves the `url` where it was, so it is not repeated; the layout of an error message is not a retry. The sentinel coming on screen again (§2.1's edge) still runs the same `url` — the user's way to try again.
- **A response that added no row ends it**, whatever the page does to the `url`: a page that counts its page number up on an empty answer asked once more and stops.
- It does not run while the target is `loading`, and not when `disabled`, or after `once`.

### 26.3 What is still the page's
- Which filter an answer was for: a `manual` `<wcs-fetch>` does not abort on a new `url`, and the old filter's page still arrives. The page aborts it when the filter changes (`command.abort:`), before it empties the list.
- The `url` comes from state. A static `url` lets the first request start before state has bound the target, and its answer can arrive before the `eventToken.value` handler is attached (Firefox, with fetch loaded before state).

### 26.4 Roots and margins
`<wcs-infinite-scroll root>` takes an id or a selector, `<wcs-intersect root>` a selector or an id. A root given and not found is said once per value (`[wcs/infinite-scroll-root]`, `[wcs/intersect-root]`) and the viewport is used, as before; `<wcs-infinite-scroll>` also says a root that does not scroll (`overflow: visible`). A `root-margin` the browser refuses (a length with no unit) is said once per value by both (`[wcs/root-margin-unit]`); neither throws.

### 26.5 Testing
`packages/fetch/__tests__/townArchive.test.ts` runs the frames by hand (happy-dom's `requestAnimationFrame` cannot tell "two frames later" from "at once"). In real browsers: the README's example as written, by scrolling and in a window 4,000 px tall, Chromium, Firefox and WebKit. The late report is a fake observer's `takeRecords()` in the unit tests; in `e2e/tests/fetch-infinite-scroll.spec.ts` it is the package's example with two presses of ↓ as the first page lands — on 4.24.0 that test fails when it runs alone (one worker), and the report was not late on a machine busy with other tests.

## 27. A cross-cutting contract: `supported` — whether this page can use the feature (2026-11-17)

Applies to: `<wcs-share>`, `<wcs-contacts>`, `<wcs-credential>`, `<wcs-eyedropper>`, `<wcs-screen-orientation>`, `<wcs-tilt>`, `<wcs-accelerometer>`, `<wcs-gyroscope>`, `<wcs-magnetometer>`, `<wcs-ambient-light-sensor>`, `<wcs-fullscreen>`, `<wcs-pointer-lock>`, `<wcs-pip>`. The `stamp-rally` seam app found it ([seam-apps.md](./seam-apps.md)). These thirteen wrap APIs that many browsers lack, or that a page can be forbidden to use, and none of them said so before a command was tried: a page learned it from the `error` of a tap that could not work — on an iPhone, in Firefox, in a portal's `<iframe>` — and so could not leave the button out. The READMEs told the author to probe the browser by hand (`typeof EyeDropper`, `typeof navigator.share`), or to attempt the command and read the error. Since 4.25 each of the thirteen has one output for it, `supported`.

### 27.1 What it says, and what it does not
`supported` is a boolean, `semantics: "state"`, output-only. `true` means **this page can use the feature**: the API is there, and nothing forbids the page to use it — no Permissions-Policy (the server's header, an `<iframe>` without `allow`), no rule against frames (`<wcs-contacts>`) and, where the feature needs one, no insecure context. `false` is "cannot be used here", whatever the reason: a feature the page cannot use is unsupported, the rule `<wcs-permission>` has followed since 4.5.

It does not say that the user will allow it, that a request will succeed (it may still need a tap), that a lock will hold (`<wcs-screen-orientation>`: Safari has no `lock()`, a desktop refuses it), that a sensor is physically present (a PC has `DeviceOrientationEvent` and no sensor), or that particular data can be handled (`<wcs-share>`: `canShare(data)`). Those are known only by trying, and are reported in `error` / `errorInfo`.

A Permissions-Policy is consulted only where the browser lets a page read its policy (Chromium), and only about a feature that policy lists; elsewhere the API's presence decides (§9.8, §16.8).

### 27.2 Read at call time, announced at connect
The getter probes the browser on every read and stores nothing, so the value is right before the element is connected, and a binding — output-only, so its authority is `element` — reads it when it attaches (§7.1), without waiting for an event. The event `<prefix>:supported-changed` (detail: the boolean, `bubbles: true`) is for every other listener. It is dispatched on connect when the value differs from the last one dispatched; that starts at `false`, so a page that cannot use the feature hears nothing and one that can hears `true` once. A disconnect changes nothing and dispatches nothing (§22.3), and a reconnect dispatches only if the value changed meanwhile. No custom state (`:state()`) reflects it (§17).

On the five nodes of §27.3 the Core's `observe()` does the dispatch: the Shell calls it from `connectedCallback`, and a headless Core gets the event from its own `observe()`. `<wcs-screen-orientation>` dispatches it before the snapshot's `wcs-orientation:change` in the same `observe()`.

### 27.3 The definition, node by node

| Element | Event | `supported` is `true` when |
|---|---|---|
| `<wcs-share>` | `wcs-share:supported-changed` | `navigator.share` is a function and `featureUnavailable("web-share") === null`: no insecure context, and no Permissions-Policy that turns `web-share` off where the browser's policy knows that feature (desktop Chromium's does not, and is not asked). Under a forbidding policy `share()` itself is still passed to the browser and ends as `share-failed` |
| `<wcs-contacts>` | `wcs-contacts:supported-changed` | `navigator.contacts.select` is a function and the page is top-level (`window.top === window`; a throw, or no `window`, counts as not top-level): the Contact Picker specification refuses frames. In a frame `select()` still asks the browser, which answers `InvalidStateError` (`select-failed`) |
| `<wcs-credential>` | `wcs-credential:supported-changed` | `navigator.credentials != null` and `typeof PasswordCredential === "function"` — Chromium only; Firefox and Safari have the container, for WebAuthn. Where it is `false`, a `get()` that asks for `password` / `federated` and every `store()` end as `capability-missing` without calling the browser |
| `<wcs-eyedropper>` | `wcs-eyedropper:supported-changed` | `typeof EyeDropper === "function"`, the check `open()` makes (browsers expose the constructor in secure contexts only) |
| `<wcs-screen-orientation>` | `wcs-orientation:supported-changed` | `screen.orientation` exists, so `type` / `angle` can be monitored. It says nothing about `lock()` |

The other eight are defined in their own sections: `<wcs-tilt>` in §8.6, the four Generic Sensor nodes in §9.8, `<wcs-fullscreen>` / `<wcs-pointer-lock>` / `<wcs-pip>` in §16.8. There the dispatch is `publishSupported()` — called by `observe()` on tilt, and by the Shell's `connectedCallback` on the sensors, which do not observe on connect — or `observe()` on the trio.

### 27.4 Testing
Each of the five nodes of §27.3 has tests that install and remove the API between two reads (the getter is not cached), that `observe()` and a connect dispatch only on a change from the last value dispatched — nothing on a page that cannot use the feature, nothing again on a reconnect — and that the Shell's property is right before connect (`__tests__/<name>Core.test.ts`, `__tests__/<name>.test.ts`); where a policy or a frame decides, a fake `document.featurePolicy` or `top` stands in. The other eight test the same in their own suites. In real browsers, `e2e/tests/io-screen-sensors.spec.ts` (Chromium, Firefox, WebKit) reads `<wcs-contacts>`'s `supported` as `true` with a stand-in picker and `false` without one.

## 28. `<wcs-contacts>`: a picker closed without a choice is `cancelled` (2026-11-17)

From the `stamp-rally` seam app ([seam-apps.md](./seam-apps.md)). The Contact Picker specification has no rejection for a closed picker: `select()` **resolves with an empty list**, and rejects only with `InvalidStateError` (not a top-level page, a picker already showing, the picker failed), `SecurityError` (no user activation) and `TypeError` (empty or unsupported properties). Up to 4.24 the element waited for an `AbortError`, so `cancelled` never became `true`, and a closed picker wrote `value: []` over the last pick.

### 28.1 An empty result is the cancellation
Since 4.25, when `select()` resolves with an empty array the element dispatches `wcs-contacts:cancelled-changed` (`true`), then `wcs-contacts:loading-changed` (`false`). No `wcs-contacts:complete` is dispatched and `value` keeps what it had; the command resolves `null`, and the lane's terminal outcome is `aborted`. A non-empty result is as before — `complete`, then `loading-changed` (`false`) — and `cancelled` went back to `false` when that `select()` started. An `AbortError` rejection is still read as a cancellation. A completion that arrives after `dispose()` writes none of this (§22.2).

### 28.2 Testing
`packages/contacts/__tests__/contactsCore.test.ts`: the events, the previous `value` kept, the next pick, a completion after `dispose()`. In real browsers, a stand-in picker in `e2e/tests/io-screen-sensors.spec.ts`.

## 29. `<wcs-credential>`: `preventSilentAccess()` is outside the operation lane (2026-11-17)

From the `stamp-rally` seam app ([seam-apps.md](./seam-apps.md)): a page had no way to sign out — the next visit's `get({ password: true, mediation: "silent" })` signed the user straight back in. Since 4.25 the element has the command `preventSilentAccess()` (`navigator.credentials.preventSilentAccess()`).

### 29.1 It races nothing, and writes only `error` / `errorInfo`
`get()` and `store()` share one `latest` lane: a later call supersedes the earlier one. `preventSilentAccess()` does not enter it — it has no result to race — so it neither supersedes a `get()` / `store()` in flight nor is superseded by one, and it touches neither `loading`, `value` nor `cancelled`. When the browser's promise resolves, `errorInfo` and `error` are cleared to `null` (`wcs-credential:error-info-changed`, then `wcs-credential:error`; each same-value guarded, so nothing fires when there was no error). A rejection of any name — `NotAllowedError` included: there is no chooser to dismiss — sets them (`credential-failed`, phase `execute`, `recoverable: true`). Where `navigator.credentials` or the method is missing, the command resolves having called nothing and written nothing: signing out works everywhere. It captures the lane's owner generation before the call, so a completion after `dispose()` writes nothing (§22.2).

### 29.2 Testing
`packages/credential/__tests__/credentialCore.test.ts`: the call, the cleared error, a rejection, a synchronous throw, the missing container and the missing method, a `get()` in flight that is not superseded, a completion after `dispose()`.

## 30. `<wcs-sse>` and `<wcs-ws>`: a cleared `url` closes; `<wcs-sse>` and the page leaving (2026-11-19)

From the `lending-desk` seam app ([seam-apps.md](./seam-apps.md)). A tab that signed out kept the previous user's stream open: its `url` getter returned `null`, and up to 4.25 a cleared `url` left the connection as it was, on purpose — `<wcs-ws>` the same. And the page's own fix for a Firefox console message — close the stream in `beforeunload`, as the SSE README said — stopped the live updates in WebKit, which fires `beforeunload` on same-document navigations too.

### 30.1 A cleared `url` closes, in the connect-time microtask (`<wcs-sse>`, `<wcs-ws>`)
A `url` that becomes empty — `null`, `""`, the attribute removed, `undefined` back to a markup that had none — is a change like any other, and the §23 decision closes the connection when the `url` it reads is empty, as `close()` does. `<wcs-sse>`: `connected`, `loading` and `readyState` (`CLOSED (2)`) are published at once. `<wcs-ws>`: an open socket is closed and its `close` event publishes the end; a socket still connecting is let go and the end is published at once (§22); a pending `auto-reconnect` is dropped by both. It applies to a `manual` element too: closing is not connecting, and the `url` was what identified the stream.

Because it is the microtask's decision, changes in one task fold: a `url` cleared and written back neither closes nor reopens. `<wcs-sse>` relies on its core's guard (a `connect()` to the `url` of a stream open or opening does nothing); `<wcs-ws>` remembers the `url` it connected with and leaves a socket that is open or opening on that `url` alone — which also makes a `url` changed and changed back in one task a no-op, where up to 4.25 it reconnected. An element connected with no `url` publishes nothing: there is nothing to close.

### 30.2 `<wcs-sse>` closes when the page is about to unload, and opens again if the document stays
Firefox logs `The connection to <url> was interrupted while the page was loading.` (a `console.error`) for an `EventSource` still open when a full navigation starts; only a close in `beforeunload` comes before it — `pagehide` is too late. WebKit, which has the Navigation API, fires `beforeunload` before the `navigate` event of a navigation `@wcstack/router` intercepts — a `<wcs-link>`, a guard's redirect (twice: the navigation and its redirect), a `navigateUrl` write; not a traversal (Back) — and Chromium and Firefox do not. The order in WebKit, in one task: `beforeunload`, `navigate`, `currententrychange`, `navigatesuccess`. A leave-page prompt answered with "Stay", and a link that turns out to be a download, leave the page in place with no further event. So, while the element is connected (listeners on `window` and on `navigation` where it exists; `beforeunload` only while there is a stream open or opening, or one closed by it to open again — a listener alone keeps a page out of the back/forward cache in some browsers, as `@wcstack/router`'s `leaveConfirm` also takes into account):

- **`beforeunload`**: the open or opening stream is closed (`SseCore.suspend()`), and its end is published — `connected` goes `false`. A timer of 1 s starts. A stream waiting for `auto-reconnect` has nothing open: no listener, and its reopen goes on.
- **The document stays**: `navigation`'s `currententrychange` (a same-document navigation committed) opens the stream again in a microtask — so a `url` the navigation makes the page write is the one opened — and otherwise the timer does, when no `pagehide` came. It is opened with `connect()`, which reads the `url` and the options of that moment. A second `beforeunload` while closed waits again (it never opens two).
- **`pagehide`** (persisted or not): it stays closed, the timer is dropped; a stream that was open — or closed by `beforeunload` — is remembered when the page may enter the back/forward cache (`persisted`).
- **`beforeunload` before `navigate`** (since 4.30; WebKit): the element keeps, per document (its `navigation` object), the time of the last `beforeunload` that no `navigate` event preceded and the time of the last `navigate`. A `navigate` within 50 ms after such a `beforeunload` marks the document: from then on `beforeunload` does nothing there (the listener is dropped at the next change of the stream), and `pagehide` closes. A `beforeunload` that follows a `navigate` — the standard order: a real unload, a download, a "Stay" — is never counted, so a document of Chromium or Firefox is not marked. Measured with `@wcstack/router` and five `<wcs-link>` clicks: WebKit 26.5 opened the stream 6 times on 4.29.0 and 2 times with this; Chromium 149 and Firefox 151 once, before and after. Back / Forward and `pushState` fire no `beforeunload` in any of the three.
- **Only WebKit waits** (since 5.0): from 4.32, a `beforeunload` with no `navigate` just before it closed the stream in the next task, in every browser, so that WebKit's first link does not close it either (its `navigate` comes in the same task). A page also leaves with no `navigate` (the address bar, closing the tab), and there Firefox could, rarely, interrupt the stream before that task and log its message. The wait is WebKit's alone now, told by `navigator.vendor` (`Apple…`): at the first `beforeunload` the order cannot be observed yet. Every other browser closes in `beforeunload`, and its documents are never marked.
- **`pageshow` with `persisted`**: a remembered stream is opened again, as `<wcs-ws>` has done since 4.8 (websocket README, "The back/forward cache").

Only what the element closed this way is opened again. `close()`, a cleared `url` (§30.1) and removing the element cancel the reopen; `connect()` / `trigger` and a `url` change take it over. A `manual` element that the page connected is opened again (it is the page's connection the element closed); one the page never connected has nothing to reopen. Events sent while the stream was closed are not replayed: `connected` turning `true` is the page's cue to catch up, as after any reconnect (sse README, Reconnection).

What it costs: in WebKit, every router navigation closes and reopens the stream (a new request, no `Last-Event-ID`). A navigation whose response takes longer than the timer opens the stream again before the page unloads, and Firefox's message can come back for it.

### 30.3 What the page no longer does
A page's own `beforeunload` close — the recipe of the SSE README and `io-node-catalog` up to 4.25 — is to be removed: with it, WebKit under the router stays closed after the first navigation, which was the lending-desk app's failure. A page that clears `url` to disconnect no longer needs `close()` beside it.

### 30.4 Testing
`packages/sse/__tests__/sse.test.ts` (a fake `navigation` and fake timers: the close, the reopen by `currententrychange` and by the timer, the `url` read at the reopen, two `beforeunload`s, `pagehide`, `pageshow`, `close()` / `connect()` / a cleared `url` / a removal in the gap, a `manual` element, a pending `auto-reconnect` left alone, the `beforeunload` listener present only while there is something to close or reopen, no Navigation API; a cleared `url` in its forms, folding in one task) and `sseCore.test.ts` (`suspend()`); `packages/websocket/__tests__/webSocket.test.ts` (a cleared `url` on an open and a connecting socket, folding, a socket that died, `close()` before, a pending `auto-reconnect`, `manual`). In real browsers, `e2e/tests/sse-unload.spec.ts`: events after each router navigation and Back (Chromium, Firefox; WebKit run locally with a `webkit` project — the repository's e2e has none — where it checks the close and the reopen), a full navigation with a quiet console (Firefox's message is caught as a `console.error`), a prompt answered "Stay" (Chromium, Firefox), and a restore from the back/forward cache (full Chromium, with the fixture's document served without `no-store`).

## 31. A cross-cutting contract: an occurrence before the binding is lost to its event token (2026-11-28)

From the `counter-assist` seam app ([seam-apps.md](./seam-apps.md)). Its control page wrote `<wcs-sse url="/api/queue/stream" data-wcs="eventToken.message: onQueue">`: the element connected as soon as it was defined, the server sent its first event — the snapshot of who is waiting — and the page's state file was still loading. With 8 people waiting the page said 0, in Chromium and Firefox, with no message. The element held the snapshot in `message`; nobody had listened when it was dispatched. Given its `url` from the state (`url: streamUrl`), the same page showed 8.

### 31.1 What is lost and what is not
An output declared `semantics: "event"` (a message of `<wcs-sse>`, `<wcs-ws>`, `<wcs-broadcast>`, `<wcs-midi>`; a result of `<wcs-clipboard>`; `fired` of `<wcs-debounce>`) is an occurrence: `eventToken.<output>` and `$on` are told of each dispatch from the moment `@wcstack/state` attaches its listener, when it binds the element — not of one before. A **property** binding of the output (`message: lastMessage`) is not lost: an output-only member seeds state from the element when it is bound (§4), so it takes the value the element holds. An element whose output fired before the binding still holds that value — the elements keep their last occurrence — which is how the runtime can tell.

### 31.2 What starts an element is given from the state
An element starts on its own when what it needs is in the markup: a `url` attribute, a channel name. A page that reads its occurrences gives that input from the state instead — `<wcs-sse data-wcs="url: streamUrl; eventToken.message: onQueue">` — so the element starts once the page is bound (the input is written when its binding is applied, in the same pass as the listener). Writing the binding after the others in `data-wcs` is not needed: one element's bindings are applied together. The rule is the general one of the I/O nodes — state is the last to load, and an element that does not wait for it may act before it (§26.3 says the same of `<wcs-fetch>` and `<wcs-infinite-scroll>`).

### 31.3 What says so
- The diagnostics add-on (`@wcstack/state`, `/auto`): `[wcs/event-before-binding]`, once per tag and output, when an element whose `eventToken.<output>` names an output of `semantics: "event"` already holds a value of it as its root is about to be bound (since 4.33). It looks at the elements of the root's markup then; an element in a row or a branch drawn later is not looked at.
- The lint: `wcs/event-before-binding` (warning) for `<wcs-sse>` / `<wcs-ws>` with a literal `url` attribute and `<wcs-broadcast>` with a literal channel attribute, together with `eventToken.<an event output>` (since 4.33).

### 31.4 Testing
`packages/state/__tests__/diagnostics-streams.test.ts` (an element that received an occurrence before its root was bound; one that receives it after; an output that is not an occurrence; a property binding; an element not defined; a binding text that does not parse). The lint rule: `packages/vscode-wcs/__tests__/`.
