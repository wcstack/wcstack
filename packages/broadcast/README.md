# @wcstack/broadcast

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/broadcast` is a headless cross-tab messaging component for the wcstack ecosystem.

It is not a visual UI widget.
It is an **async primitive node** that turns same-origin cross-context messaging into reactive state — the same way `@wcstack/fetch` turns a network request into reactive state and `@wcstack/websocket` turns a socket into reactive state.

`<wcs-broadcast>` is the showcase for the wc-bindable token protocol crossing a **context boundary**. A BroadcastChannel delivers every post to every other same-origin context (tab, iframe, worker) on the same channel name — but never to the sender itself. So the two directions of the token protocol only close the loop *across* tabs:

- **post** (`state → element`) via the command-token protocol — `command.post: $command.send`
- **message** (`element → state`) via the event-token protocol — `eventToken.message: onMessage`

With `@wcstack/state`, `<wcs-broadcast>` can be bound directly through path contracts:

- **input surface**: `name`, `manual`
- **command surface**: `open`, `post`, `close`
- **output state surface**: `message`, `error`, `errorInfo`

This means cross-tab synchronization can be expressed declaratively in HTML, without writing `new BroadcastChannel()`, `postMessage()`, `onmessage` listeners, or teardown glue in your UI layer.

`@wcstack/broadcast` follows the [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md) (Core / Shell / Binding Contract) architecture:

- **Core** (`BroadcastCore`) handles channel lifecycle, posting, structured-clone receipt, and error handling
- **Shell** (`<wcs-broadcast>`) connects that state to DOM attributes, lifecycle, and declarative commands
- **Binding Contract** (`static wcBindable`) declares observable `properties`, writable `inputs`, and callable `commands`

## Why this exists

The BroadcastChannel API is, like `fetch` or `WebSocket`, an asynchronous source of values — but it is **self-excluding**: a context never receives its own posts. Imperatively it requires constructing the channel, wiring `message` / `messageerror` listeners, and closing on teardown.

`@wcstack/broadcast` moves that logic into a reusable component and exposes the result as bindable state. A cross-tab notification becomes a **state transition**, not imperative callback wiring.

> **Self-exclusion — open the page in two tabs.** Because a context never hears its own posts, a single `<wcs-broadcast>` in one tab will not see its own `post` reflected back into `message`. The round trip only closes when **another** context (another tab, or another `<wcs-broadcast>` on the same channel name) is listening. Demos in this README assume the page is open in two tabs.

> **Same-origin only, structured clone.** BroadcastChannel works within one origin. Payloads ride the browser's structured clone, so objects pass through as-is — there is **no JSON round-trip** and no need to stringify. A non-cloneable payload (a function, a DOM node, a framework's reactive proxy) surfaces a `DataCloneError` through the `error` property rather than throwing, and since 4.6 the element warns once (`[wcs/post-uncloneable]`). Vue's `toRaw()` unwraps one level only — a list of rows built with `filter` or a spread still holds proxies — so post a deep plain copy (`JSON.parse(JSON.stringify(value))`).

## Install

```bash
npm install @wcstack/broadcast
```

## Quick Start

### 1. Send a message (post)

Drive a post from a DOM click (autoTrigger) or a command-token.

```html
<script type="module" src="https://esm.run/@wcstack/broadcast/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-broadcast id="bc" name="room"></wcs-broadcast>

<!-- Optional DOM triggering: click posts the literal text -->
<input id="msg" value="hello" />
<button data-broadcast-target="bc" data-broadcast-from="#msg">Send</button>
<button data-broadcast-target="bc" data-broadcast-text="ping">Ping</button>
```

`data-broadcast-text` posts a literal string; `data-broadcast-from` posts the `value` (or `textContent`) of the element matched by the selector.

### 2. Cross-tab counter (command-token + event-token)

The duality in one element: `post` is wired from a command-token, and an incoming `message` is received via an event-token. Open this in two tabs and click "Bump" — each tab's count stays in sync.

```html
<wcs-state>
  <script type="module">
    export default {
      count: 0,
      $commandTokens: ["send"],
      $eventTokens: ["onMessage"],
      bump() {
        this.count = this.count + 1;
        this.$command.send.emit(this.count);   // state → element → other tabs
      },
      $on: {
        onMessage: (state, event) => {          // other tabs → element → state
          state.count = event.detail;
        }
      }
    };
  </script>
</wcs-state>

<wcs-broadcast name="counter" data-wcs="
  command.post:       $command.send;
  eventToken.message: onMessage
"></wcs-broadcast>

<button data-wcs="onclick: bump">Bump</button>
<p data-wcs="textContent: count"></p>
```

The literal `name="counter"` joins the channel when the element connects, before `@wcstack/state` has bound the page — before a `<wcs-state src>` file has loaded, for one. A message another tab posts in that window is dispatched before `eventToken.message` is attached, and `onMessage` never sees it. When that matters, give the name from the state (`data-wcs="name: channelName; …"`), so the channel opens once the page is bound, or bind `message:` as a property too (it takes the last message the element holds; earlier ones are still lost). Since 4.33, `@wcstack/state`'s diagnostics add-on names an element that held such a message when the page was bound (`[wcs/event-before-binding]`), and `@wcstack/lint` warns under the same code about a literal `name` beside `eventToken.message` (not with `manual`, nor when `message` is bound as a property too). See [the timing contract](../../docs/timing-and-firing-contract.md) §31.

### 3. Mirror a received value into state

You do not need the event-token to *read* the latest message — bind `message` directly.

```html
<wcs-state>
  <script type="module">
    export default { incoming: null };
  </script>
</wcs-state>

<wcs-broadcast name="room" data-wcs="message: incoming"></wcs-broadcast>
<p data-wcs="textContent: incoming"></p>
```

## Attributes / Inputs

| Attribute | Type    | Default | Description                                                                  |
| --------- | ------- | ------- | ---------------------------------------------------------------------------- |
| `name`    | string  | `""`    | The channel name to join. Changing it re-opens on the new channel.           |
| `manual`  | boolean | `false` | Do not open the channel automatically on connect or on `name` change. Call `open()` instead. Evaluated at connect time and on each `name` change; it is **not** in `observedAttributes`, so toggling `manual` on an already-connected element has no immediate effect (it only changes how the *next* connect or `name` change behaves). |

**`null` and `undefined`.** Both inputs (`name`, `manual`), backed by an attribute, take `null` as "clear": the attribute is removed and the input falls back to its default. `undefined` means "no value supplied": the attribute goes back to what it was before the first write — the value written in the markup, or none. Neither is ever written as the string `"null"` / `"undefined"`, so neither opens a channel by that name. (`@wcstack/state` writes `undefined` after a value since 5.0 (not released yet), as React 19 does when a prop that had a value is removed; a direct assignment can too.) Clearing `name` does not close a channel that is already open — call `close()` for that.

### DOM trigger attributes (autoTrigger, post-on-click)

| Attribute               | On             | Description                                                              |
| ----------------------- | -------------- | ----------------------------------------------------------------------- |
| `data-broadcast-target` | trigger button | Id of the `<wcs-broadcast>` to drive.                                   |
| `data-broadcast-text`   | trigger button | Literal text to post (takes precedence; empty string is valid).         |
| `data-broadcast-from`   | trigger button | CSS selector; posts the matched element's `value` (or `textContent`).   |

> A DOM-triggered `post` is fire-and-forget; it never rejects. A failed post (e.g. a non-cloneable payload — not possible from a DOM trigger, which only posts strings) surfaces through the `error` property.

## Observable Properties (outputs)

| Property  | Event                    | Description                                                                          |
| --------- | ------------------------ | ------------------------------------------------------------------------------------ |
| `message` | `wcs-broadcast:message`  | The last value received from another context on the channel (structured-clone copy). Never set by this context's own posts. |
| `error`   | `wcs-broadcast:error`    | Normalized `{ name, message }` — `DataCloneError` (non-cloneable post), `DataError` (a peer's message could not be deserialized), `InvalidStateError` (post with no open channel — the message is lost, and the element warns `[wcs/command-not-ready]`, once until a channel opens again — since 4.8; before, once per element), or `NotSupportedError` (BroadcastChannel unavailable). |
| `errorInfo` | `wcs-broadcast:error-info-changed` | Serializable failure taxonomy `WcsIoErrorInfo \| null` (stable `code` / `phase` / `recoverable`), derived from the same failure as `error`. Additive — the `error` shape is unchanged. |

## Commands

| Command | Description                                                                              |
| ------- | --------------------------------------------------------------------------------------- |
| `open`  | Join the channel named by the `name` attribute (closes any previously-open channel).    |
| `post`  | Post a structured-cloneable value to every other context (never rejects — failures go to `error`). |
| `close` | Leave the channel (idempotent).                                                         |

Since 5.0 (not released yet) the declaration says what `post` requires: `requires: ["name"]`, as the element opens a channel only with one (a `manual` element waits for `open()` too) — wc-bindable's hint, a declaration for tooling. A binder still makes the call, and a post with no channel open is refused as before (`[wcs/command-not-ready]`).

State-driven invocation uses the command-token protocol:

```html
<wcs-broadcast name="room" data-wcs="command.post: $command.send"></wcs-broadcast>
```

## CSS styling with `:state()`

`<wcs-broadcast>` reflects one boolean output state onto its
[`ElementInternals` `CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet),
so you can style it directly from CSS with the `:state()` pseudo-class — no
`data-wcs` binding or extra class toggling required. `<wcs-broadcast>` has no
`loading`/`connected`-style boolean output (posting and opening a channel are
synchronous), so `error` is the only reflected state.

| State | On when |
|-------|---------|
| `error` | `wcs-broadcast:error` fires with a non-`null` detail (cleared on `null`) |

```css
form:has(wcs-broadcast:state(error)) .banner { display: block; }
```

Unlike attributes or classes, `:state()` cannot be written from outside the
element, so there is no risk of confusing this output state with an input.

**Browser support** (`:state(x)` syntax): Chrome/Edge 125+, Safari 17.4+,
Firefox 126+. In older browsers the states are simply never set — `:state()`
selectors never match, but `<wcs-broadcast>` itself keeps working normally
(graceful degradation, never-throw).

**SSR**: `:state()` cannot be serialized into HTML, so server-rendered markup
never carries these states on first paint (`@wcstack/server` is unaffected).
If you need to style the pre-hydration gap, pair your rule with
`wcs-broadcast:not(:defined)` instead.

### Debugging

Custom states are invisible in DevTools' Elements panel and `attachInternals()`
cannot be called twice, so there is no console way to inspect them directly.
Two debug-only aids are provided for that:

- `el.debugStates` — a **snapshot** array of the currently-on state names
  (e.g. `["error"]`). It is not part of `wc-bindable` (not a bind target)
  and its shape is not a guaranteed contract — use it for debugging only.
- The `debug-states` attribute (opt-in, default off) mirrors state changes
  onto a `data-wcs-state-error` attribute on the element, so the Elements
  panel highlights it as it toggles:

  ```html
  <wcs-broadcast name="room" debug-states></wcs-broadcast>
  ```

**Write your CSS against `:state()`, not `data-wcs-state-*`.** The mirrored
attribute exists purely to make state changes visible while debugging with
DevTools open; it is not a supported styling hook.

## Notes & limitations

- **Since 4.8, a reconnect opens the channel in a microtask.** The first connect opens at once, so a post in the same task is sent. A reconnect opens one microtask later, with the `name` as it is then ([timing contract](../../docs/timing-and-firing-contract.md) §23): `@wcstack/router` puts a route's elements back on a parameter-only navigation before `@wcstack/state` writes the next route's inputs. `open()` opens at once; `close()` in the same task cancels the pending open.
- **Self-exclusion is intentional.** A context never receives its own posts — this is the BroadcastChannel contract, not a bug. To see a round trip, have a second context (tab/iframe/worker, or a second `<wcs-broadcast>` on the same channel name) listening. Two `<wcs-broadcast name="x">` elements in the *same* tab do hear each other (they are distinct channel objects); only a single element talking to itself does not.
- **`name` is observed.** Unlike `<wcs-clipboard>`, `<wcs-broadcast>` implements `observedAttributes` for `name`: changing the `name` attribute while connected (and not `manual`) closes the old channel and opens the new one. Clearing the `name` (setting it to an empty string or removing the attribute) is *not* a close: the previously-open channel is kept until you switch to another `name` or call `close()` explicitly. Only a non-empty new value triggers the switch.
- **No wire encoding.** Payloads use structured clone, so there is no JSON stringify/parse step (unlike `<wcs-ws>`, which sends over a text wire). Post objects directly; receivers get a deep copy. Non-cloneable values fail with `DataCloneError` via `error`.
- **No connection state.** A BroadcastChannel is "open" the moment it is constructed — there is no connecting/handshake phase, no `readyState`, and no reconnect (none is needed). The Shell opens synchronously on connect, so its `connectedCallbackPromise` resolves immediately (an already-resolved promise). It is still exposed (`hasConnectedCallbackPromise = true`) so a state binder / SSR can uniformly await readiness before snapshotting.
- **Reconnect re-opens.** Removing and re-inserting the element runs `connectedCallback` again, re-opening the channel from the `name` attribute (the source of truth), and `disconnectedCallback` closes it.
- **Failure handling.** `<wcs-broadcast>` never throws for runtime failures. A missing BroadcastChannel constructor, a non-cloneable post, or a deserialization failure are surfaced through the `error` property / `wcs-broadcast:error` event — `post()` resolves and never rejects. Bind `error` to observe and react. A post whose message is lost also warns: `[wcs/command-not-ready]` with no open channel (since 4.5; once until a channel opens again since 4.8, once per element before), `[wcs/post-uncloneable]` for a value structured clone cannot copy (since 4.6, once per element).
- **`errorInfo` taxonomy.** An **additive** bindable output (`wcs-broadcast:error-info-changed`) that classifies the same failure surfaced on `error` into a serializable `WcsIoErrorInfo` with a stable `code` / `phase` / `recoverable`, without changing the `error` shape. A missing `BroadcastChannel` constructor (`NotSupportedError`) is `capability-missing` (phase `probe`); a non-cloneable post (`DataCloneError` — caller input) is `invalid-argument` (phase `execute`); anything else (a `DataError` deserialization failure, an `InvalidStateError`, or an `Error` fallback) is `broadcast-error` (phase `execute`). All are `recoverable: false` (the same input re-sent will not recover). `errorInfo` stays in lockstep with `error` (same transitions, cleared alongside it). The shared `WcsIoErrorInfo` type and the `WCS_BROADCAST_ERROR_CODE` constants are exported.

## Headless usage (`BroadcastCore`)

The Core has no DOM dependency beyond the global `BroadcastChannel` and can be used directly with `bind()` from `@wc-bindable/core`:

```typescript
import { BroadcastCore } from "@wcstack/broadcast";

const bus = new BroadcastCore();
bus.addEventListener("wcs-broadcast:message", (e) => {
  console.log((e as CustomEvent).detail); // the received value
});

bus.open("room");
bus.post({ type: "hello", at: Date.now() });
// ...later
bus.close();
```

The structural Core surface is normative across wcstack IO nodes ([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.md)); to bind it into signals with no element at all, see [@wcstack/signals — Binding a Core directly](../signals/README.md#binding-a-core-directly-no-element).

## License

MIT
