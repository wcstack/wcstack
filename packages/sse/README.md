# @wcstack/sse

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/sse` is a headless Server-Sent Events (`EventSource`) component for the wcstack ecosystem.

It is not a visual UI widget.
It is a **one-way I/O node** that connects an SSE stream to reactive state.

With `@wcstack/state`, `<wcs-sse>` can be bound directly through path contracts:

- **input / command surface**: `url`, `trigger` (plus the connection options `withCredentials`, `events`, `raw`, `endData`, `manual`)
- **output state surface**: `message`, `connected`, `loading`, `error`, `errorInfo`, `readyState`

This means server-pushed streaming can be expressed declaratively in HTML, without writing `new EventSource()`, `onmessage`, or connection glue code in your UI layer.

`@wcstack/sse` follows the [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md) (Core / Shell / Binding Contract) architecture:

- **Core** (`SseCore`) handles connection, message parsing, and async state
- **Shell** (`<wcs-sse>`) connects that state to DOM attributes, lifecycle, and declarative commands
- **Binding Contract** (`static wcBindable`) declares observable `properties`, writable `inputs`, and callable `commands`

## Relationship to `@wcstack/websocket`

`<wcs-sse>` is the **receive-only, one-way** counterpart of `<wcs-ws>`. The shape is the same, but SSE is simpler:

| | `<wcs-ws>` | `<wcs-sse>` |
|---|---|---|
| Direction | bidirectional | **server → client only** |
| Send | `send` / `sendMessage()` | — (not available) |
| Reconnection | manual (`auto-reconnect`) | **native** (handled by the browser); after an HTTP error, `auto-reconnect` (since 4.9) |
| Named events | — | **`events` attribute** (`event:` field) |
| Wire format | text/binary frames | UTF-8 text only |

If you only consume a stream, prefer `<wcs-sse>`: there is less to configure and reconnection is automatic.

## Install

```bash
npm install @wcstack/sse
```

## Quick Start

### 1. Reactive stream from state

When `<wcs-sse>` is connected to the DOM with a `url`, it automatically opens an `EventSource`. JSON payloads are automatically parsed.

```html
<script type="module" src="https://esm.run/@wcstack/sse/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      lastMessage: null,
      isConnected: false,
      isLoading: false,

      get connectionLabel() {
        return this.isConnected ? "Connected" : "Disconnected";
      },
      get lastMessageJson() {
        return JSON.stringify(this.lastMessage, null, 2);
      },
    };
  </script>

  <wcs-sse
    url="/events"
    data-wcs="message: lastMessage; connected: isConnected; loading: isLoading">
  </wcs-sse>

  <p data-wcs="textContent: connectionLabel"></p>
  <pre data-wcs="textContent: lastMessageJson"></pre>
</wcs-state>
```

This is the default mode:

- set `url`
- receive `message`
- optionally bind `connected`, `loading`, `error`, and `readyState`

**Every event in a handler — give `url` from the state.** A `message:` binding reads the latest event, and a literal `url` is fine for it: the output seeds the state from what the element holds. A `$on` handler that sees every event (`eventToken.message: queueEvent`) is another matter. An element started from a literal `url="/events"` connects before a `<wcs-state src>` file has loaded, and the events it dispatches before `eventToken.` is attached — the snapshot a stream sends first — never reach the handler (the counter-assist seam app showed 0 people waiting with 8 waiting). Give the starting input from the state, so the stream opens once the page is bound:

```html
<wcs-sse data-wcs="url: streamUrl; eventToken.message: queueEvent"></wcs-sse>
```

Binding `message:` as a property too takes the last event the element holds; the ones before it are still lost. Since 4.33, `@wcstack/state`'s diagnostics add-on names an element that held such an event when the page was bound (`[wcs/event-before-binding]`), and `@wcstack/lint` warns under the same code about a literal `url` beside `eventToken.message` (not with `manual`, nor when `message` is bound as a property too). See [the timing contract](../../docs/timing-and-firing-contract.md) §31.

### 2. The `message` shape

Every received event — the unnamed `message` plus any named events you subscribe to — is delivered as a single object:

```ts
{
  event: string;        // event type ("message" for unnamed events)
  data: unknown;        // parsed payload (raw string when `raw` is set)
  lastEventId: string;  // the SSE `id:` field, if present
}
```

State-side code branches on `event` to decide what to do. This keeps the binding surface a single, statically-declared property while still supporting SSE's named events.

### 3. Named events

SSE streams can label events with an `event:` field:

```
event: price
data: {"symbol":"AAPL","value":189.2}

event: trade
data: {"side":"buy","qty":10}
```

List the names you want in the `events` attribute (comma-separated). They are funneled into the same `message` property; `message.event` tells you which one fired.

```html
<wcs-sse
  url="/market"
  events="price, trade"
  data-wcs="message: lastEvent">
</wcs-sse>
```

Unnamed `data:` lines always arrive as `message` (event type `"message"`) without any configuration.

### 4. Raw text streams

By default, string payloads that parse as JSON are auto-parsed. For plain-text streams (logs, progress, token streams) where you want the literal string — and to avoid surprises like `"123"` becoming the number `123` — set `raw`.

```html
<wcs-sse url="/log" raw data-wcs="message: lastLine"></wcs-sse>
```

### 5. Manual connection with `trigger`

Use `manual` when you want to control when the connection opens.

```html
<wcs-state>
  <script type="module">
    export default {
      shouldConnect: false,
      lastMessage: null,
      isConnected: false,

      get connectionLabel() {
        return this.isConnected ? "Connected" : "Disconnected";
      },
      openStream() {
        this.shouldConnect = true;
      },
    };
  </script>

  <wcs-sse
    url="/events"
    manual
    data-wcs="trigger: shouldConnect; message: lastMessage; connected: isConnected">
  </wcs-sse>

  <button data-wcs="onclick: openStream">Connect</button>
  <p data-wcs="textContent: connectionLabel"></p>
</wcs-state>
```

`trigger` is a **one-way command surface**:

- writing `true` initiates a connection attempt (`connect()`)
- it resets itself to `false` after the attempt is initiated
- the reset emits `wcs-sse:trigger-changed`

```
external write:  false → true   No event (triggers connect)
auto-reset:      true  → false  Dispatches wcs-sse:trigger-changed
```

Note: `trigger` always performs the auto-reset and emits `wcs-sse:trigger-changed`, but it does **not** guarantee a new connection opens. If `url` is unset, or the element is already connected to the same `url`, `connect()` is a no-op (the latter is the idempotency guard that absorbs the upgrade double-fire) — in those cases only the reset fires. Call `close()` first if you need to reopen the same `url`.

## Reconnection

`EventSource` reconnects by itself when the connection drops, and the server controls the delay via the SSE `retry:` field. After an HTTP error it gives up for good — unless `auto-reconnect` reopens the stream (**A stream that gave up**, below).

`<wcs-sse>` surfaces this through state:

- while the browser is reconnecting, `loading` is `true`, `connected` is `false`, `readyState` is `CONNECTING (0)`
- on a permanent failure (e.g. non-2xx response, wrong content type), `readyState` becomes `CLOSED (2)` and `loading` is `false`
- `error` holds the latest error `Event`

To stop reconnection, call `close()`, clear `url` (since 4.26), or remove the element from the DOM.

**Catching up after a reconnect is the server's and your page's job.** The browser sends `Last-Event-ID` on a reconnect only after the stream delivered an event with an `id:`. A page that loads a snapshot and then opens the stream has received none when the first drop comes, so the reconnect asks for nothing, the changes made in the gap are lost, and `connected` is `true` again. Tell the stream where to start: put the snapshot's position in the URL — `data-wcs="url: eventsUrl"` with a getter returning `"/api/events?since=" + this.streamSince` — or have the server send the current `id:` first. **Keep that position fixed while the stream is open:** write `streamSince` when you open or reopen the stream on purpose (the snapshot's position; on a reopen, the last event you applied), not on every event. A `url` that changes with every event closes and reopens the stream each time — the data stays right, so nothing shows it (docs/seam-apps.md, shift-desk: 15 connections in 30 seconds). Between your reopens the browser's own reconnects carry `Last-Event-ID`.

**A stream that gave up.** A stream that ended in `CLOSED (2)` (an HTTP error: a 502 while the server restarts, a 401 when a token in the URL expired, a wrong content type) is not retried by the browser. Since 4.9, `auto-reconnect` reopens it — the same attributes, with the same meaning, as on `<wcs-ws>`:

```html
<wcs-sse auto-reconnect reconnect-interval="5000" max-reconnects="10"
  data-wcs="url: eventsUrl; message: lastEvent; connected: isConnected"></wcs-sse>
```

- It waits `reconnect-interval` ms (default `3000`), varied at random by `reconnect-jitter` — since 5.0 ±50% by default, so streams a restart closed together do not all reopen in the same instant; `reconnect-jitter="0"` waits exactly, as up to 4.x — then opens the element's `url` as it is at that moment — a `url` built by a getter carries what the page wrote into it since, a refreshed token included. An attempt that finds no `url` does nothing. The new `EventSource` sends no `Last-Event-ID`: the server starts from the position in the `url` (above), the one the page last wrote, so events the page already applied may come again — skip them by their id.
- Since 5.1 (not released yet), `reconnect-backoff="2"` waits twice as long before each further attempt, up to `max-reconnect-interval` ms (before the jitter); without it the interval is fixed. While it backs off, the network coming back (`online`) and the tab being shown again end the wait at once, and the next one starts from `reconnect-interval` — as on [`<wcs-ws>`](../websocket/README.md#4-auto-reconnect).
- It tries up to `max-reconnects` times in a row (default `Infinity`). The count starts again when the stream opens, and on `connect()` / `trigger`. When it is used up, the last error stays.
- Only a stream the browser gave up on is reopened. A drop the browser reconnects itself (`CONNECTING`) is left to the browser, and `stale-after`'s reopen of a silent stream (below) is its own — at once, not counted; if that new stream then gives up, `auto-reconnect` takes it.
- While it waits, the state is the give-up's: `connected` and `loading` are `false`, `readyState` is `CLOSED (2)`, and `error` / `errorInfo` hold the failure (`recoverable: false` says what the browser did; `auto-reconnect` does not change it). The attempt sets `loading` and clears `error`, as `connect()` does.
- `close()`, `connect()` / `trigger` and removing the element cancel a pending reopen. The attributes are read when connecting, as `stale-after` is. A construction failure (`new EventSource()` throwing, `phase: "start"`) is not retried.
- It does not refresh anything: an expired token in the `url` fails again at every attempt until the page puts a new one in it (or `max-reconnects` stops it).

**Your own policy.** When the page must act first — refresh the token, then reopen — leave `auto-reconnect` off and reopen the stream yourself with `close()` and `trigger`, from where you were. Tell it from `errorInfo` — `recoverable: false` — not from `readyState` alone: `readyState` is `CLOSED (2)` before the element ever connected too, and a `$watch` fires once for an element's starting value, so a watch on `readyState === 2` runs on every page load. If the wait between your attempts grows, start it again when `connected` turns `true`, not when `errorInfo` turns `null`: every attempt clears it (above), so the wait would never grow (docs/seam-apps.md, shift-desk: one attempt a second for as long as the server was down). An `EventSource` does not tell the page the HTTP status, so a 401 and a 502 look the same. A token in the URL (an `EventSource` cannot send headers) is the one the stream opened with, and a native reconnect reuses it after it expired: refresh it before you reopen, or authenticate the stream with a cookie (`with-credentials`).

**A stream that has an end.** A server that has sent everything closes the connection, and an `EventSource` answers a close by connecting again: the server sends the same events from the start, and nothing tells you, because the data stays right. So many servers send a marker last — Laravel's `response()->eventStream()` sends `</stream>`, many LLM APIs `[DONE]`. Since 5.1 (not released yet), name it in `end-data` and the element closes there:

```html
<wcs-sse url="/events" events="update" end-data="</stream>"
  data-wcs="message: lastEvent; connected: isConnected"></wcs-sse>
```

- It is compared with an event's `data` as it arrived (before JSON parsing, whitespace included). Unnamed events and the names in `events` are looked at — Laravel's marker above comes as `event: update`, so `events="update"` is needed.
- The marker itself is not delivered as `message`.
- The stream is closed as `close()` does: `connected` is `false`, `readyState` is `CLOSED (2)`, `error` stays `null` (a stream that gave up has one), and neither `auto-reconnect` nor `stale-after` reopens it. `connect()` / `trigger`, a change of `url` and inserting the element again open it.
- A server that only closes the connection, with no marker, is not helped: to the browser it looks the same as a drop.

**A connection that died without being closed** — a laptop's sleep, a NAT or a proxy that dropped it — is not noticed by the browser: the stream stays `OPEN`, `connected` stays `true`, and nothing arrives. Since 4.8, `stale-after="60000"` treats an open stream that received no event for that many milliseconds as lost: `connected` goes `false`, `error` says why (`errorInfo.recoverable` is `true`), and the element opens the same `url` again. A new `EventSource` sends no `Last-Event-ID`, so the URL carries the position (above). The server must send an event the element listens to — unnamed, or a name in `events` — more often than that; an SSE comment line (`:`) is not an event. What else a page left open for hours goes through: [Pages that stay open](../../docs/long-lived-pages.md).

**When the page leaves.** Since 4.26, `<wcs-sse>` closes its stream when the page is about to unload (`beforeunload`), and opens it again if the document stays. Firefox logs `The connection to <url> was interrupted while the page was loading.` for a stream still open when a full navigation starts — a plain `EventSource` does the same — and only a close in `beforeunload` comes early enough (`pagehide` is too late). But `beforeunload` does not always mean the page goes: WebKit fires it on same-document navigations too — every `@wcstack/router` navigation through the Navigation API (a `<wcs-link>`, a guard's redirect, a `navigateUrl` write; not Back) — and a leave-page prompt answered with "Stay", or a link that turns out to be a download, leaves the page where it was. So:

- On `beforeunload` an open (or opening) stream is closed: `connected` goes `false`, honestly. At once — except in WebKit, where, since 4.32, a `beforeunload` with no `navigate` event just before it closes the stream in the next task (below). From 4.32 to 4.37 every browser waited so when the page left with no `navigate` event (the address bar, closing the tab), and Firefox could, rarely, log its message first; since 5.0 only WebKit waits, told by `navigator.vendor`. The element listens to `beforeunload` only while it has such a stream, or one to open again: a listener alone keeps a page out of the back/forward cache in some browsers. One waiting for `auto-reconnect` has nothing open, and its reopen goes on.
- It is opened again, with the `url` of that moment, when the document stays: at once when a same-document navigation commits (the Navigation API's `currententrychange`), otherwise when no `pagehide` came within a second. `connected` turns `true` when it opens — a `$watch` on `connected` that reloads what may have changed (the reconnect you have anyway, [Catching up after a reconnect](#reconnection)) runs then: events sent in the gap are not replayed.
- On `pagehide` it stays closed. On `pageshow` from the back/forward cache (`persisted`) it is opened again if it was open — as `<wcs-ws>` does.
- Only a stream the element closed this way is opened again: not after `close()`, not with no `url` (cleared meanwhile), not on a `manual` element the page never connected. `connect()` / `trigger` and a `url` change take it over.
- **Where `beforeunload` comes before the `navigate` event** (WebKit: the standard order is the other way round), it is no sign that the page goes: every link of the router fires it. Since 4.30, once the element has seen that order in a document — a `beforeunload` followed at once by a `navigate` event — it stops closing on `beforeunload` there and closes on `pagehide` (WebKit does not log Firefox's message). Since 4.32, the first link leaves it open too: where the order is not known yet the close waits for the next task, and WebKit's `navigate` comes in the same task, so no same-document navigation closes the stream. Up to 4.31 the first link of a page load closed and reopened it, and up to 4.29 every link did — five links, five reconnects, and whatever the server sent in each gap was lost (docs/seam-apps.md, street-reports).

Up to 4.25 the element did nothing here, and its README told you to close the stream in your own `beforeunload` listener — which, under the router in WebKit, left the stream closed after the first navigation (docs/seam-apps.md, lending-desk). Remove such a listener when you upgrade: the element does it, and opens the stream again.

## State Surface vs Command Surface

### Output state (bindable async state)

| Property | Type | Description |
|----------|------|-------------|
| `message` | `WcsSseMessage \| null` | Latest received event `{ event, data, lastEventId }` (JSON auto-parsed) |
| `connected` | `boolean` | `true` while the stream is open |
| `loading` | `boolean` | `true` while connecting or reconnecting |
| `error` | `Event \| Error \| null` | Connection error |
| `errorInfo` | `WcsIoErrorInfo \| null` | Serializable failure taxonomy (stable `code` / `phase` / `recoverable`), derived from `error`. Additive — the `error` shape is unchanged. |
| `readyState` | `number` | `EventSource` readyState constant |

### Input / command surface

| Property | Type | Description |
|----------|------|-------------|
| `url` | `string` | SSE endpoint URL |
| `withCredentials` | `boolean` | Send credentials with the request |
| `events` | `string` | Comma-separated named events to subscribe to |
| `raw` | `boolean` | Disable JSON auto-parsing |
| `endData` | `string` | The `data` that ends the stream: it is closed there and not reconnected. Read when connecting. Since 5.1 (not released yet) |
| `autoReconnect` | `boolean` | Reopen a stream the browser gave up on (an HTTP error). Read when connecting. Since 4.9 |
| `reconnectInterval` | `number` | Milliseconds to wait before each reopen (default `3000`). Since 4.9 |
| `reconnectJitter` | `number` | The share of the wait it varies by at random (default `0.5`). Since 5.0 |
| `reconnectBackoff` | `number` | What each further wait is multiplied by (default `1`: a fixed interval). Since 5.1 (not released yet) |
| `maxReconnectInterval` | `number` | The longest wait in ms, before the jitter (default: none). Since 5.1 (not released yet) |
| `maxReconnects` | `number` | Most reopens in a row (default `Infinity`); the count starts again when the stream opens. Since 4.9 |
| `staleAfter` | `number` | Milliseconds without an event after which an open stream is treated as lost and reopened (`0`: never). Read when connecting. Since 4.8 |
| `trigger` | `boolean` | One-way connection trigger |
| `manual` | `boolean` | Disables auto-connect on DOM attach |

**`null` and `undefined`.** The inputs backed by an attribute (`url`, `withCredentials`, `events`, `raw`, `endData`, `autoReconnect`, `reconnectInterval`, `reconnectJitter`, `reconnectBackoff`, `maxReconnectInterval`, `maxReconnects`, `staleAfter`, `manual`) take `null` as "clear": the attribute is removed and the input falls back to its default. `undefined` means "no value supplied": the attribute goes back to what it was before the first write — the value written in the markup, or none. Neither is ever written as the string `"null"` / `"undefined"`, so the element never connects to `/null` or `/undefined`. (`@wcstack/state` writes `undefined` after a value since 5.0, as React 19 does when a prop that had a value is removed; a direct assignment can too.) Since 4.26, a cleared `url` — `null`, `""`, the attribute removed — closes the stream: `connected`, `loading` and `readyState` go to their closed values with their events, and a pending `auto-reconnect` is dropped. A getter that returns `null` when the user signs out closes the previous user's stream; up to 4.25 it stayed open and kept delivering, and you had to call `close()`. It closes a `manual` element's stream too (closing is not connecting). The decision is taken in the microtask ([timing contract](../../docs/timing-and-firing-contract.md) §23), so a `url` cleared and written back in the same task neither closes nor reopens. `undefined` restores the markup `url`: one that differs reconnects to it, and none closes. `trigger` ignores both.

## CSS styling with `:state()`

`<wcs-sse>` reflects three boolean output states onto its
[`ElementInternals` `CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet),
so you can style it directly from CSS with the `:state()` pseudo-class — no
`data-wcs` binding or extra class toggling required.

| State | On when |
|-------|---------|
| `connected` | `wcs-sse:connected-changed` fires with `true` (cleared on `false`) |
| `loading` | `wcs-sse:loading-changed` fires with `true` (cleared on `false`) |
| `error` | `wcs-sse:error` fires with a non-`null` detail (cleared on `null`) |

```css
wcs-sse:state(connected) ~ .indicator { color: green; }

wcs-sse:state(loading) ~ .spinner { display: block; }
wcs-sse:state(loading) ~ .spinner { display: none; } /* default */

form:has(wcs-sse:state(error)) .banner { display: block; }
```

Unlike attributes or classes, `:state()` cannot be written from outside the
element, so there is no risk of confusing this output state with an input.

**Browser support** (`:state(x)` syntax): Chrome/Edge 125+, Safari 17.4+,
Firefox 126+. In older browsers the states are simply never set — `:state()`
selectors never match, but `<wcs-sse>` itself keeps working normally
(graceful degradation, never-throw).

**SSR**: `:state()` cannot be serialized into HTML, so server-rendered markup
never carries these states on first paint (`@wcstack/server` is unaffected).
If you need to style the pre-hydration gap, pair your rule with
`wcs-sse:not(:defined)` instead.

### Debugging

Custom states are invisible in DevTools' Elements panel and `attachInternals()`
cannot be called twice, so there is no console way to inspect them directly.
Two debug-only aids are provided for that:

- `el.debugStates` — a **snapshot** array of the currently-on state names
  (e.g. `["connected"]`). It is not part of `wc-bindable` (not a bind target)
  and its shape is not a guaranteed contract — use it for debugging only.
- The `debug-states` attribute (opt-in, default off) mirrors state changes
  onto `data-wcs-state-connected` / `data-wcs-state-loading` /
  `data-wcs-state-error` attributes on the element, so the Elements panel
  highlights them as they toggle:

  ```html
  <wcs-sse url="/api/stream" debug-states></wcs-sse>
  ```

**Write your CSS against `:state()`, not `data-wcs-state-*`.** The mirrored
attributes exist purely to make state changes visible while debugging with
DevTools open; they are not a supported styling hook.

## Architecture

`@wcstack/sse` follows the CSBC architecture.

### Core: `SseCore`

`SseCore` is a pure `EventTarget` class. It contains:

- `EventSource` connection management
- named-event subscription funneled into `message`
- JSON message parsing (with `raw` opt-out)
- async state transitions
- `wc-bindable-protocol` declaration for observable state and callable commands

It can run headlessly in any runtime that supports `EventTarget` and `EventSource`.

### Shell: `<wcs-sse>`

`<wcs-sse>` is a thin `HTMLElement` wrapper around `SseCore`. It adds:

- attribute / property mapping
- DOM lifecycle integration
- the page leaving: `beforeunload` / `pagehide` / `pageshow` ([When the page leaves](#reconnection))
- declarative helper: `trigger`
- `wc-bindable-protocol` inputs for DOM-facing configuration

### Target injection

The Core dispatches events directly on the Shell via **target injection**, so no event re-dispatch is needed.

## Headless Usage (Core only)

`SseCore` can be used standalone without the DOM. Since it declares `static wcBindable`, you can use `@wc-bindable/core`'s `bind()` to subscribe to its state:

```typescript
import { SseCore } from "@wcstack/sse";
import { bind } from "@wc-bindable/core";

const core = new SseCore();

const unbind = bind(core, (name, value) => {
  console.log(`${name}:`, value);
});

core.connect("/events", { events: ["price", "trade"] });

// Clean up
core.close();
unbind();
```

This works in any runtime where `EventTarget` and `EventSource` are available.

The structural Core surface is normative across wcstack IO nodes ([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.md)); to bind it into signals with no element at all, see [@wcstack/signals — Binding a Core directly](../signals/README.md#binding-a-core-directly-no-element).

## Programmatic Usage

```javascript
const sseEl = document.querySelector("wcs-sse");

// Connect manually
sseEl.connect();

console.log(sseEl.message);    // latest { event, data, lastEventId }
console.log(sseEl.connected);  // boolean
console.log(sseEl.loading);    // boolean
console.log(sseEl.error);      // error info or null
console.log(sseEl.readyState); // EventSource readyState

// Close
sseEl.close();
```

## Elements

### `<wcs-sse>`

| Attribute | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | `string` | — | SSE endpoint URL |
| `with-credentials` | `boolean` | `false` | Send credentials cross-origin |
| `events` | `string` | — | Comma-separated named events to subscribe to |
| `raw` | `boolean` | `false` | Disable JSON auto-parsing |
| `end-data` | `string` | — | Close the stream at the event whose `data` is this text (it is not delivered as `message`). Since 5.1 (not released yet) |
| `auto-reconnect` | `boolean` | `false` | Reopen a stream the browser gave up on (an HTTP error, `readyState` `CLOSED`). Since 4.9 |
| `reconnect-interval` | `number` | `3000` | Milliseconds to wait before each reopen. Since 4.9 |
| `reconnect-jitter` | `number` | `0.5` | The share of `reconnect-interval` the wait varies by at random, from `0` (exact) to `1` — the same as `<wcs-ws>`. Since 5.0; 4.x waited exactly |
| `reconnect-backoff` | `number` | `1` | What each further wait is multiplied by while the stream stays closed, `1` or more (`1`: a fixed interval) — the same as `<wcs-ws>`. Since 5.1 (not released yet) |
| `max-reconnect-interval` | `number` | — | The longest wait in ms, before the jitter. Since 5.1 (not released yet) |
| `max-reconnects` | `number` | `Infinity` | Most reopens in a row; the count starts again when the stream opens. Since 4.9 |
| `stale-after` | `number` | `0` | Reopen an open stream that received no event for this many milliseconds (`0`: never). Since 4.8 |
| `manual` | `boolean` | `false` | Disable auto-connect |

| Property | Type | Description |
|----------|------|-------------|
| `message` | `WcsSseMessage \| null` | Latest received event (JSON auto-parsed) |
| `connected` | `boolean` | `true` while the stream is open |
| `loading` | `boolean` | `true` while connecting or reconnecting |
| `error` | `Event \| Error \| null` | Error info |
| `errorInfo` | `WcsIoErrorInfo \| null` | Failure taxonomy (`code` / `phase` / `recoverable`), derived from `error` |
| `readyState` | `number` | `EventSource` readyState constant |
| `trigger` | `boolean` | Set to `true` to open connection |

| Method | Description |
|--------|-------------|
| `connect()` | Open the SSE connection |
| `close()` | Close the connection |

## wc-bindable-protocol

Both `SseCore` and `<wcs-sse>` declare a `wc-bindable-protocol` contract, making them interoperable with any framework, adapter, remote proxy, or tooling layer that understands the protocol.

### Core (`SseCore`)

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "message",    event: "wcs-sse:message" },
    { name: "connected",  event: "wcs-sse:connected-changed" },
    { name: "loading",    event: "wcs-sse:loading-changed" },
    { name: "error",      event: "wcs-sse:error" },
    { name: "errorInfo",  event: "wcs-sse:error-info-changed" },
    { name: "readyState", event: "wcs-sse:readystate-changed" },
  ],
  commands: [
    { name: "connect" },
    { name: "close" },
  ],
};
```

Headless consumers call `core.connect(url, options)` directly — no `trigger` needed. The Core does not declare `inputs` because options are provided through the `connect()` command.

### Shell (`<wcs-sse>`)

```typescript
static wcBindable = {
  ...SseCore.wcBindable,
  properties: [
    ...SseCore.wcBindable.properties,
    { name: "trigger", event: "wcs-sse:trigger-changed" },
  ],
  inputs: [
    { name: "url", attribute: "url" },
    { name: "withCredentials", attribute: "with-credentials" },
    { name: "events", attribute: "events" },
    { name: "raw", attribute: "raw" },
    { name: "endData", attribute: "end-data" },
    { name: "autoReconnect", attribute: "auto-reconnect" },
    { name: "reconnectInterval", attribute: "reconnect-interval" },
    { name: "reconnectJitter", attribute: "reconnect-jitter" },
    { name: "reconnectBackoff", attribute: "reconnect-backoff" },
    { name: "maxReconnectInterval", attribute: "max-reconnect-interval" },
    { name: "maxReconnects", attribute: "max-reconnects" },
    { name: "staleAfter", attribute: "stale-after" },
    { name: "manual", attribute: "manual" },
    { name: "trigger" },
  ],
  commands: [
    { name: "connect" },
    { name: "close" },
  ],
};
```

## TypeScript Types

```typescript
import type {
  WcsSseMessage, WcsSseCoreValues, WcsSseValues,
  WcsSseInputs, WcsSseCoreCommands, WcsSseCommands
} from "@wcstack/sse";
```

```typescript
// A received event
interface WcsSseMessage<T = unknown> {
  event: string;
  data: T;
  lastEventId: string;
}

// Core (headless) — 5 async state properties.
// `error` is the raw failure: the `error` Event from EventSource, or the Error
// thrown by the EventSource constructor. SSE error events carry no structured
// fields, so the raw value is surfaced (nothing to normalize).
interface WcsSseCoreValues<T = unknown> {
  message: WcsSseMessage<T> | null;
  connected: boolean;
  loading: boolean;
  error: Event | Error | null;
  readyState: number;
}

// Shell (<wcs-sse>) — extends Core with trigger
interface WcsSseValues<T = unknown> extends WcsSseCoreValues<T> {
  trigger: boolean;
}

interface WcsSseInputs {
  url: string;
  withCredentials: boolean;
  events: string;
  raw: boolean;
  endData: string;
  autoReconnect: boolean;
  reconnectInterval: number;
  reconnectJitter: number;
  reconnectBackoff: number;
  maxReconnectInterval: number;
  maxReconnects: number;
  staleAfter: number;
  manual: boolean;
  trigger: boolean;
}

interface WcsSseCoreCommands {
  connect(url: string, options?: {
    withCredentials?: boolean;
    events?: string[];
    raw?: boolean;
    endData?: string;
    staleAfter?: number;
    autoReconnect?: boolean;
    reconnectInterval?: number;
    reconnectJitter?: number;
    reconnectBackoff?: number;
    maxReconnectInterval?: number;
    maxReconnects?: number;
    // The url a reopen opens, read at each attempt (default: `url`);
    // "" makes the attempt do nothing. <wcs-sse> passes its `url` then.
    reconnectUrl?: () => string;
  }): void;
  close(): void;
}

interface WcsSseCommands {
  connect(): void;
  close(): void;
}
```

## Configuration

```javascript
import { bootstrapSse } from "@wcstack/sse";

bootstrapSse({
  tagNames: {
    sse: "wcs-sse",
  },
});
```

`bootstrapSse()` throws on an option it does not have, on a value whose type differs from the option's default (`null`, or an array where an object is expected, included), and on a `tagNames` key it does not define or a tag name that is not a string. It checks every option before applying any, so nothing is applied when it throws. An option whose value is `undefined` is skipped.

## Design Notes

- **Since 4.8, the connect-time decision waits one microtask.** Whether to connect, and to which `url`, is decided one microtask after `connectedCallback` (and after a `url` change), with the inputs as they are then ([timing contract](../../docs/timing-and-firing-contract.md) §23). `@wcstack/router` puts a route's elements back on a parameter-only navigation before `@wcstack/state` writes the next route's inputs. `connect()` / `trigger` connect at once; `close()` in the same task cancels the pending connect. Since 4.26, the same decision closes the stream when the `url` it finds is empty.
- **Since 4.26, the element handles the page leaving** — closed on `beforeunload`, opened again when the document stays or comes back from the back/forward cache ([timing contract](../../docs/timing-and-firing-contract.md) §30, and [Reconnection](#reconnection) above).
- `message`, `connected`, `loading`, `error`, and `readyState` are **output state**
- `url`, `trigger` are **input / command surface**; `withCredentials`, `events`, `raw`, `endData`, `autoReconnect`, `reconnectInterval`, `reconnectJitter`, `reconnectBackoff`, `maxReconnectInterval`, `maxReconnects`, `staleAfter` are connection options, read when connecting
- `message` carries `{ event, data, lastEventId }` so named events share one bindable property — branch on `event` in state
- `trigger` is intentionally one-way: writing `true` connects, reset emits completion
- JSON payloads are auto-parsed on receive; use `raw` for literal text streams
- Reconnection after a drop is native. After an HTTP error the browser gives up, and since 4.9 `auto-reconnect` reopens the stream; `close()` stops both
- `manual` is useful when connection timing should be controlled explicitly
- `wcs-sse:error` is a **property-change notification** (wc-bindable model), not just a failure signal: it fires with `detail` = the error on failure, and again with `detail = null` when a connection establishes/recovers and the `error` property clears. Treat `error == null` as "no current error", not "no error ever happened"
- **`errorInfo` taxonomy**: an **additive** bindable output (`wcs-sse:error-info-changed`) that classifies the same failure surfaced on `error` into a serializable `WcsIoErrorInfo` with a stable `code` / `phase` / `recoverable`, without changing the `error` shape. A `connect()` with no `url` is `invalid-argument` (phase `start`, not recoverable). Every stream failure is `connection-error`, with `phase` / `recoverable` distinguishing the case: a `new EventSource()` construction failure is phase `start` / not recoverable (no `EventSource` exists, so the browser will not auto-reconnect); a transient drop while the browser is auto-reconnecting (`readyState` CONNECTING) is phase `execute` / **`recoverable: true` — the only recoverable path in SSE** (recovers without caller intervention); a permanent close (`readyState` CLOSED) is phase `execute` / not recoverable — with `auto-reconnect` too, which reopens it but does not change what the browser did. `errorInfo` transitions exactly when `error` does (cleared to `null` when the stream recovers). The shared `WcsIoErrorInfo` type and the `WCS_SSE_ERROR_CODE` constants are exported.

## Accessibility

**WCAG 2.2.2 Pause, Stop, Hide**: a live feed that keeps rewriting visible content needs a user-reachable pause. The parts are already on this tag — `close` stops the stream, `connect` resumes it — so the criterion costs one visible toggle wired to those commands. [`examples/state-sse-dashboard`](https://github.com/wcstack/wcstack/tree/main/examples/state-sse-dashboard) shows the shape, including the part worth copying: pausing must stop the *updates* without wiping the data the user paused to read.

## License

MIT
