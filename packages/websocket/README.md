# @wcstack/websocket

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/websocket` is a headless WebSocket component for the wcstack ecosystem.

It is not a visual UI widget.
It is an **I/O node** that connects WebSocket communication to reactive state.

With `@wcstack/state`, `<wcs-ws>` can be bound directly through path contracts:

- **input / command surface**: `url`, `trigger`, `send`
- **output state surface**: `message`, `connected`, `loading`, `error`, `errorInfo`, `readyState`, `closeInfo`

This means real-time communication can be expressed declaratively in HTML, without writing `new WebSocket()`, `onmessage`, or connection glue code in your UI layer.

`@wcstack/websocket` follows the [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md) (Core / Shell / Binding Contract) architecture:

- **Core** (`WebSocketCore`) handles connection, messaging, reconnection, and async state
- **Shell** (`<wcs-ws>`) connects that state to DOM attributes, lifecycle, and declarative commands
- **Binding Contract** (`static wcBindable`) declares observable `properties`, writable `inputs`, and callable `commands`

## Why this exists

Real-time features typically require imperative WebSocket management: connection lifecycle, reconnection logic, message parsing, error handling, and cleanup on disconnect.

`@wcstack/websocket` moves that logic into a reusable component and exposes the result as bindable state.

With `@wcstack/state`, the flow becomes:

1. state determines the `url` (or `trigger` fires)
2. `<wcs-ws>` opens the connection
3. incoming messages arrive as `message`, connection status as `connected`, `loading`, `error`
4. UI binds to those paths with `data-wcs`

This turns real-time communication into **state transitions**, not imperative event wiring.

## Install

```bash
npm install @wcstack/websocket
```

## Quick Start

### 1. Reactive WebSocket from state

When `<wcs-ws>` is connected to the DOM with a `url`, it automatically opens a WebSocket connection. JSON messages are automatically parsed.

```html
<script type="module" src="https://esm.run/@wcstack/websocket/auto"></script>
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

  <wcs-ws
    url="wss://example.com/ws"
    data-wcs="message: lastMessage; connected: isConnected; loading: isLoading">
  </wcs-ws>

  <p data-wcs="textContent: connectionLabel"></p>
  <pre data-wcs="textContent: lastMessageJson"></pre>
</wcs-state>
```

This is the default mode:

- set `url`
- receive `message`
- optionally bind `connected`, `loading`, `error`, and `readyState`

**Every message in a handler — give `url` from the state.** A `message:` binding reads the latest message, and a literal `url` is fine for it: the output seeds the state from what the element holds. A `$on` handler that sees every message (`eventToken.message: onMessage`) is another matter. An element started from a literal `url="wss://…"` connects before a `<wcs-state src>` file has loaded, and the messages it dispatches before `eventToken.` is attached — a server's greeting or snapshot — never reach the handler. Give the starting input from the state (`data-wcs="url: socketUrl; eventToken.message: onMessage"`), so the socket opens once the page is bound. Binding `message:` as a property too takes the last message the element holds; the ones before it are still lost. Since 4.33, `@wcstack/state`'s diagnostics add-on names an element that held such a message when the page was bound (`[wcs/event-before-binding]`), and `@wcstack/lint` warns under the same code about a literal `url` beside `eventToken.message` (not with `manual`, nor when `message` is bound as a property too). See [the timing contract](../../docs/timing-and-firing-contract.md) §31.

### 2. Sending messages from state

Use the `send` property to push data to the server. Setting `send` transmits the value immediately; objects are automatically JSON-stringified.

```html
<wcs-state>
  <script type="module">
    export default {
      chatInput: "",
      lastMessage: null,
      outgoing: null,

      get lastMessageJson() {
        return JSON.stringify(this.lastMessage, null, 2);
      },
      sendChat() {
        this.outgoing = { type: "chat", content: this.chatInput };
        this.chatInput = "";
      },
    };
  </script>

  <wcs-ws
    url="wss://example.com/ws"
    data-wcs="message: lastMessage; send: outgoing">
  </wcs-ws>

  <input data-wcs="value: chatInput" placeholder="Type a message">
  <button data-wcs="onclick: sendChat">Send</button>

  <pre data-wcs="textContent: lastMessageJson"></pre>
</wcs-state>
```

### 3. Manual connection with `trigger`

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
      openConnection() {
        this.shouldConnect = true;
      },
    };
  </script>

  <wcs-ws
    url="wss://example.com/ws"
    manual
    data-wcs="trigger: shouldConnect; message: lastMessage; connected: isConnected">
  </wcs-ws>

  <button data-wcs="onclick: openConnection">Connect</button>
  <p data-wcs="textContent: connectionLabel"></p>
</wcs-state>
```

`trigger` is a **one-way command surface**:

- writing `true` opens the connection
- it resets itself to `false` after the connection is initiated
- the reset emits `wcs-ws:trigger-changed`

```
external write:  false → true   No event (triggers connect)
auto-reset:      true  → false  Dispatches wcs-ws:trigger-changed
```

### 4. Auto-reconnect

```html
<wcs-ws
  url="wss://example.com/ws"
  auto-reconnect
  reconnect-interval="5000"
  max-reconnects="10"
  data-wcs="message: lastMessage; connected: isConnected; error: wsError">
</wcs-ws>
```

When the connection drops unexpectedly (a close code other than `1000`, or the ones `reconnect-on` names), `<wcs-ws>` automatically reconnects:

- waits `reconnect-interval` ms (default: 3000), varied at random by `reconnect-jitter`: since 5.0, ±50% by default, so connections a deploy or a proxy switching over dropped together do not all come back in the same instant. `reconnect-jitter="0"` waits exactly, as up to 4.x
- since 5.1 (not released yet), `reconnect-backoff="2"` waits twice as long before each further attempt (`3000`, `6000`, `12000`, …), up to `max-reconnect-interval` ms; without it the interval is fixed. See below
- retries up to `max-reconnects` times (default: Infinity)
- resets the retry count on successful reconnection

**An outage that lasts minutes.** With a fixed interval every open tab keeps knocking at the same pace until the server is back. Back off instead (since 5.1 (not released yet)):

```html
<wcs-ws auto-reconnect reconnect-interval="1000" reconnect-backoff="2" max-reconnect-interval="30000"
  url="wss://example.com/ws"></wcs-ws>
```

- The jitter is applied last, so connections that all reached the maximum still spread: `max-reconnect-interval="30000"` waits 15 to 45 seconds with the default jitter.
- A long wait would outlast the outage, so while it backs off the wait ends at once when the network comes back (the window's `online`) or the tab is shown again, and the next one starts from `reconnect-interval`. A fixed interval does not do this, as before.
- `max-reconnects` counts every attempt. When the connection opens, both the count and the wait start again.
- It is not the default: a page used by one person comes back sooner with a fixed interval.

**Which closes reconnect.** `reconnect-on="1006, 1012, 1013"` (since 5.1 (not released yet)) reconnects on the listed codes and no others — a server that closes with `4401` when the session expired is left closed, and `closeInfo` says so. `1000` can be listed. A connection `stale-after` gave up on reconnects whatever the list says.

**Why it closed.** Since 5.1 (not released yet), `closeInfo` holds how the last connection ended, as `{ code, reason, wasClean }`. A server that says why with a code — `4000`–`4999`, which an application defines, or `1008` for a policy — can be read by the page:

```html
<wcs-ws auto-reconnect data-wcs="url: socketUrl; connected: isConnected; closeInfo: lastClose"></wcs-ws>
<p data-wcs="hidden: sessionExpired|not">Your session has expired. Sign in again.</p>
<!-- get sessionExpired() { return this.lastClose?.code === 4401; } -->
<!-- get socketUrl() { return this.sessionExpired ? null : "wss://example.com/ws"; }  (stops auto-reconnect; after a sign-in, this.lastClose = null connects again) -->
```

- It is told before `connected` turns `false`, so a `$watch` on `connected` already reads the new `closeInfo`. The last value is kept when the next connection opens.
- The code is the `close` event's: `1006` for a connection that was lost or never opened, `1005` when the server closed without a code.
- A connection the element closed itself is told too: `close()`, a cleared `url`, a reconnect, removing the element and the back/forward cache as `1000` (`close(code, reason)` as what it was given), `stale-after` as `4000` and `"stale"`.
- `auto-reconnect` acts on a connection closed with anything but `1000`, or on the codes `reconnect-on` names.

**A connection that died without being closed** — a laptop's sleep, a NAT or a proxy that dropped it — is not noticed by the browser: the socket stays `OPEN`, `connected` stays `true`, and nothing arrives (`auto-reconnect` acts only on a close). Since 4.8, `stale-after="45000"` treats an open connection that received no message for that many milliseconds as lost, as if it had closed abnormally: the socket is let go, `connected` goes `false`, `error` says why (`errorInfo.recoverable` is `true`), and `auto-reconnect` reconnects. The server must send a message more often than that — a WebSocket ping frame is not seen by the page, so send an application-level ping. What else a page left open for hours goes through: [Pages that stay open](../../docs/long-lived-pages.md).

**The back/forward cache.** An open WebSocket keeps the page out of the browser's back/forward cache (Chromium: not restored, reason `websocket`). Since 4.8, `<wcs-ws>` closes its connection when the page may enter the cache (`pagehide` with `persisted`), publishing `connected: false` at once, and reconnects when the page comes back from it (`pageshow` with `persisted`) if it was connected — so the page is restored instead of reloaded. What arrived meanwhile is not replayed: resync from your own position on `connected`.

## State Surface vs Command Surface

`<wcs-ws>` exposes two different kinds of properties.

### Output state (bindable async state)

These properties represent the current connection state and are the main observable surface:

| Property | Type | Description |
|----------|------|-------------|
| `message` | `any` | Latest received message (JSON auto-parsed) |
| `connected` | `boolean` | `true` while WebSocket is open |
| `loading` | `boolean` | `true` while connecting |
| `error` | `WcsWsError \| Event \| null` | Connection or close error |
| `errorInfo` | `WcsIoErrorInfo \| null` | Serializable failure taxonomy (stable `code` / `phase` / `recoverable`), derived from `error`. Additive — the `error` shape is unchanged. |
| `readyState` | `number` | WebSocket readyState constant |
| `closeInfo` | `WcsWsCloseInfo \| null` | How the last connection ended (`{ code, reason, wasClean }`), `null` before one has. Since 5.1 (not released yet) |

### Input / command surface

These properties control connection and messaging from HTML, JS, or `@wcstack/state` bindings:

| Property | Type | Description |
|----------|------|-------------|
| `url` | `string` | WebSocket endpoint URL |
| `trigger` | `boolean` | One-way connection trigger |
| `send` | `any` | Set to transmit data (auto-stringifies objects). Before the socket is open it is refused: it goes to `error` (`invalid-state`), the message is lost, and the element warns `[wcs/command-not-ready]` (once until the socket opens again — since 4.8; before, once per element) |
| `manual` | `boolean` | Disables auto-connect on DOM attach |

**`null` and `undefined`.** The inputs backed by an attribute (`url`, `protocols`, `autoReconnect`, `reconnectInterval`, `reconnectJitter`, `reconnectBackoff`, `maxReconnectInterval`, `reconnectOn`, `maxReconnects`, `binaryType`, `staleAfter`, `manual` — see [Elements](#elements)) take `null` as "clear": the attribute is removed and the input falls back to its default. `undefined` means "no value supplied": the attribute goes back to what it was before the first write — the value written in the markup, or none. Neither is ever written as the string `"null"` / `"undefined"`. (`@wcstack/state` writes `undefined` after a value since 5.0, as React 19 does when a prop that had a value is removed; a direct assignment can too.) A `url` restored this way reconnects like any other `url` change. Since 4.26, a cleared `url` — `null`, `""`, the attribute removed, or `undefined` back to a markup without one — closes the connection, as `close()` does: an open socket is closed and its `close` event publishes `connected: false` and `readyState` `3`, a socket still connecting is let go with the end published at once, and a pending `auto-reconnect` is dropped. A getter that returns `null` when the user signs out closes the previous user's connection; up to 4.25 it stayed open and kept delivering, and you had to call `close()`. It closes a `manual` element's connection too (closing is not connecting). The decision is taken in the microtask ([timing contract](../../docs/timing-and-firing-contract.md) §23): a `url` that ends the task as the one the connection already has — cleared and written back, or changed and changed back — neither closes nor reconnects. `trigger` and `send` ignore both.

## CSS styling with `:state()`

`<wcs-ws>` reflects three boolean output states onto its
[`ElementInternals` `CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet),
so you can style it directly from CSS with the `:state()` pseudo-class — no
`data-wcs` binding or extra class toggling required.

| State | On when |
|-------|---------|
| `connected` | `wcs-ws:connected-changed` fires with `true` (cleared on `false`) |
| `loading` | `wcs-ws:loading-changed` fires with `true` (cleared on `false`) |
| `error` | `wcs-ws:error` fires with a non-`null` detail (cleared on `null`) |

```css
wcs-ws:state(connected) ~ .indicator { color: green; }
wcs-ws:state(loading) ~ .indicator   { color: orange; }

form:has(wcs-ws:state(error)) .banner { display: block; }
```

Unlike attributes or classes, `:state()` cannot be written from outside the
element, so there is no risk of confusing this output state with an input.

**Browser support** (`:state(x)` syntax): Chrome/Edge 125+, Safari 17.4+,
Firefox 126+. In older browsers the states are simply never set — `:state()`
selectors never match, but `<wcs-ws>` itself keeps working normally
(graceful degradation, never-throw).

**SSR**: `:state()` cannot be serialized into HTML, so server-rendered markup
never carries these states on first paint (`@wcstack/server` is unaffected).
If you need to style the pre-hydration gap, pair your rule with
`wcs-ws:not(:defined)` instead.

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
  <wcs-ws url="wss://example.com/socket" debug-states></wcs-ws>
  ```

**Write your CSS against `:state()`, not `data-wcs-state-*`.** The mirrored
attributes exist purely to make state changes visible while debugging with
DevTools open; they are not a supported styling hook.

## Architecture

`@wcstack/websocket` follows the CSBC architecture.

### Core: `WebSocketCore`

`WebSocketCore` is a pure `EventTarget` class.
It contains:

- WebSocket connection management
- automatic reconnection logic
- JSON message parsing
- async state transitions
- `wc-bindable-protocol` declaration for observable state and callable commands

It can run headlessly in any runtime that supports `EventTarget` and `WebSocket`.

### Shell: `<wcs-ws>`

`<wcs-ws>` is a thin `HTMLElement` wrapper around `WebSocketCore`.
It adds:

- attribute / property mapping
- DOM lifecycle integration
- declarative helpers: `trigger`, `send`
- `wc-bindable-protocol` inputs for DOM-facing configuration and command properties

This split keeps the connection logic portable while allowing DOM-based binding systems such as `@wcstack/state` to interact with it naturally.

### Target injection

The Core dispatches events directly on the Shell via **target injection**, so no event re-dispatch is needed.

## Headless Usage (Core only)

`WebSocketCore` can be used standalone without the DOM. Since it declares `static wcBindable`, you can use `@wc-bindable/core`'s `bind()` to subscribe to its state:

```typescript
import { WebSocketCore } from "@wcstack/websocket";
import { bind } from "@wc-bindable/core";

const core = new WebSocketCore();

const unbind = bind(core, (name, value) => {
  console.log(`${name}:`, value);
});

core.connect("wss://example.com/ws", {
  autoReconnect: true,
  reconnectInterval: 5000,
});

// Send a message
core.send(JSON.stringify({ type: "ping" }));

// Clean up
core.close();
unbind();
```

This works in Node.js, Deno, Cloudflare Workers — anywhere `EventTarget` and `WebSocket` are available.

The structural Core surface is normative across wcstack IO nodes ([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.md)); to bind it into signals with no element at all, see [@wcstack/signals — Binding a Core directly](../signals/README.md#binding-a-core-directly-no-element).

## URL Observation

By default, `<wcs-ws>` automatically opens a connection when:

1. it is connected to the DOM and `url` is set
2. the `url` attribute changes while connected to the DOM

Each of these opens exactly one connection. Writing the same `url` again (as an attribute or a property) is not a change and does not reconnect; call `connect()` to reconnect to the same URL. When the element is upgraded with a `url` already in the markup, the connection is opened once, when it is connected.

Set the `manual` attribute to disable auto-connect and control the connection explicitly via `connect()` or `trigger`.

## Programmatic Usage

```javascript
const wsEl = document.querySelector("wcs-ws");

// Connect manually
wsEl.connect();

// Send data
wsEl.sendMessage(JSON.stringify({ type: "chat", content: "hello" }));

console.log(wsEl.message);    // latest message
console.log(wsEl.connected);  // boolean
console.log(wsEl.loading);    // boolean
console.log(wsEl.error);      // error info or null
console.log(wsEl.readyState); // WebSocket readyState

// Close
wsEl.close();
```

## Optional DOM Triggering

If `autoTrigger` is enabled (default), clicking an element with `data-wstarget` triggers the corresponding `<wcs-ws>` element:

```html
<button data-wstarget="my-ws">Connect</button>
<wcs-ws id="my-ws" url="wss://example.com/ws" manual></wcs-ws>
```

Event delegation is used — works with dynamically added elements. The `closest()` API handles nested elements (e.g., icon inside a button).

If the target id does not match any element, or the matched element is not a `<wcs-ws>`, the click is silently ignored.

This is a convenience feature.
In wcstack applications, **state-driven triggering via `trigger`** is usually the primary pattern.

## Elements

### `<wcs-ws>`

| Attribute | Type | Default | Description |
|-----------|------|---------|-------------|
| `url` | `string` | — | WebSocket endpoint URL |
| `protocols` | `string` | — | Comma-separated subprotocol list |
| `manual` | `boolean` | `false` | Disable auto-connect |
| `auto-reconnect` | `boolean` | `false` | Enable automatic reconnection |
| `reconnect-interval` | `number` | `3000` | Reconnection delay in ms |
| `reconnect-jitter` | `number` | `0.5` | The share of `reconnect-interval` the delay varies by at random, from `0` (exact) to `1`. Since 5.0; 4.x waited exactly |
| `reconnect-backoff` | `number` | `1` | What each further delay is multiplied by while the connection stays lost, `1` or more (`1`: a fixed interval). Since 5.1 (not released yet) |
| `max-reconnect-interval` | `number` | — | The longest delay in ms, before the jitter. Since 5.1 (not released yet) |
| `reconnect-on` | `string` | — | The close codes that reconnect: codes and ranges, e.g. `1006, 1012, 4000-4099`. Default: every code but `1000`. Since 5.1 (not released yet) |
| `max-reconnects` | `number` | `Infinity` | Maximum reconnection attempts |
| `binary-type` | `"blob" \| "arraybuffer"` | `blob` | How incoming binary frames are surfaced on `message`. Any value other than `arraybuffer` normalizes to `blob` |
| `stale-after` | `number` | `0` | Treat an open connection that received no message for this many milliseconds as lost (`0`: never). Read when connecting. Since 4.8 |

| Property | Type | Description |
|----------|------|-------------|
| `message` | `any` | Latest received message (JSON auto-parsed) |
| `connected` | `boolean` | `true` while WebSocket is open |
| `loading` | `boolean` | `true` while connecting |
| `error` | `WcsWsError \| Event \| null` | Error info |
| `errorInfo` | `WcsIoErrorInfo \| null` | Failure taxonomy (`code` / `phase` / `recoverable`), derived from `error` |
| `readyState` | `number` | WebSocket readyState constant |
| `closeInfo` | `WcsWsCloseInfo \| null` | How the last connection ended (`{ code, reason, wasClean }`), `null` before one has. Since 5.1 (not released yet) |
| `binaryType` | `"blob" \| "arraybuffer"` | Binary frame representation (backs the `binary-type` attribute; default `blob`) |
| `staleAfter` | `number` | Milliseconds without a message after which an open connection is treated as lost (backs the `stale-after` attribute; `0`: never). Since 4.8 |
| `trigger` | `boolean` | Set to `true` to open connection |
| `send` | `any` | Set to transmit data |

| Method | Description |
|--------|-------------|
| `connect()` | Open the WebSocket connection |
| `sendMessage(data)` | Send data over the connection |
| `close(code?, reason?)` | Close the connection. Since 4.25, anything that is not a number in `code`'s place is ignored, and `reason` with it — the event an `on…: $command.x` binding emits first: a "Disconnect" button wired straight to the token closes the connection (the event reached `WebSocket.close()`, which threw, and the socket stayed open) |

Since 5.0 the declaration says what `sendMessage` (and `WebSocketCore`'s `send`) requires: `requires: ["connected"]` — wc-bindable's hint, a declaration for tooling. A binder still makes the call, and a message sent before the socket is open is refused as before (`[wcs/command-not-ready]`).

## wc-bindable-protocol

Both `WebSocketCore` and `<wcs-ws>` declare a `wc-bindable-protocol` contract, making them interoperable with any framework, adapter, remote proxy, or tooling layer that understands the protocol.

The current contract has three independent surfaces:

- `properties`: observable outputs consumed by `bind()` and framework adapters
- `inputs`: writable interface metadata for DOM configuration and command-like properties
- `commands`: callable methods for tools and remote-capable consumers

### Core (`WebSocketCore`)

`WebSocketCore` declares the bindable async state that any runtime can subscribe to:

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "message",    event: "wcs-ws:message" },
    { name: "connected",  event: "wcs-ws:connected-changed" },
    { name: "loading",    event: "wcs-ws:loading-changed" },
    { name: "error",      event: "wcs-ws:error" },
    { name: "errorInfo",  event: "wcs-ws:error-info-changed" },
    { name: "readyState", event: "wcs-ws:readystate-changed" },
    { name: "closeInfo",  event: "wcs-ws:close-info-changed" },
  ],
  commands: [
    { name: "connect" },
    { name: "send" },
    { name: "close" },
  ],
};
```

Headless consumers call `core.connect(url)` directly — no `trigger` needed. The Core does not declare `inputs` because it does not expose settable `url` / option properties; those values are provided through the `connect()` command.

### Shell (`<wcs-ws>`)

The Shell extends the Core declaration with DOM-facing inputs, command properties, and HTMLElement methods so binding systems can control the connection declaratively:

```typescript
static wcBindable = {
  ...WebSocketCore.wcBindable,
  properties: [
    ...WebSocketCore.wcBindable.properties,
    { name: "trigger", event: "wcs-ws:trigger-changed" },
    { name: "send",    event: "wcs-ws:send-changed" },
  ],
  inputs: [
    { name: "url", attribute: "url" },
    { name: "protocols", attribute: "protocols" },
    { name: "autoReconnect", attribute: "auto-reconnect" },
    { name: "reconnectInterval", attribute: "reconnect-interval" },
    { name: "reconnectJitter", attribute: "reconnect-jitter" },
    { name: "reconnectBackoff", attribute: "reconnect-backoff" },
    { name: "maxReconnectInterval", attribute: "max-reconnect-interval" },
    { name: "reconnectOn", attribute: "reconnect-on" },
    { name: "maxReconnects", attribute: "max-reconnects" },
    { name: "binaryType", attribute: "binary-type" },
    { name: "manual", attribute: "manual" },
    { name: "trigger" },
    { name: "send" },
  ],
  commands: [
    { name: "connect" },
    { name: "sendMessage" },
    { name: "close" },
  ],
};
```

## TypeScript Types

```typescript
import type {
  WcsWsError, WcsWsCloseInfo, WcsWsCoreValues, WcsWsValues,
  WcsWsInputs, WcsWsCoreCommands, WcsWsCommands
} from "@wcstack/websocket";
```

```typescript
// WebSocket error
interface WcsWsError {
  code?: number;
  reason?: string;
  message?: string;
}

// How the last connection ended
interface WcsWsCloseInfo {
  code: number;
  reason: string;
  wasClean: boolean;
}

// Core (headless) — 5 async state properties
// T defaults to unknown; pass a type argument for typed `message`
interface WcsWsCoreValues<T = unknown> {
  message: T;
  connected: boolean;
  loading: boolean;
  error: WcsWsError | Event | null;
  readyState: number;
  closeInfo: WcsWsCloseInfo | null;
}

// Shell (<wcs-ws>) — extends Core with trigger and send
interface WcsWsValues<T = unknown> extends WcsWsCoreValues<T> {
  trigger: boolean;
  send: unknown;
}

interface WcsWsInputs {
  url: string;
  protocols: string;
  autoReconnect: boolean;
  reconnectInterval: number;
  reconnectJitter: number;
  reconnectBackoff: number;
  maxReconnectInterval: number;
  reconnectOn: string;
  maxReconnects: number;
  binaryType: BinaryType; // "blob" | "arraybuffer"
  manual: boolean;
  trigger: boolean;
  send: unknown;
}

interface WcsWsCoreCommands {
  connect(url: string, options?: {
    protocols?: string | string[];
    autoReconnect?: boolean;
    reconnectInterval?: number;
    reconnectJitter?: number;
    reconnectBackoff?: number;
    maxReconnectInterval?: number;
    reconnectOn?: string;
    maxReconnects?: number;
    binaryType?: BinaryType;
  }): void;
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

interface WcsWsCommands {
  connect(): void;
  sendMessage(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}
```

## Why this works well with `@wcstack/state`

`@wcstack/state` uses path strings as the only contract between UI and state.
`<wcs-ws>` fits this model naturally:

- state determines the `url` or fires `trigger`
- `<wcs-ws>` opens and manages the connection
- incoming data arrives as `message`; status as `connected`, `loading`, `error`
- UI binds to those paths without writing WebSocket glue code
- outgoing data flows via the `send` property

This makes real-time communication look like ordinary state updates.

## Framework Integration

Since `<wcs-ws>` exposes a CSBC `wc-bindable-protocol` contract, it works with any framework through thin adapters from `@wc-bindable/*`.

### React

```tsx
import { useWcBindable } from "@wc-bindable/react";
import type { WcsWsValues } from "@wcstack/websocket";

interface ChatMessage { type: string; content: string; }

function Chat() {
  const [ref, { message, connected, loading }] =
    useWcBindable<HTMLElement, WcsWsValues<ChatMessage>>();

  return (
    <>
      <wcs-ws ref={ref} url="wss://example.com/ws" auto-reconnect />
      {loading && <p>Connecting...</p>}
      {connected && <p>Connected</p>}
      {message && <pre>{JSON.stringify(message)}</pre>}
    </>
  );
}
```

### Vue

```vue
<script setup lang="ts">
import { useWcBindable } from "@wc-bindable/vue";
import type { WcsWsValues } from "@wcstack/websocket";

interface ChatMessage { type: string; content: string; }

const { ref: socket, values } = useWcBindable<HTMLElement, WcsWsValues<ChatMessage>>();
</script>

<template>
  <wcs-ws ref="socket" url="wss://example.com/ws" auto-reconnect />
  <p v-if="values.loading">Connecting...</p>
  <p v-else-if="values.connected">Connected</p>
  <pre v-if="values.message">{{ values.message }}</pre>
</template>
```

Name the template ref statically (`ref="socket"`): in `<script setup>` a `:ref="…"` binding gets the ref unwrapped, `null`, and the adapter never binds.

### Svelte

```svelte
<script>
import { wcBindable } from "@wc-bindable/svelte";

let message = $state(null);
let connected = $state(false);
</script>

<wcs-ws url="wss://example.com/ws" auto-reconnect
  use:wcBindable={{ onUpdate: (name, v) => {
    if (name === "message") message = v;
    if (name === "connected") connected = v;
  }}} />

<p>{connected ? "Connected" : "Disconnected"}</p>
{#if message}
  <pre>{JSON.stringify(message)}</pre>
{/if}
```

### Solid

```tsx
import { createWcBindable } from "@wc-bindable/solid";
import type { WcsWsValues } from "@wcstack/websocket";

interface ChatMessage { type: string; content: string; }

function Chat() {
  const [values, directive] = createWcBindable<WcsWsValues<ChatMessage>>();

  return (
    <>
      <wcs-ws ref={directive} url="wss://example.com/ws" auto-reconnect />
      <Show when={values.connected} fallback={<p>Disconnected</p>}>
        <p>Connected</p>
      </Show>
      <Show when={values.message}>
        <pre>{JSON.stringify(values.message)}</pre>
      </Show>
    </>
  );
}
```

### Vanilla — `bind()` directly

```javascript
import { bind } from "@wc-bindable/core";

const wsEl = document.querySelector("wcs-ws");

bind(wsEl, (name, value) => {
  console.log(`${name} changed:`, value);
});
```

## Configuration

```javascript
import { bootstrapWebSocket } from "@wcstack/websocket";

bootstrapWebSocket({
  autoTrigger: true,
  triggerAttribute: "data-wstarget",
  tagNames: {
    ws: "wcs-ws",
  },
});
```

`bootstrapWebSocket()` throws on an option it does not have, on a value whose type differs from the option's default (`null`, or an array where an object is expected, included), and on a `tagNames` key it does not define or a tag name that is not a string. It checks every option before applying any, so nothing is applied when it throws. An option whose value is `undefined` is skipped.

## Design Notes

- **Since 4.8, the connect-time decision waits one microtask.** Whether to connect, and to which `url`, is decided one microtask after `connectedCallback` (and after a `url` change), with the inputs as they are then ([timing contract](../../docs/timing-and-firing-contract.md) §23). `@wcstack/router` puts a route's elements back on a parameter-only navigation before `@wcstack/state` writes the next route's inputs: connecting at once opened the previous route's socket and closed it again. `connect()` / `trigger` connect at once; `close()` in the same task cancels the pending connect. Since 4.26, the same decision closes the connection when the `url` it finds is empty, and leaves an open (or opening) connection alone when the `url` is the one it has.
- **Since 4.11, a socket still connecting is closed once it opens:** removing `<wcs-ws>` (leaving a route, closing an `if:` branch), a `url` change or `close()` while the handshake is in progress publishes the end at once (`connected: false`, `loading: false`, `readyState` `3`), lets the socket go — nothing from it reaches the element any more — and closes it when it opens (or drops it if it fails), so Chromium no longer warns "WebSocket is closed before the connection is established."; only the back/forward cache path (`pagehide`) still closes it at once, since a socket in use keeps the page out of the cache.
- `message`, `connected`, `loading`, `error`, and `readyState` are **output state**
- `url`, `trigger`, and `send` are **input / command surface**
- `trigger` is intentionally one-way: writing `true` connects, reset emits completion
- `send` transmits immediately and resets to `null` — set it each time you want to send
- JSON messages are automatically parsed on receive; objects are auto-stringified on send
- `manual` is useful when connection timing should be controlled explicitly
- Auto-reconnect only fires on abnormal close (code other than 1000), unless `reconnect-on` names the codes
- **`errorInfo` taxonomy**: an **additive** bindable output (`wcs-ws:error-info-changed`) that classifies the same failure surfaced on `error` into a serializable `WcsIoErrorInfo` with a stable `code` / `phase` / `recoverable`, without changing the `error` shape. A `connect()` with no `url` is `invalid-argument` (phase `start`, not recoverable); a `send()` before the socket is open is `invalid-state` (phase `execute`, not recoverable — connect first); a `new WebSocket()` construction exception or the platform `error` Event is `connection-error` (phase `execute`, **`recoverable: true`** — connection errors are usually transient and a reconnect can recover). `errorInfo` transitions exactly when `error` does (cleared to `null` alongside it). The shared `WcsIoErrorInfo` type and the `WCS_WEBSOCKET_ERROR_CODE` constants are exported.

## Accessibility

**WCAG 2.2.2 Pause, Stop, Hide**: a live feed that keeps rewriting visible content needs a user-reachable pause. The parts are already on this tag — `close` stops the stream, `connect` resumes it — so the criterion costs one visible toggle wired to those commands. When pausing, stop the *updates* without wiping what the user paused to read. For an appending message log, `role="log"` on the container (as in [`examples/websocket-chat`](https://github.com/wcstack/wcstack/tree/main/examples/websocket-chat)) lets screen readers announce new messages politely.

## License

MIT
