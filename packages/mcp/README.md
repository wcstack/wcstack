# @wcstack/mcp

**What if the agent could run the page it just wrote?**

An AI agent writes a wcstack page and has no browser to try it in. It reads its own HTML again, decides it looks right, and hands it over — with a binding path misspelt, or a button wired to nothing.

`@wcstack/mcp` is an [MCP](https://modelcontextprotocol.io) server, `wcs-mcp`, that runs the page headlessly — under happy-dom, as [`@wcstack/testing`](../testing/README.md) does — and gives the agent eleven tools: open the page, look at its state, change it, click as a user would, go back, answer what the page requests, send over its open connections, and read what the page shows. What `@wcstack/state` prints about a wiring mistake comes back with the answer.

> **Research preview.** The package is private and not on npm. Run it from a checkout of the repository.

```
agent → page_open   { "file": "index.html" }
      ← { "page": "index.html", "location": "/",
          "state": { "data": { "count": 0 }, "methods": [ "increment()" ] },
          "undefinedElements": [], "scriptsNotRun": [], "missingScripts": [],
          "changed": {}, "requests": [],
          "console": [ { "level": "error",
                         "text": "… [wcs/binding-path-missing] Path \"cuont\" does not exist on the state tree. Did you mean \"count\"? … <p data-wcs=\"textContent: cuont\">" } ] }

agent → dom_fire     { "selector": "button", "type": "click" }
      ← { "defaultPrevented": false, "changed": { "written": { "count": 1 } }, "requests": [], "console": [] }

agent → dom_snapshot { "selector": "#count" }
      ← { "html": "<p id=\"count\" data-wcs=\"textContent: count\">1</p>", "changed": {}, "requests": [], "console": [] }
```

## Run it

```bash
cd packages/mcp
npm install
npm run build
```

Register the built bin with an MCP client. `--root` is the directory your pages are in; the server reads no file outside it.

```bash
# Claude Code
claude mcp add wcs-mcp -- node /path/to/wcstack/packages/mcp/dist/wcs-mcp.mjs --root /path/to/your/app
```

```json
{
  "mcpServers": {
    "wcs-mcp": {
      "command": "node",
      "args": ["/path/to/wcstack/packages/mcp/dist/wcs-mcp.mjs", "--root", "/path/to/your/app"]
    }
  }
}
```

```
wcs-mcp [--root <dir>] [page.html]

  --root <dir>   The directory pages are read from (default: the current directory).
  page.html      A page to open at the start. An agent opens one with page_open.
  -h, --help     Print the usage.
  -v, --version  Print the version.
```

It needs Node 20 or later, and speaks MCP over stdio under both protocol revisions, 2025-11-25 and 2026-07-28.

## Tools

| Tool | Arguments | Answer |
|---|---|---|
| `page_open` | `file`, `url?`, `fresh?`, `stored?` | Opens an HTML file in place of the page open, at an address (below). `{ page, location, state, undefinedElements, scriptsNotRun, missingScripts }` — the state as `state_describe` gives it (`null` for a page without a `<wcs-state>`, or while its state waits for the answer to a request), the custom elements nothing defines here, the scripts of the page that did not run, each with why, and the packages whose elements run here though no script of the page loads them |
| `page_go` | `steps` | Presses Back (`-1`) or Forward (`1`), within the page. `{ location, back, forward }` — the address it is at then, and how many entries are left either way |
| `page_wait` | `ms`, `through?` | Lets that much of the page's time pass at once (below). `{ passed, now }`, with `stopped` and `left` when something stopped it before |
| `state_describe` | — | `{ page, state }` — the state by its top-level keys. `data` (lists too) and `getters`: each with the value it has now, when its JSON is 200 characters or fewer. `rowGetters`: the path getters, which have a value per row (`items.*.subtotal`). `settable`: the getters with a setter. `methods`: as their heads are written (`add(name, price = 0)`). `notShown`: what a value is that is longer, or `undefined` (`"array(12)"`, `"getter, undefined"`). `errors`: what a getter threw. A part that would be empty is left out |
| `state_read` | `path`, `indexes?` | `{ value }`; a value that is not there is `{ value: null, undefined: true }` |
| `state_write` | `path`, `value`, `indexes?` | Assigns as the page's code would, waits for the page to follow, and answers `{ value }` read back |
| `state_call` | `method`, `args?` | Calls a method with positional arguments, waits for it (an async one too) and for the page. `{ result }`, or `{ result: null, undefined: true }` when it returned nothing; `{ pending: true }` when it has not returned (below) |
| `dom_snapshot` | `selector?` | `{ html }` — the elements the selector matches, or the whole body (its `<wcs-state>` and scripts left out, wherever they are in it). Form controls show what they hold now, and the elements of rows carry `data-wcs-bound` (below) |
| `dom_fire` | `selector`, `type`, `value?`, `checked?`, `dialog?`, `detail?` | Dispatches an event on the first match — `value` / `checked` are assigned first, as typing would. `{ defaultPrevented }`; for a click that submitted a form, `submit` or `invalid` (below). |
| `network_respond` | `id`, `status?`, `body?`, `headers?`, `fail?`, `shared?`, `user?`, `refuse?` | Answers a request the page made (below) and waits for the page to follow; one that opens a connection is open then. The last three are for the connection of a `$remote`. `{ answered }` |
| `network_send` | `id`, `data?`, `event?`, `lastEventId?`, `retry?`, `close?`, `reason?`, `fail?`, `shared?`, `user?`, `refuse?` | Sends over a connection of the page, or ends it (below), and waits for the page to follow. `{ sent }` or `{ ended }`, with its `id` |

A path is a key or a dot path under one. `*` stands for a list row, and `indexes` gives one row index per `*`: `state_read { "path": "items.*.name", "indexes": [1] }` reads the second row's name.

`state_call` and `dom_fire` reach the same method two ways. `state_call` calls it; `dom_fire` clicks the button that is bound to it, so it also checks the HTML's wiring. A method that reads its row through a `*` path (`this["items.*.name"]`) has a row only when an element of that row calls it: click that element.

A `click` is a user's click: it ticks a checkbox (which then fires `input` and `change`), picks a radio button, follows a link, submits the form of a submit button, and reaches the control of a label. A click on a disabled control, or inside one, is refused with an error. Every other event only runs its handlers — typing is an `input` with `value`, and a `submit` fired on a form runs the form's handler without a button. `defaultPrevented` tells whether a handler cancelled the event fired.

A click on a submit button answers for the submit it caused, which its own `defaultPrevented` does not:

```
agent → dom_fire { "selector": "#add", "type": "click" }
      ← { "defaultPrevented": false, "submit": { "defaultPrevented": true }, "changed": { … }, … }    // onsubmit#prevent ran

agent → dom_fire { "selector": "#join", "type": "click" }
      ← { "defaultPrevented": false,
          "invalid": [ { "element": "<input id=\"email\" type=\"email\" required>", "validity": ["valueMissing"] } ],
          "changed": {}, … }    // nothing was submitted
```

`invalid` lists the controls that refused the submit — a required one left empty, a value of the wrong type or pattern — with the `ValidityState` checks each fails, and `message` when the page set one (`setCustomValidity()`). A browser would point the user at the first and submit nothing; so does the host.

A snapshot is the markup with two things the markup alone would not say:

- **What a form control holds now.** A value typed or set by a binding is written as `value`, a box ticked as `checked`, an option picked as `selected` — and an attribute the control no longer agrees with is left out. A text area shows its text.
- **What the elements of a row show.** The rows a `for:` renders keep no `data-wcs`, and a `{{ }}` text leaves none. Such an element carries `data-wcs-bound`, from the binding ledger the engine keeps for DevTools: the property, the state path, and the row index of each `*` — `state_read`'s `path` and `indexes`. The comment a `for:` leaves where its template was names the list, so an empty list is found too: `<!--wcs-for: todos-->`, `<!--wcs-for: groups.*.items [0]-->`.

A row of [`examples/state-testing-todo`](../../examples/state-testing-todo/index.html) once its box is ticked, broken into lines here:

```html
<li class="done" data-wcs-bound="class.done: todos.*.done [1]"><label>
  <input type="checkbox" checked="" data-wcs-bound="checked: todos.*.done [1]">
  <span data-wcs-bound="textContent: todos.*.title [1]">Buy milk</span>
</label></li>
```

Both are written into the answer only: the page's DOM keeps its attributes, so a selector matches neither. Event handlers are not in the ledger, so `data-wcs-bound` does not list them. An element with a `data-wcs` of its own gets only what that leaves out (a `{{ }}` text inside it). An `if:` leaves a bare `<!--wcs-if-->`: the ledger carries no filters, and `if: shown|not` would read as `if: shown`.

### The agent is the server

A page in the host has no network. What it requests — a `<wcs-fetch>`, a `fetch()` in the state's code — waits in every answer's `requests` until `network_respond` answers it. Until then the agent looks at the page as a user on a slow connection sees it. [`examples/state-search`](../../examples/state-search/index.html), which asks for its catalog as it opens:

```
agent → page_open       { "file": "state-search/index.html" }
      ← { …, "requests": [ { "id": 1, "method": "GET", "url": "/api/search" } ], … }

agent → dom_snapshot    { "selector": ".spinner" }                                       // what shows while it loads
      ← { "html": "<div class=\"spinner\" aria-hidden=\"true\"></div>", … }

agent → network_respond { "id": 1, "body": [ { "id": 10, "name": "Desk Mat", "price": 2400 } ] }
      ← { "answered": 1, "changed": { "written": { "searchFetch.value": [ … ], … }, … }, "requests": [], … }
```

- `body` is any JSON value, sent as `application/json`; for another kind, pass a string and its `content-type` in `headers`. `status` is 200 unless given. `fail: true` fails the request as a missing connection does.
- A request shows its `headers` and `body` when it has them — a `FormData` as its entries.
- A request the page gives up — a newer search took its place, its element went — is listed once more, with `"aborted": true`. Answering the requests in another order than they came is how to try a late answer.
- A `GET` for a file under `--root` is answered with the file, as a static server would: `<wcs-state src="./state.json">`, `fetch("./items.json")`.
- A request that waits blocks no tool. A page whose `$connectedCallback` awaits a request is open, with its bindings up; a `state_call` whose method awaits one answers `{ "pending": true }`. Both go on once the request is answered. A method that waits for something else — a click on the page's own "Yes" — is answered the same way after 3 s at most. What such a method returns later is in a later answer: `"returned": [ { "method": "save", "result": "ok" } ]`.
- A debounce or a timer takes its time here too. What it does after an answer — the request a search sends once the typing stops — is in the next one, or in that of a `page_wait` (below).

A connection that stays open waits in `requests` too, marked `opens`: a `<wcs-sse>` or an `EventSource`, a `<wcs-ws>` or a `WebSocket`. `network_respond` opens it, or refuses it with a `status` or `fail`. Then `network_send` sends over it, as often as the server would:

```
agent → page_open       { "file": "state-sse-dashboard/index.html" }
      ← { …, "requests": [ { "id": 1, "method": "GET", "url": "/api/metrics?host=a", "opens": "EventSource", "headers": { "accept": "text/event-stream" } }, … ], … }

agent → network_respond { "id": 1 }                                                         // the page is connected
      ← { "answered": 1, "changed": { "written": { "sseLoading": false, "sseConnected": true }, "unwritten": { "leftStatusText": "connected" } }, … }

agent → network_send    { "id": 1, "event": "metric", "data": { "cpu": 10, "rps": 42 } }    // the event goes to who listens
      ← { "sent": 1, "changed": { "written": { "leftSamples": [ { "cpu": 10, "rps": 42 } ], "leftCount": 1 }, … }, … }

agent → network_send    { "id": 1, "fail": true }                                           // the line is lost
      ← { "ended": 1, "changed": { "written": { "sseConnected": false, "sseLoading": true }, "unwritten": { "leftStatusText": "connecting…" } }, … }
```

- `data` is sent as it is when it is a string, else as JSON. An `EventSource` also takes `event` (its name), `lastEventId` and `retry`.
- What the page sends over a `WebSocket` is in the answer's `received`: `[ { "id": 4, "data": { "type": "chat", "text": "hi" } } ]`, and `{ "id": 4, "closed": 1000 }` when it closes it.
- `close` ends the connection as the server does — `true`, or a `WebSocket`'s close code with a `reason` — and `fail` as a lost one. The page connects again as it would in a browser: an `EventSource` after 3 s (or `retry`), with the last event's id in its `last-event-id` header, a `<wcs-ws auto-reconnect>` after its `reconnect-interval`. That is a new request with a new id, in an answer after that.

### A page that shares its state (`$remote`)

A page with [`$remote`](../state/README.md#sharing-state-with-a-server-remote-wcstackstatehub) connects to its server over a `WebSocket`, by [`@wcstack/sync`](../sync/README.md)'s `installSync()` or the script of [`@wcstack/app-server`](https://github.com/wcstack/app-server). What is said on it is a protocol of its own, which the host speaks. The request names the shared paths under `remote`, and the agent says what the server has:

```
agent → page_open       { "file": "index.html" }
      ← { …, "requests": [ { "id": 1, "url": "ws://localhost/sync", "opens": "WebSocket", "remote": [ "title", "items" ], … } ], … }

agent → network_respond { "id": 1, "shared": { "title": "Groceries", "items": [ { "id": "a", "text": "milk", "done": false } ] }, "user": { "id": "ann" } }
      ← { "answered": 1, "changed": { "written": { "title": "Groceries", …, "sync": { "state": "live", … } } }, … }

agent → dom_fire        { "selector": "input[type=checkbox]", "type": "click" }             // the page changes something: it is taken
      ← { …, "received": [ { "id": 1, "data": { "push": [ [ "=", [ "items", [ "id", "a" ], "done" ], true ] ] } } ], … }

agent → network_send    { "id": 1, "shared": { "title": "Party" } }                         // somebody else wrote
agent → network_send    { "id": 1, "refuse": "Only the owner renames the list" }            // what the page does from now on is refused
```

- A path left out of `shared` has what the page starts with; `"shared": {}` is a server with nothing of its own. A list is given whole. Without `shared` at all the connection is opened as any other, and the agent speaks for the server itself. That is the way for a page with a transport of its own instead of `installSync()`.
- `refuse` lasts until `"refuse": null`. `"user"` may be sent later too: somebody's role changed.
- `fail: true` cuts the page off. It connects again by itself (`page_wait` lets that time pass), and comes back to the server it had: `network_respond { "id": 2 }` is enough, and `shared` beside it is what was written meanwhile. `"close": 4401` is a server where the user is signed out, `4403` one that refuses them.
- `$remoteCall` runs the method of the page's own state on what the server has, as the server would. Of a list in `windows` the page is given the rows in `shared`, whatever it asks for: its question is in `received`, and `network_send` gives others.
- **Your server's `access` is not asked here**: not its `shape`, not its `write` rules. A page that works here may be refused there. That is for the tests of the server.
- A page of an `@wcstack/app-server` app takes `/wcs-client.js` from the package installed for the app. It is opened as its file is: what the server fills in (`room="{board}"`, the drawn HTML) is not there.

### Time can be let pass

The page's clock goes as the real one does, and `page_wait` puts it forward: the timers that come due run in order, each with `Date` at its time. A debounce, a poll, a connection that is tried again, a token that expires, midnight — none has to be waited for:

```
agent → dom_fire  { "selector": "input[type=search]", "type": "input", "value": "desk" }
      ← { "defaultPrevented": false, "changed": { "written": { "query": "desk" }, … }, "requests": [], … }

agent → page_wait { "ms": 5000 }                                                          // the debounce is 300 ms
      ← { "passed": 298, "left": 4702, "stopped": "request", "now": "2026-12-17T21:04:05.123+09:00",
          …, "requests": [ { "id": 2, "method": "GET", "url": "/api/search?q=desk" } ], … }
```

- It stops where the page requests something, so that the answer can come in time, and says how much is `left`: answer, and call it again for that. A request an answer has listed before does not stop it again. `through: true` goes on through new ones too, as while the server is slow to answer.
- It also stops where the page asks for another page (`"leaves"`), and after about 3 s of real time when there is too much to run (`"limit"`).
- A page opened after that goes on from the same time, as on a reload; `now` in the answer of `page_open` says which. `fresh: true` starts at the real time again.
- `setTimeout`, `setInterval`, `Date` and `performance.now()` go by this clock, and so does an `EventSource` that waits to connect again. `requestAnimationFrame`, `AbortSignal.timeout()` and `Intl` without a date do not.
- All the timers on the way run, as on a page left open. A laptop that slept is another thing — there each timer that came due runs once on waking — and is not to be had here.

### The page has an address

`<wcs-router>` runs, over the window's history. A single-page app is one file shown at many addresses, so `page_open` takes the one to open it at:

```
agent → page_open { "file": "index.html", "url": "/account", "fresh": true }          // a first visit, to a page for members
      ← { "page": "index.html", "location": "/login?next=%2Faccount", …,              // where the route's guard sent it
          "history": ["replace /login?next=%2Faccount"] }

agent → dom_fire  { "selector": "a[href='/']", "type": "click" }
      ← { "defaultPrevented": false, "changed": { "written": { "routeName": "home", … }, … }, …, "location": "/",
          "history": ["push /"] }

agent → page_go   { "steps": -1 }
      ← { "location": "/login?next=%2Faccount", "back": 0, "forward": 1, …, "history": ["back /login?next=%2Faccount"] }
```

- Without `url`, a page with a `<base href>` is opened there, another at its file's path under `--root` — `shop/index.html` at `/shop/`. A `<base href>` is also taken for the page's own directory: the app in `shop/`, written to be served at `/`, finds its `/state.js` in `shop/`. A file that is not there is looked for under `--root`.
- An answer has `location` when the address is not what it was: the router took a link or a form over, the page's code moved it, a fragment. It has `leaves` when something asked for another page, and nothing took it over — a link, a form no handler cancelled, `location.href = …` — or for itself again, as a form without an `action` does when its `#prevent` is missing. A browser would load it; here the page stays, at its address, and `page_open` opens one.
- An answer has `history` when the page did something to its history, in the order it did: `push /items/2` is a new entry, `replace /login` another address for the one there was, `back /items` and `forward /items` lead to one there is. So a delete that pushes the list, and leaves the deleted page one step back, shows as `["push /items"]` where `["replace /items"]` was meant. Of several replacements in a row only the last is listed, and one that keeps the address is not. The last 20 are listed.
- `localStorage`, `sessionStorage` and the cookies keep what was stored from one `page_open` to the next, as on a reload. `fresh: true` empties them first. `stored` puts values in `localStorage` beside what is there: `{ "shop.session": { "token": "t" } }` opens the page as a member who logged in before. (A string is stored as it is, anything else as JSON.)
- A `<wcs-link>` is hidden and draws an `<a>` after itself: click that one (`a[href='/items/2']`). A click on the `<wcs-link>` is refused, with the `<a>` in the message.
- `confirm()`, `prompt()` and `alert()` are answered at once — OK, unless the call that brings them up (`dom_fire`, `state_call`, `state_write`, `network_respond`, `page_go`, `page_wait`) says `dialog: "dismiss"` — and listed in `console`: `confirm("Discard your changes?") → Cancel`.
- The page's `<title>` is there too: `dom_snapshot { "selector": "title" }`.
- A file opened again is told of by what differs: its `state` has the keys that are not as your last `page_open` or `state_describe` of it gave them, `gone` the ones it has no more, and `asBefore` says how many are left out. A long value that is another than it was is under `notShown`, by its type. `state_describe` gives them all.

One resource, `wcs-state://root`, is the open page and its state as JSON (`{ page, state }`). The server announces an update at every drain of the page and whenever another page is opened.

### Answers

Every tool answers with one JSON object, as text and as `structuredContent`.

- A failure is `{ "error": "…" }` with `isError`. The message says what to do next: `The state has no "cuont". Its keys: count, items, …`.
- `changed` says what changed in the state since the last answer, `{}` when nothing did: by path, with the value there now. `written` has each path something wrote — a write here, a binding, the page's code, a timer that ran since — with the indexes of its rows after it, as in `data-wcs-bound`. `unwritten` has each top-level key whose value is not what it was and that no path written already names: a getter that reads what was written, or a list the page changed in place, which no binding follows, nor a getter that reads it — the page needs a new array (a path getter, `items.*.subtotal`, has a value per row and is not compared: read it). The state is the page's own: what a component keeps in its shadow root is not listed. A value whose JSON is longer than 200 characters is in `notShown`, by its type, and what a getter threw in `errors`. A click whose `changed` is empty wrote nothing: it has no handler there, or one ran and left the state as it was. The value is the one there now: a path written and put back since — a router's `navigateUrl` — is listed with the value it started with. An answer lists 50 changes at most; `changedMore` says how many were left out.

  ```json
  "changed": { "written": { "todos.*.done [1]": true }, "unwritten": { "remaining": 1 } }
  ```
- `requests` lists the requests of the page that wait for an answer, oldest first, then those it gave up since the last answer — each `{ id, method, url }`, with `headers`, `body` (its first 2,000 characters), `opens` and `aborted` when there is something to say. Every answer has it, `[]` when nothing waits. 50 at most; `requestsMore` says how many were left out.
- `console` lists what the page printed since the last answer, each `{ level, text }` (`count` when it was printed several times in a row). Every answer has it, `[]` when the page printed nothing. `@wcstack/state` reports wiring mistakes there, so read it after `page_open`. An error is shown by its message and an element by its start tag.
- `received` lists what the page sent over its open connections since the last answer, and which it closed (above). An answer has it only then; it lists 50 at most, and `receivedMore` says how many were left out.
- `location`, `history` and `leaves` say where the page went, how, and where it asked to go (above). An answer has them only then.
- `stored` lists what changed in `localStorage` (and, marked `"session": true`, in `sessionStorage`) since the last answer: each key with the `value` there now, its `length` when it is longer than 200 characters, or `"removed": true`. An answer has it only then; it lists 50 at most, and `storedMore` says how many were left out. (A cookie is kept too, but not listed.) A page that wipes its saved session as it starts says so here: `"stored": [ { "key": "shop.session", "removed": true } ]`.
- `returned` lists the methods that returned since the last answer, of those a `state_call` had answered `pending`: each `{ method, result }`, with the result's `type` in its place when it is longer than 200 characters, or `error`. An answer has it only then.
- What a tool gives is refused over 100,000 characters, with a message asking for less — a deeper path, or a selector. `requests` and `console` have room for 30,000 more each, and say how much was left out.
- Answers are made one at a time, in the order the calls came, so each lists what its own call brought about.
- A value JSON cannot carry is named, not dropped: `"NaN"`, `"12n"`, `"[function]"`, `{ "[Map]": [...] }`, `{ "[Set]": [...] }`, `"[circular]"`, a DOM node as its tag (`"[div]"`).

## What runs, and what does not

- **`@wcstack/state`, `router`, `fetch`, `storage`, `debounce`, `timer`, `sse` and `websocket` run** — the real packages, at this package's version. So do `@wcstack/state/core` with the add-ons the page installs, and `@wcstack/sync/client`. (With `/core` come `diagnostics` and `devtools` here, whether or not the page installs them: what is wrong is said in words, and `changed` and `data-wcs-bound` are there.) The elements of another package — a `<wcs-upload>` — stay unknown elements and do nothing; `page_open` lists those as `undefinedElements`. The page's own elements are what its scripts define. An `<wcs-infinite-scroll>` is defined, but nothing scrolls here.
- **The page's scripts run as a browser runs them.** The page is read from its start, and a classic script runs where it is reached: one in the `<head>` before there is a `document.body`, one in the body before what comes after it. Deferred scripts and modules run at the end of the page, in its order; then come `DOMContentLoaded` and `load`. A script the page adds runs too, and `onclick="…"` in the markup. `window.App = …` and `App` are the same thing. What any of it throws is in `console`. The order is the one recorded from Chromium.
- **A page that comes too early fails here too.** Until `@wcstack/state` is loaded a `<wcs-state>` is a plain element: a classic script in the body finds no `createState()` or `setInitialState()` on it. Nor is its state there when the page's modules, `DOMContentLoaded` and `load` run — inline, or a `src`; one in `json=` is. (In a browser that is a race: a page with much to load may have it by `load`. Here the state is always the later one, so that code which counts on it fails.) An inline state also runs once more, as the module script of the page that it is: a request at its top level is made twice.
- **A page may ask for another address as it is loaded**: its language's, a login. The answer of `page_open` then begins with `leaves`, which says which, and `page_open` with that `url` opens it. (The rest of that answer is of the page as it was about to be left.)
- **What cannot run is listed** as `scriptsNotRun`, by its `src` or how its code begins, with why: it is on another site, there is no such file under the root, or it imports what is not to be had here — a package that is not installed beside the page, a `.jsx` or `.vue` file that needs a build. One that the page adds later is in `console`. The page gets the `error` event a browser without a connection would give it. Modules need Node 22.15 or later; on an older one they are listed too.
- **`@wcstack/…/auto` defines the elements that run here**, where the page loads it, and nothing for another package. Those that nothing on the page has defined by then are defined all the same, at the end of the page, and `missingScripts` lists the ones the page uses, `@wcstack/state` among them: in a browser they would do nothing. (An `import "@wcstack/state"` without the `/auto` defines nothing. Of a file whose server puts the scripts in, or a part of a page, the list says that too: it goes by the file.) Where a script of the page could not run here, it may be the one that defines them: then only those are listed whose package the page names nowhere.
- **Modules are found as in a browser**: `"./lib.js"` beside the file, `"/lib.js"` and the site's own URLs under the page's root, a name through the page's import map. `@wcstack/…` from a CDN is this package's own copy, whatever version the URL names; any other module from the network fails, and the error names it. An inline state or guard cannot `import` a relative module — in a browser neither; an inline script of the page can. `import.meta.url` is the address in the site, and the import map is held to what a browser takes: an address in it begins with `/`, `./` or `../`, and it comes before the module that needs it. Every `.js` is an ES module, whatever a `package.json` beside it says. What works here and in a browser only after a build — a package installed beside the page and imported by its name, a TypeScript file, a style sheet imported without `with { type: "css" }` — the `console` names. A module of Node's own is refused, and `process` is not there for the page's code. This needs Node 22.15 or later; on an older one, only files relative to a state in its own file are found.
- **Open the page again after an edit.** Each `page_open` starts in a thread of its own, with a new window and every module read anew; the page before is gone with all it left running. Only what the site stored stays, as in a browser. (What that page did after its last answer is not told any more, and what it stored in a call that never came back is lost.)
- **A page that does not come back is closed.** Code in an endless loop is given up after some seconds, with its thread; the answer says so, with what the page printed — its first 10 lines and its last 40 — and the next `page_open` works.
- **The page goes places as in a browser with the Navigation API**: a plain `<a href="/items/3">`, a form with `GET`, `history.pushState()` and Back all fire `navigate`, and the router takes over what is its own. The order of the events is the one recorded from Chromium, or from Firefox where that one keeps to the standard. `intercept({ precommitHandler })` is not done, which the `console` says, and `beforeunload` is not fired. A link with `download` saves nothing; the `console` says what it would have. So it does for a `mailto:` link, with which a browser stays on the page.
- **There is one window.** `window.open()` and a link or a form with `target="_blank"` open nothing, and the `console` says so.
- **A shadow root is looked into with `>>>`**: `dom_snapshot` shows what is in one for `"my-dial >>>"` (its styles left out), and `dom_fire` reaches `"my-dial >>> button"`. An element that has an open one begins with `<!--shadow root: "my-dial >>>"-->`. A closed one stays closed.
- **Of the properties no attribute reflects**, a snapshot has a form control's `value`, `checked` and `selected` (not `indeterminate`, say), and the value that an element of the page's own gives its form (`setFormValue()`): read the state for the others.
- **An element of the page's own in a form** goes with it and stops it when it is not valid, as `attachInternals()` says. It is not told of a `<fieldset disabled>`. `is="…"` makes none, and the `console` says so.
- **happy-dom is not a browser.** Layout, real event timing and painting are not reproduced — a `<canvas>` has no context —, nor are the other blind spots [`@wcstack/testing`](../testing/README.md#blind-spots) lists, but for a late `customElements.define`. Keep a real-browser test for what depends on them.

## Trust

The page's code is JavaScript, and it runs in a thread of the server's process with the server's rights — the same as running the page's tests. The thread keeps pages apart; it is no sandbox. Open pages you would run tests of. `page_open`, `<wcs-state src>` and a request answered with a file read none outside `--root`, nor through a link that leads out of it. But the page's code is not confined: it can read and write whatever the process can. Its `fetch()`, its `EventSource` and its `WebSocket` reach no network; a package it imports from beside the page has Node's own ways out.

Over stdio, stdout carries the protocol. Everything the page prints goes to stderr instead, and into the next answer's `console`.

## API

The bin is three functions, exported for a server of your own:

```ts
import { createPages, createMcpServer, run } from "@wcstack/mcp";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

const pages = createPages({ root: "./public" });
const { value, error, report } = await pages.open("index.html");
await pages.ask("write", "count", 5);
console.error((await pages.ask("snapshot", "#count")).value);

serveStdio(() => createMcpServer(pages));                   // the same pages behind every connection
```

| Export | Description |
|---|---|
| `createPages(options?)` | The pages, without MCP: `open(file, init?)`, and `ask(call, …args)` for `describe` / `read` / `write` / `call` / `snapshot` / `fire` / `go` / `respond` / `send` / `wait` (nothing but the report) / `contents` (all that is stored) / `tree`. Each resolves with a `value` or an `error`, and — but for `tree` — with a `report` of what happened on the page since the last one: `changes`, `requests`, `received`, `console`, `returned`, `stored`, `location`, `history`, `leaves`. Also `onChange`, `close`. Options: `root` (default: the current directory), `timeout` (ms a page may take to become ready, default 10000), `stderr` (where the page's console goes) |
| `createMcpServer(pages)` | An `McpServer` (`@modelcontextprotocol/server`) with the tools and the resource above |
| `run(argv, io)` | What `wcs-mcp` runs. Resolves with `{ pages, close() }`, or with an exit code when there is nothing to run (`--help`, a wrong argument) |

A page takes most of a second to load what it needs, so the thread for the next one is always made ready beforehand.

## How it reaches the state

`@wcstack/state` is not changed. The host reads, writes and calls through `<wcs-state>`'s own API — `createState()` and `$resolve`, as `@wcstack/testing`'s `state()` does — so a write here travels the path a write from the page's code travels. Changes are heard through the [DevTools Hook Protocol](../../docs/devtools-hook-protocol.md): the host attaches as a listener and announces every `state:update-batch`, whose addresses are the paths an answer's `changed` lists first; the getters after them come from comparing the top-level values with those at the last answer. While it is attached the engine keeps the DevTools' binding ledger, a cost a page under inspection can pay — and the host reads what it reports (`state:binding-added` / `state:binding-removed`) for a snapshot's `data-wcs-bound`.

## License

MIT
