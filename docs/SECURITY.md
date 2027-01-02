# Security policy and threat model
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

- **Audience**: anyone reporting a vulnerability, reviewing a change, or deciding whether wcstack fits a page's security requirements
- **Status**: a summary. The normative text is in the documents each row links to; when one of them changes, change this too
- **See also**: [csp.md](./csp.md), [sri.md](./sri.md), [REVIEW.md](../REVIEW.md)
- **日本語版**: [SECURITY.ja.md](./SECURITY.ja.md)

## Reporting a vulnerability

Report it privately, from **Security → Report a vulnerability** on [the repository](https://github.com/wcstack/wcstack/security). Do not open a public issue. Include the package and its version, a page that shows the problem, and what an attacker gains.

Fixes ship in the latest release of the current major; every package is released together.

## What wcstack protects, and from whom

wcstack runs in the page, with the page's rights. The attacker it has in mind controls **data**: a value in the state, a response body, a URL, a message from a socket or another tab. Someone who can already run script in the page, or write the page's own files, has won before wcstack is involved.

| Trusted: the page's author wrote it | Not trusted |
|---|---|
| The page's markup: `data-wcs`, `{{ }}`, comment bindings, `<wcs-*>` attributes | State values, wherever they came from |
| State definitions, route guards, component files, layouts, the import map | Response bodies, socket, SSE and broadcast messages, stored values |
| The HTML handed to `renderToString()`; the pages `wcs-mcp` opens | The URL: path parameters, the query, the hash |

## What it guarantees

A break of one of these is a vulnerability.

| Guarantee | Where |
|---|---|
| A state value is never read as markup or as a binding. `textContent:` and `{{ }}` write text | [state README, Security](../packages/state/README.md#security) |
| The HTML sinks (`innerHTML:`, `outerHTML:`, `srcdoc:`, `html:`, `<wcs-fetch target>`) pass through the policy the page installs, with or without Trusted Types in the browser. wcstack never signs such a value itself | [csp.md §7](./csp.md#7-trusted-types) |
| No `eval` and no `new Function` in the state runtime: `unsafe-eval` is not needed | [csp.md](./csp.md) |
| `dist/auto.min.js` has no static imports, so one `integrity` covers all of it | [sri.md](./sri.md) |
| The state in SSR output is escaped: a value cannot close its `<script>` | [`ssr.ts`](../packages/state/src/ssr/ssr.ts) |
| What a client sends to a hub (`@wcstack/state/hub`) is built again from the server's `shape`: nothing that is not in it is stored, passed on or called, and a path without a `write` rule is read-only | [remote-state-design.md §4](./remote-state-design.md#4-the-boundary) |
| What an agent writes to `<wcs-a2ui>` is never read as HTML, as a binding or as code, and it can use only the components and functions of the page's catalogs (experimental, not on npm yet) | [a2ui-design.md §6](./a2ui-design.md#6-security) |
| A route with a guard is not rendered on the server | [router README](../packages/router/README.md#server-side-rendering-ssr) |

## What it leaves to the page

These are decisions, not vulnerabilities. A report or a review finding that comes down to one of them is answered with this table — unless the documents fail to say so.

| wcstack does not | So the page |
|---|---|
| Sanitize HTML. With no policy installed, the HTML sinks write what they are given | binds user content as text, or installs a sanitizing policy |
| Check every value. Since 5.0 the `script-guard` add-on, which the full entries and `wcstack/auto` install, does not write a `javascript:` URL to `href` / `src` and refuses `attr.on*:`. Without it (`/core`, or a split auto page that does not name it) both are written as they are, and other URLs (`action`, `formaction`, other schemes, …) are never checked ([state README, Security](../packages/state/README.md#security)) | validates URLs, installs `script-guard` on a `/core` or split page, and runs under a CSP without `unsafe-inline` |
| Tell its author's markup from a user's. User content written into the markup is bound (client-side template injection) | keeps user content in the state, or marks its element `data-wcs-ignore` |
| Authorize. A route guard runs in the browser and decides what is shown | checks every request on the server |
| Sign in the users of a hub, check the `Origin` of their connection, or limit how often they send ([remote-state-design.md §7](./remote-state-design.md#7-what-it-does-not-do)) | does all three before `hub.session(user)`, on its own server. [`@wcstack/sync`](../packages/sync/README.md) does the `Origin` check, asks the app who the user is, and does not start without either |
| Limit which hosts an agent's screen loads images and media from: an address can carry data out | sets `img-src` and `media-src` in its CSP ([a2ui README](../packages/a2ui/README.md#what-an-agent-can-and-cannot-do)) |
| Hide the state. The page's scripts can read it, devtools shows it, and `enable-ssr` writes its data into the HTML | keeps secrets on the server |
| Sandbox code. `renderToString()` and `wcs-mcp` run the page's code with the rights of their process | renders and opens only pages it would run |

## When a change touches this

The change says so in its pull request when it adds an HTML or script sink, evaluates code, signs a value with the `wcstack` Trusted Types policy, writes more of the state into SSR output, or reads files or the network in a Node tool. It updates this document and the one the row links to.
