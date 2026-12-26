# @wcstack/picture-in-picture

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/picture-in-picture` is a headless Picture-in-Picture component for the wcstack ecosystem.

It is not a visual UI widget.
It is an **async primitive node** that turns a `<video>` element's Picture-in-Picture state into reactive state — the same way `@wcstack/fullscreen` turns an element's fullscreen state into reactive state.

With `@wcstack/state`, `<wcs-pip>` can be bound directly through path contracts:

- **input surface**: `target` — which `<video>` element to control
- **output state surface**: `active`, `error`, `errorInfo`, `supported`
- **command surface**: `requestPictureInPicture()`, `exitPictureInPicture()`

This means a "pop out" video button — with no live-region layout thrashing, no manual `document.pictureInPictureElement` polling — can be expressed declaratively in HTML.

`@wcstack/picture-in-picture` follows the [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md) (Core / Shell / Binding Contract) architecture:

- **Core** (`PipCore`) resolves the Picture-in-Picture API (call-time, never cached), subscribes to `enterpictureinpicture`/`leavepictureinpicture` on the target `<video>`, and tracks `active`/`error`
- **Shell** (`<wcs-pip>`) resolves *which* `<video>` element to control from the DOM, manages display, lifecycle, and declarative commands
- **Binding Contract** (`static wcBindable`) declares observable `properties`, writable `inputs`, and callable `commands`

## Why this exists — and why it doesn't operate on itself

Like `@wcstack/fullscreen`, this Shell is a non-visible **control tag**: it does not put itself into Picture-in-Picture. It resolves a `target` element and invokes the Picture-in-Picture API against *that* element. The typical use case is a video player's "pop out" button.

`@wcstack/picture-in-picture` shares its `target`-resolution archetype with `@wcstack/fullscreen` and `@wcstack/intersection` (see `docs/fullscreen-tag-design.md` §1 for the detailed rationale) — the same 3-mode `target` resolution, the same `_safeQuery` never-throw wrapper, the same single Core-level `_gen` generation guard, and the same simple `error` field (no permission-style 4-value state; see `docs/fullscreen-tag-design.md` §8).

## Scope: classic Picture-in-Picture API only (`<video>`-only)

There are two unrelated web platform proposals under the "Picture-in-Picture" name:

- **The classic Picture-in-Picture API** (`HTMLVideoElement.requestPictureInPicture()`) — `<video>`-only, implemented by Chromium-based browsers and Safari. **Firefox has no Picture-in-Picture API for pages**: the button it shows over a video is the browser's own, and a page can neither press it nor observe it. **This is what `<wcs-pip>` wraps**; the `supported` output says whether the page has it.
- **The Document Picture-in-Picture API** (`documentPictureInPicture.requestWindow()`) — lets you float an arbitrary DOM subtree in a separate always-on-top window, not limited to video. Its API shape (acquiring a separate `Window` and moving DOM into it) is fundamentally different from the "resolve a target, watch a document-level state" archetype this node shares with `fullscreen`/`pointer-lock`.

**`<wcs-pip>` targets the classic, `<video>`-only API. The Document Picture-in-Picture API is out of scope for v1** — see `docs/picture-in-picture-tag-design.md` §4. It may become a separate node (e.g. `<wcs-doc-pip>`) in the future.

### The `target` MUST resolve to a `<video>` element

Unlike Fullscreen (which any `Element` supports), Picture-in-Picture is only defined on `HTMLVideoElement`. If `target` resolves to a non-`<video>` element, `<wcs-pip>` treats it the same as an unresolved target: `requestPictureInPicture()` never throws — it immediately sets `error` to `{ message: "target must be a <video> element." }` and resolves.

## Install

```bash
npm install @wcstack/picture-in-picture
```

## Quick Start

### 1. A "pop out" button for a video player

```html
<script type="module" src="https://esm.run/@wcstack/picture-in-picture/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      $commandTokens: ["popOut", "backToPage"],
      pipActive: false,
    };
  </script>
</wcs-state>

<video id="player" src="/movie.mp4" controls></video>

<wcs-pip target="#player" data-wcs="active: pipActive; command.requestPictureInPicture: $command.popOut; command.exitPictureInPicture: $command.backToPage"></wcs-pip>

<button data-wcs="onclick: $command.popOut">Pop out</button>
<button data-wcs="onclick: $command.backToPage; hidden: pipActive|not">Back to page</button>
```

Neither button touches `<wcs-pip>` directly: each click emits a command token, and `<wcs-pip>` subscribes to those tokens via `command.requestPictureInPicture: $command.popOut` / `command.exitPictureInPicture: $command.backToPage` (the [command-token protocol](../state/) — the element with the command method is the *subscriber*, not the emitter). Every bound state path must be declared up front — `pipActive: false` here; binding an undeclared path throws at initialization. Negation in a `data-wcs` path is done with the `|not` filter (`pipActive|not`), not a leading `!` — paths do not support prefix operators.

### 2. Wrapping the `<video>` as a child (no selector needed)

```html
<wcs-state>
  <script type="module">
    export default {
      pipActive: false,
    };
  </script>
</wcs-state>

<wcs-pip data-wcs="active: pipActive">
  <video src="/movie.mp4" controls></video>
</wcs-pip>
```

### 3. Reporting failures (e.g. gesture-context rejection)

`error` and `errorInfo` are observable outputs (both fire an event — see "Output state" below), so you can bind them like `active`, or read them imperatively after the command's promise settles:

```html
<wcs-state>
  <script type="module">
    export default {
      $commandTokens: ["popOut"],
      pipActive: false,
      pipError: null,
    };
  </script>
</wcs-state>

<wcs-pip target="#player" data-wcs="active: pipActive; error: pipError; command.requestPictureInPicture: $command.popOut"></wcs-pip>
<button data-wcs="onclick: $command.popOut">Pop out</button>
```

Or imperatively, reading `errorInfo` for the stable failure taxonomy:

```js
const pip = document.querySelector("wcs-pip");
await pip.requestPictureInPicture();
if (pip.error) {
  console.log("Could not enter Picture-in-Picture:", pip.error);
  console.log(pip.errorInfo); // { code: "not-allowed", phase: "execute", recoverable: true, message: "..." }
}
```

## The `target` attribute decides what is controlled

| `target`        | controls               | `display`   | use case                |
|-----------------|-------------------------|-------------|--------------------------|
| omitted         | first element child     | `contents`  | wrap a `<video>` inline  |
| `"#player"` / sel | the matched element   | `none`      | separate control tag     |
| `"self"`        | the element itself       | `block`     | **always fails** — `<wcs-pip>` itself can never be a `<video>`, so `requestPictureInPicture()` immediately errors (see "The `target` MUST resolve to a `<video>` element" above) |

`display:contents` means wrapping a `<video>` child injects no box of its own. Only the explicit `target="self"` sentinel takes a box. See `packages/intersection`'s `_resolveTarget()` — this Shell reuses it verbatim (docs/fullscreen-tag-design.md §1).

Unlike `@wcstack/fullscreen` (where `target="self"` is a legitimate way to fullscreen the wrapper itself, since any `Element` can be fullscreened), `target="self"` here is a structural dead end: `<wcs-pip>`'s own `tagName` is never `VIDEO`, so it always fails the `<video>`-only check and every `requestPictureInPicture()` call resolves into `error`. The mode is still accepted rather than rejected as an invalid attribute value — for parity with the shared 3-mode `_resolveTarget()` archetype — it just never does anything useful.

## Attributes

| Attribute | Type   | Default     | Description |
|-----------|--------|-------------|--------------|
| `target`  | string | *(omitted)* | Which `<video>` to control: omitted → first child, a selector → that element, `self` → this element (always fails — see above). |

**`null` and `undefined`.** The `target` input, backed by its attribute, takes `null` as "clear": the attribute is removed and `target` falls back to its default, the first child. `undefined` means "no value supplied": the attribute goes back to what it was before the first write — the value written in the markup, or none. Neither is ever written as the string `"null"` / `"undefined"` (such a selector would resolve nothing, so every request would fail). (`@wcstack/state` writes `undefined` after a value since 5.0 (not released yet), as React 19 does when a prop that had a value is removed; a direct assignment can too.)

## Output state

| Property    | Type                     | Event                        | Description |
|-------------|--------------------------|------------------------------|--------------|
| `active`    | `boolean`                | `wcs-pip:change`             | Whether the resolved `<video>` target is currently the document's Picture-in-Picture element. Since 4.25, `false` while `<wcs-pip>` is out of the document (see [When the element leaves the document](#when-the-element-leaves-the-document)). |
| `error`     | `any`                    | `wcs-pip:error`              | The most recent command failure (wrong tag, unsupported API, gesture-context rejection), or `null` if the last attempt succeeded / nothing has failed yet. Value shape unchanged from before it became observable. |
| `errorInfo` | `WcsIoErrorInfo \| null` | `wcs-pip:error-info-changed` | Additive serializable failure **taxonomy** derived from `error`: a stable `{ code, phase, recoverable, message }`. `null` in lockstep with `error`. See the taxonomy table below. |
| `supported` | `boolean`                | `wcs-pip:supported-changed`  | Since 4.25. `true` when this page can use Picture-in-Picture; `false` otherwise (Firefox, a document the Permissions-Policy forbids). The event's `detail` is the boolean. See below. |

`active` is derived from comparing `document.pictureInPictureElement` against the resolved `<video>` target whenever `enterpictureinpicture`/`leavepictureinpicture` fires **on that target element** — not from a `document`-level event (see "Event subscription" below).

### `errorInfo` taxonomy

`errorInfo` is an *additive* projection of `error` (it never changes `error`'s own value shape) that gives a stable, serializable code you can branch on — safe to log or forward to DevTools/remote without carrying a non-cloneable exception. It moves null↔non-null exactly in step with `error`, and its `wcs-pip:error-info-changed` event fires immediately before `wcs-pip:error`.

| `code`               | `phase`   | `recoverable` | When |
|----------------------|-----------|---------------|------|
| `capability-missing` | `probe`   | `false`       | The Picture-in-Picture API is not available (`{ message: "Picture-in-Picture API is not supported." }`). |
| `invalid-argument`   | `start`   | `false`       | `target` did not resolve to a `<video>` element (`{ message: "target must be a <video> element." }`). |
| `not-allowed`        | `execute` | `true`        | The request was rejected with `NotAllowedError` / `TypeError` (e.g. called outside a user gesture) — retrying from within a genuine gesture may succeed. |
| `pip-error`          | `execute` | `false`       | Any other caught exception from the platform call. |

### `supported` — can this page use Picture-in-Picture?

Since 4.25. `supported` is `true` when this page can use Picture-in-Picture: the document reports it enabled (`document.pictureInPictureEnabled`), a `<video>` has `requestPictureInPicture()`, and no Permissions-Policy turns it off — the server's `Permissions-Policy: picture-in-picture=()` header, or an `<iframe>` whose `allow` attribute withholds it (unlike fullscreen, a frame has Picture-in-Picture unless a policy says otherwise). Otherwise it is `false`, whatever the reason. **Firefox has no Picture-in-Picture API for pages, so `supported` is `false` there.**

It does not say that a request will succeed: that still needs a user gesture and a video with something to show, and a `<video disablepictureinpicture>` refuses. Picture-in-Picture does not need a secure context, so a plain `http:` page is not `false` for that reason.

The value is read from the browser each time it is asked for (never cached), so a binding gets the right value when it attaches. The element also dispatches `wcs-pip:supported-changed` when it is connected, if the value differs from the last one it dispatched (it starts at `false`, so a page that can use Picture-in-Picture hears `true` once). Offer the button only where it can work:

```html
<wcs-state>
  <script type="module">
    export default {
      $commandTokens: ["popOut"],
      pipSupported: false,
    };
  </script>
</wcs-state>

<video id="player" src="/movie.mp4" controls></video>
<wcs-pip target="#player" data-wcs="supported: pipSupported; command.requestPictureInPicture: $command.popOut"></wcs-pip>
<button data-wcs="hidden: pipSupported|not; onclick: $command.popOut">Pop out</button>
```

## Commands

| Command                      | Description |
|-------------------------------|--------------|
| `requestPictureInPicture()`   | Resolve the `target` `<video>` and request Picture-in-Picture for it. Never throws: a non-`<video>` target, an unsupported API, or a gesture-context rejection (`NotAllowedError`) all funnel into `error`. |
| `exitPictureInPicture()`      | Exit Picture-in-Picture. **Silent no-op** if nothing is currently in Picture-in-Picture (mirrors `@wcstack/fullscreen`'s `exitFullscreen()` — see `docs/fullscreen-tag-design.md` §7). Called while the browser has not answered a request yet, it leaves Picture-in-Picture as soon as the request is granted. Since 4.37; before, such a call was forgotten. |

### User gesture requirement

`requestPictureInPicture()` must be called from within a user gesture (e.g. a click handler). This is a browser-level requirement `<wcs-pip>` cannot work around — see `docs/fullscreen-tag-design.md` §3 for the same constraint on Fullscreen. Prefer wiring the command directly to a click via the command-token protocol (`command.requestPictureInPicture: $command.<token>` on `<wcs-pip>`, emitted by a button's `onclick: $command.<token>` — see the Quick Start above), making sure the *triggering* event itself is a genuine user gesture.

Calling it from inside a `setTimeout` or deep inside a `.then()` chain loses the gesture context and the browser will reject the request — this is unrelated to wcstack and cannot be fixed at this layer.

## Event subscription: the `<video>` element itself, not `document`

Unlike Fullscreen's `fullscreenchange` (which fires on `document`), Picture-in-Picture's `enterpictureinpicture`/`leavepictureinpicture` events fire **on the `<video>` element itself**. `PipCore` attaches these listeners directly to the resolved `<video>`, and re-wires them (detaching from the old target, attaching to the new one) whenever `target` is re-resolved (e.g. the `target` attribute changes).

This also means multiple `<wcs-pip>` instances naturally self-filter: each instance only hears events from its own `<video>` target, so one instance entering Picture-in-Picture never flips another instance's `active` to `true` (see `docs/picture-in-picture-tag-design.md` §5).

## When the element leaves the document

Since 4.25. `<wcs-pip>` listens to its `<video>` only while it is connected. When it is disconnected while `active` is `true` — an `if:` branch that goes away, a route's content that `@wcstack/router` takes out — it publishes `active: false`, with its `wcs-pip:change` event, so a bound state path and `:state(active)` follow: an element that is out of the document can no longer vouch for the value. It does **not** close the small window. When it is connected again it reads the truth: if its `<video>` is still the document's Picture-in-Picture element, `active` goes back to `true`, with the event. An element that is moved (taken out and put back) therefore reports `false`, then `true`. Up to 4.24 a disconnect left `active` as it was, and state kept showing `true` after the small window had been closed.

What the browser does with the small window is its own. **For it to go on across a navigation, the `<video>` must stay in the document.** A `<video>` inside a route's content is taken out when the route is left: Chromium keeps a removed video playing in the small window, other browsers may not — and with its `<wcs-pip>` gone too, `active` reads `false` either way until the route comes back. Keep the video and its `<wcs-pip>` outside the router, next to the layout that stays ([router README — Where route content lives](../router/README.md#where-route-content-lives)): the video keeps playing, the small window stays, and `active` keeps telling the truth on every route.

```html
<wcs-router>
  <template>
    <wcs-route path="/">…</wcs-route>
    <wcs-route path="/schedule">…</wcs-route>
  </template>
</wcs-router>
<wcs-outlet></wcs-outlet>

<!-- Outside the routes: in the document on every page. The state is Quick Start 1's. -->
<video id="player" src="/movie.mp4" controls></video>
<wcs-pip target="#player" data-wcs="active: pipActive; command.requestPictureInPicture: $command.popOut; command.exitPictureInPicture: $command.backToPage"></wcs-pip>
```

## CSS styling with `:state()`

`<wcs-pip>` reflects one boolean output state onto its
[`ElementInternals` `CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet),
so you can style it directly from CSS with the `:state()` pseudo-class — no
`data-wcs` binding or extra class toggling required.

| State | On when |
|-------|---------|
| `active` | `wcs-pip:change` fires with `detail.active === true` (cleared when it fires with `false`) |

```css
wcs-pip:state(active) ~ .back-to-page-button { display: inline-block; }
wcs-pip:state(active) ~ .back-to-page-button { display: none; } /* default */
```

Unlike attributes or classes, `:state()` cannot be written from outside the
element, so there is no risk of confusing this output state with an input.
`error`/`errorInfo` are intentionally **not** reflected as `:state()` — only the
boolean `active` maps cleanly to a presence/absence pseudo-class. (They *are*
observable via their own events for `data-wcs` binding — see "Output state"
above.) `supported` is not reflected either: bind it (`supported: pipSupported`).

**Browser support** (`:state(x)` syntax): Chrome/Edge 125+, Safari 17.4+,
Firefox 126+. In older browsers the states are simply never set — `:state()`
selectors never match, but `<wcs-pip>` itself keeps working normally
(graceful degradation, never-throw).

**SSR**: `:state()` cannot be serialized into HTML, so server-rendered markup
never carries these states on first paint (`@wcstack/server` is unaffected).
If you need to style the pre-hydration gap, pair your rule with
`wcs-pip:not(:defined)` instead.

### Debugging

Custom states are invisible in DevTools' Elements panel and `attachInternals()`
cannot be called twice, so there is no console way to inspect them directly.
Two debug-only aids are provided for that:

- `el.debugStates` — a **snapshot** array of the currently-on state names
  (e.g. `["active"]`). It is not part of `wc-bindable` (not a bind target)
  and its shape is not a guaranteed contract — use it for debugging only.
- The `debug-states` attribute (opt-in, default off) mirrors state changes
  onto a `data-wcs-state-active` attribute on the element, so the Elements
  panel highlights it as it toggles:

  ```html
  <wcs-pip target="#player" debug-states></wcs-pip>
  ```

**Write your CSS against `:state()`, not `data-wcs-state-*`.** The mirrored
attribute exists purely to make state changes visible while debugging with
DevTools open; it is not a supported styling hook.

## Binding Contract (`wcBindable`)

Both the Core and the Shell declare the [wc-bindable](https://github.com/csbc-dev) protocol.

```js
// PipCore (headless)
PipCore.wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "active", event: "wcs-pip:change", getter: (e) => e.detail.active },
    { name: "error", event: "wcs-pip:error" },
    { name: "errorInfo", event: "wcs-pip:error-info-changed" },
    { name: "supported", event: "wcs-pip:supported-changed" }, // 4.25
  ],
  commands: [
    { name: "requestPictureInPicture", async: true },
    { name: "exitPictureInPicture", async: true },
  ],
};
```

The Shell (`<wcs-pip>`) inherits the Core's `properties`/`commands` and declares the `target` input.

## Using the Core standalone

`PipCore` is framework-agnostic. You resolve and hand it the `<video>` element to control (the Shell does this resolution for you):

```js
import { PipCore } from "@wcstack/picture-in-picture";

const core = new PipCore();
core.addEventListener("wcs-pip:change", (e) => {
  console.log(e.detail.active);
});

const video = document.querySelector("video");
core.observe(video);            // subscribe to enterpictureinpicture/leavepictureinpicture
await core.requestPictureInPicture(video);

// later
await core.exitPictureInPicture();
core.dispose();                 // detach listeners
```

Since 4.25, `dispose()` publishes `active: false` when it was `true` (a disposed Core no longer hears the video) and the next `observe(video)` reads it again. `core.supported`, and the `wcs-pip:supported-changed` event `observe()` dispatches, say whether the page can use Picture-in-Picture.

The structural Core surface is normative across wcstack IO nodes ([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.md)); to bind it into signals with no element at all, see [@wcstack/signals — Binding a Core directly](../signals/README.md#binding-a-core-directly-no-element).

## Notes & limitations

- **Firefox has no Picture-in-Picture API for pages.** `supported` is `false` there and a request ends in `error` (`{ message: "Picture-in-Picture API is not supported." }`, `capability-missing`). Hide the button with `supported`; the browser's own picture-in-picture control on the video still works for the user.
- **The `<video>` must stay in the document for the small window to survive a navigation.** Keep it and its `<wcs-pip>` outside the router — see "When the element leaves the document" above.
- **`<video>`-only.** `target` must resolve to an `HTMLVideoElement`. Any other element is treated as unresolved: `error` is set to `{ message: "target must be a <video> element." }`, never throws.
- **Document Picture-in-Picture API is out of scope.** See "Scope" above.
- **Never throws.** Unsupported environments, wrong-tag targets, and gesture-context rejections are all funneled into `error`.
- **`document.pictureInPictureElement` is a single document-wide value**, like `document.fullscreenElement`. Multiple `<wcs-pip>` instances self-filter via their own `<video>` target's `enterpictureinpicture`/`leavepictureinpicture` listeners — see "Event subscription" above. Note the asymmetry, though: `exitPictureInPicture()` is **not** scoped per instance — it calls the document-global `document.exitPictureInPicture()`, so invoking it on any instance exits whatever `<video>` is currently in Picture-in-Picture, even one entered via another instance's `target` (its silent no-op check is likewise document-wide: "is anything in Picture-in-Picture", not "is *my* target in Picture-in-Picture"). This mirrors the platform API itself and `@wcstack/fullscreen`'s `exitFullscreen()` (see `docs/fullscreen-tag-design.md` §7's "scope note" alongside §2.1, and the "Multiple instances" bullet in `packages/fullscreen/README.md`).
- **No `desired`/`actual` two-phase state** — this node exposes a single `active` boolean plus the `error`/`errorInfo` failure pair, mirroring `@wcstack/fullscreen`'s simpler-than-`permission` state model.
- **`error` and `errorInfo` are observable (bindable).** Both are declared in `static wcBindable.properties` with their own events (`wcs-pip:error` / `wcs-pip:error-info-changed`), so a binding system can subscribe to a request/exit failure via `data-wcs` (e.g. `error: pipError`). `errorInfo` is the additive serializable taxonomy derived from `error` (see "Output state"); the `error` value shape is unchanged. You can still read `element.error` / `element.errorInfo` imperatively after a command's promise settles (e.g. `await el.requestPictureInPicture(); if (el.error) { ... }`).

## License

MIT
