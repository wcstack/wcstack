# @wcstack/mcp

**What if the agent could run the page it just wrote?**

An AI agent writes a wcstack page and has no browser to try it in. It reads its own HTML again, decides it looks right, and hands it over — with a binding path misspelt, or a button wired to nothing.

`@wcstack/mcp` is an [MCP](https://modelcontextprotocol.io) server, `wcs-mcp`, that runs the page headlessly — under happy-dom, as [`@wcstack/testing`](../testing/README.md) does — and gives the agent seven tools: open the page, look at its state, change it, click as a user would, and read what the page shows. What `@wcstack/state` prints about a wiring mistake comes back with the answer.

> **Research preview.** The package is private and not on npm: it lives on the `research/mcp` branch. Run it from a checkout.

```
agent → page_open   { "file": "index.html" }
      ← { "page": "index.html",
          "state": [ { "key": "count", "kind": "data", "type": "number", "value": 0 },
                     { "key": "increment", "kind": "method", "signature": "increment()" } ],
          "undefinedElements": [],
          "changed": [],
          "console": [ { "level": "error",
                         "text": "… [wcs/binding-path-missing] Path \"cuont\" does not exist on the state tree. Did you mean \"count\"? … <p data-wcs=\"textContent: cuont\">" } ] }

agent → dom_fire     { "selector": "button", "type": "click" }
      ← { "defaultPrevented": false, "changed": [ { "path": "count", "value": 1 } ], "console": [] }

agent → dom_snapshot { "selector": "#count" }
      ← { "html": "<p id=\"count\" data-wcs=\"textContent: count\">1</p>", "changed": [], "console": [] }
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
| `page_open` | `file` | Opens an HTML file in place of the page open. `{ page, state, undefinedElements }` — the state's keys as `state_describe` gives them (`null` for a page without a `<wcs-state>`), and the custom elements nothing defines here |
| `state_describe` | — | `{ page, keys }` — each top-level key with its `kind`: `data` / `list`, `getter` (a path getter's key is its path, `items.*.subtotal`; `settable` when it has a setter), `method` (with its `signature`). Data, lists and getters other than path getters also carry the `type` of the value now, and the `value` itself when its JSON is 200 characters or fewer; a getter that throws carries `error` |
| `state_read` | `path`, `indexes?` | `{ value }`; a value that is not there is `{ value: null, undefined: true }` |
| `state_write` | `path`, `value`, `indexes?` | Assigns as the page's code would, waits for the page to follow, and answers `{ value }` read back |
| `state_call` | `method`, `args?` | Calls a method with positional arguments, waits for it (an async one too) and for the page. `{ result }`, or `{ result: null, undefined: true }` when it returned nothing |
| `dom_snapshot` | `selector?` | `{ html }` — the elements the selector matches, or the whole body (its `<wcs-state>` and scripts left out, wherever they are in it). Form controls show what they hold now, and the elements of rows carry `data-wcs-bound` (below) |
| `dom_fire` | `selector`, `type`, `value?`, `checked?`, `detail?` | Dispatches an event on the first match — `value` / `checked` are assigned first, as typing would. `{ defaultPrevented }`; for a click that submitted a form, `submit` or `invalid` (below); `location` when the event moved the page's address |

A path is a key or a dot path under one. `*` stands for a list row, and `indexes` gives one row index per `*`: `state_read { "path": "items.*.name", "indexes": [1] }` reads the second row's name.

`state_call` and `dom_fire` reach the same method two ways. `state_call` calls it; `dom_fire` clicks the button that is bound to it, so it also checks the HTML's wiring.

A `click` is a user's click: it ticks a checkbox (which then fires `input` and `change`), picks a radio button, submits the form of a submit button, and reaches the control of a label. A disabled control refuses it, with an error. Every other event only runs its handlers — typing is an `input` with `value`, and a `submit` fired on a form runs the form's handler without a button. `defaultPrevented` tells whether a handler cancelled the event fired.

A click on a submit button answers for the submit it caused, which its own `defaultPrevented` does not:

```
agent → dom_fire { "selector": "#add", "type": "click" }
      ← { "defaultPrevented": false, "submit": { "defaultPrevented": true }, "changed": [ … ], "console": [] }    // onsubmit#prevent ran

agent → dom_fire { "selector": "#join", "type": "click" }
      ← { "defaultPrevented": false,
          "invalid": [ { "element": "<input id=\"email\" type=\"email\" required>", "validity": ["valueMissing"] } ],
          "changed": [], "console": [] }                                                          // nothing was submitted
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

One resource, `wcs-state://root`, is the open page and its state as JSON (`{ page, state }`). The server announces an update at every drain of the page and whenever another page is opened.

### Answers

Every tool answers with one JSON object, as text and as `structuredContent`.

- A failure is `{ "error": "…" }` with `isError`. The message says what to do next: `The state has no "cuont". Its keys: count, items, …`.
- `changed` lists what changed in the state since the last answer, `[]` when nothing did. First each path written — by a write here, a binding, the page's code, a timer that ran since — with the `indexes` of its rows; then, marked `"written": false`, each top-level key whose value is not what it was and that no path written already names: a getter that reads what was written, or a list the page changed in place, which no binding follows — the page needs a new array (a path getter, `items.*.subtotal`, has a value per row and is not compared: read it). Each comes with its `value` when its JSON is 200 characters or fewer, else its `type` (`error` for a getter that throws). A click whose `changed` is empty reached nothing that writes the state. An answer lists 50 changes at most; `changedMore` says how many were left out.

  ```json
  "changed": [ { "path": "todos.*.done", "indexes": [1], "value": true }, { "path": "remaining", "value": 1, "written": false } ]
  ```
- `console` lists what the page printed since the last answer, each `{ level, text }` (`count` when it was printed several times in a row). Every answer has it, `[]` when the page printed nothing. `@wcstack/state` reports wiring mistakes there, so read it after `page_open`. An error is shown by its message and an element by its start tag.
- An answer over 100,000 characters is refused with a message asking for less — a deeper path, or a selector.
- A value JSON cannot carry is named, not dropped: `"NaN"`, `"12n"`, `"[function]"`, `{ "[Map]": [...] }`, `{ "[Set]": [...] }`, `"[circular]"`, a DOM node as its tag (`"[div]"`).

## What runs, and what does not

- **Only `@wcstack/state` runs.** The host registers `<wcs-state>` and nothing else: a `<wcs-fetch>`, a `<wcs-router>` or the page's own custom element stays an unknown element and does nothing. `page_open` lists them as `undefinedElements`.
- **The page's scripts do not run** — the CDN one-liners in `<head>`, or an inline `<script>` beside the markup. The state's own script does: `<wcs-state src="./state.js">`, `json=`, or an inline `<script type="module">` inside `<wcs-state>`.
- **An inline state cannot `import` a relative module** (Node evaluates it from a `data:` URL, which has no base). Keep such a state in its own file.
- **Open the page again after an edit.** The state file is read anew at every `page_open`, and so are the modules it imports — on Node 22.15 or later. On an older Node the imported modules stay the first copy: restart the server after editing one.
- **The server stays on the page it opened.** A link, or a form no handler cancelled, asks for another page: the page's address moves, `dom_fire` answers with it as `location`, and nothing is loaded — `page_open` opens another page. A link or a form with `target="_blank"` does nothing.
- **Shadow roots are not in a snapshot**, and of the properties no attribute reflects, only a form control's `value`, `checked` and `selected` are (not `indeterminate`, say): read the state for the others.
- **happy-dom is not a browser.** Layout, real event timing and a late `customElements.define` are not reproduced — the blind spots [`@wcstack/testing`](../testing/README.md#blind-spots) lists. Keep a real-browser test for what depends on them.

## Trust

The page's state is JavaScript, and it runs in the server's process with the server's rights — the same as running the page's tests. Open pages you would run tests of. `page_open` and `<wcs-state src>` read no file outside `--root`, but the state's code is not confined: it can read and write whatever the process can.

Over stdio, stdout carries the protocol. Everything the page prints goes to stderr instead, and into the next answer's `console`.

## API

The bin is three functions, exported for a host of your own:

```ts
import { createPageHost, createMcpServer, run } from "@wcstack/mcp";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

const host = await createPageHost({ root: "./public" });   // one per process
const opened = await host.open("index.html");
await host.write("count", 5);
console.error(host.snapshot("#count"));

serveStdio(() => createMcpServer(host));                    // the same host behind every connection
```

| Export | Description |
|---|---|
| `createPageHost(options?)` | The page, without MCP: `open` / `describe` / `read` / `write` / `call` / `snapshot` / `fire` / `tree` / `takeChanges` / `takeConsole` / `onChange` / `close`. Options: `root` (default: the current directory), `timeout` (ms a page may take to become ready, default 10000), `stderr` (where the page's console goes) |
| `createMcpServer(host)` | An `McpServer` (`@modelcontextprotocol/server`) with the tools and the resource above |
| `run(argv, io)` | What `wcs-mcp` runs. Resolves with `{ host, close() }`, or with an exit code when there is nothing to run (`--help`, a wrong argument) |

One host per process: the happy-dom window's globals and the console are the process's own, so a second `createPageHost()` rejects until the first is closed.

## How it reaches the state

`@wcstack/state` is not changed. The host reads, writes and calls through `<wcs-state>`'s own API — `createState()` and `$resolve`, what `mount()`'s `state()` hands back — so a write here travels the path a write from the page's code travels. Changes are heard through the [DevTools Hook Protocol](../../docs/devtools-hook-protocol.md): the host attaches as a listener and announces every `state:update-batch`, whose addresses are the paths an answer's `changed` lists first; the getters after them come from comparing the top-level values with those at the last answer. While it is attached the engine keeps the DevTools' binding ledger, a cost a page under inspection can pay — and the host reads what it reports (`state:binding-added` / `state:binding-removed`) for a snapshot's `data-wcs-bound`.

## License

MIT
